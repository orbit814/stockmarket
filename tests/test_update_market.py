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
    monkeypatch.setattr(um, "fetch_cnn_fear_greed", boom)
    status = {}
    um.update_indicators(data, session=object(), status=status)
    for ind in data["indicators"]:
        assert ind["value"] == before[ind["id"]]
        if ind["id"] != "spread":  # 금리차는 기존 10년·2년 값에서 다시 계산된다
            assert ind["stale"] is True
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
        start = 100.0 + int(symbol[1:]) * 5
        return _chart(symbol, start, n=300, step=0.1, start_date=datetime(2025, 12, 1))

    monkeypatch.setattr(um, "fetch_yahoo_chart", fake)
    status = {}
    um.update_leaders(data, session=object(), status=status)
    assert data["leaders"]["mega"][0]["symbol"] == "M1"
    assert data["leaders"]["mega"][0]["pct" if False else "stale"] is True  # 실패 시 기존 값 유지 + stale
    assert data["leaders"]["mega"][0]["price"] == 100.0
    assert "15 ok" in status["yahoo:leaders"] and "1 fallback" in status["yahoo:leaders"]
    ytd = data["leaders"]["ytd"]["etf"]
    assert len(ytd["top"]) == 10 and len(ytd["bottom"]) == 10
    assert ytd["top"][0]["ytd"] >= ytd["top"][1]["ytd"]
    assert ytd["count"] == 12 and ytd["total"] == 12
    assert ytd["top"][0]["symbol"] == "E0"  # 테스트 차트는 E0이 가장 높은 수익률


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
    now = datetime(2026, 12, 29, 14, 30, tzinfo=timezone.utc)
    summary = um.run_update(p, session=object(), now=now, sleep=0)
    saved = json.loads(p.read_text(encoding="utf-8"))
    assert saved["updated_at"] == "2026-12-29T14:30:00Z"
    assert saved["update_status"]["sources"]["news:google"].startswith("ok")
    assert saved["news"][0]["title"] == "새 헤드라인"
    assert summary["updated_at"] == "2026-12-29T14:30:00Z"
    assert len(saved["indicators"]) == 16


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
    for u in ("sp500", "nasdaq100", "etf"):
        assert len(data["leaders"]["ytd"][u]["top"]) == 10
        assert len(data["leaders"]["ytd"][u]["bottom"]) == 10
    risk = data["risk"]
    assert 0 <= risk["score"] <= 100
    assert len(risk["groups"]) == 6
    assert len(risk["stages"]) == 3
    assert risk["recovery"]["total"] == 4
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
    assert "https://yunho417.github.io/stockmarket/" in readme
