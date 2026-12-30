#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""금융감독원 OPEN DART 전자공시 재무제표 수집기 (8차 업그레이드).

국내 상장 종목의 공식 정기보고서(사업보고서·분기보고서)를 DART
`fnlttSinglAcntAll.json`(단일회사 전체 재무제표)에서 읽어 대시보드의 `financials`
블록과 같은 모양으로 돌려준다.

- 인증키는 환경변수 `OPENDART_API_KEY` 로만 읽는다. 코드·로그·저장 파일에 남기지 않는다.
- 종목코드(6자리) → corp_code(8자리) 매핑은 `corpCode.xml` 에서 받아
  `.cache/dart_corp_codes.json` 에 캐시한다(.gitignore 대상).
- 연결재무제표(CFS) 우선, 없으면 별도재무제표(OFS)로 폴백한다.
- 키가 없거나 DART 호출이 모두 실패하면 호출부(update_market)가 기존 Yahoo 파이프라인으로 폴백한다.
- 수집하지 못한 항목은 None 으로 두고 추정치를 만들지 않는다.
"""
from __future__ import annotations

import io
import json
import math
import os
import re
import time
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
import xml.etree.ElementTree as ET

import requests

ROOT = Path(__file__).resolve().parents[1]
DART_BASE = "https://opendart.fss.or.kr/api"
DART_CORP_CACHE_PATH = ROOT / ".cache" / "dart_corp_codes.json"
DART_CORP_CACHE_TTL_DAYS = 7
DART_TIMEOUT = 30

KST = timezone(timedelta(hours=9))
UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)

ANNUAL_REPRT = "11011"
Q1_REPRT = "11013"
HALF_REPRT = "11012"
Q3_REPRT = "11014"
REPORT_LABELS = {
    ANNUAL_REPRT: "사업보고서",
    Q1_REPRT: "1분기보고서",
    HALF_REPRT: "반기보고서",
    Q3_REPRT: "3분기보고서",
}
QUARTER_MD = {Q1_REPRT: "03-31", HALF_REPRT: "06-30", Q3_REPRT: "09-30"}

FS_DIV_LABELS = {"CFS": "연결재무제표", "OFS": "별도재무제표"}

INCOME_FIELDS = (
    "revenue", "operatingIncome", "netIncome",
    "costOfRevenue", "grossProfit", "sellingGeneralAndAdministration", "researchAndDevelopment",
)
BS_FIELDS = ("totalAssets", "totalLiabilities", "totalEquity", "equityOwners")


class DartError(Exception):
    """DART 호출·응답 오류."""


class DartNoData(DartError):
    """DART 가 해당 보고서 데이터를 보유하지 않음(status 013)."""


# ---------------------------------------------------------------------------
# 인증키·세션
# ---------------------------------------------------------------------------
def api_key() -> str | None:
    """환경변수 OPENDART_API_KEY (없으면 None). 값은 로그·예외에 찍지 않는다."""
    key = (os.getenv("OPENDART_API_KEY") or "").strip()
    return key or None


def dart_enabled() -> bool:
    return api_key() is not None


def _session(session: requests.Session | None) -> requests.Session:
    if session is not None:
        return session
    s = requests.Session()
    try:
        s.headers.update({"User-Agent": UA, "Accept": "application/json"})
    except Exception:
        pass
    return s


def _now(now: datetime | None = None) -> datetime:
    if now is None:
        return datetime.now(timezone.utc)
    return now if now.tzinfo else now.replace(tzinfo=timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _pause(seconds: float) -> None:
    if seconds and seconds > 0:
        time.sleep(seconds)


# ---------------------------------------------------------------------------
# 1) corpCode.xml → stock_code(6자리) : corp_code(8자리) 캐시
# ---------------------------------------------------------------------------
def _load_corp_cache(path: Path | None = None) -> dict | None:
    p = path or DART_CORP_CACHE_PATH
    try:
        raw = json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return None
    codes = raw.get("codes") if isinstance(raw, dict) else None
    if not isinstance(codes, dict) or not codes:
        return None
    return raw


def _save_corp_cache(codes: dict[str, str], now: datetime, path: Path | None = None) -> None:
    p = path or DART_CORP_CACHE_PATH
    try:
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps({"fetchedAt": _iso(now), "count": len(codes), "codes": codes},
                                ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    except Exception:
        pass  # 캐시 저장 실패는 치명적이지 않다


def _cache_age_days(raw: dict, now: datetime) -> float | None:
    fa = raw.get("fetchedAt")
    if not fa:
        return None
    try:
        dt = datetime.strptime(str(fa), "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except Exception:
        return None
    return (now - dt).total_seconds() / 86400.0


def parse_corp_code_xml(blob: bytes) -> dict[str, str]:
    """corpCode.xml(zip) 바이트에서 상장사 stock_code → corp_code 매핑을 만든다."""
    try:
        zf = zipfile.ZipFile(io.BytesIO(blob))
        names = zf.namelist()
        if not names:
            raise DartError("corpCode zip is empty")
        xml_bytes = zf.read(names[0])
    except zipfile.BadZipFile as exc:
        snippet = blob[:120].decode("utf-8", errors="ignore").replace("\n", " ")
        raise DartError(f"corpCode.xml is not a zip archive: {snippet[:80]}") from exc
    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError as exc:
        raise DartError(f"corpCode.xml parse error: {exc}") from exc
    codes: dict[str, str] = {}
    for el in root:
        if str(el.tag).lower() != "list":
            continue
        stock = (el.findtext("stock_code") or "").strip()
        corp = (el.findtext("corp_code") or "").strip()
        if stock and corp:
            codes[stock] = corp
    if not codes:
        raise DartError("corpCode.xml has no listed stock codes")
    return codes


def fetch_corp_codes(session: requests.Session | None = None, key: str | None = None,
                     cache_path: Path | None = None, now: datetime | None = None,
                     force: bool = False, pause: float = 0.0) -> dict[str, str]:
    """stock_code(6자리) → corp_code(8자리) 매핑. 로컬 캐시 우선, 7일마다 갱신."""
    now = _now(now)
    cached = _load_corp_cache(cache_path)
    if cached and not force:
        age = _cache_age_days(cached, now)
        if age is not None and age < DART_CORP_CACHE_TTL_DAYS:
            return cached["codes"]
    api_key_value = key or api_key()
    if not api_key_value:
        if cached:
            return cached["codes"]
        raise DartError("OPENDART_API_KEY not set")
    s = _session(session)
    try:
        try:
            r = s.get(f"{DART_BASE}/corpCode.xml", params={"crtfc_key": api_key_value}, timeout=DART_TIMEOUT)
            r.raise_for_status()
        except Exception as exc:
            # 예외 문자열에 인증키가 들어간 URL 이 섞이지 않도록 종류만 남긴다
            raise DartError(f"DART corpCode request failed: {type(exc).__name__}") from None
        blob = r.content if isinstance(getattr(r, "content", None), (bytes, bytearray)) else str(getattr(r, "text", "")).encode("utf-8")
        codes = parse_corp_code_xml(bytes(blob))
    except Exception:
        if cached:
            return cached["codes"]  # 갱신 실패 시 직전 캐시 사용
        raise
    finally:
        _pause(pause)
    _save_corp_cache(codes, now, cache_path)
    return codes


# ---------------------------------------------------------------------------
# 2) DART JSON 호출
# ---------------------------------------------------------------------------
def _get_json(s: requests.Session, key: str, endpoint: str, params: dict) -> dict:
    q = dict(params)
    q["crtfc_key"] = key
    try:
        r = s.get(f"{DART_BASE}/{endpoint}", params=q, timeout=DART_TIMEOUT)
        r.raise_for_status()
    except Exception as exc:
        # 예외 문자열에 인증키가 들어간 URL 이 섞이지 않도록 종류만 남긴다
        raise DartError(f"DART {endpoint} request failed: {type(exc).__name__}") from None
    data = r.json() if hasattr(r, "json") else json.loads(r.text)
    if not isinstance(data, dict):
        raise DartError(f"DART {endpoint}: unexpected response")
    status = str(data.get("status") or "")
    if status == "000":
        return data
    message = str(data.get("message") or "").strip()
    if status == "013":
        raise DartNoData(message or "조회된 데이타가 없습니다")
    raise DartError(f"DART {endpoint} status {status}: {message}")


def fetch_statement(session: requests.Session | None, key: str, corp_code: str,
                    bsns_year: int, reprt_code: str, fs_div: str = "CFS") -> list[dict]:
    """단일회사 전체 재무제표(fnlttSinglAcntAll) 한 보고서의 계정 행 목록."""
    s = _session(session)
    data = _get_json(s, key, "fnlttSinglAcntAll.json", {
        "corp_code": corp_code, "bsns_year": str(bsns_year),
        "reprt_code": reprt_code, "fs_div": fs_div,
    })
    rows = data.get("list") or []
    if not isinstance(rows, list) or not rows:
        raise DartNoData(f"empty statement {bsns_year} {reprt_code} {fs_div}")
    return [r for r in rows if isinstance(r, dict)]


def fetch_statement_with_fallback(session: requests.Session | None, key: str, corp_code: str,
                                  bsns_year: int, reprt_code: str) -> tuple[list[dict], str]:
    """연결(CFS) 우선, 없으면 별도(OFS). 성공한 (행 목록, fs_div) 을 돌려준다."""
    last: Exception | None = None
    for fs_div in ("CFS", "OFS"):
        try:
            return fetch_statement(session, key, corp_code, bsns_year, reprt_code, fs_div), fs_div
        except DartError as exc:
            last = exc
    if last is not None:
        raise last
    raise DartNoData("statement unavailable")


def fetch_shares_outstanding(session: requests.Session | None, key: str, corp_code: str,
                             bsns_year: int) -> dict | None:
    """주식의 총수 현황(stockTotqySttus) — 보통주 발행·자기주식·유통주식수."""
    s = _session(session)
    try:
        data = _get_json(s, key, "stockTotqySttus.json", {
            "corp_code": corp_code, "bsns_year": str(bsns_year), "reprt_code": ANNUAL_REPRT,
        })
    except DartError:
        return None
    rows = [r for r in (data.get("list") or []) if isinstance(r, dict)]
    if not rows:
        return None

    def num(v) -> float | None:
        return _parse_amount(v)

    pick = None
    for r in rows:
        if str(r.get("se") or "").strip() == "보통주":
            pick = r
            break
    if pick is None:
        for r in rows:
            if str(r.get("se") or "").strip() == "합계":
                pick = r
                break
    if pick is None:
        return None
    issued = num(pick.get("istc_totqy")) or num(pick.get("now_to_isu_stock_totqy")) or num(pick.get("isu_stock_totqy"))
    treasury = num(pick.get("tesstk_co"))
    distributed = num(pick.get("distb_stock_co"))
    if distributed is None and issued is not None and treasury is not None:
        distributed = issued - treasury
    if distributed is None:
        distributed = issued
    return {
        "issued": int(issued) if issued is not None else None,
        "treasury": int(treasury) if treasury is not None else None,
        "distributed": int(distributed) if distributed is not None else None,
        "asOf": pick.get("stlm_dt"),
        "se": str(pick.get("se") or "").strip(),
    }


# ---------------------------------------------------------------------------
# 3) 계정 추출 (계정 ID 우선, 계정명 폴백)
# ---------------------------------------------------------------------------
_INCOME_IDS = {
    "revenue": ("ifrs-full_Revenue", "dart_OperatingRevenue", "ifrs-full_RevenueFromContractsWithCustomers"),
    "operatingIncome": ("dart_OperatingIncomeLoss", "ifrs-full_ProfitLossFromOperatingActivities"),
    "netIncome": ("ifrs-full_ProfitLossAttributableToOwnersOfParent", "ifrs-full_ProfitLoss"),
    "costOfRevenue": ("ifrs-full_CostOfSales", "dart_CostOfSales"),
    "grossProfit": ("ifrs-full_GrossProfit", "dart_GrossProfit"),
    "sellingGeneralAndAdministration": (
        "dart_TotalSellingGeneralAdministrativeExpenses",
        "ifrs-full_SellingGeneralAndAdministrativeExpense",
    ),
}
_INCOME_NAMES = {
    "revenue": ("매출액", "수익(매출액)", "영업수익"),
    "operatingIncome": ("영업이익", "영업손익"),
    "netIncome": ("지배기업주주지분순이익", "지배기업의소유주에게귀속되는당기순이익", "지배기업소유주지분순이익"),
    "costOfRevenue": ("매출원가",),
    "grossProfit": ("매출총이익",),
    "sellingGeneralAndAdministration": ("판매비와관리비", "판매비및관리비", "일반관리비"),
}
_BS_IDS = {
    "totalAssets": ("ifrs-full_Assets",),
    "totalLiabilities": ("ifrs-full_Liabilities",),
    "totalEquity": ("ifrs-full_Equity",),
    "equityOwners": ("ifrs-full_EquityAttributableToOwnersOfParent",),
}
_BS_NAMES = {
    "totalAssets": ("자산총계",),
    "totalLiabilities": ("부채총계",),
    "totalEquity": ("자본총계",),
    "equityOwners": ("지배기업소유주지분", "지배기업의소유주에게귀속되는자본"),
}


def _parse_amount(v) -> float | None:
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v) if math.isfinite(v) else None
    s = str(v).strip().replace(",", "").replace(" ", "")
    if s in ("", "-", "—", "N/A", "null"):
        return None
    try:
        out = float(s)
    except ValueError:
        return None
    return out if math.isfinite(out) else None


def _norm_name(name) -> str:
    s = re.sub(r"\s+", "", str(name or ""))
    for suffix in ("(손실)", "(이익)"):
        s = s.replace(suffix, "")
    return s


def _pick_income(rows: list[dict], field: str, amount_key: str) -> float | None:
    inc = [r for r in rows if str(r.get("sj_div") or "").upper() in ("IS", "CIS")]
    for aid in _INCOME_IDS.get(field, ()):
        for r in inc:
            if str(r.get("account_id") or "").strip() == aid:
                v = _parse_amount(r.get(amount_key))
                if v is not None:
                    return v
    names = {_norm_name(n) for n in _INCOME_NAMES.get(field, ())}
    cis_fallback = None
    for r in inc:
        if _norm_name(r.get("account_nm")) not in names:
            continue
        aid = str(r.get("account_id") or "").lower()
        nm = _norm_name(r.get("account_nm"))
        if "comprehensiveincome" in aid:
            continue
        if "포괄" in nm:
            continue
        v = _parse_amount(r.get(amount_key))
        if v is None:
            continue
        if str(r.get("sj_div") or "").upper() == "IS":
            return v
        if cis_fallback is None:
            cis_fallback = v
    return cis_fallback


def _pick_rnd(rows: list[dict], amount_key: str) -> float | None:
    inc = [r for r in rows if str(r.get("sj_div") or "").upper() in ("IS", "CIS")]
    for r in inc:
        aid = str(r.get("account_id") or "").lower()
        nm = _norm_name(r.get("account_nm"))
        if "researchanddevelopment" in aid or "연구개발" in nm:
            v = _parse_amount(r.get(amount_key))
            if v is not None:
                return v
    return None


def _pick_bs(rows: list[dict], field: str, amount_key: str) -> float | None:
    bs = [r for r in rows if str(r.get("sj_div") or "").upper() == "BS"]
    for aid in _BS_IDS.get(field, ()):
        for r in bs:
            if str(r.get("account_id") or "").strip() == aid:
                v = _parse_amount(r.get(amount_key))
                if v is not None:
                    return v
    names = {_norm_name(n) for n in _BS_NAMES.get(field, ())}
    for r in bs:
        if _norm_name(r.get("account_nm")) in names:
            v = _parse_amount(r.get(amount_key))
            if v is not None:
                return v
    return None


def extract_income(rows: list[dict], amount_key: str = "thstrm_amount") -> dict:
    """손익계산서·포괄손익계산서 행에서 손익 계정을 꺼낸다."""
    out = {}
    for field in ("revenue", "operatingIncome", "netIncome", "costOfRevenue", "grossProfit",
                  "sellingGeneralAndAdministration"):
        out[field] = _pick_income(rows, field, amount_key)
    out["researchAndDevelopment"] = _pick_rnd(rows, amount_key)
    return out


def extract_bs(rows: list[dict], amount_key: str = "thstrm_amount") -> dict:
    return {field: _pick_bs(rows, field, amount_key) for field in BS_FIELDS}


def _r(v: float | None) -> int | float | None:
    if v is None:
        return None
    return int(round(v)) if abs(v) >= 1000 else round(v, 4)


def _make_row(date: str, acc: dict) -> dict | None:
    """내부 계정 dict → 대시보드 financials 기간 행(연간/분기 공통 포맷)."""
    rev = acc.get("revenue")
    op = acc.get("operatingIncome")
    ni = acc.get("netIncome")
    cor = acc.get("costOfRevenue")
    gp = acc.get("grossProfit")
    sga = acc.get("sellingGeneralAndAdministration")
    rnd = acc.get("researchAndDevelopment")
    if all(v is None for v in (rev, op, ni, cor, gp, sga, rnd)):
        return None
    row: dict = {
        "date": date,
        "revenue": _r(rev),
        "operatingIncome": _r(op),
        "netIncome": _r(ni),
    }
    if cor is not None:
        row["costOfRevenue"] = _r(cor)
    if gp is not None:
        row["grossProfit"] = _r(gp)
    if rnd is not None:
        row["researchAndDevelopment"] = _r(rnd)
    if sga is not None:
        row["sellingGeneralAndAdministration"] = _r(sga)
    if rev not in (None, 0):
        if op is not None:
            row["operatingMargin"] = round(op / rev * 100.0, 2)
        if ni is not None:
            row["netMargin"] = round(ni / rev * 100.0, 2)
        if gp is not None:
            row["grossMargin"] = round(gp / rev * 100.0, 2)
    return row


def _sum_or_none(values: list) -> float | None:
    nums = [v for v in values if v is not None]
    if not nums:
        return None
    return sum(nums)


def _ttm(quarterly: list[dict]) -> dict | None:
    """최근 4개 분기 합계(TTM). 4개 분기가 없으면 None."""
    if len(quarterly) < 4:
        return None
    last4 = quarterly[-4:]
    # 분기 라벨이 실제로 4개 연속 분기인지 확인 (예: 03-31,06-30,09-30,12-31)
    months = [str(r.get("date") or "")[5:7] for r in last4]
    if months not in (["03", "06", "09", "12"], ["06", "09", "12", "03"], ["09", "12", "03", "06"], ["12", "03", "06", "09"]):
        return None
    out = {}
    for key in ("revenue", "operatingIncome", "netIncome"):
        out[key] = _sum_or_none([r.get(key) for r in last4])
    return out


# ---------------------------------------------------------------------------
# 4) 종목 단위 재무 블록
# ---------------------------------------------------------------------------
def fetch_dart_financials(symbol: str, price: float | None = None,
                          session: requests.Session | None = None,
                          key: str | None = None,
                          prev: dict | None = None,
                          now: datetime | None = None,
                          corp_codes: dict[str, str] | None = None,
                          pause: float = 0.0) -> dict:
    """국내 종목 하나의 재무분석 블록을 DART 공시에서 만든다.

    반환은 `update_market.fetch_financials` 와 같은 키 구성을 따르며,
    `breakdown` 은 호출부(update_market)가 `_build_fin_breakdown` 으로 채운다.
    """
    api_key_value = key or api_key()
    if not api_key_value:
        raise DartError("OPENDART_API_KEY not set")
    s = _session(session)
    now_dt = _now(now)
    prev = prev if isinstance(prev, dict) else {}
    codes = corp_codes if corp_codes is not None else fetch_corp_codes(s, api_key_value, now=now_dt, pause=pause)
    code6 = str(symbol).split(".")[0].strip()
    corp_code = codes.get(code6) or codes.get(code6.zfill(6)) if code6 else None
    if not corp_code:
        raise DartError(f"DART corp_code not found for {symbol}")

    cur_year = now_dt.astimezone(KST).year
    cur_month = now_dt.astimezone(KST).month
    report_cache: dict[tuple[int, str], tuple[list[dict], str] | Exception] = {}

    def get_report(year: int, reprt_code: str):
        k = (year, reprt_code)
        if k not in report_cache:
            try:
                report_cache[k] = fetch_statement_with_fallback(s, api_key_value, corp_code, year, reprt_code)
            except DartError as exc:
                report_cache[k] = exc
            _pause(pause)
        v = report_cache[k]
        if isinstance(v, Exception):
            raise v
        return v

    # --- 최근 사업보고서 연도 찾기 (보통 3월 이후 전년도, 그 전에는 전전년도) ---
    #   1~2월에는 올해 사업보고서가 아직 없으므로 불필요한 호출을 줄인다.
    latest_annual_year = None
    probe_years = ([cur_year] if cur_month >= 3 else []) + [cur_year - 1, cur_year - 2]
    for y in probe_years:
        try:
            get_report(y, ANNUAL_REPRT)
            latest_annual_year = y
            break
        except DartError:
            continue
    if latest_annual_year is None:
        raise DartError(f"DART annual report not found for {symbol}")

    # --- 연간 4개년 ---
    annual: list[dict] = []
    annual_acc: dict[int, dict] = {}
    annual_rcept: dict[int, str] = {}
    bs_by_date: dict[str, dict] = {}
    annual_fs: str | None = None
    for y in range(latest_annual_year - 3, latest_annual_year + 1):
        try:
            rows, fs_div = get_report(y, ANNUAL_REPRT)
        except DartError:
            continue
        acc = extract_income(rows, "thstrm_amount")
        annual_acc[y] = acc
        row = _make_row(f"{y}-12-31", acc)
        if row:
            annual.append(row)
        bs = extract_bs(rows, "thstrm_amount")
        if any(v is not None for v in bs.values()):
            bs_by_date[f"{y}-12-31"] = bs
        annual_rcept[y] = str(rows[0].get("rcept_no") or "") if rows else ""
        annual_fs = fs_div
    if not annual:
        raise DartError(f"DART annual accounts empty for {symbol}")

    # --- 분기(직전 연도 Q1~Q3 + 올해 Q1~Q3, 직전 연도 Q4 는 연간−9개월 누적으로 도출) ---
    quarterly: list[dict] = []
    q3_ytd: dict[int, dict] = {}
    quarter_fs: str | None = None
    for y in (latest_annual_year, latest_annual_year + 1):
        for reprt_code in (Q1_REPRT, HALF_REPRT, Q3_REPRT):
            if y > cur_year:
                continue
            try:
                rows, fs_div = get_report(y, reprt_code)
            except DartError:
                continue
            date = f"{y}-{QUARTER_MD[reprt_code]}"
            acc = extract_income(rows, "thstrm_amount")
            row = _make_row(date, acc)
            if row:
                quarterly.append(row)
            bs = extract_bs(rows, "thstrm_amount")
            if any(v is not None for v in bs.values()):
                bs_by_date[date] = bs
            if reprt_code == Q3_REPRT:
                q3_ytd[y] = extract_income(rows, "thstrm_add_amount")
            if fs_div == "CFS" or quarter_fs is None:
                quarter_fs = fs_div

    # 직전 사업연도 Q4 = 연간 − 9개월 누적 (각 항목 모두 있을 때만)
    ytd = q3_ytd.get(latest_annual_year)
    year_acc = annual_acc.get(latest_annual_year)
    if ytd and year_acc:
        q4_acc: dict = {}
        for field in INCOME_FIELDS:
            a, c = year_acc.get(field), ytd.get(field)
            q4_acc[field] = (a - c) if (a is not None and c is not None) else None
        q4_row = _make_row(f"{latest_annual_year}-12-31", q4_acc)
        if q4_row:
            quarterly.append(q4_row)

    # 중복 날짜 정리·정렬 후 최근 5분기
    dedup: dict[str, dict] = {}
    for row in quarterly:
        dedup[row["date"]] = row
    quarterly = [dedup[d] for d in sorted(dedup.keys())][-5:]

    annual = annual[-4:]
    # 10차 업그레이드: 기간별 기말 자본총계를 각 행에 붙인다(ROE·PBR 시계열 계산용).
    #   같은 날짜의 재무상태표가 있으면 자본총계(없으면 지배주주지분)를 equity 로 저장한다.
    for row in annual + quarterly:
        _bs_row = bs_by_date.get(row["date"]) or {}
        _eq = _bs_row.get("totalEquity")
        if _eq is None:
            _eq = _bs_row.get("equityOwners")
        if _eq is not None:
            row["equity"] = _r(_eq)
    latest_annual_row = annual[-1]
    latest_q_row = quarterly[-1] if quarterly else None
    as_of = (latest_q_row or latest_annual_row)["date"]

    # --- 최신 재무상태표(분기 우선, 없으면 연간) ---
    bs_dates = [d for d in bs_by_date.keys() if d <= as_of]
    bs_date = max(bs_dates) if bs_dates else None
    bs = bs_by_date.get(bs_date, {}) if bs_date else {}
    assets = bs.get("totalAssets")
    liabilities = bs.get("totalLiabilities")
    equity = bs.get("totalEquity")
    equity_owners = bs.get("equityOwners")

    # --- 비율 ---
    ttm = _ttm(quarterly)
    def _margin(num_key: str, ttm_key: str) -> float | None:
        if ttm and ttm.get("revenue") not in (None, 0) and ttm.get(ttm_key) is not None:
            return round(ttm[ttm_key] / ttm["revenue"] * 100.0, 2)
        return latest_annual_row.get("operatingMargin" if ttm_key == "operatingIncome" else "netMargin")

    op_margin = _margin("operatingIncome", "operatingIncome")
    net_margin = _margin("netIncome", "netIncome")

    # ROE: TTM 지배주주 순이익 ÷ 최신 자본총계 (TTM 이 없으면 최근 연간 순이익 기준)
    roe = None
    roe_basis = None
    if equity not in (None, 0) and equity > 0:
        if ttm and ttm.get("netIncome") is not None:
            roe = round(ttm["netIncome"] / equity * 100.0, 2)
            roe_basis = f"TTM 순이익 ÷ 자본총계({bs_date})"
        elif latest_annual_row.get("netIncome") is not None:
            roe = round(latest_annual_row["netIncome"] / equity * 100.0, 2)
            roe_basis = f"최근 연간 순이익 ÷ 자본총계({bs_date})"

    debt_ratio = None
    debt_to_assets = None
    if equity not in (None, 0) and equity > 0 and liabilities is not None:
        debt_ratio = round(liabilities / equity * 100.0, 2)
    if assets not in (None, 0) and assets > 0 and liabilities is not None:
        debt_to_assets = round(liabilities / assets * 100.0, 2)

    # --- 시가총액·PBR: 보통주 유통주식수 × 현재가 ÷ DART 자본총계 ---
    shares_info = fetch_shares_outstanding(s, api_key_value, corp_code, latest_annual_year)
    _pause(pause)
    shares = None
    if shares_info:
        shares = shares_info.get("distributed") or shares_info.get("issued")
    # 10차: 사업연도별 발행·유통주식수 이력(DART 주식의 총수) — 기간별 PER·PBR 계산용
    shares_history: list[dict] = []
    for _y in range(latest_annual_year - 3, latest_annual_year + 1):
        _info = shares_info if _y == latest_annual_year else fetch_shares_outstanding(s, api_key_value, corp_code, _y)
        if _y != latest_annual_year:
            _pause(pause)
        _n = None
        if _info:
            _n = _info.get("distributed") or _info.get("issued")
        if _n:
            shares_history.append({"date": f"{_y}-12-31", "shares": int(_n)})
    mcap = None
    pbr = None
    pbr_basis = None
    if shares and price not in (None, 0) and float(price) > 0:
        mcap = int(round(float(price) * float(shares)))
        if equity not in (None, 0) and equity > 0:
            pbr = round(mcap / equity, 2)
            pbr_basis = "시가총액(보통주 유통주식수 × 현재가) ÷ DART 자본총계"

    # --- DART 가 주지 않는 보조 지표(PER·배당·다음 실적일)는 직전 저장값 유지 ---
    carry_keys = ("per", "perAsOf", "dividendYield", "earningsDate", "earningsEstimate",
                  "epsAverage", "revenueAverage")
    carry = {k: prev.get(k) for k in carry_keys}

    fs_div_final = quarter_fs or annual_fs or "CFS"
    source = f"금융감독원 OPEN DART ({FS_DIV_LABELS.get(fs_div_final, fs_div_final)})"
    latest_rcept = annual_rcept.get(latest_annual_year) or ""
    disclosure_label = f"사업보고서 {latest_annual_year}.12"
    if latest_q_row:
        mm = latest_q_row["date"][5:7]
        q_label = {"03": "1분기보고서", "06": "반기보고서", "09": "3분기보고서", "12": "사업보고서"}.get(mm, "")
        if q_label and q_label != "사업보고서":
            disclosure_label += f" · {q_label} {latest_q_row['date'][:4]}.{mm}"

    summary_src = latest_annual_row
    fin = {
        "asOf": as_of,
        "fiscalYearEnd": latest_annual_row["date"],
        "currency": "KRW",
        "annual": annual,
        "quarterly": quarterly,
        "breakdown": None,  # update_market._build_fin_breakdown 이 채운다
        "revenue": summary_src.get("revenue"),
        "operatingIncome": summary_src.get("operatingIncome"),
        "netIncome": summary_src.get("netIncome"),
        "operatingMargin": op_margin,
        "netMargin": net_margin,
        "per": carry["per"],
        "perAsOf": carry["perAsOf"],
        "pbr": pbr,
        "roe": roe,
        "roeBasis": roe_basis,
        "debtRatio": debt_ratio,
        "debtToAssets": debt_to_assets,
        "dividendYield": carry["dividendYield"],
        "earningsDate": carry["earningsDate"],
        "earningsEstimate": carry["earningsEstimate"],
        "epsAverage": carry["epsAverage"],
        "revenueAverage": carry["revenueAverage"],
        "totalAssets": _r(assets),
        "totalLiabilities": _r(liabilities),
        "totalEquity": _r(equity),
        "equityOwners": _r(equity_owners),
        "balanceSheetDate": bs_date,
        "ttm": {k: _r(v) for k, v in (ttm or {}).items()} if ttm else None,
        "sharesOutstanding": shares,
        "sharesHistory": shares_history,
        "marketCapKrw": mcap,
        "source": source,
        "sourceDetail": "금융감독원 OPEN DART 전자공시 단일회사 전체 재무제표(fnlttSinglAcntAll)",
        "dataSource": "DART",
        "fsDiv": fs_div_final,
        "corpCode": corp_code,
        "rceptNo": latest_rcept,
        "disclosureLabel": disclosure_label,
        "fetchedAt": _iso(now_dt),
    }
    if pbr is not None and pbr_basis:
        fin["pbrBasis"] = pbr_basis
    return fin
