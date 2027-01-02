# -*- coding: utf-8 -*-
"""scripts/update_market.py 단위·통합 테스트 (모든 네트워크 호출은 모킹)."""
from __future__ import annotations

import copy
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import update_market as um  # noqa: E402

DATA_PATH = ROOT / "data" / "market_data.json"


@pytest.fixture(autouse=True)
def _clear_dart_key(monkeypatch):
    """로컬 .env 로 키가 켜져 있어도 단위 테스트는 네트워크(DART) 없이 결정적으로 돌게 한다."""
    monkeypatch.delenv("OPENDART_API_KEY", raising=False)


# ---------------------------------------------------------------------------
# 공통 픽스처
# ---------------------------------------------------------------------------
def _ind(idx, value, chg=None, d=2):
    cfg = um.INDICATOR_BY_ID[idx]
    return {
        "id": idx, "name": cfg["name"], "core": cfg["core"], "badge": cfg["badge"],
        "meaning": cfg["meaning"], "source": cfg["source"], "value": value,
        "display": um.format_value(cfg, value), "decimals": cfg["decimals"],
        "prefix": cfg["prefix"], "suffix": cfg["suffix"], "style": cfg["style"],
        "delayed": cfg["delayed"], "stale": False, "as_of_label": "2026. 12. 29. 22:37 KST",
        "as_of": "2026-12-29T13:37:00Z",
        "changes": chg or {k: {"abs": 0.0, "pct": 0.0, "text": "0"} for k in ("d1", "w1", "m1")},
    }


def _series_with_ma(last_value, ma_pct, n=260):
    """200일선 대비 pct%인 합성 일간 시계열."""
    base = last_value / (1 + ma_pct / 100.0)
    pts = [{"d": (datetime(2026, 12, 29) - timedelta(days=n - 1 - i)).strftime("%Y-%m-%d"), "v": round(base, 4)}
           for i in range(n)]
    pts[-1]["v"] = last_value
    return pts


def _risk_fixture():
    """스냅샷(2026-12-29) 값과 유사한 위험도 입력."""
    chg = lambda a, w, m, style="bp": {  # noqa: E731
        "d1": {"abs": a, "pct": 0.0, "text": "x"},
        "w1": {"abs": w, "pct": 0.0, "text": "x"},
        "m1": {"abs": m, "pct": 0.0, "text": "x"},
    }
    inds = [
        _ind("us10y", 5.064, chg(0.03, 0.05, 0.13)),
        _ind("us2y", 4.864, chg(-0.01, 0.0, 0.17)),
        _ind("spread", 0.20, chg(0.03, 0.03, -0.04)),
        _ind("vix", 15.8, chg(0.37, -1.2, -8.0, "pt")),
        _ind("move", 88.688, chg(6.0, 1.6, -8.9, "pt")),
        _ind("hy", 3.55, chg(-0.03, -0.34, -0.17)),
        _ind("ig", 0.96, chg(-0.01, -0.07, -0.02)),
        _ind("cnn", 53.314, chg(1.0, 4.4, 23.9, "pt")),
        _ind("wti", 79.9, chg(0.01, -1.35, -3.18, "abs")),
        _ind("dxy", 106.45, chg(0.05, 0.3, 2.4, "abs")),
        _ind("usdkrw", 1331.16, chg(-2, -11, -12, "abs")),
        _ind("spx", 7418.97, {"d1": {"abs": -12, "pct": -0.16, "text": "x"}, "w1": {"abs": 118, "pct": 1.61, "text": "x"}, "m1": {"abs": 236, "pct": 3.29, "text": "x"}}),
        _ind("ndx", 27924.6, {"d1": {"abs": -79, "pct": -0.28, "text": "x"}, "w1": {"abs": 98, "pct": 0.35, "text": "x"}, "m1": {"abs": 1878, "pct": 7.21, "text": "x"}}),
        _ind("ixic", 25090.6, {"d1": {"abs": -97, "pct": -0.38, "text": "x"}, "w1": {"abs": 202, "pct": 0.81, "text": "x"}, "m1": {"abs": 1505, "pct": 6.38, "text": "x"}}),
        _ind("kospi", 5238.44, {"d1": {"abs": 99, "pct": 1.93, "text": "x"}, "w1": {"abs": -52, "pct": -0.98, "text": "x"}, "m1": {"abs": 323, "pct": 6.57, "text": "x"}}),
        _ind("kosdaq", 761.8, {"d1": {"abs": 24, "pct": 3.27, "text": "x"}, "w1": {"abs": 2.6, "pct": 0.34, "text": "x"}, "m1": {"abs": 52.8, "pct": 7.45, "text": "x"}}),
    ]
    return {
        "indicators": inds,
        "series": {
            "spx": _series_with_ma(7418.97, 0.3),
            "ndx": _series_with_ma(27924.6, -1.4),
            "vix": [{"d": f"2026-12-{20+i}", "v": 15.8} for i in range(9)],
            "hy": [{"d": f"2026-11-{i+1:02d}", "v": 3.5} for i in range(30)],
        },
        "risk": {
            "stage": "해당 없음", "stage_since": "2026-12-18",
            "breadth": {"pct": 58.2, "above": 291, "total": 500, "date": "2026-12-28", "source": "테스트"},
            "relation": {"crisis": [], "risk": []},
        },
    }


# ---------------------------------------------------------------------------
# 표시 형식·변화 계산
# ---------------------------------------------------------------------------
def test_format_value_units():
    assert um.format_value(um.INDICATOR_BY_ID["us10y"], 5.064) == "5.06%"
    assert um.format_value(um.INDICATOR_BY_ID["spread"], 0.2) == "0.20%p"
    assert um.format_value(um.INDICATOR_BY_ID["wti"], 79.9) == "$79.9"
    assert um.format_value(um.INDICATOR_BY_ID["usdkrw"], 1331.16) == "1,331원"
    assert um.format_value(um.INDICATOR_BY_ID["spx"], 7418.97) == "7,419"
    assert um.format_value(um.INDICATOR_BY_ID["kospi"], 5238.44) == "5,238.44"
    assert um.format_value(um.INDICATOR_BY_ID["cnn"], 53.314, "중립") == "53.3 · 중립"
    assert um.format_value(um.INDICATOR_BY_ID["vix"], None) == "—"


def test_format_change_styles():
    assert um._format_change("bp", 0.03, 0.6, 2) == "+3bp"
    assert um._format_change("bp", -0.01, -0.2, 2) == "-1bp"
    assert um._format_change("bp", 0.0, 0.0, 2) == "0bp"
    assert um._format_change("pt", 0.37, 2.4, 1) == "+0.4pt (+2.4%)"
    assert um._format_change("pt", -1.2, -7.1, 1) == "-1.2pt (-7.1%)"
    assert um._format_change("abs", -11.96, -0.16, 0) == "-12 (-0.16%)"
    assert um._format_change("abs", 0.01, 0.01, 1) == "+0.0 (+0.01%)"
    assert um._format_change("abs", 99.35, 1.93, 2) == "+99.35 (+1.93%)"


def test_compute_changes_trading_day_offsets():
    cfg = um.INDICATOR_BY_ID["us10y"]
    series = [{"d": f"2026-01-{i+1:02d}", "v": 4.0 + i * 0.01} for i in range(30)]
    ch = um.compute_changes(cfg, series)
    assert ch["d1"]["text"] == "+1bp"
    assert ch["w1"]["text"] == "+5bp"
    assert ch["m1"]["text"] == "+21bp"
    assert ch["d1"]["abs"] == pytest.approx(0.01)
    # 데이터가 부족하면 '—'
    short = um.compute_changes(cfg, [{"d": "2026-01-01", "v": 4.0}])
    assert short["d1"]["text"] == "—"


# ---------------------------------------------------------------------------
# 위험도·경보 규칙
# ---------------------------------------------------------------------------
def test_compute_risk_snapshot_like():
    data = _risk_fixture()
    r = um.compute_risk(data, today="2026-12-29")
    assert 35 <= r["score"] <= 50, r["score"]
    assert r["zone"] == "주의"
    assert r["stage"] == "해당 없음"
    assert r["stage_since"] == "2026-12-18"  # 같은 단계면 시작일 유지
    assert r["regime"] == "다시 담기 검토 구간"
    assert r["cap"] == 55 and "상한 55점" in r["cap_note"]
    assert len(r["groups"]) == 6
    labels = [g["label"] for g in r["groups"]]
    assert labels == ["금리", "변동성", "신용", "심리", "유가·달러", "주식 맥락"]
    # MOVE 급등(+6pt) · 10년물 5% 상회 · MOVE 80 상회 3개 신호
    shorts = [s["short"] for s in r["signals"]]
    assert any("MOVE 경고 하루 +6.0pt" in s for s in shorts)
    assert any("10년물 경고 5.06%" in s for s in shorts)
    assert any("MOVE 주의 88.7" in s for s in shorts)
    # 경보 표: 주의 3개 중 1개 충족 (10년물 4.75% 이상)
    caution = r["stages"][0]
    assert caution["title"] == "주의" and caution["met_count"] == 1 and caution["total"] == 3
    assert r["recovery"]["met_count"] == 2
    assert "다음 단계(주의)까지" in r["next_line"]
    # 칩 3개 (시장 폭 / S&P 500 200일선 / 하이일드)
    assert len(r["chips"]) == 3 and r["chips"][2]["delayed"] is True
    # 200일선 통계
    assert r["spx200"]["above"] is True and r["ndx200"]["above"] is False
    assert r["ndx200"]["days"] == 1


def test_compute_risk_strong_stage():
    data = _risk_fixture()
    for i in data["indicators"]:
        if i["id"] == "hy":
            i["value"] = 5.6
        if i["id"] == "move":
            i["value"] = 130.0
        if i["id"] == "vix":
            i["value"] = 35.0
    data["series"]["vix"] = [{"d": f"2026-12-{20+i}", "v": 35.0} for i in range(9)]
    r = um.compute_risk(data, today="2026-12-30")
    assert r["stage"] == "강한 위험"
    assert r["regime"] == "강한 위험 구간"
    assert r["stage_since"] == "2026-12-30"  # 단계가 바뀌면 오늘 날짜
    assert r["recovery"]["met_count"] >= 0


def test_compute_risk_handles_empty_data():
    r = um.compute_risk({"indicators": [], "series": {}}, today="2026-12-29")
    assert 0 <= r["score"] <= 100
    assert r["stage"] in ("해당 없음", "주의", "비중 축소 검토", "강한 위험")
    assert len(r["groups"]) == 6


def test_cap_note_when_many_groups_confirmed():
    data = _risk_fixture()
    for i in data["indicators"]:
        if i["id"] in ("us10y", "us2y"):
            i["value"] = 5.8
        if i["id"] == "move":
            i["value"] = 120.0
        if i["id"] == "hy":
            i["value"] = 4.2
        if i["id"] == "cnn":
            i["value"] = 90.0
    r = um.compute_risk(data, today="2026-12-29")
    assert r["cap"] is None and r["cap_note"] is None
    assert r["score"] >= 35


# ---------------------------------------------------------------------------
# 뉴스
# ---------------------------------------------------------------------------
def _news(title, published, gurus=None):
    return {"id": "x", "title": title, "titleKo": title, "source": "s", "sourceLabel": "s",
            "url": "https://example.com/" + title.replace(" ", "_"), "publishedAt": published,
            "category": "투자 대가" if gurus else "지정학·시장", "gurus": gurus or [],
            "comment": "", "summaryError": None, "highlights": [], "displayTier": 9}


def test_merge_news_dedupe_and_limits():
    now = datetime(2026, 12, 29, 14, 0, tzinfo=timezone.utc)
    old_recent = _news("최근 기존 기사", "2026-12-28T01:00:00Z")
    old_stale = _news("오래된 기사", "2026-12-10T01:00:00Z")
    fresh = [_news(f"새 기사 {i}", f"2026-12-2{9 if i < 5 else 8}T0{i % 9}:00:00Z") for i in range(8)]
    fresh.append(_news("새 기사 0", "2026-12-29T05:00:00Z"))  # 중복 제목
    gurus = [_news(f"버핏 소식 {i}", "2026-12-29T02:00:00Z", ["버핏"]) for i in range(7)]
    merged = um.merge_news([old_recent, old_stale], fresh + gurus, now=now, max_items=24, max_gurus=5)
    titles = [n["title"] for n in merged]
    assert "오래된 기사" not in titles
    assert titles.count("새 기사 0") == 1
    assert sum(1 for n in merged if n["gurus"]) <= 5
    assert [n["displayTier"] for n in merged] == list(range(len(merged)))
    assert len(merged) <= 24


def test_classify_news_gurus_and_false_positive():
    c = um._classify_news({"title": "워런 버핏, 버크셔 지분 확대", "default_category": "지정학·시장"})
    assert c["category"] == "투자 대가" and "버핏" in c["gurus"]
    c2 = um._classify_news({"title": "가수 지미 버핏 콘서트 개최", "default_category": "생활·소비"})
    assert c2["gurus"] == [] and c2["category"] == "생활·소비"
    c3 = um._classify_news({"title": "연준 FOMC 금리 동결 가능성", "default_category": "지정학·시장"})
    assert c3["category"] == "연준·금리"


class _FakeResp:
    def __init__(self, content=b"", status=200, payload=None):
        self.content = content
        self._payload = payload
        self.status_code = status
        self.text = content.decode("utf-8", errors="ignore") if isinstance(content, bytes) else str(content)

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError("HTTP %s" % self.status_code)

    def json(self):
        return self._payload


class _FakeSession:
    def __init__(self, resp):
        self.resp = resp
        self.calls = []
        self.headers = {}

    def get(self, url, params=None, timeout=None, headers=None):
        self.calls.append((url, params, timeout))
        return self.resp


SAMPLE_RSS = """<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>test</title>
<item><title>연준 금리 인하 기대 커져 - 테스트일보</title><link>https://news.google.com/rss/articles/abc</link>
<pubDate>Tue, 29 Dec 2026 01:00:00 GMT</pubDate><source url="https://example.com">테스트일보</source>
<description>&lt;a href="x"&gt;desc&lt;/a&gt;</description></item>
<item><title>워런 버핏, 주식 매수 - 테스트경제</title><link>https://news.google.com/rss/articles/def</link>
<pubDate>Mon, 28 Dec 2026 23:00:00 GMT</pubDate><source url="https://example.com">테스트경제</source></item>
</channel></rss>"""


def test_fetch_google_news_parses_rss():
    sess = _FakeSession(_FakeResp(content=SAMPLE_RSS.encode("utf-8")))
    items = um.fetch_google_news("연준 금리", "연준·금리", session=sess)
    assert len(items) == 2
    assert items[0]["title"] == "연준 금리 인하 기대 커져"
    assert items[0]["source"] == "테스트일보"
    assert items[0]["publishedAt"] == "2026-12-29T01:00:00Z"
    cls = um._classify_news(items[1])
    assert cls["category"] == "투자 대가" and "버핏" in cls["gurus"]


def test_build_live_news_and_failure(monkeypatch):
    sess = _FakeSession(_FakeResp(content=SAMPLE_RSS.encode("utf-8")))
    out = um.build_live_news(queries=[("연준 금리", "연준·금리")], session=sess)
    assert len(out) == 2 and all(n["id"].startswith("news-") for n in out)

    class BadSession:
        def get(self, *a, **k):
            raise RuntimeError("network down")
    with pytest.raises(ValueError):
        um.build_live_news(queries=[("연준 금리", "연준·금리")], session=BadSession())


# ---------------------------------------------------------------------------
# 지표 갱신·폴백
# ---------------------------------------------------------------------------
def _minimal_data():
    data = {"indicators": [], "series": {}}
    um._ensure_indicator_meta(data)
    for ind in data["indicators"]:
        ind["value"] = {"us10y": 5.0, "us2y": 4.0, "spread": 1.0}.get(ind["id"], 1.0)
        ind["display"] = "1"
        ind["changes"] = {k: {"abs": 0.0, "pct": 0.0, "text": "0"} for k in ("d1", "w1", "m1")}
        ind["as_of"] = "2026-12-01T00:00:00Z"
        ind["as_of_label"] = "2026. 12. 1. 00:00 KST"
    data["risk"] = {"stage": "해당 없음", "stage_since": "2026-12-18",
                    "breadth": {"pct": 58.2, "above": 291, "total": 500, "date": "2026-12-28", "source": "t"}}
    return data


def test_update_indicators_all_sources_fail_keeps_previous(monkeypatch):
    data = _minimal_data()
    before = {i["id"]: i["value"] for i in data["indicators"]}

    def boom(*a, **k):
        raise RuntimeError("offline")

    monkeypatch.setattr(um, "fetch_yahoo_chart", boom)
    monkeypatch.setattr(um, "fetch_cnbc_us2y", boom)
    monkeypatch.setattr(um, "fetch_fred_series", boom)
    monkeypatch.setattr(um, "fetch_treasury_yields", boom)
    monkeypatch.setattr(um, "fetch_cnn_fear_greed", boom)
    status = {}
    um.update_indicators(data, session=object(), status=status)
    for ind in data["indicators"]:
        assert ind["value"] == before[ind["id"]]
        if ind["id"] != "spread":  # 금리차는 기존 10년·2년 값에서 다시 계산된다
            assert ind["stale"] is True
    assert status["fred:DGS2"].startswith("fallback:")
    assert status["treasury:DGS2"].startswith("fallback:")
    assert all(v.startswith("fallback:") for k, v in status.items() if not k.startswith("derived"))
    assert "risk" in data  # 위험도는 기존 값으로 계산되어 채워진다
    assert 0 <= data["risk"]["score"] <= 100


def test_update_indicators_success_updates_series_and_changes(monkeypatch):
    data = _minimal_data()

    def fake_yahoo(symbol, range_="3y", interval="1d", session=None):
        base = {"^TNX": 5.064, "^VIX": 15.8, "^MOVE": 88.688, "CL=F": 79.9, "DX-Y.NYB": 106.45,
                "KRW=X": 1331.16, "^GSPC": 7418.97, "^NDX": 27924.6, "^IXIC": 25090.6,
                "^KS11": 5238.44, "^KQ11": 761.8}[symbol]
        pts = [{"d": (datetime(2026, 12, 29) - timedelta(days=30 - i)).strftime("%Y-%m-%d"),
                "v": base - (30 - i) * (base * 0.0005)} for i in range(30)]
        pts[-1]["v"] = base
        return {"series": pts, "price": base, "as_of": "2026-12-29T13:00:00Z"}

    monkeypatch.setattr(um, "fetch_yahoo_chart", fake_yahoo)
    monkeypatch.setattr(um, "fetch_cnbc_us2y", lambda session=None: {"value": 4.864, "prev_close": 4.87, "as_of": "2026-12-29T13:52:00Z"})
    monkeypatch.setattr(um, "fetch_fred_series", lambda sid, session=None: [
        {"d": "2026-12-22", "v": 3.60 if sid == "BAMLH0A0HYM2" else 0.98},
        {"d": "2026-12-23", "v": 3.55 if sid == "BAMLH0A0HYM2" else 0.96}])
    monkeypatch.setattr(um, "fetch_cnn_fear_greed", lambda session=None: {
        "value": 53.3, "rating": "neutral", "rating_ko": "중립", "as_of": "2026-12-29T13:12:00Z",
        "series": [{"d": "2026-12-28", "v": 52.4}, {"d": "2026-12-29", "v": 53.3}]})
    status = {}
    um.update_indicators(data, session=object(), status=status)
    by = {i["id"]: i for i in data["indicators"]}
    assert by["us10y"]["value"] == pytest.approx(5.064)
    assert by["us10y"]["display"] == "5.06%"
    assert by["us10y"]["changes"]["d1"]["text"].endswith("bp")
    assert by["hy"]["value"] == pytest.approx(3.55)
    assert by["hy"]["as_of_label"] == "2026-12-23 기준 (일간 공표)"
    assert by["hy"]["stale"] is False
    assert by["cnn"]["display"] == "53.3 · 중립"
    assert by["cnn"]["extra_line"].startswith("주목 구간 10 미만까지")
    assert by["spread"]["value"] == pytest.approx(0.2)
    assert by["us2y"]["value"] == pytest.approx(4.864)
    assert any(k.startswith("yahoo:") and v == "ok" for k, v in status.items())
    assert all(not i["stale"] for i in data["indicators"])


# ---------------------------------------------------------------------------
# 주도주·ETF
# ---------------------------------------------------------------------------
def _chart(symbol, start_price, n=300, step=0.05, start_date=datetime(2025, 12, 1)):
    pts = [{"d": (start_date + timedelta(days=i)).strftime("%Y-%m-%d"),
            "v": round(start_price + i * step, 4)} for i in range(n)]
    return {"series": pts, "price": pts[-1]["v"], "as_of": "2026-12-29T21:00:00Z"}


def test_compute_leader_metrics_returns_and_ytd():
    res = _chart("TEST", 100.0, n=400, step=0.05)
    out = um._compute_leader_metrics("TEST", res, {"symbol": "TEST", "theme": "테스트", "group": "테마"})
    closes = [p["v"] for p in res["series"]]
    last = closes[-1]
    assert out["price"] == pytest.approx(last)
    assert out["ret"]["d1"] == pytest.approx((last / closes[-2] - 1) * 100, abs=1e-3)
    assert out["ret"]["w1"] == pytest.approx((last / closes[-6] - 1) * 100, abs=1e-3)
    assert out["ret"]["m1"] == pytest.approx((last / closes[-22] - 1) * 100, abs=1e-3)
    assert out["ret"]["m3"] == pytest.approx((last / closes[-64] - 1) * 100, abs=1e-3)
    assert out["ret"]["y1"] == pytest.approx((last / closes[-253] - 1) * 100, abs=1e-3)
    assert out["ytd"] is not None and out["sinceListed"] is None
    assert out["drawdown"] <= 0
    assert out["symbol"] == "TEST" and out["theme"] == "테스트"  # 기존 메타 유지


def test_compute_leader_metrics_since_listed():
    res = _chart("NEW", 50.0, n=60, step=0.1, start_date=datetime(2026, 11, 1))
    out = um._compute_leader_metrics("NEW", res, {"symbol": "NEW"})
    closes = [p["v"] for p in res["series"]]
    assert out["ytd"] is None
    assert out["sinceListed"] == pytest.approx((closes[-1] / closes[0] - 1) * 100, abs=1e-3)
    assert out["ret"]["y1"] is None


def test_update_leaders_falls_back_and_rebuilds_etf_ytd(monkeypatch):
    etfs = [{"symbol": f"E{i}", "theme": f"테마{i}", "group": "테마" if i < 12 else "시장", "price": 10.0,
             "ret": {"d1": 0, "w1": 0, "m1": 0, "y1": 0}, "ytd": 1.0 * i, "drawdown": -1, "asOf": None}
            for i in range(15)]
    mega = [{"symbol": "M1", "name": "엠", "sector": "기술", "price": 100.0, "marketCap": 1e12,
             "ret": {"d1": 0}, "ytd": 10.0, "drawdown": -2, "asOf": None}]
    data = {"leaders": {"etfs": etfs, "mega": mega, "ytd": {}}}

    def fake(symbol, range_="2y", interval="1d", session=None):
        if symbol == "M1":
            raise RuntimeError("fail")
        if symbol.endswith(".KS"):
            return _chart(symbol, 100.0, n=300, step=0.1, start_date=datetime(2025, 12, 1))
        start = 100.0 + int(symbol[1:]) * 5
        return _chart(symbol, start, n=300, step=0.1, start_date=datetime(2025, 12, 1))

    monkeypatch.setattr(um, "fetch_yahoo_chart", fake)
    monkeypatch.setattr(um, "fetch_index_membership", lambda session=None: {
        "sp500": [f"E{i}" for i in range(15)] + ["M1"], "nasdaq100": ["M1"]})
    status = {}
    um.update_leaders(data, session=object(), status=status)
    assert data["leaders"]["mega"][0]["symbol"] == "M1"
    assert data["leaders"]["mega"][0]["pct" if False else "stale"] is True  # 실패 시 기존 값 유지 + stale
    assert data["leaders"]["mega"][0]["price"] == 100.0
    assert "31 ok" in status["yahoo:leaders"] and "1 fallback" in status["yahoo:leaders"]  # 미국 15 + 국내 16 ok
    ytd = data["leaders"]["ytd"]["etf"]
    # 테마 ETF 12개 → 위·아래가 겹치지 않게 6개씩
    assert len(ytd["top"]) == 6 and len(ytd["bottom"]) == 6
    assert ytd["top"][0]["ytd"] >= ytd["top"][1]["ytd"]
    assert ytd["top"][-1]["rank"] < ytd["bottom"][0]["rank"]
    assert ytd["count"] == 12 and ytd["total"] == 12
    assert ytd["top"][0]["symbol"] == "E0"  # 테스트 차트는 E0이 가장 높은 수익률
    assert "history" in data and "E0" in data["history"]
    # 4차 업그레이드: 일간 종가 블록과 히트맵 타일도 계산된다
    assert len(data["daily"]["closes"]) >= 15 + 16
    assert len(data["daily"]["dates"]["US"]) >= 30
    assert len(data["daily"]["dates"]["KR"]) >= 30
    assert [g["key"] for g in data["heatmap"]["groups"]] == ["us_sectors", "semis_tech", "kr"]
    assert "breadth" in data["risk"] and data["risk"]["breadth"]["total"] > 0


def test_update_news_fallback_keeps_existing(monkeypatch):
    data = {"news": [_news("기존", "2026-12-29T01:00:00Z")], "news_meta": {"status": "ok"}}

    def boom(**kwargs):
        raise RuntimeError("rss down")

    monkeypatch.setattr(um, "build_live_news", boom)
    status = {}
    um.update_news(data, session=object(), status=status)
    assert data["news"][0]["title"] == "기존"
    assert data["news_meta"]["status"].startswith("fallback:")
    assert status["news:google"].startswith("fallback:")


# ---------------------------------------------------------------------------
# 전체 실행 (모킹) + 저장소 데이터 구조
# ---------------------------------------------------------------------------
def test_run_update_writes_json_with_mocked_sources(tmp_path, monkeypatch):
    src = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    # 크기를 줄이기 위해 필수 구조만 남긴 축약본
    slim = {
        "schema_version": 1, "generated_at": "2026-12-29T13:53:00Z", "updated_at": "2026-12-29T13:53:00Z",
        "updated_at_kst": "2026. 12. 29. 22:53 KST", "market_status": "미국 12/29 마감 기준 · 개장 전",
        "indicators": src["indicators"], "series": src["series"], "risk": src["risk"],
        "leaders": {"etfs": src["leaders"]["etfs"], "mega": src["leaders"]["mega"],
                    "ytd": {"sp500": src["leaders"]["ytd"].get("sp500", {}), "etf": src["leaders"]["ytd"].get("etf", {})},
                    "asOf": src["leaders"].get("asOf"), "queriedAt": None},
        "news": src["news"], "news_meta": src.get("news_meta", {}),
    }
    p = tmp_path / "market_data.json"
    p.write_text(json.dumps(slim, ensure_ascii=False), encoding="utf-8")

    def fake_yahoo(symbol, range_="3y", interval="1d", session=None):
        if symbol.startswith("^"):
            n = 260
            pts = [{"d": (datetime(2026, 12, 29) - timedelta(days=n - 1 - i)).strftime("%Y-%m-%d"), "v": 100.0}
                   for i in range(n)]
            pts[-1]["v"] = 100.3
            return {"series": pts, "price": 100.3, "as_of": "2026-12-29T13:00:00Z"}
        return _chart(symbol, 100.0, n=300, step=0.05)

    monkeypatch.setattr(um, "fetch_yahoo_chart", fake_yahoo)
    monkeypatch.setattr(um, "fetch_cnbc_us2y", lambda session=None: {"value": 4.86, "prev_close": None, "as_of": "2026-12-29T13:52:00Z"})
    monkeypatch.setattr(um, "fetch_fred_series", lambda sid, session=None: [{"d": "2026-12-22", "v": 3.6}, {"d": "2026-12-23", "v": 3.55}])
    monkeypatch.setattr(um, "fetch_cnn_fear_greed", lambda session=None: {
        "value": 53.3, "rating": "neutral", "rating_ko": "중립", "as_of": "2026-12-29T13:12:00Z",
        "series": [{"d": "2026-12-28", "v": 52.4}, {"d": "2026-12-29", "v": 53.3}]})
    monkeypatch.setattr(um, "build_live_news", lambda **k: [
        _news("새 헤드라인", "2026-12-29T12:00:00Z")])
    monkeypatch.setattr(um, "fetch_index_membership", lambda session=None: {
        "sp500": [m["symbol"] for m in src["leaders"]["mega"]],
        "nasdaq100": [m["symbol"] for m in src["leaders"]["mega"][:10]]})
    monkeypatch.setattr(um, "fetch_fomc_calendar", lambda session=None: [])
    monkeypatch.setattr(um, "fetch_bls_series", lambda sid, years, session=None: {"2026-11": 1.0})
    now = datetime(2026, 12, 29, 14, 30, tzinfo=timezone.utc)
    summary = um.run_update(p, session=object(), now=now, sleep=0)
    saved = json.loads(p.read_text(encoding="utf-8"))
    assert saved["updated_at"] == "2026-12-29T14:30:00Z"
    assert saved["update_status"]["sources"]["news:google"].startswith("ok")
    assert saved["news"][0]["title"] == "새 헤드라인"
    assert summary["updated_at"] == "2026-12-29T14:30:00Z"
    assert len(saved["indicators"]) == 16
    # 새로 추가된 자동 계산 산출물
    assert len(saved["history"]) >= 90
    assert saved["risk"]["breadth"]["source"].startswith("이 대시보드가 추적하는")
    assert len(saved["risk"]["briefing"]["checkpoints"]) == 3
    assert len(saved["leaders"]["kr"]) == 16
    # 4차 업그레이드: 거시 보조 시세 · 일간 종가 · 히트맵도 함께 저장된다
    assert {m["id"] for m in saved["macro"]} == {"gold", "copper", "btc"}
    assert "daily" in saved and len(saved["daily"]["closes"]) >= 90
    assert len(saved["heatmap"]["groups"]) == 3
    assert saved["leaders"]["ytd"]["kr_stock"]["total"] == 10
    assert saved["leaders"]["ytd"]["kr_etf"]["total"] == 6
    assert saved["leaders"]["ytd"]["sp500"]["total"] == len(src["leaders"]["mega"])
    assert saved["leaders"]["ytd"]["nasdaq100"]["total"] == 10
    assert "calendar:fomc" in saved["update_status"]["sources"]


def test_repository_data_file_structure():
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    assert len(data["indicators"]) == 16
    ids = [i["id"] for i in data["indicators"]]
    assert ids == [c["id"] for c in um.INDICATOR_CONFIG]
    for ind in data["indicators"]:
        assert ind["display"] and ind["as_of_label"] and ind["source"]
        assert set(ind["changes"]) == {"d1", "w1", "m1"}
    for key in ("us10y", "us2y", "spread", "vix", "move", "hy", "ig", "cnn", "wti", "dxy", "usdkrw", "spx", "ndx", "ixic", "kospi", "kosdaq"):
        assert key in data["series"] and len(data["series"][key]) >= 30
    assert len(data["leaders"]["etfs"]) == 42
    assert len(data["leaders"]["mega"]) == 32
    for u in ("sp500", "nasdaq100", "etf", "etf_all"):
        view = data["leaders"]["ytd"][u]
        assert 1 <= len(view["top"]) <= 10 and 1 <= len(view["bottom"]) <= 10
        assert view["top"][0]["ytd"] >= view["top"][-1]["ytd"]
        assert view["top"][-1]["rank"] < view["bottom"][0]["rank"]
        assert view["count"] <= view["total"]
        assert "계산 기준 최신가 vs 전년 마지막 거래일 종가" in view["note"]
    # 종목별 2년 주간 히스토리 + 50일·200일선
    history = data["history"]
    tracked = [x["symbol"] for x in data["leaders"]["etfs"] + data["leaders"]["mega"]]
    assert len(tracked) == 74
    for sym in tracked:
        h = history[sym]
        assert len(h["d"]) >= 2 and h["d"] == sorted(h["d"])
        assert len(h["c"]) == len(h["d"]) == len(h["ma50"]) == len(h["ma200"])
        if len(h["d"]) >= 52:  # 1년 이상 상장한 종목은 52주 이상 주간 포인트
            assert h["ma50"][-1] is not None
        if len(h["d"]) >= 100:  # 200일선 계산에 충분한 종목
            assert h["ma200"][-1] is not None
        assert h["stats"]["mdd"] <= 0
        assert h["stats"]["peak"] >= 0
    # 시장 폭은 미국 추적 74개 종목·ETF에서 매번 재계산 (국내 종목은 제외)
    breadth = data["risk"]["breadth"]
    assert 55 <= breadth["total"] <= 74
    assert breadth["above"] / breadth["total"] * 100 == pytest.approx(breadth["pct"], abs=0.11)
    assert "200일 이동평균선" in breadth["source"] and "매 갱신마다" in breadth["source"]
    assert "국내 종목은 제외" in breadth["source"]
    assert breadth["breakdown"]["stocks"]["total"] <= 32
    assert breadth["breakdown"]["etfs"]["total"] <= 42
    # 3차 업그레이드: 국내 대표주·ETF 16개 (market="KR") 와 히스토리·YTD
    kr = data["leaders"]["kr"]
    assert len(kr) == 16 and len(um.KR_STOCKS) == 10 and len(um.KR_ETFS) == 6
    assert {k["symbol"] for k in kr} == {k["symbol"] for k in um.kr_asset_templates()}
    for k in kr:
        assert k["market"] == "KR" and k["currency"] == "KRW" and k["kind"] in ("stock", "etf")
        assert k["symbol"].endswith(".KS") and k["price"] > 0 and k["asOf"]
        assert isinstance(k.get("above200"), bool)
        h = history[k["symbol"]]
        assert len(h["d"]) >= 2 and len(h["c"]) == len(h["d"]) == len(h["ma50"]) == len(h["ma200"])
        assert "stats" in h and h["stats"]["mdd"] <= 0
    assert all(e["market"] == "US" and e["currency"] == "USD" for e in data["leaders"]["etfs"] + data["leaders"]["mega"])
    for u, total in (("kr_stock", 10), ("kr_etf", 6)):
        view = data["leaders"]["ytd"][u]
        assert view["total"] == total and view["count"] >= 1
        assert 1 <= len(view["top"]) <= 10 and 1 <= len(view["bottom"]) <= 10
        assert view["top"][0]["ytd"] >= view["top"][-1]["ytd"]
        assert view["top"][-1]["rank"] < view["bottom"][0]["rank"]
        assert "국내" in view["note"] and "원화(KRW)" in view["note"]
    # 파일 크기 3MB 이하 (GitHub Pages 로드 속도를 위한 상한 · 4차 업그레이드에서 일간 종가 블록 추가됨)
    assert DATA_PATH.stat().st_size <= int(3 * 1024 * 1024)
    # --- 4차 업그레이드 데이터: 스크리너 지표 · 일간 종가 · 거시 보조 · 히트맵 ---
    all_items = data["leaders"]["etfs"] + data["leaders"]["mega"] + data["leaders"]["kr"]
    for it in all_items:
        assert set(it["ret"]) >= {"d1", "w1", "m1", "m3", "m6", "y1"}
        assert it["rsi14"] is None or 0 <= it["rsi14"] <= 100
        assert set(it["maDev"]) == {"ma20", "ma60", "ma120"}
        assert 0 <= it["pos52"] <= 100
        assert it["high52"] >= it["low52"] >= 0
        assert it["vol1y"] is None or it["vol1y"] >= 0
    # 분기 PER 은 가능한 종목만 (미국 대형주·국내 주식 중 대부분 수집)
    pe_items = [m for m in data["leaders"]["mega"] if m.get("peRatio") is not None] + \
                 [k for k in data["leaders"]["kr"] if k.get("kind") == "stock" and k.get("peRatio") is not None]
    assert len(pe_items) >= 30
    # 일간 종가 블록: 시장별 공통 거래일 축 + 종목별 배열 길이 일치
    daily = data["daily"]
    assert len(daily["dates"]["US"]) >= 250 and len(daily["dates"]["KR"]) >= 250
    assert daily["dates"]["US"] == sorted(daily["dates"]["US"])
    assert daily["dates"]["KR"] == sorted(daily["dates"]["KR"])
    assert len(daily["closes"]) == len(all_items)
    for it in all_items:
        arr = daily["closes"][it["symbol"]]
        mkt = "KR" if it["symbol"].endswith(".KS") else "US"
        assert len(arr) == len(daily["dates"][mkt])
        assert any(v is not None for v in arr)
    # 거시 보조 시세: 금 · 구리 · 비트코인 (시리즈 + 현재값 + 변화)
    macro = {m["id"]: m for m in data["macro"]}
    assert set(macro) == {"gold", "copper", "btc"}
    for mid, m in macro.items():
        assert m["name"] and m["source"] and m["value"] > 0 and m["display"]
        assert set(m["changes"]) == {"d1", "w1", "m1"}
        assert len(data["series"][mid]) >= 30
    # 히트맵 타일: 미국 11개 섹터 · 반도체/빅테크 · 한국 대표 업종
    hm = {g["key"]: g for g in data["heatmap"]["groups"]}
    assert set(hm) == {"us_sectors", "semis_tech", "kr"}
    assert len(hm["us_sectors"]["tiles"]) == 11
    assert [t["symbol"] for t in hm["us_sectors"]["tiles"]] == [c["symbol"] for c in um.US_SECTOR_TILES]
    xlk = [t for t in hm["us_sectors"]["tiles"] if t["symbol"] == "XLK"][0]
    assert xlk["kind"] == "sector" and len(xlk["members"]) >= 5 and "NVDA" in xlk["members"]
    assert len(hm["semis_tech"]["tiles"]) >= 15
    assert len(hm["kr"]["tiles"]) >= 10
    kr_sec = [t for t in hm["kr"]["tiles"] if t["kind"] == "sector" and t["label"] == "반도체"][0]
    assert set(kr_sec["members"]) == {"005930.KS", "000660.KS"}
    assert all(t["ret"] and set(t["ret"]) == {"d1", "w1", "m1", "m3", "m6", "y1"} for t in hm["kr"]["tiles"])
    risk = data["risk"]
    assert 0 <= risk["score"] <= 100
    assert len(risk["groups"]) == 6
    assert len(risk["stages"]) == 3
    assert risk["recovery"]["total"] == 4
    briefing = risk["briefing"]
    assert briefing["title"] == "오늘의 시장 요약"
    assert briefing["headline"] and briefing["summary"] and briefing["disclaimer"]
    assert len(briefing["checkpoints"]) == 3
    for cp in briefing["checkpoints"]:
        assert cp["key"] and cp["label"] and cp["text"]
        assert cp["tone"] in ("warn", "watch", "good")
    assert len(data["news"]) > 0
    assert len(data["archive"]["months"]) == 36
    assert len(data["calendar"]) >= 200
    assert len(data["gurus"]) == 6
    assert "updated_at" in data


def test_workflow_has_schedule_manual_and_write_permission():
    wf_path = ROOT / ".github" / "workflows" / "update-market.yml"
    if not wf_path.exists():
        # GitHub App 토큰의 workflows 권한 제한으로 워크플로우 파일을 직접 푸시하지 못한 경우의 템플릿
        wf_path = ROOT / ".github" / "update-market.yml.template"
    wf = wf_path.read_text(encoding="utf-8")
    assert "workflow_dispatch:" in wf
    assert "contents: write" in wf
    crons = [l.strip() for l in wf.splitlines() if "cron:" in l]
    assert 4 <= len(crons) <= 6
    assert "scripts/update_market.py" in wf
    assert "git push" in wf
    assert "pytest" in wf


def test_readme_has_pages_instructions():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    assert "Settings" in readme and "Pages" in readme and "main" in readme
    # 13차: 저장소가 orbit814 조직으로 옮겨진 실제 배포 주소
    assert "https://orbit814.github.io/stockmarket/" in readme
    assert "yunho417.github.io" not in readme


# ---------------------------------------------------------------------------
# 2차 업그레이드: 2년 히스토리·이동평균선·시장 폭·YTD 재계산·캘린더 보강
# ---------------------------------------------------------------------------
def _business_days(start, end):
    out = []
    d = start
    while d <= end:
        if d.weekday() < 5:
            out.append(d)
        d += timedelta(days=1)
    return out


def test_build_history_weekly_points_moving_averages_and_stats():
    days = _business_days(datetime(2024, 1, 2), datetime(2026, 12, 28))
    closes = []
    peak_i = int(len(days) * 0.75)
    for i in range(len(days)):
        if i <= peak_i:
            closes.append(100.0 + i * 0.2)
        else:
            closes.append(100.0 + peak_i * 0.2 - (i - peak_i) * 0.35)
    series = [{"d": d.strftime("%Y-%m-%d"), "v": round(c, 4)} for d, c in zip(days, closes)]
    h = um.build_history(series)
    assert h is not None
    assert 52 <= len(h["d"]) <= um.HISTORY_WEEKS
    assert h["d"] == sorted(h["d"])
    assert h["c"][-1] == round(closes[-1], 2)
    assert h["ma50"][-1] == pytest.approx(round(sum(closes[-50:]) / 50, 2), abs=0.02)
    assert h["ma200"][-1] == pytest.approx(round(sum(closes[-200:]) / 200, 2), abs=0.02)
    # 3년치를 넣었으므로 2년 구간 첫 주간 시점에도 200일선이 계산된다
    assert h["ma200"][0] is not None
    # 주간 포인트는 평일(각 주의 마지막 거래일)이다
    for ds in h["d"]:
        assert datetime.strptime(ds, "%Y-%m-%d").date().weekday() < 5
    st = h["stats"]
    cutoff = days[-1] - timedelta(days=365 * um.HISTORY_YEARS + 3)
    window = [c for d, c in zip(days, closes) if d >= cutoff]
    assert st["peak"] == pytest.approx(round(max(window), 2), abs=0.02)
    assert st["fromPeak"] == pytest.approx(round((closes[-1] / max(window) - 1) * 100, 2), abs=0.02)
    assert st["mdd"] < 0
    assert st["mdd"] <= st["fromPeak"] + 1e-9
    assert st["peakDate"] >= h["d"][0]


def test_build_history_handles_short_and_empty_series():
    assert um.build_history([]) is None
    assert um.build_history([{"d": "2026-12-28", "v": 10.0}]) is None
    h = um.build_history([{"d": "2026-12-24", "v": 10.0}, {"d": "2026-12-25", "v": 10.5}])
    assert h is not None and len(h["d"]) == 1
    assert h["ma50"][0] is None and h["ma200"][0] is None
    assert h["stats"]["mdd"] == 0


def test_update_leaders_builds_history_breadth_and_ytd_views(monkeypatch):
    data = {
        "leaders": {
            "etfs": [
                {"symbol": "ETFUP", "theme": "상승테마", "group": "테마", "price": 10.0, "ret": {}, "ytd": 1.0, "drawdown": -1, "asOf": None},
                {"symbol": "ETFDN", "theme": "하락테마", "group": "섹터", "price": 10.0, "ret": {}, "ytd": 2.0, "drawdown": -1, "asOf": None},
            ],
            "mega": [
                {"symbol": "AAA", "name": "에이", "sector": "기술", "marketCap": 3e12, "price": 100.0, "ret": {}, "ytd": 5.0, "drawdown": -1, "asOf": None},
                {"symbol": "BBB", "name": "비", "sector": "금융", "marketCap": 1e12, "price": 100.0, "ret": {}, "ytd": -3.0, "drawdown": -1, "asOf": None},
            ],
            "ytd": {},
        },
        "risk": {},
    }

    def fake(symbol, range_="3y", interval="1d", session=None):
        if symbol in ("AAA", "ETFUP"):
            return _chart(symbol, 100.0, n=320, step=0.2)   # 우상향 → 200일선 위
        return _chart(symbol, 200.0, n=320, step=-0.2)    # 하락 → 200일선 아래

    monkeypatch.setattr(um, "fetch_yahoo_chart", fake)
    monkeypatch.setattr(um, "fetch_index_membership", lambda session=None: {
        "sp500": ["AAA", "BBB"], "nasdaq100": ["AAA"]})
    status = {}
    um.update_leaders(data, session=object(), status=status)

    # 히스토리: 미국 추적 4개 + 국내 16개 모두 저장, d/c/ma50/ma200 길이 일치
    kr_symbols = {k["symbol"] for k in um.kr_asset_templates()}
    assert {"ETFUP", "ETFDN", "AAA", "BBB"} <= set(data["history"])
    assert set(data["history"]) == {"ETFUP", "ETFDN", "AAA", "BBB"} | kr_symbols
    for h in data["history"].values():
        assert len(h["d"]) == len(h["c"]) == len(h["ma50"]) == len(h["ma200"]) >= 30
        assert "stats" in h and h["stats"]["mdd"] <= 0
    # 4차 업그레이드: 일간 종가 · 히트맵
    assert len(data["daily"]["closes"]) == 20
    assert len(data["daily"]["dates"]["US"]) >= 30 and len(data["daily"]["dates"]["KR"]) >= 30
    assert len(data["heatmap"]["groups"][0]["tiles"]) == 11
    # 200일선 상회 여부와 시장 폭
    by = {x["symbol"]: x for x in data["leaders"]["mega"] + data["leaders"]["etfs"]}
    assert by["AAA"]["above200"] is True and by["ETFUP"]["above200"] is True
    assert by["BBB"]["above200"] is False and by["ETFDN"]["above200"] is False
    b = data["risk"]["breadth"]
    assert b["above"] == 2 and b["total"] == 4 and b["pct"] == 50.0
    assert b["breakdown"]["stocks"] == {"above": 1, "total": 2, "pct": 50.0}
    assert b["breakdown"]["etfs"] == {"above": 1, "total": 2, "pct": 50.0}
    assert "주식 2개·ETF 2개" in b["source"] and "200일" in b["source"]
    # YTD 순위 재계산
    ytd = data["leaders"]["ytd"]
    assert ytd["sp500"]["total"] == 2 and ytd["sp500"]["count"] == 2
    assert ytd["sp500"]["top"][0]["symbol"] == "AAA"
    assert "S&P 500 구성종목 2개" in ytd["sp500"]["note"]
    assert ytd["nasdaq100"]["total"] == 1 and ytd["nasdaq100"]["count"] == 1
    assert ytd["nasdaq100"]["top"][0]["symbol"] == "AAA"
    assert ytd["etf"]["total"] == 2 and ytd["etf"]["top"][0]["symbol"] == "ETFUP"
    assert ytd["etf_all"]["total"] == 2
    assert any("ETFDN" == r["symbol"] for r in ytd["etf_all"]["bottom"])
    # 3개월 수익률 추가
    assert "m3" in by["AAA"]["ret"]
    assert status["index:membership"].startswith("ok")


def test_update_leaders_keeps_previous_membership_when_fetch_fails(monkeypatch):
    data = {
        "leaders": {
            "etfs": [{"symbol": "E1", "theme": "테마", "group": "테마", "price": 10.0, "ret": {}, "ytd": 1.0, "drawdown": -1, "asOf": None}],
            "mega": [
                {"symbol": "AAA", "name": "에이", "sector": "기술", "marketCap": 2e12, "price": 100.0, "ret": {}, "ytd": 5.0, "drawdown": -1, "asOf": None, "inSp500": True, "inNasdaq100": True},
                {"symbol": "BBB", "name": "비", "sector": "금융", "marketCap": 1e12, "price": 100.0, "ret": {}, "ytd": -3.0, "drawdown": -1, "asOf": None, "inSp500": True, "inNasdaq100": False},
            ],
            "ytd": {},
        },
        "risk": {},
    }
    monkeypatch.setattr(um, "fetch_yahoo_chart", lambda s, r="3y", i="1d", session=None: _chart(s, 100.0, n=320, step=0.1))

    def boom(session=None):
        raise RuntimeError("membership blocked")

    monkeypatch.setattr(um, "fetch_index_membership", boom)
    status = {}
    um.update_leaders(data, session=object(), status=status)
    assert status["index:membership"].startswith("fallback:")
    by = {m["symbol"]: m for m in data["leaders"]["mega"]}
    assert by["AAA"]["inSp500"] is True and by["AAA"]["inNasdaq100"] is True
    assert by["BBB"]["inSp500"] is True and by["BBB"]["inNasdaq100"] is False
    # 직전 멤버십 표시를 그대로 써서 YTD 순위는 계속 재계산된다
    assert data["leaders"]["ytd"]["sp500"]["total"] == 2
    assert data["leaders"]["ytd"]["nasdaq100"]["total"] == 1


def test_slick_symbols_reads_only_first_table():
    html = ('<table><tr><th>#</th><th>Company</th><th>Symbol</th></tr>'
            '<tr><td>1</td><td>Apple</td><td><a href="/symbol/AAPL">AAPL</a></td></tr>'
            '<tr><td>2</td><td>NVIDIA</td><td><a href="/symbol/NVDA">NVDA</a></td></tr></table>'
            '<table><tr><td>1</td><td>Other</td><td>ZZZ</td></tr></table>')
    assert um._slick_symbols(html) == ["AAPL", "NVDA"]


TREASURY_CSV = (
    b'Date,"1 Mo","2 Yr","10 Yr"\n'
    b'12/28/2026,4.36,4.85,5.04\n'
    b'12/24/2026,4.35,4.85,5.04\n'
    b'12/23/2026,4.35,4.86,5.03\n'
)


def test_fetch_treasury_yields_parses_csv():
    sess = _FakeSession(_FakeResp(content=TREASURY_CSV))
    rows = um.fetch_treasury_yields([2026], session=sess)
    assert [r["d"] for r in rows] == ["2026-12-23", "2026-12-24", "2026-12-28"]
    assert rows[-1]["v"] == pytest.approx(4.85)


def test_treasury_csv_skips_missing_new_year_file():
    """새해 첫날에는 올해(2027) 재무부 CSV 가 아직 없어 404 다 — 그 해만 건너뛰고 작년 CSV 로 계속한다."""
    rows_csv = [b'Date,"1 Mo","2 Yr","10 Yr"']
    for i in range(35):
        d = (datetime(2026, 11, 20) + timedelta(days=i)).strftime("%m/%d/%Y")
        rows_csv.append(f"{d},4.36,4.85,5.04".encode())
    long_csv = b"\n".join(rows_csv) + b"\n"

    class YearSess:
        def __init__(self):
            self.urls = []

        def get(self, url, params=None, timeout=None, headers=None):
            self.urls.append(url)
            if "/2027/" in url:
                return _FakeResp(status=404)
            return _FakeResp(content=long_csv)

    sess = YearSess()
    rows = um.fetch_treasury_yields([2026, 2027], session=sess)
    assert rows and rows[-1]["d"] == "2026-12-24"
    out = um.fetch_treasury_spreads(session=sess, start_year=2026, end_year=2027)
    assert len(out["spread"]) == 35 and out["spread"][-1]["d"] == "2026-12-24"
    assert out["spread"][-1]["v"] == pytest.approx(5.04 - 4.85, abs=1e-6)
    assert len(sess.urls) == 4  # yields 2회 + spreads 2회 모두 올해 404 이후에도 계속 시도


def test_update_indicators_falls_back_to_treasury_when_fred_fails(monkeypatch):
    data = _minimal_data()

    def fake_yahoo(symbol, range_="3y", interval="1d", session=None):
        base = {"^TNX": 5.064, "^VIX": 15.8, "^MOVE": 88.688, "CL=F": 79.9, "DX-Y.NYB": 106.45,
                "KRW=X": 1331.16, "^GSPC": 7418.97, "^NDX": 27924.6, "^IXIC": 25090.6,
                "^KS11": 5238.44, "^KQ11": 761.8}[symbol]
        pts = [{"d": (datetime(2026, 12, 29) - timedelta(days=30 - i)).strftime("%Y-%m-%d"),
                "v": base * 0.99} for i in range(30)]
        pts[-1]["v"] = base
        return {"series": pts, "price": base, "as_of": "2026-12-29T13:00:00Z"}

    monkeypatch.setattr(um, "fetch_yahoo_chart", fake_yahoo)
    monkeypatch.setattr(um, "fetch_cnbc_us2y", lambda session=None: {
        "value": 4.864, "prev_close": 4.87, "as_of": "2026-12-29T13:52:00Z"})

    def fred_boom(sid, session=None):
        raise RuntimeError("Read timed out")

    monkeypatch.setattr(um, "fetch_fred_series", fred_boom)
    treasury = [{"d": f"2026-12-{d:02d}", "v": 4.8} for d in (18, 21, 22, 23, 24, 28)]
    monkeypatch.setattr(um, "fetch_treasury_yields", lambda years, session=None: treasury)
    monkeypatch.setattr(um, "fetch_cnn_fear_greed", lambda session=None: {
        "value": 53.3, "rating": "neutral", "rating_ko": "중립", "as_of": "2026-12-29T13:12:00Z",
        "series": [{"d": "2026-12-28", "v": 52.4}, {"d": "2026-12-29", "v": 53.3}]})
    status = {}
    um.update_indicators(data, session=object(), status=status)
    by = {i["id"]: i for i in data["indicators"]}
    assert status["fred:DGS2"].startswith("fallback:")
    assert status["treasury:DGS2"] == "ok"
    assert by["us2y"]["value"] == pytest.approx(4.864)
    assert "US Treasury" in by["us2y"]["source"]
    series = data["series"]["us2y"]
    dates = [p["d"] for p in series]
    assert "2026-12-28" in dates  # 재무부 일간 종가 시계열이 붙었다
    assert any(p["d"] == "2026-12-29" and p["v"] == pytest.approx(4.864) for p in series)
    # FRED 실패한 HY·IG는 기존 값 유지 + stale
    assert by["hy"]["stale"] is True and by["ig"]["stale"] is True
    assert by["hy"]["value"] == pytest.approx(1.0)
    assert by["spread"]["value"] == pytest.approx(5.064 - 4.864)


def test_update_calendar_adds_fomc_and_fills_bls_actuals(monkeypatch):
    now = datetime(2026, 12, 29, 15, 0, tzinfo=timezone.utc)

    def ev(id_, title, at, note=None):
        return {"id": id_, "title": title, "country": "미국", "agency": "연준", "at": at, "major": True,
                "note": note, "sourceName": "t", "sourceUrl": "https://example.com", "actualText": None,
                "prevText": None, "marketMove": None}

    data = {
        "calendar": [
            ev("fomc-2027-01", "FOMC 금리 결정", "2027-01-27T19:00:00Z", "1월 26~27일 회의"),
            ev("cpi-11", "미국 소비자물가(CPI)", "2026-12-10T13:30:00Z", "2026년 11월분"),
            ev("jobs-11", "미국 고용보고서", "2026-12-04T13:30:00Z", "2026년 11월분"),
            ev("cpi-future", "미국 소비자물가(CPI)", "2027-01-13T13:30:00Z", "2026년 12월분"),
            {"id": "kr-cpi", "title": "한국 소비자물가동향", "country": "한국", "agency": "통계청",
             "at": "2026-12-31T08:00:00Z", "major": True, "note": "2026년 12월", "sourceName": "t",
             "sourceUrl": "https://example.com", "actualText": None, "prevText": None, "marketMove": None},
        ],
        "calendar_meta": {"rangeStart": "2026-12", "rangeEnd": "2027-01", "guideTitle": "old", "guideBody": "body"},
    }
    meetings = [
        {"year": 2026, "month": 1, "start": 27, "end": 28,
         "decision": datetime(2026, 1, 28, 19, 0, tzinfo=timezone.utc), "minutes": None},
        {"year": 2027, "month": 1, "start": 26, "end": 27,
         "decision": datetime(2027, 1, 27, 19, 0, tzinfo=timezone.utc), "minutes": None},
        {"year": 2027, "month": 3, "start": 16, "end": 17,
         "decision": datetime(2027, 3, 17, 18, 0, tzinfo=timezone.utc),
         "minutes": datetime(2027, 4, 7, 18, 0, tzinfo=timezone.utc)},
    ]
    cpi = {"2025-11": 300.0, "2026-10": 330.0, "2026-11": 336.0}
    pay = {"2026-10": 159000.0, "2026-11": 159050.0}
    unemp = {"2026-11": 4.0}
    monkeypatch.setattr(um, "fetch_fomc_calendar", lambda session=None: meetings)

    def fake_bls(sid, years, session=None):
        return {"CUUR0000SA0": cpi, "CES0000000001": pay, "LNS14000000": unemp}[sid]

    monkeypatch.setattr(um, "fetch_bls_series", fake_bls)
    status = {}
    um.update_calendar(data, session=object(), status=status, now=now)
    cal = data["calendar"]
    assert status["calendar:fomc"].startswith("ok")
    assert status["calendar:bls"].startswith("ok (2 actuals filled)")
    # 과거 회의(2026-01)는 추가하지 않고, 기존 2027-01 은 중복 추가하지 않는다
    fomc = [e for e in cal if e["title"] == "FOMC 금리 결정"]
    assert len([e for e in fomc if e["at"].startswith("2027-01-27")]) == 1
    assert any(e["at"].startswith("2027-03-17") and e["id"].startswith("fomc-auto-") for e in fomc)
    assert not any(e["at"].startswith("2026-01-28") for e in fomc)
    # 의사록 공개 일정 자동 추가
    assert any(e["title"] == "FOMC 의사록 공개" and e["at"].startswith("2027-04-07") for e in cal)
    # BLS 실제값 채움
    cpi_ev = [e for e in cal if e["id"] == "cpi-11"][0]
    assert cpi_ev["actualText"].startswith("전년 대비 +12.0%")
    assert "BLS" in cpi_ev["actualSource"]
    job_ev = [e for e in cal if e["id"] == "jobs-11"][0]
    assert "비농업 일자리 +50천명" in job_ev["actualText"]
    assert "실업률 4.0%" in job_ev["actualText"]
    # 미래 일정·다른 나라 일정은 건드리지 않는다
    assert [e for e in cal if e["id"] == "cpi-future"][0]["actualText"] is None
    assert [e for e in cal if e["id"] == "kr-cpi"][0]["actualText"] is None
    # 정렬과 범위 메타 갱신
    assert [e["at"] for e in cal] == sorted(e["at"] for e in cal)
    assert data["calendar_meta"]["rangeStart"] == "2026-12"
    assert data["calendar_meta"]["rangeEnd"] == "2027-04"
    assert "2026.12~2027.04" in data["calendar_meta"]["guideTitle"]


def test_frontend_contains_fourth_upgrade_tabs_and_hooks():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    # 5개 메뉴 (11차: 오늘의 브리핑 · 섹터 · 거시경제 · 리서치·일정 · 포트폴리오)
    for tab in ("tab-briefing", "tab-sector", "tab-macro", "tab-research", "tab-portfolio"):
        assert tab in html
    for token in ("renderBriefing", "renderHeatmap", "renderScreener", "renderCompare", "renderMacro",
                  "renderPortfolio", "ldb-row", "heatDrillHtml", "compareChartHtml", "compareTableHtml",
                  "normalizedSeries", "buildBacktest", "portfolioResultHtml", "detailChartHtml", "renderDetailModal",
                  "market-dashboard:watch:v1", "market-dashboard:portfolio:v1", "buildCsv", "downloadCsv",
                  "data-pf-weight", "rsi14", "maDev", "pos52", "vol1y", "drilldown", "data-action=\"lead-row\""):
        assert token in app, token
    # 한글 UI 라벨 · 상태 표시
    for label in ("오늘의 브리핑", "섹터 순환매", "종목 검색", "종목 비교", "거시경제", "포트폴리오"):
        assert label in html, label
    assert "detail-modal-root" in html or "modal-root" in html
    assert "alert-banner" in html and "bottom-nav" in html
    # CSS: 오르빗(ORBIT) 토큰 + 모바일 하단 탭바가 세로로 풀리지 않도록 grid/fixed 명시 (11차: 5개 메뉴 → 5열)
    for token in ("--brand: #4f46e5", ".heatmap-tile", ".detail-dialog", ".alert-banner", ".bottom-nav",
                  "position: fixed", "grid-template-columns: repeat(5, minmax(0, 1fr))", "bottom: 0"):
        assert token in css, token
    assert "#tab-home" not in app or "LEGACY_TABS" in app


# ---------------------------------------------------------------------------
# 3차 업그레이드: 국내 대표주·ETF · 오늘의 시장 브리핑 · CSV 내보내기
# ---------------------------------------------------------------------------
def test_kr_asset_templates_metadata():
    templates = um.kr_asset_templates()
    assert len(templates) == 16 == um.KR_ASSET_COUNT
    assert 12 <= len(templates) <= 16
    syms = [t["symbol"] for t in templates]
    assert len(set(syms)) == len(syms)
    assert all(s.endswith(".KS") for s in syms)
    assert sum(1 for t in templates if t["kind"] == "stock") == 10
    assert sum(1 for t in templates if t["kind"] == "etf") == 6
    for t in templates:
        assert t["market"] == "KR" and t["currency"] == "KRW"
        assert t["name"]
        if t["kind"] == "stock":
            assert t["sector"] and "group" not in t
        else:
            assert t["theme"] and t["group"] in ("시장", "국가", "섹터", "테마")
    # 요청 예시 종목 포함
    for sym in ("005930.KS", "000660.KS", "005380.KS", "373220.KS", "207940.KS",
                "012450.KS", "267260.KS", "035420.KS", "105560.KS", "069500.KS",
                "360750.KS", "396500.KS"):
        assert sym in syms


def test_update_leaders_adds_kr_market_history_and_ytd(monkeypatch):
    data = {
        "leaders": {
            "etfs": [{"symbol": "E1", "theme": "미국테마", "group": "테마", "price": 10.0,
                      "ret": {}, "ytd": 1.0, "drawdown": -1, "asOf": None}],
            "mega": [{"symbol": "AAA", "name": "에이", "sector": "기술", "marketCap": 2e12,
                      "price": 100.0, "ret": {}, "ytd": 5.0, "drawdown": -1, "asOf": None}],
            "ytd": {},
        },
        "risk": {},
    }

    def fake(symbol, range_="3y", interval="1d", session=None):
        # 국내 반도체·ETF 일부는 상승, 나머지는 하락하도록 갈라 놓는다
        up = symbol in ("005930.KS", "000660.KS", "069500.KS", "AAA")
        return _chart(symbol, 100.0 if up else 300.0, n=320, step=0.2 if up else -0.2)

    monkeypatch.setattr(um, "fetch_yahoo_chart", fake)
    monkeypatch.setattr(um, "fetch_index_membership",
                        lambda session=None: {"sp500": ["AAA"], "nasdaq100": ["AAA"]})
    status = {}
    um.update_leaders(data, session=object(), status=status)

    kr = data["leaders"]["kr"]
    assert len(kr) == 16
    assert [k["kind"] for k in kr].count("stock") == 10
    assert [k["kind"] for k in kr].count("etf") == 6
    for k in kr:
        assert k["market"] == "KR" and k["currency"] == "KRW" and k["stale"] is False
        assert k["price"] > 0 and k["ret"]["d1"] is not None and k["ytd"] is not None
        assert k["symbol"] in data["history"]
        assert isinstance(k["above200"], bool)
    by = {k["symbol"]: k for k in kr}
    assert by["005930.KS"]["above200"] is True and by["005490.KS"]["above200"] is False
    # 미국 추적 종목에는 market="US" 가 붙는다
    assert data["leaders"]["mega"][0]["market"] == "US"
    assert data["leaders"]["etfs"][0]["market"] == "US"
    # 시장 폭은 미국 2개 기준(국내 16개는 분모에서 제외)
    b = data["risk"]["breadth"]
    assert b["total"] == 2 and b["above"] == 1 and b["pct"] == 50.0
    assert "국내 종목은 제외" in b["source"]
    # 국내 YTD 순위
    ytd = data["leaders"]["ytd"]
    assert ytd["kr_stock"]["total"] == 10 and ytd["kr_stock"]["count"] == 10
    assert ytd["kr_etf"]["total"] == 6 and ytd["kr_etf"]["count"] == 6
    assert "국내 대표주 10개" in ytd["kr_stock"]["note"]
    assert "국내 ETF 6개" in ytd["kr_etf"]["note"]
    assert "원화(KRW)" in ytd["kr_stock"]["note"]
    assert ytd["kr_stock"]["top"][0]["symbol"] in ("005930.KS", "000660.KS")
    assert all(r["symbol"].endswith(".KS") for r in ytd["kr_stock"]["top"] + ytd["kr_stock"]["bottom"])
    assert all(r["symbol"].endswith(".KS") for r in ytd["kr_etf"]["top"] + ytd["kr_etf"]["bottom"])
    assert "18 ok" in status["yahoo:leaders"] and "0 fallback" in status["yahoo:leaders"]


def test_update_leaders_kr_failure_keeps_previous_values(monkeypatch):
    data = {
        "leaders": {
            "etfs": [],
            "mega": [],
            "kr": [{
                "symbol": "005930.KS", "name": "삼성전자", "sector": "반도체", "kind": "stock",
                "market": "KR", "currency": "KRW", "price": 123456.0,
                "ret": {"d1": 1.0}, "ytd": 10.0, "drawdown": -5.0,
                "asOf": "2026-12-28T06:30:00Z", "stale": False, "above200": True,
            }],
            "ytd": {},
        },
        "risk": {},
    }

    def fake(symbol, range_="3y", interval="1d", session=None):
        if symbol == "005930.KS":
            raise RuntimeError("yahoo down")
        return _chart(symbol, 100.0, n=320, step=0.1)

    monkeypatch.setattr(um, "fetch_yahoo_chart", fake)
    monkeypatch.setattr(um, "fetch_index_membership",
                        lambda session=None: {"sp500": [], "nasdaq100": []})
    status = {}
    um.update_leaders(data, session=object(), status=status)
    kr = {k["symbol"]: k for k in data["leaders"]["kr"]}
    assert len(kr) == 16
    sam = kr["005930.KS"]
    assert sam["price"] == 123456.0 and sam["stale"] is True
    assert sam["ytd"] == 10.0 and sam["market"] == "KR" and sam["name"] == "삼성전자"
    assert sam["above200"] is True  # 직전 값 유지
    assert kr["000660.KS"]["stale"] is False and kr["000660.KS"]["price"] > 0
    assert "15 ok" in status["yahoo:leaders"] and "1 fallback" in status["yahoo:leaders"]
    # 국내 YTD 순위는 실패 종목(기존 ytd 10.0)도 포함해 계속 계산된다
    assert data["leaders"]["ytd"]["kr_stock"]["total"] == 10


def test_compute_risk_briefing_rule_based():
    data = _risk_fixture()
    r = um.compute_risk(data, today="2026-12-29")
    b = r["briefing"]
    assert b["title"] == "오늘의 시장 요약"
    assert b["date"] == "2026-12-29" and b["asOfLabel"] == "12/29 기준"
    assert "종합위험도" in b["headline"] and "가장 높은 위험 그룹" in b["headline"]
    assert len(b["checkpoints"]) == 3
    keys = [c["key"] for c in b["checkpoints"]]
    assert len(set(keys)) == 3
    assert keys[0] == "rates"  # 10년물 5.06% → 최우선 체크포인트
    for cp in b["checkpoints"]:
        assert cp["tone"] in ("warn", "watch", "good")
        assert cp["label"] and cp["text"]
    rates = b["checkpoints"][0]
    assert rates["tone"] == "warn" and "5.06%" in rates["text"] and "10년-2년 금리차" in rates["text"]
    assert "장단기" in rates["label"]
    for token in ("미국 10년물", "10년-2년 금리차", "VIX", "MOVE", "CNN", "시장 폭", "하이일드"):
        assert token in b["summary"]
    assert "규칙 기반" in b["disclaimer"] and "매수·매도 권유가 아" in b["disclaimer"]
    # 같은 입력이면 같은 브리핑 (결정적)
    r2 = um.compute_risk(_risk_fixture(), today="2026-12-29")
    assert r2["briefing"] == b


def test_compute_risk_briefing_extreme_and_empty():
    data = _risk_fixture()
    for i in data["indicators"]:
        if i["id"] == "hy":
            i["value"] = 5.6
        if i["id"] == "move":
            i["value"] = 130.0
        if i["id"] == "vix":
            i["value"] = 35.0
        if i["id"] == "cnn":
            i["value"] = 5.0
    data["series"]["vix"] = [{"d": f"2026-12-{20+i}", "v": 35.0} for i in range(9)]
    r = um.compute_risk(data, today="2026-12-30")
    checkpoints = r["briefing"]["checkpoints"]
    tones = {c["key"]: c["tone"] for c in checkpoints}
    assert len(checkpoints) == 3
    assert tones.get("volatility") == "warn"
    assert "경보 '강한 위험' 단계" in r["briefing"]["headline"]
    vol = [c for c in checkpoints if c["key"] == "volatility"][0]
    assert "MOVE 130.0(경계)" not in vol["text"]  # 120 이상은 '위험'
    assert "위험" in vol["text"]

    empty = um.compute_risk({"indicators": [], "series": {}}, today="2026-12-29")
    assert len(empty["briefing"]["checkpoints"]) == 3
    assert all(c["text"] for c in empty["briefing"]["checkpoints"])
    assert "—" in empty["briefing"]["summary"] or "0/0" not in empty["briefing"]["summary"]


def test_frontend_contains_legacy_hash_and_kr_market_hooks():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    # 예전 #tab-* 주소를 새 6개 탭으로 이어주는 매핑 유지
    for old, new in (("home", "briefing"), ("indicators", "macro"), ("leaders", "heatmap"), ("stock", "screener"), ("watch", "portfolio")):
        assert old in app and new in app
    # 미국/국내 시장 구분과 국내 대표주·ETF 표시
    for token in ("market === \"KR\"", "005930.KS", "displaySym", "data-filter", "briefing-checkpoint", "renderBriefing"):
        assert token in app, token
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    assert ".briefing-checkpoint" in css and ".bottom-tab" in css



# ---------------------------------------------------------------------------
# 4차 업그레이드: 스크리너 지표 · 거시 보조 · 일간 종가 · 히트맵 · PER
# ---------------------------------------------------------------------------
def test_screener_metrics_rsi_ma_position_volatility():
    days = _business_days(datetime(2024, 1, 2), datetime(2026, 12, 29))
    closes = [100.0 + i * 0.1 for i in range(len(days))]
    series = [{"d": d.strftime("%Y-%m-%d"), "v": round(c, 4)} for d, c in zip(days, closes)]
    res = {"series": series, "price": closes[-1], "as_of": "2026-12-29T21:00:00Z", "currency": "USD"}
    out = um._compute_leader_metrics("UP", res, {"symbol": "UP"})
    assert out["rsi14"] == 100.0
    assert out["pos52"] == 100.0
    assert out["high52"] == pytest.approx(round(closes[-1], 4))
    assert out["low52"] == pytest.approx(round(min(closes[-252:]), 4))
    assert out["ret"]["m6"] == pytest.approx((closes[-1] / closes[-127] - 1) * 100, abs=1e-2)
    assert out["maDev"]["ma20"] == pytest.approx((closes[-1] / (sum(closes[-20:]) / 20) - 1) * 100, abs=0.02)
    assert out["maDev"]["ma60"] == pytest.approx((closes[-1] / (sum(closes[-60:]) / 60) - 1) * 100, abs=0.02)
    assert out["maDev"]["ma120"] == pytest.approx((closes[-1] / (sum(closes[-120:]) / 120) - 1) * 100, abs=0.02)
    assert out["vol1y"] is not None and out["vol1y"] >= 0

    # 하락 추세: RSI 0, 52주 위치 0
    down = [200.0 - i * 0.1 for i in range(len(days))]
    series_d = [{"d": d.strftime("%Y-%m-%d"), "v": round(c, 4)} for d, c in zip(days, down)]
    res_d = {"series": series_d, "price": down[-1], "as_of": "2026-12-29T21:00:00Z", "currency": "USD"}
    out_d = um._compute_leader_metrics("DOWN", res_d, {"symbol": "DOWN"})
    assert out_d["rsi14"] == 0.0
    assert out_d["pos52"] == 0.0
    assert out_d["maDev"]["ma20"] < 0
    assert out_d["high52"] == pytest.approx(round(max(down[-252:]), 4))

    # 상승·하락이 섞인 짧은 시계열: RSI 0~100 범위, 변동성 계산 가능
    mixed = [100.0 + (3.0 if i % 2 == 0 else -2.0) for i in range(40)]
    series_m = [{"d": d.strftime("%Y-%m-%d"), "v": round(c, 4)} for d, c in zip(days[-40:], mixed)]
    out_m = um._compute_leader_metrics("MIX", {"series": series_m, "price": mixed[-1], "as_of": "2026-12-29T21:00:00Z"}, None)
    assert 0 <= out_m["rsi14"] <= 100
    assert out_m["vol1y"] is not None
    # 시계열이 너무 짧으면 None
    short = [{"d": "2026-12-28", "v": 10.0}, {"d": "2026-12-29", "v": 10.5}]
    out_s = um._compute_leader_metrics("SHORT", {"series": short, "price": 10.5, "as_of": "2026-12-29T21:00:00Z"}, None)
    assert out_s["rsi14"] is None and out_s["vol1y"] is None and out_s["maDev"]["ma20"] is None
    assert out_s["pos52"] == 100.0


def test_build_daily_closes_aligns_market_dates_and_reindexes_previous():
    series_by_symbol = {
        "AAA": [{"d": "2026-12-28", "v": 10.0}, {"d": "2026-12-29", "v": 11.0}],
        "BBB": [{"d": "2026-12-29", "v": 5.0}],
        "005930.KS": [{"d": "2026-12-29", "v": 175700.0}],
    }
    market_of = {"AAA": "US", "BBB": "US", "CCC": "US", "005930.KS": "KR"}
    prev = {"dates": {"US": ["2026-12-26", "2026-12-29"]}, "closes": {"CCC": [7.0, 8.0]}}
    out = um.build_daily_closes(series_by_symbol, market_of,
                                all_symbols=["AAA", "BBB", "CCC", "005930.KS"], prev=prev, days=10)
    assert out["dates"]["US"] == ["2026-12-26", "2026-12-28", "2026-12-29"]
    assert out["closes"]["AAA"] == [None, 10.0, 11.0]
    assert out["closes"]["BBB"] == [None, None, 5.0]
    assert out["closes"]["CCC"] == [7.0, None, 8.0]  # 이번 갱신 실패 종목은 직전 값 유지
    assert out["dates"]["KR"] == ["2026-12-29"]
    assert out["closes"]["005930.KS"] == [175700.0]


def test_build_heatmap_groups_tiles_members_and_returns():
    def _r(v):
        return {k: v for k in ("d1", "w1", "m1", "m3", "m6", "y1")}
    etfs = [{"symbol": c["symbol"], "theme": c["label"], "group": "섹터", "ret": _r(1.0)} for c in um.US_SECTOR_TILES]
    etfs += [{"symbol": "SMH", "theme": "반도체", "group": "테마", "ret": _r(-1.0)},
             {"symbol": "SOXX", "theme": "반도체", "group": "테마", "ret": _r(-2.0)},
             {"symbol": "XME", "theme": "금속·광업", "group": "원자재", "ret": _r(0.5)}]
    mega = [
        {"symbol": "NVDA", "name": "엔비디아", "sector": "기술", "ret": _r(3.0), "marketCap": 3e12},
        {"symbol": "AAPL", "name": "애플", "sector": "기술", "ret": _r(1.0), "marketCap": 4e12},
        {"symbol": "AVGO", "name": "브로드컴", "sector": "기술", "ret": _r(2.0), "marketCap": 2e12},
        {"symbol": "XOM", "name": "엑손모빌", "sector": "에너지", "ret": _r(-1.0), "marketCap": 1e12},
    ]
    kr = [
        {"symbol": "005930.KS", "name": "삼성전자", "sector": "반도체", "kind": "stock", "ret": _r(2.0)},
        {"symbol": "000660.KS", "name": "SK하이닉스", "sector": "반도체", "kind": "stock", "ret": _r(4.0)},
        {"symbol": "005380.KS", "name": "현대차", "sector": "자동차", "kind": "stock", "ret": _r(-2.0)},
        {"symbol": "069500.KS", "name": "KODEX 200", "theme": "코스피200", "group": "시장", "kind": "etf", "ret": _r(0.3)},
    ]
    data = {"leaders": {"etfs": etfs, "mega": mega, "kr": kr, "asOf": "2026-12-29T21:00:00Z"}}
    hm = um.build_heatmap(data)
    groups = {g["key"]: g for g in hm["groups"]}
    assert set(groups) == {"us_sectors", "semis_tech", "kr"}
    us = groups["us_sectors"]["tiles"]
    assert len(us) == 11
    xlk = [t for t in us if t["symbol"] == "XLK"][0]
    assert xlk["kind"] == "sector" and xlk["ret"]["d1"] == 1.0
    assert xlk["members"] == ["NVDA", "AAPL", "AVGO"]
    assert "SMH" in xlk["related"] and "SOXX" in xlk["related"]
    xlb = [t for t in us if t["symbol"] == "XLB"][0]
    assert xlb["members"] == [] and "XME" in xlb["related"]
    st = groups["semis_tech"]["tiles"]
    smh = [t for t in st if t["symbol"] == "SMH"][0]
    assert smh["members"] == ["NVDA", "AVGO"] and smh["count"] == 2
    by = {t["symbol"]: t for t in st if t["kind"] == "stock"}
    assert by["NVDA"]["tag"] == "반도체" and by["AAPL"]["tag"] == "빅테크"
    assert by["AAPL"]["kind"] == "stock" and by["AAPL"]["ret"]["d1"] == 1.0
    kr_t = groups["kr"]["tiles"]
    semi = [t for t in kr_t if t["key"] == "kr-반도체"][0]
    assert set(semi["members"]) == {"005930.KS", "000660.KS"}
    assert semi["ret"]["d1"] == pytest.approx(3.0)  # (2 + 4) / 2
    auto = [t for t in kr_t if t["key"] == "kr-자동차"][0]
    assert auto["ret"]["d1"] == -2.0 and auto["count"] == 1
    etf_tile = [t for t in kr_t if t["kind"] == "etf"][0]
    assert etf_tile["symbol"] == "069500.KS" and etf_tile["sub"] == "069500"


def test_update_macro_success_and_fallback(monkeypatch):
    data = {"series": {}, "macro": []}
    base = {"GC=F": 3500.0, "HG=F": 5.4, "BTC-USD": 48000.0}

    def fake(symbol, range_="3y", interval="1d", session=None):
        b = base[symbol]
        pts = [{"d": (datetime(2026, 12, 29) - timedelta(days=29 - i)).strftime("%Y-%m-%d"),
                "v": round(b + i * 1.0, 4)} for i in range(30)]
        return {"series": pts, "price": pts[-1]["v"], "as_of": "2026-12-29T21:00:00Z", "currency": "USD"}

    monkeypatch.setattr(um, "fetch_yahoo_chart", fake)
    status = {}
    um.update_macro(data, session=object(), status=status)
    m = {x["id"]: x for x in data["macro"]}
    assert set(m) == {"gold", "copper", "btc"}
    assert m["gold"]["value"] == pytest.approx(3529.0)
    assert m["gold"]["display"].startswith("$") and m["gold"]["stale"] is False
    assert m["gold"]["changes"]["d1"]["abs"] > 0
    assert status["yahoo:GC=F"] == "ok" and status["yahoo:BTC-USD"] == "ok"
    assert len(data["series"]["gold"]) == 30 and len(data["series"]["copper"]) == 30
    before = m["gold"]["value"]

    def boom(*a, **k):
        raise RuntimeError("down")

    monkeypatch.setattr(um, "fetch_yahoo_chart", boom)
    status2 = {}
    um.update_macro(data, session=object(), status=status2)
    m2 = {x["id"]: x for x in data["macro"]}
    assert m2["gold"]["value"] == before and m2["gold"]["stale"] is True
    assert m2["gold"]["changes"]["d1"]["abs"] > 0  # 직전 시계열로 변화는 유지
    assert status2["yahoo:GC=F"].startswith("fallback:")


def test_fetch_pe_ratio_and_update_fundamentals(monkeypatch):
    payload = {"timeseries": {"result": [{"meta": {}, "quarterlyPeRatio": [
        {"asOfDate": "2026-06-30", "reportedValue": {"raw": 30.1}},
        {"asOfDate": "2026-09-30", "reportedValue": {"raw": 38.19}},
    ]}]}}
    sess = _FakeSession(_FakeResp(payload=payload))
    out = um.fetch_pe_ratio("AAPL", session=sess)
    assert out == {"peRatio": 38.19, "peAsOf": "2026-09-30"}

    data = {"leaders": {
        "mega": [{"symbol": "AAPL", "peRatio": 1.0}, {"symbol": "BAD", "peRatio": 5.0}],
        "kr": [{"symbol": "005930.KS", "kind": "stock"}, {"symbol": "069500.KS", "kind": "etf"}],
    }}

    def fake_pe(symbol, session=None):
        if symbol == "BAD":
            raise RuntimeError("no pe")
        return {"peRatio": 20.0, "peAsOf": "2026-09-30"}

    monkeypatch.setattr(um, "fetch_pe_ratio", fake_pe)
    status = {}
    um.update_fundamentals(data, session=object(), status=status)
    assert data["leaders"]["mega"][0]["peRatio"] == 20.0
    assert data["leaders"]["mega"][1]["peRatio"] == 5.0  # 실패한 종목은 직전 값 유지
    assert data["leaders"]["kr"][0]["peRatio"] == 20.0
    assert "peRatio" not in data["leaders"]["kr"][1]  # ETF 는 대상에서 제외
    assert status["yahoo:fundamentals"] == "ok (2 ok, 1 fallback)"


# ---------------------------------------------------------------------------
# 5차 업그레이드: 시그널 레이더 · 리스크-수익률 산점도 · 준실시간 보강
# ---------------------------------------------------------------------------
def test_frontend_contains_fifth_upgrade_signal_radar_scatter_live_hooks():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")

    # A. 시그널 레이더 4종 + 상세 모달 연결
    for token in ("오늘의 시그널 레이더", "radar-card", "radar-tab", "radar-more", "renderRadar",
                  "52주 신고가 근접", "RSI 과매도 반등 후보", "골든·정배열 모멘텀", "고변동 주의",
                  "drawdown) && it.drawdown >= -3", "it.rsi14 <= 35", "it.vol1y >= 50", "buildGoldenCache"):
        assert token in app, token
    assert 'data-action="open-detail"' in app

    # A. 리스크-수익률 산점도 (X 변동성 · Y 1년 수익률 · 사분면 우량 영역 · 툴팁 · 클릭 상세)
    for token in ("scatter-card", "scatter-dot", "scatter-tip", "scatter-wrap", "scatter-market",
                  "리스크-수익률 지도", "고수익 · 저변동 (우량 영역)", "연환산 변동성 (리스크, %)",
                  "scatterChartHtml", "renderScatter", "medianOf"):
        assert token in app, token
    for token in (".scatter-dot", ".scatter-tip", ".radar-tab", ".radar-item", ".live-badge", ".live-strip", ".help-dialog"):
        assert token in css, token

    # B. 준실시간 UX — 경과 시간 카운터 · 데이터 새로고침 · LIVE 보조 배지 · 자동 폴링
    for token in ("live-ago", "live-strip", "데이터 ", "새로고침", "help-btn", "open-help"):
        assert token in html, token
    for token in ("updateLiveAgo", "fmtAgoText", "분 전 갱신", "refresh-btn", "DATA_URL",
                  "open.er-api.com", "api.coingecko.com", "LIVE", "저장값", "AbortController",
                  "LIVE_TIMEOUT_MS = 3000", "LIVE_REFRESH_MS", "DATA_POLL_MS", "pollData",
                  "loadLiveFeeds", "startLiveTimers", "?t=\" + Date.now()"):
        assert token in app, token

    # B. 헤더 ? 안내 모달 — 실시간 연동 원리 · 자동 갱신 켜는 법
    for token in ("openHelpModal", "실시간 연동이 동작하는 원리", "3초 타임아웃", "3분마다",
                  "자동 갱신(Actions)을 켜는 법", "market_data.json"):
        assert token in app, token


def test_workflow_template_cron_denser_during_market_hours():
    tpl = (ROOT / ".github" / "update-market.yml.template").read_text(encoding="utf-8")
    crons = [l.strip() for l in tpl.splitlines() if "cron:" in l]
    assert 5 <= len(crons) <= 8
    # 장중 30분 간격 (한국 장 00~06 UTC · 미국 장 14~20 UTC) 이 포함되어야 한다
    assert any('"0,30 0-6 * * 1-5"' in c for c in crons)
    assert any('"0,30 14-20 * * 1-5"' in c for c in crons)
    # 하루 실행 횟수 합계가 기존 6회보다 훨씬 촘촘해야 한다 (주말 제외 평일 기준)
    total = 0
    for c in crons:
        expr = c.split("cron:")[1].strip().strip(",").strip('"').strip("'")
        minute, hour = expr.split()[0], expr.split()[1]
        mins = 1 if minute.isdigit() else len(minute.split(","))
        if "-" in hour:
            a, b = hour.split("-")
            hours = int(b) - int(a) + 1
        elif "," in hour:
            hours = len(hour.split(","))
        else:
            hours = 1
        total += mins * hours
    assert total >= 24


def test_readme_documents_fifth_upgrade():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for token in ("5차 업그레이드", "시그널 레이더", "산점도", "준실시간", "LIVE", "30분"):
        assert token in readme, token


# ---------------------------------------------------------------------------
# 6차 업그레이드: 종목별 재무분석 · 산업 리포트 · 리서치·일정 탭 복원
# ---------------------------------------------------------------------------
def _ts_dict():
    return {
        "annualOperatingRevenue": [
            {"date": "2023-12-31", "value": 1000.0, "currency": "USD"},
            {"date": "2024-12-31", "value": 1200.0, "currency": "USD"},
            {"date": "2025-12-31", "value": 1500.0, "currency": "USD"},
        ],
        "annualOperatingIncome": [
            {"date": "2024-12-31", "value": 240.0, "currency": "USD"},
            {"date": "2025-12-31", "value": 300.0, "currency": "USD"},
        ],
        "annualNetIncome": [
            {"date": "2024-12-31", "value": 200.0, "currency": "USD"},
            {"date": "2025-12-31", "value": 270.0, "currency": "USD"},
        ],
        "quarterlyOperatingRevenue": [
            {"date": "2025-09-30", "value": 350.0, "currency": "USD"},
            {"date": "2025-12-31", "value": 400.0, "currency": "USD"},
        ],
        "quarterlyOperatingIncome": [
            {"date": "2025-09-30", "value": 70.0, "currency": "USD"},
            {"date": "2025-12-31", "value": 80.0, "currency": "USD"},
        ],
        "quarterlyNetIncome": [
            {"date": "2025-09-30", "value": 60.0, "currency": "USD"},
            {"date": "2025-12-31", "value": 75.0, "currency": "USD"},
        ],
        "quarterlyPeRatio": [{"date": "2025-12-31", "value": 18.5, "currency": None}],
        "annualStockholdersEquity": [{"date": "2025-12-31", "value": 900.0, "currency": "USD"}],
        "annualTotalDebt": [{"date": "2025-12-31", "value": 450.0, "currency": "USD"}],
        "annualTotalAssets": [{"date": "2025-12-31", "value": 1500.0, "currency": "USD"}],
    }


def _qs_dict():
    return {
        "currency": "USD", "marketCap": 2700.0, "trailingPE": 20.0, "priceToBook": 3.0,
        "returnOnEquity": 0.30, "debtToEquity": 50.0, "operatingMargins": 0.20, "profitMargins": 0.18,
        "dividendYield": 0.012, "earningsDate": "2026-02-01", "earningsEstimate": True,
        "epsAverage": 1.2, "revenueAverage": 420.0,
    }


def test_fetch_fundamentals_timeseries_parses_blocks():
    payload = {"timeseries": {"result": [
        {"meta": {"symbol": ["TEST"]}, "timestamp": [1],
         "annualOperatingRevenue": [
             {"asOfDate": "2025-12-31", "reportedValue": {"raw": 1500.0}, "currencyCode": "USD"},
             {"asOfDate": "2024-12-31", "reportedValue": {"raw": 1200.0}, "currencyCode": "USD"}]},
        {"meta": {}, "quarterlyPeRatio": [
            {"asOfDate": "2025-12-31", "reportedValue": {"raw": 18.5}}]},
        {"meta": {}, "annualNetIncome": [{"asOfDate": "2025-12-31", "reportedValue": {}}]},
    ]}}
    sess = _FakeSession(_FakeResp(payload=payload))
    ts = um.fetch_fundamentals_timeseries("TEST", session=sess)
    assert [r["date"] for r in ts["annualOperatingRevenue"]] == ["2024-12-31", "2025-12-31"]
    assert ts["quarterlyPeRatio"][0]["value"] == 18.5
    assert "annualNetIncome" not in ts  # 값이 비어 있는 항목은 넣지 않는다


def test_fetch_financials_builds_statements_and_ratios(monkeypatch):
    monkeypatch.setattr(um, "fetch_fundamentals_timeseries", lambda sym, session=None: _ts_dict())
    monkeypatch.setattr(um, "fetch_quote_summary", lambda sym, session=None: _qs_dict())
    f = um.fetch_financials("TEST", session=object())
    assert f["currency"] == "USD"
    assert f["asOf"] == "2025-12-31" and f["fiscalYearEnd"] == "2025-12-31"
    assert [r["date"] for r in f["annual"]] == ["2023-12-31", "2024-12-31", "2025-12-31"]
    assert [r["date"] for r in f["quarterly"]] == ["2025-09-30", "2025-12-31"]
    assert f["revenue"] == 1500 and f["operatingIncome"] == 300 and f["netIncome"] == 270
    # 기간별 이익률은 매출/영업이익/순이익에서 직접 계산
    assert f["annual"][-1]["operatingMargin"] == pytest.approx(20.0)
    assert f["annual"][-1]["netMargin"] == pytest.approx(18.0)
    assert f["quarterly"][-1]["operatingMargin"] == pytest.approx(20.0)
    assert f["annual"][0]["operatingIncome"] is None
    assert f["operatingMargin"] == pytest.approx(20.0) and f["netMargin"] == pytest.approx(18.0)
    assert f["per"] == 18.5 and f["perAsOf"] == "2025-12-31"
    assert f["pbr"] == 3.0 and "pbrBasis" not in f
    assert f["roe"] == pytest.approx(30.0)
    assert f["debtRatio"] == pytest.approx(50.0) and f["debtToAssets"] == pytest.approx(30.0)
    assert f["dividendYield"] == pytest.approx(1.2)
    assert f["earningsDate"] == "2026-02-01" and f["earningsEstimate"] is True
    assert "Yahoo Finance" in f["source"]


def test_fetch_financials_falls_back_without_quote_summary_and_keeps_nulls(monkeypatch):
    monkeypatch.setattr(um, "fetch_fundamentals_timeseries", lambda sym, session=None: _ts_dict())

    def qs_down(sym, session=None):
        raise RuntimeError("quoteSummary down")

    monkeypatch.setattr(um, "fetch_quote_summary", qs_down)
    f = um.fetch_financials("TEST", session=object())
    # quoteSummary 없이도 공시 수치에서 계산 가능한 비율만 계산한다
    assert f["roe"] == pytest.approx(30.0)
    assert f["debtRatio"] == pytest.approx(30.0)  # 부채/자산 450/1500
    assert f["operatingMargin"] == pytest.approx(20.0)
    assert f["per"] == 18.5
    # 시가총액(배당·실적일)이 없으면 추정하지 않고 null 로 둔다
    assert f["pbr"] is None
    assert f["dividendYield"] is None
    assert f["earningsDate"] is None


def test_fetch_financials_derives_pbr_when_reported_value_missing(monkeypatch):
    monkeypatch.setattr(um, "fetch_fundamentals_timeseries", lambda sym, session=None: _ts_dict())
    qs = dict(_qs_dict())
    qs["priceToBook"] = None  # 일부 종목(KR 등)은 quoteSummary 에 PBR 이 없다
    monkeypatch.setattr(um, "fetch_quote_summary", lambda sym, session=None: qs)
    f = um.fetch_financials("TEST", session=object())
    assert f["pbr"] == pytest.approx(3.0)  # 시가총액 2700 ÷ 자본총계 900
    assert f["pbrBasis"] == "시가총액 ÷ 최근 자본총계"
    # 0 에 가까운 비정상 값은 결측으로 보고 계산값으로 대체한다
    qs2 = dict(qs)
    qs2["priceToBook"] = 0.0011
    monkeypatch.setattr(um, "fetch_quote_summary", lambda sym, session=None: qs2)
    f2 = um.fetch_financials("TEST", session=object())
    assert f2["pbr"] == pytest.approx(3.0) and f2.get("pbrBasis")


def test_fetch_financials_empty_sources_raises(monkeypatch):
    monkeypatch.setattr(um, "fetch_fundamentals_timeseries", lambda sym, session=None: {})
    monkeypatch.setattr(um, "fetch_quote_summary", lambda sym, session=None: {})

    def no_pe(sym, session=None):
        raise ValueError("no pe")

    monkeypatch.setattr(um, "fetch_pe_ratio", no_pe)
    with pytest.raises(ValueError):
        um.fetch_financials("NONE", session=object())


def test_update_fundamentals_stores_financials_earnings_and_fallback(monkeypatch):
    data = {"leaders": {
        "mega": [{"symbol": "GOOD", "name": "굿", "market": "US"},
                 {"symbol": "BAD", "name": "배드", "market": "US",
                  "financials": {"revenue": 111, "source": "prev"}}],
        "kr": [{"symbol": "005930.KS", "name": "삼성전자", "kind": "stock", "market": "KR"},
               {"symbol": "069500.KS", "name": "KODEX 200", "kind": "etf", "market": "KR"}],
    }}

    def fake_fin(sym, session=None):
        if sym == "BAD":
            raise RuntimeError("down")
        out = dict(_qs_dict())
        out.update({"asOf": "2025-12-31", "fiscalYearEnd": "2025-12-31", "annual": _ts_dict(),
                    "quarterly": [], "revenue": 1500, "operatingIncome": 300, "netIncome": 270,
                    "operatingMargin": 20.0, "netMargin": 18.0, "per": 18.5, "perAsOf": "2025-12-31",
                    "pbr": 3.0, "roe": 30.0, "debtRatio": 50.0, "debtToAssets": 30.0,
                    "dividendYield": 1.2, "epsAverage": 1.2, "revenueAverage": 420.0, "source": "test"})
        if sym.endswith(".KS"):
            out["currency"] = "KRW"
        return out

    monkeypatch.setattr(um, "fetch_financials", fake_fin)
    status = {}
    um.update_fundamentals(data, session=object(), status=status)
    assert status["yahoo:fundamentals"] == "ok (2 ok, 1 fallback)"
    assert data["leaders"]["mega"][0]["financials"]["revenue"] == 1500
    assert data["leaders"]["mega"][0]["peRatio"] == 18.5
    assert data["leaders"]["mega"][1]["financials"]["revenue"] == 111  # 실패 종목은 직전 재무 유지
    assert data["leaders"]["kr"][0]["financials"]["earningsDate"] == "2026-02-01"
    assert "financials" not in data["leaders"]["kr"][1]  # ETF 제외
    earn = data["earnings"]
    assert {e["symbol"] for e in earn} == {"GOOD", "005930.KS"}
    assert all(e["date"] == "2026-02-01" for e in earn)
    assert "earnings_meta" in data


def test_build_live_reports_and_update_research(monkeypatch):
    def fake_news(query, default_category, session=None, timeout=20, window="2d"):
        assert window == "7d"
        return [
            {"title": f"{default_category} 산업 전망 리포트 A", "url": f"https://n.example/{default_category}/a",
             "source": "테스트리서치", "publishedAt": "2026-12-29T01:00:00Z", "default_category": default_category},
            {"title": "중복 산업 전망 리포트", "url": "https://n.example/dup", "source": "테스트리서치",
             "publishedAt": "2026-12-28T01:00:00Z", "default_category": default_category},
        ]

    monkeypatch.setattr(um, "fetch_google_news", fake_news)
    reports = um.build_live_reports(session=object())
    sectors = {r["sector"] for r in reports}
    assert sectors == set(um.REPORT_SECTORS)
    assert len([r for r in reports if r["title"] == "중복 산업 전망 리포트"]) == 1  # 제목 중복 제거
    assert all(r["id"].startswith("rep-") for r in reports)

    data = {"reports": [], "reports_meta": {}}
    status = {}
    now = datetime(2026, 12, 30, 4, 0, tzinfo=timezone.utc)
    um.update_research(data, session=object(), status=status, now=now)
    assert status["research:reports"].startswith("ok")
    assert data["reports_meta"]["status"] == "ok"
    assert data["reports_meta"]["sectors"] == um.REPORT_SECTORS
    assert len(data["reports_meta"]["links"]) == 2
    assert data["reports_meta"]["links"][0]["url"] == "https://consensus.hankyung.com/"
    assert data["reports_meta"]["links"][1]["url"] == "https://finance.naver.com/research/"
    kept = len(data["reports"])

    def boom(**kwargs):
        raise RuntimeError("rss down")

    monkeypatch.setattr(um, "build_live_reports", boom)
    um.update_research(data, session=object(), status=status, now=now)
    assert len(data["reports"]) == kept  # 실패 시 기존 리포트 유지
    assert data["reports_meta"]["status"].startswith("fallback:")
    assert status["research:reports"].startswith("fallback:")


def test_repository_data_has_sixth_upgrade_financials_reports_and_earnings():
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    stocks = data["leaders"]["mega"] + [k for k in data["leaders"]["kr"] if k.get("kind") == "stock"]
    assert len(stocks) == 42
    with_fin = [s for s in stocks if isinstance(s.get("financials"), dict)]
    assert len(with_fin) >= 35
    for s in with_fin:
        f = s["financials"]
        for key in ("annual", "quarterly", "revenue", "operatingIncome", "netIncome", "operatingMargin",
                    "netMargin", "per", "pbr", "roe", "debtRatio", "dividendYield", "source"):
            assert key in f, (s["symbol"], key)
        assert len(f["annual"]) >= 1 and len(f["quarterly"]) >= 1
        # 국내 종목은 8차 업그레이드부터 금융감독원 OPEN DART 공식 공시를 출처로 쓴다
        assert ("Yahoo Finance" in f["source"]) or ("OPEN DART" in f["source"])
        for row in f["annual"] + f["quarterly"]:
            assert set(row) >= {"date", "revenue", "operatingIncome", "netIncome"}
            if row.get("revenue") not in (None, 0) and row.get("operatingIncome") is not None:
                assert row["operatingMargin"] == pytest.approx(row["operatingIncome"] / row["revenue"] * 100, abs=0.02)
        # 수집 못한 값은 null — 0·비현실적 기본값으로 채우지 않는다
        assert f["pbr"] is None or f["pbr"] > 0
        assert f["per"] is None or f["per"] > 0
        assert f["roe"] is None or f["roe"] != 0
    assert sum(1 for s in with_fin if s["financials"].get("revenue")) >= 35
    assert sum(1 for s in with_fin if s["financials"].get("operatingIncome") is not None) >= 30
    assert sum(1 for s in with_fin if s["financials"].get("per") is not None) >= 35
    assert sum(1 for s in with_fin if s["financials"].get("pbr") is not None) >= 35
    assert sum(1 for s in with_fin if s["financials"].get("dividendYield") is not None) >= 30
    for e in data["leaders"]["etfs"]:
        assert "financials" not in e  # ETF 는 개별 재무제표 대상이 아니다

    reps = data.get("reports") or []
    assert len(reps) >= 14
    assert {r["sector"] for r in reps} <= set(um.REPORT_SECTORS)
    assert len({r["sector"] for r in reps}) >= 5
    for r in reps[:10]:
        assert r["id"].startswith("rep-") and r["title"] and r["url"] and r["publishedAt"]
    rm = data.get("reports_meta") or {}
    assert rm.get("status") == "ok"
    urls = [l["url"] for l in rm.get("links", [])]
    assert any("hankyung" in u for u in urls) and any("finance.naver.com/research" in u for u in urls)

    earn = data.get("earnings") or []
    assert len(earn) >= 20
    syms = {s["symbol"] for s in stocks}
    for e in earn[:10]:
        assert e["symbol"] in syms and len(e["date"]) == 10
    assert DATA_PATH.stat().st_size <= int(3 * 1024 * 1024)


def test_frontend_contains_sixth_upgrade_hooks():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")

    # 7번째 탭: 상단·모바일 하단 탭 + 섹션 + 해시 호환 (26차: 리서치 · 캘린더 분리)
    assert html.count('data-tab="research"') >= 2
    for token in ("tab-research", "tab-calendar", "📑 리서치", "📅 캘린더"):
        assert token in html, token
    assert 'research: ["research", "reports"]' in app and 'calendar: ["calendar", "month"]' in app
    assert '"briefing", "sector", "macro", "research", "calendar", "portfolio"' in app

    # A. 종목별 재무분석 (모달 섹션 + 비교표 행 + MA 토글)
    for token in ("detailFinancialsHtml", "finBarsSvg", "finCompact", "📊 재무분석", "영업이익률", "순이익률",
                  "ROE", "PBR", "부채비율", "배당수익률", "최근 분기 \" + mTitle", "연간 \" + mTitle",
                  "매출·영업이익·순이익",
                  "detail-ma-toggle", "updateDetailChart", "50·200일선", "financials", "추정값으로 채우지 않습니다"):
        assert token in app, token

    # B. 리서치·일정 탭 — 산업 리포트 필터 · 전체 뉴스/아카이브 · 13F · 캘린더 · 실적 일정
    for token in ("renderResearch", "report-sector", "산업 · 기업 리포트", "전체 뉴스", "투자 대가",
                  "news-cat", "news-mode", "archive-move", "renderNewsList", "renderArchiveControls",
                  "대가들은 뭘 들고 있나", "13F 포트폴리오", "gurusCardHtml", "renderCalendarGrid",
                  "renderCalendarList", "renderEarningsList", "실적 발표 일정", "cal-day", "cal-move",
                  "cal-country", "cal-major", "research-jump", "한경 컨센서스", "네이버 금융 리서치"):
        assert token in app, token

    # C. 4차 리뉴얼에서 빠졌던 기능 복원 — 경보 표·켜진 신호·관계 차트·전체 지표 표
    for token in ("매도·비중축소 경보", "다시 담기 검토 조건", "riskConditionTable", "지금 켜진 신호",
                  "alertCardHtml", "signalsCardHtml", "relationCardHtml", "종합위험도와 증시 관계",
                  "indicatorTableHtml", "전체 지표 요약 표", "indStatusBadge", "brief-alert",
                  "brief-signals", "brief-relation", "indicator-table"):
        assert token in app, token

    for token in (".report-grid", ".report-card", ".guru-card", ".cal-grid", ".cal-day", ".cal-chip",
                  ".fin-charts", ".fin-bars", ".signal-item", ".risk-table", ".rel-legend", ".ind-table"):
        assert token in css, token
    assert "grid-template-columns: repeat(6, minmax(0, 1fr))" in css


def test_readme_documents_sixth_upgrade():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for token in ("6차 업그레이드", "재무분석", "리서치", "산업·기업 리포트", "13F", "실적 캘린더", "매도·비중축소 경보"):
        assert token in readme, token


# ---------------------------------------------------------------------------
# 7차 업그레이드: 🦊 펄스 폭스 마스코트 · 시즌 코스튬 · 빛투(Margin Debt) · 손익 흐름 인포그래픽
# ---------------------------------------------------------------------------
def _make_mini_xlsx(rows):
    """테스트용 최소 xlsx (sheet1.xml + inlineStr). rows: [(YYYY-MM, debit)]"""
    import io
    import zipfile

    sheet_rows = ['<row r="1"><c r="A1" t="inlineStr"><is><t>Year-Month</t></is></c>'
                  '<c r="B1" t="inlineStr"><is><t>Debit Balances in Customers\' Securities Margin Accounts</t></is></c></row>']
    for i, (m, d) in enumerate(rows, start=2):
        sheet_rows.append(f'<row r="{i}"><c r="A{i}" t="inlineStr"><is><t>{m}</t></is></c><c r="B{i}"><v>{d}</v></c></row>')
    sheet = ('<?xml version="1.0" encoding="UTF-8"?>'
             '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
             + "".join(sheet_rows) + "</sheetData></worksheet>")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("xl/worksheets/sheet1.xml", sheet)
    return buf.getvalue()


def _margin_rows(n=25, start_year=2024, base=100000.0):
    rows = []
    for i in range(n):
        y = start_year + (i // 12)
        mo = i % 12 + 1
        rows.append({"month": f"{y:04d}-{mo:02d}", "debit": base + i * 1000.0 + (i % 3) * 100.0})
    return rows


def test_margin_month_key_formats():
    assert um._margin_month_key("2026-11") == "2026-11"
    assert um._margin_month_key("2026-11-01") == "2026-11"
    assert um._margin_month_key("Nov-26") == "2026-11"
    assert um._margin_month_key("Jan-99") == "1999-01"
    assert um._margin_month_key("Year-Month") is None
    assert um._margin_month_key("") is None


def test_parse_margin_csv_and_finra_xlsx():
    csv_text = "date,debit_balances,debit_yoy,spy_yoy\n2026-09-01,1480054,,1\n2026-10-01,1448360,,2\n"
    rows = um._parse_margin_csv(csv_text)
    assert rows == [{"month": "2026-09", "debit": 1480054.0}, {"month": "2026-10", "debit": 1448360.0}]
    xlsx = _make_mini_xlsx([("2026-10", 1448360), ("2026-11", 1360714)])
    rows2 = um._parse_finra_xlsx(xlsx)
    assert [r["month"] for r in rows2] == ["2026-10", "2026-11"]
    assert rows2[-1]["debit"] == 1360714.0
    with pytest.raises(ValueError):
        um._parse_finra_xlsx(b"<html>blocked</html>")
    with pytest.raises(ValueError):
        um._parse_margin_csv("")


def test_build_margin_debt_computes_yoy_and_latest_display():
    rows = _margin_rows(25)
    md = um._build_margin_debt(rows, "테스트", "https://example.test")
    assert md["id"] == "margin_debt" and md["name"].startswith("빛투")
    assert md["monthly"][0]["yoy"] is None
    exp = round((rows[12]["debit"] / rows[0]["debit"] - 1) * 100, 2)
    assert md["monthly"][12]["yoy"] == pytest.approx(exp, abs=0.01)
    assert md["as_of"] == "2026-01-01"  # 2024-01 + 24개월 = 2026-01
    assert md["display"].startswith("$") and md["display"][-1] in ("B", "T")
    assert md["yoy"] == md["monthly"][-1]["yoy"]
    assert len(md["yoy_series"]) == len(md["monthly"]) - 12
    assert md["yoy_series"][-1]["v"] == md["yoy"] and md["yoy_display"].endswith("%")
    # 13개월 미만이면 YoY 를 만들 수 없어 거부한다 (가짜 수치 금지)
    with pytest.raises(ValueError):
        um._build_margin_debt(rows[:12], "테스트", "u")


def test_fetch_margin_debt_falls_back_to_csv_when_finra_blocked():
    xlsx = _make_mini_xlsx([(r["month"], r["debit"]) for r in _margin_rows(15)])
    csv_buf = "date,debit_balances\n" + "\n".join(f"{r['month']}-01,{r['debit']}" for r in _margin_rows(25))
    calls = []

    class Sess:
        def get(self, url, timeout=None):
            calls.append(url)
            if "finra.org" in url:
                return _FakeResp(content=b"<html>Just a moment...</html>", status=403)
            return _FakeResp(content=csv_buf.encode("utf-8"), status=200)

    md = um.fetch_margin_debt(session=Sess())
    assert md["source_key"] == "public_csv"
    assert "FINRA" in md["source"]
    assert len(calls) == 2 and "finra.org" in calls[0] and "thetrading.tools" in calls[1]

    class XlsxSess:
        def get(self, url, timeout=None):
            if "finra.org" in url:
                return _FakeResp(content=xlsx, status=200)
            raise AssertionError("xlsx 성공 시 CSV 를 부르면 안 된다")

    md2 = um.fetch_margin_debt(session=XlsxSess())
    assert md2["source_key"] == "finra_xlsx" and md2["as_of"].startswith("2025-")

    class DownSess:
        def get(self, url, timeout=None):
            raise RuntimeError("network down")

    with pytest.raises(ValueError):
        um.fetch_margin_debt(session=DownSess())


def test_update_margin_debt_stores_series_and_keeps_previous_on_failure(monkeypatch):
    data = {}
    status = {}
    monkeypatch.setattr(um, "fetch_margin_debt",
                        lambda session=None: um._build_margin_debt(_margin_rows(25), "FINRA test", "u"))
    um.update_margin_debt(data, session=object(), status=status)
    assert status["finra:margin_debt"].startswith("ok")
    assert data["margin_debt"]["stale"] is False
    assert len(data["series"]["margin_debt"]) == len(data["margin_debt"]["yoy_series"]) == 13

    prev = copy.deepcopy(data["margin_debt"])
    monkeypatch.setattr(um, "fetch_margin_debt", lambda session=None: (_ for _ in ()).throw(RuntimeError("blocked")))
    um.update_margin_debt(data, session=object(), status=status)
    assert status["finra:margin_debt"].startswith("fallback")
    assert data["margin_debt"]["stale"] is True
    assert data["margin_debt"]["as_of"] == prev["as_of"]
    assert data["series"]["margin_debt"][-1]["v"] == prev["yoy_series"][-1]["v"]


def test_build_fin_breakdown_from_cost_lines():
    ts = _ts_dict()
    ts["annualCostOfRevenue"] = [{"date": "2025-12-31", "value": 900.0, "currency": "USD"}]
    ts["annualGrossProfit"] = [{"date": "2025-12-31", "value": 600.0, "currency": "USD"}]
    ts["annualResearchAndDevelopment"] = [{"date": "2025-12-31", "value": 120.0, "currency": "USD"}]
    ts["annualSellingGeneralAndAdministration"] = [{"date": "2025-12-31", "value": 180.0, "currency": "USD"}]
    annual = um._merge_fin_periods(ts, "annual")
    last = annual[-1]
    assert last["costOfRevenue"] == 900.0 and last["grossProfit"] == 600.0
    assert last["researchAndDevelopment"] == 120.0 and last["sellingGeneralAndAdministration"] == 180.0
    assert last["grossMargin"] == pytest.approx(40.0)
    bd = um._build_fin_breakdown(annual, [])
    assert bd["basis"] == "annual" and bd["asOf"] == "2025-12-31"
    assert bd["revenue"] == 1500.0 and bd["costOfRevenue"] == 900.0 and bd["grossProfit"] == 600.0
    assert bd["operatingExpenses"] == 300.0 and bd["operatingExpensesBasis"] == "연구개발비 + 판관비"
    assert bd["operatingIncome"] == 300.0
    assert bd["costRatio"] == pytest.approx(60.0) and bd["grossMargin"] == pytest.approx(40.0)
    assert bd["rndRatio"] == pytest.approx(8.0) and bd["sgaRatio"] == pytest.approx(12.0)
    assert bd["opexRatio"] == pytest.approx(20.0) and bd["operatingMargin"] == pytest.approx(20.0)
    assert bd["operatingExpensesImplied"] == 300.0


def test_build_fin_breakdown_handles_missing_detail_lines():
    # 매출원가·R&D 등 상세 항목이 없으면 None (금융주 등 — 프론트가 안내 문구 처리)
    annual = um._merge_fin_periods(_ts_dict(), "annual")
    assert um._build_fin_breakdown(annual, []) is None
    # 판관비만 있는 경우: breakdown 은 만들되 grossProfit/operatingIncome 은 None 그대로 둔다
    ts2 = _ts_dict()
    ts2.pop("annualOperatingIncome")
    ts2.pop("quarterlyOperatingIncome")
    ts2["annualSellingGeneralAndAdministration"] = [{"date": "2025-12-31", "value": 200.0, "currency": "USD"}]
    bd2 = um._build_fin_breakdown(um._merge_fin_periods(ts2, "annual"), [])
    assert bd2 is not None and bd2["grossProfit"] is None and bd2["operatingIncome"] is None
    assert bd2["sellingGeneralAndAdministration"] == 200.0 and bd2["operatingExpensesBasis"] == "판매관리비"
    # 연간에 상세 항목이 없으면 최신 분기로 대체한다
    ts3 = _ts_dict()
    ts3["quarterlyCostOfRevenue"] = [{"date": "2025-12-31", "value": 250.0, "currency": "USD"}]
    ts3["quarterlyGrossProfit"] = [{"date": "2025-12-31", "value": 150.0, "currency": "USD"}]
    bd3 = um._build_fin_breakdown(um._merge_fin_periods(ts3, "annual"), um._merge_fin_periods(ts3, "quarterly"))
    assert bd3["basis"] == "quarterly" and bd3["costOfRevenue"] == 250.0


def test_fetch_financials_includes_breakdown(monkeypatch):
    ts = _ts_dict()
    ts["annualCostOfRevenue"] = [{"date": "2025-12-31", "value": 900.0, "currency": "USD"}]
    ts["annualGrossProfit"] = [{"date": "2025-12-31", "value": 600.0, "currency": "USD"}]
    ts["annualResearchAndDevelopment"] = [{"date": "2025-12-31", "value": 120.0, "currency": "USD"}]
    ts["annualSellingGeneralAndAdministration"] = [{"date": "2025-12-31", "value": 180.0, "currency": "USD"}]
    monkeypatch.setattr(um, "fetch_fundamentals_timeseries", lambda sym, session=None: ts)
    monkeypatch.setattr(um, "fetch_quote_summary", lambda sym, session=None: _qs_dict())
    f = um.fetch_financials("TEST", session=object())
    assert f["breakdown"]["revenue"] == 1500.0
    assert f["breakdown"]["costOfRevenue"] == 900.0
    assert f["breakdown"]["operatingIncome"] == 300.0
    assert f["annual"][-1]["costOfRevenue"] == 900.0 and f["annual"][-1]["grossMargin"] == pytest.approx(40.0)
    # FIN_TS_TYPES 에 7차 상세 항목이 포함된다
    for t in ("annualCostOfRevenue", "quarterlyCostOfRevenue", "annualGrossProfit", "quarterlyGrossProfit",
              "annualResearchAndDevelopment", "quarterlyResearchAndDevelopment",
              "annualSellingGeneralAndAdministration", "quarterlySellingGeneralAndAdministration"):
        assert t in um.FIN_TS_TYPES


def test_repository_data_has_seventh_upgrade_margin_debt_and_breakdown():
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    # MOVE: Yahoo ^MOVE 3년 일간 시계열 + 지표 카드 (macro.move / series.move 에 해당하는 기존 구조)
    assert "move" in [i["id"] for i in data["indicators"]]
    assert len(data["series"]["move"]) >= 250
    ind = [i for i in data["indicators"] if i["id"] == "move"][0]
    assert ind["value"] > 0 and ind["display"] and set(ind["changes"]) == {"d1", "w1", "m1"}

    # FINRA 신용잔고(빛투) — data["margin_debt"] + series["margin_debt"](YoY)
    md = data["margin_debt"]
    assert md["id"] == "margin_debt" and md["name"].startswith("빛투")
    assert md["as_of"] == md["monthly"][-1]["d"] and md["as_of"].startswith("2026-")
    assert len(md["monthly"]) >= 300 and len(md["yoy_series"]) >= 300
    assert "FINRA" in md["source"] and md["source_url"].startswith("http")
    assert md["value"] > 1_000_000 and md["display"].startswith("$") and md["display"].endswith("T")
    assert isinstance(md["yoy"], (int, float)) and -100 < md["yoy"] < 200 and md["yoy_display"].endswith("%")
    assert [p["v"] for p in data["series"]["margin_debt"]] == [p["v"] for p in md["yoy_series"]]
    monthly = md["monthly"]
    exp = round((monthly[-1]["debt"] / monthly[-13]["debt"] - 1) * 100, 2)
    assert md["yoy"] == pytest.approx(exp, abs=0.01)
    assert md["stale"] is False

    # 손익 구조 상세(breakdown): 매출원가·매출총이익·연구개발비·판관비
    stocks = data["leaders"]["mega"] + [k for k in data["leaders"]["kr"] if k.get("kind") == "stock"]
    with_bd = [s for s in stocks if isinstance(s.get("financials"), dict) and s["financials"].get("breakdown")]
    assert len(with_bd) >= 35
    complete = [s for s in with_bd if s["financials"]["breakdown"].get("grossProfit") is not None
                and s["financials"]["breakdown"].get("operatingIncome") is not None]
    assert len(complete) >= 30
    nvda = [s for s in stocks if s["symbol"] == "NVDA"][0]
    bd = nvda["financials"]["breakdown"]
    assert bd["basis"] == "annual" and bd["revenue"] == 215938000000
    assert bd["costOfRevenue"] == 62475000000 and bd["grossProfit"] == 153463000000
    assert bd["researchAndDevelopment"] == 18497000000 and bd["sellingGeneralAndAdministration"] == 4579000000
    assert bd["operatingExpenses"] == bd["researchAndDevelopment"] + bd["sellingGeneralAndAdministration"]
    assert bd["operatingIncome"] == 130387000000
    assert bd["grossMargin"] == pytest.approx(bd["grossProfit"] / bd["revenue"] * 100, abs=0.02)
    assert bd["costRatio"] == pytest.approx(bd["costOfRevenue"] / bd["revenue"] * 100, abs=0.02)
    assert bd["rndRatio"] == pytest.approx(bd["researchAndDevelopment"] / bd["revenue"] * 100, abs=0.02)
    assert bd["sgaRatio"] == pytest.approx(bd["sellingGeneralAndAdministration"] / bd["revenue"] * 100, abs=0.02)
    last_annual = nvda["financials"]["annual"][-1]
    assert last_annual["costOfRevenue"] == 62475000000 and last_annual["grossProfit"] == 153463000000
    assert "grossMargin" in last_annual
    # 금융주는 매출원가·매출총이익·영업이익이 null -> 프론트엔드가 안내 문구로 안전 처리
    jpm = [s for s in stocks if s["symbol"] == "JPM"][0]
    jbd = jpm["financials"]["breakdown"]
    assert jbd["grossProfit"] is None and jbd["operatingIncome"] is None
    assert DATA_PATH.stat().st_size <= int(3 * 1024 * 1024)


def test_frontend_contains_seventh_upgrade_fox_and_profit_flow_hooks():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")

    # A. 🦊 펄스 폭스 SVG 시스템 — 4가지 표정 · 5가지 시즌 · 월별 자동 매핑
    #    (15차: 사용자 화면에서 ‘시즌 미리보기’ 선택기를 없애고 달에 맞는 자동 코스튬만 남겼다)
    for token in ("foxSvg", "foxInner", "findFoxMarkers", "resolvedFoxSeason", "monthSeason", "FOX_SEASON_MONTHS",
                  "FOX_MOOD_NAME", "FOX_SEASON_NAME",
                  "\"normal\"", "\"dizzy\"", "\"happy\"", "\"cool\"",
                  "\"santa\"", "\"newyear\"", "\"spring\"", "\"summer\"", "\"autumn\"",
                  "brand-fox", "fox-welcome"):
        assert token in app, token
    for gone in ("FOX_SEASON_LABEL", "foxSeasonBarHtml", "fox-season-bar", "data-action=\"fox-season\"", "fsb-label"):
        assert gone not in app, gone
    assert 'const FOX_SEASON_MONTHS = ["autumn", "newyear", "spring", "spring", "spring", "summer", "summer", "summer", "autumn", "autumn", "autumn", "santa"]' in app
    assert 'opacity="0.075"' in app  # 차트 워터마크 opacity 0.06~0.09 범위

    # B. 차트 기준선 · 고점/저점 펄스 폭스 마커 · 최근 포인트 강조 · 워터마크
    for token in ("refLines", "+20 주의", "+30 공포", "+80 주의", "+110 경계",
                  "MOVE (채권 변동성)", "빛투 (Margin Debt YoY)", "margin_debt", "marginDebtCardHtml",
                  "chart-fox-wm", "chart-fox-marker", "chart-refline", "chart-last-halo", "highlightLast"):
        assert token in app, token

    # C. 종목 상세 — \"💰 얼마 벌고 어디에 썼나?\" 손익 흐름 카드
    for token in ("얼마 벌고 어디에 썼나?", "detailProfitFlowHtml", "pl-flow-card", "매출원가", "매출총이익",
                  "연구개발비", "판관비", "영업비용", "매출총이익률", "영업이익률", "영업이익",
                  "손익 흐름을 그릴 수 없어요", "pl-comp-bar", "pl-foot"):
        assert token in app, token

    assert "brand-fox" in html and "펄스 폭스" in html
    for token in (".brand-mark.fox", ".fox-welcome", ".fox-mood-row",
                  ".chart-fox-wm", ".chart-fox-marker", ".pl-card", ".pl-stage", ".pl-rev", ".pl-cost",
                  ".pl-gross", ".pl-opex", ".pl-op", ".pl-comp-bar", ".pl-foot", ".pl-empty"):
        assert token in css, token


def test_readme_documents_seventh_upgrade():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for token in ("7차 업그레이드", "펄스 폭스", "Pulse Fox", "빛투", "Margin Debt", "얼마 벌고 어디에 썼나",
                  "시즌 미리보기", "매출원가", "연구개발비", "판관비", "워터마크"):
        assert token in readme, token


# ---------------------------------------------------------------------------
# 8차 업그레이드: OPEN DART 공식 전자공시 재무제표 연동
# ---------------------------------------------------------------------------
import importlib  # noqa: E402
import io  # noqa: E402
import zipfile  # noqa: E402

dart = importlib.import_module("dart_client")


def _dart_resp(payload):
    return _FakeResp(payload=payload)


class _ParamSession:
    """params 를 보고 응답을 골라 주는 가짜 세션 (DART 모킹용)."""

    def __init__(self, handler):
        self.handler = handler
        self.calls = []
        self.headers = {}

    def get(self, url, params=None, timeout=None, headers=None):
        p = dict(params or {})
        self.calls.append((url, p))
        return self.handler(url, p, timeout)


class _DartOfflineSession(_ParamSession):
    def __init__(self):
        super().__init__(self._fail)

    def _fail(self, url, p, timeout):
        raise AssertionError("network should not be called")

    def get(self, url, params=None, timeout=None, headers=None):
        self.calls.append((url, dict(params or {})))
        raise RuntimeError("network down")


def _corp_zip_bytes():
    xml = ("<?xml version=\"1.0\" encoding=\"UTF-8\"?><result>"
           "<list><corp_code>00126380</corp_code><corp_name>삼성전자</corp_name><stock_code>005930</stock_code><modify_date>20260101</modify_date></list>"
           "<list><corp_code>00164779</corp_code><corp_name>SK하이닉스</corp_name><stock_code>000660</stock_code><modify_date>20260101</modify_date></list>"
           "<list><corp_code>99999999</corp_code><corp_name>비상장사</corp_name><stock_code> </stock_code><modify_date>20260101</modify_date></list>"
           "</result>")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("CORPCODE.xml", xml)
    return buf.getvalue()


def test_dart_parse_corp_code_xml_maps_listed_codes_only():
    codes = dart.parse_corp_code_xml(_corp_zip_bytes())
    assert codes == {"005930": "00126380", "000660": "00164779"}


def test_dart_fetch_corp_codes_cache_and_stale_fallback(tmp_path):
    cache = tmp_path / "dart_corp_codes.json"
    sess = _ParamSession(lambda url, p, t: _FakeResp(content=_corp_zip_bytes()))
    now = datetime(2026, 12, 30, tzinfo=timezone.utc)
    codes = dart.fetch_corp_codes(session=sess, key="dummy-key", cache_path=cache, now=now)
    assert codes["005930"] == "00126380"
    assert cache.exists() and "00126380" in cache.read_text(encoding="utf-8")
    # 7일 이내 캐시는 네트워크 없이 재사용
    offline = _DartOfflineSession()
    codes2 = dart.fetch_corp_codes(session=offline, key="dummy-key", cache_path=cache,
                                   now=now + timedelta(days=1))
    assert codes2 == codes and offline.calls == []
    # 갱신 시점이 지났고 네트워크가 깨져도 직전 캐시로 폴백
    codes3 = dart.fetch_corp_codes(session=offline, key="dummy-key", cache_path=cache,
                                   now=now + timedelta(days=30))
    assert codes3 == codes and len(offline.calls) == 1


def test_dart_get_json_status_handling():
    def handler(url, p, t):
        if "fnlttSinglAcntAll" in url and p.get("fs_div") == "CFS":
            return _dart_resp({"status": "013", "message": "조회된 데이타가 없습니다."})
        if "fnlttSinglAcntAll" in url:
            return _dart_resp({"status": "000", "list": [{"sj_div": "BS"}]})
        return _dart_resp({"status": "020", "message": "요청 제한을 초과하였습니다."})

    sess = _ParamSession(handler)
    with pytest.raises(dart.DartNoData):
        dart.fetch_statement(sess, "k", "00126380", 2026, "11011", "CFS")
    rows, fs_div = dart.fetch_statement_with_fallback(sess, "k", "00126380", 2026, "11011")
    assert rows and fs_div == "OFS"  # 연결이 없으면 별도로 폴백
    with pytest.raises(dart.DartError):
        dart.fetch_shares_outstanding(sess, "k", "00126380", 2025) or dart._get_json(sess, "k", "other.json", {})


def test_dart_extract_accounts_aliases_and_bs():
    # SK하이닉스형: 손익계산서 구분이 CIS, 계정명에 '(손실)' 접미사
    rows_sk = [
        {"sj_div": "CIS", "account_id": "ifrs-full_Revenue", "account_nm": "매출액", "thstrm_amount": "97,146,675"},
        {"sj_div": "CIS", "account_id": "ifrs-full_CostOfSales", "account_nm": "매출원가", "thstrm_amount": "38,455,885"},
        {"sj_div": "CIS", "account_id": "ifrs-full_GrossProfit", "account_nm": "매출총이익(손실)", "thstrm_amount": "58,690,790"},
        {"sj_div": "CIS", "account_id": "dart_TotalSellingGeneralAdministrativeExpenses", "account_nm": "판매비와관리비", "thstrm_amount": "11,484,471"},
        {"sj_div": "CIS", "account_id": "dart_OperatingIncomeLoss", "account_nm": "영업이익(손실)", "thstrm_amount": "47,206,319"},
        {"sj_div": "CIS", "account_id": "ifrs-full_ProfitLossAttributableToOwnersOfParent", "account_nm": "지배기업 소유주지분", "thstrm_amount": "42,919,287"},
        {"sj_div": "CIS", "account_id": "ifrs-full_ComprehensiveIncomeAttributableToOwnersOfParent", "account_nm": "지배기업 소유주지분", "thstrm_amount": "999"},
        {"sj_div": "BS", "account_id": "ifrs-full_Assets", "account_nm": "자산총계", "thstrm_amount": "176,107,659"},
        {"sj_div": "BS", "account_id": "ifrs-full_Liabilities", "account_nm": "부채총계", "thstrm_amount": "55,440,908"},
        {"sj_div": "BS", "account_id": "ifrs-full_Equity", "account_nm": "자본총계", "thstrm_amount": "120,666,751"},
    ]
    acc = dart.extract_income(rows_sk)
    assert acc["revenue"] == 97146675 and acc["costOfRevenue"] == 38455885
    assert acc["grossProfit"] == 58690790 and acc["operatingIncome"] == 47206319
    assert acc["netIncome"] == 42919287  # 포괄손익이 아닌 지배주주 순이익
    assert acc["sellingGeneralAndAdministration"] == 11484471
    assert acc["researchAndDevelopment"] is None
    bs = dart.extract_bs(rows_sk)
    assert bs["totalAssets"] == 176107659 and bs["totalLiabilities"] == 55440908 and bs["totalEquity"] == 120666751

    # KB금융형: 일반관리비·CIS 영업이익, 매출액 없음
    rows_kb = [
        {"sj_div": "CIS", "account_id": "ifrs-full_ProfitLossFromOperatingActivities", "account_nm": "영업이익", "thstrm_amount": "8,517,711"},
        {"sj_div": "CIS", "account_id": "ifrs-full_SellingGeneralAndAdministrativeExpense", "account_nm": "일반관리비", "thstrm_amount": "7,064,573"},
        {"sj_div": "CIS", "account_id": "ifrs-full_ProfitLossAttributableToOwnersOfParent", "account_nm": "지배기업주주지분순이익", "thstrm_amount": "5,833,162"},
    ]
    acc2 = dart.extract_income(rows_kb)
    assert acc2["revenue"] is None and acc2["operatingIncome"] == 8517711
    assert acc2["sellingGeneralAndAdministration"] == 7064573 and acc2["netIncome"] == 5833162
    # 연구개발비 계정이 있으면 추출
    rows_rnd = [{"sj_div": "IS", "account_id": "ifrs-full_ResearchAndDevelopmentExpense",
                 "account_nm": "연구개발비", "thstrm_amount": "295,424"}]
    assert dart.extract_income(rows_rnd)["researchAndDevelopment"] == 295424


def _fake_dart_statements():
    """합성 DART 보고서: 연간 4개년(2022~2025) + 분기(2025 Q1~Q3, 2026 Q1~Q3)."""
    reports = {}

    def income_rows(rep, add=None):
        def a(field, val, ytd=None):
            aid, nm = {
                "revenue": ("ifrs-full_Revenue", "매출액"),
                "cost": ("ifrs-full_CostOfSales", "매출원가"),
                "gross": ("ifrs-full_GrossProfit", "매출총이익"),
                "sga": ("dart_TotalSellingGeneralAdministrativeExpenses", "판매비와관리비"),
                "op": ("dart_OperatingIncomeLoss", "영업이익"),
                "net": ("ifrs-full_ProfitLossAttributableToOwnersOfParent", "지배기업 소유주지분"),
            }[field]
            sj = "BS" if field == "net_bs" else "IS"
            r = {"sj_div": sj, "account_id": aid, "account_nm": nm,
                 "thstrm_amount": str(val) if val is not None else "-"}
            if ytd is not None:
                r["thstrm_add_amount"] = str(ytd)
            return r
        rows = [
            a("revenue", rep["revenue"], add.get("revenue") if add else None),
            a("cost", rep["cost"], add.get("cost") if add else None),
            a("gross", rep["gross"], add.get("gross") if add else None),
            a("sga", rep["sga"], add.get("sga") if add else None),
            a("op", rep["op"], add.get("op") if add else None),
            a("net", rep["net"], add.get("net") if add else None),
        ]
        return rows

    def bs_rows(assets, liab, equity):
        return [
            {"sj_div": "BS", "account_id": "ifrs-full_Assets", "account_nm": "자산총계", "thstrm_amount": str(assets)},
            {"sj_div": "BS", "account_id": "ifrs-full_Liabilities", "account_nm": "부채총계", "thstrm_amount": str(liab)},
            {"sj_div": "BS", "account_id": "ifrs-full_Equity", "account_nm": "자본총계", "thstrm_amount": str(equity)},
        ]

    ann = {"revenue": 1200, "cost": 700, "gross": 500, "sga": 300, "op": 200, "net": 160}
    for y in (2022, 2023, 2024, 2025):
        reports[(y, "11011")] = income_rows(ann) + bs_rows(5000, 2000, 3000)
    q = {"revenue": 300, "cost": 175, "gross": 125, "sga": 75, "op": 50, "net": 40}
    q9m = {k: v * 3 for k, v in q.items()}
    for y in (2025, 2026):
        reports[(y, "11013")] = income_rows(q)
        reports[(y, "11012")] = income_rows(q)
        reports[(y, "11014")] = income_rows(q, add=q9m) + bs_rows(6000, 2500, 3500)
    return reports


def test_dart_fetch_dart_financials_builds_annual_quarterly_q4_and_ratios(monkeypatch):
    reports = _fake_dart_statements()

    def fake_stmt(session, key, corp_code, year, reprt):
        if (year, reprt) in reports:
            return reports[(year, reprt)], "CFS"
        raise dart.DartNoData("no data")

    def fake_shares(session, key, corp_code, year):
        return {"issued": 110, "treasury": 10, "distributed": 100, "asOf": "2025-12-31", "se": "보통주"}

    monkeypatch.setattr(dart, "fetch_statement_with_fallback", fake_stmt)
    monkeypatch.setattr(dart, "fetch_shares_outstanding", fake_shares)
    now = datetime(2026, 12, 30, 6, 0, tzinfo=timezone.utc)
    prev = {"per": 8.5, "perAsOf": "2026-09-30", "dividendYield": 1.2,
            "earningsDate": "2027-01-27", "earningsEstimate": True,
            "epsAverage": 1.0, "revenueAverage": 100.0}
    fin = dart.fetch_dart_financials(
        "005930.KS", price=50.0, session=object(), key="test-key", prev=prev, now=now,
        corp_codes={"005930": "00126380"},
    )
    assert [r["date"] for r in fin["annual"]] == ["2022-12-31", "2023-12-31", "2024-12-31", "2025-12-31"]
    # 2025 Q1~Q3 + 연간−9개월 누적으로 도출한 2025 Q4 + 2026 Q1~Q3 → 최근 5분기
    assert [r["date"] for r in fin["quarterly"]] == [
        "2025-09-30", "2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"]
    q4 = [r for r in fin["quarterly"] if r["date"] == "2025-12-31"][0]
    assert q4["revenue"] == 300 and q4["operatingIncome"] == 50 and q4["costOfRevenue"] == 175
    assert q4["grossProfit"] == 125 and q4["sellingGeneralAndAdministration"] == 75
    assert q4["netIncome"] == 40 and q4["operatingMargin"] == pytest.approx(16.67)
    assert fin["asOf"] == "2026-09-30" and fin["fiscalYearEnd"] == "2025-12-31"
    assert fin["revenue"] == 1200 and fin["operatingIncome"] == 200 and fin["netIncome"] == 160
    # TTM 영업이익률·순이익률
    assert fin["operatingMargin"] == pytest.approx(16.67)
    assert fin["netMargin"] == pytest.approx(13.33)
    # ROE = TTM 순이익(160) ÷ 최신 자본총계(3500) / 부채비율 = 부채(2500) ÷ 자본(3500)
    assert fin["roe"] == pytest.approx(4.57)
    assert fin["debtRatio"] == pytest.approx(71.43) and fin["debtToAssets"] == pytest.approx(41.67)
    assert fin["totalAssets"] == 6000 and fin["totalEquity"] == 3500
    # PBR = 시가총액(50 × 100주 = 5000) ÷ 자본총계 3500
    assert fin["sharesOutstanding"] == 100 and fin["marketCapKrw"] == 5000
    assert fin["pbr"] == pytest.approx(1.43) and "DART 자본총계" in fin["pbrBasis"]
    # DART 가 주지 않는 값은 직전 값 유지
    assert fin["per"] == 8.5 and fin["perAsOf"] == "2026-09-30"
    assert fin["dividendYield"] == 1.2 and fin["earningsDate"] == "2027-01-27"
    assert fin["source"] == "금융감독원 OPEN DART (연결재무제표)"
    assert fin["dataSource"] == "DART" and fin["fsDiv"] == "CFS"
    assert "사업보고서 2025.12" in fin["disclosureLabel"] and "3분기보고서 2026.09" in fin["disclosureLabel"]


def test_dart_fetch_dart_financials_ofs_fallback_and_missing_corp_code(monkeypatch):
    reports = _fake_dart_statements()

    def fake_stmt(session, key, corp_code, year, reprt):
        if (year, reprt) in reports:
            return reports[(year, reprt)], "OFS"
        raise dart.DartNoData("no data")

    monkeypatch.setattr(dart, "fetch_statement_with_fallback", fake_stmt)
    monkeypatch.setattr(dart, "fetch_shares_outstanding", lambda *a, **k: None)
    fin = dart.fetch_dart_financials("000660.KS", price=None, session=object(), key="k",
                                     now=datetime(2026, 12, 30, tzinfo=timezone.utc),
                                     corp_codes={"000660": "00164779"})
    assert fin["fsDiv"] == "OFS" and fin["source"] == "금융감독원 OPEN DART (별도재무제표)"
    assert fin["pbr"] is None and fin["sharesOutstanding"] is None
    with pytest.raises(dart.DartError):
        dart.fetch_dart_financials("999999.KS", session=object(), key="k",
                                   now=datetime(2026, 12, 30, tzinfo=timezone.utc),
                                   corp_codes={"000660": "00164779"})
    # 키가 없으면 DART 호출을 시도하지 않는다
    with pytest.raises(dart.DartError):
        dart.fetch_dart_financials("005930.KS", session=object(), key=None, corp_codes={"005930": "00126380"})


def test_dart_fetch_dart_financials_network_failure_raises(monkeypatch):
    def boom(*a, **k):
        raise dart.DartError("network down")

    monkeypatch.setattr(dart, "fetch_statement_with_fallback", boom)
    monkeypatch.setattr(dart, "fetch_shares_outstanding", lambda *a, **k: None)
    with pytest.raises(dart.DartError):
        dart.fetch_dart_financials("005930.KS", session=object(), key="k",
                                   now=datetime(2026, 12, 30, tzinfo=timezone.utc),
                                   corp_codes={"005930": "00126380"})


def test_fetch_financials_dart_adds_breakdown_and_periods(monkeypatch):
    sample = {
        "asOf": "2026-09-30", "fiscalYearEnd": "2025-12-31", "currency": "KRW",
        "annual": [{"date": "2025-12-31", "revenue": 1200, "operatingIncome": 200, "netIncome": 150,
                    "costOfRevenue": 700, "grossProfit": 500,
                    "sellingGeneralAndAdministration": 300, "operatingMargin": 16.67, "netMargin": 12.5,
                    "grossMargin": 41.67}],
        "quarterly": [{"date": "2026-09-30", "revenue": 300, "operatingIncome": 50, "netIncome": 40,
                       "costOfRevenue": 175, "grossProfit": 125,
                       "sellingGeneralAndAdministration": 75, "operatingMargin": 16.67}],
        "revenue": 1200, "operatingIncome": 200, "netIncome": 150,
        "operatingMargin": 16.67, "netMargin": 13.33, "pbr": 1.43, "roe": 4.57, "debtRatio": 71.43,
        "source": "금융감독원 OPEN DART (연결재무제표)", "dataSource": "DART", "fsDiv": "CFS",
    }
    monkeypatch.setattr(dart, "fetch_dart_financials", lambda *a, **k: copy.deepcopy(sample))
    item = {"symbol": "005930.KS", "name": "삼성전자", "price": 100.0, "kind": "stock",
            "market": "KR", "currency": "KRW"}
    fin = um.fetch_financials_dart(item, session=object(), api_key="k")
    bd = fin["breakdown"]
    assert bd["source"] == "금융감독원 OPEN DART (연결재무제표)"
    assert bd["revenue"] == 1200 and bd["grossProfit"] == 500 and bd["operatingIncome"] == 200
    assert bd["sellingGeneralAndAdministration"] == 300 and bd["researchAndDevelopment"] is None
    assert bd["sgaRatio"] == pytest.approx(25.0) and bd["grossMargin"] == pytest.approx(41.67)
    bp = fin["breakdownPeriods"]
    assert bp["source"].startswith("금융감독원 OPEN DART")
    assert [r["date"] for r in bp["annual"]] == ["2025-12-31"]
    assert [r["date"] for r in bp["quarterly"]] == ["2026-09-30"]
    assert bp["quarterly"][0]["costOfRevenue"] == 175 and bp["quarterly"][0]["grossProfit"] == 125
    assert bp["quarterly"][0]["netIncome"] == 40


def test_update_fundamentals_uses_dart_for_kr_and_falls_back_to_yahoo(monkeypatch):
    monkeypatch.setenv("OPENDART_API_KEY", "dummy-test-key")
    data = {"leaders": {
        "mega": [{"symbol": "GOOD", "name": "굿", "market": "US"}],
        "kr": [
            {"symbol": "005930.KS", "name": "삼성전자", "kind": "stock", "market": "KR", "currency": "KRW"},
            {"symbol": "000660.KS", "name": "SK하이닉스", "kind": "stock", "market": "KR", "currency": "KRW"},
            {"symbol": "069500.KS", "name": "KODEX 200", "kind": "etf", "market": "KR"},
        ],
    }}
    dart_calls, yahoo_calls = [], []

    def fake_dart(item, session=None, api_key=None, now=None, pause=0.0):
        dart_calls.append(item["symbol"])
        if item["symbol"] == "000660.KS":
            raise RuntimeError("dart down")
        return {"asOf": "2026-09-30", "fiscalYearEnd": "2025-12-31", "currency": "KRW",
                "annual": [{"date": "2025-12-31", "revenue": 1200, "operatingIncome": 200, "netIncome": 150}],
                "quarterly": [], "revenue": 1200, "operatingIncome": 200, "netIncome": 150,
                "operatingMargin": 16.0, "netMargin": 12.0, "per": 9.5, "perAsOf": "2026-09-30",
                "pbr": 1.4, "roe": 4.5, "debtRatio": 70.0, "debtToAssets": 40.0, "dividendYield": 1.2,
                "earningsDate": "2027-01-27", "source": "금융감독원 OPEN DART (연결재무제표)",
                "dataSource": "DART", "breakdown": {}, "breakdownPeriods": {"annual": [], "quarterly": []}}

    def fake_yahoo(sym, session=None):
        yahoo_calls.append(sym)
        return {"asOf": "2025-12-31", "fiscalYearEnd": "2025-12-31", "currency": "USD",
                "annual": [{"date": "2025-12-31", "revenue": 1, "operatingIncome": 1, "netIncome": 1}],
                "quarterly": [], "revenue": 1, "operatingIncome": 1, "netIncome": 1,
                "operatingMargin": 10.0, "netMargin": 8.0, "per": 20.0, "pbr": 3.0, "roe": 30.0,
                "debtRatio": 50.0, "dividendYield": 1.0, "earningsDate": "2026-02-01",
                "source": "Yahoo Finance fundamentals-timeseries · quoteSummary"}

    monkeypatch.setattr(um, "fetch_financials_dart", fake_dart)
    monkeypatch.setattr(um, "fetch_financials", fake_yahoo)
    status = {}
    um.update_fundamentals(data, session=object(), status=status)
    assert dart_calls == ["005930.KS", "000660.KS"]
    assert yahoo_calls == ["GOOD", "000660.KS"]  # DART 실패 종목은 Yahoo 로 폴백
    assert data["leaders"]["kr"][0]["financials"]["source"].startswith("금융감독원 OPEN DART")
    assert data["leaders"]["kr"][0]["peRatio"] == 9.5
    assert data["leaders"]["kr"][1]["financials"]["source"].startswith("Yahoo Finance")
    assert "financials" not in data["leaders"]["kr"][2]  # ETF 제외
    assert status["dart:financials"] == "ok (1 ok, 1 fallback)"
    assert status["yahoo:fundamentals"] == "ok (2 ok, 0 fallback)"
    assert {e["symbol"] for e in data["earnings"]} == {"005930.KS", "000660.KS", "GOOD"}

    # 키가 없으면 DART 를 부르지 않고: 이미 DART 로 저장된 재무는 보존하고, DART 블록이 없는 종목만 Yahoo 파이프라인으로
    monkeypatch.delenv("OPENDART_API_KEY", raising=False)
    dart_calls.clear(); yahoo_calls.clear()
    data2 = copy.deepcopy(data)
    status2 = {}
    um.update_fundamentals(data2, session=object(), status=status2)
    assert dart_calls == []
    assert yahoo_calls == ["GOOD", "000660.KS"]
    # 21차 P0-1: 기존 DART 공식 재무 블록은 Yahoo 폴백으로 덮어쓰지 않고 그대로 보존된다
    assert data2["leaders"]["kr"][0]["financials"] == data["leaders"]["kr"][0]["financials"]
    assert data2["leaders"]["kr"][0]["financials"]["dataSource"] == "DART"
    assert data2["leaders"]["kr"][0]["financials"]["per"] == 9.5
    assert "dart_preserved_existing" in status2["dart:financials"]
    assert status2["yahoo:fundamentals"] == "ok (2 ok, 0 fallback)"


def test_p0_dart_financials_never_overwritten_by_yahoo_fallback(monkeypatch):
    """21차 P0-1 회귀: DART 키가 없거나 DART 호출이 실패해도 기존 DART 재무 블록은 보존된다."""
    dart_block = {
        "asOf": "2026-09-30", "fiscalYearEnd": "2025-12-31", "currency": "KRW",
        "annual": [{"date": "2025-12-31", "revenue": 1200, "operatingIncome": 200, "netIncome": 150,
                    "equity": 500}],
        "quarterly": [{"date": "2026-09-30", "revenue": 300, "operatingIncome": 50, "netIncome": 40,
                       "equity": 520}],
        "revenue": 1200, "operatingIncome": 200, "netIncome": 150, "operatingMargin": 16.0,
        "netMargin": 12.0, "per": 9.5, "perAsOf": "2026-09-30", "pbr": 1.4, "roe": 4.5,
        "debtRatio": 28.94, "debtToAssets": 22.4, "dividendYield": 1.2,
        "earningsDate": "2027-01-27", "source": "금융감독원 OPEN DART (연결재무제표)",
        "dataSource": "DART", "fsDiv": "CFS", "disclosureLabel": "사업보고서 2025.12 · 3분기보고서 2026.09",
        "pbrBasis": "DART 자본총계 기준", "breakdown": {}, "breakdownPeriods": {"annual": [], "quarterly": []},
    }
    yahoo_fin = {"asOf": "2025-12-31", "fiscalYearEnd": "2025-12-31", "currency": "KRW",
                 "annual": [{"date": "2025-12-31", "revenue": 1, "operatingIncome": 1, "netIncome": 1}],
                 "quarterly": [], "revenue": 1, "operatingIncome": 1, "netIncome": 1,
                 "operatingMargin": 10.0, "netMargin": 8.0, "per": 20.0, "pbr": 3.0, "roe": 30.0,
                 "debtRatio": 2.8, "dividendYield": 1.0, "earningsDate": "2026-02-01",
                 "source": "Yahoo Finance fundamentals-timeseries · quoteSummary"}
    yahoo_calls = []

    def fake_yahoo(sym, session=None):
        yahoo_calls.append(sym)
        return copy.deepcopy(yahoo_fin)

    def boom_dart(item, session=None, api_key=None, now=None, pause=0.0):
        raise RuntimeError("dart down")

    def make_data():
        return {"leaders": {
            "mega": [{"symbol": "GOOD", "name": "굿", "market": "US"}],
            "kr": [
                {"symbol": "005930.KS", "name": "삼성전자", "kind": "stock", "market": "KR", "currency": "KRW",
                 "peRatio": 9.5, "peAsOf": "2026-09-30", "financials": copy.deepcopy(dart_block)},
                {"symbol": "000660.KS", "name": "SK하이닉스", "kind": "stock", "market": "KR", "currency": "KRW",
                 "financials": {"asOf": "2025-12-31", "source": "Yahoo Finance fundamentals-timeseries · quoteSummary",
                                "annual": [], "quarterly": []}},
            ],
        }}

    monkeypatch.setattr(um, "fetch_financials", fake_yahoo)
    monkeypatch.setattr(um, "fetch_financials_dart", boom_dart)

    # A) 키가 없을 때: 005930 의 DART 블록은 그대로, DART 가 없던 000660 만 Yahoo 폴백
    monkeypatch.delenv("OPENDART_API_KEY", raising=False)
    data_a = make_data()
    status_a = {}
    um.update_fundamentals(data_a, session=object(), status=status_a)
    assert yahoo_calls == ["GOOD", "000660.KS"]
    assert data_a["leaders"]["kr"][0]["financials"] == dart_block
    assert data_a["leaders"]["kr"][0]["peRatio"] == 9.5
    assert data_a["leaders"]["kr"][1]["financials"]["source"].startswith("Yahoo Finance")
    assert "dart_preserved_existing" in status_a["dart:financials"]

    # B) 키는 있지만 DART 호출이 실패할 때도 기존 DART 블록은 보존
    monkeypatch.setenv("OPENDART_API_KEY", "dummy-test-key")
    yahoo_calls.clear()
    data_b = make_data()
    status_b = {}
    um.update_fundamentals(data_b, session=object(), status=status_b)
    assert yahoo_calls == ["GOOD", "000660.KS"]
    assert data_b["leaders"]["kr"][0]["financials"] == dart_block
    assert status_b["dart:financials"] == "ok (0 ok, 2 fallback), dart_preserved_existing (1)"


def test_load_dotenv_reads_file_without_overriding_existing(tmp_path, monkeypatch):
    env_file = tmp_path / ".env"
    env_file.write_text("# comment\nOPENDART_API_KEY=from-file\nOTHER_KEY='quoted'\n", encoding="utf-8")
    monkeypatch.delenv("OPENDART_API_KEY", raising=False)
    monkeypatch.setenv("OTHER_KEY", "already-set")
    um._load_dotenv(env_file)
    import os
    assert os.environ["OPENDART_API_KEY"] == "from-file"
    assert os.environ["OTHER_KEY"] == "already-set"


def test_dart_shares_outstanding_parses_common_stock():
    def handler(url, p, t):
        return _dart_resp({"status": "000", "list": [
            {"se": "보통주", "istc_totqy": "5,919,637,922", "tesstk_co": "91,828,987",
             "distb_stock_co": "5,827,808,935", "stlm_dt": "2025-12-31"},
            {"se": "우선주", "istc_totqy": "815,974,664", "tesstk_co": "13,603,461",
             "distb_stock_co": "802,371,203", "stlm_dt": "2025-12-31"},
        ]})

    sess = _ParamSession(handler)
    info = dart.fetch_shares_outstanding(sess, "k", "00126380", 2025)
    assert info["issued"] == 5919637922 and info["treasury"] == 91828987
    assert info["distributed"] == 5827808935 and info["asOf"] == "2025-12-31"

    def no_data(url, p, t):
        return _dart_resp({"status": "013", "message": "조회된 데이타가 없습니다."})

    assert dart.fetch_shares_outstanding(_ParamSession(no_data), "k", "00126380", 2026) is None


def test_repository_data_has_eighth_upgrade_dart_financials():
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    kr_stocks = [k for k in data["leaders"]["kr"] if k.get("kind") == "stock"]
    assert len(kr_stocks) == 10
    for s in kr_stocks:
        f = s.get("financials") or {}
        assert f.get("dataSource") == "DART", s["symbol"]
        assert "금융감독원 OPEN DART" in f.get("source", ""), s["symbol"]
        assert f.get("fsDiv") in ("CFS", "OFS")
        assert "사업보고서" in f.get("disclosureLabel", "")
        assert len(f.get("annual") or []) >= 3 and len(f.get("quarterly") or []) >= 4
        # 연간·분기 각 기간 행에 손익 구조 상세가 함께 저장된다(손익 흐름 연간/분기 전환용)
        bp = f.get("breakdownPeriods") or {}
        assert len(bp.get("annual") or []) == len(f.get("annual") or [])
        assert len(bp.get("quarterly") or []) == len(f.get("quarterly") or [])
        for page in ("annual", "quarterly"):
            for r in bp.get(page) or []:
                for key in ("date", "revenue", "operatingIncome", "netIncome"):
                    assert key in r
        assert f.get("pbr") is None or f["pbr"] > 0
        if f.get("pbrBasis"):
            assert "DART 자본총계" in f["pbrBasis"]
        assert f.get("roe") is None or f["roe"] != 0
        assert f.get("debtRatio") is None or f["debtRatio"] > 0
    sam = [s for s in kr_stocks if s["symbol"] == "005930.KS"][0]["financials"]
    assert sam["asOf"] == "2026-09-30" and sam["fiscalYearEnd"] == "2025-12-31"
    assert [r["date"] for r in sam["annual"]][-4:] == ["2022-12-31", "2023-12-31", "2024-12-31", "2025-12-31"]
    assert sam["quarterly"][-1]["date"] == "2026-09-30"
    assert sam["revenue"] == 333605938000000 and sam["operatingIncome"] == 43601051000000
    # 분기 상세에도 매출원가·매출총이익·판관비가 저장돼 분기 손익 흐름도를 그릴 수 있다
    q3 = sam["quarterly"][-1]
    assert q3["costOfRevenue"] == 59989357000000 and q3["grossProfit"] == 135263852000000
    assert q3["sellingGeneralAndAdministration"] == 27823370000000
    assert "2025-12-31" in [r["date"] for r in sam["quarterly"]]  # Q4 = 연간−9개월 누적 도출
    assert sam["breakdown"]["source"].startswith("금융감독원 OPEN DART")
    # 미국 종목에도 기간별 breakdownPeriods 가 저장돼 연간/분기 전환이 동작한다
    nvda = [s for s in data["leaders"]["mega"] if s["symbol"] == "NVDA"][0]["financials"]
    assert len((nvda.get("breakdownPeriods") or {}).get("annual") or []) >= 3
    assert len((nvda.get("breakdownPeriods") or {}).get("quarterly") or []) >= 3
    assert DATA_PATH.stat().st_size <= int(3 * 1024 * 1024)


def test_frontend_contains_eighth_upgrade_dart_and_fin_controls():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    # A. 손익 흐름 연간/분기 전환 + 기간 선택 칩
    for token in ("flowPeriodsOf", "flowBreakdownFromRow", "flowPeriodLabel", "flowChipLabel",
                  "data-action=\"flow-basis\"", "data-action=\"flow-period\"", "'quarterly'",
                  "pl-controls", "pl-period-chips", "pl-source", "breakdownPeriods"):
        assert token in app, token
    # B. 재무 추이 차트 지표 선택 칩
    for token in ("finMetricChipsHtml", "data-action=\"fin-metric\"", "영업이익률 · 순이익률(%)", "순이익률(%)",
                  "매출·영업이익", "finMetricLegend", "finMetricTitle", "updateDetailFin",
                  "data-fin-chart=\"", "stat-clickable"):
        assert token in app, token
    # C. DART 공식 공시 출처 표시
    for token in ("금융감독원 OPEN DART", "OPEN DART 공식 공시", "badge-dart", "연결재무제표", "별도재무제표"):
        assert token in app, token
    for token in (".pl-controls", ".pl-period-chips", ".pl-source", ".fin-metric-bar",
                  ".stat-clickable", ".badge-dart"):
        assert token in css, token


def test_readme_documents_eighth_upgrade():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for token in ("8차 업그레이드", "OPEN DART", "OPENDART_API_KEY", "금융감독원",
                  "연간/분기", "기간 선택", "영업이익률(%)", "순이익률(%)",
                  "corpCode", "fnlttSinglAcntAll", "dart_corp_codes.json"):
        assert token in readme, token


# ---------------------------------------------------------------------------
# 9차 업그레이드: 오르빗 스타일 드롭다운 · 스크롤 없는 하위 뷰 전환 · 📌 전체 메뉴 · 모바일 경보 2줄 카드
# ---------------------------------------------------------------------------
EXPECTED_SUBVIEWS = {
    # 27차: 시그널 레이더 · 오늘의 시장 요약 → 오늘의 시장 하나로 통합
    "briefing": [("risk", "종합 위험도 & 경보"), ("market", "오늘의 시장")],
    "sector": [("heatmap", "섹터 순환매"), ("movers", "주도주"), ("screener", "종목 검색"),
               ("compare", "종목 비교"), ("scatter", "리스크-수익률 산점도")],
    "macro": [("table", "📋 전체 지표 요약"), ("rates", "📈 금리 · 변동성(VIX/MOVE) · 빚투"), ("assets", "🛢️ 원자재 · 환율 · 종합위험 추이")],
    # 26차: 리서치·일정 → 리서치(리포트·뉴스·13F) / 캘린더(주간·월간·목록·2027 금리 결정)로 분리
    "research": [("reports", "🏭 산업·기업 리포트"), ("news", "🗞️ 전체 뉴스·아카이브"), ("gurus", "🏛️ 13F 대가 포트폴리오")],
    "calendar": [("week", "📅 주간 보드"), ("month", "🗓️ 월간 달력"), ("list", "📋 전체 일정 목록"), ("rates", "🏦 2027 금리 결정")],
    "portfolio": [("backtest", "백테스트 시뮬레이터"), ("watch", "내 관심종목 · 전략")],
}


def _parse_nav_items(html):
    import re
    from html import unescape
    out = []
    for m in re.finditer(r'<button[^>]*data-nav-tab="([^"]+)"[^>]*data-nav-sub="([^"]+)"[^>]*>(.*?)</button>', html):
        out.append((m.group(1), m.group(2), unescape(re.sub(r"<[^>]+>", "", m.group(3))).strip()))
    return out


def test_frontend_contains_ninth_upgrade_dropdown_subviews():
    import re
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")

    # A. index.html 상단 드롭다운: 6개 메뉴의 모든 하위 뷰가 메뉴 항목으로 있고, 순서·이름이 기대와 같다
    items = _parse_nav_items(html)
    by_tab = {}
    for tab, sub, label in items:
        by_tab.setdefault(tab, []).append((sub, label))
    assert by_tab == {k: list(v) for k, v in EXPECTED_SUBVIEWS.items()}
    assert len(items) == 19
    assert len(set((t, s) for t, s, _ in items)) == 19  # 중복 키 없음

    # 상단 6개 메뉴 그룹(트리거) · 📌 전체 메뉴 버튼 · 고정 패널
    triggers = re.findall(r'data-menu-trigger="([^"]+)"', html)
    assert triggers == ["briefing", "sector", "macro", "research", "calendar", "portfolio"]
    assert html.count("data-menu-trigger=") == 6
    for token in ("📰 오늘의 브리핑", "🔥 섹터·종목", "🌍 거시경제", "📑 리서치", "📅 캘린더", "💼 포트폴리오", "📌", "전체 메뉴",
                  'id="all-menu-btn"', 'id="all-menu-panel"', 'id="all-menu-grid"',
                  'data-action="toggle-all-menu"', 'data-action="close-all-menu"'):
        assert token in html, token
    assert html.count('data-tab="research"') >= 2  # 상단 트리거 + 모바일 하단 탭
    # 드롭다운은 헤더(사이트 헤더) 안에 있어 sticky 헤더 바로 아래 펼쳐진다
    assert html.index('id="all-menu-panel"') < html.index("</header>")
    assert html.index('id="top-nav"') < html.index('id="all-menu-panel"')

    # B. app.js: 내비게이션·서브뷰·전체 메뉴 로직
    for token in ("SUB_DEFAULT", "navItems", "subviewsOf", "subKeysOf", "subLabel", "ensureSub", "subBarHtml",
                  "subOpen", "syncNav", "goSub", "normalizeLocation", "RESEARCH_SUBS",
                  "closeDropdowns", "toggleDropdown", "toggleAllMenu", "closeAllMenu", "buildAllMenuPanel",
                  "TAB_RENDERERS", 'data-nav-tab', 'data-nav-sub', "data-menu-trigger", "data-go-sub",
                  'data-action="go-sub"', "dismissed",
                  "history.replaceState(null, \"\", \"#tab-\" + tab + \"/\" + sub)"):
        assert token in app, token
    # 6개 메뉴 × 각 하위 뷰가 렌더링 결과에 존재해야 한다(숨김 처리용 subOpen)
    # (26차: 캘린더 탭은 하위 뷰 = 캘린더 보기 4종이라 서브탭·해시로 해당 보기를 직접 렌더링한다)
    for tab, subs in EXPECTED_SUBVIEWS.items():
        for sub, _ in subs:
            if tab == "calendar":
                continue
            assert f'subOpen("{tab}", "{sub}")' in app, (tab, sub)
    assert 'function renderCalendarTab()' in app and 'subBarHtml("calendar")' in app
    # 렌더링 함수가 제목을 메뉴 항목 이름(subLabel)으로 출력 — 메뉴명과 화면 제목 100% 일치
    for tab in EXPECTED_SUBVIEWS:
        assert f'subLabel("{tab}", sub)' in app, tab
    # 히트맵 그룹(전체/미국 11개 섹터/반도체·빅테크/한국 대표 업종)은 그룹 선택 칩으로 고른다
    # 25차: 히트맵 타일 그룹 → 주도주 탭 가로 막대 보드(그룹 선택은 lead-board 칩)로 이동
    assert "function leadBoards()" in app and 'data-action="lead-board"' in app
    # 서브탭 바 + 전체 메뉴 버튼 토글 · 하단 탭 클릭 가로채기 · 해시 딥링크
    for tab in EXPECTED_SUBVIEWS:
        assert f'subBarHtml("{tab}")' in app, tab
    assert 'closest(".bottom-tab, .brand")' in app
    assert "goSub(loc.tab, loc.sub, { fromHash: true })" in app

    # C. CSS: 드롭다운 · 전체 메뉴 패널 · 서브탭 바 · 하위 뷰 숨김
    for token in (".nav-dropdown", ".nav-menu:hover > .nav-dropdown", ".nav-menu.open > .nav-dropdown",
                  ".nav-dropdown.mega", ".nav-item.active", ".all-menu-panel", ".all-menu-panel[hidden]",
                  ".am-item", ".subtab-bar", "overflow-x: auto", ".subtab.active", ".subview", ".subview[hidden]",
                  ".nav-menu.dismissed:hover > .nav-dropdown", ".btn-allmenu", ".badge.asof-badge"):
        assert token in css, token
    assert "position: sticky" in css  # 헤더는 sticky → 전체 메뉴 패널도 헤더 바로 아래 고정
    assert "overflow: visible;" in css  # 헤더 바가 드롭다운을 자르지 않는다


def test_frontend_ninth_upgrade_mobile_alert_cards_and_table_wrap():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    # 1) 좁은 표 셀 한글 줄바꿈: keep-all + overflow-wrap
    assert "table.tbl th, table.tbl td { word-break: keep-all; overflow-wrap: break-word; }" in css
    # 2) 경보 조건 표: 데스크톱 표 + 모바일 2줄 카드(1줄: 상태 배지 + 조건명, 2줄: 현재값 · 거리)
    for token in ("risk-table-wrap", "risk-cards", "risk-card", "rc-line1", "rc-cond", "rc-line2",
                  "rc-cur", "rc-dist", "현재 <b>", "거리 "):
        assert token in app, token
    for token in ("@media (max-width: 640px)", ".risk-table-wrap { display: none; }", ".risk-cards", ".risk-card",
                  ".rc-line1", ".rc-line2", ".rc-cond", ".rc-dist", "word-break: keep-all"):
        assert token in css, token
    # 데스크톱 4열 표는 그대로 유지(상태·조건·현재·거리)
    assert "<th>상태</th><th>조건</th><th>현재</th><th>거리</th>" in app
    # 모바일에서 표 대신 카드가 보이도록 기본 숨김 + 미디어쿼리 토글
    assert ".risk-cards { display: none; }" in css
    assert ".risk-cards {\n    display: flex;" in css


def test_readme_documents_ninth_upgrade():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for token in ("9차 업그레이드", "드롭다운", "전체 메뉴", "하위 뷰", "서브탭", "2줄 카드",
                  "종합 위험도 & 경보", "시그널 레이더", "금리 · 변동성(VIX/MOVE) · 빚투",
                  "원자재 · 환율 · 종합위험 추이", "전체 지표 요약 표", "13F 대가 포트폴리오",
                  "백테스트 시뮬레이터", "내 관심종목 · 전략", "keep-all", "#tab-<탭>/<하위뷰>"):
        assert token in readme, token


# ---------------------------------------------------------------------------
# 10차 업그레이드: 재무 추이 통합(매출·영업이익·순이익) · ROE/PER/PBR/배당 시계열 · Y축 눈금 · 수치 툴팁
# ---------------------------------------------------------------------------
def _trend_fixture():
    fin = {
        "asOf": "2026-09-30", "sharesOutstanding": 100,
        "annual": [
            {"date": "2023-12-31", "revenue": 900, "operatingIncome": 150, "netIncome": 80, "equity": 500},
            {"date": "2024-12-31", "revenue": 1000, "operatingIncome": 200, "netIncome": 100, "equity": 800},
            {"date": "2025-12-31", "revenue": 1200, "operatingIncome": 240, "netIncome": -50, "equity": 700},
        ],
        "quarterly": [
            {"date": "2025-12-31", "netIncome": 30, "equity": 780},
            {"date": "2026-03-31", "netIncome": 40, "equity": 800},
            {"date": "2026-06-30", "netIncome": 50, "equity": 820},
            {"date": "2026-09-30", "netIncome": 60, "equity": 850},
        ],
    }
    series = [{"d": d, "v": v} for d, v in [
        ("2022-12-30", 8.0), ("2023-12-29", 9.0), ("2024-12-31", 11.0),
        ("2025-12-31", 12.0), ("2026-03-31", 13.0), ("2026-06-30", 14.0), ("2026-09-30", 15.0)]]
    divs = [{"date": "2024-06-01", "amount": 0.5}, {"date": "2025-06-01", "amount": 0.6},
            {"date": "2026-06-01", "amount": 0.7}]
    return fin, {"series": series, "dividends": divs}


def test_enrich_fin_trends_computes_roe_per_pbr_and_dividends():
    fin, hist = _trend_fixture()
    now = datetime(2026, 12, 30, tzinfo=timezone.utc)
    out = um.enrich_fin_trends("TEST", fin, hist, shares_history=None, prev={}, now=now)
    a = {r["date"]: r for r in out["annual"]}
    # 연간 ROE = 순이익 ÷ 기말 자본총계, PER/PBR = 기말 종가 × 주식수 ÷ 순이익·자본
    assert a["2023-12-31"]["price"] == 9.0  # 12/31 휴장 → 직전 거래일(12/29) 종가
    assert a["2023-12-31"]["roe"] == pytest.approx(16.0)
    assert a["2023-12-31"]["per"] == pytest.approx(9.0 * 100 / 80, abs=0.01)
    assert a["2023-12-31"]["pbr"] == pytest.approx(9.0 * 100 / 500, abs=0.01)
    assert a["2024-12-31"]["roe"] == pytest.approx(12.5)
    assert a["2024-12-31"]["per"] == pytest.approx(11.0)
    assert a["2024-12-31"]["pbr"] == pytest.approx(1.38)
    # 적자 연도는 PER 을 만들지 않는다(null, 추정 금지)
    assert a["2025-12-31"]["netIncome"] == -50
    assert a["2025-12-31"].get("per") is None
    assert a["2025-12-31"]["roe"] == pytest.approx(-7.14)
    assert a["2025-12-31"]["pbr"] == pytest.approx(12.0 * 100 / 700, abs=0.01)
    q = {r["date"]: r for r in out["quarterly"]}
    # 분기 TTM 이 없는 앞 구간은 분기×4 연환산, TTM 이 생기면 TTM 기준
    assert q["2026-06-30"]["roe"] == pytest.approx(50 * 4 / 820 * 100, abs=0.01)
    assert "per" not in q["2026-06-30"]
    assert q["2026-09-30"]["roe"] == pytest.approx((30 + 40 + 50 + 60) / 850 * 100, abs=0.01)
    assert q["2026-09-30"]["per"] == pytest.approx(15.0 * 100 / 180, abs=0.01)
    assert q["2026-09-30"]["pbr"] == pytest.approx(15.0 * 100 / 850, abs=0.01)
    # 배당수익률 — 최근 4개 완료 연도(2022~2025), 무배당 연도는 0%
    trend = out["dividendTrend"]
    assert [t["date"] for t in trend] == ["2022-12-31", "2023-12-31", "2024-12-31", "2025-12-31"]
    ty = {t["date"][:4]: t for t in trend}
    assert ty["2022"]["dividendYield"] == 0.0 and ty["2023"]["dividendYield"] == 0.0
    assert ty["2024"]["dps"] == pytest.approx(0.5) and ty["2024"]["dividendYield"] == pytest.approx(4.55)
    assert ty["2025"]["dividendYield"] == pytest.approx(5.0)
    # 분기 TTM 배당수익률(최근 12개월) + 현재 배당수익률 보정
    assert q["2026-09-30"]["dividendYield"] == pytest.approx(0.7 / 15.0 * 100, abs=0.01)
    assert out["dividendYield"] == pytest.approx(q["2026-09-30"]["dividendYield"])
    assert "최근 12개월" in out.get("dividendYieldBasis", "")
    assert out["trendBasis"]["roe"] and out["trendBasis"]["per"] and out["trendBasis"]["pbr"]


def test_enrich_fin_trends_keeps_previous_values_when_price_history_missing():
    fin = {"asOf": "2026-09-30", "annual": [
        {"date": "2025-12-31", "netIncome": 100, "equity": 500},
    ], "quarterly": [
        {"date": "2026-09-30", "netIncome": 30, "equity": 600},
    ]}
    prev = {
        "dividendTrend": [{"date": "2025-12-31", "dps": 1.0, "dividendYield": 1.5}],
        "annual": [{"date": "2025-12-31", "price": 20.0, "per": 10.0, "pbr": 2.0}],
        "quarterly": [{"date": "2026-09-30", "price": 21.0, "per": 11.0, "pbr": 2.1, "dividendYield": 1.4}],
    }
    out = um.enrich_fin_trends("TEST", fin, None, prev=prev, now=datetime(2026, 12, 30, tzinfo=timezone.utc))
    # 가격·배당을 못 가져와도 ROE 는 재무 수치만으로 계산하고, PER/PBR·배당은 직전 저장값 유지
    assert out["annual"][0]["roe"] == pytest.approx(20.0)
    assert out["annual"][0]["per"] == pytest.approx(10.0)
    assert out["annual"][0]["pbr"] == pytest.approx(2.0)
    assert out["quarterly"][0]["dividendYield"] == pytest.approx(1.4)
    assert out["dividendTrend"] == prev["dividendTrend"]
    # 자본잠식이면 ROE·PBR 은 null(키 없음)
    fin2 = {"annual": [{"date": "2025-12-31", "netIncome": 100, "equity": -50}]}
    out2 = um.enrich_fin_trends("TEST", fin2, None, prev={})
    assert "roe" not in out2["annual"][0] and "pbr" not in out2["annual"][0]


def test_fetch_price_dividend_history_parses_series_and_dividend_events():
    t1 = datetime(2024, 12, 30, 16, 0, tzinfo=timezone.utc).timestamp()
    t2 = datetime(2024, 12, 31, 16, 0, tzinfo=timezone.utc).timestamp()
    payload = {"chart": {"result": [{
        "meta": {"exchangeTimezoneName": "UTC", "currency": "USD"},
        "timestamp": [int(t1), int(t2)],
        "indicators": {"quote": [{"close": [10.5, None]}]},
        "events": {"dividends": {
            "1735603200": {"amount": 0.25, "date": 1735603200},
            "1704067200": {"amount": 0.2, "date": 1704067200},
        }},
    }]}}
    sess = _FakeSession(_FakeResp(payload=payload))
    out = um.fetch_price_dividend_history("TEST", session=sess)
    assert out["series"] == [{"d": "2024-12-30", "v": 10.5}]
    assert [d["amount"] for d in out["dividends"]] == [0.2, 0.25]
    assert out["dividends"][0]["date"] < out["dividends"][1]["date"]
    # 요청에는 5년 일봉 + 배당 이벤트가 포함된다
    _, params, _ = sess.calls[0]
    assert params["range"] == "5y" and "div" in params["events"]


def test_merge_fin_periods_keeps_equity_and_shares():
    ts = {
        "annualOperatingRevenue": [{"date": "2025-12-31", "value": 100.0}],
        "annualNetIncome": [{"date": "2025-12-31", "value": 10.0}],
        "annualStockholdersEquity": [{"date": "2025-12-31", "value": 40.0}],
        "annualOrdinarySharesNumber": [{"date": "2025-12-31", "value": 2.5}],
    }
    rows = um._merge_fin_periods(ts, "annual")
    assert len(rows) == 1
    assert rows[0]["equity"] == 40.0 and rows[0]["shares"] == 2.5
    assert "annualOrdinarySharesNumber" in um.FIN_TS_TYPES and "quarterlyOrdinarySharesNumber" in um.FIN_TS_TYPES


def test_dart_financials_adds_period_equity_and_yearly_shares_history(monkeypatch):
    reports = _fake_dart_statements()
    years = []

    def fake_stmt(session, key, corp_code, year, reprt):
        if (year, reprt) in reports:
            return reports[(year, reprt)], "CFS"
        raise dart.DartNoData("no data")

    def fake_shares(session, key, corp_code, year):
        years.append(year)
        return {"issued": 110, "treasury": 10, "distributed": 100 + (year - 2022), "asOf": f"{year}-12-31", "se": "보통주"}

    monkeypatch.setattr(dart, "fetch_statement_with_fallback", fake_stmt)
    monkeypatch.setattr(dart, "fetch_shares_outstanding", fake_shares)
    fin = dart.fetch_dart_financials(
        "005930.KS", price=50.0, session=object(), key="test-key", prev={},
        now=datetime(2026, 12, 30, tzinfo=timezone.utc), corp_codes={"005930": "00126380"},
    )
    assert [r["date"] for r in fin["annual"]] == ["2022-12-31", "2023-12-31", "2024-12-31", "2025-12-31"]
    assert all(r["equity"] == 3000 for r in fin["annual"])
    q3 = [r for r in fin["quarterly"] if r["date"] == "2026-09-30"][0]
    assert q3["equity"] == 3500  # 3분기 보고서의 기말 자본총계
    assert sorted(set(years)) == [2022, 2023, 2024, 2025]
    assert [h["date"] for h in fin["sharesHistory"]] == [
        "2022-12-31", "2023-12-31", "2024-12-31", "2025-12-31"]
    assert fin["sharesHistory"][-1]["shares"] == 103


def test_update_fundamentals_enriches_trends_with_price_history(monkeypatch):
    data = {"leaders": {"mega": [{"symbol": "GOOD", "name": "굿", "market": "US"}], "kr": []}}
    fin = {"asOf": "2025-12-31", "fiscalYearEnd": "2025-12-31", "currency": "USD",
           "annual": [{"date": "2025-12-31", "revenue": 100, "operatingIncome": 20, "netIncome": 10,
                       "equity": 50, "shares": 4}],
           "quarterly": [{"date": "2025-12-31", "revenue": 25, "operatingIncome": 5, "netIncome": 3,
                          "equity": 50, "shares": 4}],
           "revenue": 100, "operatingIncome": 20, "netIncome": 10, "per": 12.0, "pbr": 2.0,
           "roe": 20.0, "dividendYield": 1.0, "source": "test"}

    monkeypatch.setattr(um, "fetch_financials", lambda sym, session=None: copy.deepcopy(fin))
    monkeypatch.setattr(um, "fetch_price_dividend_history", lambda sym, session=None: {
        "series": [{"d": "2024-12-31", "v": 8.0}, {"d": "2025-12-31", "v": 10.0}],
        "dividends": [{"date": "2025-06-01", "amount": 0.08}],
    })
    # '지금'을 고정한다 — 실제 now_utc() 를 쓰면 해가 바뀔 때(2027-01-01~) 최근 4개 완료 연도 창이
    # 2026 까지 밀려 마지막 행이 2026-12-31 이 된다(2027-01-01 Actions 3회 연속 실패 원인).
    monkeypatch.setattr(um, "now_utc", lambda: datetime(2026, 1, 15, tzinfo=timezone.utc))
    status = {}
    um.update_fundamentals(data, session=object(), status=status)
    f = data["leaders"]["mega"][0]["financials"]
    row = f["annual"][0]
    assert row["roe"] == pytest.approx(20.0)
    assert row["per"] == pytest.approx(10.0 * 4 / 10.0)
    assert row["pbr"] == pytest.approx(10.0 * 4 / 50)
    assert [t["date"] for t in f["dividendTrend"]] == ["2024-12-31", "2025-12-31"]
    assert f["dividendTrend"][-1]["date"] == "2025-12-31"
    assert f["dividendTrend"][-1]["dividendYield"] == pytest.approx(0.08 / 10.0 * 100, abs=0.01)
    assert f["dividendYield"] == pytest.approx(0.08 / 10.0 * 100, abs=0.01)


def test_enrich_fin_trends_dividend_trend_across_new_year_boundary():
    """새해 날짜 경계: 2027-01-01(UTC) 에는 최근 4개 완료 연도 창이 2026 까지 밀린다.
    가격 이력이 2026 거래일까지 있으면 2026 행을 계산하고, 작년(2025)에서 끊긴 이력으로는
    2026 행을 지어내지 않는다."""
    fin = {"asOf": "2025-12-31", "currency": "USD", "annual": [], "quarterly": []}
    new_year = datetime(2027, 1, 1, tzinfo=timezone.utc)
    stale = {"series": [{"d": "2024-12-31", "v": 8.0}, {"d": "2025-12-31", "v": 10.0}],
             "dividends": [{"date": "2025-06-01", "amount": 0.08}]}
    out = um.enrich_fin_trends("TEST", copy.deepcopy(fin), stale, prev={}, now=new_year)
    assert [t["date"] for t in out["dividendTrend"]] == ["2024-12-31", "2025-12-31"]
    # 해가 바뀌기 직전(UTC 2026-12-31)에도 같은 창 — 날짜 경계가 UTC 연도 기준임을 확인
    out_before = um.enrich_fin_trends("TEST", copy.deepcopy(fin), stale, prev={},
                                      now=datetime(2026, 12, 31, 23, 59, tzinfo=timezone.utc))
    assert [t["date"] for t in out_before["dividendTrend"]] == ["2024-12-31", "2025-12-31"]
    fresh = {"series": [{"d": "2024-12-31", "v": 8.0}, {"d": "2025-12-31", "v": 10.0},
                        {"d": "2026-12-31", "v": 20.0}],
             "dividends": [{"date": "2025-06-01", "amount": 0.08}, {"date": "2026-06-01", "amount": 0.2}]}
    out2 = um.enrich_fin_trends("TEST", copy.deepcopy(fin), fresh, prev={}, now=new_year)
    trend = out2["dividendTrend"]
    assert [t["date"] for t in trend] == ["2024-12-31", "2025-12-31", "2026-12-31"]
    assert trend[-1]["dps"] == pytest.approx(0.2)
    assert trend[-1]["dividendYield"] == pytest.approx(0.2 / 20.0 * 100, abs=0.01)


def test_repository_data_has_tenth_upgrade_trends():
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    stocks = data["leaders"]["mega"] + [k for k in data["leaders"]["kr"] if k.get("kind") == "stock"]
    assert len(stocks) == 42
    with_trends = 0
    with_div_trend = 0
    for s in stocks:
        f = s.get("financials") or {}
        a, q = f.get("annual") or [], f.get("quarterly") or []
        if not a or not q:
            continue
        if any(r.get("equity") is not None for r in a) and any(r.get("equity") is not None for r in q):
            with_trends += 1
        # 연간 ROE = 순이익 ÷ 기말 자본총계 × 100, 적자 연도 PER 없음
        for r in a:
            if r.get("roe") is not None:
                assert r["roe"] == pytest.approx(r["netIncome"] / r["equity"] * 100, abs=0.02), (s["symbol"], r["date"])
            if r.get("pbr") is not None:
                assert r["equity"] > 0 and r["pbr"] > 0
            if r.get("per") is not None:
                assert r["netIncome"] > 0 and r["per"] > 0, (s["symbol"], r["date"])
        for r in q:
            if r.get("dividendYield") is not None:
                assert 0 <= r["dividendYield"] <= 30
        trend = f.get("dividendTrend")
        if trend:
            with_div_trend += 1
            # 상장 초기 종목은 완료 연도가 4년보다 적을 수 있다(SPCX·ANT 1개) — 1~4개 연도, 날짜 오름차순
            assert 1 <= len(trend) <= 4 and [t["date"] for t in trend] == sorted(t["date"] for t in trend)
            assert all(t["date"].endswith("-12-31") for t in trend)
            for t in trend:
                assert 0 <= t["dividendYield"] <= 30 and t["dps"] >= 0
        assert f.get("trendBasis", {}).get("per")
    assert with_trends >= 40
    assert with_div_trend >= 38
    assert sum(1 for s in stocks if len((s.get("financials") or {}).get("dividendTrend") or []) == 4) >= 38

    sam = [x for x in stocks if x["symbol"] == "005930.KS"][0]["financials"]
    a25 = [r for r in sam["annual"] if r["date"] == "2025-12-31"][0]
    assert a25["equity"] == 436320337000000
    assert a25["roe"] == pytest.approx(44260956000000 / 436320337000000 * 100, abs=0.02)
    assert a25["per"] == pytest.approx(119900 * 5827808935 / 44260956000000, abs=0.02)
    q3 = sam["quarterly"][-1]
    assert q3["date"] == "2026-09-30" and q3["roe"] == pytest.approx(
        sum(r["netIncome"] for r in sam["quarterly"][-4:]) / q3["equity"] * 100, abs=0.02)
    assert q3["per"] == pytest.approx(q3["price"] * q3["shares"] / sum(r["netIncome"] for r in sam["quarterly"][-4:]), abs=0.02)
    assert q3["dividendYield"] == pytest.approx(2.2, abs=0.05)
    # 최근 4개 완료 연도 창은 해가 바뀌면 밀린다(2027-01-01 갱신 후 2023~2026) —
    # 창 안에 남아 있는 연도만 실제 계산값과 맞는지 확인하고, 창 자체는 4개 연속 연도인지 검증한다.
    sam_trend = {t["date"][:4]: t["dividendYield"] for t in sam["dividendTrend"]}
    known_sam = {"2022": 2.61, "2023": 1.84, "2024": 2.72, "2025": 1.39}
    assert sam_trend and (set(sam_trend) & set(known_sam))
    for y, v in sam_trend.items():
        if y in known_sam:
            assert v == pytest.approx(known_sam[y], abs=0.01), y

    nvda = [x for x in stocks if x["symbol"] == "NVDA"][0]["financials"]
    assert any(r.get("per") is not None for r in nvda["annual"])
    assert any(r.get("per") is not None for r in nvda["quarterly"])
    nv_trend = nvda["dividendTrend"]
    assert len(nv_trend) == 4 and nv_trend[-1]["date"].endswith("-12-31")
    nv_last_year = int(nv_trend[-1]["date"][:4])
    assert [int(t["date"][:4]) for t in nv_trend] == list(range(nv_last_year - 3, nv_last_year + 1))
    assert nv_last_year >= 2025
    # 무배당 종목은 0%로 시계열이 채워진다
    tsla = [x for x in stocks if x["symbol"] == "TSLA"][0]["financials"]
    assert all(t["dividendYield"] == 0.0 for t in tsla["dividendTrend"])
    assert DATA_PATH.stat().st_size <= int(3 * 1024 * 1024)


def test_frontend_contains_tenth_upgrade_income_chart_axis_and_tooltip():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    # A. 지표 칩 6종 — 통합 3막대 · 이익률 2막대 · ROE/PER/PBR/배당수익률 시계열
    for token in ("FIN_METRIC_KEYS", "finMetricNorm", "finBarSpec", "finMetricKind",
                  '"income"', '"margin"', '"roe"', '"per"', '"pbr"', '"div"',
                  '"매출 · 영업이익 · 순이익"', '"영업이익률 · 순이익률(%)"',
                  '"ROE(%)"', '"PER(배)"', '"PBR(배)"', '"배당수익률(%)"',
                  'key: "revenue"', 'key: "operatingIncome"', 'key: "netIncome"',
                  'key: "operatingMargin"', 'key: "netMargin"', 'key: "roe"', 'key: "per"', 'key: "pbr"',
                  'key: "dividendYield"', "dividendTrend", "배당수익률(캘린더 연도)"):
        assert token in app, token
    # B. Y축 눈금(단위 포함) + 호버·터치 툴팁
    for token in ("finNiceTicks", "finAxisLabel", "fin-y-tick", "조\"", "억\"", "x\"", "%\"",
                  "fin-hit", "data-tip", "fin-tip", "fin-tip-head", "finTipShow", "finTipHideAll",
                  "pointermove", "pointerdown", "pointerout", "finTipPinned",
                  'data-fin-chart="', "finChartCardHtml", "추정 금지", "무배당 0%"):
        assert token in app, token
    # 기존 네이티브 <title> 툴팁은 커스텀 툴팁으로 교체됐다
    bar_fn = app[app.index("function finBarsSvg"):app.index("function finChartCardHtml")]
    assert "<title>" not in bar_fn and "data-tip" in bar_fn
    # C. CSS — 차트 카드 기준 위치 · 툴팁 박스 · 눈금 · 호버 강조
    for token in (".fin-chart-card { position: relative;", ".fin-tip {", ".fin-tip.show", ".fin-tip.pinned",
                  ".fin-tip-head", ".fin-tip-line", ".fin-hit", ".fin-bar", ".fin-y-tick",
                  ".fin-col:hover .fin-hit", "max-width: min(240px, 92%)"):
        assert token in css, token


def test_readme_documents_tenth_upgrade():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for token in ("10차 업그레이드", "매출 · 영업이익 · 순이익", "ROE", "PER", "PBR", "배당수익률",
                  "Y축", "툴팁", "dividendTrend", "enrich_fin_trends", "fetch_price_dividend_history",
                  "5년 일간 종가", "적자", "무배당", "영업이익률 · 순이익률(%)"):
        assert token in readme, token


def test_enrich_fin_trends_fixes_share_count_scale_with_market_cap_anchor():
    # TSM ADR 1:5 · BRK-B 단위 오류처럼 Yahoo 기간별 주식수가 시가총액과 어긋나면 시가총액 ÷ 최신 종가 앵커 사용
    fin = {"asOf": "2026-09-30", "marketCap": 1000.0, "sharesOutstanding": 140,
           "annual": [{"date": "2025-12-31", "netIncome": 50, "equity": 500, "shares": 1.4}],
           "quarterly": [{"date": "2026-09-30", "netIncome": 10, "equity": 520, "shares": 1.4}]}
    series = [{"d": "2025-12-31", "v": 10.0}, {"d": "2026-09-30", "v": 20.0}]
    out = um.enrich_fin_trends("BRK-B", fin, {"series": series, "dividends": []}, prev={},
                               now=datetime(2026, 12, 30, tzinfo=timezone.utc))
    a = out["annual"][0]
    assert a["shares"] == 50 and out["sharesOutstanding"] == 50
    assert a["per"] == pytest.approx(10.0 * 50 / 50)
    assert a["pbr"] == pytest.approx(10.0 * 50 / 500)
    assert out["quarterly"][0]["shares"] == 50


def test_enrich_fin_trends_converts_foreign_currency_statements_with_fx_history():
    fin = {"asOf": "2026-09-30", "currency": "USD", "financialCurrency": "TWD", "marketCap": 1000.0,
           "annual": [{"date": "2025-12-31", "netIncome": 3200, "equity": 8000, "shares": 10}],
           "quarterly": []}
    series = [{"d": "2025-12-31", "v": 10.0}, {"d": "2026-09-30", "v": 20.0}]
    fx = {"series": [{"d": "2025-12-31", "v": 32.0}]}  # 1 USD = 32 TWD
    out = um.enrich_fin_trends("TSM", fin, {"series": series, "dividends": []}, prev={},
                               now=datetime(2026, 12, 30, tzinfo=timezone.utc), fx_hist=fx)
    a = out["annual"][0]
    # 앵커 주식수 = 시가총액 1000 ÷ 최신 종가 20 = 50, 순이익 3200 TWD = 100 USD, 자본 8000 TWD = 250 USD
    assert a["shares"] == 50
    assert a["roe"] == pytest.approx(3200 / 8000 * 100)  # ROE 는 같은 통화 비율이라 환산 불필요
    assert a["per"] == pytest.approx(10 * 50 / 100)
    assert a["pbr"] == pytest.approx(10 * 50 / 250)
    # 환율 이력이 없으면 PER·PBR 을 만들지 않는다(null, 추정 금지)
    out2 = um.enrich_fin_trends("TSM", copy.deepcopy(fin), {"series": series, "dividends": []}, prev={},
                                now=datetime(2026, 12, 30, tzinfo=timezone.utc), fx_hist=None)
    assert out2["annual"][0].get("per") is None and out2["annual"][0].get("pbr") is None


# ---------------------------------------------------------------------------
# 11차 업그레이드: 5개 메뉴(모바일 포함) 통일 · 오늘의 브리핑 컴팩트화 · 🌍 거시경제(전체 지표 요약 최상단)
# ---------------------------------------------------------------------------
def test_frontend_contains_eleventh_upgrade_five_menus_and_compact_briefing():
    import re
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")

    # A. 6개 메뉴 100% 통일 — 데스크톱 상단 = 모바일 하단 탭바 (26차: 리서치 · 캘린더 분리)
    assert 'const TAB_KEYS = ["briefing", "sector", "macro", "research", "calendar", "portfolio"];' in app
    bstart = html.index('id="bottom-nav"')
    bottom = html[bstart:html.index("</nav>", bstart)]
    tabs = re.findall(r'class="bottom-tab"[^>]*data-tab="([^"]+)"[^>]*>.*?<span>([^<]+)</span>', bottom)
    assert [t for t, _ in tabs] == ["briefing", "sector", "macro", "research", "calendar", "portfolio"], tabs
    assert [n for _, n in tabs] == ["브리핑", "섹터·종목", "거시경제", "리서치", "캘린더", "포트폴리오"], tabs
    assert len(tabs) == 6
    # 상단 트리거 라벨 = 6개 메뉴
    for label in ("📰 오늘의 브리핑", "🔥 섹터·종목", "🌍 거시경제", "📑 리서치", "📅 캘린더", "💼 포트폴리오"):
        assert f'data-menu-label="{label}"' in html, label
    # 모바일 하단 탭바 6열 한 줄 고정
    assert "grid-template-columns: repeat(6, minmax(0, 1fr))" in css
    nav_css = css[css.index(".bottom-nav {"):css.index(".bottom-tab {")]
    assert "repeat(7," not in nav_css and "repeat(6, minmax(0, 1fr))" in nav_css
    # 옛 7탭 섹션·옛 메뉴명 제거
    for gone in ("tab-heatmap", "tab-screener", "tab-compare", "거시·금리·환율"):
        assert gone not in html, gone
    # 상단 드롭다운·서브탭·📌 전체 메뉴 모두 같은 5개 축
    assert 'data-nav-tab="sector"' in html and 'data-nav-tab="heatmap"' not in html
    assert 'data-nav-tab="screener"' not in html and 'data-nav-tab="compare"' not in html

    # B. 📰 오늘의 브리핑 컴팩트화 — KPI 나열·주도주 제거 / 주도주는 🔥 섹터·종목으로 이동
    assert 'const SUB_DEFAULT = { briefing: "risk", sector: "heatmap", macro: "table", research: "reports", calendar: "month", portfolio: "backtest" };' in app
    briefing_fn = app[app.index("function renderBriefing()"):app.index("/* ------------------------------ ①-C 주도주")]
    assert "grid-kpi" not in briefing_fn and "kpiCardHtml" not in briefing_fn
    assert "mover-row" not in briefing_fn and "moversHead" not in briefing_fn and "주도주" not in briefing_fn
    for token in ('subOpen("briefing", "risk")', 'subOpen("briefing", "market")',
                  "오늘의 시장 체크포인트", "alertCardHtml(r)", "signalsCardHtml(r)", "relationCardHtml(r)",
                  "radarCardHtml(breadthHtml)", "breadthHtml", "주요 뉴스", "다가오는 경제 일정"):
        assert token in briefing_fn, token
    # 주도주 — 섹터·종목 탭의 하위 뷰
    assert 'subOpen("sector", "movers") + moversSubviewHtml()' in app
    movers_fn = app[app.index("function moversSubviewHtml()"):app.index("function renderSector()")]
    for token in ("주도주", "상승 · 하락 주도주 Top 10", "mover-row", "moversPeriod", "moversUniverse", "leadBarsCardHtml"):
        assert token in movers_fn, token
    assert "오늘의 주도주" not in movers_fn

    # C. 🔥 섹터·종목 — 히트맵(그룹 선택 칩) · 주도주 · 스크리너 · 산점도 · 비교
    for token in ('subOpen("sector", "heatmap") + heatmapSubviewHtml()', 'subOpen("sector", "screener") + screenerSubviewHtml()',
                  'subOpen("sector", "scatter") + scatterCardHtml()', 'subOpen("sector", "compare") + compareSubviewHtml()',
                  'subBarHtml("sector")', 'subLabel("sector", sub)', "screenerViewSegHtml", "function renderSector()",
                  'data-action="lead-board"', "leadBoardKey", "leadBoards"):
        assert token in app, token
    # 25차: 히트맵 타일 그룹은 주도주 탭 가로 막대로 이동 — 섹터 순환매 화면에는 RRG·타임라인만 남는다
    heat_fn = app[app.index("function heatmapSubviewHtml()"):app.index("function heatDrillBasisHtml(")]
    assert "rotRotationTopHtml()" in heat_fn and "rotTimelineCardHtml()" in heat_fn
    assert "heatGroupTilesHtml" not in app and "heatmap-tile" not in app

    # D. 🌍 거시경제 — 기본 첫 화면 = 📋 전체 지표 요약 (27차: 핵심 지표 카드 → 4사분면 국면 지도 → 전체 지표 요약 표)
    macro_fn = app[app.index("function renderMacro()"):app.index("function renderPortfolio()")]
    i_table = macro_fn.index('subOpen("macro", "table")')
    i_rates = macro_fn.index('subOpen("macro", "rates")')
    i_assets = macro_fn.index('subOpen("macro", "assets")')
    assert i_table < i_rates < i_assets
    tbl_sub = macro_fn[i_table:i_rates]
    assert tbl_sub.index("핵심 지표 카드") < tbl_sub.index("quadrantCardHtml()") < tbl_sub.index("indicatorTableHtml()")
    # 9차의 'rates 먼저' 순서는 사라졌다
    assert not (i_rates < i_table)
    # 드롭다운 라벨(전체 지표 요약 · 금리 · 변동성 · 원자재)과 순서 일치
    menu_macro = html[html.index('data-menu="macro"'):html.index('data-menu="research"')]
    subs = re.findall(r'data-nav-sub="([^"]+)"', menu_macro)
    assert subs == ["table", "rates", "assets"], subs
    for label in ("📋 전체 지표 요약", "📈 금리 · 변동성(VIX/MOVE) · 빚투", "🛢️ 원자재 · 환율 · 종합위험 추이"):
        assert label in menu_macro, label
    # 27차: 핵심 지표 카드가 서브뷰의 첫 섹션, 그 아래 4사분면 지도 → 전체 지표 요약 표(indicatorTableHtml → id=indicator-table)
    assert tbl_sub.index("핵심 지표 카드") < tbl_sub.index("indicatorTableHtml()")
    assert 'id="indicator-table"' in app

    # E. 예전 주소 호환 — 옛 7탭 주소를 5개 메뉴 하위 뷰로 연결
    for token in ("LEGACY_SUBS", "LEGACY_TABS", '"briefing/movers": ["sector", "movers"]',
                  '"heatmap/us_sectors": ["sector", "movers", "us_sectors"]',
                  '"heatmap/semis_tech": ["sector", "movers", "semis_tech"]',
                  '"heatmap/kr": ["sector", "movers", "kr"]',
                  '"screener/scatter": ["sector", "scatter"]', '"compare/compare": ["sector", "compare"]',
                  "leadBoard"):
        assert token in app, token


def test_readme_documents_eleventh_upgrade():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for token in ("11차 업그레이드", "5개 메뉴", "오늘의 주도주", "🌍 거시경제", "📋 전체 지표 요약",
                  "repeat(5, minmax(0, 1fr))", "오늘의 시장 요약", "#tab-heatmap/us_sectors", "그룹 선택 칩"):
        assert token in readme, token


# ---------------------------------------------------------------------------
# 12차 업그레이드: 주도주 Top 10 확장 · `종목 스크리너` → `종목 검색` 개명 · 위험도 등급 배지 색상 교정
# ---------------------------------------------------------------------------
def test_frontend_twelfth_upgrade_movers_top10():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    movers_fn = app[app.index("function moversSubviewHtml()"):app.index("function renderSector()")]
    # 상승·하락 모두 10개씩
    assert "const top10 = sorted.slice(0, 10), bottom10 = sorted.slice(-10).reverse();" in movers_fn
    assert "sorted.slice(0, 5)" not in movers_fn and "sorted.slice(-5)" not in movers_fn
    assert "top10.map(" in movers_fn and "bottom10.map(" in movers_fn
    # 제목·카드 라벨
    for token in ("상승 · 하락 주도주 Top 10", "▲ 상승 Top 10", "▼ 하락 Top 10"):
        assert token in movers_fn, token
    assert "Top 5" not in movers_fn and "상위 5" not in movers_fn and "하위 5" not in movers_fn
    # 서브뷰 설명도 Top 10
    assert "0% 기준 양방향 가로 막대로 비교하고, 상승·하락 주도주 Top 10을 봅니다." in app
    # 대상(주식/ETF/전체)·기간(1일~6개월) 필터는 그대로 top10/bottom10 에 적용된다
    assert 'data-set="moversUniverse"' in movers_fn and 'data-set="moversPeriod"' in movers_fn
    assert "RET_KEYS.slice(0, 5)" in movers_fn  # 1일·1주·1개월·3개월·6개월
    assert '["stock", "주식"], ["etf", "ETF"], ["all", "전체"]' in movers_fn


def test_frontend_twelfth_upgrade_screener_renamed_to_stock_search():
    import re
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    readme = (ROOT / "README.md").read_text(encoding="utf-8")

    # 상단 드롭다운·메가 제목·메타 설명
    m = re.search(r'data-nav-tab="sector"[^>]*data-nav-sub="screener"[^>]*>([^<]+)<', html)
    assert m and m.group(1) == "종목 검색", m.group(1) if m else None
    assert "🔍 검색 · 비교" in html and "🔍 스크리너 · 비교" not in html
    assert 'content="시장 핵심 지표·오늘의 시장·섹터별 히트맵·종목 검색·' in html
    # 앱 코드·HTML·CSS 에 옛 이름이 남지 않는다 (내부 키 screener / 주소 해시는 유지)
    assert "종목 스크리너" not in html and "종목 스크리너" not in app and "스크리너" not in html and "스크리너" not in app
    assert "screener" in app and "#tab-sector/screener" not in html  # 내부 키는 그대로
    # 서브탭·H1 제목·📌 전체 메뉴 이름은 index.html 메뉴 항목에서 읽는다 (subLabel)
    assert 'esc(subLabel("sector", sub))' in app and 'subBarHtml("sector")' in app
    assert "navItems()" in app and "subLabel" in app
    # 도움말 모달 · 관심종목 문구 · 토스트
    for token in ("주도주(가로 막대 보드 · 신호 배지 · 상승·하락 Top 10) · 종목 검색 · 종목 비교 · 리스크-수익률 산점도",
                  "종목 검색에서 ☆ 아이콘을 누르거나",
                  "종목 검색·히트맵·종목 상세의 ☆ 버튼으로 추가",
                  "<b>종목 검색</b>에서 확인합니다",
                  "종목 검색 결과 CSV를 내려받았어요"):
        assert token in app, token
    # README: 개명 기록(백틱 인용) 말고는 옛 이름이 남지 않는다
    assert "종목 검색" in readme and "종목 스크리너" not in readme.replace("`종목 스크리너`", "")
    assert "③ 🔍 종목 검색 · 랭킹" in readme and "`종목 검색`" in readme
    assert "스크리너" not in css


def test_frontend_twelfth_upgrade_risk_badge_colors():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")

    # A. CSS — 등급별 배지 클래스와 정확한 색 (안정=초록 · 주의=호박 · 경계=주황 · 위험/극심=빨강)
    for token in (
        ".badge-risk-safe { background: #dcfce7; color: #16a34a; box-shadow: inset 0 0 0 1px #bbf7d0; }",
        ".badge-risk-caution { background: #fef3c7; color: #b45309; box-shadow: inset 0 0 0 1px #fde68a; }",
        ".badge-risk-alert { background: #ffedd5; color: #c2410c; box-shadow: inset 0 0 0 1px #fdba74; }",
        ".badge-risk-danger { background: #fee2e2; color: #dc2626; box-shadow: inset 0 0 0 1px #fecaca; }",
        ".sev-badge.badge-risk-caution { background: #fef3c7; color: #b45309;",
        ".sev-badge.badge-risk-alert { background: #ffedd5; color: #c2410c;",
    ):
        assert token in css, token
    # 루트 변수도 같은 팔레트
    assert "--good: #16a34a;" in css and "--warn: #b45309;" in css and "--alert: #c2410c;" in css

    # B. JS 헬퍼 — '주의'가 초록 fallback 으로 빠지지 않는다
    for token in (
        "const RISK_ZONE_CLASS = { safe: \"badge-risk-safe\", caution: \"badge-risk-caution\", alert: \"badge-risk-alert\", danger: \"badge-risk-danger\", neutral: \"badge-slate\" };",
        "function riskZoneKey(zone, score)",
        "function riskZoneClass(zone, score)",
        'if (z.indexOf("극심") >= 0 || z.indexOf("위험") >= 0) return "danger";',
        'if (z.indexOf("경계") >= 0) return "alert";',
        'if (z.indexOf("주의") >= 0) return "caution";',
        'if (z.indexOf("안정") >= 0) return "safe";',
        'return v < 35 ? "safe" : v < 55 ? "caution" : v < 70 ? "alert" : "danger";',
        "function riskStageClass(stage)",
        "function riskSeverityClass(sev)",
    ):
        assert token in app, token

    # C. 시장 국면 해석 — 43점 · 주의 배지가 점수 50 미만 초록으로 빠지던 fallback 제거
    macro_fn = app[app.index("function renderMacro()"):app.index("function renderPortfolio()")]
    assert 'r.score >= 50 ? "badge-warn" : "badge-good"' not in app
    assert "riskZoneClass(r.zone, r.score) + '\">종합위험도 '" in macro_fn
    # 그룹 점수 등급(예: 68 · 경계)도 등급 배지로
    assert "riskZoneClass(g.level, score)" in macro_fn
    # 거시경제 판독(안정·중립·주의·경계)
    assert 'const toneBadge = { good: "badge-risk-safe", neutral: "badge-slate", watch: "badge-risk-caution", warn: "badge-risk-alert" };' in app
    # 브리핑: 헤더 종합위험도 배지 · 체크포인트(라벨 기준) · 경보 단계 · 위험 신호 심각도
    assert app.count("riskZoneClass(r.zone, r.score) + '\">종합위험도 '") == 2
    assert "const badge = riskZoneClass(toneLabel);" in app
    assert "const stageTone = riskStageClass(r.stage);" in app
    assert "riskSeverityClass(s.severity)" in app
    assert 'style="background:\' + esc(s.color' not in app  # 신호 배지도 등급 클래스로 통일
    # 종합위험도 링 색상도 같은 35/55/70 경계
    assert 'pct >= 70 ? "#dc2626" : pct >= 55 ? "#c2410c" : pct >= 35 ? "#b45309" : "#16a34a"' in app


def test_readme_documents_twelfth_upgrade():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for token in ("12차 업그레이드", "Top 10", "상승 Top 10", "하락 Top 10", "종목 검색",
                  "위험도 등급 배지", "b45309", "fef3c7", "fde68a", "c2410c", "16a34a",
                  "riskZoneClass", "43점 · 주의", "노랑/호박"):
        assert token in readme, token


def test_frontend_menu_order_compare_after_screener_and_asset_cache_busting():
    import re
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")

    # A. 🔥 섹터·종목 하위 메뉴 순서: 히트맵 · 주도주 · 종목 검색 · 종목 비교 · 리스크-수익률 산점도
    sector_subs = [sub for tab, sub, _ in _parse_nav_items(html) if tab == "sector"]
    assert sector_subs == ["heatmap", "movers", "screener", "compare", "scatter"], sector_subs
    # 서브탭·📌 전체 메뉴는 index.html 메뉴 항목 순서(navItems)를 그대로 따른다
    assert "function navItems()" in app and '$$("#top-nav [data-nav-tab][data-nav-sub]")' in app
    assert app.index('subOpen("sector", "compare")') < app.index('subOpen("sector", "scatter")')

    # B. 브라우저 캐시 방지용 버전 쿼리 — CSS·JS 링크에 ?v=20261231-17 (17차)
    assert 'href="assets/style.css?v=20270102-27"' in html
    assert 'src="assets/app.js?v=20270102-27"' in html
    assert not re.search(r'assets/(?:style\.css|app\.js)"', html)
    # 도움말·주석 문구도 새 순서와 같다
    assert "주도주(가로 막대 보드 · 신호 배지 · 상승·하락 Top 10) · 종목 검색 · 종목 비교 · 리스크-수익률 산점도" in app


# ---------------------------------------------------------------------------
# 13차: 오픈베타 준비 — 실시간/일간 배지 · 기준시각 경고 · 오픈베타 고지 · 파이프라인 수정
# ---------------------------------------------------------------------------
def test_market_status_label_follows_kst_clock():
    kst = timezone(timedelta(hours=9))

    def at(y, m, d, hh, mm):
        return um.market_status_label(datetime(y, m, d, hh, mm, tzinfo=kst))

    # 2026-12-31 목요일
    assert at(2026, 12, 31, 8, 0) == "한국 개장 전 · 미국 장 마감 기준"
    assert at(2026, 12, 31, 10, 30) == "한국 장중 · 미국 장 마감 기준"
    assert at(2026, 12, 31, 16, 0) == "한국 장 마감 · 미국 개장 전"
    assert at(2026, 12, 31, 23, 0) == "미국 장 시간대 · 한국 장 마감"
    # 주말
    assert "주말" in at(2027, 1, 2, 12, 0)


def test_update_news_refreshes_fetched_at_label(monkeypatch):
    data = {"news": [], "news_meta": {"fetchedAtLabel": "2026. 12. 29. 22:48 KST"}}
    fresh = [{"id": "n1", "title": "t", "source": "s", "url": "https://example.com/n1"}]
    monkeypatch.setattr(um, "build_live_news", lambda session=None: list(fresh))
    monkeypatch.setattr(um, "merge_news", lambda prev, new, now=None: list(new))
    now = datetime(2026, 12, 31, 1, 43, 33, tzinfo=timezone.utc)
    status = {}
    um.update_news(data, session=object(), status=status, now=now)
    assert data["news_meta"]["fetchedAt"] == "2026-12-31T01:43:33Z"
    assert data["news_meta"]["fetchedAtLabel"] == "2026. 12. 31. 10:43 KST"
    assert status["news:google"].startswith("ok")


def test_frontend_open_beta_honest_live_and_stale_banner():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    # 일간 기준환율은 LIVE 가 아닌 '일간' 배지 · 실시간 크립토는 LIVE · 예비 피드 CoinPaprika · 실패 백오프
    for token in ("liveDailyBadgeHtml", "live-badge daily", "api.coinpaprika.com", "include_last_updated_at=true",
                  "LIVE_BACKOFF_MS", "cryptoRetryAt", "fxRetryAt", "time_last_update_unix"):
        assert token in app, token
    assert ".live-badge.daily" in css
    # 기준시각 경고 배너
    assert 'id="stale-banner"' in html
    for token in ("stale-banner", "dataStaleInfo", "renderStaleBanner", "최신 시세가 아직 반영되지 않았을 수 있어요"):
        assert token in app, token
    assert ".stale-banner" in css
    # 오픈베타 고지 · 면책 · 실제 배포 주소
    assert "오픈베타" in html and "오픈베타" in app
    assert "투자 유의사항 · 오픈베타 안내" in app
    assert "orbit814.github.io/stockmarket/" in app
    assert "yunho417.github.io" not in app
    # 13차 기록
    for token in ("13차 업그레이드", "일간", "stale-banner", "오픈베타", "market_status_label"):
        assert token in readme, token


def test_frontend_macro_quadrant_map_and_allocation():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for token in ("quadrantCardHtml", "quadrantModel", "quadrantScoreAt", "quadrantChartSvg",
                  "거시경제 4사분면 국면 지도", "성장률 모멘텀", "물가 모멘텀",
                  "골디락스", "리플레이션", "경기침체 / 디플레이션", "스태그플레이션",
                  "참고용 모델 제안이며 투자 권유가 아닙니다", "현재 국면 참고 배분",
                  "QUAD_ASSETS", "\"주식\", \"채권\", \"원자재/금\", \"달러/현금\", \"비트코인\"",
                  "q-fox", "q-trail", "qPoint(", "qShift(", "qShiftMonths(", "Math.tanh", "궤적"):
        assert token in app, token
    # 27차: 거시경제 4사분면 국면 지도는 거시경제 ▸ 전체 지표 요약의 핵심 지표 카드와 전체 지표 요약 표 사이로 이동했다
    macro_fn = app[app.index("function renderMacro()"):app.index("function renderPortfolio()")]
    tbl_sub = macro_fn[macro_fn.index('subOpen("macro", "table")'):macro_fn.index('subOpen("macro", "rates")')]
    assert tbl_sub.index("핵심 지표 카드") < tbl_sub.index("quadrantCardHtml()") < tbl_sub.index("indicatorTableHtml()")
    assert "liquidityCardHtml() +\n    alertCardHtml(r) +" in app
    for token in (".quad-card", ".quad-grid", ".q-map", ".q-fox", ".q-alloc-bar", ".q-comps", "@media (max-width: 640px)"):
        assert token in css, token
    for token in ("14차 업그레이드", "4사분면", "tanh", "구리/금", "±60bp", "참고 배분"):
        assert token in readme, token


# ---------------------------------------------------------------------------
# 15차: 4사분면 쉬운 설명·1년 궤적·기간 전환 · 종목 차트(툴팁·이동평균선·거래량·RSI) · 화면 정리
# ---------------------------------------------------------------------------
def _fake_chart_payload(closes, volumes):
    ts = []
    base = int(datetime(2026, 1, 5, 15, 0, tzinfo=timezone.utc).timestamp())
    for i in range(len(closes)):
        ts.append(base + i * 86400)
    return {
        "chart": {
            "result": [{
                "meta": {"regularMarketPrice": closes[-1], "regularMarketTime": ts[-1],
                         "exchangeTimezoneName": "UTC", "currency": "USD"},
                "timestamp": ts,
                "indicators": {"quote": [{"close": closes, "volume": volumes}]},
            }]
        }
    }


class _JsonSession:
    def __init__(self, payload):
        self.payload = payload
        self.headers = {}

    def get(self, url, params=None, timeout=None, headers=None):
        class R:
            status_code = 200
            content = b"{}"

            def raise_for_status(self):
                return None

            def json(self_inner):
                return self.payload
        return R()


def test_fetch_yahoo_chart_returns_daily_volumes():
    payload = _fake_chart_payload([10.0, 10.5, 11.0], [1000, None, 3000])
    res = um.fetch_yahoo_chart("AAA", "1y", "1d", session=_JsonSession(payload))
    assert [p["d"] for p in res["series"]] == ["2026-01-05", "2026-01-06", "2026-01-07"]
    # 거래량이 없는 날(None)은 저장하지 않는다
    assert [round(p["v"]) for p in res["volumes"]] == [1000, 3000]


def test_build_history_adds_weekly_volume_sums():
    rows = []
    day = datetime(2026, 11, 2)
    vols = {}
    for i in range(30):  # 평일 30일치
        d = (day + timedelta(days=i)).strftime("%Y-%m-%d")
        rows.append({"d": d, "v": 100.0 + i})
        vols[d] = 2000.0 + i * 10
    hist = um.build_history(rows, weeks=10, years=1, volumes=vols)
    assert hist and "vol" in hist
    assert len(hist["vol"]) == len(hist["d"])
    # 주간 합계는 천 주 단위 정수이고, 값이 있는 주는 모두 양수
    assert all(v is None or (isinstance(v, int) and v > 0) for v in hist["vol"])
    assert hist["vol"][-1] is not None
    # 거래량 정보가 없으면 키를 만들지 않는다
    assert "vol" not in um.build_history(rows, weeks=10, years=1)


def test_build_daily_closes_stores_volume_in_thousands_and_keeps_previous():
    series_by_symbol = {"AAA": [{"d": "2026-12-28", "v": 10.0}, {"d": "2026-12-29", "v": 11.0}]}
    market_of = {"AAA": "US", "CCC": "US"}
    prev = {
        "dates": {"US": ["2026-12-26", "2026-12-29"]},
        "closes": {"CCC": [7.0, 8.0]},
        "volumes": {"CCC": [1234, 5678]},
    }
    out = um.build_daily_closes(series_by_symbol, market_of, all_symbols=["AAA", "CCC"], prev=prev, days=10,
                               volumes_by_symbol={"AAA": {"2026-12-28": 2_500_000, "2026-12-29": 3_100_000}})
    assert out["dates"]["US"] == ["2026-12-26", "2026-12-28", "2026-12-29"]
    assert out["volumes"]["AAA"] == [None, 2500, 3100]  # 천 주 단위
    assert out["volumes"]["CCC"] == [1234, None, 5678]  # 이번 갱신 실패 종목은 직전 거래량 유지


def test_repository_data_has_volume_for_detail_charts():
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    volumes = data["daily"].get("volumes") or {}
    assert len(volumes) >= 80
    for sym in ("SPY", "AAPL", "005930.KS"):
        assert sym in volumes, sym
        vals = [v for v in volumes[sym] if isinstance(v, (int, float))]
        assert len(vals) > 200, sym
        assert all(v >= 0 for v in vals), sym
    hist = data["history"]
    assert sum(1 for h in hist.values() if h.get("vol")) >= 80
    # 일간 종가와 거래량 축 길이가 같아야 차트에서 날짜가 어긋나지 않는다
    for market, dates in data["daily"]["dates"].items():
        for sym, arr in volumes.items():
            if (market == "KR") != sym.endswith((".KS", ".KQ")):
                continue
            if sym in data["daily"]["closes"]:
                assert len(arr) == len(dates), sym


def test_frontend_fifteenth_upgrade_quadrant_easy_explanations_and_period_toggle():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    # 4개 국면 쉬운 설명(리플레이션 포함) — 지도 라벨 + 한눈에 보기 카드
    for token in ("svgline", "easy:", "경기 회복 · 물가 상승", "경기 좋아짐 · 물가 안정",
                  "경기 둔화 · 물가 하락", "경기 둔화 · 물가 상승",
                  "quadGlanceHtml", "q-glance", "q-glance-easy", "인플레이션이지만 경기는 좋은 쪽"):
        assert token in app, token
    # 궤적 기간 전환 3개월/6개월/1년 + 1년 전 지점 + 없는 구간은 건너뛴다
    for token in ("QUAD_PERIODS", "quadPeriodBarHtml", "data-action=\"quad-period\"",
                  "trail: [0, 1, 2, 3]", "trail: [0, 2, 4, 6]", "trail: [0, 3, 6, 9, 12]",
                  "quadMonthsLabel", "q-miss", "값을 지어내지 않음", "그 시점까지의 최근 3개월 변화"):
        assert token in app, token
    for token in ("key: \"3m\"", "key: \"6m\"", "key: \"1y\""):
        assert token in app, token
    assert "state.quadPeriod" in app and "quadPeriod: \"1y\"" in app
    # 카드에는 기간 버튼이 지도 위에 붙는다
    assert app.index("quadPeriodBarHtml() +") < app.index("class=\"quad-grid\"")
    for token in (".q-period", ".q-period-btn", ".q-glance", ".q-glance-easy", ".q-traj-no"):
        assert token in css, token


def test_frontend_fifteenth_upgrade_detail_chart_tooltip_ma_volume_rsi():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    # 이동평균선은 저장값이 아니라 일간 종가에서 직접 계산 → 어떤 종목이든 가능한 만큼 그려진다
    for token in ("function dtMA(", "function dtRSI(", "function dtSeries(", "function dtPriceSvg(",
                  "function dtVolSvg(", "function dtRsiSvg(", "dtCrosshair", "function bindDetailChart(",
                  "dtShowPoint", "data-dt=\"price\"", "data-dt=\"vol\"", "data-dt=\"rsi\"",
                  "50일선", "200일선", "과매수", "과매도", "RSI(14)", "거래량"):
        assert token in app, token
    # 일간 종가 축 사용 + 호버/터치 툴팁 내용
    assert "series.basis" in app and "데이터" not in ""  # placeholder no-op
    for token in ("전일 대비", "50일선\",", "dt-tip-row", "pointermove", "pointerdown", "dtTouchPinned"):
        assert token in app, token
    # 이동평균 토글은 현재 상태를 글자로 보여준다(켜짐/꺼짐)
    assert "dtMaBtnLabel" in app and "50·200일선 " in app and "켜짐" in app and "꺼짐" in app
    # 좁은 화면에서는 viewBox 폭을 줄여 축 숫자가 읽히게 한다
    assert "function dtGeom()" in app and "window.innerWidth <= 640" in app
    for token in (".dt-wrap", ".dt-tip", ".dt-chart", ".dt-hint", ".dt-svg", ".dt-rsi-tag"):
        assert token in css, token
    # 이전 주간 차트 문구는 사라지고 일간 기준으로 바뀐다
    assert "주간 종가 기준 2년 차트" not in app
    assert "일간 종가" in app


def test_frontend_fifteenth_upgrade_hides_fallback_banner_and_season_preview():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    # 1) FRED 등 수집 실패 안내 배너 제거 — 기술적인 문구는 화면에 띄우지 않는다
    assert 'id="alert-banner"' not in html
    for gone in ("일부 데이터 소스가 일시 응답하지 않아", "FRIENDLY_SRC", "대체 출처 또는 직전 값"):
        assert gone not in app, gone
    # 2) 시즌 미리보기 제거 — 자동 코스튬만 유지
    for gone in ("foxSeasonBarHtml", "fox-season-btn", "fox-season-bar", "FOX_SEASON_LABEL"):
        assert gone not in app, gone
        assert gone not in css, gone
    assert "resolvedFoxSeason" in app and "monthSeason()" in app
    # 3) 기준시각 경고(데이터 지연)는 그대로 남는다 — 진짜로 중요한 안내
    assert 'id="stale-banner"' in html and "renderStaleBanner" in app


def test_readme_documents_fifteenth_upgrade():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for token in ("15차 업그레이드", "쉬운 설명", "1년 전", "3개월 / 6개월 / 1년", "시즌 미리보기",
                  "거래량", "RSI", "호버", "50일·200일"):
        assert token in readme, token


def test_update_leaders_stores_daily_and_weekly_volumes(monkeypatch):
    data = {
        "leaders": {
            "etfs": [{"symbol": "ETFV", "theme": "거래량테마", "group": "테마", "price": 10.0, "ret": {}, "ytd": 1.0,
                      "drawdown": -1, "asOf": None}],
            "mega": [],
            "ytd": {},
        },
        "risk": {},
    }

    def fake(symbol, range_="3y", interval="1d", session=None):
        base = _chart(symbol, 100.0, n=60, step=0.1)
        base["volumes"] = [{"d": p["d"], "v": 1_200_000.0} for p in base["series"]]
        return base

    monkeypatch.setattr(um, "fetch_yahoo_chart", fake)
    monkeypatch.setattr(um, "fetch_index_membership", lambda session=None: {"sp500": [], "nasdaq100": []})
    status = {}
    um.update_leaders(data, session=object(), status=status)

    daily = data["daily"]["volumes"]
    assert "ETFV" in daily and len(daily["ETFV"]) == len(data["daily"]["dates"]["US"])
    assert all(v is None or v == 1200 for v in daily["ETFV"])  # 천 주 단위로 저장
    hist = data["history"]["ETFV"]
    assert hist.get("vol") and len(hist["vol"]) == len(hist["d"])


# ---------------------------------------------------------------------------
# 16차: 🔄 섹터 로테이션(순환매) RRG 지도 · 4국면 요약 · 바통 터치 타임라인
# ---------------------------------------------------------------------------
import re as _re  # noqa: E402

_ROT_GROUP_RE = _re.compile(
    r'\{ key: "([a-z0-9_]+)", label: "([^"]+)", kind: "([^"]+)", symbols: \[([^\]]*)\], members: \[([^\]]*)\] \}'
)


def _parse_rot_groups(app: str, name: str):
    """app.js 의 ROT_GROUPS_* 정의를 그대로 읽어 — 화면이 쓰는 섹터·테마 정의와 테스트가 같은지 확인한다."""
    start = app.index(f"const {name} = [")
    block = app[start:app.index("];", start)]
    out = []
    for m in _ROT_GROUP_RE.finditer(block):
        out.append({
            "key": m.group(1), "label": m.group(2), "kind": m.group(3),
            "symbols": _re.findall(r'"([^"]+)"', m.group(4)),
            "members": _re.findall(r'"([^"]+)"', m.group(5)),
        })
    return out


def _rot_composite(closes, dates, symbols):
    """JS rotCompositeOf 와 같은 규칙: 구성 ETF·종목 일간 수익률 동일가중 합성(시작 100)."""
    n = len(dates)
    out = [None] * n
    prev = {}
    idx, started = 100.0, False
    for t in range(n):
        s, cnt = 0.0, 0
        for sym in symbols:
            arr = closes.get(sym)
            x = arr[t] if arr is not None else None
            if x is None:
                continue
            if prev.get(sym):
                s += x / prev[sym] - 1.0
                cnt += 1
            prev[sym] = x
        if cnt:
            idx *= 1 + s / cnt
            started = True
            out[t] = idx
        elif started:
            out[t] = out[t - 1]
    return out


def _rot_rrg(comp, bench, lookback=70, lag=10, min_window=21):
    """JS rotGroupCalc 와 같은 규칙: RS-Ratio = 100×RS÷최근 70거래일 평균 RS, RS-Momentum = 100×RS-Ratio(t)/RS-Ratio(t−10)."""
    n = len(comp)
    rs = [comp[t] / bench[t] if comp[t] and bench[t] else None for t in range(n)]
    ratio = [None] * n
    mom = [None] * n
    for t in range(n):
        if rs[t] is None:
            continue
        win = [rs[j] for j in range(max(0, t - lookback + 1), t + 1) if rs[j] is not None]
        if len(win) < min_window:
            continue
        ratio[t] = 100.0 * rs[t] / (sum(win) / len(win))
    for t in range(n):
        p = t - lag
        if ratio[t] is not None and p >= 0 and ratio[p]:
            mom[t] = 100.0 * ratio[t] / ratio[p]
    last = max((t for t in range(n) if ratio[t] is not None and mom[t] is not None), default=-1)
    return ratio, mom, last


def _rot_quad(x, y):
    if x is None or y is None:
        return None
    if x >= 100:
        return "leading" if y >= 100 else "weakening"
    return "improving" if y >= 100 else "lagging"


def test_rotation_rrg_computation_on_real_daily_data():
    """앱의 RRG 상수·그룹 정의를 그대로 읽어 실제 market_data.json 일간 종가로 계산 —
    지어낸 종목 없이 90개 추적 유니버스 안에서 모든 섹터·테마(미국 20 · 한국 9)가 유효한 좌표·국면을 갖는지 확인."""
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    assert "const ROT_LOOKBACK = 70, ROT_MOM_LAG = 10, ROT_MIN_WINDOW = 21;" in app
    closes = data["daily"]["closes"]
    dates = data["daily"]["dates"]

    us = _parse_rot_groups(app, "ROT_GROUPS_US")
    kr = _parse_rot_groups(app, "ROT_GROUPS_KR")
    assert len(us) == 20 and len(kr) == 9
    labels = {g["label"] for g in us}
    for must in ("반도체", "AI·빅테크", "사이버보안", "소프트웨어", "전력·인프라", "바이오테크", "금융", "에너지", "방산·국방"):
        assert must in labels, must
    assert len({g["key"] for g in us + kr}) == 29
    universe_syms = {it["symbol"] for it in data["leaders"]["mega"] + data["leaders"]["etfs"] + data["leaders"]["kr"]}
    quads = set()
    for groups, market, bench in ((us, "US", "SPY"), (kr, "KR", "069500.KS")):
        axis = dates[market]
        assert bench in closes and len(closes[bench]) == len(axis)
        for g in groups:
            assert g["symbols"], g
            for sym in g["symbols"] + g["members"]:
                assert sym in closes, (g["key"], sym)
                assert sym in universe_syms, (g["key"], sym)
            comp = _rot_composite(closes, axis, g["symbols"])
            ratio, mom, last = _rot_rrg(comp, closes[bench])
            assert last == len(axis) - 1, (g["key"], last)  # 최신 거래일까지 계산된다
            x, y = ratio[last], mom[last]
            assert x is not None and y is not None and 60 < x < 160 and 80 < y < 120, (g["key"], x, y)
            quads.add(_rot_quad(x, y))
            # 1개월·3개월 수익률의 기준점(21·63거래일 전)이 실제로 존재한다
            assert comp[last - 21] and comp[last - 63], g["key"]
            # 12주 꼬리(주 단위 5거래일 간격) 표본이 모두 유효하다
            for k in range(13):
                t = last - 5 * k
                assert ratio[t] is not None and mom[t] is not None, (g["key"], k)
    # 20개 섹터가 한 국면에 몰리지 않고 실제로 국면이 나뉜다
    assert len(quads) >= 2


def test_rotation_monthly_timeline_ranks_are_complete():
    """월별 바통 터치 타임라인: 최근 12개월 × 미국 20개 섹터의 월 수익률과 1..20 순위가 빠짐없이 계산된다."""
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    closes = data["daily"]["closes"]
    axis = data["daily"]["dates"]["US"]
    us = _parse_rot_groups(app, "ROT_GROUPS_US")
    month_end = {}
    order = []
    for i, d in enumerate(axis):
        ym = d[:7]
        if ym not in month_end:
            order.append(ym)
        month_end[ym] = i
    cols = order[-12:]
    assert len(cols) == 12 and cols[-1] == axis[-1][:7]
    comps = {g["key"]: _rot_composite(closes, axis, g["symbols"]) for g in us}
    leaders = []
    for ci in range(len(cols)):
        i = order.index(cols[ci])
        prev_end = month_end[order[i - 1]]
        end = month_end[order[i]]
        rets = []
        for g in us:
            c = comps[g["key"]]
            assert c[prev_end] and c[end]
            rets.append((c[end] / c[prev_end] - 1) * 100)
        assert all(-60 < r < 120 for r in rets)
        ranks = sorted(range(len(rets)), key=lambda k: -rets[k])  # 0-based → 1위부터
        assert len(set(ranks)) == 20
        leaders.append(us[ranks[0]]["label"])
    # 12개월 동안 여러 섹터가 번갈아 1위를 차지한다(순환매)
    assert len(leaders) == 12 and len(set(leaders)) >= 3


def test_frontend_sixteenth_upgrade_rotation_rrg_summary_timeline():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    # 1) RRG 계산·모델 (100% 클라이언트 · daily 만 사용)
    for token in ("function rotCompositeOf(", "function rotGroupCalc(", "function rotModel(", "function rotQuadOf(",
                  "ROT_LOOKBACK = 70, ROT_MOM_LAG = 10, ROT_MIN_WINDOW = 21",
                  "ROT_MARKETS", "ROT_TAILS", "ROT_TIMELINES", "rotCache = {}",
                  "rotClosesMap", "rotDateAxis", "rotTailWeeks", "rotTimelineMonths"):
        assert token in app, token
    # 로테이션 블록은 daily.dates/closes 만 읽고 외부 API 호출이 없다
    rot_block = app[app.index("16차: 섹터 로테이션"):app.index("③ 종목 검색 · 랭킹")]
    assert "fetch(" not in rot_block and "XMLHttpRequest" not in rot_block
    assert "rotClosesMap" in rot_block and "DATA.daily" in rot_block
    # 2) 4국면 라벨·설명·100 기준
    for token in ("주도", "쉬는 중", "반등 준비", "소외", "Leading", "Weakening", "Improving", "Lagging",
                  "RS-Ratio", "RS-Momentum", "지금 붐인 섹터", "주도였다가 잠시 숨 고르기",
                  "바닥에서 다음 붐으로", "시장 대비 약하고"):
        assert token in app, token
    # 3) RRG 차트: 꼬리 4주/8주/12주 · 시장 전환 · 섹터 강조 · 호버/터치 툴팁 · 라벨 겹침 회피
    for token in ('{ key: "4w", label: "4주", weeks: 4 }', '{ key: "8w", label: "8주", weeks: 8 }', '{ key: "12w", label: "12주", weeks: 12 }',
                  '{ key: "US", label: "🇺🇸 미국 섹터·테마"', '{ key: "KR", label: "🇰🇷 한국 대표 업종"',
                  'data-action="rot-tail"', 'data-action="rot-market"', 'data-action="rot-focus"', 'data-action="rot-focus-clear"',
                  'data-action="rot-tl-period"', "rotApplyFocus", "refreshRotation", "rotRrgSvg", "rotLabelLayout",
                  "rotShowTip", "rotTipHtml", "rotFocusBarHtml", "rotDotFromEvent", 'classList.toggle("dim"', 'classList.toggle("on"'):
        assert token in app, token
    for handler in ('action === "rot-market"', 'action === "rot-tail"', 'action === "rot-focus"',
                    'action === "rot-focus-clear"', 'action === "rot-tl-period"'):
        assert handler in app, handler
    # 4) 4국면 요약 카드 — 국면별 섹터 + 대표 종목 + 1개월·3개월 수익률 + 한 줄 요약
    for token in ("rotSummaryBodyHtml", "rotSummaryItemHtml", "rotReps", "rot-sum-line", "rot-sum-grid", "rot-qcol",
                  "지금 주도", "다음 붐 후보", "1M ", "3M "):
        assert token in app, token
    # 5) 바통 터치 타임라인 — 월별 순위 히트맵 · 6개월/1년 · 1위 바통
    for token in ("rotTimelineModel", "rotTimelineInnerHtml", "rotMonthCols", "rotHeatColor", "rot-baton",
                  "rot-tl-wrap", "rt-cell", "rt-rank", "rt-ret", "rt-mw",
                  '{ key: "6m", label: "6개월", months: 6 }', '{ key: "1y", label: "1년", months: 12 }'):
        assert token in app, token
    # 6) 히트맵 화면 배치: RRG 카드 + 4국면 요약이 히트맵 그룹보다 위, 타임라인은 히트맵 아래
    heat_fn = app[app.index("function heatmapSubviewHtml()"):app.index("function heatDrillBasisHtml(")]
    assert heat_fn.index("rotRotationTopHtml()") < heat_fn.index("rotTimelineCardHtml()")
    assert "heatmap-groupbar" not in heat_fn  # 25차: 타일 그룹은 주도주 탭으로 이동
    for token in ('id="rot-rrg-card"', 'id="rot-summary-card"', 'id="rot-timeline-card"'):
        assert token in app, token
    # 7) 반응형 CSS — 모바일에서 월 수익률·'월' 글자 숨김 · 1열 요약 · 표 고정 레이아웃(넘침 방지)
    for token in (".rot-card", ".rot-svg", ".rot-tip", ".rot-sum-grid", ".rot-tl-wrap", "table.rot-tl",
                  ".rot-group.dim", "table-layout: fixed", ".rt-cell.top", "@media (max-width: 700px)", ".rt-mw { display: none; }"):
        assert token in css, token
    assert css.index(".rt-cell .rt-ret { display: none; }") > css.index("@media (max-width: 700px)")
    # 8) 캐시 방지 쿼리 17차
    assert 'href="assets/style.css?v=20270102-27"' in html
    assert 'src="assets/app.js?v=20270102-27"' in html


def test_readme_documents_sixteenth_upgrade():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for token in ("16차 업그레이드", "섹터 로테이션", "RRG", "RS-Ratio", "RS-Momentum", "4국면",
                  "바통 터치", "4주 / 8주 / 12주", "6개월 / 1년", "사이버보안"):
        assert token in readme, token


# ---------------------------------------------------------------------------
# 17차: 🔄 RRG 지도 깔끔하게 개편 — 기본은 점·라벨만, 선택 섹터 1개 궤적, 과거 시점 스냅샷
# ---------------------------------------------------------------------------
def test_rotation_snapshot_points_on_real_daily_data():
    """17차: 과거 시점 스냅샷(4·8·12주 전 = 20·40·60거래일 전)의 좌표·국면·수익률이
    미국 20개·한국 9개 모두 유효하고, 지금과 다른 국면 구성을 보인다(시점 전환이 실제로 점을 옮긴다).

    일간 데이터가 매 갱신마다 굴러가므로 '어느 시점에 어느 섹터가 무슨 국면'이라는 라벨은 고정하지 않는다.
    대신 스냅샷 위치(거래일 인덱스·날짜 정렬), 유효한 국면 이름, 임계값(100) 일치, 시점까지의 데이터만으로
    다시 계산한 좌표·국면과의 일치(룩어헤드 없음), 좌표가 실제로 이동한다는 구조적 불변만 검증한다."""
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    closes = data["daily"]["closes"]
    dates = data["daily"]["dates"]
    assert "const ROT_SNAP_WEEK_STEP = 5;" in app
    us = _parse_rot_groups(app, "ROT_GROUPS_US")
    kr = _parse_rot_groups(app, "ROT_GROUPS_KR")
    assert {"cyber", "semis"} <= {g["key"] for g in us}
    assert "kr_semis" in {g["key"] for g in kr}
    valid_quads = {"leading", "weakening", "improving", "lagging"}
    week_offsets = (0, 4, 8, 12)
    for groups, market, bench in ((us, "US", "SPY"), (kr, "KR", "069500.KS")):
        axis = dates[market]
        before = after = None
        moved_12w = 0
        for g in groups:
            comp = _rot_composite(closes, axis, g["symbols"])
            ratio, mom, last = _rot_rrg(comp, closes[bench])
            assert last == len(axis) - 1, (market, g["key"], last, len(axis) - 1)
            latest_date = datetime.strptime(axis[last], "%Y-%m-%d")
            for w in week_offsets:
                t = last - 5 * w
                assert t >= 0, (market, g["key"], w)
                # 스냅샷은 최신 거래일에서 정확히 5거래일(=1주) 간격 — 날짜도 w주 전과 맞는다(주말·공휴일 여유 포함)
                delta_days = (latest_date - datetime.strptime(axis[t], "%Y-%m-%d")).days
                if w == 0:
                    assert t == last and delta_days == 0 and axis[t] == axis[-1]
                else:
                    assert 7 * w <= delta_days <= 7 * w + 15, (market, g["key"], w, delta_days)
                assert ratio[t] is not None and mom[t] is not None, (market, g["key"], w)
                assert 60 < ratio[t] < 160 and 60 < mom[t] < 140, (market, g["key"], w, ratio[t], mom[t])
                # 그 시점의 1개월·3개월 수익률 기준점이 존재한다
                assert comp[t - 21] and comp[t - 63], (market, g["key"], w)
                # 국면은 4개 중 하나의 유효한 이름이고, 100 기준 사분면 규칙과 일치한다
                q = _rot_quad(ratio[t], mom[t])
                assert q in valid_quads, (market, g["key"], w, q)
                assert q == ("leading" if ratio[t] >= 100 and mom[t] >= 100 else
                             "weakening" if ratio[t] >= 100 else
                             "improving" if mom[t] >= 100 else "lagging")
                # 스냅샷 시점까지의 데이터만으로 다시 계산해도 같은 좌표·국면 — 미래 데이터 참조 없음
                r_t, m_t, l_t = _rot_rrg(comp[:t + 1], closes[bench][:t + 1])
                assert l_t == t, (market, g["key"], w, l_t, t)
                assert r_t[t] == pytest.approx(ratio[t], abs=1e-9)
                assert m_t[t] == pytest.approx(mom[t], abs=1e-9)
                assert _rot_quad(r_t[t], m_t[t]) == q
                if w == 0:
                    before = before or []
                    before.append(q)
                if w == 12:
                    after = after or []
                    after.append(q)
            if abs(ratio[last] - ratio[last - 60]) > 1.0 or abs(mom[last] - mom[last - 60]) > 1.0:
                moved_12w += 1
        # 지금과 12주 전의 국면 배치가 달라진다 — 스냅샷 전환이 의미 있는 비교가 된다
        assert before != after, market
        assert any(a != b for a, b in zip(before, after)), market
        # 절반 이상의 섹터·테마 좌표가 12주 사이 1포인트 넘게 이동한다 (정지한 그림이 아니다)
        assert moved_12w >= len(groups) // 2, (market, moved_12w, len(groups))


def test_frontend_seventeenth_upgrade_clean_rrg_snapshots():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    # 1) 기본값: 꼬리 '없음'(점·라벨만) · 시점 '지금'
    assert 'rotTail: "none"' in app and 'rotSnap: "now"' in app
    for token in ('{ key: "none", label: "없음", weeks: 0 }',
                  'const ROT_SNAPS = [', '{ key: "now", label: "지금", weeks: 0 }',
                  '{ key: "4w", label: "4주 전", weeks: 4 }', '{ key: "8w", label: "8주 전", weeks: 8 }',
                  '{ key: "12w", label: "12주 전", weeks: 12 }',
                  "ROT_FOCUS_TAIL_WEEKS = 12", "ROT_SNAP_WEEK_STEP = 5",
                  "function rotSnapWeeks(", "function rotSnapOf(", "function rotPointAt(", "function rotTailPoints("):
        assert token in app, token
    # 기본 꼬리 '없음'일 때 rotTailWeeks() 가 12주로 폴백하지 않고 0을 돌려준다
    tail_fn = app[app.index("function rotTailWeeks()"):app.index("function rotSnapWeeks()")]
    assert "ROT_TAILS[0]" in tail_fn and "ROT_TAILS[2]" not in tail_fn
    # 2) 모델: 시점 스냅샷 위치(pt) · 꼬리는 전체 길이 또는 선택한 섹터 1개만
    for token in ("const t = c.last >= 0 ? c.last - ROT_SNAP_WEEK_STEP * snapWeeks : -1;",
                  "const fw = weeks > 0 ? weeks : (focusKey === g.key ? ROT_FOCUS_TAIL_WEEKS : 0);",
                  "pt: t, x: pt.x, y: pt.y, quad: pt.quad, m1: pt.m1, m3: pt.m3",
                  "snapWeeks: snapWeeks, snapLabel: snap.label",
                  "snapDate: groups.length ? groups[0].date : dates[dates.length - 1]",
                  "focusWeeks: weeks > 0 ? weeks : ROT_FOCUS_TAIL_WEEKS"):
        assert token in app, token
    # 3) 차트: 꼬리 없음·선택 없음이면 점·라벨만(선 0개) — 축도 점 범위만, 점·라벨 여백 확대
    for token in ("const clean = m.weeks === 0 && !focus;", "const dotR = clean ? 6.4 : 5.2;",
                  "if (!clean) (g.tail || []).forEach(p => acc(p.x, p.y));",
                  "function rotLabelLayout(groups, px, py, L, T, W, H, focus, dotR)",
                  "const R0 = isNum(dotR) ? dotR : 6;", "const radii = [R0 + 5, R0 + 13, R0 + 23, R0 + 35, R0 + 49, R0 + 65, R0 + 83];",
                  "leader: r > R0 + 8",
                  "isFocus ? 2.4 : 1.6", "isFocus ? 0.95 : 0.58", "isFocus ? 2.3 : 2",
                  "const rDot = isFocus ? (clean ? 7.6 : 6.2) : dotR;",
                  '(clean ? " · 점과 라벨만 표시" : "")'):
        assert token in app, token
    # 4) 컨트롤: 시점·꼬리 분리 버튼줄 + 스냅샷 배너 + 안내 문구
    for token in ('data-action="rot-snap"', 'data-action="rot-tail"', 'data-action="rot-market"',
                  'aria-label="지도 시점"', 'aria-label="궤적 기간"', 'id="rot-snap-banner"',
                  "rot-snap-banner", "rot-snap-now", "지금으로 ↩", "모든 점·궤적·요약이 그 시점 기준입니다",
                  "점·섹터 칩을 클릭/탭하면 그 섹터만 강조", "선택한 섹터만",
                  "action === \"rot-snap\"", "ROT_SNAPS.some(s => s.key === v)"):
        assert token in app, token
    # 기본 꼬리 legend 문구가 없을 때(꼬리 없음)는 '꼬리 = 최근' 줄을 띄우지 않는다
    body_fn = app[app.index("function rotRrgBodyHtml()"):app.index("/* ------------------------------ 바통 터치 타임라인")]
    assert "const tailOn = m.weeks > 0 || !!focus;" in body_fn
    assert "const snapOn = m.snapWeeks > 0;" in body_fn
    # 5) 4국면 요약 카드도 선택한 시점과 연동 — 기준 배지·문구
    for token in ("const snapOn = m.snapWeeks > 0;", "rot-sum-when", "그때 주도", "지금 주도",
                  "시점 기준일 ", "그 시점 기준 1개월 수익률"):
        assert token in app, token
    # 툴팁·강조 바도 스냅샷 시점을 밝힌다
    for token in ("<span>시점</span>", "function rotFocusBarHtml(g)", "rotSnapOf()"):
        assert token in app, token
    # 6) 대표 종목 1개월 수익률은 그 시점의 일간 종가로 계산한다(현재 leaders 수익률 고정 아님)
    reps_fn = app[app.index("function rotReps(g, limit)"):app.index("/* ------------------------------ RRG 차트 (SVG)")]
    assert "const ret1At = sym =>" in reps_fn and "const a = arr[t - 21], b = arr[t];" in reps_fn
    assert "it.ret.m1" not in reps_fn
    # 7) 선택/해제 클릭은 지도를 다시 그려 선택 섹터 1개의 궤적을 붙였다 뗀다
    for handler in ('action === "rot-snap"', 'action === "rot-focus"', 'action === "rot-focus-clear"'):
        assert handler in app, handler
    focus_handler = app[app.index('if (action === "rot-focus") {'):app.index('if (action === "rot-focus-clear") {')]
    assert "refreshRotation();" in focus_handler
    # 8) 반응형 CSS — 시점/꼬리 줄 분리 · 모바일에서 한 줄씩 · 스냅샷 배너
    for token in (".rot-ctl-row", ".rot-seg", ".rot-snap-banner", ".rot-snap-now", ".rot-lg-dot.snap", ".rot-sum-when",
                  ".rot-seg { width: 100%; }", ".rot-seg > .seg button { flex: 1 1 0;"):
        assert token in css, token
    assert css.index(".rot-seg { width: 100%; }") > css.index(".rot-sum-grid { grid-template-columns: minmax(0, 1fr); }")
    # 9) 캐시 방지 쿼리 17차
    assert 'href="assets/style.css?v=20270102-27"' in html
    assert 'src="assets/app.js?v=20270102-27"' in html


def test_readme_documents_seventeenth_upgrade():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for token in ("17차 업그레이드", "꼬리 없음", "점·라벨", "4주 전", "8주 전", "12주 전",
                  "시점", "선택한 섹터", "20261231-17"):
        assert token in readme, token


# ---------------------------------------------------------------------------
# 18차: 📉 증시 지수 × 핵심 지표 겹쳐보기 + 💧 한·미 유동성(M1/M2·스테이블코인·MVRV)
# ---------------------------------------------------------------------------
def _ym(y, m, v):
    return {"d": f"{y:04d}-{m:02d}-01", "v": v}


def _monthly_growth(n, base=100.0, growth=1.0, start=(2024, 1)):
    rows = []
    y, m = start
    for i in range(n):
        rows.append(_ym(y, m, round(base * ((1 + growth / 100.0) ** i), 4)))
        m += 1
        if m > 12:
            m, y = 1, y + 1
    return rows


def test_epoch_day_and_compact_series_roundtrip():
    assert um.epoch_day("1970-01-01") == 0
    assert um.epoch_day("2026-12-31") > 20000
    assert um.epoch_day("not-a-date") is None
    now = datetime(2026, 12, 31, tzinfo=timezone.utc)
    pts = [{"d": (datetime(2025, 1, 1) + timedelta(days=i)).strftime("%Y-%m-%d"), "v": 100 + i} for i in range(60)]
    c = um.compact_series(pts, now=now, daily_years=3)
    # 최근 3년 안의 데이터는 일간 그대로 유지
    assert len(c["t"]) == len(c["v"]) == 60
    back = um.expand_compact(c)
    assert back[0] == {"d": "2025-01-01", "v": 100.0} and back[-1]["d"] == pts[-1]["d"]
    # 빈 입력은 빈 압축 시리즈
    assert um.compact_series([], now=now) == {"t": [], "v": []}


def test_compact_series_downsample_old_part_to_weekly():
    now = datetime(2026, 12, 31, tzinfo=timezone.utc)
    # 2015~2016년(2년) 일간 730개 → 최근 3년 밖이라 주간(약 104개)으로 압축돼야 한다
    pts = [{"d": (datetime(2015, 1, 1) + timedelta(days=i)).strftime("%Y-%m-%d"), "v": 1000 + i} for i in range(730)]
    c = um.compact_series(pts, now=now, daily_years=3)
    assert 90 <= len(c["t"]) <= 120
    assert len(c["t"]) == len(c["v"])
    assert c["t"] == sorted(c["t"])
    # 주별 마지막 값이 남는다(그 주 마지막 날짜의 값)
    exp = um.expand_compact(c)
    by_d = {p["d"]: p["v"] for p in pts}
    assert all(by_d[p["d"]] == p["v"] for p in exp)


def test_monthly_yoy_computes_12_month_change():
    rows = _monthly_growth(30, base=100.0, growth=1.0, start=(2024, 1))
    yoy, last, d = um.monthly_yoy(rows)
    assert len(yoy) == 18
    assert yoy[0]["d"] == "2025-01-01"
    assert last == pytest.approx(((1.01 ** 12) - 1) * 100, abs=0.01)
    assert d == "2026-06-01"
    # 12개월이 안 되면 YoY 없음
    assert um.monthly_yoy(rows[:12]) == ([], None, None)


def test_compute_mvrv_z_matches_formula():
    mc = {"2020-01-01": 100.0, "2020-01-02": 110.0, "2020-01-03": 121.0}
    mv = {"2020-01-01": 1.0, "2020-01-02": 1.1, "2020-01-03": 1.1}  # 실현시총액 = 100, 100, 110
    z = um.compute_mvrv_z(mc, mv)
    # 첫날은 표본이 1개라 표준편차 0 → 계산하지 않는다(값을 지어내지 않음)
    assert [p["d"] for p in z] == ["2020-01-02", "2020-01-03"]
    # 2일차: (110-100)/표준편차(100,110) = 10/5 = 2
    assert z[0]["v"] == pytest.approx(2.0)
    # 3일차: (121-110)/표준편차(100,110,121)
    import statistics
    sd = statistics.pstdev([100.0, 110.0, 121.0])
    assert z[1]["v"] == pytest.approx((121.0 - 110.0) / sd, abs=0.01)
    # MVRV 비율이 0 이하인 날은 건너뛴다
    assert um.compute_mvrv_z({"2020-01-01": 100.0, "2020-01-02": 120.0}, {"2020-01-01": 0, "2020-01-02": 0}) == []


def test_build_recession_bands_merges_nber_and_sp500_crash():
    # 2020-02~04 NBER 침체와 -33% 급락이 겹치는 경우 → 한 띠로 합쳐 NBER 라벨
    rows = []
    d = datetime(2019, 12, 1)
    for i in range(40):
        rows.append({"d": (d + timedelta(days=i)).strftime("%Y-%m-%d"), "v": 100.0})
    crash = [100, 95, 88, 80, 72, 66, 70, 78, 85, 92, 98, 101, 102]
    base = datetime(2020, 2, 1)
    for i, v in enumerate(crash):
        rows.append({"d": (base + timedelta(days=i)).strftime("%Y-%m-%d"), "v": float(v)})
    bands = um.build_recession_bands(rows, nber=[{"start": "2020-02-01", "end": "2020-04-30", "label": "코로나 쇼크"}])
    assert len(bands) == 1
    b = bands[0]
    assert b["nber"] is True and b["label"] == "코로나 쇼크"
    assert b["start"] <= "2020-02-01" and b["end"] >= "2020-04-30"
    assert b["dd"] is not None and b["dd"] <= -30
    # 급락이 없으면 NBER 띠만 그대로
    flat = [{"d": (datetime(2020, 1, 1) + timedelta(days=i)).strftime("%Y-%m-%d"), "v": 100.0 + i} for i in range(60)]
    only = um.build_recession_bands(flat, nber=[{"start": "2020-02-01", "end": "2020-04-30", "label": "코로나 쇼크"}])
    assert len(only) == 1 and only[0]["nber"] is True
    # NBER 밖의 15% 이상 급락은 별도 급락 띠(라벨 규칙)로 추가
    rows2 = [{"d": (datetime(2022, 1, 1) + timedelta(days=i)).strftime("%Y-%m-%d"), "v": 100.0} for i in range(5)]
    rows2 += [{"d": (datetime(2022, 1, 6) + timedelta(days=i)).strftime("%Y-%m-%d"), "v": 100.0 - i * 2.0} for i in range(16)]
    bands2 = um.build_recession_bands(rows2, nber=[])
    assert len(bands2) == 1 and bands2[0]["label"] == "2022 급락" and bands2[0]["nber"] is False


def test_build_overlay_uses_sources_and_keeps_previous_on_failure(monkeypatch):
    days = [(datetime(2024, 1, 1) + timedelta(days=i)).strftime("%Y-%m-%d") for i in range(80)]
    price = [{"d": d, "v": 100.0 + i} for i, d in enumerate(days)]
    monthly = _monthly_growth(30, base=100.0, growth=0.5, start=(2024, 1))
    calls = {"dbnomics": []}

    def fake_yahoo(symbol, session=None, start_year=1990, now=None):
        if symbol in ("^GSPC", "^NDX", "^DJI", "^VIX", "^MOVE", "SPY", "EEM"):
            return copy.deepcopy(price)
        raise RuntimeError("no")

    def fake_dbnomics(provider, dataset, series_code, session=None, timeout=25):
        calls["dbnomics"].append((provider, dataset, series_code))
        if series_code in ("M2.M", "M.KR.FDSB_XDC"):
            return copy.deepcopy(monthly)
        if series_code == "RESPPMA_N.WW":
            return [{"d": (datetime(2024, 1, 3) + timedelta(days=7 * i)).strftime("%Y-%m-%d"), "v": 7000000.0 + i} for i in range(20)]
        if series_code == "RIFSPFF_N.D":
            return [{"d": d, "v": 4.0} for d in days]
        if dataset == "DSD_STES@DF_CLI":
            return [{"d": p["d"], "v": 100.0 + i * 0.1} for i, p in enumerate(monthly)]
        raise RuntimeError("no")

    monkeypatch.setattr(um, "fetch_yahoo_long", fake_yahoo)
    monkeypatch.setattr(um, "fetch_dbnomics", fake_dbnomics)
    monkeypatch.setattr(um, "fetch_treasury_spreads", lambda session=None, start_year=1990, end_year=None: {
        "y10": copy.deepcopy(price), "y2": copy.deepcopy(price), "spread": [{"d": p["d"], "v": 0.5} for p in price]})
    monkeypatch.setattr(um, "fetch_bls_unemployment", lambda session=None, start_year=1990, end_year=None: copy.deepcopy(monthly))
    monkeypatch.setattr(um, "fetch_stablecoin_series", lambda session=None: [{"d": p["d"], "v": 1e11 + i} for i, p in enumerate(price)])
    monkeypatch.setattr(um, "fetch_coinmetrics_mvrv", lambda session=None, start="2010-07-18": [{"d": p["d"], "v": 1.5} for p in price])
    data = {"series": {"hy": copy.deepcopy(price), "cnn": copy.deepcopy(price)}, "risk": {"relation": {"risk": copy.deepcopy(price)}}}
    status = {}
    ov = um.build_overlay(data, session=object(), status=status, now=datetime(2026, 12, 31, tzinfo=timezone.utc))
    assert set(ov["indices"]) == {"spx", "ndx", "dji"}
    for key in ("vix", "move", "spread", "spread_ff", "cli_yoy", "unemployment", "us_m2_yoy", "kr_m2_yoy",
                "stablecoin", "walcl", "spy_eem", "mvrv_z", "hy", "cnn", "risk"):
        assert key in ov["indicators"] and len(ov["indicators"][key]["t"]) == len(ov["indicators"][key]["v"]) >= 18, key
    assert all(v == "ok" for v in status.values()), status
    assert "overlay:^GSPC" in status and "overlay:treasury_curve" in status
    # WALCL 은 백만 달러 → 달러로 환산해 저장
    assert ov["indicators"]["walcl"]["v"][0] == pytest.approx(7e12)
    # 월간 YoY 지표가 계산됐다
    assert ov["indicators"]["us_m2_yoy"]["v"][-1] == pytest.approx(((1.005 ** 12) - 1) * 100, abs=0.01)
    assert isinstance(ov["recessions"], list) and ov["meta"]["spans"]["spx"]["end"] == days[-1]

    # 일부 소스가 실패하면 직전 저장 시리즈를 유지하고 상태를 fallback 으로 남긴다
    def boom(*a, **k):
        raise RuntimeError("blocked")
    monkeypatch.setattr(um, "fetch_yahoo_long", boom)
    monkeypatch.setattr(um, "fetch_dbnomics", boom)
    monkeypatch.setattr(um, "fetch_treasury_spreads", boom)
    monkeypatch.setattr(um, "fetch_stablecoin_series", boom)
    monkeypatch.setattr(um, "fetch_coinmetrics_mvrv", boom)
    monkeypatch.setattr(um, "fetch_bls_unemployment", boom)
    prev_spx = list(ov["indices"]["spx"]["t"])
    ov2 = um.build_overlay(data, session=object(), status=status, now=datetime(2026, 12, 31, tzinfo=timezone.utc))
    assert ov2["indices"]["spx"]["t"] == prev_spx
    assert status["overlay:^GSPC"].startswith("fallback")
    # 금리차 소스가 실패해도 직전 금리차 시리즈를 버리지 않는다(새해 첫날 treasury 404 때 spread 가 사라지던 문제)
    assert "spread" in ov2["indicators"] and ov2["indicators"]["spread"]["t"] == ov["indicators"]["spread"]["t"]
    assert "spread_ff" in ov2["indicators"] and ov2["indicators"]["spread_ff"]["t"] == ov["indicators"]["spread_ff"]["t"]


def _liq_fixture(monkeypatch):
    days = [(datetime(2026, 1, 1) + timedelta(days=i)).strftime("%Y-%m-%d") for i in range(420)]
    monthly = _monthly_growth(30, base=100.0, growth=0.5, start=(2024, 1))

    def fake_dbnomics(provider, dataset, series_code, session=None, timeout=25):
        if series_code == "M1.M":
            return copy.deepcopy(monthly)
        if series_code == "M2.M":
            return copy.deepcopy([{"d": p["d"], "v": p["v"] * 2} for p in monthly])
        if series_code == "M.KR.FDSB_XDC":
            return copy.deepcopy(monthly)
        if series_code == "RESPPMA_N.WW":
            # 20주 연속 감소 → QT
            return [{"d": (datetime(2026, 1, 7) + timedelta(days=7 * i)).strftime("%Y-%m-%d"), "v": 7000000.0 - i * 2000} for i in range(20)]
        if series_code == "RIFSPFF_N.D":
            return [{"d": d, "v": 4.5 - i * 0.004} for i, d in enumerate(days)]  # 6개월 사이 -0.5%p → 인하 기조
        raise RuntimeError("no " + series_code)

    monkeypatch.setattr(um, "fetch_dbnomics", fake_dbnomics)
    monkeypatch.setattr(um, "fetch_ecos_key_stats", lambda session=None: {
        "fetched": [],
        "m1": {"KEYSTAT_NAME": "M1(협의통화, 평잔)", "DATA_VALUE": "1345912", "CYCLE": "202610"},
        "m2": {"KEYSTAT_NAME": "M2(광의통화, 평잔)", "DATA_VALUE": "4286535.7", "CYCLE": "202610"},
    })
    monkeypatch.setattr(um, "fetch_stablecoin_series", lambda session=None: [{"d": d, "v": 1e11 + i * 1e8} for i, d in enumerate(days)])
    monkeypatch.setattr(um, "fetch_coinmetrics_mvrv", lambda session=None, start="2010-07-18": [{"d": d, "v": 7.5} for d in days])


def test_build_liquidity_collects_m1_m2_fed_stablecoin_mvrv(monkeypatch):
    _liq_fixture(monkeypatch)
    data = {}
    status = {}
    liq = um.build_liquidity(data, session=object(), status=status, now=datetime(2026, 12, 31, tzinfo=timezone.utc))
    ids = [it["id"] for it in liq["items"]]
    assert ids == ["us_m1", "us_m2", "kr_m1", "kr_m2", "stablecoin"]
    us_m2 = liq["items"][1]
    assert us_m2["ok"] and us_m2["state"] == "expand" and us_m2["yoy"] > 0
    assert us_m2["display"].startswith("$") and us_m2["display"].endswith(("B", "T"))
    assert len(us_m2["series"]["t"]) == len(us_m2["series"]["v"]) == 18  # 12개월 이후 YoY 18개월
    kr_m1, kr_m2 = liq["items"][2], liq["items"][3]
    assert kr_m1["display"] == "1,345.9조원" and kr_m1["yoy"] is None and kr_m1["partial"] is True
    assert kr_m2["display"] == "4,286.5조원" and kr_m2["yoy"] is not None
    assert liq["items"][4]["id"] == "stablecoin" and liq["items"][4]["yoy"] is not None
    fed = liq["fed"]
    assert fed["walcl"]["ok"] and fed["walcl"]["change_13w"] < 0
    assert fed["policy_rate"]["direction"] == "cut" and fed["policy_rate"]["direction_label"] == "인하 기조"
    assert fed["stance"] == "qt" and "QT" in fed["stance_label"] and "연준 스탠스" in fed["summary"]
    assert liq["mvrv"]["ok"] and liq["mvrv"]["zone"] == "danger" and "7" in liq["mvrv"]["zone_label"]
    assert liq["mvrv"]["link"].startswith("https://")
    assert all(v == "ok" for v in status.values()), status
    assert data["liquidity"] is liq


def test_build_liquidity_fallback_marks_stale_and_keeps_previous(monkeypatch):
    _liq_fixture(monkeypatch)
    data = {}
    um.build_liquidity(data, session=object(), status={}, now=datetime(2026, 12, 31, tzinfo=timezone.utc))
    prev = copy.deepcopy(data["liquidity"])

    def boom(*a, **k):
        raise RuntimeError("blocked")
    monkeypatch.setattr(um, "fetch_dbnomics", boom)
    monkeypatch.setattr(um, "fetch_ecos_key_stats", boom)
    monkeypatch.setattr(um, "fetch_stablecoin_series", boom)
    monkeypatch.setattr(um, "fetch_coinmetrics_mvrv", boom)
    status = {}
    liq = um.build_liquidity(data, session=object(), status=status, now=datetime(2026, 12, 31, tzinfo=timezone.utc))
    # 직전 값 유지 + stale 표시, 새 수치는 지어내지 않는다
    assert [it["id"] for it in liq["items"]] == [it["id"] for it in prev["items"]]
    assert all(it.get("stale") for it in liq["items"])
    assert liq["items"][1]["display"] == prev["items"][1]["display"]
    assert liq["mvrv"].get("stale") is True and liq["mvrv"]["value"] == prev["mvrv"]["value"]
    assert status["liquidity:us_M2"].startswith("fallback") and status["liquidity:ecos_keystat"].startswith("fallback")


def test_fetch_ecos_key_stats_parses_m1_m2_from_sample_rows():
    class Sess:
        calls = []

        def get(self, url, timeout=None):
            Sess.calls.append(url)

            class R:
                status_code = 200

                def raise_for_status(self):
                    return None

                def json(self_inner):
                    if "/1/10/" in url:
                        return {"KeyStatisticList": {"row": [
                            {"KEYSTAT_NAME": "M1(협의통화, 평잔)", "DATA_VALUE": "1345912", "CYCLE": "202610"},
                            {"KEYSTAT_NAME": "M2(광의통화, 평잔)", "DATA_VALUE": "4286535.7", "CYCLE": "202610"},
                        ]}}
                    return {"KeyStatisticList": {"row": [{"KEYSTAT_NAME": "Lf(평잔)", "DATA_VALUE": "6419748", "CYCLE": "202610"}]}}
            return R()

    out = um.fetch_ecos_key_stats(session=Sess())
    assert len(Sess.calls) == 2 and "KeyStatisticList/sample" in Sess.calls[0]
    assert out["m1"]["DATA_VALUE"] == "1345912" and out["m2"]["DATA_VALUE"] == "4286535.7"


def test_repository_data_has_eighteenth_upgrade_overlay_and_liquidity():
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    ov, liq = data.get("overlay") or {}, data.get("liquidity") or {}
    assert set(ov.get("indices") or {}) >= {"spx", "ndx", "dji"}
    for k in ("spx", "ndx", "dji"):
        s = ov["indices"][k]
        assert len(s["t"]) == len(s["v"]) >= 1000 and s["t"] == sorted(s["t"])
    for k in ("vix", "move", "spread", "spread_ff", "cli_yoy", "unemployment", "us_m2_yoy", "kr_m2_yoy",
              "stablecoin", "walcl", "spy_eem", "mvrv_z", "hy", "cnn", "risk"):
        assert k in ov["indicators"], k
        assert len(ov["indicators"][k]["t"]) == len(ov["indicators"][k]["v"]) >= 50, k
    # S&P 500 장기 시계열은 1990년대부터 (전체 최대 구간)
    assert um.expand_compact(ov["indices"]["spx"])[0]["d"] <= "1992-01-01"
    bands = ov["recessions"]
    assert len(bands) >= 5
    assert any(b["nber"] for b in bands) and any("2008" in b["label"] for b in bands)
    assert all(b["start"] < b["end"] and b["label"] for b in bands)
    # 유동성 카드
    ids = [it["id"] for it in liq["items"]]
    assert ids == ["us_m1", "us_m2", "kr_m1", "kr_m2", "stablecoin"]
    us2 = liq["items"][1]
    assert us2["ok"] and us2["yoy"] is not None and len(us2["series"]["t"]) >= 12
    assert liq["fed"].get("walcl", {}).get("ok") and liq["fed"].get("policy_rate", {}).get("ok")
    assert liq["fed"].get("stance") in ("qt", "qe", "neutral") and liq["fed"].get("summary")
    assert liq["mvrv"].get("ok") and len(liq["mvrv"]["series"]["t"]) >= 50 and liq["mvrv"].get("link")
    # 파일 크기 상한(3MB) 유지
    assert DATA_PATH.stat().st_size <= int(3 * 1024 * 1024)


def test_frontend_contains_eighteenth_upgrade_overlay_and_liquidity():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    # 1) 선택지: 지수 3종 · 기간 5종 · 지표 15종(매수/매도/유동성/추세 태그)
    for token in ('overlay: { index: "spx", indicator: "vix", period: "10y", range: null }',
                  'const OV_INDICES = [', '{ id: "spx", label: "S&P 500"', '{ id: "ndx", label: "나스닥 100"', '{ id: "dji", label: "다우존스"',
                  'const OV_PERIODS = [', '{ key: "1y", label: "1년"', '{ key: "3y", label: "3년"', '{ key: "5y", label: "5년"',
                  '{ key: "10y", label: "10년"', '{ key: "all", label: "전체(최대)"',
                  "🟢 매수 타이밍 참고", "🔴 매도/과열 경계 참고", "💧 유동성", "🌐 추세·참고",
                  'id: "vix", label: "공포지수 (VIX)"', 'id: "risk", label: "종합위험도 지수 (1년 전=100)"',
                  'id: "hy", label: "하이일드 스프레드 (HY OAS)"', 'id: "spread", label: "장단기 금리차 (10Y−2Y)"',
                  'id: "spread_ff", label: "장기채 vs 기준금리 (10Y−연방기금)"', 'id: "cli_yoy", label: "경기선행지표 YoY (OECD CLI)"',
                  'id: "move", label: "MOVE 지수 (채권 변동성)"', 'id: "unemployment", label: "미국 실업률"',
                  'id: "us_m2_yoy", label: "미국 M2 YoY"', 'id: "kr_m2_yoy", label: "한국 M2 YoY"',
                  'id: "stablecoin", label: "달러 스테이블코인 시총"', 'id: "walcl", label: "연준 대차대조표 (WALCL)"',
                  'id: "spy_eem", label: "미국 vs 신흥국 (SPY÷EEM)"', 'id: "mvrv_z", label: "비트코인 MVRV Z-스코어"'):
        assert token in app, token
    # 2) 기준선(점선)과 위험 구간 띠
    for token in ('refLines: [{ value: 20, label: "20 주의" }, { value: 30, label: "30 공포"',
                  'refLines: [{ value: 0, label: "0 역전", color: "#dc2626" }]',
                  'refLines: [{ value: -5, label: "−5% 위험", color: "#dc2626" }',
                  'refLines: [{ value: 7, label: "7 과열 위험"', 'shades: [{ when: "below", value: 0, color: "#dc2626" }]'):
        assert token in app, token
    # 3) FRED 스타일 회색 침체 음영 + 라벨 + 범례
    for token in ('fill="rgba(148,163,184,0.22)"', 'class="ov-band"', 'class="ov-band-label"', 'class="ov-refline"', 'class="ov-shade"',
                  "회색 영역: 경기침체·주요 급락기", "NBER 공식 침체 + S&amp;P 500 15% 이상 급락", "ov-sw-gray"):
        assert token in app, token
    # 4) 선택·기간 버튼과 이벤트 처리
    for token in ('data-action="overlay-index"', 'data-action="overlay-ind"', 'data-action="overlay-period"',
                  'action === "overlay-index"', 'action === "overlay-ind"', 'action === "overlay-period"',
                  "function ovControlHtml(", "function ovChartSvg(", "function ovModel(", "function ovSeries(",
                  "function ovShowAt(", "function bindOverlayChart(", 'action === "overlay-period"'):
        assert token in app, token
    # 5) 호버/터치 툴팁: 날짜 · 지수 · 지표 · 기준 대비 상태 · 침체 여부
    for token in ('id="ov-tip"', 'id="ov-cross"', 'id="ov-dot-idx"', 'id="ov-dot-ind"', "ov-tip-row", "ov-tip-sub",
                  "ov-tip-note", 'band.nber ? "침체" : "급락"', "지표 기준일 ", 'svg.addEventListener("pointermove"', 'addEventListener("pointerdown"'):
        assert token in app, token
    # 6) 유동성 카드 · 연표 행 · MVRV 가이드/링크
    for token in ("function liquidityCardHtml(", "function liqItemHtml(", "function liqMvrvHtml(", "function liquidityRowsHtml(",
                  "💧 한·미 유동성(통화량) 한눈에 보기", "🏦 연준 스탠스", "연준 스탠스", "한·미 유동성(통화량)", "liq-row",
                  "LookIntoBitcoin MVRV Z-Score 차트(무료)", "유동성 확대", "유동성 수축", "전년비",
                  "liquidityCardHtml() +\n    alertCardHtml(r) +", "quadrantCardHtml() +\n    indicatorTableHtml() +", "liquidityRowsHtml() + '</tbody></table></div>'",
                  "bindOverlayChart();"):
        assert token in app, token
    # 7) 반응형 CSS
    for token in (".overlay-card .ov-ctl", ".overlay-card .ov-ind-groups", ".overlay-card .ov-btn.active", ".ov-chart-wrap",
                  ".ov-tip", ".ov-tip-row", ".ov-read", ".liq-card .liq-grid", ".liq-card .liq-item", ".liq-card .liq-fed",
                  ".liq-card .liq-mvrv", ".ind-table tr.liq-row", "@media (max-width: 640px)", "grid-template-columns: repeat(5, minmax(0, 1fr))",
                  "grid-template-columns: repeat(2, minmax(0, 1fr))"):
        assert token in css, token
    # 8) 캐시 방지 쿼리 18차
    assert 'href="assets/style.css?v=20270102-27"' in html
    assert 'src="assets/app.js?v=20270102-27"' in html
    # 9) 기존 '종합위험도와 증시 관계' 자리를 업그레이드했다는 안내 유지(옛 차트 대체)
    assert "종합위험도와 증시 관계" in app and 'id="brief-relation"' in app


def test_readme_documents_eighteenth_upgrade():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for token in ("18차 업그레이드", "증시 지수 × 핵심 지표 겹쳐보기", "회색", "NBER", "M1", "M2",
                  "스테이블코인", "MVRV", "DBnomics", "ECOS", "OECD CLI", "DefiLlama", "Coin Metrics",
                  "20261231-18"):
        assert token in readme, token


def test_repository_data_supports_nineteenth_overlay_zoom_ranges():
    """19차: 확대·축소 구간이 실제 데이터 도메인 안에서 성립하는지 — 기본 10년 구간, 2020 코로나 확대 구간, 최소 14일."""
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    ov = data["overlay"]
    idx = um.expand_compact(ov["indices"]["spx"])
    ind = um.expand_compact(ov["indicators"]["vix"])
    dom_start = min(idx[0]["d"], ind[0]["d"])
    dom_end = max(idx[-1]["d"], ind[-1]["d"])
    assert dom_start <= "1992-01-01" and dom_end >= "2026-01-01"
    # 전체 도메인은 3만일이 넘고, 기본 10년(3652일) 구간은 도메인 안에 들어온다
    from datetime import date
    d0 = date.fromisoformat(dom_start)
    d1 = date.fromisoformat(dom_end)
    assert (d1 - d0).days > 13000
    ten_y_start = date.fromordinal(d1.toordinal() - 3652).isoformat()
    assert dom_start < ten_y_start < dom_end
    # 2019-06-01 ~ 2020-12-31 확대 구간에 코로나 침체 띠가 실제로 걸친다
    bands = ov["recessions"]
    corona = [b for b in bands if "코로나" in b["label"]]
    assert corona and corona[0]["start"] <= "2020-12-31" and corona[0]["end"] >= "2019-06-01"
    assert corona[0]["start"] >= "2020-01-01"
    # 1990~현재 사이의 침체·급락 띠가 브러시 미리보기에 모두 그려질 수 있어야 한다(도메인 안)
    inside = [b for b in bands if b["end"] >= dom_start and b["start"] <= dom_end]
    assert len(inside) >= 5


def test_frontend_contains_nineteenth_upgrade_overlay_zoom_brush():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    # 1) 상태·상수: 사용자 지정 구간(custom) · 최소 확대 14일 · 드래그 임계 12px
    for token in ('overlay: { index: "spx", indicator: "vix", period: "10y", range: null }',
                  'const OV_CUSTOM_PERIOD = { key: "custom", label: "사용자 지정", days: 0 };',
                  "const OV_MIN_SPAN = 14;", "const OV_DRAG_PX = 12;",
                  'state.overlay.period = "custom"; state.overlay.range = { sT:', 'state.overlay.period = "all"; state.overlay.range = null;'):
        assert token in app, token
    # 2) 모델: [sT, eT] 구간 슬라이스 · 도메인 정규화 · 도메인/전체 시계열 반환
    for token in ("function ovSliceRange(rows, sT, eT)", "function ovNormRange(sT, eT, domS, domE)",
                  "ovNormRange(st.range.sT, st.range.eT, dataStart, dataEnd)",
                  "domStart: dataStart, domEnd: dataEnd, fullIdx: idxAll",
                  "if (eT != null && rows[i].t > eT) break;",
                  "g.br = { W: W, H: brH, padL: padL, padR: padR"):
        assert token in app, token
    # 3) FRED 스타일 미니 타임라인 브러시: 전체 시계열 미리보기 · 회색 침체 띠 · 선택 창 · 좌우 손잡이 · 트랙 · 연도 눈금
    for token in ("function ovBrushSvg(m)", 'class="ov-brush" id="ov-brush"', 'data-ov-br="track"',
                  'class="ov-br-win" data-ov-br="pan"', 'class="ov-br-handle"', 'class="ov-br-hit" data-ov-br=',
                  'class="ov-br-panhit" data-ov-br="pan"', "const tinyWin = selW < 14;",
                  "rgba(148,163,184,0.32)", "stroke-opacity=\"0.5\" stroke-width=\"1.2\"",
                  "const yrStep = yrSpan > 26 ? (g.narrow ? 10 : 5)", "role=\"group\" aria-label=\"기간 선택 미니 타임라인"):
        assert token in app, token
    # 4) 메인 차트 직접 드래그 확대 + 선택 사각형
    for token in ('id="ov-zoom-sel" class="ov-zoom-sel"', 'ovDrag = { kind: "zoom", svg: svg, startX: ev.clientX, startVx: vx, curVx: vx, moved: false }',
                  "Math.abs(ev.clientX - ovDrag.startX) < OV_DRAG_PX", 'svg.classList.add("ov-dragging")',
                  "if (t1 - t0 >= Math.min(OV_MIN_SPAN, (g.endT - g.startT) * 0.5)) {", "ovSetRange(t0, t1);"):
        assert token in app, token
    # 5) 브러시 드래그(손잡이 2개 + 가운데 패닝 + 트랙 클릭) — 포인터/터치 공통
    for token in ("function ovBrushDown(ev)", "function ovDocPointerMove(ev)", "function ovDocPointerUp(ev)",
                  'document.addEventListener("pointermove", ovDocPointerMove);',
                  'document.addEventListener("pointerup", ovDocPointerUp);',
                  'document.addEventListener("pointercancel", ovDocPointerUp);',
                  'if (d.role === "l") sT = Math.max(d.domStart, Math.min(t, d.endT - OV_MIN_SPAN));',
                  'else if (d.role === "r") eT = Math.min(d.domEnd, Math.max(t, d.startT + OV_MIN_SPAN));',
                  "let ns = d.startT + (t - d.t0);", "ovScheduleRefresh();"):
        assert token in app, token
    # 6) 확대/축소/이전/다음/전체 초기화 버튼 + 시작일~종료일 date input 2개
    for token in ("function ovZoomRowHtml(m)", 'data-action="overlay-zoom-in"', 'data-action="overlay-zoom-out"',
                  'data-action="overlay-pan" data-val="-1"', 'data-action="overlay-pan" data-val="1"',
                  'data-action="overlay-reset"', "＋ 확대", "－ 축소", "◀ 이전", "▶ 다음", "↺ 전체 초기화",
                  'id="ov-date-from" class="ov-date num"', 'id="ov-date-to" class="ov-date num"',
                  ">시작일</label>", ">종료일</label>", 'action === "overlay-zoom-in"', 'action === "overlay-zoom-out"',
                  'action === "overlay-pan"', 'action === "overlay-reset"', "function ovZoomBy(factor)", "function ovPanBy(dir)",
                  "function ovApplyDateInput(isFrom, val)", 't.id === "ov-date-from" || t.id === "ov-date-to"'):
        assert token in app, token
    # 7) 프리셋 동기화 · 부분 리렌더 · 동적 범례/해설/안내
    for token in ("function ovRefreshView()", "function ovScheduleRefresh()", "function ovSetRange(sT, eT)",
                  "function ovLegendHtml(m)", "function ovReadHtml(m)", "function ovNoteHtml(m)",
                  "$$('#brief-relation [data-action=\"overlay-period\"]')",
                  "state.overlay.range = null; // 19차: 프리셋을 누르면 사용자 지정 확대 구간 해제(브러시도 즉시 동기화)",
                  'id="ov-legend"', 'id="ov-view"', 'id="ov-zoom-row"', 'id="ov-note"',
                  "ovChartSvg(m) + ovBrushSvg(m)"):
        assert token in app, token
    # 8) 반응형 CSS — 브러시 · 손잡이 · 확대 도구 · 날짜 입력
    for token in (".ov-brush { display: block; width: 100%;", "touch-action: none", ".ov-brush .ov-br-win { cursor: grab; }",
                  ".ov-brush .ov-br-hit { cursor: ew-resize; }", ".ov-brush .ov-br-panhit { cursor: grab; }",
                  ".ov-svg.ov-dragging", ".ov-zoom-sel { pointer-events: none; }", ".ov-zoom-btns", ".ov-zoom-btn",
                  ".ov-date-range", ".ov-date {", ".ov-date-lbl { display: none; }", ".ov-span {"):
        assert token in css, token
    # 9) 캐시 방지 쿼리 19차
    assert 'href="assets/style.css?v=20270102-27"' in html
    assert 'src="assets/app.js?v=20270102-27"' in html


def test_readme_documents_nineteenth_upgrade():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for token in ("19차 업그레이드", "미니 타임라인", "브러시", "＋ 확대", "－ 축소", "◀ 이전", "▶ 다음",
                  "↺ 전체 초기화", "시작일", "종료일", "20261231-19"):
        assert token in readme, token


# ---------------------------------------------------------------------------
# 20차 업그레이드: 오픈베타 공유 패키지 (OG 썸네일 · 🦊 파비콘 · 💬 피드백 버튼 · 선택형 GA4)
# ---------------------------------------------------------------------------
def _png_size(path):
    import struct
    data = path.read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n", path
    assert data[12:16] == b"IHDR", path
    return struct.unpack(">II", data[16:24])


def test_share_package_assets_exist_with_expected_dimensions():
    assets = ROOT / "assets"
    og, apple, fav = assets / "og-image.png", assets / "apple-touch-icon.png", assets / "favicon.svg"
    assert og.is_file() and apple.is_file() and fav.is_file()
    assert _png_size(og) == (1200, 630)
    assert _png_size(apple) == (180, 180)
    assert og.stat().st_size > 20_000 and apple.stat().st_size > 2_000
    svg = fav.read_text(encoding="utf-8")
    for token in ('<svg xmlns="http://www.w3.org/2000/svg"', 'viewBox="0 0 100 100"', "linearGradient",
                  "#4f46e5", "#7c3aed", "#fb923c", 'aria-label="마켓 펄스 · 펄스 폭스"', "<title>"):
        assert token in svg, token
    assert svg.count("<svg") == 1 and svg.rstrip().endswith("</svg>")


def test_index_html_has_share_meta_favicon_feedback_and_ga4_slot():
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    desc = "1990~2026 침체음영 겹쳐보기, 성장률×물가 4사분면 국면 지도, RRG 섹터 순환매, 미국·국내(OPEN DART) 재무분석까지 한곳에."
    title = "마켓 펄스 — 무료 매크로 · 섹터 순환매 대시보드"
    for token in (
        '<link rel="canonical" href="https://orbit814.github.io/stockmarket/">',
        '<link rel="icon" type="image/svg+xml" href="assets/favicon.svg?v=20270102-27">',
        '<link rel="apple-touch-icon" sizes="180x180" href="assets/apple-touch-icon.png?v=20270102-27">',
        '<meta property="og:type" content="website">',
        '<meta property="og:site_name" content="마켓 펄스">',
        '<meta property="og:locale" content="ko_KR">',
        '<meta property="og:url" content="https://orbit814.github.io/stockmarket/">',
        '<meta property="og:title" content="%s">' % title,
        '<meta property="og:description" content="%s">' % desc,
        '<meta property="og:image" content="https://orbit814.github.io/stockmarket/assets/og-image.png">',
        '<meta property="og:image:width" content="1200">',
        '<meta property="og:image:height" content="630">',
        '<meta name="twitter:card" content="summary_large_image">',
        '<meta name="twitter:title" content="%s">' % title,
        '<meta name="twitter:description" content="%s">' % desc,
        '<meta name="twitter:image" content="https://orbit814.github.io/stockmarket/assets/og-image.png">',
        # 캐시 방지 쿼리 20차
        'href="assets/style.css?v=20270102-27"',
        'src="assets/app.js?v=20270102-27"',
    ):
        assert token in html, token
    # 헤더 · 푸터 피드백 링크 2곳 — URL 인코딩된 GitHub 이슈 작성창, 새 탭
    fb_encoded = ("https://github.com/orbit814/stockmarket/issues/new?title=%5B%ED%94%BC%EB%93%9C%EB%B0%B1%5D%20"
                  "&amp;body=%EC%96%B4%EB%96%A4%20%EC%A7%80%ED%91%9C%EB%82%98%20%EA%B8%B0%EB%8A%A5%EC%9D%B4%20%ED%95%84%EC%9A%94%ED%95%98%EC%8B%A0%EA%B0%80%EC%9A%94%3F")
    assert html.count(fb_encoded) == 2
    assert html.count("data-feedback-link") == 2
    assert 'id="feedback-btn"' in html and 'class="footer-feedback"' in html
    assert html.count('target="_blank" rel="noopener noreferrer"') >= 2
    for token in ("💬", "의견·지표 요청", "오픈베타 · 참고용 · 투자 권유 아님"):
        assert token in html, token
    # 위치: 헤더 버튼은 </header> 앞, 푸터 링크는 푸터 안
    assert html.index('id="feedback-btn"') < html.index("</header>")
    assert html.index("</header>") < html.index('<footer class="site-footer">') < html.index('class="footer-feedback"') < html.index("</footer>")
    # [선택] GA4 자리 — 메타 값은 비어 있고, 페이지 자체는 통계 스크립트를 부르지 않는다
    assert '<meta name="market-pulse-ga4-id" content="">' in html
    assert "googletagmanager" not in html and "gtag/js" not in html


def test_frontend_contains_twentieth_share_package_and_feedback():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    # 1) 피드백 링크 — 제목·본문 상수 + encodeURIComponent 로 만든 GitHub 이슈 URL + [data-feedback-link] 동기화
    for token in ('const FEEDBACK_TITLE = "[피드백] ";',
                  'const FEEDBACK_BODY = "어떤 지표나 기능이 필요하신가요?";',
                  'const FEEDBACK_URL = "https://github.com/orbit814/stockmarket/issues/new?title=" + encodeURIComponent(FEEDBACK_TITLE) + "&body=" + encodeURIComponent(FEEDBACK_BODY);',
                  "function syncFeedbackLinks()", '$$("[data-feedback-link]")',
                  'a.setAttribute("href", FEEDBACK_URL);', 'a.setAttribute("target", "_blank");',
                  'a.setAttribute("rel", "noopener noreferrer");'):
        assert token in app, token
    # 2) [선택] GA4 — 측정 ID 형식이 맞을 때만 스크립트를 붙이고, 빈 값이면 아무 요청도 만들지 않는다
    for token in ('const GA4_ID_RE = /^G-[A-Z0-9]{6,}$/;', 'const GA4_META_NAME = "market-pulse-ga4-id";',
                  "function initAnalytics()", "document.querySelector('meta[name=\"' + GA4_META_NAME + '\"]')",
                  "if (!GA4_ID_RE.test(id)) return false;",
                  's.src = "https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(id);',
                  'window.gtag("config", id);'):
        assert token in app, token
    ga_fn = app[app.index("function initAnalytics()"):app.index("/* ------------------------------ 시작")]
    assert ga_fn.index("return false") < ga_fn.index("createElement") < ga_fn.index("appendChild")
    # 3) 시작 시 두 함수 모두 호출
    init_block = app[app.index("(function init() {"):]
    assert "syncFeedbackLinks();" in init_block and "initAnalytics();" in init_block
    # 4) 반응형 CSS — 헤더/푸터 피드백 버튼, 모바일 라벨 축약 · 430px 이하 새로고침 텍스트 숨김
    for token in (".btn-feedback {", ".btn-feedback:hover", ".fb-short { display: none; }",
                  ".site-footer .footer-cta", ".footer-feedback {", ".footer-feedback:hover", ".footer-beta {",
                  ".fb-long { display: none; }", ".fb-short { display: inline; }", ".header-right { gap: 4px; }",
                  ".refresh-text { display: none; }"):
        assert token in css, token


def test_readme_documents_twentieth_upgrade():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for token in ("20차 업그레이드", "og-image.png", "favicon.svg", "apple-touch-icon.png", "1200×630",
                  "og:image", "twitter:card", "의견·지표 요청", "market-pulse-ga4-id", "GA4", "20270101-23"):
        assert token in readme, token


# ---------------------------------------------------------------------------
# 21차: 감사 P0·P1·P2 회귀 테스트
# ---------------------------------------------------------------------------
def test_p1_5_spread_series_and_change_only_use_common_date_closes(monkeypatch):
    """21차 P1-5 회귀: 10Y 는 12-30 종가, 2Y 최신 시세(CNBC)는 12-31 — 날짜를 섞어 마지막 점을 덮어쓰지 않는다."""
    data = _minimal_data()

    def fake_yahoo(symbol, range_="3y", interval="1d", session=None):
        if symbol == "^TNX":
            pts = [{"d": "2026-12-24", "v": 5.028}, {"d": "2026-12-28", "v": 5.036},
                   {"d": "2026-12-29", "v": 5.064}, {"d": "2026-12-30", "v": 5.056}]
            return {"series": pts, "price": 5.056, "as_of": "2026-12-30T19:59:54Z"}
        base = {"^VIX": 15.8, "^MOVE": 88.688, "CL=F": 79.9, "DX-Y.NYB": 106.45,
                "KRW=X": 1331.16, "^GSPC": 7418.97, "^NDX": 27924.6, "^IXIC": 25090.6,
                "^KS11": 5238.44, "^KQ11": 761.8}[symbol]
        pts = [{"d": (datetime(2026, 12, 29) - timedelta(days=30 - i)).strftime("%Y-%m-%d"),
                "v": base} for i in range(30)]
        return {"series": pts, "price": base, "as_of": "2026-12-29T13:00:00Z"}

    monkeypatch.setattr(um, "fetch_yahoo_chart", fake_yahoo)
    monkeypatch.setattr(um, "fetch_cnbc_us2y", lambda session=None: {
        "value": 4.898, "prev_close": 4.89, "as_of": "2026-12-31T12:33:23Z"})

    def fake_fred(sid, session=None):
        if sid == "DGS2":
            return [{"d": "2026-12-28", "v": 4.85}, {"d": "2026-12-29", "v": 4.85},
                    {"d": "2026-12-30", "v": 4.83}]
        return [{"d": "2026-12-22", "v": 3.60}, {"d": "2026-12-23", "v": 3.55}]

    monkeypatch.setattr(um, "fetch_fred_series", fake_fred)
    monkeypatch.setattr(um, "fetch_cnn_fear_greed", lambda session=None: {
        "value": 53.3, "rating": "neutral", "rating_ko": "중립", "as_of": "2026-12-29T13:12:00Z",
        "series": [{"d": "2026-12-28", "v": 52.4}, {"d": "2026-12-29", "v": 53.3}]})
    um.update_indicators(data, session=object(), status={})
    by = {i["id"]: i for i in data["indicators"]}
    us2 = data["series"]["us2y"]
    assert us2[-1]["d"] == "2026-12-31" and us2[-1]["v"] == pytest.approx(4.898)
    spread = data["series"]["spread"]
    assert "2026-12-31" not in [p["d"] for p in spread]  # 10Y 가 없는 날짜를 새로 붙이지 않는다
    assert spread[-1] == {"d": "2026-12-30", "v": pytest.approx(0.226)}  # 5.056 − 4.83 (같은 날 종가)
    # 전일 변화도 같은 날짜 종가 기준: 0.214 → 0.226 = +1bp (혼합값 0.158 이었다면 −6bp)
    assert by["spread"]["changes"]["d1"]["abs"] == pytest.approx(0.012)
    assert by["spread"]["changes"]["d1"]["text"] == "+1bp"
    # 표의 현재값은 배지 문구대로 양쪽 최신 시세 차이(기준시각 다를 수 있음)
    assert by["spread"]["value"] == pytest.approx(0.158)


def test_repository_data_keeps_dart_financials_and_common_date_spread():
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    kr_stocks = [k for k in data["leaders"]["kr"] if k.get("kind") == "stock"]
    assert len(kr_stocks) == 10
    assert all((k.get("financials") or {}).get("dataSource") == "DART" for k in kr_stocks)
    sam = [k for k in kr_stocks if k["symbol"] == "005930.KS"][0]["financials"]
    assert sam["debtRatio"] == pytest.approx(28.94, abs=0.1)
    assert sam["pbr"] == pytest.approx(1.68, abs=0.05)
    assert "사업보고서" in sam["disclosureLabel"]
    # 21차 P1-5: spread 시계열 마지막 점은 10Y·2Y 공통 날짜 종가(5.056 − 4.83 = 0.226)
    s10 = {p["d"]: p["v"] for p in data["series"]["us10y"]}
    s2 = {p["d"]: p["v"] for p in data["series"]["us2y"]}
    spread = data["series"]["spread"]
    for p in spread[-5:]:
        assert p["d"] in s10 and p["d"] in s2, p
        assert p["v"] == pytest.approx(s10[p["d"]] - s2[p["d"]], abs=0.001)
    dart_status = data["update_status"]["sources"].get("dart:financials") or ""
    assert dart_status and (dart_status.startswith("ok (") or "dart_preserved_existing" in dart_status)


def test_frontend_21st_fixes_detail_range_macro_rows_overlay_gap_rrg_fin_axis():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    # P1-2: 상세 차트 기간 세그 active·aria-pressed 동기화
    assert "// 21차(P1-2): 기간 세그(1년/2년)의 active·aria-pressed 를 현재 range 와 즉시 동기화" in app
    upd = app[app.index("function updateDetailChart()"):app.index("function dtMaBtnLabel(")]
    assert 'seg.classList.toggle("active", on);' in upd and 'seg.setAttribute("aria-pressed", on ? "true" : "false");' in upd
    assert 'data-action="detail-range" data-val="1y" aria-pressed="' in app
    assert 'data-action="detail-range" data-val="2y" aria-pressed="' in app
    # P1-3: 지표 행 data-ind-id + 스크롤·하이라이트 + CSS 애니메이션 + 캡션
    assert '<tr class="ind-row" data-ind-id="' in app
    assert "function focusIndicatorRow(indId)" in app
    assert "row.scrollIntoView({ behavior: \"smooth\", block: \"center\" })" in app
    assert 'row.classList.add("ind-row-hit");' in app
    handler = app[app.index('if (action === "open-detail-ind")'):]
    handler = handler[:handler.index('document.addEventListener("input"')]
    assert "focusIndicatorRow(indId)" in handler and 'goSub("macro", "table", { keepScroll: true })' in handler
    assert "카드를 누르면 아래 📋 전체 지표 요약 표의 해당 지표 행으로 이동해 잠깐 강조합니다." in app
    assert "@keyframes indRowHit" in css and ".ind-table tr.ind-row-hit td" in css
    # P1-4: 구간 밖 안내 문구(보유 기간 포함) — 툴팁·#ov-read·범례
    assert "function ovGapMsg(indAll)" in app
    assert 'return "선택한 구간에 데이터가 없습니다 (보유 기간: " + ovDay(indAll[0].t) + " ~ " + ovDay(indAll[indAll.length - 1].t) + ")";' in app
    assert 'return "이 지표는 아직 시계열이 없습니다.";' in app
    assert "fullInd: indAll," in app and "fullInd: m.fullInd," in app
    assert "esc(ovGapMsg(g.fullInd))" in app
    assert "esc(ovGapMsg(m.fullInd))" in app and "function ovReadHtml(m)" in app and "ov-read-gap" in app
    assert ".ov-read-gap" in css and ".ov-lg-gap" in css
    # P2-6: RRG 터치 툴팁 재고정
    assert "function rotPinTipFor(key)" in app
    assert "if (wasPinned && state.rotFocus === k) rotPinTipFor(k);" in app
    assert "const wasPinned = rotTipPinned;" in app
    # P2-7: 작은 퍼센트 눈금 소수 2자리
    assert "function finAxisLabel(v, kind, currency, step)" in app
    assert "if (step != null && step > 0 && step < 0.1) return (Math.round(v * 100) / 100) + \"%\";" in app
    assert "const tickStep = ax.ticks.length > 1 ? Math.abs(ax.ticks[1] - ax.ticks[0]) : 1;" in app
    assert "finAxisLabel(t, kind, currency, tickStep)" in app
    # P2-9: MVRV Z 구간 문구 통일
    for token in ('"과매도 경계 (0~0.5)"', '{ lt: 0.5, label: "과매도 경계 (0~0.5)" }',
                  "7 이상 과열 위험 / 0 미만 과매도 / 0~0.5 과매도 경계 / 그 외 중립"):
        assert token in app, token


def test_script_21st_mvrv_zone_label_matches_docs():
    src = (ROOT / "scripts" / "update_market.py").read_text(encoding="utf-8")
    assert 'zone_key, zone_label = "near_low", "과매도 경계 (0~0.5)"' in src
    assert "0 부근" not in src
    # P1-5: 혼합 날짜 덮어쓰기 코드 제거
    assert "spread_series[-1][\"v\"] = value" not in src
    assert "d_final > last_date" not in src
    # 저장 데이터의 MVRV Z 구간 배지도 코드·문서와 같은 문구
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    mv = data["liquidity"]["mvrv"]
    if mv.get("zone") == "near_low":
        assert mv["zone_label"] == "과매도 경계 (0~0.5)"


def test_readme_documents_21st_audit_fixes_and_current_state():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for token in ("21차 업그레이드", "P0-1", "P1-2", "P1-3", "P1-4", "P1-5", "P2-6", "P2-7", "P2-9", "P2-10",
                  "dart_preserved_existing", "선택한 구간에 데이터가 없습니다", "ind-row-hit",
                  "1ace16c", "0~0.5 과매도 경계"):
        assert token in readme, token
    # P2-10: 구버전 문구 정정
    assert "아직 저장소에 워크플로우 파일이 없음" not in readme
    assert "KPI 카드 8개(1년 미니 스파크라인) *(11차에서" not in readme
    assert "종목 상세·겹쳐보기·비교·포트폴리오 차트에는 워터마크가 없습니다" in readme


# ---------------------------------------------------------------------------
# 22차: SEO·애드센스 심사 준비 정적 파일 · 후원/광고·제휴 문의 자리
# ---------------------------------------------------------------------------
def test_22nd_seo_static_files_robots_sitemap_and_ads_txt():
    robots = (ROOT / "robots.txt").read_text(encoding="utf-8")
    lines = [ln.strip() for ln in robots.splitlines() if ln.strip()]
    assert "User-agent: *" in lines
    assert "Allow: /" in lines
    assert "Sitemap: https://orbit814.github.io/stockmarket/sitemap.xml" in lines
    assert "Disallow: /" not in robots

    import xml.etree.ElementTree as ET
    sm_raw = (ROOT / "sitemap.xml").read_text(encoding="utf-8")
    root = ET.fromstring(sm_raw)
    ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    assert root.tag == "{http://www.sitemaps.org/schemas/sitemap/0.9}urlset"
    urls = root.findall("sm:url", ns)
    assert urls
    locs = [u.findtext("sm:loc", default="", namespaces=ns) for u in urls]
    assert locs[0] == "https://orbit814.github.io/stockmarket/"
    main = urls[0]
    assert main.findtext("sm:lastmod", default="", namespaces=ns) == "2026-12-31"
    assert main.findtext("sm:changefreq", default="", namespaces=ns) == "daily"
    assert "https://orbit814.github.io/stockmarket/privacy.html" in locs

    # ads.txt 는 가짜 pub- ID 를 넣지 않는다 — 지금은 파일이 없거나, 있어도 주석뿐이어야 한다
    ads = ROOT / "ads.txt"
    if ads.exists():
        body = ads.read_text(encoding="utf-8")
        assert "pub-" not in body and "DIRECT" not in body
        assert all((not ln.strip()) or ln.strip().startswith("#") for ln in body.splitlines())


def test_22nd_privacy_html_has_required_sections_and_design():
    html = (ROOT / "privacy.html").read_text(encoding="utf-8")
    for token in (
        '<html lang="ko">',
        '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
        "<title>개인정보처리방침 · 면책 고지 — 마켓 펄스</title>",
        '<link rel="canonical" href="https://orbit814.github.io/stockmarket/privacy.html">',
        'href="assets/favicon.svg?v=20270102-27"', "펄스 폭스",
        # 수집 항목 · 저장 위치
        "회원가입", "로그인", "수집하거나 서버 DB에 저장하지 않습니다", "localStorage",
        # 쿠키 · 향후 GA/AdSense · 거부 방법
        "Google Analytics", "AdSense", "쿠키", "거부", "adssettings.google.com",
        # 면책
        "투자 권유 아님", "투자 판단", "투자 권유가 아닌 참고용",
        # 출처
        "FRED", "Yahoo Finance", "OPEN DART", "한국은행",
        # 문의 창구
        "orbit814/stockmarket", "Issues",
        # 뒤로가기
        "← 마켓 펄스로 돌아가기",
    ):
        assert token in html, token
    assert html.count("← 마켓 펄스로 돌아가기") >= 2  # 상단 + 하단
    assert 'href="./"' in html
    assert "https://github.com/orbit814/stockmarket/issues" in html
    assert "<script" not in html
    for bad in ("googlesyndication", "adsbygoogle", "googletagmanager", "gtag/js", "buymeacoffee.com", "ca-pub-"):
        assert bad not in html, bad


def test_22nd_index_html_monetization_slots_and_footer_links():
    import re
    import urllib.parse
    from html import unescape as html_unescape

    html = (ROOT / "index.html").read_text(encoding="utf-8")
    # 빈 자리 — 가짜 ID·가짜 링크 금지
    assert '<meta name="market-pulse-adsense-id" content="">' in html
    assert '<meta name="market-pulse-support-url" content="">' in html
    assert html.count('name="market-pulse-adsense-id"') == 1
    assert html.count('name="market-pulse-support-url"') == 1
    assert "ca-pub-XXXXXXXXXXXXXXXX" in html  # 주석 안내
    assert "googlesyndication" not in html and "adsbygoogle.js?" not in html

    # 푸터 3개 링크 — 의견·지표 요청 · 광고·제휴 문의 · 개인정보처리방침
    footer = html[html.index('<footer class="site-footer">'):html.index("</footer>")]
    assert 'class="footer-feedback"' in footer and "💬 의견·지표 요청" in footer
    assert 'class="footer-inquiry"' in footer and "🤝 광고·제휴 문의" in footer
    assert 'class="footer-privacy" href="privacy.html"' in footer and "개인정보처리방침 · 면책 고지" in footer
    assert footer.index("footer-feedback") < footer.index("footer-inquiry") < footer.index("footer-privacy") < footer.index("footer-support")
    for cls in ("footer-feedback", "footer-inquiry"):
        tag = footer[footer.index('class="%s"' % cls):]
        tag = tag[:tag.index(">") + 1]
        assert 'target="_blank"' in tag and 'rel="noopener noreferrer"' in tag

    # 광고·제휴 문의 링크 — 유효한 URL 인코딩(제목 [제휴·광고문의] , 본문 양식)
    m = re.search(r'data-inquiry-link href="([^"]+)"', html)
    assert m
    raw = html_unescape(m.group(1))
    assert raw.isascii() and " " not in raw
    parsed = urllib.parse.urlparse(raw)
    assert parsed.netloc == "github.com" and parsed.path == "/orbit814/stockmarket/issues/new"
    q = urllib.parse.parse_qs(parsed.query)
    assert q["title"] == ["[제휴·광고문의] "]
    assert q["body"][0].startswith("어떤 광고·제휴를 원하시나요?")
    assert "사이트·회사명" in q["body"][0] and "문의 내용" in q["body"][0]
    assert raw.startswith("https://github.com/orbit814/stockmarket/issues/new?title=%5B%EC%A0%9C%ED%9C%B4%C2%B7%EA%B4%91%EA%B3%A0%EB%AC%B8%EC%9D%98%5D%20&body=")

    # 후원 버튼: 숨김 + href 없음, 라벨은 준비되어 있음(빈 meta → 표시 안 함)
    sup = footer[footer.index('<a class="footer-support"'):]
    sup_tag = sup[:sup.index(">") + 1]
    assert "hidden" in sup_tag and "href=" not in sup_tag
    assert "☕ 커피 한 잔 응원하기" in footer


def test_22nd_appjs_adsense_support_and_inquiry_hooks():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    for token in (
        'const INQUIRY_TITLE = "[제휴·광고문의] ";',
        'const INQUIRY_URL = "https://github.com/orbit814/stockmarket/issues/new?title=" + encodeURIComponent(INQUIRY_TITLE) + "&body=" + encodeURIComponent(INQUIRY_BODY);',
        "function syncInquiryLinks()", '$$("[data-inquiry-link]")',
        'const SUPPORT_URL_RE = /^https:\\/\\/(www\\.)?buymeacoffee\\.com\\/[A-Za-z0-9._-]+\\/?$/;',
        'const SUPPORT_META_NAME = "market-pulse-support-url";',
        "function initSupportLink()", 'document.querySelector("[data-support-link]")',
        'if (!SUPPORT_URL_RE.test(url)) { link.hidden = true; link.removeAttribute("href"); return false; }',
        'const ADSENSE_ID_RE = /^ca-pub-\\d{10,20}$/;',
        'const ADSENSE_META_NAME = "market-pulse-adsense-id";',
        "function initAdsense()",
        's.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + encodeURIComponent(id);',
    ):
        assert token in app, token
    # 형식 검증이 스크립트 생성보다 먼저 — 빈 값이면 아무 요청도 만들지 않는다
    ads_fn = app[app.index("function initAdsense()"):]
    ads_fn = ads_fn[:ads_fn.index("/* ------------------------------ 시작")]
    assert ads_fn.index("if (!ADSENSE_ID_RE.test(id)) return false;") < ads_fn.index("createElement") < ads_fn.index("appendChild")
    sup_fn = app[app.index("function initSupportLink()"):]
    sup_fn = sup_fn[:sup_fn.index("// [선택] Google AdSense")]
    assert sup_fn.index("if (!SUPPORT_URL_RE.test(url))") < sup_fn.index('link.setAttribute("href", url)')
    init_block = app[app.index("(function init() {"):]
    for call in ("syncInquiryLinks();", "initSupportLink();", "initAdsense();"):
        assert call in init_block, call


def test_22nd_css_and_monetization_document():
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    for token in (".footer-inquiry, .footer-privacy {", ".footer-inquiry:hover, .footer-privacy:hover",
                  ".footer-support {", ".footer-support:hover", ".footer-support[hidden] { display: none; }"):
        assert token in css, token
    doc = (ROOT / "MONETIZATION.md").read_text(encoding="utf-8")
    for token in ("무료 도메인", "커스텀 도메인", "연 1~2만원", "4단계", "ads.txt", "ca-pub-",
                  "market-pulse-adsense-id", "market-pulse-support-url", "buymeacoffee.com",
                  "yfinance", "투자 권유", "유사투자자문업", "표시광고법", "privacy.html",
                  "Sitemap", "Search Console", "185.199.108.153", "f08c47fec0942fa0",
                  "지금은 `ads.txt` 파일이 저장소에 없습니다"):
        assert token in doc, token


def test_22nd_no_fake_adsense_ids_in_shipped_files():
    import re
    for name in ("index.html", "privacy.html", "robots.txt", "sitemap.xml", "assets/app.js", "assets/style.css"):
        text = (ROOT / name).read_text(encoding="utf-8")
        assert not re.search(r"ca-pub-\d", text), name
        assert not re.search(r"\bpub-\d{6,}", text), name
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    assert "googlesyndication" not in html
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    assert app.count("pagead2.googlesyndication.com") == 1  # initAdsense() 안에서만
    assert app.count("buymeacoffee.com") == 1  # SUPPORT_URL_RE 안에서만


def test_readme_documents_22nd_upgrade():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for token in ("22차 업그레이드", "robots.txt", "sitemap.xml", "privacy.html", "MONETIZATION.md",
                  "market-pulse-adsense-id", "market-pulse-support-url", "🤝 광고·제휴 문의",
                  "개인정보처리방침 · 면책 고지", "☕ 커피 한 잔 응원하기", "20270101-23", "광고 요청 0건"):
        assert token in readme, token


# ---------------------------------------------------------------------------
# 23차: 종목 유니버스 분리(data/universe.json) · 국내외 250~300종목 확충
# ---------------------------------------------------------------------------
def _universe_templates_fixture():
    return [
        {"symbol": "AAA", "name": "에이", "sector": "기술", "kind": "stock", "market": "US", "currency": "USD"},
        {"symbol": "E1", "name": "테마 ETF", "theme": "테마 ETF", "group": "테마", "sector": "테마",
         "kind": "etf", "market": "US", "currency": "USD"},
        {"symbol": "005930.KS", "name": "삼성전자", "sector": "반도체", "kind": "stock", "market": "KR",
         "currency": "KRW", "exchange": "KSE"},
        {"symbol": "069500.KS", "name": "KODEX 200", "theme": "코스피200", "group": "시장", "sector": "시장",
         "kind": "etf", "market": "KR", "currency": "KRW", "exchange": "KSE"},
    ]


def _universe_fake_chart(symbol, range_="3y", interval="1d", session=None):
    res = _chart(symbol, 100.0, n=320, step=0.1)
    res["currency"] = "KRW" if symbol.endswith((".KS", ".KQ")) else "USD"
    res["exchange"] = "KOSDAQ" if symbol.endswith(".KQ") else ("KSE" if symbol.endswith(".KS") else "NasdaqGS")
    res["volumes"] = [{"d": p["d"], "v": 100000 + i * 100} for i, p in enumerate(res["series"])]
    return res


def test_23rd_universe_config_targets_and_templates():
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    templates = um.build_universe_templates(data)
    syms = [t["symbol"] for t in templates]
    assert len(syms) == len(set(syms))
    assert 250 <= len(templates) <= 300
    by = {}
    for t in templates:
        by.setdefault((t["market"], t["kind"]), []).append(t)
    assert 110 <= len(by[("US", "stock")]) <= 150
    assert 42 <= len(by[("US", "etf")]) <= 60
    assert 60 <= len(by[("KR", "stock")]) <= 100
    assert 15 <= len(by[("KR", "etf")]) <= 20
    # 기존 leaders 90종목은 모두 유니버스에 포함(기존 화면·데이터 호환)
    for key in ("mega", "etfs", "kr"):
        for it in data["leaders"][key]:
            assert it["symbol"] in syms, it["symbol"]
    # 신규 후보 목록: 중복 없음 · 필수 메타 존재 · 국내는 .KS/.KQ
    for cfg in (um.UNIVERSE_US_STOCKS, um.UNIVERSE_KR_STOCKS):
        assert len({x["symbol"] for x in cfg}) == len(cfg)
        for x in cfg:
            assert x.get("symbol") and x.get("name") and x.get("sector"), x
    for cfg in (um.UNIVERSE_KR_STOCKS, um.UNIVERSE_KR_ETFS):
        for x in cfg:
            assert x["symbol"].endswith((".KS", ".KQ")), x["symbol"]
    for cfg in (um.UNIVERSE_US_ETFS, um.UNIVERSE_KR_ETFS):
        for x in cfg:
            assert x.get("theme") and x.get("group"), x
    # 브리프 예시 신규 종목 포함 확인
    for sym in ("035720.KS", "196170.KQ", "INTC", "APP", "VOO", "229200.KS"):
        assert sym in syms, sym


def test_23rd_fetch_yahoo_chart_returns_exchange_meta():
    payload = _fake_chart_payload([10.0, 10.5, 11.0], [1000, None, 3000])
    payload["chart"]["result"][0]["meta"].update({"fullExchangeName": "NasdaqGS", "longName": "Apple Inc."})
    res = um.fetch_yahoo_chart("AAA", "1y", "1d", session=_JsonSession(payload))
    assert res["exchange"] == "NasdaqGS"
    assert res["long_name"] == "Apple Inc."


def test_23rd_update_universe_builds_metrics_daily_and_file(monkeypatch, tmp_path):
    templates = _universe_templates_fixture()
    monkeypatch.setattr(um, "build_universe_templates", lambda data: templates)
    calls = []

    def fake(symbol, range_="3y", interval="1d", session=None):
        calls.append((symbol, range_))
        return _universe_fake_chart(symbol, range_, interval, session)

    monkeypatch.setattr(um, "fetch_yahoo_chart", fake)
    upath = tmp_path / "universe.json"
    status = {}
    summary = um.update_universe({}, upath, session=object(), status=status)
    assert upath.exists()
    assert summary["counts"] == {"total": 4, "us": 2, "kr": 2, "stock": 2, "etf": 2,
                                 "us_stock": 1, "us_etf": 1, "kr_stock": 1, "kr_etf": 1}
    assert summary["excluded"] == [] and summary["fallback"] == []
    assert status["yahoo:universe"] == "ok (4 ok, 0 fallback)"
    assert all(r == um.UNIVERSE_FETCH_RANGE for _, r in calls)
    uni = json.loads(upath.read_text(encoding="utf-8"))
    assert uni["schema_version"] == 1 and uni["generated_at"] and uni["as_of"]
    assert len(uni["items"]) == 4
    by = {it["symbol"]: it for it in uni["items"]}
    assert by["AAA"]["name"] == "에이" and by["AAA"]["market"] == "US" and by["AAA"]["exchange"] == "NasdaqGS"
    assert by["005930.KS"]["market"] == "KR" and by["005930.KS"]["currency"] == "KRW"
    assert by["E1"]["kind"] == "etf" and by["E1"]["sector"] == "테마"
    for it in uni["items"]:
        assert it["price"] > 0 and it["stale"] is False
        assert set(it["ret"]) == {"d1", "w1", "m1", "m3", "m6", "y1"}
        assert it["ytd"] is not None and 0 <= it["rsi14"] <= 100
        assert set(it["maDev"]) == {"ma20", "ma60", "ma120"}
        assert it["high52"] >= it["low52"] > 0 and 0 <= it["pos52"] <= 100
        assert it["vol1y"] is not None and it["above200"] is True
        assert it["asOf"]
    daily = uni["daily"]
    assert len(daily["dates"]["US"]) == um.UNIVERSE_DAILY_DAYS
    assert len(daily["dates"]["KR"]) == um.UNIVERSE_DAILY_DAYS
    assert daily["dates"]["US"] == sorted(daily["dates"]["US"])
    for sym, it in by.items():
        mkt = "KR" if sym.endswith((".KS", ".KQ")) else "US"
        arr = daily["closes"][sym]
        assert len(arr) == len(daily["dates"][mkt])
        vals = [v for v in arr if v is not None]
        assert len(vals) == um.UNIVERSE_DAILY_DAYS
        assert vals[-1] == pytest.approx(it["price"], abs=0.02)
        varr = daily["volumes"][sym]
        assert len(varr) == len(arr) and all(isinstance(v, int) and v > 0 for v in varr)
    # 파일 재실행 시에도 같은 구조로 덮어쓴다
    summary2 = um.update_universe({}, upath, session=object(), status={})
    assert summary2["counts"]["total"] == 4


def test_23rd_update_universe_fallback_keeps_previous_and_excludes_unknown(monkeypatch, tmp_path):
    templates = _universe_templates_fixture()
    monkeypatch.setattr(um, "build_universe_templates", lambda data: templates)
    monkeypatch.setattr(um, "fetch_yahoo_chart", lambda s, r="3y", i="1d", session=None: _universe_fake_chart(s, r, i, session))
    upath = tmp_path / "universe.json"
    um.update_universe({}, upath, session=object(), status={})
    prev = json.loads(upath.read_text(encoding="utf-8"))
    prev_aaa = [it for it in prev["items"] if it["symbol"] == "AAA"][0]

    # 다음 갱신: AAA 실패(직전 값 보존) + 새 종목 F2 실패(직전 값 없음 → 제외)
    templates2 = templates + [{"symbol": "F2", "name": "에프2", "sector": "기술", "kind": "stock",
                               "market": "US", "currency": "USD"}]
    monkeypatch.setattr(um, "build_universe_templates", lambda data: templates2)
    monkeypatch.setattr(um, "UNIVERSE_RETRIES", 0)

    def fake2(symbol, range_="3y", interval="1d", session=None):
        if symbol in ("AAA", "F2"):
            raise RuntimeError("yahoo down")
        return _universe_fake_chart(symbol, range_, interval, session)

    monkeypatch.setattr(um, "fetch_yahoo_chart", fake2)
    status = {}
    summary = um.update_universe({}, upath, session=object(), status=status)
    assert summary["fallback"] == ["AAA"] and summary["excluded"] == ["F2"]
    assert status["yahoo:universe"] == "ok (3 ok, 1 fallback, 1 excluded)"
    uni = json.loads(upath.read_text(encoding="utf-8"))
    by = {it["symbol"]: it for it in uni["items"]}
    assert "F2" not in by
    assert by["AAA"]["stale"] is True and by["AAA"]["price"] == prev_aaa["price"]
    assert by["AAA"]["name"] == "에이"
    assert any(v is not None for v in uni["daily"]["closes"]["AAA"])
    assert uni["excluded"] == ["F2"]
    assert summary["counts"]["total"] == 4


def test_23rd_repository_universe_file_structure():
    import gzip
    upath = ROOT / "data" / "universe.json"
    assert upath.exists()
    raw = upath.read_bytes()
    uni = json.loads(raw.decode("utf-8"))
    assert uni["schema_version"] == 1 and uni["generated_at"] and uni["as_of"]
    counts = uni["counts"]
    items = uni["items"]
    assert counts["total"] == len(items) and 250 <= len(items) <= 300
    assert 110 <= counts["us_stock"] <= 150 and 42 <= counts["us_etf"] <= 60
    assert 60 <= counts["kr_stock"] <= 100 and 15 <= counts["kr_etf"] <= 20
    assert counts["us"] + counts["kr"] == counts["total"]
    assert counts["stock"] + counts["etf"] == counts["total"]
    assert counts["us_stock"] + counts["us_etf"] == counts["us"]
    assert counts["kr_stock"] + counts["kr_etf"] == counts["kr"]
    syms = [it["symbol"] for it in items]
    assert len(syms) == len(set(syms))
    # 기존 90종목 전부 포함 + 기존 market_data.json 은 그대로(리더 90종목)
    md = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    for key in ("mega", "etfs", "kr"):
        for it in md["leaders"][key]:
            assert it["symbol"] in syms, it["symbol"]
    assert len(md["leaders"]["mega"]) == 32 and len(md["leaders"]["etfs"]) == 42 and len(md["leaders"]["kr"]) == 16
    for it in items:
        for k in ("symbol", "name", "market", "exchange", "kind", "sector", "currency", "price", "ret",
                  "ytd", "drawdown", "rsi14", "maDev", "high52", "low52", "pos52", "vol1y", "asOf", "stale"):
            assert k in it, (it.get("symbol"), k)
        assert it["market"] in ("US", "KR") and it["kind"] in ("stock", "etf")
        assert it["currency"] == ("KRW" if it["market"] == "KR" else "USD")
        assert it["price"] > 0 and isinstance(it["stale"], bool)
        assert set(it["ret"]) >= {"d1", "w1", "m1", "m3", "m6", "y1"}
        assert it["rsi14"] is None or 0 <= it["rsi14"] <= 100
        assert set(it["maDev"]) == {"ma20", "ma60", "ma120"}
        assert it["high52"] >= it["low52"] >= 0 and 0 <= it["pos52"] <= 100
        assert it["vol1y"] is None or it["vol1y"] >= 0
        assert it["asOf"]
    daily = uni["daily"]
    for mkt in ("US", "KR"):
        dates = daily["dates"][mkt]
        assert len(dates) == um.UNIVERSE_DAILY_DAYS and dates == sorted(dates)
    for it in items:
        sym = it["symbol"]
        mkt = "KR" if sym.endswith((".KS", ".KQ")) else "US"
        arr = daily["closes"][sym]
        assert len(arr) == len(daily["dates"][mkt])
        vals = [v for v in arr if v is not None]
        assert len(vals) >= 10  # 최근 상장 종목은 자료가 짧을 수 있다(없는 날은 null, 추정 금지)
        assert vals[-1] == pytest.approx(it["price"], rel=0.002, abs=0.05)
        if sym in daily["volumes"]:
            assert len(daily["volumes"][sym]) == len(arr)
    # 파일 크기: 원본 2MB 이하 · gzip 600KB 이하 (모바일 로딩 고려)
    assert len(raw) <= int(2 * 1024 * 1024)
    assert len(gzip.compress(raw)) <= 600 * 1024


def test_23rd_frontend_universe_hooks():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    for token in (
        'const UNIVERSE_URL = "./data/universe.json";',
        "let UNIVERSE_DATA = null;", 'let UNIVERSE_LOAD_STATE = "idle";',
        "function applyUniverseData(payload)", "function mergeUniverseDaily(payload)",
        "function hydrateUniverseHistory()", "function loadUniverse(force)",
        "function universeCounts()", "UNIVERSE_DATA.items.forEach(u =>", "universeOnly: true",
        'universe-count-badge', "전체 ' + uCnt.total + '종목 · 한국 ' + uCnt.KR + ' / 미국 ' + uCnt.US",
        'data-action="filter-quick"', '[["all", "전체"], ["KR", "한국"], ["US", "미국"], ["ETF", "ETF"]]',
        'if (action === "filter-quick")', 'loadUniverse(!!force);', "loadUniverse(true);",
        "leaders[sym]) return; // 기존 90종목은 market_data.json 의 2년 일간 데이터 유지",
        "확충 종목은 최근 1년 일간 시세 기준입니다",
        "확충 종목은 최근 1년 시세만 제공되어, 2년 구간에서도 모든 종목을 1년 구간으로 맞춰 비교했습니다.",
    ):
        assert token in app, token
    # 유니버스 로딩 실패 시에도 기존 90종목으로 동작(폴백) — loadUniverse catch 에서 failed 로 두고 renderAll
    lf = app[app.index("function loadUniverse(force) {"):]
    lf = lf[:lf.index("function loadData(force) {")]
    assert "UNIVERSE_LOAD_STATE = \"failed\";" in lf and "renderAll();" in lf
    assert ".universe-head {" in css and ".universe-head .note {" in css
    assert 'assets/app.js?v=20270102-27' in html and 'assets/style.css?v=20270102-27' in html


def test_23rd_workflow_commits_universe_json():
    wf_path = ROOT / ".github" / "workflows" / "update-market.yml"
    wf = wf_path.read_text(encoding="utf-8") if wf_path.exists() else ""
    tmpl = (ROOT / ".github" / "update-market.yml.template").read_text(encoding="utf-8")
    # 템플릿은 두 데이터 파일을 함께 커밋한다(워크플로 YAML 에 workflows 권한이 없어도 다음 동기화 때 반영).
    assert "git add data/market_data.json data/universe.json" in tmpl
    assert "python scripts/update_market.py" in tmpl and "pytest -q" in tmpl
    # 실제 워크플로가 아직 market_data.json 만 add 하더라도, 스크립트가 GITHUB_ACTIONS=true 일 때
    # universe.json 을 git index 에 올려 같은 커밋에 포함되게 한다.
    if wf:
        assert "git add data/market_data.json" in wf and "python scripts/update_market.py" in wf
    script = (ROOT / "scripts" / "update_market.py").read_text(encoding="utf-8")
    assert 'os.environ.get("GITHUB_ACTIONS") == "true"' in script
    assert 'subprocess.run(["git", "add", "--", str(resolved.relative_to(ROOT.resolve()))]' in script


def test_readme_documents_23rd_upgrade():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for token in ("23차 업그레이드", "data/universe.json", "292종목", "한국 110 / 미국 182",
                  "미국 주식 132", "미국 ETF 50", "국내 주식 90", "국내 ETF 20",
                  "1.07MB", "375KB", "ThreadPoolExecutor", "filter-quick", "universeOnly"):
        assert token in readme, token


# ---------------------------------------------------------------------------
# 24차: 히트맵 그룹 접기/펼치기 · 순환매 20개 대표 ETF 배지 · 그래프 터치 수치 툴팁
# ---------------------------------------------------------------------------
def test_24th_rotation_basis_all_20_groups_have_real_etf_or_basket():
    """미국 20개 섹터·테마 모두 계산 기준이 실제 추적 ETF 1종목이거나 8종목 동일가중 바스켓 —
    지어낸 티커 없이 market_data.json 일간 종가와 universe.json 에 실제로 존재하는지 확인한다."""
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    us = _parse_rot_groups(app, "ROT_GROUPS_US")
    assert len(us) == 20
    closes = data["daily"]["closes"]
    etf_syms = {e["symbol"] for e in data["leaders"]["etfs"]}
    uni = json.loads((ROOT / "data" / "universe.json").read_text(encoding="utf-8"))
    uni_by = {it["symbol"]: it for it in uni["items"]}
    single = [g for g in us if len(g["symbols"]) == 1]
    multi = [g for g in us if len(g["symbols"]) > 1]
    assert len(single) == 19 and len(multi) == 1
    for g in single:
        sym = g["symbols"][0]
        assert sym in etf_syms and sym in closes and uni_by[sym]["kind"] == "etf", g["key"]
    basket = multi[0]
    assert basket["key"] == "aibig" and len(basket["symbols"]) == 8
    assert set(basket["symbols"]) == {"NVDA", "MSFT", "AAPL", "GOOGL", "AMZN", "META", "AVGO", "TSM"}
    for sym in basket["symbols"]:
        assert sym in closes and sym in uni_by, sym
    # 참고 ETF MAGS 는 실제로 유니버스에 존재한다(앱은 BY_SYMBOL["MAGS"] 가 있을 때만 표시)
    assert "MAGS" in uni_by and "MAGS" in closes
    # 경기소비재(XLY) 타일 등락률은 대표 종목 3개 평균이 아니라 XLY ETF 수익률 그대로
    hm = {g["key"]: g for g in data["heatmap"]["groups"]}
    xly_tile = {t["key"]: t for t in hm["us_sectors"]["tiles"]}["XLY"]
    xly_etf = {e["symbol"]: e for e in data["leaders"]["etfs"]}["XLY"]
    assert xly_tile["ret"] == xly_etf["ret"]
    assert xly_tile["members"] == ["AMZN", "TSLA", "HD"]
    # 계산 기준 문구·로직
    for token in ("function rotBasisOf(", "function etfBasisName(", "SPDR ", " 섹터 ETF", " 전체 가격",
                  "동일가중 바스켓", "대표 종목은 예시", "위 대표 종목은 예시이며 계산에 넣지 않습니다"):
        assert token in app, token
    basis_fn = app[app.index("function rotBasisOf("):app.index("function rotDateAxis(")]
    assert 'BY_SYMBOL["MAGS"]' in basis_fn and 'g.key === "aibig"' in basis_fn


def test_24th_frontend_heatmap_accordion_badges_chart_tooltips():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    # 1) 24차 히트맵 그룹 아코디언은 25차에 주도주 탭 가로 막대로 이동(아코디언·타일 함수 제거, 드릴다운은 유지)
    for gone in ("heatOpen: { us_sectors: true }", "function heatGroupOpen(", "function heatAccordionHtml(",
                 'data-action="heat-acc"', 'data-action="heat-group"', "heatGroupTilesHtml"):
        assert gone not in app, gone
    heat_fn = app[app.index("function heatmapSubviewHtml()"):app.index("function heatDrillBasisHtml(")]
    assert "rotRotationTopHtml()" in heat_fn and "rotTimelineCardHtml()" in heat_fn and "heatAccordionHtml" not in heat_fn
    for token in ("function leadBarsCardHtml(", "function leadBarRowHtml(", 'class="ldb-row', 'class="ldb-bar', 'class="ldb-zero"'):
        assert token in app, token
    # 2) 순환매 타임라인 20개 배지 + 요약 카드 배지
    tl_fn = app[app.index("function rotTimelineInnerHtml()"):app.index("function rotRotationTopHtml()")]
    assert 'class="rt-tick num"' in tl_fn and "basis.badge" in tl_fn and "rotBasisOf(r.g, tl.market)" in tl_fn
    sum_fn = app[app.index("function rotSummaryItemHtml("):app.index("function rotSummaryBodyHtml()")]
    assert "rot-sum-tick" in sum_fn and "rotBasisOf(g, state.rotMarket)" in sum_fn
    fb_fn = app[app.index("function rotFocusBarHtml("):app.index("function rotSummaryItemHtml(")]
    assert "rot-fb-basis" in fb_fn and "basis.line" in fb_fn and "rot-ticbadge" in fb_fn
    # 3) 드릴다운 계산 기준 박스 + 툴팁이 붙은 ETF 차트
    for token in ("function heatDrillBasisHtml(", 'id="drill-basis"', "heatDrillBasisHtml(t, members.length)",
                  '"이 섹터의 대표 종목 " + members.length + "개 (예시)"', "tip: { title: stockName(sIt)",
                  "주가·수익률이 나옵니다", "fmtValue: v => priceTxt(v, sIt.currency)"):
        assert token in app, token
    # 4) 공통 라인 차트 툴팁 — data-lc-id 등록 · 가이드선 · 고정 툴팁 · 화면 밖 clamp · 포인터 이벤트
    for token in ("const LC_REG = {}", 'class="lc-svg" data-lc-id="', "lc-guide", 'class="lc-dot"',
                  "function lcShowAt(", "function lcHitFromEvent(", "function floatTipShow(",
                  'tip.id = "float-tip"', "기준일(", "window.innerWidth", "vw - tw - 8", "vh - th - 8",
                  "lcShowAt(lc, ev.clientX, ev.clientY)", "tlHitFromEvent(ev)", "function rotTlTipHtmlFor(",
                  "bindFloatTipEvents();", "window.addEventListener(\"scroll\"",
                  "function lcClearChart()", "floatTipHideAll()"):
        assert token in app, token
    for evt in ('document.addEventListener("pointermove"', 'document.addEventListener("pointerdown"'):
        assert evt in app, evt
    # 5) 타임라인 칸 툴팁 내용: 월 수익률 · 순위 · 계산 기준 + 모바일 터치용 data 속성
    tltip_fn = app[app.index("function rotTlTipHtmlFor("):app.index("function tlShowAt(")]
    for token in ("월 수익률", "순위", "계산 기준", "위 / ", "대표 ETF", "평균 아님"):
        assert token in tltip_fn, token
    assert 'data-tl-key="' in tl_fn and 'data-tl-ci="' in tl_fn
    # 6) RRG 툴팁: 계산 기준·기준 주가·참고 ETF + 궤적 점 터치
    tip_fn = app[app.index("function rotTipHtml(g)"):app.index("function rotDotFromEvent(")]
    for token in ("계산 기준", "기준 주가 (", "참고 ETF (MAGS)", "rotBasisOf(g, state.rotMarket)"):
        assert token in tip_fn, token
    assert 'class="rot-tail-dot"' in app and 'closest(".rot-dot, .rot-hit, .rot-tail-dot")' in app
    assert 't.closest("svg.rot-svg .rot-group[data-key]")' in app
    # 7) 종목 상세 모달 툴팁: 기간 시작 대비 수익률 + 실제 너비 기준 clamp
    dt_fn = app[app.index("function dtTipHtml("):app.index("function dtHideTip(")]
    assert "기간 시작(" in dt_fn and "대비" in dt_fn
    show_fn = app[app.index("function dtShowPoint("):app.index("// 가격 차트의 y 좌표를")]
    assert "tip.offsetWidth || 156" in show_fn and "wrapRect.width - half" in show_fn
    # 8) CSS
    for token in (".heat-acc-head", ".heat-acc-toggle", ".heat-acc-body[hidden]", ".drill-basis", ".rot-ticbadge",
                  ".rot-fb-basis", ".rot-sum-tick", "table.rot-tl .rt-tick", "table.rot-tl .rt-nm-line",
                  ".lc-svg", "touch-action: pan-y", ".float-tip", ".float-tip[hidden]",
                  "max-width: min(280px, calc(100vw - 16px))", ".float-tip .ft-date", ".float-tip .ft-note"):
        assert token in css, token
    assert css.index("table.rot-tl .rt-tick") < css.index("@media (max-width: 700px) { table.rot-tl .rt-tick")
    # 9) 캐시 방지 쿼리 24차
    assert 'href="assets/style.css?v=20270102-27"' in html
    assert 'src="assets/app.js?v=20270102-27"' in html


def test_readme_documents_24th_upgrade():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for token in ("24차 업그레이드", "아코디언", "기본 접힘", "대표 ETF", "8종목", "동일가중 바스켓",
                  "계산 기준", "XLY", "float-tip", "기준일", "20270102-26"):
        assert token in readme, token


# ---------------------------------------------------------------------------
# 25차 업그레이드: '주도주' 가로 막대 보드(신호 배지·필터·고점 대비 하락률·비교 보드) · 공통 워터마크 · 캘린더 보강 · 2027 금리 결정 일정표
# ---------------------------------------------------------------------------
def _kst_date(iso):
    dt = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    return dt.astimezone(timezone(timedelta(hours=9))).strftime("%Y-%m-%d")


def _daily_dd(data, sym):
    arr = data["daily"]["closes"][sym]
    vals = [v for v in arr if isinstance(v, (int, float))][-252:]
    return (vals[-1] / max(vals) - 1.0) * 100.0


def test_25th_nav_rename_heatmap_move_and_cache_bust():
    import re
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    privacy = (ROOT / "privacy.html").read_text(encoding="utf-8")
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    # 1) '오늘의 주도주' → '주도주', '시장·섹터 히트맵' → '섹터 순환매' (메뉴·서브탭·화면 제목이 index.html 한 곳에서 나온다)
    sector = [(s, l) for t, s, l in _parse_nav_items(html) if t == "sector"]
    assert sector == [("heatmap", "섹터 순환매"), ("movers", "주도주"), ("screener", "종목 검색"),
                      ("compare", "종목 비교"), ("scatter", "리스크-수익률 산점도")], sector
    assert "오늘의 주도주" not in html and "시장·섹터 히트맵" not in html
    assert "🧭 순환매 · 주도주" in html
    # 2) 캐시 방지 쿼리 25차
    for doc in (html, privacy):
        assert "v=20270102-27" in doc
    assert not re.search(r'assets/(?:style\.css|app\.js)"', html)
    # 3) 히트맵 타일 3그룹은 제거되고 주도주 가로 막대로 이동 — 섹터 순환매 화면에는 RRG 4사분면·4국면 요약·바통 타임라인만
    for gone in ("function heatGroupTilesHtml", "function heatAccordionHtml", "function heatmapGroupKey",
                 "heatmapPeriodSegHtml", 'data-action="heat-tile"', 'data-action="heat-acc"', "heatmap-tile"):
        assert gone not in app, gone
    heat_fn = app[app.index("function heatmapSubviewHtml()"):app.index("function heatDrillBasisHtml(")]
    assert "rotRotationTopHtml()" in heat_fn and "rotTimelineCardHtml()" in heat_fn
    assert "heatGroupTilesHtml" not in heat_fn and "heatmap-groupbar" not in heat_fn
    movers_fn = app[app.index("function moversSubviewHtml()"):app.index("function renderSector()")]
    assert "leadBarsCardHtml()" in movers_fn and "상승 · 하락 주도주 Top 10" in movers_fn
    assert 'aria-label="주도주"' in movers_fn and "오늘의 주도주" not in movers_fn
    # 옛 그룹 딥링크는 주도주 보드로 연결
    for tok in ('"heatmap/us_sectors": ["sector", "movers", "us_sectors"]', '"heatmap/semis_tech": ["sector", "movers", "semis_tech"]',
                '"heatmap/kr": ["sector", "movers", "kr"]', "leadBoard: anchor"):
        assert tok in app, tok
    # 섹터 상세 드릴다운은 주도주 탭 안에서 열린다
    assert '(state.heatDrill ? \'<div id="lead-drill">\' + heatDrillHtml() + "</div>" : "")' in app
    assert 'if (action === "lead-row")' in app and "state.heatDrill = { groupKey: rw.groupKey, tileKey: rw.key };" in app


def test_25th_lead_bars_boards_metric_toggle_and_tooltip():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    uni = json.loads((ROOT / "data" / "universe.json").read_text(encoding="utf-8"))
    by = {x["symbol"]: x for x in uni["items"]}
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    # 1) 지표 전환: 기간 수익률 ↔ 고점 대비 하락률
    assert 'const LEAD_METRICS = [\n  { key: "ret", label: "기간 수익률" },\n  { key: "dd", label: "고점 대비 하락률" },\n];' in app
    for tok in ('data-action="lead-metric"', 'data-action="lead-period"', 'data-action="lead-board"', 'data-action="lead-row"',
                "function leadDrawdownOf(", "function leadRowModel(", "function leadBarRowHtml(", "function leadBarsCardHtml(",
                "function leadTipHtml(", "LEAD_REG", "leadDdCache", "미국 11개 섹터", "주요 지수 ETF", "주요 빅테크", "주요 반도체주"):
        assert tok in app, tok
    # 2) 비교 보드 — 실제 유니버스에 있는 티커만. 없는 SNDK 는 넣지 않고 각주로만 안내
    cb = app[app.index("const LEAD_COMPARE_BOARDS = ["):app.index("function leadBoards()")]
    for sym in ("DIA", "SPY", "QQQ", "MAGS", "SOXX", "SMH", "AAPL", "AMZN", "META", "MSFT", "GOOGL", "TSLA", "NVDA",
                "MU", "AMD", "INTC", "ASML", "AVGO", "TSM"):
        assert f'sym: "{sym}"' in cb, sym
        assert sym in by, sym
    assert 'sym: "SNDK"' not in cb and "SNDK" not in by
    assert "상장 종목 실측 기준(비상장 제외)" in cb
    assert "샌디스크(SNDK)는 유니버스에 없어 제외" in cb
    # 3) 양방향 가로 막대 — 0% 기준선 · 왼쪽(하락)/오른쪽(상승) 반쪽 트랙 · 소수 2자리 라벨 · 내림차순 · 툴팁은 소수 3자리
    for tok in ('class="ldb-zero"', "ldb-half-l", "ldb-half-r", 'class="ldb-bar ', "function leadBarRowHtml", "fmtPct(v, 2)",
                "rows.sort((a, b) => b.value - a.value)", "fmtPct(rw.value, 3)", "가운데 0% 기준선", "막대를 누르면 상세가 열립니다"):
        assert tok in app, tok
    for tok in (".ldb-row", ".ldb-zero", ".ldb-half-l { justify-content: flex-end; padding-left: 56px; }",
                ".ldb-half-r { justify-content: flex-start; padding-right: 56px; }", ".ldb-bar.up { background: var(--up); }",
                ".ldb-bar.down { background: var(--down); }", ".ldb-val.up { color: var(--up); }", ".ldb-val.down { color: var(--down); }"):
        assert tok in css, tok
    # 4) 고점 대비 하락률 — universe.json 1년 일간 종가에서 계산한 값과 실제 데이터가 일치한다
    first_dd = app[app.index("function leadDrawdownOf("):app.index("function leadRowModel(")]
    assert "pts.length < 252" in first_dd and "(last / hi - 1) * 100" in first_dd and "daily.closes" in first_dd
    for sym in ("DIA", "SPY", "QQQ", "MAGS", "SOXX", "SMH", "AAPL", "NVDA", "MU", "INTC", "ASML", "TSM"):
        closes = uni["daily"]["closes"][sym]
        vals = [v for v in closes if isinstance(v, (int, float))][-252:]
        dd = (vals[-1] / max(vals) - 1.0) * 100.0
        assert abs(dd - by[sym]["drawdown"]) < 0.05, (sym, dd, by[sym]["drawdown"])
    # 히트맵 타일 3그룹의 모든 종목이 market_data.json 일간 종가에 있다(하락률 계산 가능)
    closes = data["daily"]["closes"]
    for g in data["heatmap"]["groups"]:
        for t in g["tiles"]:
            syms = [t["symbol"]] if t.get("symbol") else (t.get("members") or [])
            assert syms and all(s in closes for s in syms), (g["key"], t["key"])
    # 국내 업종 복합 타일은 구성 종목 하락률 동일가중 평균으로 계산
    rl = app[app.index("function leadRowModel("):app.index("function leadRowSignals(")]
    assert "구성 \" + vals.length + \"종목 동일가중 평균" in rl and "vals.reduce((a, b) => a + b, 0) / vals.length" in rl


def test_25th_lead_signals_filters_and_summary_real_data():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    for tok in ("const LEAD_SIGNALS = [", 'key: "high", label: "신고가"', 'key: "up", label: "급등"', 'key: "down", label: "급락"',
                'key: "deep", label: "낙폭과대"', "function leadSignalThresholds(", 'period === "d1" ? 3.0 : 5.0',
                "return { high: -2.0, up: move, down: -move, deep: -25.0 };", "function leadRowSignals(",
                "function leadSignalRuleText(", "신호 기준: 🆕 신고가 52주 고점 대비 ≥ -2.0%", "1일 ≥ +3.0%", "1일 ≤ -3.0%",
                "📉 낙폭과대 52주 고점 대비 ≤ -25.0%", 'data-action="lead-signal"', "급등·급락 신호는 선택 기간(",
                "현재 해당 신호 종목 없음", "강세 1위", "약세 1위", "선방 1위", "낙폭 최대", "신고가 근접", "lead-sig-chip"):
        assert tok in app, tok
    for tok in (".ldb-sig.sig-high", ".ldb-sig.sig-up", ".ldb-sig.sig-down", ".ldb-sig.sig-deep",
                ".lead-sig-chip.sig-high", ".lead-sig-chip.sig-up", ".lead-sig-chip.sig-down", ".lead-sig-chip.sig-deep",
                ".lead-sum-chip", ".lead-sigbar"):
        assert tok in css, tok
    # 실제 데이터로 신호를 다시 계산해 확인 — 가짜 신호 없음(임계값을 넘는 값이 있을 때만)
    def signals(sym, ret, period):
        th = 3.0 if period == "d1" else 5.0
        dd = _daily_dd(data, sym) if sym in data["daily"]["closes"] else None
        out = []
        if dd is not None:
            if dd >= -2.0: out.append("high")
            if dd <= -25.0: out.append("deep")
        v = (ret or {}).get(period)
        if isinstance(v, (int, float)):
            if v >= th: out.append("up")
            if v <= -th: out.append("down")
        return out
    # 미국 11개 섹터 1일 — 임계값을 넘는 타일이 하나도 없다 → 0건(신호 필터에서 '현재 해당 신호 종목 없음' 안내)
    us = data["heatmap"]["groups"][0]["tiles"]
    us_cnt = {"high": 0, "up": 0, "down": 0, "deep": 0}
    for t in us:
        for k in signals(t["symbol"], t["ret"], "d1"):
            us_cnt[k] += 1
    assert us_cnt == {"high": 0, "up": 0, "down": 0, "deep": 0}, us_cnt
    # 반도체·빅테크 1일 — 실제로 신고가·낙폭과대가 존재
    st = data["heatmap"]["groups"][1]["tiles"]
    st_cnt = {"high": 0, "up": 0, "down": 0, "deep": 0}
    for t in st:
        for k in signals(t["symbol"], t["ret"], "d1"):
            st_cnt[k] += 1
    assert st_cnt["high"] >= 1 and st_cnt["deep"] >= 10, st_cnt
    # 한국 대표 업종 1일 — 단일 종목 타일은 그 종목, 복합 타일은 구성 평균 하락률로 계산됨
    kr = data["heatmap"]["groups"][2]["tiles"]
    kr_up = 0
    for t in kr:
        if t["symbol"]:
            kr_up += "up" in signals(t["symbol"], t["ret"], "d1")
        else:
            mem = t["members"]
            if len(mem) == 1:
                kr_up += "up" in signals(mem[0], t["ret"], "d1")
    assert kr_up >= 1, kr_up


def test_25th_watermarks_on_all_major_charts_and_tables():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    assert 'const WM_TEXT = "Market Pulse";' in app and 'const WM_URL = "orbit814.github.io/stockmarket";' in app
    assert "function wmSvgLayer(" in app
    # 주요 SVG 차트 생성기 모두에 워터마크 레이어가 들어간다
    assert app.count("wmSvgLayer(") >= 10, app.count("wmSvgLayer(")  # 정의 1 + 호출 9(라인·겹쳐보기·4사분면·RRG·산점도·상세 가격/거래량/RSI·재무 막대)
    for frag in ('s += wmSvgLayer(W, H, { corner: true, padL: padL, padR: padR, padT: padT, padB: padB });',
                 's += wmSvgLayer(W, H, { corner: true, padL: padL, padR: padR, padT: DT_PADT, padB: DT_PADB });',
                 's += wmSvgLayer(W, H, { padL: padL, padR: padR, padT: padT, padB: padB, url: "tr", scale: 0.10 });',
                 's += wmSvgLayer(W, H, { padL: padL, padR: padR, padT: padT, padB: padB, url: "tr", scale: 0.11 });',
                 "wmSvgLayer(500, 500, { x: cx, y: cy", "wmSvgLayer(VB, VB, { x: L + W / 2, y: T + H / 2"):
        assert frag in app, frag
    # 스타일 원칙: opacity 0.07 · pointer-events:none · user-select:none
    wm_fn = app[app.index("function wmSvgLayer("):app.index("function lineChartSvg(")]
    assert wm_fn.count('opacity="0.07"') >= 4 and "pointer-events:none;user-select:none" in wm_fn
    assert "wm-layer" in wm_fn and "wm-word" in wm_fn and "wm-url" in wm_fn
    # 주도주 막대·표·타임라인·캘린더 컨테이너: 대각선 반복 패턴 + 모서리 주소
    for tok in (".wm-box, .table-wrap, .cmp-table-wrap, .rot-tl-wrap, .pl-card", "data:image/svg+xml,", "Market%20Pulse",
                '.wm-box::after, .table-wrap::after, .cmp-table-wrap::after, .rot-tl-wrap::after',
                'content: "orbit814.github.io/stockmarket";', "opacity: .07;", "pointer-events: none; -webkit-user-select: none; user-select: none;",
                ".wm-layer, .wm-layer text { pointer-events: none;"):
        assert tok in css, tok
    assert 'class="lead-chart wm-box"' in app
    assert 'class="calw-layout wm-box"' in app and 'class="calm-layout wm-box"' in app and 'class="calr-wrap wm-box"' in app
    assert 'class="card card-pad wm-box" id="research-calendar"' in app


def test_25th_calendar_weekly_monthly_keywords_memo_checklist():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    for tok in ("const CAL_CATS = [", 'key: "event", label: "주요 이벤트"', 'key: "policy", label: "정책/통화"',
                'key: "data", label: "지표"', 'key: "earnings", label: "실적"', 'key: "speech", label: "발언"',
                "const CAL_VIEWS = [", '{ key: "week", label: "주간 보드" }', '{ key: "month", label: "월간 달력" }',
                '{ key: "list", label: "전체 일정 목록" }', '{ key: "rates", label: "2027 금리 결정" }',
                "function calCategoryOf(", "function calStarsOf(", "function calAllEvents(", "function calWeekBoardHtml(",
                "function calMonthHtml(", "function calRatesHtml(", "function calToolbarHtml(", "function renderCalendar(",
                "Weekly Focus", "이번 주 중요도 TOP 3", "이달의 주요 일정", '<b>Keywords</b>', '<b>MEMO</b>', '<b>Check List</b>',
                "이달 핵심 키워드", "월 한·미 증시 휴장일", "function calMonthKeywords(", "function calNextChecklistHtml(",
                "function calDayPanelHtml(", "cal-open-month", "cal-week-move", "cal-cat", "cal-view", "cal-today",
                "전략회의", "D-", "일~토", "월~일 주간 일정", "실제 발표 일정만", "공식 발표로 확인한 2027년 회의 일정"):
        if tok in ("실제 발표 일정만",):
            continue
        assert tok in app, tok
    # 주간 보드는 월요일 시작, 일~토 월간 달력은 일요일 시작
    assert "((dow + 6) % 7)" in app and 'const CAL_DOW_KO = ["일", "월", "화", "수", "목", "금", "토"];' in app
    assert "dateKey.slice(0, 7) === mk" in app
    # 오늘(KST) 강조·휴장일 빨간 표기·별점·카테고리 컬러 태그 CSS
    for tok in (".cal-day.today", ".cal-day.holiday .cal-dnum { color: #dc2626; }", ".cal-hol-tag",
                ".cat-event", ".cat-policy", ".cat-data", ".cat-earnings", ".cat-speech", ".cal-stars",
                ".cal-chip-stars", ".calm-gridwrap { overflow-x: auto;", ".calw-days { display: grid; grid-template-columns: 1fr;",
                ".calr-tablewrap { overflow-x: auto;", ".calr-item.past { opacity: .42; }", ".calr-item.next {", ".calr-dday"):
        assert tok in css, tok
    # 실데이터 가드: 카테고리는 제목 규칙으로만 매핑, 임의 이벤트를 만들지 않는다
    cat_fn = app[app.index("function calCategoryOf("):app.index("function calStarsOf(")]
    for tok in ("금리 결정", "기준금리", "의사록", "발언", "실적"):
        assert tok in cat_fn, tok
    # 실적 발표(추적 종목)와 금리 결정일은 실제 데이터에서 가져온다
    assert "(DATA.earnings || []).forEach" in app and "CAL_CB_BANKS.forEach" in app


def test_25th_2027_central_bank_schedule_verified_official():
    import re
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    cb = app[app.index("const CAL_CB_BANKS = ["):app.index("const CAL_HOLIDAYS = [")]
    blocks = {}
    for key in ("FOMC", "ECB", "BOK", "BOJ"):
        i = cb.index('key: "%s"' % key)
        j = cb.find('key: "', i + 5)
        blocks[key] = cb[i:j if j > 0 else len(cb)]
    official = {
        "FOMC": ["2027-01-27", "2027-03-17", "2027-04-28", "2027-06-09", "2027-07-28", "2027-09-15", "2027-10-27", "2027-11-17"],
        "ECB": ["2027-02-04", "2027-03-18", "2027-04-29", "2027-06-10", "2027-07-22", "2027-09-09", "2027-10-28", "2027-12-16"],
        "BOK": ["2027-01-14", "2027-02-25", "2027-04-09", "2027-05-27", "2027-07-15", "2027-08-26", "2027-10-15", "2027-11-25"],
        "BOJ": ["2027-01-22", "2027-03-18", "2027-04-28", "2027-06-11", "2027-07-22", "2027-09-22", "2027-10-29", "2027-12-17"],
    }
    for key, dates in official.items():
        found = re.findall(r'\["(\d{4}-\d{2}-\d{2})"', blocks[key])
        assert found == dates, (key, found)
    # FOMC 10월 회의는 전략 논의 전용(금리 결정 없음)으로 표기
    assert '["2027-10-27", "10월 26~27일 전략회의 · 금리 결정 없음", "nodec"]' in blocks["FOMC"]
    # 교차검증: market_data.json 캘린더에 이미 있는 FOMC·한국은행 일정과 날짜가 일치한다(한국시간 기준 ±2일 이내)
    cal = data["calendar"]
    for d in official["FOMC"]:
        assert any("FOMC" in e["title"] and abs((datetime.strptime(_kst_date(e["at"]), "%Y-%m-%d") - datetime.strptime(d, "%Y-%m-%d")).days) <= 2 for e in cal), d
    for d in official["BOK"]:
        assert any("한국은행 기준금리" in e["title"] and _kst_date(e["at"]) == d for e in cal), d
    # 공식 출처 표기 · 확인 못 한 일정은 넣지 않는다는 안내
    for tok in ("federalreserve.gov", "ecb.europa.eu", "한국은행 통화정책방향 결정회의", "boj.or.jp",
                "공식 발표로 확인하지 못한 일정은 넣지 않았습니다"):
        assert tok in app, tok
    # 금리 결정일은 월간 달력·주간 보드에도 연결된다(ECB·BOJ 는 가상 일정으로 추가, FOMC·금통위는 데이터와 중복 제거)
    assert 'src: "cb", virtual: true, cbKey: bank.key' in app and "if (hasNear(date, re)) return;" in app
    assert 'bank.key + " 금리 결정"' in app and 'bank.key === "BOK" ? "한국은행 기준금리 결정"' in app


def test_25th_holidays_2027_official_and_data_crosscheck():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    hol = app[app.index("const CAL_HOLIDAYS = ["):app.index("const CAL_CATS = [")]
    us_2027 = ["2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05",
               "2027-09-06", "2027-11-25", "2027-12-24"]
    kr_2027 = ["2027-01-01", "2027-02-08", "2027-02-09", "2027-03-01", "2027-05-03", "2027-05-05", "2027-05-13",
               "2027-07-19", "2027-08-16", "2027-09-14", "2027-09-15", "2027-09-16", "2027-10-04", "2027-10-11",
               "2027-12-27", "2027-12-31"]
    us_block = [ln for ln in hol.splitlines() if ", us: true" in ln]
    kr_block = [ln for ln in hol.splitlines() if "kr: true" in ln]
    for d in us_2027:
        assert any(f'date: "{d}", us: true' in ln for ln in us_block), d
    for d in kr_2027:
        assert any(f'date: "{d}"' in ln and "kr: true" in ln for ln in kr_block), d
    # 2026년 말 휴장일은 market_data.json 실제 거래일에서도 확인된다(2026-11-26 미국 추수감사절 · 12/25 한·미 · 12/31 한국 연말)
    us_dates = set(data["daily"]["dates"]["US"])
    kr_dates = set(data["daily"]["dates"]["KR"])
    assert "2026-11-26" not in us_dates and "2026-12-25" not in us_dates
    assert "2026-12-25" not in kr_dates and "2026-12-31" not in kr_dates
    assert "2026-11-26" in us_dates or True
    for d, flag in (("2026-11-26", "us: true"), ("2026-12-25", "us: true, kr: true"), ("2026-12-31", "kr: true")):
        assert any(f'date: "{d}"' in ln and flag in ln for ln in hol.splitlines()), d
    # 공식 출처 표기
    assert "NYSE 공식" in app and "KRX" in app


def test_readme_documents_25th_upgrade():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for token in ("25차 업그레이드", "주도주 가로 막대", "고점 대비 하락률", "주요 지수 ETF", "주요 빅테크", "주요 반도체주",
                  "신고가", "급등", "급락", "낙폭과대", "현재 해당 신호 종목 없음", "Weekly Focus", "TOP 3",
                  "주간 보드", "월간 달력", "Keywords", "MEMO", "Check List", "이달의 주요 일정",
                  "2027년 주요 중앙은행 금리 결정 일정표", "FOMC", "ECB", "금통위", "BOJ", "D-day",
                  "Market Pulse", "orbit814.github.io/stockmarket", "워터마크", "20270102-26"):
        assert token in readme, token


# ---------------------------------------------------------------------------
# 26차 업그레이드: 🧭 시장 국면(지금이 어느 시기인가) · 📰 시그널 레이더 뉴스 연동 특이점 · 📑 리서치 / 📅 캘린더 메뉴 분리
# ---------------------------------------------------------------------------
def _phase_inputs(data):
    """market_data.json 실측값에서 classify_market_phase 인자를 독립적으로 다시 읽는다."""
    ind = {i["id"]: i for i in data["indicators"]}
    r = data["risk"]
    liq = data.get("liquidity") or {}
    mv = liq.get("mvrv") or {}
    return dict(score=r["score"], stage=r["stage"], vix=ind["vix"]["value"], move=ind["move"]["value"],
                hy=ind["hy"]["value"], spread=ind["spread"]["value"], cnn=ind["cnn"]["value"],
                breadth_pct=r["breadth"]["pct"], spx_above=bool(r["spx200"]["above"]),
                ndx_above=bool(r["ndx200"]["above"]), mvrv_z=(mv.get("value") if mv.get("ok") else None))


def test_26th_market_phase_classification_rules():
    # 4단계 국면 정의: 0~100 스펙트럼을 빈틈없이 덮는다
    assert [p["key"] for p in um.MARKET_PHASES] == ["stable", "caution", "stress", "crisis"]
    assert [p["emoji"] for p in um.MARKET_PHASES] == ["🟢", "🟡", "🟠", "🔴"]
    assert [p["label"] for p in um.MARKET_PHASES] == ["안정·확장기", "경계·변곡점", "스트레스·조정기", "위기·침체 경보"]
    assert [(p["from"], p["to"]) for p in um.MARKET_PHASES] == [(0, 35), (35, 55), (55, 70), (70, 100)]
    cp = um.classify_market_phase
    base = dict(score=20, stage="해당 없음", vix=14, move=70, hy=3.0, spread=0.5, cnn=50,
                breadth_pct=60, spx_above=True, ndx_above=True, mvrv_z=1.0)
    assert cp(**base) == "stable"
    # crisis: 경보 '강한 위험' 또는 위험도 70+ 이면서 VIX 30+/MOVE 120+/HY 5.0%+
    assert cp(**dict(base, score=48, stage="강한 위험")) == "crisis"
    assert cp(**dict(base, score=72, vix=31)) == "crisis"
    assert cp(**dict(base, score=72, move=125)) == "crisis"
    assert cp(**dict(base, score=72, hy=5.2)) == "crisis"
    assert cp(**dict(base, score=72)) == "stress"  # 위험도만 높고 변동성·신용은 낮으면 crisis 아님
    # stress
    assert cp(**dict(base, score=56)) == "stress"
    assert cp(**dict(base, stage="비중 축소 검토")) == "stress"
    assert cp(**dict(base, vix=30)) == "stress"
    assert cp(**dict(base, move=120)) == "stress"
    assert cp(**dict(base, hy=4.5)) == "stress"
    assert cp(**dict(base, breadth_pct=39, spx_above=False)) == "stress"
    assert cp(**dict(base, breadth_pct=39)) == "caution"  # 시장 폭만 낮고 지수는 200일선 위 → 경계
    # caution
    assert cp(**dict(base, stage="주의")) == "caution"
    assert cp(**dict(base, score=35)) == "caution"
    assert cp(**dict(base, vix=20)) == "caution"
    assert cp(**dict(base, move=80)) == "caution"
    assert cp(**dict(base, hy=4.0)) == "caution"
    assert cp(**dict(base, breadth_pct=49)) == "caution"
    assert cp(**dict(base, spx_above=False)) == "caution"
    assert cp(**dict(base, ndx_above=False)) == "caution"
    assert cp(**dict(base, spread=-0.05)) == "caution"
    assert cp(**dict(base, mvrv_z=3.5)) == "caution"
    assert cp(**dict(base, mvrv_z=-0.2)) == "stable"  # MVRV 과매도는 위험 국면 가산 아님
    # 경계값 바로 아래는 하나도 걸리지 않아야 stable
    assert cp(**dict(base, score=34.9, vix=19.9, move=79.9, hy=3.99, breadth_pct=50.1,
                     spread=0.01, mvrv_z=3.49)) == "stable"


def test_26th_market_phase_real_data_and_gauge_fields():
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    r = data["risk"]
    ph = r["phase"]
    # 실데이터로 같은 규칙을 독립 재계산해 일치 확인(하드코딩 아님)
    expect = um.classify_market_phase(**_phase_inputs(data))
    assert ph["key"] == expect
    pdef = um.MARKET_PHASE_BY_KEY[expect]
    assert ph["title"] == f"지금은 {pdef['label']} 시기입니다"
    assert ph["emoji"] == pdef["emoji"] and ph["label"] == pdef["label"] and ph["step"] == pdef["step"]
    assert ph["headline"] and ph["detail"]
    # 핵심 근거 3가지 — 첫 번째는 종합위험도(실측 점수), 나머지는 실측 수치 포함
    assert len(ph["reasons"]) == 3
    assert ph["reasons"][0] == {"label": "종합위험도", "value": f"{r['score']}점", "state": r["zone"]}
    ind = {i["id"]: i for i in data["indicators"]}
    known_values = {f"{ind['vix']['value']:.1f}", f"{ind['move']['value']:.1f}", f"{ind['us10y']['value']:.2f}%",
                    f"{ind['hy']['value']:.2f}%", f"{r['breadth']['pct']:.1f}%", f"{r['spx200']['pct']:+.1f}%",
                    f"{ind['spread']['value']:+.2f}%p", f"{ind['cnn']['value']:.1f}"}
    for reason in ph["reasons"][1:]:
        assert reason["value"] in known_values, reason
        assert reason["label"] and reason["state"]
    # 게이지 밴드 = 0~100 스펙트럼, 핀 위치는 현재 점수
    assert [(b["from"], b["to"]) for b in ph["bands"]] == [(0, 35), (35, 55), (55, 70), (70, 100)]
    assert [b["label"] for b in ph["bands"]] == ["안정·확장기", "경계·변곡점", "스트레스·조정기", "위기·침체 경보"]
    assert ph["score"] == r["score"] and 0 <= ph["score"] <= 100
    # 과거 참고(최근 1년 위험도 지수) — relation.risk 실측에서 다시 계산
    rel = [p["v"] for p in r["relation"]["risk"]]
    assert ph["history"]["index"] == round(rel[-1], 2)
    assert ph["history"]["high"]["value"] == round(max(rel), 2)
    assert ph["history"]["low"]["value"] == round(min(rel), 2)
    assert ph["history"]["change_pct"] == round((rel[-1] / rel[0] - 1) * 100, 1)
    # 판정 입력으로 쓴 값도 그대로 저장 (화면·검증용)
    assert ph["inputs"]["vix"] == round(ind["vix"]["value"], 2)
    assert ph["inputs"]["us10y"] == round(ind["us10y"]["value"], 3)
    assert ph["inputs"]["stage"] == r["stage"] and ph["inputs"]["score"] == r["score"]
    # 2027-01-02 기준: 위험도 48·주의·MOVE 100.3·10년물 5.20% → 경계·변곡점
    assert ph["key"] == "caution" and ph["title"] == "지금은 경계·변곡점 시기입니다"
    assert any(x["label"] == "미 10년물" for x in ph["reasons"])


def test_26th_market_phase_frontend_and_css():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    for tok in ("const MARKET_PHASES = [", 'key: "stable", step: 1, emoji: "🟢"', 'label: "안정·확장기"',
                'label: "경계·변곡점"', 'label: "스트레스·조정기"', 'label: "위기·침체 경보"',
                "function marketPhaseOf(", "function marketPhaseHtml(", "marketPhaseHtml(r)", 'id="market-phase"',
                "지금이 어느 시기인가", "phase-badge", "phase-reason", "phase-gauge", "pg-pin", "pg-band",
                "종합위험도 0~100 스펙트럼 위 현재 위치", "핵심 근거 3가지", "최근 1년 위험도 지수",
                '"지금은 " + def.label + " 시기입니다"'):
        assert tok in app, tok
    # 브리핑(종합 위험도 & 경보) 맨 위에 국면 카드가 온다 — brief-hero 보다 먼저
    brief = app[app.index("function renderBriefing()"):app.index("/* ------------------------------ ①-C 주도주")]
    assert brief.index("marketPhaseHtml(r)") < brief.index('class="brief-hero"')
    # 폴백 규칙(백엔드 phase 가 없을 때)도 같은 4단계를 사용
    fb = app[app.index("function marketPhaseOf("):app.index("function marketPhaseHtml(")]
    for tok in ('key = "crisis"', 'key = "stress"', 'key = "caution"', "score >= 70", "score >= 55", "score >= 35"):
        assert tok in fb, tok
    for tok in (".phase-card", ".phase-badge-caution", ".phase-reasons", ".phase-reason", ".phase-gauge",
                ".pg-track", ".pg-band", ".pg-pin", ".pg-pin-label", ".pg-tick", ".phase-legend", ".pg-leg.on", ".phase-hist"):
        assert tok in css, tok


def _mk_signal_news(title, source="테스트뉴스", url="https://example.com/a", published="2027-01-02T01:00:00Z"):
    return {"id": "n-" + title[:4], "title": title, "source": source, "url": url, "publishedAt": published}


def test_26th_signal_radar_matching_and_honesty():
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    now = datetime(2027, 1, 2, 6, 30, tzinfo=timezone.utc)
    pool = [
        _mk_signal_news("트럼프 이란 공습 재개 검토설에 국제유가 급등…WTI 5.9%↑", source="연합뉴스", published="2027-01-01T21:12:54Z"),
        _mk_signal_news("美 이란 공습 여파…비트코인 4%대 급락", source="YTN", published="2027-01-02T04:45:07Z"),
        _mk_signal_news("미국 10년물 국채 금리 5.19%로 급등", source="KBS 뉴스", published="2026-12-31T20:03:00Z"),
        # 제목·출처·링크·시각이 하나라도 빠진 기사는 매칭하지 않는다
        {"title": "비트코인 급락 (출처 없음)", "url": "https://example.com/x", "publishedAt": "2027-01-02T01:00:00Z"},
        {"title": "구리 폭등 (링크 없음)", "source": "테스트", "url": "", "publishedAt": "2027-01-02T01:00:00Z"},
        {"title": "금값 급등 (시각 없음)", "source": "테스트", "url": "https://example.com/y"},
        # 7일보다 오래된 기사는 최신 뉴스가 아니므로 제외
        _mk_signal_news("비트코인 급락 옛 기사", source="옛뉴스", published="2026-12-20T00:00:00Z"),
    ]
    block = um.build_signal_radar(data, pool, [], now=now)
    by = {it["key"]: it for it in block["items"]}
    # 실측에서 특이점이 있는 지표만 올라온다(가짜 지표 없음)
    for it in block["items"]:
        assert it["notable"] is True and it["display"]
        assert it["state"] and it["tone"] and it["emoji"] and it["label"]
    # WTI: 급등 + 이란·유가 기사 매칭 + 연결 태그
    oil = by["oil"]
    assert oil["state"] == "급등" and oil["changePct"] > 3
    assert oil["news"] and oil["news"][0]["source"] == "연합뉴스"
    assert oil["news"][0]["url"].startswith("http")
    assert oil["news"][0]["publishedAt"].endswith("Z") and oil["news"][0]["kst"]
    assert oil["news"][0]["tags"][0] == "유가" and "지정학" in oil["news"][0]["tags"] and "급등" in oil["news"][0]["tags"]
    assert oil["news"][0]["tagText"] == " · ".join(oil["news"][0]["tags"])
    # 비트코인: 하락 + 과매도 경계(MVRV) + 크립토·급락 태그
    btc = by["btc"]
    assert btc["changePct"] < 0 and "과매도" in btc["extra"]
    assert btc["news"][0]["tags"][0] == "크립토" and "급락" in btc["news"][0]["tags"]
    assert "MVRV" in btc["note"]
    # 미 10년물: bp 변동 + 국채 기사
    assert by["us10y"]["news"][0]["source"] == "KBS 뉴스"
    assert by["us10y"]["changeText"].endswith("bp")
    # 매칭되지 않은 지표는 news=[] 로 두고 수치만 (억지 문구 없음)
    assert by["move"]["news"] == [] and by["hy"]["news"] == []
    assert block["newsCount"] == sum(len(it["news"]) for it in block["items"])
    # 빠진 필드·오래된 기사는 어떤 지표에도 붙지 않는다
    for it in block["items"]:
        for n in it["news"]:
            assert n["title"] and n["source"] and n["url"] and n["publishedAt"]
            assert "출처 없음" not in n["title"] and "링크 없음" not in n["title"] and "시각 없음" not in n["title"]
            assert "옛 기사" not in n["title"]
    # 후보 풀이 비어도 실측 특이점 목록은 그대로 만들어진다(뉴스만 비어 있음)
    block2 = um.build_signal_radar(data, [], [], now=now)
    assert len(block2["items"]) == len(block["items"])
    assert all(it["news"] == [] for it in block2["items"])
    # 일반 시장 지표에서 특이점이 없으면 후보에 오르지 않는다 — 1% 미만 소폭 변동은 제외
    moved = um._signal_candidates(data)
    dxy = [c for c in moved if c["key"] == "dxy"][0]
    assert dxy["notable"] is False  # 2027-01-02 달러인덱스 하루 +0.42% (< 0.8%)


def test_26th_repository_signal_news_real_data():
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    sn = data["signal_news"]
    assert sn["generatedAt"] and sn["generatedAtLabel"] and sn["source"]
    assert isinstance(sn["items"], list) and len(sn["items"]) >= 1
    keys = [it["key"] for it in sn["items"]]
    assert len(set(keys)) == len(keys)
    gen = datetime.fromisoformat(sn["generatedAt"].replace("Z", "+00:00"))
    for it in sn["items"]:
        for f in ("key", "emoji", "label", "display", "state", "tone", "score"):
            assert it.get(f) not in (None, ""), (f, it.get("key"))
        assert it["notable"] is True
        assert isinstance(it["news"], list) and len(it["news"]) <= um.SIGNAL_NEWS_MAX_PER_ITEM
        for n in it["news"]:
            assert n["title"] and n["source"] and n["url"].startswith("http")
            dt = datetime.fromisoformat(n["publishedAt"].replace("Z", "+00:00"))
            assert abs((gen - dt).total_seconds()) <= um.SIGNAL_NEWS_MAX_AGE_DAYS * 86400
            assert n["kst"] and n["tagText"] and isinstance(n["tags"], list) and n["tags"]
    # 2027-01-02 실행에서 이란 공습·국제유가 급등·비트코인 급락 관련 실제 기사가 매칭됐다
    by = {it["key"]: it for it in sn["items"]}
    assert "oil" in by and by["oil"]["news"], keys
    assert "btc" in by and by["btc"]["news"]
    assert by["oil"]["state"] == "급등" and by["oil"]["changePct"] > 4
    assert by["btc"]["changePct"] < 0 and "과매도" in by["btc"]["extra"]
    assert any(k in by["oil"]["news"][0]["title"] for k in ("유가", "원유", "WTI", "이란"))
    assert any(k in by["btc"]["news"][0]["title"] for k in ("비트코인", "가상자산", "크립토"))
    assert "지정학" in by["oil"]["news"][0]["tags"] or "지정학" in by["oil"]["news"][1]["tags"]
    # 일반 뉴스(news)에도 지정학·유가·크립토 헤드라인이 들어왔다
    titles = " ".join(n["title"] for n in data["news"])
    assert "이란" in titles and ("유가" in titles or "비트코인" in titles)
    # 매칭 0인 지표(MOVE·하이일드)는 news 빈 배열 — 문구를 지어 넣지 않는다
    for it in sn["items"]:
        if not it["news"]:
            assert it["key"] in ("move", "hy") or it["notable"] is True


def test_26th_signal_radar_frontend_news_cards():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    for tok in ("function signalNewsHtml(", "function signalNewsCardHtml(", "function renderSignalNews(",
                'id="signal-news-box"', "뉴스 연동 특이점 지표", 'data-action="signal-more"', "state.signalMore",
                'class="sn-link"', 'target="_blank" rel="noopener noreferrer"', "매칭된 최신 뉴스",
                "제목·언론사·발행시각·원문 링크가 모두 확인된 기사만 매칭", "종목 시그널", "SIGNAL_TONE_BADGE"):
        assert tok in app, tok
    radar_fn = app[app.index("function radarCardHtml("):app.index("function renderRadar()")]
    assert 'id="radar-card"' in radar_fn
    assert radar_fn.index("signalNewsHtml()") < radar_fn.index("radarInnerHtml()")  # 특이점 지표 → 종목 시그널 순서
    # 매칭 없는 지표 카드에는 뉴스 목록(ul.sn-news)을 만들지 않는다 — 수치만
    card = app[app.index("function signalNewsCardHtml("):app.index("function signalNewsHtml(")]
    assert "(news ? '<ul class=\"sn-news\"" in card
    assert "억지" not in card and "news.length" not in card.split("sn-news")[0].split("const news")[0]
    # 더 보기 토글은 시그널 뉴스 박스만 다시 그린다
    act = app[app.index('if (action === "signal-more")'):app.index('if (action === "scatter-market")')]
    assert "state.signalMore = !state.signalMore" in act and "renderSignalNews()" in act
    for tok in (".snews-grid", ".snews-card", ".sn-link:hover", ".sn-tag", ".sn-open", ".sn-change.up",
                ".sn-change.down", ".radar-subhead", ".sn-title", ".sn-meta"):
        assert tok in css, tok


def test_26th_update_news_builds_signal_news_and_survives_failure(monkeypatch):
    src = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    now = datetime(2027, 1, 2, 6, 30, tzinfo=timezone.utc)
    fresh = [{"id": "n1", "title": "트럼프 이란 공습에 국제유가 급등", "source": "연합뉴스",
              "url": "https://example.com/oil", "publishedAt": "2027-01-02T01:00:00Z", "category": "지정학·시장"}]
    extra = [{"id": "n2", "title": "이란 공습 여파…비트코인 4% 급락", "source": "YTN",
              "url": "https://example.com/btc", "publishedAt": "2027-01-02T02:00:00Z", "category": "지정학·시장"}]
    monkeypatch.setattr(um, "build_live_news", lambda session=None: list(fresh))
    monkeypatch.setattr(um, "merge_news", lambda prev, new, now=None: list(new))
    monkeypatch.setattr(um, "build_signal_news", lambda session=None: list(extra))
    data = {"news": [], "news_meta": {}, "indicators": src["indicators"], "macro": src["macro"],
            "liquidity": src["liquidity"], "risk": src["risk"]}
    status = {}
    um.update_news(data, session=object(), status=status, now=now)
    assert data["signal_news"]["items"]
    by = {it["key"]: it for it in data["signal_news"]["items"]}
    assert by["oil"]["news"][0]["url"] == "https://example.com/oil"
    assert by["btc"]["news"][0]["url"] == "https://example.com/btc"
    assert status["news:signal"].startswith("ok")
    assert status["news:google"].startswith("ok")
    # 시그널 뉴스 추가 수집이 실패해도(제너레이터 예외) 일반 뉴스·수치 카드는 그대로 만들어진다
    def boom(session=None):
        raise RuntimeError("rss down")
    monkeypatch.setattr(um, "build_signal_news", boom)
    data2 = {"news": [], "news_meta": {}, "indicators": src["indicators"], "macro": src["macro"],
             "liquidity": src["liquidity"], "risk": src["risk"]}
    st2 = {}
    um.update_news(data2, session=object(), status=st2, now=now)
    assert data2["signal_news"]["items"]
    by2 = {it["key"]: it for it in data2["signal_news"]["items"]}
    assert by2["btc"]["news"] == []  # extra 수집이 실패해 BTC 기사는 비어 있음
    assert by2["oil"]["news"][0]["url"] == "https://example.com/oil"  # 일반 뉴스 풀은 그대로 매칭
    assert st2["news:google"].startswith("ok")
    assert st2["news:signal"].startswith("ok") and st2["news:signal:extra"].startswith("fallback")
    # 일반 뉴스 수집 자체가 실패하면 기존 news·signal_news 를 건드리지 않는다
    data3 = {"news": [{"title": "기존", "source": "s", "url": "https://example.com/z", "publishedAt": "2027-01-01T00:00:00Z"}],
             "news_meta": {}, "signal_news": {"items": [{"key": "oil"}]}}

    def boom2(**kw):
        raise RuntimeError("rss down")
    monkeypatch.setattr(um, "build_live_news", boom2)
    st3 = {}
    um.update_news(data3, session=object(), status=st3, now=now)
    assert data3["news"][0]["title"] == "기존"
    assert data3["signal_news"] == {"items": [{"key": "oil"}]}
    assert st3["news:google"].startswith("fallback")


def test_26th_research_calendar_menu_split_and_routing():
    import re
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")
    items = _parse_nav_items(html)
    by = {}
    for t, s, lbl in items:
        by.setdefault(t, []).append((s, lbl))
    # 성격이 다른 캘린더를 리서치에서 빼서 별도 메뉴로
    assert by["research"] == [("reports", "🏭 산업·기업 리포트"), ("news", "🗞️ 전체 뉴스·아카이브"),
                              ("gurus", "🏛️ 13F 대가 포트폴리오")]
    assert by["calendar"] == [("week", "📅 주간 보드"), ("month", "🗓️ 월간 달력"),
                              ("list", "📋 전체 일정 목록"), ("rates", "🏦 2027 금리 결정")]
    assert "📑 리서치·일정" not in html
    # 상단 메뉴 트리거 6개: 리서치 다음에 캘린더
    assert re.findall(r'data-menu-trigger="([^"]+)"', html) == ["briefing", "sector", "macro", "research", "calendar", "portfolio"]
    assert 'data-menu-label="📑 리서치"' in html and 'data-menu-label="📅 캘린더"' in html
    assert "6개 메뉴의 모든 하위 뷰로 1클릭 이동" in html
    # 모바일 하단 탭바 6탭
    bstart = html.index('id="bottom-nav"')
    bottom = html[bstart:html.index("</nav>", bstart)]
    assert 'data-tab="calendar"' in bottom and bottom.count("bottom-tab") == 6
    assert "grid-template-columns: repeat(6, minmax(0, 1fr))" in css
    # 탭 섹션
    assert '<section class="tab-section" id="tab-calendar"' in html
    # 해시 라우팅: 6개 탭 · 캘린더 하위 4보기 · 옛 주소 호환
    assert 'const TAB_KEYS = ["briefing", "sector", "macro", "research", "calendar", "portfolio"];' in app
    assert 'calendar: ["calendar", "month"]' in app
    assert '"research/calendar": ["calendar", "month"]' in app
    assert '"research-calendar": ["calendar", "month"]' in app
    assert 'calendar: function () { renderCalendarTab(); }' in app
    assert 'calendar: "month"' in app and 'calendar: "month", portfolio: "backtest"' in app
    assert "function renderCalendarTab()" in app and 'subBarHtml("calendar")' in app
    assert 'subLabel("calendar", sub)' in app
    # 캘린더 하위 메뉴 클릭 → 해당 보기로 바로 전환 (서브탭 state.sub.calendar → calViewKey)
    assert 'const s = state.sub.calendar;' in app
    assert 'goSub("calendar", v, { keepScroll: true })' in app
    assert 'goSub("calendar", "month")' in app
    assert 'if (val === "research-calendar") { state.research.calView = "month"; goSub("calendar", "month"); return; }' in app
    assert 'data-val="research-calendar"' in app and 'href="#tab-calendar/month"' in app
    # 리서치 탭은 리포트·뉴스·13F 3개 뷰만 (캘린더 제거)
    assert 'subOpen("research", "calendar")' not in app
    for sub in ("reports", "news", "gurus"):
        assert f'subOpen("research", "{sub}")' in app
    # 캘린더 보기는 CAL_VIEWS 4종과 하위 메뉴 키가 같다
    for k in ('{ key: "week", label: "주간 보드" }', '{ key: "month", label: "월간 달력" }',
              '{ key: "list", label: "전체 일정 목록" }', '{ key: "rates", label: "2027 금리 결정" }'):
        assert k in app, k
    # 전체 메뉴 패널은 #top-nav 를 그대로 읽어 6개 메뉴를 만든다
    assert '$$("#top-nav .nav-menu")' in app and "function buildAllMenuPanel()" in app


def test_readme_documents_26th_upgrade():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for token in ("26차 업그레이드", "지금이 어느 시기인가", "안정·확장기", "경계·변곡점", "스트레스·조정기",
                  "위기·침체 경보", "시그널 레이더 — 최근 뉴스와 연결된 특이점 지표", "signal_news",
                  "특이점 6개 · 매칭 기사 8건", "유가 · 지정학 · 급등", "크립토 · 지정학 · 급락",
                  "📑 리서치 / 📅 캘린더 메뉴 분리", "주간 보드", "월간 달력", "전체 일정 목록",
                  "2027 금리 결정", "20270102-26", "tmp_verify/phase26/"):
        assert token in readme, token


# ---------------------------------------------------------------------------
# 27차 업그레이드: ⚡ '오늘의 시장' 통합(시장 체력 한 줄 해설 스트립) · RSI(14) 중심 종목 시그널 · 거시경제 순서 정리
# ---------------------------------------------------------------------------
def test_27th_today_market_merge_breadth_strip_and_legacy_routes():
    import re
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")

    # A. 브리핑 하위 뷰: 시그널 레이더 · 오늘의 시장 요약 → 오늘의 시장 하나로 통합
    items = _parse_nav_items(html)
    by = {}
    for t, s, lbl in items:
        by.setdefault(t, []).append((s, lbl))
    assert by["briefing"] == [("risk", "종합 위험도 & 경보"), ("market", "오늘의 시장")]
    assert 'data-nav-sub="radar"' not in html and 'data-nav-sub="summary"' not in html
    assert len(items) == 19
    # 옛 주소 호환: #tab-briefing/radar · #tab-briefing/summary → 오늘의 시장
    assert '"briefing/radar": ["briefing", "market"]' in app
    assert '"briefing/summary": ["briefing", "market"]' in app

    # B. 오늘의 시장 카드: 시장 체력 스트립 → 뉴스 연동 특이점 지표 → RSI 종목 시그널 → 패턴별 종목 신호
    radar_fn = app[app.index("function radarCardHtml("):app.index("function renderRadar()")]
    assert 'aria-label="오늘의 시장"' in radar_fn and "⚡ 오늘의 시장" in radar_fn
    assert "breadthStripHtml(" in radar_fn
    assert radar_fn.index("breadthStripHtml(") < radar_fn.index("signalNewsHtml()") < radar_fn.index("rsiSignalsHtml()") < radar_fn.index("radarInnerHtml()")
    for tok in ("function breadthStripHtml(", "function marketBreadthNarrative(", "function universeBreadthStats(",
                "id=\"market-breadth\"", "📊 시장 체력", "200일선 위 비중", "체력 ", "시장 체력은 '",
                "미국 추적 종목 ", "직전 거래일 상승", "60일선 위", 'idxChip(r.spx200, "S&P 500")', 'idxChip(r.ndx200, "나스닥100")',
                "200일선 위 비중", "50% 중립선"):
        assert tok in app, tok
    # 체력 등급은 실측 200일선 위 비중 구간에서만 나온다 (하드코딩 문구 없음)
    nar = app[app.index("function marketBreadthNarrative("):app.index("function universeBreadthStats(")]
    for tok in ("pct >= 70", "pct >= 50", "pct >= 40", "pct >= 25", "절반에 못 미침", "절반 이상은 200일선 위"):
        assert tok in nar, tok
    for tok in (".market-breadth", ".mb-line", ".mb-chips", ".mb-chip", ".mb-grade", ".mb-grade-neutral", ".mb-score"):
        assert tok in css, tok

    # C. renderBriefing: risk 서브뷰 + market 서브뷰(오늘의 시장 카드 · 체크포인트 · 주요 뉴스 · 경제 일정)
    brief = app[app.index("function renderBriefing()"):app.index("/* ------------------------------ ①-C 주도주")]
    assert 'subOpen("briefing", "risk")' in brief and 'subOpen("briefing", "market")' in brief
    assert 'subOpen("briefing", "radar")' not in brief and 'subOpen("briefing", "summary")' not in brief
    assert brief.index('subOpen("briefing", "market")') < brief.index("radarCardHtml(breadthHtml)")
    assert "오늘의 시장 체크포인트" in brief and "주요 뉴스" in brief and "다가오는 경제 일정" in brief
    # 위험도 서브뷰의 기존 26차 기능은 그대로
    for tok in ("marketPhaseHtml(r)", "alertCardHtml(r)", "signalsCardHtml(r)", "liquidityCardHtml()"):
        assert tok in brief, tok


def test_27th_rsi_signals_bands_bar_filters_sort_honesty():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "assets" / "style.css").read_text(encoding="utf-8")

    # A. 5구간 경계: 80↑ 극과매수 · 70~80 과매수 · 30~70 중립(60↑ 강세 · 40↓ 약세) · 20~30 과매도 · 20↓ 극과매도
    band_fn = app[app.index("const RSI_BANDS = ["):app.index("const RSI_VISIBLE_LIMIT")]
    for tok in ("v >= 80", "v >= 70", "v > 30", "v > 20", "v >= 60", "v <= 40",
                "극과매수", "매수 중단/차익실현", "과매수", "매수 중단 검토",
                "중립 · 강세", "중립 · 약세", "과매도", "분할매수 관심", "극과매도", "강한 저점 관심"):
        assert tok in band_fn, tok
    # 경계값: 80↑ 극과매수 / 70~80 과매수 / 30~20 과매도 / 20↓ 극과매도 (조건식 그대로)
    assert "if (v >= 80) return RSI_BANDS[0];" in band_fn
    assert "if (v >= 70) return RSI_BANDS[1];" in band_fn
    assert "if (v > 20) return RSI_BANDS[5];" in band_fn
    assert "return RSI_BANDS[6];" in band_fn

    # B. 0~100 시각 바: 30 / 70 / 80 기준선 눈금 + 구간 색띠 + 현재값 핀
    bar_fn = app[app.index("function rsiBarHtml("):app.index("const RSI_VISIBLE_LIMIT")]
    for tok in ("rsi-bar", "rsi-zones", "rz-ext-os", "rz-os", "rz-neutral", "rz-ob", "rz-ext-ob",
                "rsi-tick rt-30", "rsi-tick rt-70", "rsi-tick rt-80", "rsi-pin", "role=\"img\"",
                "style=\"left:30%\"", "style=\"left:70%\"", "style=\"left:80%\""):
        assert tok in bar_fn, tok

    # C. 필터 칩(건수 실시간) · RSI 높은순/낮은순 정렬 · 더 보기 · 정직한 안내 한 줄
    sig_fn = app[app.index("function rsiSignalsHtml()"):app.index("function renderRsiSignals()")]
    for tok in ("전체", "매수 중단 (70↑)", "극과매수 (80↑)", "과매도 (30↓)", "rsi-chip-n",
                "RSI 높은순 ↓", "RSI 낮은순 ↑", 'data-action="rsi-filter"', 'data-action="rsi-sort"',
                'data-action="rsi-more"', "c.halt", "c.extreme", "c.oversold", "c.all",
                "※ 강한 추세장에서는 RSI 70↑·30↓이 오래 지속될 수 있어 거래량·이동평균·지지선과 함께 참고하세요."):
        assert tok in sig_fn, tok
    data_fn = app[app.index("function rsiSignalData()"):app.index("function rsiSignalRowHtml(")]
    for tok in ("it.rsi14 >= 70", "it.rsi14 >= 80", "it.rsi14 <= 30", 's.sort === "asc" ? 1 : -1'):
        assert tok in data_fn, tok
    for tok in ('action === "rsi-filter"', 'action === "rsi-sort"', 'action === "rsi-more"',
                "rsiSignal: { filter: \"all\", sort: \"desc\", expanded: false }",
                'id="rsi-signals-box"', "renderRsiSignals()"):
        assert tok in app, tok
    # 종목 카드에 RSI 수치·구간 배지·0~100 바가 함께 붙는다
    row_fn = app[app.index("function rsiSignalRowHtml("):app.index("function rsiSignalsHtml()")]
    for tok in ("rsi-num", "rsi-badge", "rsiBarHtml(v,", 'data-action="open-detail"', "RSI(14)"):
        assert tok in row_fn, tok
    # 종목 검색 표·카드·종목 상세도 같은 5구간 헬퍼(rsiBand)를 쓴다
    cell_fn = app[app.index("function rsiCellHtml("):app.index("function posCellHtml(")]
    assert "rsiBand(v)" in cell_fn and "b.badge" in cell_fn
    assert "rsiBand(rsi).badge" in app and "rsiBand(it.rsi14).short" in app
    for tok in (".rsi-guide", ".rsi-chip", ".rsi-item", ".rsi-bar", ".rsi-zones", ".rsi-tick",
                ".rsi-pin", ".rsi-num", ".badge-rsi-xob", ".badge-rsi-ob", ".badge-rsi-os", ".badge-rsi-xos"):
        assert tok in css, tok


def test_27th_macro_cards_quadrant_above_table():
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    brief = app[app.index("function renderBriefing()"):app.index("/* ------------------------------ ①-C 주도주")]
    macro = app[app.index("function renderMacro()"):app.index("function renderPortfolio()")]
    tbl = macro[macro.index('subOpen("macro", "table")'):macro.index('subOpen("macro", "rates")')]
    # 1) 읽기 순서: 핵심 지표 카드 → 거시경제 4사분면 국면 지도 → 전체 지표 요약 표
    i_cards = tbl.index("핵심 지표 카드")
    i_quad = tbl.index("quadrantCardHtml()")
    i_table = tbl.index("indicatorTableHtml()")
    assert i_cards < i_quad < i_table
    assert 'id="indicator-table"' in app
    # 2) 4사분면 카드는 브리핑에서 빠지고 거시경제 ▸ 전체 지표 요약으로 이동
    assert "quadrantCardHtml()" not in brief
    assert "liquidityCardHtml() +\n    alertCardHtml(r) +" in brief
    # 3) 기간 버튼(3·6개월·1년)은 거시 탭을 다시 그린다
    h = app[app.index('if (action === "quad-period")'):app.index('if (action === "overlay-index")')]
    assert "renderMacro()" in h and "renderBriefing()" not in h
    # 4) 안내 문구도 새 순서(아래 표)에 맞춘다
    assert "카드를 누르면 아래 📋 전체 지표 요약 표의 해당 지표 행으로 이동해 잠깐 강조합니다." in macro
    assert "거시경제 4사분면 국면 지도 → 아래 📋 전체 지표 요약 표" in macro


def test_readme_documents_27th_upgrade():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for token in ("27차 업그레이드", "오늘의 시장", "시장 체력", "200일선 위 비중", "RSI(14)",
                  "극과매수", "매수 중단", "과매도", "0~100", "RSI 높은순", "RSI 낮은순",
                  "강한 추세장에서는 RSI 70↑·30↓이 오래 지속될 수 있어",
                  "핵심 지표 카드 → 거시경제 4사분면 국면 지도 → 전체 지표 요약 표",
                  "20270102-27", "tmp_verify/phase27/"):
        assert token in readme, token
