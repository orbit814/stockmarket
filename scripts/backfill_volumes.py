# -*- coding: utf-8 -*-
"""15차 업그레이드 보조 스크립트 — 기존 market_data.json 에 거래량(천 주)만 채운다.

`update_market.py` 는 15차부터 종목별 거래량을 함께 저장한다(`history[sym]["vol"]`,
`daily["volumes"][sym]`, 단위 천 주). 이 스크립트는 그 이전에 만들어진 데이터 파일을
다시 받지 않고(전체 갱신 없이) 거래량만 채워 넣기 위한 1회성·유지보수용 도구다.
이미 거래량이 있는 종목은 `--force` 없이는 건너뛰므로 여러 번 돌려도 안전하다.

사용:
    python scripts/backfill_volumes.py                 # 거래량이 없는 종목만
    python scripts/backfill_volumes.py --force         # 전체 다시 받기
    python scripts/backfill_volumes.py --only AAPL,SPY # 일부 종목만
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import update_market as um  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
DATA_PATH = ROOT / "data" / "market_data.json"


def weekly_sums(hist_dates: list[str], volumes: dict[str, float]) -> list[int | None]:
    """주간(주 마지막 거래일까지 7일) 거래량 합계 — build_history 와 같은 규칙."""
    out: list[int | None] = []
    for d in hist_dates:
        try:
            end = datetime.strptime(d, "%Y-%m-%d").date()
        except ValueError:
            out.append(None)
            continue
        start = end - timedelta(days=6)
        total = None
        for ds, v in volumes.items():
            try:
                day = datetime.strptime(ds, "%Y-%m-%d").date()
            except ValueError:
                continue
            if start <= day <= end:
                total = (total or 0.0) + float(v)
        out.append(None if total is None else int(round(total / 1000.0)))
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=str(DATA_PATH))
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--only", default="")
    ap.add_argument("--sleep", type=float, default=0.15)
    args = ap.parse_args()

    data = json.loads(Path(args.data).read_text(encoding="utf-8"))
    daily = data.setdefault("daily", {})
    hist_all = data.setdefault("history", {})
    daily.setdefault("volumes", {})
    symbols = list((daily.get("closes") or {}).keys())
    only = [s.strip() for s in args.only.split(",") if s.strip()]
    if only:
        symbols = [s for s in symbols if s in only]

    session = um.default_session()
    done = skipped = failed = 0
    for sym in symbols:
        if not args.force and (daily["volumes"].get(sym) or (hist_all.get(sym) or {}).get("vol")):
            skipped += 1
            continue
        try:
            res = um.fetch_yahoo_chart(sym, um.LEADER_FETCH_RANGE, "1d", session=session)
        except Exception as exc:  # 네트워크 실패는 그 종목만 건너뛴다
            print(f"  ! {sym}: {str(exc)[:100]}")
            failed += 1
            continue
        vols = {p["d"]: p["v"] for p in (res.get("volumes") or []) if p.get("d") and p.get("v") is not None}
        if not vols:
            failed += 1
            continue
        market = "KR" if sym.endswith((".KS", ".KQ")) else "US"
        dates = (daily.get("dates") or {}).get(market) or []
        daily["volumes"][sym] = [
            int(round(vols[d] / 1000.0)) if vols.get(d) is not None else None for d in dates
        ]
        h = hist_all.get(sym) or {}
        if h.get("d"):
            wv = weekly_sums(h["d"], vols)
            if any(v is not None for v in wv):
                h["vol"] = wv
                hist_all[sym] = h
        done += 1
        if args.sleep:
            import time

            time.sleep(args.sleep)

    Path(args.data).write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"volumes: {done} filled · {skipped} skipped · {failed} failed → {args.data}")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
