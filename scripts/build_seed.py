#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""스냅샷 HTML(window.__SNAP__ + 정적 DOM)에서 data/market_data.json 초기 시드를 만든다.

사용법:
    python scripts/build_seed.py <스냅샷.html> [출력경로]

스냅샷 HTML 자체는 저장소에 포함하지 않는다(비공개 공유용 원본). 이 스크립트는
수집된 HTML 을 JSON 으로 변환하는 용도이며, 이후 갱신은 scripts/update_market.py 가 한다.
"""
from __future__ import annotations

import json
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from lxml import html as LH

sys.path.insert(0, str(Path(__file__).resolve().parent))
import update_market as um  # noqa: E402

KST = timezone(timedelta(hours=9))


def _text(el) -> str:
    return re.sub(r"\s+", " ", el.text_content() or "").strip()


def _num(txt: str) -> float | None:
    m = re.search(r"[-+]?\d[\d,]*(?:\.\d+)?", txt or "")
    if not m:
        return None
    try:
        return float(m.group(0).replace(",", ""))
    except ValueError:
        return None


def _iso_from_label(label: str) -> str | None:
    """'2026. 12. 29. 22:37 KST' 또는 '2026-12-23 기준' → ISO UTC."""
    if not label:
        return None
    m = re.search(r"(\d{4})\. (\d{1,2})\. (\d{1,2})\. (\d{1,2}):(\d{2}) KST", label)
    if m:
        y, mo, d, h, mi = map(int, m.groups())
        return um.iso_utc(datetime(y, mo, d, h, mi, tzinfo=KST))
    m = re.search(r"(\d{4})-(\d{1,2})-(\d{1,2})", label)
    if m:
        y, mo, d = map(int, m.groups())
        return um.iso_utc(datetime(y, mo, d, tzinfo=timezone.utc))
    return None


def parse_indicators(doc, snap) -> list[dict]:
    tab = doc.get_element_by_id("tab-indicators")
    cards = tab.xpath('./div[contains(@class,"cards")]')[1]  # 16개 전체 지표 카드
    out = []
    for card in cards:
        spark = card.xpath(".//*[@data-spark]")
        if not spark:
            continue
        key = spark[0].get("data-spark")
        cfg = um.INDICATOR_BY_ID[key]
        meta = _text(card.xpath('./p[@class="meta"]')[-1])
        if " · 출처 " in meta:
            as_of_part, source = meta.split(" · 출처 ", 1)
        else:
            as_of_part, source = meta, cfg["source"]
        as_of_label = re.sub(r"^기준\s*", "", as_of_part).strip()
        rating_el = card.xpath('.//span[@class="rating"]')
        rating = _text(rating_el[0]).lstrip(" ·") if rating_el else None
        series = um._round_series(snap["series"][key])
        value = series[-1]["v"]
        extra_el = card.xpath('./p[contains(@class,"extreme-line")]')
        changes = um.compute_changes(cfg, series)
        # 스냅샷에 표시된 변화 문구를 그대로 보존한다 (원본 앱의 기준시각 기준)
        ch_txt = _text(card.xpath('./p[@class="changes"]')[0]) if card.xpath('./p[@class="changes"]') else ""
        parts = [p.strip() for p in ch_txt.split("·")]
        for pk, idx in (("d1", 0), ("w1", 1), ("m1", 2)):
            if idx < len(parts):
                txt = re.sub(r"^(전일|1주|1개월)\s*", "", parts[idx]).strip()
                if txt:
                    changes[pk]["text"] = txt
        out.append({
            "id": key, "name": cfg["name"], "core": cfg["core"],
            "badge": _text(card.xpath('./div[@class="card-head"]/span[@class="badge"]')[0]),
            "meaning": _text(card.xpath('./p[@class="meaning"]')[0]),
            "source": source.strip(), "value": value,
            "display": um.format_value(cfg, value, rating),
            "rating": rating,
            "decimals": cfg["decimals"], "prefix": cfg["prefix"], "suffix": cfg["suffix"],
            "style": cfg["style"], "delayed": cfg["delayed"], "stale": False,
            "as_of_label": as_of_label,
            "as_of": _iso_from_label(as_of_label),
            "changes": changes,
            "extra_line": _text(extra_el[0]) if extra_el else None,
        })
    # CNN 카드의 rating 은 전체 카드에서만 표시되므로 전체 카드 기준으로 다시 채운다.
    all_cards = tab.xpath('./div[contains(@class,"cards")]')[1]
    for card in all_cards:
        if card.xpath('.//*[@data-spark="cnn"]'):
            rating_el = card.xpath('.//span[@class="rating"]')
            if rating_el:
                rating = _text(rating_el[0]).lstrip(" ·")
                for ind in out:
                    if ind["id"] == "cnn":
                        ind["rating"] = rating
                        ind["display"] = um.format_value(um.INDICATOR_BY_ID["cnn"], ind["value"], rating)
    return out


def parse_hero(y) -> dict:
    hero = y.xpath('./div[contains(@class,"hero")]')[0]
    hero_zone = _text(hero.xpath('.//p[@class="hero-zone"]')[0])
    hero_color = hero.xpath('.//p[@class="hero-zone"]')[0].get("style", "")
    m = re.search(r"color:\s*([^;]+)", hero_color)
    regime_color = m.group(1).strip() if m else "#166534"
    score_txt = _text(hero.xpath('.//div[contains(@class,"num-big")]')[0])
    score = int(re.search(r"\d+", score_txt).group(0))
    zone = _text(hero.xpath('.//div[contains(@class,"hero-score")]/div[2]')[0]) if False else None
    hs_divs = hero.xpath('.//div[contains(@class,"hero-score")]/div')
    zone = _text(hs_divs[2]) if len(hs_divs) > 2 else ""
    as_of_label = _text(hs_divs[3]) if len(hs_divs) > 3 else ""
    alert_line = _text(hero.xpath('./p')[0])
    m = re.search(r"매도·비중축소 경보:\s*(.+?)\s*(\d{4}-\d{2}-\d{2}부터)?$", alert_line)
    stage = m.group(1).strip() if m else ""
    stage_since = (m.group(2).replace("부터", "") if m and m.group(2) else None)
    cap_line = hero.xpath('./p[contains(@class,"cap-line")]')
    cap_note = _text(cap_line[0]) if cap_line else None
    cap = None
    if cap_note:
        mc = re.search(r"상한\s*(\d+)점", cap_note)
        if mc:
            cap = int(mc.group(1))

    chips = []
    for sp in hero.xpath('.//span[contains(@class,"chip") and not(contains(@class,"chip-basis")) and not(contains(@class,"chip-date"))]'):
        # hero 첫 번째 div 의 칩들 (그룹 칩 제외: b 태그 다음에 chip-basis/chip-date 가 있는 것만)
        if not sp.xpath('./span[contains(@class,"chip-date")]'):
            continue
        btxt = _text(sp.xpath('./b')[0]) if sp.xpath('./b') else ""
        basis_el = sp.xpath('./span[contains(@class,"chip-basis")]')
        date_el = sp.xpath('./span[contains(@class,"chip-date")]')
        chips.append({
            "text": btxt,
            "basis": _text(basis_el[0]) if basis_el else "",
            "date": _text(date_el[0]) if date_el else "",
            "delayed": bool(date_el and "delayed" in (date_el[0].get("class") or "")),
        })

    sig_link = hero.xpath('.//a[contains(@class,"signal-line")]')
    signals = []
    sig_section = y.xpath('./section[@id="home-signals"]')
    if sig_section:
        for li in sig_section[0].xpath('.//li'):
            sev_el = li.xpath('./span[contains(@class,"sev")]')[0]
            sev = _text(sev_el)
            color = re.search(r"background:\s*([^;]+)", sev_el.get("style", ""))
            b = _text(li.xpath('./b')[0])
            full = _text(li)
            desc = full.split("—", 1)[1].strip() if "—" in full else ""
            since_m = re.search(r"\((\d{4}-\d{2}-\d{2})부터\)", desc)
            since = since_m.group(1) if since_m else None
            desc = re.sub(r"\s*\(\d{4}-\d{2}-\d{2}부터\)", "", desc).strip()
            short = None
            if sig_link:
                sline = _text(sig_link[0])
                short = sline.replace("켜진 신호:", "").strip()
            signals.append({
                "key": None, "severity": sev, "color": color.group(1).strip() if color else ("#9a3412" if sev == "경고" else "#92400e"),
                "title": b, "desc": desc, "since": since, "short": None,
            })
    # signal-line 문구에서 각 신호의 짧은 라벨을 순서대로 추출 (원본: 'MOVE 경고 하루 +6.0pt · 10년물 경고 5.06% · MOVE 주의 88.7')
    if sig_link:
        parts = [p.strip() for p in _text(sig_link[0]).replace("켜진 신호:", "").split("·")]
        for i, sig in enumerate(signals):
            sig["short"] = parts[i] if i < len(parts) else sig["title"]

    # 그룹 점수
    groups = []
    group_keys = {"금리": "rates", "변동성": "volatility", "신용": "credit", "심리": "sentiment", "유가·달러": "oil_fx", "주식 맥락": "equity"}
    for c in hero.xpath('.//details//span[contains(@class,"chip")]'):
        t = _text(c)
        m = re.match(r"(.+?)\s+(\d+)\s+(\S+)$", t)
        if m:
            label, sc, level = m.group(1), int(m.group(2)), m.group(3)
            groups.append({"key": group_keys.get(label, label), "label": label, "score": sc, "level": level})
    hero_details = hero.xpath('./details')[0]
    headline = _text(hero_details.xpath('./p[contains(@class,"hero-line")]')[0]) if hero_details.xpath('./p[contains(@class,"hero-line")]') else ""
    summary = _text(hero_details.xpath('./p[contains(@class,"summary")]')[0]) if hero_details.xpath('./p[contains(@class,"summary")]') else ""
    return {
        "score": score, "zone": zone, "as_of_label": as_of_label,
        "regime": hero_zone, "regime_color": regime_color,
        "stage": stage, "stage_since": stage_since,
        "cap": cap, "cap_note": cap_note, "chips": chips, "signals": signals,
        "groups": groups, "headline": headline, "summary": summary,
    }


def parse_alert_section(y) -> dict:
    sec = [s for s in y.xpath('./section') if s.xpath('./h2[contains(.,"매도·비중축소 경보")]')][0]
    h2 = _text(sec.xpath('./h2')[0])
    m = re.search(r"현재 단계:\s*(.+?)\s*\((\d{4}-\d{2}-\d{2})부터\)", h2)
    stage = m.group(1) if m else None
    since = m.group(2) if m else None
    ps = sec.xpath('./p')
    status_line = _text(ps[0]) if len(ps) > 0 else ""
    next_line = _text(ps[1]).replace("다음 단계", "다음 단계", 1) if len(ps) > 1 else ""
    trend_line = _text(ps[2]) if len(ps) > 2 else ""
    # h3 + table 쌍
    stages = []
    recovery = None
    nodes = list(sec)
    for i, node in enumerate(nodes):
        if node.tag == "h3":
            title = (node.text or "").strip() or _text(node).split("(")[0].strip()
            meta_el = node.xpath('./span[@class="meta"]')
            meta = _text(meta_el[0]).strip("()") if meta_el else ""
            # 다음 요소 table
            tbl = nodes[i + 1] if i + 1 < len(nodes) and nodes[i + 1].tag == "div" else None
            conds = []
            if tbl is not None:
                for tr in tbl.xpath('.//tbody/tr'):
                    tds = [_text(td) for td in tr.xpath('./td')]
                    if len(tds) >= 4:
                        status_txt, cond, cur, dist = tds[0], tds[1], tds[2], tds[3]
                        conds.append({"met": status_txt.startswith("✓"), "condition": cond, "current": cur, "distance": dist})
            if title.startswith("다시 담기"):
                recovery = {"title": title, "conditions": conds, "meta": meta}
            else:
                mrule = re.match(r"(.+?)\s*·\s*(\d+)/(\d+)\s*충족", meta)
                rule = mrule.group(1).strip() if mrule else ""
                met_count = int(mrule.group(2)) if mrule else sum(1 for c in conds if c["met"])
                total = int(mrule.group(3)) if mrule else len(conds)
                key = {"주의": "caution", "비중 축소 검토": "reduce", "강한 위험": "strong"}.get(title, title)
                stages.append({
                    "key": key, "title": title, "rule": rule, "needed": total if "모두" in rule else 2,
                    "met_count": met_count, "total": total, "met": met_count >= (total if "모두" in rule else 2),
                    "conditions": conds,
                })
    metas = [_text(p) for p in sec.xpath('./p[contains(@class,"meta")]')]
    breadth = {}
    for mt in metas:
        mb = re.search(r"시장 폭 ([\d.]+)% \((\d+)/(\d+)종목, 기준 ([\d-]+)\) · 출처 (.+)$", mt)
        if mb:
            breadth = {"pct": float(mb.group(1)), "above": int(mb.group(2)), "total": int(mb.group(3)),
                       "date": mb.group(4), "source": mb.group(5).strip()}
    if recovery is not None:
        recovery["met_count"] = sum(1 for c in recovery["conditions"] if c["met"])
        recovery["total"] = len(recovery["conditions"])
    return {
        "stage": stage, "stage_since": since, "status_line": status_line,
        "next_line": next_line, "trend_line": trend_line,
        "stages": stages, "recovery": recovery, "breadth": breadth,
        "meta_lines": metas,
    }


def parse_relation(y, snap) -> dict | None:
    rel = [s for s in y.xpath('./section') if s.xpath('./h2[contains(.,"종합위험도와 증시 관계")]')]
    if not rel:
        return None
    svg = rel[0].xpath('.//svg')[0]
    lines = svg.xpath('./line')
    texts = [t for t in svg.xpath('./text') if _text(t) in ("90", "100", "296")]
    pts_by_label = {}
    if len(lines) >= 2 and len(texts) >= 2:
        ys = sorted(float(l.get("y1")) for l in lines)
        lab = {}
        for t in texts:
            lab[_text(t)] = float(t.get("y")) - 4.0
        if "90" in lab and "100" in lab:
            y90, y100 = lab["90"], lab["100"]
            # value = a + b*y
            b = (90.0 - 100.0) / (y90 - y100)
            a = 100.0 - b * y100
            pts_by_label = {"a": a, "b": b}
    if not pts_by_label:
        return None
    a, b = pts_by_label["a"], pts_by_label["b"]
    polys = {}
    for pl in svg.xpath('.//polyline'):
        stroke = (pl.get("stroke") or "").lower()
        pts = [tuple(map(float, p.split(","))) for p in (pl.get("points") or "").split() if "," in p]
        polys[stroke] = [round(a + b * y, 2) for _, y in pts]
    crisis = polys.get("#92400e") or []
    risk = polys.get("#b91c1c") or []
    spx_dates = [p["d"] for p in snap["series"].get("spx", [])]
    risk_pts = []
    if risk:
        dates = spx_dates[-len(risk):] if len(spx_dates) >= len(risk) else spx_dates
        for i, v in enumerate(risk):
            d = dates[i] if i < len(dates) else None
            if d:
                risk_pts.append({"d": d, "v": v})
    crisis_pts = []
    if crisis:
        end = datetime.strptime(spx_dates[-1], "%Y-%m-%d") if spx_dates else datetime(2026, 12, 28)
        n = len(crisis)
        for i, v in enumerate(crisis):
            d = (end - timedelta(days=7 * (n - 1 - i))).strftime("%Y-%m-%d")
            crisis_pts.append({"d": d, "v": v})
    legend_bs = [_text(b) for b in rel[0].xpath('.//span[contains(@class,"legend")]/b')]
    legend = {"crisis": legend_bs[0] if len(legend_bs) > 0 else None}
    return {"crisis": crisis_pts, "risk": risk_pts, "legend": legend, "note": "스냅샷 그래프에서 복원한 최근 1년 위험도 지수(시작=100)"}


def parse_ytd_views(doc) -> dict:
    panel = doc.get_element_by_id("ytd-ranking-panel")
    out = {}
    for view in panel.xpath('./div[@data-ytd-view]'):
        key = view.get("data-ytd-view")
        universe, side = key.rsplit("-", 1)
        rows = []
        for li in view.xpath('.//li[contains(@class,"rank-row") and not(contains(@class,"rank-head"))]'):
            rank_el = li.xpath('./span[contains(@class,"rank-num")]')
            sym_el = li.xpath('./span[contains(@class,"rank-symbol")]')
            main_el = li.xpath('./span[contains(@class,"rank-main")]')
            ytd_el = li.xpath('.//span[contains(@class,"rank-ytd")]')
            draw_el = li.xpath('.//span[contains(@class,"rank-draw")]')
            if not (rank_el and sym_el and main_el and ytd_el):
                continue
            name_el = main_el[0].xpath('./b')
            sect_el = main_el[0].xpath('./span[contains(@class,"rank-sector")]')
            rows.append({
                "rank": int(re.search(r"\d+", _text(rank_el[0])).group(0)),
                "symbol": _text(sym_el[0]),
                "name": _text(name_el[0]) if name_el else _text(main_el[0]),
                "sector": _text(sect_el[0]) if sect_el else "",
                "ytd": _num(_text(ytd_el[0])),
                "drawdown": _num(_text(draw_el[0])) if draw_el else None,
            })
        meta_el = view.xpath('./p[contains(@class,"meta")]')
        meta = _text(meta_el[0]) if meta_el else ""
        item = out.setdefault(universe, {"top": [], "bottom": []})
        item[side] = rows
        item["note"] = meta
        m = re.search(r"계산한\s*(\d+)개", meta)
        if m:
            item["count"] = int(m.group(1))
        m = re.search(r"구성종목\s*(\d+)개", meta)
        item["total"] = int(m.group(1)) if m else (item.get("count"))
        if universe == "etf" and item.get("count") is None:
            m = re.search(r"ETF\s*(\d+)개 전체", meta)
            if m:
                item["count"] = item["total"] = int(m.group(1))
        m = re.search(r"시세 기준\s*([^·]+?)\s*·", meta)
        if m:
            item["asOfLabel"] = m.group(1).strip()
            item["asOf"] = _iso_from_label(m.group(1))
    return out


def parse_gurus(doc) -> tuple[list[dict], str | None]:
    tab = doc.get_element_by_id("tab-stock")
    panel = tab.xpath('./section[contains(@class,"panel")]')[0]
    gurus = []
    for card in panel.xpath('.//article[contains(@class,"guru-card")]'):
        h3 = card.xpath('./h3')[0]
        firm_el = h3.xpath('./span')
        firm = _text(firm_el[0]).lstrip("· ").strip() if firm_el else ""
        name = _text(h3).split("·")[0].strip()
        meta = _text(card.xpath('./p[@class="meta"]')[0])
        m = re.search(r"기준 ([\d-]+) · 공시 ([\d-]+) · 총 (\S+) · (\d+)종목", meta)
        holdings = []
        for tr in card.xpath('.//tbody/tr'):
            tds = tr.xpath('./td')
            if len(tds) < 3:
                continue
            tk = tds[0].xpath('./b')
            nm = tds[0].xpath('./span[@class="dim"]')
            holdings.append({
                "ticker": _text(tk[0]) if tk else _text(tds[0]).split(" ")[0],
                "name": _text(nm[0]) if nm else "",
                "weight": _text(tds[1]), "change": _text(tds[2]),
            })
        sold = None
        for p in card.xpath('./p[@class="meta"]'):
            t = _text(p)
            if t.startswith("전량 매도:"):
                sold = t.replace("전량 매도:", "").strip()
        link = card.xpath('.//a')
        gurus.append({
            "name": name, "firm": firm,
            "asOf": m.group(1) if m else None, "filed": m.group(2) if m else None,
            "total": m.group(3) if m else None, "count": int(m.group(4)) if m else None,
            "holdings": holdings, "sold": sold,
            "url": link[0].get("href") if link else None,
        })
    queried = None
    for p in panel.xpath('./p[contains(@class,"meta")]'):
        t = _text(p)
        if t.startswith("대가 공시 조회"):
            queried = t
    return gurus, queried


def build(src_path: Path) -> dict:
    raw = src_path.read_text(encoding="utf-8")
    doc = LH.fromstring(raw)
    m = re.search(r"window\.__SNAP__ = (\{.*?\});\n", raw, re.S)
    if not m:
        raise SystemExit("window.__SNAP__ not found in snapshot")
    snap = json.loads(m.group(1))
    y = doc.get_element_by_id("snapshot-top")

    indicators = parse_indicators(doc, snap)
    home = doc.get_element_by_id("tab-home")
    hero = parse_hero(home)
    alert = parse_alert_section(home)
    relation = parse_relation(home, snap)

    status_line = _text(y.xpath('./p[contains(@class,"status-line")]')[0])
    market_status = re.sub(r"\s*·\s*스냅샷 생성.*$", "", status_line).strip()

    data = {
        "schema_version": 1,
        "generated_at": snap.get("generatedAt"),
        "updated_at": snap.get("generatedAt"),
        "updated_at_kst": um.kst_label(snap.get("generatedAt")),
        "market_status": market_status,
        "indicators": indicators,
        "series": {k: um._round_series(v) for k, v in snap["series"].items()},
    }
    # 위험도: 먼저 계산한 뒤 스냅샷 표시값으로 덮어써 원본과 동일하게 맞춘다.
    data["risk"] = {"stage": alert.get("stage"), "stage_since": alert.get("stage_since"),
                    "breadth": alert.get("breadth") or {}, "relation": relation}
    calc = um.compute_risk(data, today="2026-12-29")
    # 스냅샷에 표시된 값으로 덮어쓰기
    calc.update({
        "score": hero["score"], "zone": hero["zone"], "regime": hero["regime"],
        "regime_color": hero["regime_color"], "headline": hero["headline"], "summary": hero["summary"],
        "groups": hero["groups"] or calc["groups"], "cap": hero["cap"], "cap_note": hero["cap_note"],
        "stage": alert["stage"], "stage_since": alert["stage_since"],
        "status_line": alert["status_line"], "next_line": alert["next_line"], "trend_line": alert["trend_line"],
        "chips": hero["chips"] or calc["chips"], "signals": hero["signals"] or calc["signals"],
        "stages": alert["stages"] or calc["stages"], "recovery": alert["recovery"] or calc["recovery"],
        "breadth": alert["breadth"] or calc["breadth"],
        "as_of_label": hero["as_of_label"] or calc["as_of_label"],
        "relation": relation,
    })
    data["risk"] = calc

    etfs = snap.get("leadersEtfs", [])
    mega = snap.get("leadersMega", [])
    as_ofs = [e.get("asOf") for e in etfs + mega if e.get("asOf")]
    leaders = {
        "etfs": etfs, "mega": mega,
        "asOf": max(as_ofs) if as_ofs else None,
        "queriedAt": snap.get("generatedAt"),
        "big_tech_symbols": ["ANT", "AAPL", "AMZN", "META", "SPCX", "MSFT", "GOOGL", "TSLA", "NVDA"],
        "index_etf_symbols": ["SOXX", "QQQ", "SPY", "DIA", "MAGS"],
        "ytd": parse_ytd_views(doc),
    }
    data["leaders"] = leaders

    gurus, gurus_queried = parse_gurus(doc)
    data["gurus"] = gurus
    data["gurus_queried_at"] = gurus_queried

    data["news"] = snap.get("news", [])
    news_meta = {"status": "ok", "fetchedAt": snap.get("generatedAt"), "failedSummaries": 0}
    for p in doc.get_element_by_id("tab-research").xpath('.//p[@role="alert"]'):
        t = _text(p)
        mm = re.search(r"수집: (.+?KST)", t)
        if mm:
            news_meta["fetchedAtLabel"] = mm.group(1)
            iso = _iso_from_label(mm.group(1))
            if iso:
                news_meta["fetchedAt"] = iso
        mm = re.search(r"(\d+)건 실패", t)
        if mm:
            news_meta["failedSummaries"] = int(mm.group(1))
        news_meta["notice"] = t
    data["news_meta"] = news_meta

    arc = snap.get("archiveMonths", [])
    cov = snap.get("archiveCoverage", {})
    arc_note = doc.get_element_by_id("news-archive-note")
    data["archive"] = {
        "months": sorted(arc, key=lambda m: m.get("month", "")),
        "coverage": cov,
        "note": _text(arc_note) if arc_note is not None else "",
    }

    data["calendar"] = snap.get("calendar", [])
    guide = doc.get_element_by_id("tab-calendar").xpath('./details[contains(@class,"cal-guide")]')
    cal_meta = {"rangeStart": "2024-01", "rangeEnd": "2028-01"}
    if guide:
        gtxt = _text(guide[0].xpath('./summary')[0]) if guide[0].xpath('./summary') else _text(guide[0])
        cal_meta["guideTitle"] = gtxt
        cal_meta["guideBody"] = _text(guide[0].xpath('./p')[0]) if guide[0].xpath('./p') else ""
        mm = re.search(r"(\d{4}\.\d{2})\s*[~–-]\s*(\d{4}\.\d{2})", gtxt)
        if mm:
            cal_meta["rangeStart"] = mm.group(1).replace(".", "-")
            cal_meta["rangeEnd"] = mm.group(2).replace(".", "-")
    data["calendar_meta"] = cal_meta

    data["news_meta"]["source"] = "Google News RSS (스냅샷 뉴스는 원본 대시보드 수집분)"
    return data


def main() -> int:
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    src = Path(sys.argv[1])
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else (Path(__file__).resolve().parents[1] / "data" / "market_data.json")
    out.parent.mkdir(parents=True, exist_ok=True)
    data = build(src)
    out.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {out} ({out.stat().st_size:,} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
