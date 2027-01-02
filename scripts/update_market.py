#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""시장지표 대시보드 데이터 갱신 스크립트.

공개 소스에서 지표·주도주·뉴스를 수집해 data/market_data.json 을 갱신한다.
- 지표/지수/환율/ETF/빅테크: Yahoo Finance chart API (yfinance 없이 순수 HTTP)
- 미국 2년물: CNBC 실시간 + FRED DGS2 (일간 종가)
- 신용스프레드(HY·IG OAS): FRED CSV
- CNN 공포·탐욕지수: CNN dataviz JSON
- 뉴스: Google News RSS (한국어)

어떤 소스가 일시 실패해도 기존 JSON 값으로 안전하게 폴백하며, 실제 수집 시각과
지표별 기준시각·지연 여부를 JSON 에 정확히 기록한다.

사용법:
    python scripts/update_market.py                 # 전체 갱신
    python scripts/update_market.py --skip-news     # 지표/주도주만 갱신
    python scripts/update_market.py --dry-run       # 파일을 쓰지 않고 결과만 확인
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import os
import re
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import requests

import dart_client as dart

try:  # lxml 이 있으면 깨진 XML 도 복구해서 읽는다 (GitHub Actions 에서 설치됨)
    from lxml import etree as LET  # type: ignore
except Exception:  # pragma: no cover - lxml 미설치 환경
    LET = None
import xml.etree.ElementTree as ET

KST = timezone(timedelta(hours=9))
NEW_YORK = ZoneInfo("America/New_York")
SEOUL = ZoneInfo("Asia/Seoul")

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DATA_PATH = ROOT / "data" / "market_data.json"

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)
BASE_HEADERS = {
    "User-Agent": UA,
    "Accept": "*/*",
    "Accept-Language": "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7",
}
TIMEOUT = 20
# FRED 는 환경에 따라 응답이 아예 오지 않는다. 오래 붙잡지 않고 빨리 실패시켜
# 대체 소스(미 재무부 금리 CSV)로 넘어가도록 짧게 잡는다.
FRED_TIMEOUT = 8
SERIES_MAX_POINTS = 700

# 종목·ETF 상세 차트용 히스토리(최근 2년 주간 종가 + 50일·200일 이동평균선)
HISTORY_WEEKS = 104
HISTORY_YEARS = 2
LEADER_FETCH_RANGE = "3y"  # 2년 구간 시작 시점에도 200일선을 계산하려면 3년 일봉이 필요

# 대체·보강 소스
TREASURY_YIELD_URL = (
    "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/"
    "daily-treasury-rates.csv/{year}/all?type=daily_treasury_yield_curve"
    "&field_tdr_date_value={year}&page&_format=csv"
)
FOMC_CALENDAR_URL = "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm"
SLICKCHARTS_SP500_URL = "https://www.slickcharts.com/sp500"
SLICKCHARTS_NDX_URL = "https://www.slickcharts.com/nasdaq100"
BLS_API_URL = "https://api.bls.gov/publicAPI/v2/timeseries/data/{series}"
BLS_SERIES = {
    "cpi": "CUUR0000SA0",          # CPI-U 전 도시 소비자 물가지수 (계절조정 전)
    "unemployment": "LNS14000000",  # 실업률
    "payrolls": "CES0000000001",    # 비농업 총고용 (천명)
}

MONTH_NAMES = {
    name.lower(): i
    for i, name in enumerate(
        ["January", "February", "March", "April", "May", "June",
         "July", "August", "September", "October", "November", "December"], 1
    )
}

# ---------------------------------------------------------------------------
# 지표 설정 (스냅샷 HTML 의 카드 메타데이터와 동일)
# style: bp(금리 bp) | pt(포인트+%) | abs(값+%)
# ---------------------------------------------------------------------------
INDICATOR_CONFIG = [
    {
        "id": "us10y", "name": "미국 10년물 금리", "core": True,
        "badge": "장중 시세 · 출처 지연 가능",
        "meaning": "주식 가격을 정하는 할인율 — 오르면 주식 부담이 커져요",
        "source": "Yahoo Finance (^TNX)", "fetch": ("yahoo", "^TNX", "3y"),
        "decimals": 2, "prefix": "", "suffix": "%", "style": "bp", "delayed": False,
    },
    {
        "id": "us2y", "name": "미국 2년물 금리", "core": False,
        "badge": "최신값 장중 · 차트는 일간 종가",
        "meaning": "FOMC·물가 발표 전후, 연준 금리 인하·인상 기대가 바뀌는지 볼 때",
        "source": "CNBC (최신) · FRED DGS2 (일간 종가)", "fetch": ("cnbc_fred",),
        "decimals": 2, "prefix": "", "suffix": "%", "style": "bp", "delayed": False,
    },
    {
        "id": "spread", "name": "10년-2년 금리차", "core": False,
        "badge": "최신값은 양쪽 최신 시세 차이(기준시각 다를 수 있음) · 차트·변화는 같은 날짜 종가",
        "meaning": "장기·단기 금리 차이 — 음수(역전)면 경기 둔화 우려를 읽어요",
        "source": "10년물 − 2년물 (최신값은 양쪽 최신 시세 차이 — 기준시각이 다를 수 있음, 차트·변화는 같은 날짜 종가)",
        "fetch": ("derived_spread",),
        "decimals": 2, "prefix": "", "suffix": "%p", "style": "bp", "delayed": False,
    },
    {
        "id": "vix", "name": "VIX (주식 변동성)", "core": True,
        "badge": "장중 시세 · 출처 지연 가능",
        "meaning": "주식시장 불안 온도계",
        "source": "Yahoo Finance (^VIX, Cboe)", "fetch": ("yahoo", "^VIX", "3y"),
        "decimals": 1, "prefix": "", "suffix": "", "style": "pt", "delayed": False,
    },
    {
        "id": "move", "name": "MOVE (채권 변동성)", "core": True,
        "badge": "장중 시세 · 출처 지연 가능",
        "meaning": "채권시장 불안 온도계",
        "source": "Yahoo Finance (^MOVE, ICE BofA)", "fetch": ("yahoo", "^MOVE", "3y"),
        "decimals": 1, "prefix": "", "suffix": "", "style": "pt", "delayed": False,
    },
    {
        "id": "hy", "name": "하이일드 신용스프레드 (HY OAS)", "core": True,
        "badge": "일간 공표 · 실시간 아님 (보통 1영업일 지연)",
        "meaning": "기업이 돈 빌리기 어려워지는지 보여주는 신호",
        "source": "FRED BAMLH0A0HYM2 (ICE BofA)", "fetch": ("fred", "BAMLH0A0HYM2"),
        "decimals": 2, "prefix": "", "suffix": "%", "style": "bp", "delayed": True,
    },
    {
        "id": "ig", "name": "투자등급 신용스프레드 (IG OAS)", "core": False,
        "badge": "일간 공표 · 실시간 아님 (보통 1영업일 지연)",
        "meaning": "우량 기업까지 돈 빌리기 어려워지는지 보는 신호",
        "source": "FRED BAMLC0A0CM (ICE BofA)", "fetch": ("fred", "BAMLC0A0CM"),
        "decimals": 2, "prefix": "", "suffix": "%", "style": "bp", "delayed": True,
    },
    {
        "id": "cnn", "name": "CNN 공포·탐욕지수", "core": True,
        "badge": "CNN 갱신 주기 따름 · 지연 가능",
        "meaning": "투자자 심리 — 10 미만은 특별히 주목하는 극단 공포·투매 구간",
        "source": "CNN Fear & Greed Index", "fetch": ("cnn",),
        "decimals": 1, "prefix": "", "suffix": "", "style": "pt", "delayed": False,
    },
    {
        "id": "wti", "name": "WTI 유가", "core": False,
        "badge": "장중 시세 · 출처 지연 가능",
        "meaning": "기름값 — 오르면 물가와 금리 부담이 커져요",
        "source": "Yahoo Finance (CL=F, NYMEX 선물)", "fetch": ("yahoo", "CL=F", "3y"),
        "decimals": 1, "prefix": "$", "suffix": "", "style": "abs", "delayed": False,
    },
    {
        "id": "dxy", "name": "달러인덱스 (DXY)", "core": False,
        "badge": "장중 시세 · 출처 지연 가능",
        "meaning": "달러의 힘 — 강하면 한국·신흥국 시장에 부담이에요",
        "source": "Yahoo Finance (DX-Y.NYB, ICE)", "fetch": ("yahoo", "DX-Y.NYB", "3y"),
        "decimals": 1, "prefix": "", "suffix": "", "style": "abs", "delayed": False,
    },
    {
        "id": "usdkrw", "name": "원/달러 환율", "core": False,
        "badge": "장중 시세 · 출처 지연 가능",
        "meaning": "원화 가치 — 오르면 원화 약세예요",
        "source": "Yahoo Finance (KRW=X)", "fetch": ("yahoo", "KRW=X", "3y"),
        "decimals": 0, "prefix": "", "suffix": "원", "style": "abs", "delayed": False,
    },
    {
        "id": "spx", "name": "S&P 500", "core": False,
        "badge": "장중 시세 · 출처 지연 가능",
        "meaning": "미국 대표 500개 기업의 주가 흐름",
        "source": "Yahoo Finance (^GSPC)", "fetch": ("yahoo", "^GSPC", "3y"),
        "decimals": 0, "prefix": "", "suffix": "", "style": "abs", "delayed": False,
    },
    {
        "id": "ndx", "name": "나스닥100", "core": False,
        "badge": "장중 시세 · 출처 지연 가능",
        "meaning": "나스닥 대형 기술주 100개 기업 지수 (나스닥 종합과 구분)",
        "source": "Yahoo Finance (^NDX)", "fetch": ("yahoo", "^NDX", "3y"),
        "decimals": 0, "prefix": "", "suffix": "", "style": "abs", "delayed": False,
    },
    {
        "id": "ixic", "name": "나스닥 종합", "core": False,
        "badge": "장중 시세 · 출처 지연 가능",
        "meaning": "기술주 중심 주가 흐름 — 금리에 민감해요",
        "source": "Yahoo Finance (^IXIC)", "fetch": ("yahoo", "^IXIC", "3y"),
        "decimals": 0, "prefix": "", "suffix": "", "style": "abs", "delayed": False,
    },
    {
        "id": "kospi", "name": "코스피 (KOSPI)", "core": False,
        "badge": "장중 시세 · 출처 지연 가능 · 한국 장 마감·휴장 시 마지막 체결가",
        "meaning": "한국 대형주 중심 대표 지수 — 참고용 보조 지표예요 (점수·경보 미반영)",
        "source": "Yahoo Finance (^KS11)", "fetch": ("yahoo", "^KS11", "3y"),
        "decimals": 2, "prefix": "", "suffix": "", "style": "abs", "delayed": False,
    },
    {
        "id": "kosdaq", "name": "코스닥 (KOSDAQ)", "core": False,
        "badge": "장중 시세 · 출처 지연 가능 · 한국 장 마감·휴장 시 마지막 체결가",
        "meaning": "한국 중소·성장주 중심 지수 — 참고용 보조 지표예요 (점수·경보 미반영)",
        "source": "Yahoo Finance (^KQ11)", "fetch": ("yahoo", "^KQ11", "3y"),
        "decimals": 2, "prefix": "", "suffix": "", "style": "abs", "delayed": False,
    },
]
INDICATOR_BY_ID = {c["id"]: c for c in INDICATOR_CONFIG}

CNN_RATING_KO = {
    "extreme fear": "극단 공포",
    "fear": "공포",
    "neutral": "중립",
    "greed": "탐욕",
    "extreme greed": "극단 탐욕",
}

# ---------------------------------------------------------------------------
# 국내 대표주·ETF 설정 (Yahoo Finance .KS 심볼 · 시장 구분 market="KR")
#   - 미국 74종목·ETF 와 별도 목록(leaders.kr)으로 저장한다.
#   - 시가총액은 Yahoo chart API 가 제공하지 않아 국내 종목은 시총 순위·트리맵에서 제외한다.
# ---------------------------------------------------------------------------
KR_STOCKS = [
    {"symbol": "005930.KS", "name": "삼성전자", "sector": "반도체"},
    {"symbol": "000660.KS", "name": "SK하이닉스", "sector": "반도체"},
    {"symbol": "373220.KS", "name": "LG에너지솔루션", "sector": "2차전지"},
    {"symbol": "207940.KS", "name": "삼성바이오로직스", "sector": "바이오"},
    {"symbol": "005380.KS", "name": "현대차", "sector": "자동차"},
    {"symbol": "012450.KS", "name": "한화에어로스페이스", "sector": "방산"},
    {"symbol": "267260.KS", "name": "HD현대일렉트릭", "sector": "전력기기"},
    {"symbol": "035420.KS", "name": "NAVER", "sector": "인터넷"},
    {"symbol": "105560.KS", "name": "KB금융", "sector": "금융"},
    {"symbol": "005490.KS", "name": "POSCO홀딩스", "sector": "철강·소재"},
]
KR_ETFS = [
    {"symbol": "069500.KS", "name": "KODEX 200", "theme": "코스피200", "group": "시장"},
    {"symbol": "360750.KS", "name": "TIGER 미국S&P500", "theme": "미국 S&P 500", "group": "국가"},
    {"symbol": "133690.KS", "name": "TIGER 미국나스닥100", "theme": "미국 나스닥100", "group": "국가"},
    {"symbol": "396500.KS", "name": "TIGER 반도체TOP10", "theme": "반도체 TOP10", "group": "섹터"},
    {"symbol": "091160.KS", "name": "KODEX 반도체", "theme": "반도체", "group": "섹터"},
    {"symbol": "305720.KS", "name": "KODEX 2차전지산업", "theme": "2차전지 산업", "group": "테마"},
]
KR_ASSET_COUNT = len(KR_STOCKS) + len(KR_ETFS)

# ---------------------------------------------------------------------------
# 23차: 종목 유니버스 확충 — data/universe.json (전체 250~300종목 스냅샷)
#   - 기존 추적 90종목(leaders)은 market_data.json 에 그대로 두고(3MB 상한·기존 화면 호환),
#     검색·비교·포트폴리오·상세 모달용 확충 종목은 별도 data/universe.json 에 저장한다.
#   - 아래 목록은 "추가" 종목만 정의한다. 기존 90종목 메타는 data["leaders"] 에서 읽어 합친다.
#   - Yahoo Finance chart API 로 실제 조회에 성공한 종목만 포함하고, 실패는 추정하지 않는다.
# ---------------------------------------------------------------------------
UNIVERSE_FETCH_RANGE = "2y"      # YTD·1년 수익률·200일선 계산에 충분한 2년 일봉
UNIVERSE_DAILY_DAYS = 252        # universe.json 에 저장하는 종목별 일간 종가·거래량(최근 1년)
UNIVERSE_MAX_WORKERS = 8         # 병렬 수집 동시 요청 수(과도한 동시 요청 방지)
UNIVERSE_RETRIES = 2             # 실패 시 재시도 횟수(지수 백오프)
UNIVERSE_RETRY_BASE = 0.5        # 재시도 대기 기본(초) — 0.5s → 1.0s

UNIVERSE_US_STOCKS = [
    {"symbol": "INTC", "name": "인텔", "sector": "기술"},
    {"symbol": "QCOM", "name": "퀄컴", "sector": "기술"},
    {"symbol": "TXN", "name": "텍사스인스트루먼트", "sector": "기술"},
    {"symbol": "LRCX", "name": "램리서치", "sector": "기술"},
    {"symbol": "KLAC", "name": "KLA", "sector": "기술"},
    {"symbol": "AMAT", "name": "어플라이드머티어리얼즈", "sector": "기술"},
    {"symbol": "ASML", "name": "ASML", "sector": "기술"},
    {"symbol": "ARM", "name": "ARM", "sector": "기술"},
    {"symbol": "MRVL", "name": "마벨테크놀로지", "sector": "기술"},
    {"symbol": "SMCI", "name": "슈퍼마이크로", "sector": "기술"},
    {"symbol": "ANET", "name": "아리스타네트웍스", "sector": "기술"},
    {"symbol": "PANW", "name": "팔로알토네트웍스", "sector": "기술"},
    {"symbol": "CRWD", "name": "크라우드스트라이크", "sector": "기술"},
    {"symbol": "NET", "name": "클라우드플레어", "sector": "기술"},
    {"symbol": "SNOW", "name": "스노우플레이크", "sector": "기술"},
    {"symbol": "DDOG", "name": "데이터독", "sector": "기술"},
    {"symbol": "MDB", "name": "몽고DB", "sector": "기술"},
    {"symbol": "NOW", "name": "서비스나우", "sector": "기술"},
    {"symbol": "ADBE", "name": "어도비", "sector": "기술"},
    {"symbol": "IBM", "name": "IBM", "sector": "기술"},
    {"symbol": "INTU", "name": "인튜이트", "sector": "기술"},
    {"symbol": "APP", "name": "앱러빈", "sector": "기술"},
    {"symbol": "UBER", "name": "우버", "sector": "경기소비재"},
    {"symbol": "ABNB", "name": "에어비앤비", "sector": "경기소비재"},
    {"symbol": "BKNG", "name": "부킹홀딩스", "sector": "경기소비재"},
    {"symbol": "SHOP", "name": "쇼피파이", "sector": "기술"},
    {"symbol": "MELI", "name": "메르카도리브레", "sector": "경기소비재"},
    {"symbol": "SE", "name": "씨리미티드", "sector": "기술"},
    {"symbol": "COIN", "name": "코인베이스", "sector": "금융"},
    {"symbol": "MSTR", "name": "스트래티지", "sector": "기술"},
    {"symbol": "HOOD", "name": "로빈후드", "sector": "금융"},
    {"symbol": "SOFI", "name": "소파이", "sector": "금융"},
    {"symbol": "PYPL", "name": "페이팔", "sector": "금융"},
    {"symbol": "XYZ", "name": "블록", "sector": "금융"},
    {"symbol": "GS", "name": "골드만삭스", "sector": "금융"},
    {"symbol": "MS", "name": "모건스탠리", "sector": "금융"},
    {"symbol": "BLK", "name": "블랙록", "sector": "금융"},
    {"symbol": "C", "name": "씨티그룹", "sector": "금융"},
    {"symbol": "SCHW", "name": "찰스슈왑", "sector": "금융"},
    {"symbol": "NVO", "name": "노보노디스크", "sector": "헬스케어"},
    {"symbol": "MRK", "name": "머크", "sector": "헬스케어"},
    {"symbol": "PFE", "name": "화이자", "sector": "헬스케어"},
    {"symbol": "TMO", "name": "써모피셔", "sector": "헬스케어"},
    {"symbol": "ISRG", "name": "인튜이티브서지컬", "sector": "헬스케어"},
    {"symbol": "LOW", "name": "로우스", "sector": "경기소비재"},
    {"symbol": "TGT", "name": "타깃", "sector": "경기소비재"},
    {"symbol": "NKE", "name": "나이키", "sector": "경기소비재"},
    {"symbol": "SBUX", "name": "스타벅스", "sector": "경기소비재"},
    {"symbol": "MCD", "name": "맥도날드", "sector": "경기소비재"},
    {"symbol": "PEP", "name": "펩시코", "sector": "필수소비재"},
    {"symbol": "PM", "name": "필립모리스", "sector": "필수소비재"},
    {"symbol": "CAT", "name": "캐터필러", "sector": "산업재"},
    {"symbol": "DE", "name": "디어", "sector": "산업재"},
    {"symbol": "GE", "name": "GE에어로스페이스", "sector": "산업재"},
    {"symbol": "RTX", "name": "RTX", "sector": "산업재"},
    {"symbol": "LMT", "name": "록히드마틴", "sector": "산업재"},
    {"symbol": "BA", "name": "보잉", "sector": "산업재"},
    {"symbol": "HON", "name": "허니웰", "sector": "산업재"},
    {"symbol": "UNP", "name": "유니언퍼시픽", "sector": "산업재"},
    {"symbol": "UPS", "name": "UPS", "sector": "산업재"},
    {"symbol": "NEE", "name": "넥스트에라에너지", "sector": "유틸리티"},
    {"symbol": "CEG", "name": "컨스텔레이션에너지", "sector": "유틸리티"},
    {"symbol": "VST", "name": "비스트라", "sector": "유틸리티"},
    {"symbol": "CVX", "name": "셰브론", "sector": "에너지"},
    {"symbol": "COP", "name": "코노코필립스", "sector": "에너지"},
    {"symbol": "OXY", "name": "옥시덴탈", "sector": "에너지"},
    {"symbol": "LIN", "name": "린데", "sector": "소재"},
    {"symbol": "FCX", "name": "프리포트맥모란", "sector": "소재"},
    {"symbol": "NEM", "name": "뉴몬트", "sector": "소재"},
    {"symbol": "DIS", "name": "월트디즈니", "sector": "커뮤니케이션"},
    {"symbol": "SPOT", "name": "스포티파이", "sector": "커뮤니케이션"},
    {"symbol": "RBLX", "name": "로블록스", "sector": "커뮤니케이션"},
    {"symbol": "TMUS", "name": "T모바일", "sector": "커뮤니케이션"},
    {"symbol": "VZ", "name": "버라이즌", "sector": "커뮤니케이션"},
    {"symbol": "T", "name": "AT&T", "sector": "커뮤니케이션"},
    {"symbol": "F", "name": "포드", "sector": "자동차"},
    {"symbol": "GM", "name": "제너럴모터스", "sector": "자동차"},
    {"symbol": "RIVN", "name": "리비안", "sector": "자동차"},
    {"symbol": "ACN", "name": "액센츄어", "sector": "기술"},
    {"symbol": "DELL", "name": "델테크놀로지", "sector": "기술"},
    {"symbol": "ADI", "name": "아날로그디바이스", "sector": "기술"},
    {"symbol": "NXPI", "name": "NXP반도체", "sector": "기술"},
    {"symbol": "SNPS", "name": "시놉시스", "sector": "기술"},
    {"symbol": "CDNS", "name": "케이던스디자인", "sector": "기술"},
    {"symbol": "ZS", "name": "지스케일러", "sector": "기술"},
    {"symbol": "DASH", "name": "도어대시", "sector": "경기소비재"},
    {"symbol": "CVNA", "name": "카바나", "sector": "경기소비재"},
    {"symbol": "RDDT", "name": "레딧", "sector": "커뮤니케이션"},
    {"symbol": "BABA", "name": "알리바바", "sector": "경기소비재"},
    {"symbol": "MCO", "name": "무디스", "sector": "금융"},
    {"symbol": "ICE", "name": "인터컨티넨탈익스체인지", "sector": "금융"},
    {"symbol": "COF", "name": "캐피털원", "sector": "금융"},
    {"symbol": "AMGN", "name": "암젠", "sector": "헬스케어"},
    {"symbol": "GILD", "name": "길리어드사이언스", "sector": "헬스케어"},
    {"symbol": "VRTX", "name": "버텍스제약", "sector": "헬스케어"},
    {"symbol": "ABT", "name": "애보트", "sector": "헬스케어"},
    {"symbol": "TJX", "name": "TJX", "sector": "경기소비재"},
    {"symbol": "MAR", "name": "메리어트", "sector": "경기소비재"},
    {"symbol": "MDLZ", "name": "몬델리즈", "sector": "필수소비재"},
    {"symbol": "NOC", "name": "노스롭그루먼", "sector": "산업재"},
]

UNIVERSE_US_ETFS = [
    {"symbol": "VOO", "name": "뱅가드 S&P 500", "theme": "뱅가드 S&P 500", "group": "시장"},
    {"symbol": "QQQM", "name": "나스닥100 (QQQM)", "theme": "나스닥100 (QQQM)", "group": "시장"},
    {"symbol": "SCHD", "name": "미국 배당주 (SCHD)", "theme": "미국 배당주", "group": "테마"},
    {"symbol": "JEPI", "name": "커버드콜 배당 (JEPI)", "theme": "커버드콜 배당", "group": "테마"},
    {"symbol": "TQQQ", "name": "나스닥100 3배 (TQQQ)", "theme": "나스닥100 3배 레버리지", "group": "테마"},
    {"symbol": "SOXL", "name": "반도체 3배 (SOXL)", "theme": "반도체 3배 레버리지", "group": "테마"},
    {"symbol": "VTI", "name": "미국 전체시장 (VTI)", "theme": "미국 전체시장", "group": "시장"},
    {"symbol": "IBIT", "name": "비트코인 현물 (IBIT)", "theme": "비트코인 현물", "group": "테마"},
]

UNIVERSE_KR_STOCKS = [
    {"symbol": "035720.KS", "name": "카카오", "sector": "인터넷"},
    {"symbol": "068270.KS", "name": "셀트리온", "sector": "바이오"},
    {"symbol": "000270.KS", "name": "기아", "sector": "자동차"},
    {"symbol": "012330.KS", "name": "현대모비스", "sector": "자동차"},
    {"symbol": "006400.KS", "name": "삼성SDI", "sector": "2차전지"},
    {"symbol": "028260.KS", "name": "삼성물산", "sector": "지주"},
    {"symbol": "055550.KS", "name": "신한지주", "sector": "금융"},
    {"symbol": "086790.KS", "name": "하나금융지주", "sector": "금융"},
    {"symbol": "316140.KS", "name": "우리금융지주", "sector": "금융"},
    {"symbol": "138040.KS", "name": "메리츠금융지주", "sector": "금융"},
    {"symbol": "015760.KS", "name": "한국전력", "sector": "유틸리티"},
    {"symbol": "096770.KS", "name": "SK이노베이션", "sector": "에너지"},
    {"symbol": "017670.KS", "name": "SK텔레콤", "sector": "통신"},
    {"symbol": "030200.KS", "name": "KT", "sector": "통신"},
    {"symbol": "066570.KS", "name": "LG전자", "sector": "전자·가전"},
    {"symbol": "051910.KS", "name": "LG화학", "sector": "화학"},
    {"symbol": "034020.KS", "name": "두산에너빌리티", "sector": "전력기기"},
    {"symbol": "329180.KS", "name": "HD현대중공업", "sector": "조선"},
    {"symbol": "042660.KS", "name": "한화오션", "sector": "조선"},
    {"symbol": "010140.KS", "name": "삼성중공업", "sector": "조선"},
    {"symbol": "079550.KS", "name": "LIG넥스원", "sector": "방산"},
    {"symbol": "064350.KS", "name": "현대로템", "sector": "방산"},
    {"symbol": "010130.KS", "name": "고려아연", "sector": "비철금속"},
    {"symbol": "259960.KS", "name": "크래프톤", "sector": "게임"},
    {"symbol": "352820.KS", "name": "하이브", "sector": "엔터테인먼트"},
    {"symbol": "090430.KS", "name": "아모레퍼시픽", "sector": "화장품"},
    {"symbol": "033780.KS", "name": "KT&G", "sector": "필수소비재"},
    {"symbol": "003490.KS", "name": "대한항공", "sector": "항공"},
    {"symbol": "011200.KS", "name": "HMM", "sector": "해운"},
    {"symbol": "003230.KS", "name": "삼양식품", "sector": "식품"},
    {"symbol": "278470.KS", "name": "에이피알", "sector": "화장품"},
    {"symbol": "032830.KS", "name": "삼성생명", "sector": "보험"},
    {"symbol": "000810.KS", "name": "삼성화재", "sector": "보험"},
    {"symbol": "009150.KS", "name": "삼성전기", "sector": "전자부품"},
    {"symbol": "018260.KS", "name": "삼성에스디에스", "sector": "IT서비스"},
    {"symbol": "003550.KS", "name": "LG", "sector": "지주"},
    {"symbol": "034730.KS", "name": "SK", "sector": "지주"},
    {"symbol": "402340.KS", "name": "SK스퀘어", "sector": "지주"},
    {"symbol": "003670.KS", "name": "포스코퓨처엠", "sector": "2차전지"},
    {"symbol": "000880.KS", "name": "한화", "sector": "지주"},
    {"symbol": "272210.KS", "name": "한화시스템", "sector": "방산"},
    {"symbol": "000720.KS", "name": "현대건설", "sector": "건설"},
    {"symbol": "047040.KS", "name": "대우건설", "sector": "건설"},
    {"symbol": "010950.KS", "name": "S-Oil", "sector": "에너지"},
    {"symbol": "016360.KS", "name": "삼성증권", "sector": "금융"},
    {"symbol": "323410.KS", "name": "카카오뱅크", "sector": "금융"},
    {"symbol": "377300.KS", "name": "카카오페이", "sector": "금융"},
    {"symbol": "051900.KS", "name": "LG생활건강", "sector": "화장품"},
    {"symbol": "271560.KS", "name": "오리온", "sector": "식품"},
    {"symbol": "097950.KS", "name": "CJ제일제당", "sector": "식품"},
    {"symbol": "004370.KS", "name": "농심", "sector": "식품"},
    {"symbol": "139480.KS", "name": "이마트", "sector": "유통"},
    {"symbol": "000100.KS", "name": "유한양행", "sector": "바이오"},
    {"symbol": "128940.KS", "name": "한미약품", "sector": "바이오"},
    {"symbol": "326030.KS", "name": "SK바이오팜", "sector": "바이오"},
    {"symbol": "302440.KS", "name": "SK바이오사이언스", "sector": "바이오"},
    {"symbol": "454910.KS", "name": "두산로보틱스", "sector": "로봇"},
    {"symbol": "307950.KS", "name": "현대오토에버", "sector": "IT서비스"},
    {"symbol": "196170.KQ", "name": "알테오젠", "sector": "바이오"},
    {"symbol": "247540.KQ", "name": "에코프로비엠", "sector": "2차전지"},
    {"symbol": "086520.KQ", "name": "에코프로", "sector": "2차전지"},
    {"symbol": "028300.KQ", "name": "HLB", "sector": "바이오"},
    {"symbol": "141080.KQ", "name": "리가켐바이오", "sector": "바이오"},
    {"symbol": "277810.KQ", "name": "레인보우로보틱스", "sector": "로봇"},
    {"symbol": "145020.KQ", "name": "휴젤", "sector": "바이오"},
    {"symbol": "214150.KQ", "name": "클래시스", "sector": "바이오"},
    {"symbol": "214450.KQ", "name": "파마리서치", "sector": "바이오"},
    {"symbol": "263750.KQ", "name": "펄어비스", "sector": "게임"},
    {"symbol": "035900.KQ", "name": "JYP Ent.", "sector": "엔터테인먼트"},
    {"symbol": "041510.KQ", "name": "에스엠", "sector": "엔터테인먼트"},
    {"symbol": "058470.KQ", "name": "리노공업", "sector": "반도체부품"},
    {"symbol": "403870.KQ", "name": "HPSP", "sector": "반도체장비"},
    {"symbol": "039030.KQ", "name": "이오테크닉스", "sector": "반도체장비"},
    {"symbol": "036930.KQ", "name": "주성엔지니어링", "sector": "반도체장비"},
    {"symbol": "095340.KQ", "name": "ISC", "sector": "반도체부품"},
    {"symbol": "240810.KQ", "name": "원익IPS", "sector": "반도체장비"},
    {"symbol": "357780.KQ", "name": "솔브레인", "sector": "반도체소재"},
    {"symbol": "005290.KQ", "name": "동진쎄미켐", "sector": "반도체소재"},
    {"symbol": "319660.KQ", "name": "피에스케이", "sector": "반도체장비"},
    {"symbol": "253450.KQ", "name": "스튜디오드래곤", "sector": "엔터테인먼트"},
]

UNIVERSE_KR_ETFS = [
    {"symbol": "229200.KS", "name": "KODEX 코스닥150", "theme": "코스닥150", "group": "시장"},
    {"symbol": "122630.KS", "name": "KODEX 레버리지", "theme": "코스피200 레버리지", "group": "레버리지"},
    {"symbol": "114800.KS", "name": "KODEX 인버스", "theme": "코스피200 인버스", "group": "인버스"},
    {"symbol": "102110.KS", "name": "TIGER 200", "theme": "코스피200", "group": "시장"},
    {"symbol": "458730.KS", "name": "TIGER 미국배당다우존스", "theme": "미국 배당다우존스", "group": "배당"},
    {"symbol": "411060.KS", "name": "ACE KRX금현물", "theme": "KRX 금현물", "group": "원자재"},
    {"symbol": "371460.KS", "name": "TIGER 차이나전기차SOLACTIVE", "theme": "중국 전기차", "group": "테마"},
    {"symbol": "381170.KS", "name": "TIGER 미국테크TOP10 INDXX", "theme": "미국 테크 TOP10", "group": "섹터"},
    {"symbol": "487240.KS", "name": "KODEX AI전력핵심설비", "theme": "AI 전력 핵심설비", "group": "섹터"},
    {"symbol": "471760.KS", "name": "TIGER AI반도체핵심공정", "theme": "AI 반도체 핵심공정", "group": "섹터"},
    {"symbol": "219480.KS", "name": "KODEX 미국S&P500선물(H)", "theme": "미국 S&P 500 선물(H)", "group": "국가"},
    {"symbol": "379800.KS", "name": "KODEX 미국S&P500", "theme": "미국 S&P 500", "group": "국가"},
    {"symbol": "304940.KS", "name": "KODEX 미국나스닥100선물(H)", "theme": "미국 나스닥100 선물(H)", "group": "국가"},
    {"symbol": "471990.KS", "name": "KODEX AI반도체핵심장비", "theme": "AI 반도체 핵심장비", "group": "섹터"},
]

# ---------------------------------------------------------------------------
# 거시·원자재 보조 시세 (금·구리·비트코인) — 4차 업그레이드
#   기존 핵심 지표 16개(indicators)와 별도로 data["macro"] 에 저장한다.
# ---------------------------------------------------------------------------
MACRO_EXTRA_CONFIG = [
    {
        "id": "gold", "name": "금 (Gold)", "symbol": "GC=F", "decimals": 1,
        "prefix": "$", "suffix": "", "style": "abs",
        "meaning": "안전자산 대표 — 달러·금리와 반대로 움직이는 경우가 많아요",
        "source": "Yahoo Finance (GC=F, COMEX 금 선물)",
    },
    {
        "id": "copper", "name": "구리 (Copper)", "symbol": "HG=F", "decimals": 2,
        "prefix": "$", "suffix": "", "style": "abs",
        "meaning": "경기 민감 원자재 — 제조업·인프라 수요의 바로미터",
        "source": "Yahoo Finance (HG=F, COMEX 구리 선물)",
    },
    {
        "id": "btc", "name": "비트코인 (BTC)", "symbol": "BTC-USD", "decimals": 0,
        "prefix": "$", "suffix": "", "style": "abs",
        "meaning": "위험 선호·유동성 온도계 — 주식과 함께 움직일 때가 많아요",
        "source": "Yahoo Finance (BTC-USD)",
    },
]

# 미국 11개 섹터 ETF 와 추적 종목 매핑(히트맵 드릴다운용)
US_SECTOR_TILES = [
    {"symbol": "XLK", "label": "기술", "sector": "기술", "related": ["SMH", "SOXX", "IGV", "SKYY", "NCLD"]},
    {"symbol": "XLC", "label": "커뮤니케이션", "sector": "커뮤니케이션", "related": []},
    {"symbol": "XLY", "label": "경기소비재", "sector": "경기소비재", "related": []},
    {"symbol": "XLF", "label": "금융", "sector": "금융", "related": []},
    {"symbol": "XLV", "label": "헬스케어", "sector": "헬스케어", "related": ["XBI"]},
    {"symbol": "XLE", "label": "에너지", "sector": "에너지", "related": ["OIH", "USO"]},
    {"symbol": "XLI", "label": "산업재", "sector": "산업재", "related": ["SHLD", "NASA", "GRID"]},
    {"symbol": "XLP", "label": "필수소비재", "sector": "필수소비재", "related": []},
    {"symbol": "XLB", "label": "소재", "sector": "소재", "related": ["XME", "SLV", "GLD"]},
    {"symbol": "XLU", "label": "유틸리티", "sector": "유틸리티", "related": ["URA", "GRID"]},
    {"symbol": "XLRE", "label": "부동산", "sector": "부동산", "related": []},
]
SEMI_SYMBOLS = ["NVDA", "AVGO", "TSM", "AMD", "MU"]
BIG_TECH_SYMBOLS = ["AAPL", "MSFT", "GOOGL", "AMZN", "META", "TSLA", "ORCL", "CRM", "NFLX", "PLTR"]
SEMI_ETFS = ["SMH", "SOXX"]


def kr_asset_templates() -> list[dict]:
    """국내 추적 종목의 정적 메타 템플릿(동적 값은 갱신 시 채운다)."""
    out: list[dict] = []
    for s in KR_STOCKS:
        out.append({
            "symbol": s["symbol"], "name": s["name"], "sector": s["sector"],
            "kind": "stock", "market": "KR", "currency": "KRW",
        })
    for e in KR_ETFS:
        out.append({
            "symbol": e["symbol"], "name": e["name"], "theme": e["theme"], "group": e["group"],
            "kind": "etf", "market": "KR", "currency": "KRW",
        })
    return out

# 뉴스 수집 설정 -----------------------------------------------------------------
NEWS_QUERIES = [
    ("연준 금리", "연준·금리"),
    ("미국 증시", "지정학·시장"),
    ("빅테크 AI", "빅테크·AI"),
    ("트럼프 관세 정책", "트럼프·정책"),
    ("미국 물가 CPI 금리", "물가·고용"),
    ("유가 원자재", "에너지·원자재"),
    ("원달러 환율", "지정학·시장"),
    ("버핏 투자 대가", "투자 대가"),
    # 26차: 거시·자산군별 특이점 뉴스 보강 (지정학·유가·크립토·금리·금·환율·반도체)
    ("미국 이란 공습", "지정학·시장"),
    ("국제유가 WTI", "에너지·원자재"),
    ("비트코인 가상자산", "지정학·시장"),
    ("금값 달러 환율", "에너지·원자재"),
    ("미국 국채 금리 연준", "연준·금리"),
    ("반도체 AI 주가", "빅테크·AI"),
]

# 26차: 시그널 레이더 — 최근 뉴스와 연결하는 '특이점 지표' 수집·매칭 설정 --------------
# 일반 뉴스 목록(news)과 별도로, 자산군별 검색어로 한 번 더 모아 특이점 지표에 붙일 후보 풀을 만든다.
SIGNAL_NEWS_QUERIES = [
    ("미국 이란 공습", "지정학·시장"),
    ("국제유가 WTI 급등", "에너지·원자재"),
    ("비트코인 급락", "지정학·시장"),
    ("미국 10년물 국채 금리", "연준·금리"),
    ("연준 금리 인상", "연준·금리"),
    ("금값 금 선물", "에너지·원자재"),
    ("원달러 환율", "지정학·시장"),
    ("구리 관세", "에너지·원자재"),
    ("반도체 주가 급락", "빅테크·AI"),
]
SIGNAL_NEWS_WINDOW = "3d"
SIGNAL_NEWS_PER_QUERY = 6
SIGNAL_NEWS_MAX_PER_ITEM = 2      # 지표 하나에 붙이는 최신 기사 최대 건수
SIGNAL_NEWS_MAX_AGE_DAYS = 7.0    # 이보다 오래된 기사는 매칭하지 않는다(최신 뉴스만)

# 특이점 지표 후보 정의 — 값·변동폭·상태는 모두 market_data 실측값에서 계산한다.
SIGNAL_INDICATOR_DEFS = [
    {"key": "oil", "emoji": "🛢️", "label": "국제유가 (WTI)", "asset": "유가",
     "keywords": ["유가", "원유", "wti", "브렌트", "석유", "opec"],
     "strongKeywords": ["유가", "원유", "wti"]},
    {"key": "btc", "emoji": "₿", "label": "비트코인 (BTC)", "asset": "크립토",
     "keywords": ["비트코인", "가상자산", "암호화폐", "크립토", "bitcoin", "이더리움"],
     "strongKeywords": ["비트코인", "가상자산", "암호화폐", "bitcoin"]},
    {"key": "copper", "emoji": "🔶", "label": "구리 (Copper)", "asset": "구리",
     "keywords": ["구리", "copper"], "strongKeywords": ["구리", "copper"]},
    {"key": "us10y", "emoji": "🏦", "label": "미국 10년물 금리", "asset": "금리",
     "keywords": ["10년물", "국채 금리", "국채금리", "연준", "fomc", "금리"],
     "strongKeywords": ["10년물", "국채"]},
    {"key": "move", "emoji": "📐", "label": "MOVE (채권 변동성)", "asset": "채권",
     "keywords": ["move", "채권 변동성", "채권변동성"], "strongKeywords": ["move", "채권 변동성"]},
    {"key": "vix", "emoji": "😱", "label": "VIX (주식 변동성)", "asset": "변동성",
     "keywords": ["vix", "공포지수", "변동성 지수"], "strongKeywords": ["vix", "공포지수"]},
    {"key": "gold", "emoji": "🥇", "label": "금 (Gold)", "asset": "금",
     "keywords": ["금값", "국제금", "금 선물", "금시세", "gold", "안전자산"],
     "strongKeywords": ["금값", "국제금", "금 선물", "금시세", "gold"]},
    {"key": "usdkrw", "emoji": "💵", "label": "원/달러 환율", "asset": "환율",
     "keywords": ["원·달러", "원/달러", "원달러", "환율", "원화"],
     "strongKeywords": ["원·달러", "원/달러", "원달러", "환율"]},
    {"key": "dxy", "emoji": "💲", "label": "달러인덱스 (DXY)", "asset": "달러",
     "keywords": ["달러인덱스", "달러 인덱스", "dxy", "달러 강세", "강달러", "달러 약세"],
     "strongKeywords": ["달러인덱스", "달러 인덱스", "dxy"]},
    {"key": "ndx", "emoji": "📉", "label": "나스닥100", "asset": "증시",
     "keywords": ["나스닥"], "strongKeywords": ["나스닥"]},
    {"key": "kospi", "emoji": "🇰🇷", "label": "코스피", "asset": "증시",
     "keywords": ["코스피", "코스닥"], "strongKeywords": ["코스피", "코스닥"]},
    {"key": "hy", "emoji": "📊", "label": "하이일드 스프레드", "asset": "신용",
     "keywords": ["하이일드", "신용스프레드", "회사채"], "strongKeywords": ["하이일드", "신용스프레드"]},
]
SIGNAL_INDICATOR_BY_KEY = {d["key"]: d for d in SIGNAL_INDICATOR_DEFS}

# 기사 제목에서 '연결 태그'를 뽑는 규칙 (앞에 올수록 우선, 최대 3개)
SIGNAL_TAG_RULES = [
    ("지정학", ["이란", "트럼프", "중동", "공습", "타격", "이스라엘", "전쟁", "호르무즈", "지정학", "geopolit", "iran"]),
    ("유가", ["유가", "원유", "wti", "브렌트", "석유", "opec"]),
    ("크립토", ["비트코인", "가상자산", "암호화폐", "크립토", "bitcoin", "이더리움"]),
    ("급락", ["급락", "폭락", "하락", "추락", "약세", "crash", "selloff", "plunge"]),
    ("급등", ["급등", "폭등", "상승", "강세", "치솟", "surge", "rally", "jump", "soar"]),
    ("관세", ["관세", "tariff"]),
    ("금리", ["금리", "국채", "10년물", "연준", "fomc", "파월", "긴축", "인상"]),
    ("연준", ["연준", "fomc", "파월", "federal reserve"]),
    ("달러", ["달러", "환율", "원화", "dxy"]),
    ("금", ["금값", "금 선물", "국제금", "금시세", "gold", "안전자산"]),
    ("구리", ["구리", "copper"]),
    ("반도체", ["반도체", "엔비디아", "hbm", "삼성전자", "하이닉스"]),
    ("증시", ["코스피", "코스닥", "나스닥", "증시", "주가", "s&p", "다우", "월가"]),
]
GURU_NAMES = [
    "워런 버핏", "버핏", "빌 애크먼", "스탠리 드러켄밀러", "레이 달리오", "하워드 막스",
    "마이클 버리", "칼 아이칸", "데이비드 테퍼", "댄 로브", "캐시 우드", "조지 소로스", "피터 린치",
]

# 6차 업그레이드: 산업·기업 리포트 피드 (Google News RSS 산업·섹터별 검색)
REPORT_FEEDS = [
    {"sector": "반도체", "query": "반도체 산업 전망 리포트"},
    {"sector": "AI", "query": "AI 인공지능 산업 전망"},
    {"sector": "2차전지", "query": "2차전지 배터리 산업 전망"},
    {"sector": "바이오", "query": "바이오 제약 산업 전망"},
    {"sector": "자동차", "query": "자동차 전기차 산업 전망"},
    {"sector": "금융", "query": "은행 증권 금융 산업 전망"},
    {"sector": "거시", "query": "증권 리서치 거시경제 전망"},
]
REPORT_SECTORS = [f["sector"] for f in REPORT_FEEDS]
# 리서치 바로가기 링크 (증권사·산업 리포트 원문 모음)
RESEARCH_LINKS = [
    {"name": "한경 컨센서스", "url": "https://consensus.hankyung.com/",
     "desc": "국내 증권사 기업 리포트·실적 컨센서스"},
    {"name": "네이버 금융 리서치", "url": "https://finance.naver.com/research/",
     "desc": "증권사 산업·기업 리포트 모음"},
]

# 6차 업그레이드: 종목별 재무분석 (Yahoo fundamentals-timeseries + quoteSummary)
FIN_TS_URL = "https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/"
QUOTE_SUMMARY_URL = "https://query2.finance.yahoo.com/v10/finance/quoteSummary/"
QUOTE_SUMMARY_MODULES = "defaultKeyStatistics,summaryDetail,financialData,calendarEvents,price"
FIN_TS_TYPES = [
    "annualOperatingRevenue", "quarterlyOperatingRevenue",
    "annualOperatingIncome", "quarterlyOperatingIncome",
    "annualNetIncome", "quarterlyNetIncome",
    "annualPeRatio", "quarterlyPeRatio",
    "annualTotalDebt", "quarterlyTotalDebt",
    "annualTotalAssets", "quarterlyTotalAssets",
    "annualStockholdersEquity", "quarterlyStockholdersEquity",
    # 7차 업그레이드: 손익 구조 상세(매출원가·매출총이익·연구개발비·판매관리비)
    "annualCostOfRevenue", "quarterlyCostOfRevenue",
    "annualGrossProfit", "quarterlyGrossProfit",
    "annualResearchAndDevelopment", "quarterlyResearchAndDevelopment",
    "annualSellingGeneralAndAdministration", "quarterlySellingGeneralAndAdministration",
    # 10차 업그레이드: 기간별 발행주식수(기간별 PER·PBR 시계열 계산용)
    "annualOrdinarySharesNumber", "quarterlyOrdinarySharesNumber",
]

# 7차 업그레이드: FINRA 신용잔고 (Margin Debt) — 공식 Excel 우선, 차단 시 공개 CSV 폴백
#   공식: https://www.finra.org/rules-guidance/key-topics/margin-accounts/margin-statistics
#   (FINRA 페이지는 Cloudflare 봇 차단이 있어 서버 환경에 따라 403 이 온다. 이때는
#    같은 FINRA 월별 원자료를 그대로 받아 둔 공개 CSV 로 폴백한다. 두 경로 모두 실패하면
#    직전 저장값을 유지하고 stale=True 로 표시한다 — 가짜 수치는 만들지 않는다.)
FINRA_MARGIN_PAGE_URL = "https://www.finra.org/rules-guidance/key-topics/margin-accounts/margin-statistics"
FINRA_MARGIN_XLSX_URL = "https://www.finra.org/sites/default/files/2021-03/margin-statistics.xlsx"
MARGIN_DEBT_CSV_URL = "https://www.thetrading.tools/data/indicators/margin-debt.csv"
MONTH_ABBR = {
    "jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
    "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12,
}
CATEGORY_KEYWORDS = [
    ("연준·금리", ["연준", "fomc", "금리", "파월", "국채", "연방준비"]),
    ("트럼프·정책", ["트럼프", "관세", "백악관", "행정명령"]),
    ("빅테크·AI", ["엔비디아", "오픈ai", "반도체", "빅테크", "애플", "마이크로소프트", "알파벳", "구글", "메타", "tsmc", "ai"]),
    ("테슬라·전기차", ["테슬라", "일론 머스크", "전기차"]),
    ("에너지·원자재", ["유가", "원유", "wti", "금값", "구리", "천연가스", "opec"]),
    ("물가·고용", ["물가", "cpi", "고용", "실업", "pce", "gdp", "경제지표"]),
    ("실적", ["실적", "어닝", "매출", "영업이익"]),
    ("해외 중앙은행", ["일본은행", "boj", "ecb", "중국 인민은행", "영란은행"]),
    ("규제·보안", ["규제", "보안", "반독점", "해킹"]),
    ("생활·소비", ["소비", "물가 체감", "생활"]),
]


# ---------------------------------------------------------------------------
# 공통 유틸
# ---------------------------------------------------------------------------
def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def iso_utc(dt: datetime) -> str:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_iso(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        v = value.replace("Z", "+00:00")
        d = datetime.fromisoformat(v)
        if d.tzinfo is None:
            d = d.replace(tzinfo=timezone.utc)
        return d
    except Exception:
        return None


def kst_label(iso: str | None) -> str:
    """'2026. 12. 29. 22:37 KST' 형식."""
    d = parse_iso(iso)
    if not d:
        return "—"
    k = d.astimezone(KST)
    return f"{k.year}. {k.month}. {k.day}. {k.hour:02d}:{k.minute:02d} KST"


def market_status_label(now: datetime | None = None) -> str:
    """갱신 시각(KST) 기준 시장 상황 한 줄 — 예전에는 스냅샷의 '미국 12/29 마감 기준 · 개장 전'이
    갱신 뒤에도 그대로 남아 있었다. 매 갱신마다 현재 시각에 맞춰 새로 만든다."""
    k = (now or now_utc()).astimezone(KST)
    hm = k.hour * 60 + k.minute
    if k.weekday() >= 5:
        return "주말 휴장 · 마지막 거래일 종가 기준"
    if hm < 9 * 60:
        return "한국 개장 전 · 미국 장 마감 기준"
    if hm < 15 * 60 + 30:
        return "한국 장중 · 미국 장 마감 기준"
    if hm < 22 * 60 + 30:
        return "한국 장 마감 · 미국 개장 전"
    return "미국 장 시간대 · 한국 장 마감"


def kst_date(iso: str | None) -> str:
    d = parse_iso(iso)
    if not d:
        return "—"
    return d.astimezone(KST).strftime("%Y-%m-%d")


def short_md(iso: str | None) -> str:
    """'12/28' 형식의 월/일."""
    d = parse_iso(iso)
    if not d:
        return "—"
    k = d.astimezone(KST)
    return f"{k.month}/{k.day}"


def sign_str(x: float, eps: float = 1e-12) -> str:
    if x > eps:
        return "+"
    if x < -eps:
        return "-"
    return ""


def fmt_num(v: float, decimals: int) -> str:
    return f"{v:,.{decimals}f}"


def format_value(cfg: dict, value: float | None, rating: str | None = None) -> str:
    if value is None or (isinstance(value, float) and not math.isfinite(value)):
        return "—"
    dec = int(cfg.get("decimals", 2))
    txt = f"{cfg.get('prefix', '')}{fmt_num(value, dec)}{cfg.get('suffix', '')}"
    if cfg.get("id") == "cnn" and rating:
        txt += f" · {rating}"
    return txt


def _format_change(style: str, diff: float, pct: float, decimals: int) -> str:
    """전일/1주/1개월 변화 문구."""
    dsign = sign_str(diff)
    psign = sign_str(pct)
    if style == "bp":
        if abs(diff) < 1e-9:
            return "0bp"
        return f"{dsign}{abs(round(diff * 100))}bp"
    if style == "pt":
        return f"{dsign}{abs(diff):.{decimals}f}pt ({psign}{abs(pct):.1f}%)"
    # abs
    return f"{dsign}{abs(diff):,.{decimals}f} ({psign}{abs(pct):.2f}%)"


def compute_changes(cfg: dict, series: list[dict]) -> dict:
    """시계열(일봉 종가)에서 전일·1주(5거래일)·1개월(21거래일) 변화를 계산한다."""
    out = {}
    if not series or len(series) < 2:
        return {k: {"abs": None, "pct": None, "text": "—"} for k in ("d1", "w1", "m1")}
    last = float(series[-1]["v"])
    for key, offset in (("d1", 1), ("w1", 5), ("m1", 21)):
        if len(series) > offset:
            base = float(series[-1 - offset]["v"])
            diff = last - base
            pct = (diff / base * 100.0) if base else 0.0
            out[key] = {
                "abs": round(diff, 6),
                "pct": round(pct, 4),
                "text": _format_change(cfg.get("style", "abs"), diff, pct, int(cfg.get("decimals", 2))),
            }
        else:
            out[key] = {"abs": None, "pct": None, "text": "—"}
    return out


def _round_series(series: list[dict], max_points: int = SERIES_MAX_POINTS) -> list[dict]:
    out = []
    for p in series[-max_points:]:
        try:
            v = float(p["v"])
        except Exception:
            continue
        if not math.isfinite(v):
            continue
        out.append({"d": str(p["d"]), "v": round(v, 6)})
    return out


# ---------------------------------------------------------------------------
# HTTP 소스
# ---------------------------------------------------------------------------
def default_session() -> requests.Session:
    s = requests.Session()
    s.headers.update(BASE_HEADERS)
    return s


def fetch_yahoo_chart(symbol: str, range_: str = "3y", interval: str = "1d",
                      session: requests.Session | None = None) -> dict:
    """Yahoo Finance chart API. 반환: series/price/as_of/currency."""
    s = session or default_session()
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{requests.utils.quote(symbol, safe='')}"
    r = s.get(url, params={"range": range_, "interval": interval, "includePrePost": "false"}, timeout=TIMEOUT)
    r.raise_for_status()
    payload = r.json()
    result = ((payload.get("chart") or {}).get("result") or [None])[0]
    if not result:
        raise ValueError(f"Yahoo chart empty result for {symbol}: {payload.get('chart', {}).get('error')}")
    meta = result.get("meta") or {}
    ts = result.get("timestamp") or []
    quote = ((result.get("indicators") or {}).get("quote") or [{}])[0]
    closes = quote.get("close") or []
    volume = quote.get("volume") or []
    tzname = meta.get("exchangeTimezoneName") or "America/New_York"
    try:
        tz = ZoneInfo(tzname)
    except Exception:
        tz = timezone.utc
    series = []
    seen = {}
    seen_vol: dict[str, float] = {}
    for t, c, vol in zip(ts, closes, volume if len(volume) == len(closes) else [None] * len(closes)):
        if c is None:
            continue
        try:
            cf = float(c)
        except Exception:
            continue
        if not math.isfinite(cf):
            continue
        d = datetime.fromtimestamp(int(t), tz).strftime("%Y-%m-%d")
        seen[d] = cf  # 같은 날 마지막 값 사용
        try:
            vf = float(vol) if vol is not None else None
        except Exception:
            vf = None
        if vf is not None and math.isfinite(vf) and vf >= 0:
            seen_vol[d] = vf
    for d in sorted(seen):
        series.append({"d": d, "v": seen[d]})
    if not series:
        raise ValueError(f"Yahoo chart has no closes for {symbol}")
    price = meta.get("regularMarketPrice")
    try:
        price = float(price) if price is not None else series[-1]["v"]
    except Exception:
        price = series[-1]["v"]
    reg_time = meta.get("regularMarketTime")
    as_of = iso_utc(datetime.fromtimestamp(int(reg_time), timezone.utc)) if reg_time else None
    # 장중에는 마지막 일봉 종가가 현재가와 같으므로 현재가로 맞춘다.
    if as_of:
        last_date = datetime.fromtimestamp(int(reg_time), tz).strftime("%Y-%m-%d")
        if series[-1]["d"] == last_date:
            series[-1]["v"] = price
        elif last_date > series[-1]["d"]:
            series.append({"d": last_date, "v": price})
    return {
        "series": _round_series(series),
        "volumes": [{"d": d, "v": seen_vol[d]} for d in sorted(seen_vol)],
        "price": round(price, 6),
        "as_of": as_of or iso_utc(now_utc()),
        "currency": meta.get("currency"),
        "previous_close": meta.get("chartPreviousClose"),
        # 23차: 유니버스 메타용 — 거래소 표시명(예: NasdaqGS, KSE) · 영문 기업명(참고용)
        "exchange": meta.get("fullExchangeName") or meta.get("exchangeName"),
        "long_name": meta.get("longName") or meta.get("shortName"),
    }


def fetch_fred_series(series_id: str, session: requests.Session | None = None) -> list[dict]:
    """FRED CSV (일간 공표 시리즈). 예: BAMLH0A0HYM2."""
    s = session or default_session()
    url = "https://fred.stlouisfed.org/graph/fredgraph.csv"
    r = s.get(url, params={"id": series_id}, timeout=FRED_TIMEOUT)
    r.raise_for_status()
    rows = []
    for line in r.text.splitlines():
        line = line.strip()
        if not line or line.lower().startswith("observation_date") or "," not in line:
            continue
        d, v = line.split(",", 1)
        v = v.strip()
        if v in ("", ".", "NaN"):
            continue
        try:
            rows.append({"d": d.strip(), "v": float(v)})
        except ValueError:
            continue
    if len(rows) < 2:
        raise ValueError(f"FRED {series_id}: not enough rows")
    return _round_series(rows)


def fetch_cnbc_us2y(session: requests.Session | None = None) -> dict:
    """CNBC US2Y 실시간 호가."""
    s = session or default_session()
    url = (
        "https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol"
        "?symbols=US2Y&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1"
    )
    r = s.get(url, timeout=TIMEOUT)
    r.raise_for_status()
    data = r.json()
    q = ((data.get("FormattedQuoteResult") or {}).get("FormattedQuote") or [None])[0]
    if not q:
        raise ValueError("CNBC US2Y empty")
    last = float(str(q.get("last", "")).replace("%", ""))
    prev = q.get("previous_day_closing")
    try:
        prev = float(str(prev).replace("%", ""))
    except Exception:
        prev = None
    lt = q.get("last_time")
    as_of = None
    if lt:
        try:
            as_of = iso_utc(datetime.strptime(lt, "%Y-%m-%dT%H:%M:%S.%f%z"))
        except Exception:
            try:
                as_of = iso_utc(datetime.strptime(lt, "%Y-%m-%dT%H:%M:%S%z"))
            except Exception:
                as_of = None
    return {"value": last, "prev_close": prev, "as_of": as_of or iso_utc(now_utc())}


def fetch_treasury_yields(years: list[int] | tuple[int, ...],
                          session: requests.Session | None = None) -> list[dict]:
    """미 재무부 일간 금리(파 yield curve) CSV → 2년물 일간 종가 시계열.

    FRED DGS2 가 응답하지 않을 때 쓰는 대체 공개 소스. 날짜 헤더의 '2 Yr' 열을 읽는다.
    """
    s = session or default_session()
    by_date: dict[str, float] = {}
    years_sorted = sorted(set(int(y) for y in years))
    latest_year = years_sorted[-1] if years_sorted else None
    for year in years_sorted:
        url = TREASURY_YIELD_URL.format(year=year)
        r = s.get(url, timeout=TIMEOUT)
        # 새해 첫날에는 올해 CSV 가 아직 공개되지 않아 404 다 — 마지막(올해) 연도만 건너뛰고 이전 연도로 계속한다
        if r.status_code == 404 and year == latest_year:
            continue
        r.raise_for_status()
        reader = csv.reader(str(r.text).splitlines())
        header = next(reader, None)
        if not header:
            continue
        cols = {c.strip(): i for i, c in enumerate(header)}
        idx2 = cols.get("2 Yr")
        if idx2 is None:
            continue
        for row in reader:
            if len(row) <= idx2:
                continue
            raw_date = row[0].strip()
            raw_val = row[idx2].strip()
            if not raw_date or not raw_val:
                continue
            try:
                d = datetime.strptime(raw_date, "%m/%d/%Y").date().isoformat()
                v = float(raw_val)
            except ValueError:
                continue
            if math.isfinite(v):
                by_date[d] = v
    series = [{"d": d, "v": by_date[d]} for d in sorted(by_date)]
    if len(series) < 2:
        raise ValueError("US Treasury yield curve: not enough rows")
    return _round_series(series)


def _slick_symbols(html_text: str) -> list[str]:
    """Slickcharts 지수 구성종목 표에서 티커 열(3번째 열)을 뽑는다."""
    out = []
    # 페이지의 첫 번째 표(구성종목 목록)만 본다. 아래의 보유비중·섹터 표가 섞이지 않게.
    first_table = re.search(r"<table[^>]*>(.*?)</table>", html_text, re.S)
    scope = first_table.group(1) if first_table else html_text
    for m in re.finditer(r"<tr[^>]*>(.*?)</tr>", scope, re.S):
        cells = re.findall(r"<td[^>]*>(.*?)</td>", m.group(1), re.S)
        if len(cells) < 3:
            continue
        sym = re.sub(r"<[^>]+>", "", cells[2]).strip().upper().replace(".", "-")
        if re.fullmatch(r"[A-Z0-9\-]{1,10}", sym):
            out.append(sym)
    return sorted(set(out))


def fetch_index_membership(session: requests.Session | None = None) -> dict:
    """S&P 500·나스닥100 구성종목 목록(공개 목록, Slickcharts)."""
    s = session or default_session()
    result: dict[str, list[str]] = {}
    for key, url in (("sp500", SLICKCHARTS_SP500_URL), ("nasdaq100", SLICKCHARTS_NDX_URL)):
        r = s.get(url, timeout=TIMEOUT)
        r.raise_for_status()
        syms = _slick_symbols(str(r.text))
        if len(syms) < 50:
            raise ValueError(f"{key} membership parse failed ({len(syms)} symbols)")
        result[key] = syms
    return result


def fetch_fomc_calendar(session: requests.Session | None = None) -> list[dict]:
    """연준 공식 FOMC 일정 페이지에서 회의 날짜와 의사록 공개일을 뽑는다.

    회의 결정일은 회의 마지막 날 14:00 미국 동부시간(성명 발표 시각)이다.
    """
    s = session or default_session()
    r = s.get(FOMC_CALENDAR_URL, timeout=TIMEOUT)
    r.raise_for_status()
    html_text = str(r.text)
    out: list[dict] = []
    parts = re.split(r"<h4>\s*<a[^>]*>\s*(\d{4}) FOMC Meetings\s*</a>\s*</h4>", html_text)
    for i in range(1, len(parts) - 1, 2):
        year = int(parts[i])
        body = parts[i + 1].split("<div class=\"panel-heading\"")[0]
        pairs = list(re.finditer(
            r"fomc-meeting__month[^>]*>\s*<strong>([A-Za-z]+)</strong>\s*</div>\s*"
            r"<div[^>]*fomc-meeting__date[^>]*>\s*([^<]+?)\s*</div>", body, re.S))
        for j, m in enumerate(pairs):
            month = MONTH_NAMES.get(m.group(1).strip().lower())
            dm = re.match(r"(\d{1,2})(?:\s*-\s*(\d{1,2}))?", m.group(2).strip())
            if not month or not dm:
                continue
            start_day = int(dm.group(1))
            end_day = int(dm.group(2) or dm.group(1))
            try:
                decision = datetime(year, month, end_day, 14, 0, tzinfo=NEW_YORK)
            except ValueError:
                continue
            block_end = pairs[j + 1].start() if j + 1 < len(pairs) else len(body)
            block = body[m.end():block_end]
            rel = re.search(r"\(Released ([A-Za-z]+) ([0-9]{1,2}), ([0-9]{4})\)", block)
            minutes = None
            if rel and rel.group(1).strip().lower() in MONTH_NAMES:
                try:
                    minutes = datetime(int(rel.group(3)), MONTH_NAMES[rel.group(1).strip().lower()],
                                       int(rel.group(2)), 14, 0, tzinfo=NEW_YORK)
                except ValueError:
                    minutes = None
            out.append({
                "year": year, "month": month, "start": start_day, "end": end_day,
                "decision": decision.astimezone(timezone.utc),
                "minutes": minutes.astimezone(timezone.utc) if minutes else None,
            })
    if not out:
        raise ValueError("FOMC calendar: no meetings parsed")
    return out


def fetch_bls_series(series_id: str, years: list[int] | tuple[int, ...],
                     session: requests.Session | None = None) -> dict:
    """BLS 공개 API → {'YYYY-MM': 값}. 실업률·CPI·비농업 고용 등."""
    s = session or default_session()
    r = s.get(BLS_API_URL.format(series=series_id),
              params={"startyear": str(min(years)), "endyear": str(max(years))}, timeout=TIMEOUT)
    r.raise_for_status()
    payload = r.json()
    if payload.get("status") != "REQUEST_SUCCEEDED":
        raise ValueError(f"BLS {series_id}: {payload.get('status')}")
    series = ((payload.get("Results") or {}).get("series") or [{}])[0]
    rows = series.get("data") or []
    out: dict[str, float] = {}
    for row in rows:
        period = str(row.get("period") or "")
        if not re.fullmatch(r"M(0[1-9]|1[0-2])", period):
            continue
        try:
            v = float(row.get("value"))
        except (TypeError, ValueError):
            continue
        if math.isfinite(v):
            out[f"{row.get('year')}-{period[1:]}"] = v
    if not out:
        raise ValueError(f"BLS {series_id}: no data")
    return out


def fetch_cnn_fear_greed(session: requests.Session | None = None) -> dict:
    """CNN 공포·탐욕지수 + 1년 일간 히스토리."""
    s = session or default_session()
    url = "https://production.dataviz.cnn.io/index/fearandgreed/graphdata"
    headers = {
        "Accept": "application/json, text/plain, */*",
        "Referer": "https://www.cnn.com/",
        "Origin": "https://www.cnn.com",
    }
    r = s.get(url, headers=headers, timeout=TIMEOUT)
    r.raise_for_status()
    data = r.json()
    fg = data.get("fear_and_greed") or {}
    score = float(fg.get("score"))
    rating = str(fg.get("rating") or "neutral").lower()
    ts = fg.get("timestamp")
    as_of = None
    if ts:
        try:
            as_of = iso_utc(datetime.fromisoformat(ts))
        except Exception:
            as_of = None
    hist = ((data.get("fear_and_greed_historical") or {}).get("data") or [])
    by_day: dict[str, float] = {}
    for p in hist:
        try:
            ms = float(p.get("x"))
            v = float(p.get("y"))
        except Exception:
            continue
        d = datetime.fromtimestamp(ms / 1000.0, timezone.utc).strftime("%Y-%m-%d")
        by_day[d] = v
    series = [{"d": d, "v": round(by_day[d], 4)} for d in sorted(by_day)]
    if series:
        d = datetime.fromtimestamp(float(fg.get("timestamp") and datetime.fromisoformat(ts).timestamp() or time.time()),
                                   timezone.utc).strftime("%Y-%m-%d") if ts else series[-1]["d"]
        series = [p for p in series if p["d"] != d] + [{"d": d, "v": round(score, 4)}]
        series.sort(key=lambda p: p["d"])
    else:
        series = [{"d": as_of[:10] if as_of else now_utc().strftime("%Y-%m-%d"), "v": round(score, 4)}]
    return {
        "value": score,
        "rating": rating,
        "rating_ko": CNN_RATING_KO.get(rating, rating),
        "as_of": as_of or iso_utc(now_utc()),
        "series": _round_series(series),
    }


def fetch_google_news(query: str, default_category: str,
                      session: requests.Session | None = None,
                      timeout: int = TIMEOUT, window: str = "2d") -> list[dict]:
    """Google News RSS 검색 결과를 뉴스 아이템 목록으로 변환한다."""
    s = session or default_session()
    url = "https://news.google.com/rss/search"
    params = {"q": f"{query} when:{window}", "hl": "ko", "gl": "KR", "ceid": "KR:ko"}
    r = s.get(url, params=params, timeout=timeout)
    r.raise_for_status()
    text = r.content.decode("utf-8", errors="ignore")
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", text)
    root = None
    if LET is not None:
        try:
            root = LET.fromstring(text.encode("utf-8"), LET.XMLParser(recover=True, no_network=True))
        except Exception:
            root = None
    if root is None:
        try:
            root = ET.fromstring(text)
        except Exception as exc:
            raise ValueError(f"RSS parse failed: {exc}")
    items = []
    for it in root.iter("item"):
        title = (it.findtext("title") or "").strip()
        link = (it.findtext("link") or "").strip()
        pub = (it.findtext("pubDate") or "").strip()
        source = (it.findtext("source") or "").strip()
        if not title or not link:
            continue
        # Google News 제목은 "헤드라인 - 매체명" 형식
        if source and title.endswith(" - " + source):
            title = title[: -(len(source) + 3)].strip()
        elif " - " in title and not source:
            title, source = title.rsplit(" - ", 1)
            title, source = title.strip(), source.strip()
        published = None
        try:
            published = parsedate_to_datetime(pub)
            if published.tzinfo is None:
                published = published.replace(tzinfo=timezone.utc)
        except Exception:
            continue
        items.append({"title": title, "url": link, "source": source or "Google News",
                      "publishedAt": iso_utc(published), "default_category": default_category})
    return items


def _classify_news(item: dict) -> dict:
    title = item.get("title", "")
    low = title.lower()
    gurus = [g for g in GURU_NAMES if g in title]
    # "버핏"은 성씨만으로는 투자 대가가 아닌 동명이인(가수 지미 버핏 등)을 걸러낸다.
    if "버핏" in gurus and not any(k in title for k in ("워런", "버크셔", "버크셔해서웨이", "버크셔 해서웨이")):
        gurus = [g for g in gurus if g != "버핏"]
    category = None
    for cat, kws in CATEGORY_KEYWORDS:
        if any(k in low for k in kws):
            category = cat
            break
    if gurus:
        category = "투자 대가"
    if not category:
        category = item.get("default_category") or "지정학·시장"
    return {"category": category, "gurus": gurus}


def _news_id(title: str, url: str) -> str:
    h = hashlib.sha1((title + "|" + url).encode("utf-8")).hexdigest()[:10]
    return "news-" + h


def _norm_title(title: str) -> str:
    return re.sub(r"[\s\-_·.,'’\"()[\]·:：!?]+", "", (title or "").lower())


def build_live_news(queries: list[tuple[str, str]] | None = None,
                    session: requests.Session | None = None,
                    per_query: int = 8) -> list[dict]:
    """여러 검색어로 뉴스를 모아 카테고리·대가 정보를 붙인다."""
    queries = queries or NEWS_QUERIES
    raw = []
    errors = []
    for q, cat in queries:
        try:
            got = fetch_google_news(q, cat, session=session)
            raw.extend(got[:per_query])
        except Exception as exc:  # 한 검색어 실패는 전체 실패로 보지 않는다
            errors.append(f"{q}: {exc}")
    seen = set()
    out = []
    for it in sorted(raw, key=lambda x: x["publishedAt"], reverse=True):
        key = _norm_title(it["title"])
        if not key or key in seen:
            continue
        seen.add(key)
        cls = _classify_news(it)
        out.append({
            "id": _news_id(it["title"], it["url"]),
            "title": it["title"],
            "titleKo": it["title"],
            "source": it["source"],
            "sourceLabel": f"{it['source']} · Google News",
            "url": it["url"],
            "publishedAt": it["publishedAt"],
            "category": cls["category"],
            "gurus": cls["gurus"],
            "comment": "",
            "summaryError": "자동 수집된 헤드라인입니다. 자세한 내용은 원문에서 확인해 주세요.",
            "highlights": [],
            "displayTier": 99,
            "imageDataUri": None,
            "imageRemoteUrl": None,
            "imageAlt": None,
            "imageCredit": None,
            "linkKind": "via",
        })
    return out if out else (_ for _ in ()).throw(ValueError("; ".join(errors) or "no news"))


def merge_news(existing: list[dict], fresh: list[dict], now: datetime | None = None,
               max_items: int = 24, max_gurus: int = 5) -> list[dict]:
    """새 뉴스를 앞에 두고 기존 뉴스를 중복 없이 이어 붙인다 (투자 대가 최대 5건)."""
    now = now or now_utc()
    cutoff = now - timedelta(days=5)
    old = []
    for it in existing or []:
        pub = parse_iso(it.get("publishedAt"))
        if pub and pub < cutoff:
            continue
        old.append(dict(it))
    merged = []
    seen = set()
    guru_count = 0
    for it in list(fresh or []) + old:
        key = _norm_title(it.get("title", ""))
        if not key or key in seen:
            continue
        pub = parse_iso(it.get("publishedAt"))
        if not pub or pub < cutoff:
            continue
        is_guru = bool(it.get("gurus")) or it.get("category") == "투자 대가"
        if is_guru and guru_count >= max_gurus:
            continue
        seen.add(key)
        if is_guru:
            guru_count += 1
        merged.append(dict(it))
        if len(merged) >= max_items:
            break
    for i, it in enumerate(merged):
        it["displayTier"] = i
    return merged


# ---------------------------------------------------------------------------
# 6차 업그레이드: 산업·기업 리포트 (Google News RSS 섹터별 검색)
# ---------------------------------------------------------------------------
def build_live_reports(feeds: list[dict] | None = None,
                       session: requests.Session | None = None,
                       per_feed: int = 8, window: str = "7d") -> list[dict]:
    """섹터별 검색어로 Google News RSS 를 모아 리포트 카드 목록을 만든다."""
    feeds = feeds or REPORT_FEEDS
    raw: list[dict] = []
    errors: list[str] = []
    for cfg in feeds:
        try:
            got = fetch_google_news(cfg["query"], cfg["sector"], session=session, window=window)
            for it in got[:per_feed]:
                it = dict(it)
                it["sector"] = cfg["sector"]
                raw.append(it)
        except Exception as exc:  # 한 섹터 실패는 전체 실패로 보지 않는다
            errors.append(f"{cfg['sector']}: {exc}")
    raw.sort(key=lambda x: x.get("publishedAt") or "", reverse=True)
    seen: set[str] = set()
    out: list[dict] = []
    for it in raw:
        key = _norm_title(it.get("title", ""))
        if not key or key in seen:
            continue
        seen.add(key)
        out.append({
            "id": "rep-" + hashlib.sha1((it["title"] + "|" + it["url"]).encode("utf-8")).hexdigest()[:10],
            "sector": it["sector"],
            "title": it["title"],
            "source": it.get("source") or "Google News",
            "sourceLabel": f"{it.get('source') or 'Google News'} · Google News",
            "url": it["url"],
            "publishedAt": it["publishedAt"],
        })
    if not out:
        raise ValueError("; ".join(errors) or "no reports")
    return out[:60]


def merge_reports(existing: list[dict], fresh: list[dict], now: datetime | None = None,
                  max_items: int = 60, keep_days: int = 21) -> list[dict]:
    """새 리포트를 앞에 두고 최근 keep_days 일 이내의 기존 리포트를 중복 없이 이어 붙인다."""
    now = now or now_utc()
    cutoff = now - timedelta(days=keep_days)
    merged: list[dict] = []
    seen: set[str] = set()
    for it in list(fresh or []) + list(existing or []):
        key = _norm_title(it.get("title", ""))
        if not key or key in seen:
            continue
        pub = parse_iso(it.get("publishedAt"))
        if not pub or pub < cutoff:
            continue
        seen.add(key)
        merged.append(dict(it))
        if len(merged) >= max_items:
            break
    return merged


# ---------------------------------------------------------------------------
# 26차: 시그널 레이더 — 실측 '특이점 지표' + 최근 뉴스 키워드 매칭
# ---------------------------------------------------------------------------
def _signal_kw_hit(title_low: str, kw: str) -> bool:
    """제목(소문자)에 키워드가 있는지. 짧은 영문 약어(wti·vix·move·dxy 등)는 단어 경계로 본다."""
    kw = str(kw or "").lower()
    if not kw:
        return False
    if kw.isascii() and kw.isalnum() and len(kw) <= 5:
        return re.search(r"(?<![a-z0-9])" + re.escape(kw) + r"(?![a-z0-9])", title_low) is not None
    return kw in title_low


def _signal_tags(title: str, asset: str = "") -> list[str]:
    """기사 제목에서 연결 태그를 뽑는다. 지표의 자산 태그(유가·크립토·금리 등)를 맨 앞에 둔다."""
    low = (title or "").lower()
    tags = [asset] if asset else []
    for tag, kws in SIGNAL_TAG_RULES:
        if any(_signal_kw_hit(low, k) for k in kws) and tag not in tags:
            tags.append(tag)
    return tags[:3]


def build_signal_news(session: requests.Session | None = None,
                      per_query: int = SIGNAL_NEWS_PER_QUERY,
                      window: str = SIGNAL_NEWS_WINDOW) -> list[dict]:
    """거시·자산군별 검색어로 특이점 뉴스 후보를 모은다. 제목·출처·시각·링크가 있는 기사만 남긴다."""
    s = session or default_session()
    raw: list[dict] = []
    errors: list[str] = []
    for q, cat in SIGNAL_NEWS_QUERIES:
        try:
            raw.extend(fetch_google_news(q, cat, session=s, window=window)[:per_query])
        except Exception as exc:  # 한 검색어 실패는 전체 실패로 보지 않는다
            errors.append(f"{q}: {exc}")
    seen: set[str] = set()
    out: list[dict] = []
    for it in sorted(raw, key=lambda x: x.get("publishedAt") or "", reverse=True):
        key = _norm_title(it.get("title"))
        if not key or key in seen:
            continue
        if not (it.get("title") and it.get("source") and it.get("url") and it.get("publishedAt")):
            continue
        seen.add(key)
        out.append(it)
    if not out:
        raise ValueError("; ".join(errors) or "no signal news")
    return out


def _signal_candidates(data: dict) -> list[dict]:
    """특이점 지표 후보를 실측값에서 계산한다. notable=False 인 지표는 레이더에 올리지 않는다."""
    out: list[dict] = []
    inds = {i.get("id"): i for i in (data.get("indicators") or []) if isinstance(i, dict)}
    macs = {i.get("id"): i for i in (data.get("macro") or []) if isinstance(i, dict)}

    def _d1(item, field="pct"):
        try:
            v = item["changes"]["d1"][field]
            return float(v) if v is not None else None
        except Exception:
            return None

    def add(key, value, display, chg_pct, chg_text, basis, state, tone, notable, score, note=None, extra=None):
        d = SIGNAL_INDICATOR_BY_KEY[key]
        out.append({"key": key, "emoji": d["emoji"], "label": d["label"], "asset": d["asset"],
                    "keywords": d["keywords"], "strongKeywords": d.get("strongKeywords") or [],
                    "value": value, "display": display,
                    "changePct": chg_pct, "changeText": chg_text, "changeBasis": basis,
                    "state": state, "tone": tone, "note": note, "extra": extra,
                    "notable": bool(notable), "score": round(float(score), 2)})

    # 1) 국제유가 (WTI) — 하루 ±3% 이상이면 특이점
    it = inds.get("wti")
    if it and it.get("value") is not None:
        p = _d1(it, "pct")
        if p is not None:
            state = "급등" if p >= 4 else "상승" if p >= 1 else "급락" if p <= -4 else "하락" if p <= -1 else "보합"
            add("oil", float(it["value"]), it.get("display") or f"{float(it['value']):g}", p, f"{p:+.2f}%", "하루",
                state, "up" if p > 0 else "down" if p < 0 else "flat", abs(p) >= 3.0, abs(p) / 3.0)

    # 2) 비트코인 (BTC) + MVRV Z 구간 — 하루 ±3% 이상 또는 MVRV 극단 구간(과열·과매도)
    it = macs.get("btc")
    mvrv = ((data.get("liquidity") or {}).get("mvrv") or {}) if isinstance(data.get("liquidity"), dict) else {}
    mv_ok = bool(mvrv.get("ok"))
    mv_zone = mvrv.get("zone") if mv_ok else None
    mv_note = f"MVRV Z {mvrv.get('display', '—')} · {mvrv.get('zone_label', '')}" if mv_ok else None
    mv_extra = None
    if mv_ok:
        if mv_zone == "danger":
            mv_extra = "과열 위험"
        elif mv_zone == "low":
            mv_extra = "과매도 구간"
        elif mv_zone == "near_low":
            mv_extra = "과매도 경계"
    if it and it.get("value") is not None:
        p = _d1(it, "pct")
        if p is not None:
            state = "급락" if p <= -3 else "하락" if p <= -1 else "급등" if p >= 3 else "상승" if p >= 1 else "보합"
            mv_flag = 2.0 if mv_zone in ("danger", "low") else 1.5 if mv_zone == "near_low" else 0.0
            add("btc", float(it["value"]), it.get("display") or f"${float(it['value']):,.0f}", p, f"{p:+.2f}%", "하루",
                state, "up" if p > 0 else "down" if p < 0 else "flat",
                abs(p) >= 3.0 or mv_zone in ("danger", "low", "near_low"), abs(p) / 3.0 + mv_flag,
                note=mv_note, extra=mv_extra)

    # 3) 구리 — 하루 ±3% 이상(관세·경기 민감)
    it = macs.get("copper")
    if it and it.get("value") is not None:
        p = _d1(it, "pct")
        if p is not None:
            state = "급등" if p >= 5 else "상승" if p >= 2 else "급락" if p <= -5 else "하락" if p <= -2 else "보합"
            add("copper", float(it["value"]), it.get("display") or f"${float(it['value']):g}", p, f"{p:+.2f}%", "하루",
                state, "up" if p > 0 else "down" if p < 0 else "flat", abs(p) >= 3.0, abs(p) / 3.0)

    # 4) 미국 10년물 금리 — 하루 ±8bp 이상
    it = inds.get("us10y")
    if it and it.get("value") is not None:
        bp = _d1(it, "abs")
        bp = bp * 100.0 if bp is not None else None
        if bp is not None:
            v = float(it["value"])
            state = "급등" if bp >= 10 else "급락" if bp <= -10 else "상승" if bp > 0 else "하락" if bp < 0 else "보합"
            add("us10y", v, it.get("display") or f"{v:.2f}%", _d1(it, "pct"), f"{bp:+.1f}bp", "하루",
                state, "warn" if abs(bp) >= 10 else "up" if bp > 0 else "down" if bp < 0 else "flat",
                abs(bp) >= 8.0, abs(bp) / 8.0 + (0.5 if v >= 5.0 else 0.0))

    # 5) MOVE — 하루 ±5pt 이상 또는 80(경계) 이상
    it = inds.get("move")
    if it and it.get("value") is not None:
        v = float(it["value"])
        pts = _d1(it, "abs")
        state = "위험" if v >= 120 else "경계" if v >= 80 else "안정"
        add("move", v, it.get("display") or f"{v:.1f}", _d1(it, "pct"),
            (f"{pts:+.1f}pt" if pts is not None else None), "하루", state,
            "bad" if v >= 120 else "warn" if v >= 80 else "good",
            v >= 80 or (pts is not None and abs(pts) >= 5), ((abs(pts) / 5.0) if pts is not None else 0.0) + (1.5 if v >= 80 else 0.0))

    # 6) VIX — 20(경계) 이상 또는 하루 ±10% 이상
    it = inds.get("vix")
    if it and it.get("value") is not None:
        v = float(it["value"])
        p = _d1(it, "pct")
        state = "공포" if v >= 30 else "경계" if v >= 20 else "안정"
        add("vix", v, it.get("display") or f"{v:.1f}", p,
            (f"{p:+.1f}%" if p is not None else None), "하루", state,
            "bad" if v >= 30 else "warn" if v >= 20 else "good",
            v >= 20 or (p is not None and abs(p) >= 10), ((abs(p) / 10.0) if p is not None else 0.0) + (2.0 if v >= 20 else 0.0))

    # 7) 금 — 하루 ±2% 이상
    it = macs.get("gold")
    if it and it.get("value") is not None:
        p = _d1(it, "pct")
        if p is not None:
            state = "급등" if p >= 2 else "상승" if p >= 0.5 else "급락" if p <= -2 else "하락" if p <= -0.5 else "보합"
            add("gold", float(it["value"]), it.get("display") or f"${float(it['value']):,.1f}", p, f"{p:+.2f}%", "하루",
                state, "up" if p > 0 else "down" if p < 0 else "flat", abs(p) >= 2.0, abs(p) / 2.0)

    # 8) 원/달러 환율 — 하루 ±0.8% 이상
    it = inds.get("usdkrw")
    if it and it.get("value") is not None:
        p = _d1(it, "pct")
        if p is not None:
            state = "환율 급등" if p >= 1.0 else "상승" if p >= 0.3 else "환율 급락" if p <= -1.0 else "하락" if p <= -0.3 else "보합"
            add("usdkrw", float(it["value"]), it.get("display") or f"{float(it['value']):,.0f}원", p, f"{p:+.2f}%", "하루",
                state, "up" if p > 0 else "down" if p < 0 else "flat", abs(p) >= 0.8, abs(p) / 0.8)

    # 9) 달러인덱스 (DXY) — 하루 ±0.8% 이상
    it = inds.get("dxy")
    if it and it.get("value") is not None:
        p = _d1(it, "pct")
        if p is not None:
            state = "달러 강세" if p >= 0.8 else "상승" if p >= 0.25 else "달러 약세" if p <= -0.8 else "하락" if p <= -0.25 else "보합"
            add("dxy", float(it["value"]), it.get("display") or f"{float(it['value']):.1f}", p, f"{p:+.2f}%", "하루",
                state, "up" if p > 0 else "down" if p < 0 else "flat", abs(p) >= 0.8, abs(p) / 0.8)

    # 10) 나스닥100 · 11) 코스피 — 하루 ±1.5% 이상
    for key, idx_id in (("ndx", "ndx"), ("kospi", "kospi")):
        it = inds.get(idx_id)
        if it and it.get("value") is not None:
            p = _d1(it, "pct")
            if p is not None:
                state = "급등" if p >= 2 else "상승" if p >= 0.3 else "급락" if p <= -2 else "하락" if p <= -0.3 else "보합"
                add(key, float(it["value"]), it.get("display") or f"{float(it['value']):,.0f}", p, f"{p:+.2f}%", "하루",
                    state, "up" if p > 0 else "down" if p < 0 else "flat", abs(p) >= 1.5, abs(p) / 1.5)

    # 12) 하이일드 스프레드 — 4%(주의) 이상 또는 1주 ±20bp 이상
    it = inds.get("hy")
    if it and it.get("value") is not None:
        v = float(it["value"])
        try:
            w1bp = float(it["changes"]["w1"]["abs"]) * 100.0
        except Exception:
            w1bp = None
        state = "위험" if v >= 5.0 else "주의" if v >= 4.0 else "안정"
        add("hy", v, it.get("display") or f"{v:.2f}%", _d1(it, "pct"),
            (f"1주 {w1bp:+.0f}bp" if w1bp is not None else None), "1주", state,
            "bad" if v >= 5.0 else "warn" if v >= 4.0 else "good",
            v >= 4.0 or (w1bp is not None and abs(w1bp) >= 20),
            ((abs(w1bp) / 20.0) if w1bp is not None else 0.0) + (2.0 if v >= 4.0 else 0.0))
    return out


def build_signal_radar(data: dict, news_pool: list[dict] | None = None,
                       extra_news: list[dict] | None = None,
                       now: datetime | None = None) -> dict:
    """실측 지표에서 '특이점'이 있는 지표를 골라 최근 수집 뉴스를 키워드로 연결한다.

    - 값·변동폭·상태 배지는 모두 market_data 실측값에서 계산한다(하드코딩 없음).
    - 뉴스는 제목·언론사·발행시각·원문 링크가 모두 있는 기사만 매칭한다.
    - 매칭된 기사가 없는 지표는 news=[] 로 두고 수치만 보여 준다(억지 문구 없음).
    """
    now = now or now_utc()
    pool: list[dict] = []
    seen: set[str] = set()
    for it in list(news_pool or []) + list(extra_news or []):
        if not isinstance(it, dict):
            continue
        title = str(it.get("title") or "").strip()
        source = str(it.get("source") or "").strip()
        url = str(it.get("url") or "").strip()
        pub = parse_iso(it.get("publishedAt"))
        if not title or not source or not url or not re.match(r"^https?://", url) or not pub:
            continue
        if pub > now + timedelta(hours=6) or pub < now - timedelta(days=SIGNAL_NEWS_MAX_AGE_DAYS):
            continue
        key = _norm_title(title)
        if key in seen:
            continue
        seen.add(key)
        pool.append({"title": title, "source": source, "url": url, "publishedAt": iso_utc(pub), "pub": pub})
    pool.sort(key=lambda n: n["pub"], reverse=True)

    items: list[dict] = []
    for cand in _signal_candidates(data):
        if not cand.get("notable"):
            continue
        strong = cand.get("strongKeywords") or []
        hits = [n for n in pool if any(_signal_kw_hit(n["title"].lower(), kw) for kw in cand["keywords"])]
        # 해당 자산·지표를 직접 가리키는 '핵심 키워드' 기사(예: 10년물·국채)를 먼저, 그다음 최신순
        hits.sort(key=lambda n: (0 if any(_signal_kw_hit(n["title"].lower(), kw) for kw in strong) else 1,
                                 -n["pub"].timestamp()))
        matched = hits[:SIGNAL_NEWS_MAX_PER_ITEM]
        news = []
        for n in matched:
            tags = _signal_tags(n["title"], cand["asset"])
            news.append({"title": n["title"], "source": n["source"], "url": n["url"],
                         "publishedAt": n["publishedAt"], "kst": kst_label(n["publishedAt"]),
                         "tags": tags, "tagText": " · ".join(tags)})
        items.append({
            "key": cand["key"], "emoji": cand["emoji"], "label": cand["label"],
            "value": cand.get("value"), "display": cand["display"],
            "changePct": cand.get("changePct"), "changeText": cand.get("changeText"),
            "changeBasis": cand.get("changeBasis"), "state": cand["state"], "tone": cand["tone"],
            "note": cand.get("note"), "extra": cand.get("extra"),
            "notable": True, "score": round(cand["score"] + (0.25 if news else 0.0), 2),
            "tags": news[0]["tags"] if news else [],
            "tagText": news[0]["tagText"] if news else "",
            "news": news,
        })
    items.sort(key=lambda x: (-x["score"], -len(x["news"]), x["key"]))
    return {
        "generatedAt": iso_utc(now),
        "generatedAtLabel": kst_label(iso_utc(now)),
        "source": "Google News RSS (거시·자산군별 검색) + 시장 실측 지표",
        "totalCandidates": len(SIGNAL_INDICATOR_DEFS),
        "items": items,
        "newsCount": sum(len(i["news"]) for i in items),
        "note": "특이점 지표는 실측 변동폭·수준·구간 전환으로만 고릅니다. 뉴스는 제목·출처·발행시각·원문 링크가 모두 확인된 실제 기사만 키워드로 연결했습니다.",
        "disclaimer": "참고용 정보이며 매수·매도 권유가 아닙니다.",
    }


# ---------------------------------------------------------------------------
# 위험도·경보 계산 (규칙 기반 참고값)
# ---------------------------------------------------------------------------
def _clamp(x: float, lo: float = 0.0, hi: float = 100.0) -> float:
    return max(lo, min(hi, x))


def _ma_stats(series: list[dict], window: int = 200) -> dict:
    """마지막 종가의 200일선 대비 위치와 연속 거래일 수."""
    closes = [float(p["v"]) for p in series]
    if len(closes) < window:
        return {"pct": 0.0, "above": True, "days": 0, "date": series[-1]["d"] if series else None}
    def above_at(i: int) -> bool:
        ma = sum(closes[i - window + 1: i + 1]) / window
        return closes[i] >= ma
    last_v = closes[-1]
    ma = sum(closes[-window:]) / window
    pct = (last_v / ma - 1.0) * 100.0 if ma else 0.0
    above = last_v >= ma
    days = 0
    i = len(closes) - 1
    while i >= window - 1 and above_at(i) == above:
        days += 1
        i -= 1
    return {
        "pct": round(pct, 2),
        "above": above,
        "days": days,
        "date": series[-1]["d"],
        "ma": round(ma, 2),
    }


def _vix_streak(series: list[dict], threshold: float = 30.0, days: int = 3) -> bool:
    vals = [float(p["v"]) for p in (series or [])[-days:]]
    return len(vals) == days and all(v >= threshold for v in vals)


def _fmt_signed_pct(p: float) -> str:
    return f"{p:+.1f}%"


# ---------------------------------------------------------------------------
# 26차: 시장 국면(시기) 4단계 — 실제 지표 값 기반 규칙 판정
# ---------------------------------------------------------------------------
# 0~100 종합위험도 스펙트럼의 구간과 국면 이름. 게이지·배지·요약 문장에 그대로 쓴다.
MARKET_PHASES = [
    {"key": "stable", "step": 1, "emoji": "🟢", "label": "안정·확장기", "from": 0, "to": 35, "color": "#16a34a",
     "headline": "위험 지표가 낮고 추세가 우호적인 안정·확장 구간입니다.",
     "detail": "공포·신용·변동성 지표가 진정되고 지수가 200일선 위에 있는 확장 흐름입니다. 과열 신호가 켜지기 전까지 추세를 지켜보는 시기입니다."},
    {"key": "caution", "step": 2, "emoji": "🟡", "label": "경계·변곡점", "from": 35, "to": 55, "color": "#ca8a04",
     "headline": "위험 신호가 일부 켜진 변곡점 구간입니다. 위험 지표의 방향을 함께 살펴보세요.",
     "detail": "위기 단계는 아니지만 금리·변동성·시장 폭 중 일부가 흔들리며 추세 전환 여부를 가늠하는 시기입니다."},
    {"key": "stress", "step": 3, "emoji": "🟠", "label": "스트레스·조정기", "from": 55, "to": 70, "color": "#ea580c",
     "headline": "신용·변동성·추세가 함께 약해진 스트레스 구간입니다. 비중 관리가 필요한 시기입니다.",
     "detail": "경보 조건이 여러 개 충족되며 조정 압력이 커진 시기입니다. 현금·방어 자산 비중을 점검해 볼 구간입니다."},
    {"key": "crisis", "step": 4, "emoji": "🔴", "label": "위기·침체 경보", "from": 70, "to": 100, "color": "#dc2626",
     "headline": "강한 위험 신호가 겹친 위기·침체 경보 구간입니다. 위험 관리가 우선입니다.",
     "detail": "경보 단계가 강한 위험이거나 위험도·변동성·신용 지표가 위험선을 넘은 시기입니다."},
]
MARKET_PHASE_BY_KEY = {p["key"]: p for p in MARKET_PHASES}


def classify_market_phase(*, score, stage="", vix=None, move=None, hy=None, spread=None,
                          cnn=None, breadth_pct=None, spx_above=True, ndx_above=True,
                          mvrv_z=None) -> str:
    """실측 지표에서 시장 국면 키(stable/caution/stress/crisis)를 판정한다.

    - crisis : 경보 '강한 위험' 또는 위험도 70+ 이면서 VIX 30+ / MOVE 120+ / HY 5.0%+ 중 하나
    - stress : 경보 '비중 축소 검토', 위험도 55+, VIX 30+, MOVE 120+, HY 4.5%+,
               또는 시장 폭 40% 미만이면서 지수 하나가 200일선 아래
    - caution: 경보 '주의', 위험도 35+, VIX 20+, MOVE 80+, HY 4.0%+, 시장 폭 50% 미만,
               지수 하나라도 200일선 아래, 10-2 금리차 역전, BTC MVRV Z 3.5+
    - stable : 위 어디에도 해당하지 않음
    """
    try:
        sc = float(score) if score is not None else 0.0
    except (TypeError, ValueError):
        sc = 0.0

    def _f(x, default=0.0):
        try:
            return float(x) if x is not None else default
        except (TypeError, ValueError):
            return default

    vix, move, hy, spread = _f(vix), _f(move), _f(hy), _f(spread)
    bp = _f(breadth_pct, 50.0)
    st = str(stage or "")
    if st == "강한 위험" or (sc >= 70 and (vix >= 30 or move >= 120 or hy >= 5.0)):
        return "crisis"
    if (st == "비중 축소 검토" or sc >= 55 or vix >= 30 or move >= 120 or hy >= 4.5
            or (bp < 40 and (not spx_above or not ndx_above))):
        return "stress"
    if (st == "주의" or sc >= 35 or vix >= 20 or move >= 80 or hy >= 4.0 or bp < 50
            or (not spx_above) or (not ndx_above) or spread < 0
            or (mvrv_z is not None and _f(mvrv_z) >= 3.5)):
        return "caution"
    return "stable"


def compute_risk(data: dict, today: str | None = None) -> dict:
    """지표 값·시계열에서 종합위험도, 경보 단계, 신호, 칩을 계산한다.

    원본 앱의 산식은 공개되지 않았으므로, 스냅샷의 그룹 점수·경계값과 일치하도록
    역설계한 투명한 규칙 기반 점수다. (참고용, 매수·매도 권유 아님)
    """
    inds = {i["id"]: i for i in data.get("indicators", [])}
    series = data.get("series", {})
    prev = data.get("risk") or {}
    today = today or datetime.now(KST).strftime("%Y-%m-%d")

    def val(idx: str, default: float = 0.0) -> float:
        try:
            return float(inds[idx]["value"])
        except Exception:
            return default

    def chg(idx: str, period: str, field: str = "abs", default: float = 0.0) -> float:
        try:
            v = inds[idx]["changes"][period][field]
            return float(v) if v is not None else default
        except Exception:
            return default

    v10, v2, spread = val("us10y", 4.0), val("us2y", 4.0), val("spread", 0.0)
    vix, move, hy, ig, cnn = val("vix", 18.0), val("move", 90.0), val("hy", 3.5), val("ig", 1.0), val("cnn", 50.0)
    wti, dxy, krw = val("wti", 70.0), val("dxy", 100.0), val("usdkrw", 1300.0)
    spx_series = series.get("spx") or []
    ndx_series = series.get("ndx") or []
    spx200 = _ma_stats(spx_series) if spx_series else dict(prev.get("spx200") or {"pct": 0.0, "above": True, "days": 0, "date": None})
    ndx200 = _ma_stats(ndx_series) if ndx_series else dict(prev.get("ndx200") or {"pct": 0.0, "above": True, "days": 0, "date": None})

    breadth = dict(prev.get("breadth") or {
        "pct": 50.0, "above": None, "total": None, "date": None,
        "source": "S&P 500 구성종목 공개 목록 + Yahoo Finance 일간 종가로 계산 (마지막 확인값)",
    })
    b_pct = float(breadth.get("pct") or 50.0)

    # --- 그룹 점수 ---------------------------------------------------------
    rates = round(
        0.35 * _clamp((v10 - 3.4) / 2.0 * 100)
        + 0.20 * _clamp((v2 - 3.0) / 2.2 * 100)
        + 0.25 * _clamp(55 - spread * 40)
        + 0.20 * _clamp(50 + chg("us10y", "m1", "abs") * 1.45)
    )
    volatility = round(
        0.35 * _clamp((vix - 12) / 28 * 100)
        + 0.35 * _clamp((move - 70) / 58 * 100)
        + 0.20 * _clamp(50 + chg("move", "d1", "abs") * 4)
        + 0.10 * _clamp(50 + chg("vix", "d1", "pct") * 3)
    )
    credit = round(
        0.50 * _clamp((hy - 2.35) / 3.95 * 100)
        + 0.20 * _clamp((ig - 0.7) / 1.5 * 100)
        + 0.20 * _clamp(50 + chg("hy", "w1", "abs") * 100 * 0.65)
        + 0.10 * _clamp(50 + chg("hy", "m1", "abs") * 100 * 0.6)
    )
    sentiment = round(_clamp(cnn * 0.6))
    oil_fx = round(
        0.30 * _clamp((wti - 55) / 55 * 100)
        + 0.35 * _clamp((dxy - 95) / 20 * 100)
        + 0.35 * _clamp((krw - 1250) / 200 * 100)
    )
    equity = round(
        0.50 * _clamp((65 - b_pct) * 2.5)
        + 0.15 * _clamp(50 - spx200["pct"] * 4)
        + 0.15 * _clamp(50 - ndx200["pct"] * 4)
        + 0.20 * _clamp(50 - chg("spx", "w1", "pct") * 8)
    )

    def level_of(score: int) -> str:
        if score < 35:
            return "안정"
        if score < 55:
            return "주의"
        if score < 70:
            return "경계"
        return "위험"

    groups = [
        {"key": "rates", "label": "금리", "score": rates, "level": level_of(rates)},
        {"key": "volatility", "label": "변동성", "score": volatility, "level": level_of(volatility)},
        {"key": "credit", "label": "신용", "score": credit, "level": level_of(credit)},
        {"key": "sentiment", "label": "심리", "score": sentiment, "level": level_of(sentiment)},
        {"key": "oil_fx", "label": "유가·달러", "score": oil_fx, "level": level_of(oil_fx)},
        {"key": "equity", "label": "주식 맥락", "score": equity, "level": level_of(equity)},
    ]
    weights = {"rates": 0.20, "volatility": 0.18, "credit": 0.21, "sentiment": 0.10, "oil_fx": 0.13, "equity": 0.18}
    raw_score = sum(g["score"] * weights[g["key"]] for g in groups)
    confirmed = sum(1 for g in groups if g["score"] >= 50)
    cap = {0: 35, 1: 55, 2: 70}.get(confirmed, 100)
    score = int(round(min(raw_score, cap)))
    if score < 35:
        zone = "안정"
    elif score < 55:
        zone = "주의"
    elif score < 70:
        zone = "경계"
    else:
        zone = "위험"
    cap_note = None
    if cap < 100:
        cap_note = f"상한 {cap}점 — 확인 그룹 {confirmed}개뿐이라 점수는 여기까지만"

    # --- 경보 조건 ---------------------------------------------------------
    def c_breadth_below(threshold: float, label: str) -> dict:
        met = b_pct < threshold
        if met:
            dist = f"{threshold:g}%보다 {threshold - b_pct:.1f}%p 아래"
        else:
            dist = f"{threshold:g}%까지 {b_pct - threshold:.1f}%p 내려가면 충족"
        return {"met": met, "condition": label, "current": f"{b_pct:.1f}%", "distance": dist}

    def c_hy_above(threshold: float, label: str) -> dict:
        met = hy >= threshold
        bp = abs(round((threshold - hy) * 100))
        dist = f"{threshold:g}% 이상 유지" if met else f"{threshold:g}%까지 {bp}bp 오르면 충족"
        return {"met": met, "condition": label, "current": f"{hy:.2f}%", "distance": dist}

    def c_us10y_above(threshold: float) -> dict:
        met = v10 >= threshold
        bp = abs(round((v10 - threshold) * 100))
        dist = f"{threshold:g}%보다 {bp}bp 위" if met else f"{threshold:g}%까지 {bp}bp 내려가면 충족"
        return {"met": met, "condition": f"미국 10년물 {threshold:g}% 이상", "current": f"{v10:.2f}%", "distance": dist}

    def c_both_below() -> dict:
        met = (not spx200["above"]) and (not ndx200["above"])
        cur = f"S&P {spx200['pct']:+.1f}% · 나스닥100 {ndx200['pct']:+.1f}%"
        dist = "둘 다 200일선 아래" if met else "둘 다 아래로 내려가야 충족"
        return {"met": met, "condition": "S&P 500·나스닥100 모두 200일선 아래", "current": cur, "distance": dist}

    def c_move_above(threshold: float) -> dict:
        met = move >= threshold
        dist = f"{threshold:g}보다 {move - threshold:.1f} 위" if met else f"{threshold:g}까지 {threshold - move:.1f} 오르면 충족"
        return {"met": met, "condition": f"MOVE {threshold:g} 이상", "current": f"{move:.1f}", "distance": dist}

    def c_vix_streak(threshold: float = 30.0, days: int = 3) -> dict:
        met = _vix_streak(series.get("vix") or [], threshold, days)
        dist = f"{days}거래일째 {threshold:g} 이상" if met else f"{threshold:g}까지 {max(0.0, threshold - vix):.1f} 오르면 충족"
        return {"met": met, "condition": f"VIX {threshold:g} 이상 {days}거래일 지속", "current": f"{vix:.1f}", "distance": dist}

    def c_spx_recovery() -> dict:
        met = spx200["above"]
        cur = f"200일선 대비 {spx200['pct']:+.1f}%"
        dist = f"{spx200['days']}거래일째 위" if met else f"{spx200['days']}거래일째 아래"
        return {"met": met, "condition": "S&P 500 200일선 회복 (위)", "current": cur, "distance": dist}

    def c_breadth_above(threshold: float = 50.0) -> dict:
        met = b_pct >= threshold
        if met:
            dist = f"{threshold:g}%보다 {b_pct - threshold:.1f}%p 위"
        else:
            dist = f"{threshold:g}%까지 {threshold - b_pct:.1f}%p 올라가면 충족"
        return {"met": met, "condition": "시장 폭 50% 회복", "current": f"{b_pct:.1f}%", "distance": dist}

    def c_hy_recovery() -> dict:
        m1_bp = chg("hy", "m1", "abs") * 100
        met = m1_bp <= -25
        cur = f"1개월 {m1_bp:+.0f}bp"
        dist = "1개월 25bp 이상 축소" if met else f"축소 조건까지 {abs(m1_bp + 25):.0f}bp 더 좁아져야 함"
        return {"met": met, "condition": "하이일드 스프레드 1개월 25bp 이상 축소", "current": cur, "distance": dist}

    def c_cnn_below(threshold: float = 10.0) -> dict:
        met = cnn < threshold
        dist = f"{threshold:g} 미만 (극단 공포)" if met else f"{threshold:g}까지 {cnn - threshold:.1f}포인트 내려가면 충족"
        return {"met": met, "condition": "CNN 공포지수 10 미만 (극단 공포·투매 구간)", "current": f"{cnn:.1f}", "distance": dist}

    stages = [
        {"key": "caution", "title": "주의", "rule": "3개 중 2개 충족", "needed": 2,
         "conditions": [c_breadth_below(50, "시장 폭 50% 미만 (200일선 위 종목 비율)"),
                        c_hy_above(4, "하이일드 스프레드 4% 돌파"),
                        c_us10y_above(4.75)]},
        {"key": "reduce", "title": "비중 축소 검토", "rule": "3개 모두 충족", "needed": 3,
         "conditions": [c_both_below(), c_breadth_below(40, "시장 폭 40% 미만"),
                        c_hy_above(4.5, "하이일드 스프레드 4.5% 이상")]},
        {"key": "strong", "title": "강한 위험", "rule": "3개 중 2개 충족", "needed": 2,
         "conditions": [c_hy_above(5.5, "하이일드 스프레드 5.5% 이상"),
                        c_move_above(120), c_vix_streak(30, 3)]},
    ]
    for st in stages:
        st["met_count"] = sum(1 for c in st["conditions"] if c["met"])
        st["total"] = len(st["conditions"])
        st["met"] = st["met_count"] >= st["needed"]
    recovery = {"title": "다시 담기 검토 조건",
                "conditions": [c_spx_recovery(), c_breadth_above(50), c_hy_recovery(), c_cnn_below(10)]}
    recovery["met_count"] = sum(1 for c in recovery["conditions"] if c["met"])
    recovery["total"] = len(recovery["conditions"])

    if stages[2]["met"]:
        stage = "강한 위험"
    elif stages[1]["met"]:
        stage = "비중 축소 검토"
    elif stages[0]["met"]:
        stage = "주의"
    else:
        stage = "해당 없음"
    prev_stage = prev.get("stage")
    stage_since = prev.get("stage_since") if prev_stage == stage else today
    if not stage_since:
        stage_since = today

    next_stage = None
    if stage == "해당 없음":
        next_stage = stages[0]
    elif stage == "주의":
        next_stage = stages[1]
    elif stage == "비중 축소 검토":
        next_stage = stages[2]
    next_line = ""
    if next_stage:
        unmet = [c for c in next_stage["conditions"] if not c["met"]]
        if unmet:
            next_line = f"다음 단계({next_stage['title']})까지: " + " · ".join(
                f"{c['condition']}: {c['distance']}" for c in unmet)
        else:
            next_line = f"다음 단계({next_stage['title']}) 조건이 모두 충족됐어요."
    else:
        next_line = "현재 최고 단계(강한 위험) 조건이 충족된 상태예요."

    if stage == "해당 없음":
        status_line = "매도·비중축소 경보 조건이 켜지지 않은 상태예요."
    else:
        status_line = f"매도·비중축소 경보 현재 단계는 '{stage}'입니다. 아래 표에서 충족 조건을 확인하세요."

    trend_line = (
        f"S&P 500 200일선 대비 {spx200['pct']:+.1f}% ({spx200['days']}거래일째 {'위' if spx200['above'] else '아래'}) · "
        f"나스닥100 200일선 대비 {ndx200['pct']:+.1f}% ({ndx200['days']}거래일째 {'위' if ndx200['above'] else '아래'})"
    )

    # --- 구간(레짐) --------------------------------------------------------
    if stage == "강한 위험":
        regime, regime_color = "강한 위험 구간", "#b91c1c"
    elif stage == "비중 축소 검토":
        regime, regime_color = "비중 축소 검토 구간", "#9a3412"
    elif stage == "주의":
        regime, regime_color = "주의 구간", "#92400e"
    elif recovery["met_count"] >= 2:
        regime, regime_color = "다시 담기 검토 구간", "#166534"
    elif score < 35:
        regime, regime_color = "안정 구간", "#166534"
    else:
        regime, regime_color = "중립 구간", "#92400e"

    headline = {
        "다시 담기 검토 구간": "위험 신호가 풀리고 다시 담기 조건이 채워지는 중이에요.",
        "안정 구간": "위험 신호가 적은 안정 구간이에요.",
        "중립 구간": "위험 신호가 크지 않은 중립 구간이에요. 지표 변화를 지켜보세요.",
        "주의 구간": "주의 신호가 켜진 구간이에요. 위험 지표를 함께 살펴보세요.",
        "비중 축소 검토 구간": "비중 축소를 검토할 만큼 경보 조건이 충족됐어요.",
        "강한 위험 구간": "강한 위험 구간입니다. 위험 관리가 우선이에요.",
    }.get(regime, "시장 위험 지표를 확인하세요.")
    hy_w1_bp = chg("hy", "w1", "abs") * 100
    summary = (
        f"미국 10년물 금리는 {v10:.2f}%이고, 하이일드 스프레드는 1주 {hy_w1_bp:+.0f}bp "
        f"{'좁혀져 신용 경계가 완화됐어요' if hy_w1_bp < 0 else '넓어져 신용 경계가 커졌어요'} · "
        f"가장 높은 위험 그룹은 {max(groups, key=lambda g: g['score'])['label']}"
        f"({max(groups, key=lambda g: g['score'])['score']} {max(groups, key=lambda g: g['score'])['level']})"
    )

    # --- 홈 칩 -------------------------------------------------------------
    spx_date = short_md((spx_series[-1]["d"] + "T00:00:00+09:00") if spx_series else None)
    hy_date = short_md((series.get("hy")[-1]["d"] + "T00:00:00+09:00") if series.get("hy") else None)
    b_date = short_md((breadth.get("date") + "T00:00:00+09:00") if breadth.get("date") else None)
    chips = [
        {"text": f"시장 폭 {b_pct:.1f}%", "basis": f"· 주의선 50% {'위' if b_pct >= 50 else '아래'}",
         "date": f"{b_date} 기준", "delayed": False},
        {"text": f"S&P 500 200일선 {'위' if spx200['above'] else '아래'} {spx200['pct']:+.1f}%",
         "basis": "", "date": f"{spx_date} 기준", "delayed": False},
        {"text": f"하이일드 {hy:.2f}%", "basis": f"· 주의선 4% {'위' if hy >= 4 else '아래'}",
         "date": f"{hy_date} 기준·지연", "delayed": True},
    ]

    # --- 켜진 신호 ---------------------------------------------------------
    rules = []
    d1_move = chg("move", "d1", "abs")
    d1_vix_pct = chg("vix", "d1", "pct")
    d1_10y_bp = chg("us10y", "d1", "abs") * 100
    d1_krw_pct = chg("usdkrw", "d1", "pct")
    d1_wti_pct = chg("wti", "d1", "pct")
    rules.append(("move_spike", "경고", d1_move >= 5,
                  "채권 불안이 하루 만에 급등 (MOVE +5pt 이상)", "채권 변동성 급등",
                  f"MOVE 경고 하루 {d1_move:+.1f}pt"))
    rules.append(("us10y_high", "경고", v10 >= 5.0,
                  "금리가 주식에 강하게 부담되는 수준 (미국 10년물 5.0% 상회)", "밸류에이션 압박이 강한 구간",
                  f"10년물 경고 {v10:.2f}%"))
    rules.append(("move_high", "주의", move >= 80,
                  "채권시장 불안이 경계 수준 (MOVE 80 상회)", "채권 변동성 경계 구간 진입",
                  f"MOVE 주의 {move:.1f}"))
    rules.append(("move_extreme", "경고", move >= 120,
                  "채권시장 불안이 위험 수준 (MOVE 120 상회)", "채권 변동성 위험 구간",
                  f"MOVE 경고 {move:.1f}"))
    rules.append(("vix_high", "경고", vix >= 30,
                  "주식시장 공포가 극단 수준 (VIX 30 상회)", "주식 변동성 위험 구간",
                  f"VIX 경고 {vix:.1f}"))
    rules.append(("vix_jump", "주의", d1_vix_pct >= 20,
                  "VIX가 하루 만에 급등 (전일 대비 +20% 이상)", "단기 변동성 확대",
                  f"VIX 주의 {vix:.1f}"))
    rules.append(("hy_high", "주의", hy >= 4.0,
                  "하이일드 스프레드 4% 돌파", "신용 경계 구간 진입",
                  f"하이일드 주의 {hy:.2f}%"))
    rules.append(("hy_stress", "경고", hy >= 5.0,
                  "하이일드 스프레드 5% 이상", "신용 위험 확대",
                  f"하이일드 경고 {hy:.2f}%"))
    rules.append(("breadth_low", "주의", b_pct < 50,
                  "시장 폭 50% 미만 (200일선 위 종목 비율)", "상승 종목 비율 축소",
                  f"시장 폭 주의 {b_pct:.1f}%"))
    rules.append(("cnn_fear", "주의", cnn < 10,
                  "CNN 공포·탐욕지수 10 미만 (극단 공포)", "투매 구간 진입",
                  f"CNN 공포 {cnn:.1f}"))
    rules.append(("us10y_jump", "주의", d1_10y_bp >= 10,
                  "미국 10년물 금리가 하루 만에 급등 (+10bp 이상)", "금리 충격",
                  f"10년물 주의 {v10:.2f}%"))
    rules.append(("krw_jump", "주의", d1_krw_pct >= 1.0,
                  "원/달러 환율 급등 (하루 +1% 이상)", "원화 약세 확대",
                  f"원/달러 주의 {krw:,.0f}원"))
    rules.append(("wti_jump", "주의", d1_wti_pct >= 4.0,
                  "WTI 유가 급등 (하루 +4% 이상)", "유가 충격",
                  f"WTI 주의 ${wti:.1f}"))
    rules.append(("spx_below_200", "주의", not spx200["above"],
                  "S&P 500이 200일선 아래로 내려감", "중기 추세 약화",
                  f"S&P 200일선 아래 {spx200['pct']:+.1f}%"))
    prev_signals = {s.get("key"): s for s in (prev.get("signals") or []) if isinstance(s, dict)}
    signals = []
    ordered = sorted(enumerate(rules), key=lambda pair: (0 if pair[1][1] == "경고" else 1, pair[0]))
    for _, (key, sev, active, title, desc, short) in ordered:
        if not active or len(signals) >= 6:
            continue
        since = (prev_signals.get(key) or {}).get("since") or today
        signals.append({
            "key": key, "severity": sev, "color": "#9a3412" if sev == "경고" else "#92400e",
            "title": title, "desc": desc, "short": short, "since": since,
        })

    # --- 오늘의 시장 요약 브리핑 (규칙 기반 · 체크포인트 3가지) ---------------
    top_group = max(groups, key=lambda g: g["score"])
    low_group = min(groups, key=lambda g: g["score"])
    breadth_ratio = (
        f"{breadth.get('above')}/{breadth.get('total')}"
        if breadth.get("total") not in (None, 0) else "—"
    )
    cnn_rating = str((inds.get("cnn") or {}).get("rating") or "").strip()
    cnn_txt = f"{cnn:.1f}" + (f" {cnn_rating}" if cnn_rating else "")
    vix_d1_pct = chg("vix", "d1", "pct")
    move_d1_pt = chg("move", "d1", "abs")
    us10y_m1_bp = chg("us10y", "m1", "abs") * 100

    # 1) 금리: 10년-2년 금리차 + 10년물 수준
    if spread < 0:
        rates_pri, rates_tone = 3, "warn"
        rates_text = (
            f"10년-2년 금리차 {spread:+.2f}%p로 역전 — 경기 둔화 우려를 시사하는 구간입니다. "
            f"미국 10년물은 {v10:.2f}%입니다."
        )
    else:
        if v10 >= 5.0 or spread < 0.25:
            rates_pri = 3 if v10 >= 5.0 else 2
        elif v10 >= 4.75:
            rates_pri = 2
        else:
            rates_pri = 1
        rates_tone = "warn" if v10 >= 4.75 else ("watch" if v10 >= 4.5 or spread < 0.25 else "good")
        if v10 >= 4.75:
            rates_level = f"4.75% 주의선 위({(v10 - 4.75) * 100:+.0f}bp)"
        elif v10 >= 4.5:
            rates_level = f"4.75% 주의선까지 {(4.75 - v10) * 100:.0f}bp"
        else:
            rates_level = "4.5% 아래 안정 구간"
        rates_text = (
            f"10년-2년 금리차 {spread:+.2f}%p(정상·역전 아님) · 미국 10년물 {v10:.2f}%로 {rates_level} · "
            f"10년물 1개월 변화 {us10y_m1_bp:+.0f}bp."
        )

    # 2) 변동성: VIX · MOVE
    vix_level = "위험" if vix >= 30 else ("경계" if vix >= 20 else "안정")
    move_level = "위험" if move >= 120 else ("경계" if move >= 80 else "안정")
    vol_tone = "warn" if (vix >= 30 or move >= 120) else ("watch" if (vix >= 20 or move >= 80) else "good")
    vol_pri = 3 if vol_tone == "warn" else (2 if vol_tone == "watch" else 1)
    vol_bits = []
    if abs(move_d1_pt) >= 5:
        vol_bits.append(f"MOVE 전일 {move_d1_pt:+.1f}pt")
    if abs(vix_d1_pct) >= 10:
        vol_bits.append(f"VIX 전일 {vix_d1_pct:+.1f}%")
    vol_text = f"VIX {vix:.1f}({vix_level}) · MOVE {move:.1f}({move_level})"
    if vol_bits:
        vol_text += " · " + " · ".join(vol_bits)
    if move >= 80 and vix < 20:
        vol_state = "채권 변동성이 주식보다 먼저 경계 신호를 보냅니다."
    elif move >= 80 and vix >= 20:
        vol_state = "채권·주식 모두 변동성이 큰 구간입니다."
    else:
        vol_state = "변동성은 아직 안정 구간입니다."
    vol_text += " — " + vol_state

    # 3) 시장 폭 (200일선 상회 비율)
    if b_pct < 40:
        b_pri, b_tone, b_state = 3, "warn", "40% 아래"
    elif b_pct < 50:
        b_pri, b_tone, b_state = 2, "watch", "50% 주의선 아래"
    elif b_pct <= 55:
        b_pri, b_tone, b_state = 2, "watch", "50% 주의선 부근"
    else:
        b_pri, b_tone, b_state = 1, "good", "50% 주의선 위"
    breadth_text = f"시장 폭 {b_pct:.1f}%({breadth_ratio}, 200일선 위) — {b_state}."

    # 4) 공포·탐욕지수
    if cnn < 10 or cnn >= 90:
        s_pri, s_tone = 3, "warn"
    elif cnn < 25 or cnn >= 75:
        s_pri, s_tone = 2, "watch"
    else:
        s_pri, s_tone = 1, "good"
    if cnn < 10:
        sent_state = "극단 공포(10 미만) 구간"
    elif cnn < 25:
        sent_state = "공포 구간"
    elif cnn >= 90:
        sent_state = "극단 탐욕 구간"
    elif cnn >= 75:
        sent_state = "탐욕 구간"
    else:
        sent_state = f"극단 공포(10 미만)까지 {max(0.0, cnn - 10):.1f}p"
    sentiment_text = f"CNN 공포·탐욕지수 {cnn_txt} — {sent_state}."

    # 5) 신용
    if hy >= 5.0:
        c_pri, c_tone = 3, "warn"
    elif hy >= 4.0:
        c_pri, c_tone = 2, "watch"
    else:
        c_pri, c_tone = 1, "good"
    credit_text = (
        f"하이일드 스프레드 {hy:.2f}%(주의선 4% {'위' if hy >= 4.0 else '아래'}) · "
        f"1주 {hy_w1_bp:+.0f}bp — "
        + ("신용 경계가 넓어지는 중입니다." if hy_w1_bp > 0 and hy >= 4.0 else
           "신용 경계가 완화됐습니다." if hy_w1_bp <= 0 else "신용 스프레드를 지켜보세요.")
    )

    # 6) 지수 추세
    if not spx200["above"] and not ndx200["above"]:
        t_pri, t_tone, t_state = 3, "warn", "두 지수 모두 200일선 아래."
    elif not spx200["above"] or not ndx200["above"]:
        t_pri, t_tone, t_state = 2, "watch", "지수 흐름이 엇갈립니다."
    else:
        t_pri, t_tone, t_state = 1, "good", "두 지수 모두 200일선 위."
    trend_text = (
        f"S&P 500 200일선 {'위' if spx200['above'] else '아래'} {spx200['pct']:+.1f}% · "
        f"나스닥100 {'위' if ndx200['above'] else '아래'} {ndx200['pct']:+.1f}% — {t_state}"
    )

    candidates = [
        {"key": "rates", "label": "금리·장단기차", "tone": rates_tone, "text": rates_text, "_pri": rates_pri},
        {"key": "volatility", "label": "변동성(VIX·MOVE)", "tone": vol_tone, "text": vol_text, "_pri": vol_pri},
        {"key": "breadth", "label": "시장 폭", "tone": b_tone, "text": breadth_text, "_pri": b_pri},
        {"key": "sentiment", "label": "공포·탐욕", "tone": s_tone, "text": sentiment_text, "_pri": s_pri},
        {"key": "credit", "label": "신용", "tone": c_tone, "text": credit_text, "_pri": c_pri},
        {"key": "trend", "label": "지수 추세", "tone": t_tone, "text": trend_text, "_pri": t_pri},
    ]
    ranked = sorted(enumerate(candidates), key=lambda pair: (-pair[1]["_pri"], pair[0]))
    checkpoints = [
        {"key": c["key"], "label": c["label"], "tone": c["tone"], "text": c["text"]}
        for _, c in ranked[:3]
    ]

    if stage == "해당 없음":
        b_headline = (
            f"{regime} · 종합위험도 {score}점({zone}) — 가장 높은 위험 그룹은 "
            f"{top_group['label']} {top_group['score']}점({top_group['level']}), "
            f"가장 낮은 그룹은 {low_group['label']} {low_group['score']}점({low_group['level']})"
        )
    else:
        b_headline = (
            f"경보 '{stage}' 단계 · {regime} · 종합위험도 {score}점({zone}) — "
            f"가장 높은 위험 그룹은 {top_group['label']} {top_group['score']}점({top_group['level']})"
        )
    b_signal_line = (
        f"켜진 위험 신호 {len(signals)}개 — " + " · ".join(s["short"] for s in signals[:3]) + "."
        if signals else "지금 켜진 위험 신호가 없습니다."
    )
    b_summary = (
        f"미국 10년물 {v10:.2f}% · 10년-2년 금리차 {spread:+.2f}%p · VIX {vix:.1f} · MOVE {move:.1f} · "
        f"CNN 공포·탐욕 {cnn_txt} · 시장 폭 {b_pct:.1f}%({breadth_ratio}) · 하이일드 {hy:.2f}% 기준. "
        + b_signal_line
    )
    briefing = {
        "title": "오늘의 시장 요약",
        "date": today,
        "asOfLabel": f"{int(today[5:7])}/{int(today[8:10])} 기준",
        "headline": b_headline,
        "summary": b_summary,
        "checkpoints": checkpoints,
        "disclaimer": "지표 값에서 규칙 기반으로 자동 생성한 참고용 요약이며 매수·매도 권유가 아닙니다.",
    }

    # --- 26차: 시장 국면(지금이 어느 시기인가) + 핵심 근거 3가지 + 게이지 ---------
    liq = data.get("liquidity") if isinstance(data.get("liquidity"), dict) else {}
    mvrv_info = liq.get("mvrv") if isinstance(liq.get("mvrv"), dict) else {}
    mvrv_z = mvrv_info.get("value") if mvrv_info.get("ok") else None
    phase_key = classify_market_phase(
        score=score, stage=stage, vix=vix, move=move, hy=hy, spread=spread, cnn=cnn,
        breadth_pct=b_pct, spx_above=bool(spx200["above"]), ndx_above=bool(ndx200["above"]),
        mvrv_z=mvrv_z,
    )
    pdef = MARKET_PHASE_BY_KEY[phase_key]

    def _mvrv_state(z):
        if z is None:
            return "—"
        if z >= 7:
            return "과열 위험"
        if z >= 3.5:
            return "과열 경계"
        if z < 0:
            return "과매도"
        if z < 0.5:
            return "과매도 경계"
        return "중립"

    # 근거 후보: (심각도 0~3, 라벨, 실측값, 상태 문구) — 모두 현재 실측값
    reason_cands = [
        {"key": "vix", "sev": 3 if vix >= 30 else 2 if vix >= 20 else 1 if vix >= 15 else 0,
         "label": "VIX", "value": f"{vix:.1f}", "state": "공포" if vix >= 30 else "경계" if vix >= 20 else "안정"},
        {"key": "move", "sev": 3 if move >= 120 else 2 if move >= 100 else 1 if move >= 80 else 0,
         "label": "MOVE", "value": f"{move:.1f}", "state": "위험" if move >= 120 else "경계" if move >= 80 else "안정"},
        {"key": "us10y", "sev": 3 if v10 >= 5.0 else 2 if v10 >= 4.75 else 1 if v10 >= 4.5 else 0,
         "label": "미 10년물", "value": f"{v10:.2f}%", "state": "5% 상회" if v10 >= 5.0 else "주의선 위" if v10 >= 4.75 else "안정"},
        {"key": "hy", "sev": 3 if hy >= 5.0 else 2 if hy >= 4.5 else 1 if hy >= 4.0 else 0,
         "label": "하이일드", "value": f"{hy:.2f}%", "state": "위험" if hy >= 5.0 else "경계" if hy >= 4.0 else "안정"},
        {"key": "breadth", "sev": 3 if b_pct < 40 else 2 if b_pct < 50 else 1 if b_pct < 55 else 0,
         "label": "시장 폭", "value": f"{b_pct:.1f}%", "state": "40% 아래" if b_pct < 40 else "50% 아래" if b_pct < 50 else "50% 위"},
        {"key": "cnn", "sev": 2 if (cnn < 10 or cnn >= 90) else 1 if (cnn < 25 or cnn >= 75) else 0,
         "label": "CNN 공포·탐욕", "value": f"{cnn:.1f}",
         "state": "극단 공포" if cnn < 10 else "공포" if cnn < 25 else "극단 탐욕" if cnn >= 90 else "탐욕" if cnn >= 75 else "중립"},
        {"key": "spread", "sev": 3 if spread < 0 else 1 if spread < 0.25 else 0,
         "label": "10년-2년 금리차", "value": f"{spread:+.2f}%p", "state": "역전" if spread < 0 else "평탄" if spread < 0.25 else "정상"},
        {"key": "spx200", "sev": 2 if (not spx200["above"] and not ndx200["above"]) else 1 if (not spx200["above"] or not ndx200["above"]) else 0,
         "label": "S&P 500 200일선", "value": f"{spx200['pct']:+.1f}%", "state": "아래" if not spx200["above"] else "위"},
        {"key": "mvrv", "sev": 3 if (mvrv_z is not None and mvrv_z >= 7) else 2 if (mvrv_z is not None and mvrv_z >= 3.5) else 0,
         "label": "BTC MVRV Z", "value": (f"{mvrv_z:.2f}" if mvrv_z is not None else "—"), "state": _mvrv_state(mvrv_z)},
    ]
    reason_cands = [r for r in reason_cands if r["value"] != "—"]
    sev_order = ["us10y", "move", "vix", "breadth", "spx200", "hy", "spread", "cnn", "mvrv"]
    if phase_key == "stable":
        # 안정 구간에서는 '안정을 뒷밭침하는' 지표를 우선으로 보여 준다
        pref = ["vix", "breadth", "spx200"]
        chosen = sorted(reason_cands, key=lambda r: (pref.index(r["key"]) if r["key"] in pref else 99))[:2]
    else:
        chosen = sorted(reason_cands, key=lambda r: (-r["sev"], sev_order.index(r["key"]) if r["key"] in sev_order else 99))[:2]
    reasons = [{"label": "종합위험도", "value": f"{score}점", "state": zone}] + [
        {"label": c["label"], "value": c["value"], "state": c["state"]} for c in chosen
    ]

    # 과거 참고: 기존 relation.risk(최근 1년 위험도 지수, 시작=100 · 스냅샷 기준)의 통계
    hist = None
    rel_risk = [p for p in (((prev.get("relation") or {}).get("risk")) or [])
                if isinstance(p, dict) and isinstance(p.get("v"), (int, float))]
    if len(rel_risk) >= 30:
        vals = [float(p["v"]) for p in rel_risk]
        last_v, first_v = vals[-1], vals[0]
        hi = max(rel_risk, key=lambda p: p["v"])
        lo = min(rel_risk, key=lambda p: p["v"])
        hist = {
            "index": round(last_v, 2), "start": round(first_v, 2),
            "change_pct": round((last_v / first_v - 1.0) * 100.0, 1) if first_v else None,
            "high": {"value": round(float(hi["v"]), 2), "date": hi.get("d")},
            "low": {"value": round(float(lo["v"]), 2), "date": lo.get("d")},
            "percentile": round(sum(1 for v in vals if v <= last_v) / len(vals) * 100.0, 1),
            "last_date": rel_risk[-1].get("d"),
            "note": "최근 1년 위험도 지수(시작=100 · 스냅샷 기준)",
        }

    phase = {
        "key": phase_key, "step": pdef["step"], "emoji": pdef["emoji"], "label": pdef["label"],
        "color": pdef["color"], "title": f"지금은 {pdef['label']} 시기입니다",
        "headline": pdef["headline"], "detail": pdef["detail"],
        "reasons": reasons, "score": score, "zone": zone,
        "bands": [{"key": p["key"], "label": p["label"], "emoji": p["emoji"],
                   "from": p["from"], "to": p["to"], "color": p["color"]} for p in MARKET_PHASES],
        "history": hist,
        "inputs": {"score": score, "stage": stage, "vix": round(vix, 2), "move": round(move, 2),
                   "hy": round(hy, 2), "spread": round(spread, 3), "us10y": round(v10, 3),
                   "breadth": round(b_pct, 1), "cnn": round(cnn, 1),
                   "spx200": spx200.get("pct"), "spx200_above": bool(spx200["above"]),
                   "ndx200": ndx200.get("pct"), "ndx200_above": bool(ndx200["above"]),
                   "mvrv_z": (round(float(mvrv_z), 3) if mvrv_z is not None else None)},
        "as_of": today,
        "rule": "경보 단계 · 종합위험도(0~100) · VIX · MOVE · 하이일드 · 시장 폭 · 200일선 · 10년-2년 금리차 · BTC MVRV Z 실측값으로 판정",
        "disclaimer": "규칙 기반 참고용 국면 판정이며 매수·매도 권유가 아닙니다.",
    }

    return {
        "score": score,
        "zone": zone,
        "regime": regime,
        "regime_color": regime_color,
        "headline": headline,
        "summary": summary,
        "groups": groups,
        "cap": cap if cap < 100 else None,
        "cap_note": cap_note,
        "stage": stage,
        "stage_since": stage_since,
        "status_line": status_line,
        "next_line": next_line,
        "trend_line": trend_line,
        "chips": chips,
        "signals": signals,
        "spx200": spx200,
        "ndx200": ndx200,
        "breadth": breadth,
        "stages": stages,
        "recovery": recovery,
        "as_of_date": today,
        "as_of_label": f"{int(today[5:7])}/{int(today[8:10])} 기준",
        "relation": prev.get("relation"),
        "weights": weights,
        "briefing": briefing,
        "phase": phase,
        "disclaimer": "규칙 기반 참고 점수이며 매수·매도 권유가 아닙니다.",
    }


# ---------------------------------------------------------------------------
# 갱신 로직
# ---------------------------------------------------------------------------
def _ensure_indicator_meta(data: dict) -> None:
    """지표 설정을 데이터에 반영한다 (기존 값·시계열은 유지)."""
    inds = {i["id"]: i for i in data.get("indicators", [])}
    new_list = []
    for cfg in INDICATOR_CONFIG:
        cur = inds.get(cfg["id"], {})
        item = dict(cur)
        item.update({
            "id": cfg["id"], "name": cfg["name"], "core": cfg["core"], "badge": cfg["badge"],
            "meaning": cfg["meaning"], "source": cfg["source"], "decimals": cfg["decimals"],
            "prefix": cfg["prefix"], "suffix": cfg["suffix"], "style": cfg["style"],
            "delayed": cfg["delayed"], "key": cfg["id"],
        })
        item.setdefault("value", None)
        item.setdefault("as_of", None)
        item.setdefault("as_of_label", "—")
        item.setdefault("stale", False)
        new_list.append(item)
    data["indicators"] = new_list
    data.setdefault("series", {})


def _apply_indicator(data: dict, idx_id: str, value: float | None, as_of: str | None,
                     series: list[dict] | None, rating_ko: str | None = None,
                     as_of_label: str | None = None, stale: bool = False) -> None:
    cfg = INDICATOR_BY_ID[idx_id]
    ind = next(i for i in data["indicators"] if i["id"] == idx_id)
    if value is not None:
        ind["value"] = round(float(value), 6)
    if as_of:
        ind["as_of"] = as_of
    ind["as_of_label"] = as_of_label if as_of_label is not None else kst_label(ind.get("as_of"))
    ind["stale"] = stale
    if rating_ko is not None:
        ind["rating"] = rating_ko
    if series is not None and len(series) >= 2:
        data.setdefault("series", {})[idx_id] = _round_series(series)
    ind["display"] = format_value(cfg, ind.get("value"), ind.get("rating"))
    ind["changes"] = compute_changes(cfg, data.get("series", {}).get(idx_id, []))


def update_indicators(data: dict, session: requests.Session | None = None,
                      status: dict | None = None, sleep: float = 0.0) -> dict:
    """모든 지표를 갱신한다. 실패한 지표는 기존 값 유지(stale=True)."""
    session = session or default_session()
    status = status if status is not None else {}
    _ensure_indicator_meta(data)

    def mark(src: str, ok: bool, err: str = "") -> None:
        status[src] = "ok" if ok else f"fallback: {err[:120]}"

    # 1) Yahoo 계열
    for cfg in INDICATOR_CONFIG:
        if cfg["fetch"][0] != "yahoo":
            continue
        idx_id = cfg["id"]
        try:
            res = fetch_yahoo_chart(cfg["fetch"][1], cfg["fetch"][2], session=session)
            _apply_indicator(data, idx_id, res["price"], res["as_of"], res["series"])
            mark(f"yahoo:{cfg['fetch'][1]}", True)
        except Exception as exc:
            ind = next(i for i in data["indicators"] if i["id"] == idx_id)
            ind["stale"] = True
            ind["display"] = format_value(cfg, ind.get("value"), ind.get("rating"))
            ind["changes"] = compute_changes(cfg, data.get("series", {}).get(idx_id, []))
            mark(f"yahoo:{cfg['fetch'][1]}", False, str(exc))
        if sleep:
            time.sleep(sleep)

    # 2) 미국 2년물: CNBC 최신 + FRED DGS2 일간 종가 (FRED 실패 시 미 재무부 금리 CSV)
    cnbc = None
    fred2 = None
    us2y_fallback = None
    try:
        cnbc = fetch_cnbc_us2y(session=session)
        mark("cnbc:US2Y", True)
    except Exception as exc:
        mark("cnbc:US2Y", False, str(exc))
    try:
        fred2 = fetch_fred_series("DGS2", session=session)
        mark("fred:DGS2", True)
    except Exception as exc:
        mark("fred:DGS2", False, str(exc))
        try:
            this_year = now_utc().year
            fred2 = fetch_treasury_yields([this_year - 2, this_year - 1, this_year], session=session)
            us2y_fallback = "treasury"
            mark("treasury:DGS2", True)
        except Exception as exc2:
            mark("treasury:DGS2", False, str(exc2))
    if cnbc is not None or fred2 is not None:
        cur_ind = next(i for i in data["indicators"] if i["id"] == "us2y")
        series = fred2 if fred2 else list(data.get("series", {}).get("us2y", []))
        value = cnbc["value"] if cnbc else (fred2[-1]["v"] if fred2 else cur_ind.get("value"))
        as_of = cnbc["as_of"] if cnbc else (fred2[-1]["d"] + "T21:00:00Z" if fred2 else cur_ind.get("as_of"))
        if cnbc is not None:
            # CNBC 최신값을 오늘(미국 동부 날짜) 일봉으로 반영
            d = parse_iso(cnbc["as_of"])
            dkey = d.astimezone(NEW_YORK).strftime("%Y-%m-%d") if d else now_utc().astimezone(NEW_YORK).strftime("%Y-%m-%d")
            series = [p for p in series if p["d"] != dkey] + [{"d": dkey, "v": cnbc["value"]}]
            series.sort(key=lambda p: p["d"])
        _apply_indicator(
            data, "us2y", value, as_of, series,
            as_of_label=None if cnbc is not None else (f"{fred2[-1]['d']} 기준 (일간 공표)" if fred2 else None),
        )
        if us2y_fallback == "treasury":
            ind2y = next(i for i in data["indicators"] if i["id"] == "us2y")
            ind2y["source"] = "CNBC (최신) · US Treasury 일간 금리 2년물 (FRED 대체)"
            ind2y["badge"] = "최신값 장중 · 차트는 미 재무부 일간 종가"
    else:
        cur_ind = next(i for i in data["indicators"] if i["id"] == "us2y")
        cur_ind["stale"] = True

    # 3) FRED 신용스프레드
    for cfg in INDICATOR_CONFIG:
        if cfg["fetch"][0] != "fred":
            continue
        idx_id = cfg["id"]
        try:
            rows = fetch_fred_series(cfg["fetch"][1], session=session)
            last = rows[-1]
            _apply_indicator(data, idx_id, last["v"], last["d"] + "T00:00:00Z", rows,
                             as_of_label=f"{last['d']} 기준 (일간 공표)")
            mark(f"fred:{cfg['fetch'][1]}", True)
        except Exception as exc:
            ind = next(i for i in data["indicators"] if i["id"] == idx_id)
            ind["stale"] = True
            mark(f"fred:{cfg['fetch'][1]}", False, str(exc))

    # 4) CNN 공포·탐욕
    try:
        cnn = fetch_cnn_fear_greed(session=session)
        _apply_indicator(data, "cnn", cnn["value"], cnn["as_of"], cnn["series"], rating_ko=cnn["rating_ko"])
        mark("cnn:fear_greed", True)
    except Exception as exc:
        ind = next(i for i in data["indicators"] if i["id"] == "cnn")
        ind["stale"] = True
        mark("cnn:fear_greed", False, str(exc))

    # 5) 10년-2년 금리차 (파생)
    us10 = next(i for i in data["indicators"] if i["id"] == "us10y")
    us2 = next(i for i in data["indicators"] if i["id"] == "us2y")
    s10 = data.get("series", {}).get("us10y", [])
    s2 = data.get("series", {}).get("us2y", [])
    if us10.get("value") is not None and us2.get("value") is not None:
        dmap2 = {p["d"]: p["v"] for p in s2}
        # 21차(P1-5): 스프레드 시계열과 전일 변화(d1 등)는 반드시 10Y·2Y 공통 날짜의 종가로만 계산한다.
        # 서로 다른 날짜의 최신 시세를 섞어 마지막 점을 덮어쓰거나 새 점으로 붙이지 않는다.
        # (표의 현재값 value 는 배지 문구대로 양쪽 최신 시세 차이 — 기준시각이 다를 수 있음)
        spread_series = [{"d": p["d"], "v": round(p["v"] - dmap2[p["d"]], 6)} for p in s10 if p["d"] in dmap2]
        value = round(float(us10["value"]) - float(us2["value"]), 6)
        _apply_indicator(data, "spread", value, us10.get("as_of"), spread_series)
        mark("derived:spread", True)

    # 6) CNN 부가 문구
    cnn_ind = next(i for i in data["indicators"] if i["id"] == "cnn")
    if cnn_ind.get("value") is not None:
        cnn_ind["extra_line"] = f"주목 구간 10 미만까지 {max(0.0, cnn_ind['value'] - 10):.1f}포인트"

    data["risk"] = compute_risk(data)
    return status


def _moving_average(values: list[float], window: int) -> list[float | None]:
    """단순 이동평균. 앞쪽 window-1 개 구간은 계산할 값이 없어 None."""
    out: list[float | None] = []
    total = 0.0
    for i, v in enumerate(values):
        total += v
        if i >= window:
            total -= values[i - window]
        out.append(total / window if i >= window - 1 else None)
    return out


def build_history(series: list[dict], weeks: int = HISTORY_WEEKS,
                  years: int = HISTORY_YEARS,
                  volumes: dict[str, float] | None = None) -> dict | None:
    """일간 종가 시계열 → 최근 2년 주간(주 마지막 거래일) 종가 + 50일·200일선 + 주간 거래량 합계.

    차트용으로 가볍게 (주당 1포인트) 저장하고, 이동평균선은 일간 종가 전체로 계산해
    같은 주간 시점마다 함께 저장한다. 2년 최고점·고점 대비·최대 낙폭(MDD)도 일간
    종가 기준으로 계산한다.
    """
    pts = []
    for p in series or []:
        try:
            d = datetime.strptime(str(p["d"]), "%Y-%m-%d").date()
            v = float(p["v"])
        except (KeyError, TypeError, ValueError):
            continue
        if math.isfinite(v) and v > 0:
            pts.append((d, v))
    if len(pts) < 2:
        return None
    pts.sort(key=lambda x: x[0])
    # 같은 날짜가 중복되면 마지막 값 사용
    dedup: list[tuple] = []
    for d, v in pts:
        if dedup and dedup[-1][0] == d:
            dedup[-1] = (d, v)
        else:
            dedup.append((d, v))
    dates = [d for d, _ in dedup]
    closes = [v for _, v in dedup]
    if len(closes) < 2:
        return None
    ma50 = _moving_average(closes, 50)
    ma200 = _moving_average(closes, 200)
    cutoff = dates[-1] - timedelta(days=365 * years + 3)

    last_in_week: dict[tuple[int, int], int] = {}
    for i, d in enumerate(dates):
        iso = d.isocalendar()
        last_in_week[(int(iso[0]), int(iso[1]))] = i
    week_idx = [i for i in sorted(last_in_week.values()) if dates[i] >= cutoff][-weeks:]

    def _r2(x):
        return None if x is None else round(float(x), 2)

    hist = {
        "d": [dates[i].isoformat() for i in week_idx],
        "c": [_r2(closes[i]) for i in week_idx],
        "ma50": [_r2(ma50[i]) for i in week_idx],
        "ma200": [_r2(ma200[i]) for i in week_idx],
    }
    # 15차: 주간 거래량(주 마지막 거래일까지의 합계). 거래량이 없는 종목은 키를 넣지 않는다.
    if volumes:
        week_vols: list[int | None] = []
        for i in week_idx:
            d0 = dates[i] - timedelta(days=6)
            total_v = None
            for j in range(i, -1, -1):
                if dates[j] < d0:
                    break
                x = volumes.get(dates[j].isoformat())
                if x is None:
                    continue
                total_v = (total_v or 0.0) + float(x)
            week_vols.append(None if total_v is None else int(round(total_v / 1000.0)))
        if any(v is not None for v in week_vols):
            hist["vol"] = week_vols  # 단위: 천 주(1,000주) 합계

    window_idx = [i for i, d in enumerate(dates) if d >= cutoff]
    if window_idx:
        peak_i = max(window_idx, key=lambda i: closes[i])
        peak = closes[peak_i]
        running_peak = closes[window_idx[0]]
        running_date = dates[window_idx[0]]
        mdd = 0.0
        mdd_peak = running_date
        mdd_trough = running_date
        for i in window_idx:
            v = closes[i]
            if v > running_peak:
                running_peak = v
                running_date = dates[i]
            dd = (v / running_peak - 1.0) * 100.0 if running_peak else 0.0
            if dd < mdd:
                mdd = dd
                mdd_peak = running_date
                mdd_trough = dates[i]
        hist["stats"] = {
            "peak": round(peak, 2),
            "peakDate": dates[peak_i].isoformat(),
            "fromPeak": round((closes[-1] / peak - 1.0) * 100.0, 2) if peak else None,
            "mdd": round(mdd, 2),
            "mddPeakDate": mdd_peak.isoformat(),
            "mddTroughDate": mdd_trough.isoformat(),
            "points": len(window_idx),
        }
    return hist


def _rsi_wilder(closes: list[float], period: int = 14) -> float | None:
    """일간 종가로 Wilder RSI(14)를 계산한다. 값이 모자라면 None."""
    if len(closes) < period + 1:
        return None
    gains: list[float] = []
    losses: list[float] = []
    for i in range(1, len(closes)):
        diff = closes[i] - closes[i - 1]
        gains.append(max(diff, 0.0))
        losses.append(max(-diff, 0.0))
    avg_gain = sum(gains[:period]) / period
    avg_loss = sum(losses[:period]) / period
    for i in range(period, len(gains)):
        avg_gain = (avg_gain * (period - 1) + gains[i]) / period
        avg_loss = (avg_loss * (period - 1) + losses[i]) / period
    if avg_loss == 0:
        return 100.0 if avg_gain > 0 else 50.0
    rs = avg_gain / avg_loss
    return round(100.0 - 100.0 / (1.0 + rs), 2)


def _ma_deviation(closes: list[float], window: int) -> float | None:
    """최신 종가의 이동평균 대비 이격도(%)."""
    if len(closes) < window:
        return None
    ma = sum(closes[-window:]) / window
    if not ma:
        return None
    return round((closes[-1] / ma - 1.0) * 100.0, 2)


def _annualized_volatility(closes: list[float], window: int = 252) -> float | None:
    """최근 1년(거래일 252개) 일간 수익률의 연환산 변동성(%)."""
    seg = closes[-(window + 1):] if len(closes) > window else closes
    rets = []
    for i in range(1, len(seg)):
        if seg[i - 1] > 0:
            rets.append(seg[i] / seg[i - 1] - 1.0)
    if len(rets) < 20:
        return None
    mean = sum(rets) / len(rets)
    var = sum((r - mean) ** 2 for r in rets) / (len(rets) - 1)
    return round(math.sqrt(var * 252.0) * 100.0, 1)


def _compute_leader_metrics(symbol: str, res: dict, prev: dict | None) -> dict:
    """Yahoo 차트 결과에서 가격·기간 수익률·YTD·고점 대비·기술적 지표를 계산한다."""
    series = res["series"]
    closes = [float(p["v"]) for p in series]
    dates = [p["d"] for p in series]
    last = closes[-1]

    def ret_n(n: int):
        if len(closes) > n:
            base = closes[-1 - n]
            return round((last / base - 1.0) * 100.0, 4) if base else None
        return None

    ret = {"d1": ret_n(1), "w1": ret_n(5), "m1": ret_n(21), "m3": ret_n(63),
           "m6": ret_n(126), "y1": ret_n(252)}
    year = int(dates[-1][:4])
    prev_year_end = None
    for d, c in zip(dates, closes):
        if d <= f"{year - 1}-12-31":
            prev_year_end = c
        else:
            break
    ytd = None
    since_listed = None
    if prev_year_end:
        ytd = round((last / prev_year_end - 1.0) * 100.0, 4)
    elif closes[0]:
        since_listed = round((last / closes[0] - 1.0) * 100.0, 4)
    window = closes[-252:] if len(closes) >= 252 else closes
    wdates = dates[-len(window):]
    hi = max(window)
    lo = min(window)
    peak_idx = window.index(hi)
    drawdown = round((last / hi - 1.0) * 100.0, 4) if hi else None
    pos52 = round((last - lo) / (hi - lo) * 100.0, 1) if hi > lo else 100.0
    out = dict(prev or {})
    out.update({
        "asOf": res["as_of"],
        "price": round(last, 4),
        "ret": ret,
        "ytd": ytd,
        "sinceListed": since_listed,
        "drawdown": drawdown,
        "peakDate": wdates[peak_idx],
        "stale": False,
        # --- 4차 업그레이드: 스크리너·비교용 기술적 지표 ---
        "rsi14": _rsi_wilder(closes, 14),
        "maDev": {"ma20": _ma_deviation(closes, 20), "ma60": _ma_deviation(closes, 60),
                  "ma120": _ma_deviation(closes, 120)},
        "high52": round(hi, 4),
        "low52": round(lo, 4),
        "pos52": pos52,
        "vol1y": _annualized_volatility(closes, 252),
    })
    if res.get("currency"):
        out["currency"] = res["currency"]
    elif not out.get("currency"):
        out["currency"] = "KRW" if str(symbol).endswith((".KS", ".KQ")) else "USD"
    return out


def build_daily_closes(series_by_symbol: dict[str, list[dict]], market_of: dict[str, str],
                       all_symbols: list[str] | None = None, prev: dict | None = None,
                       days: int = 504,
                       volumes_by_symbol: dict[str, dict[str, float]] | None = None) -> dict:
    """종목별 일간 종가를 시장(US/KR)별 공통 거래일 축에 맞춰 저장한다.

    반환: {"dates": {"US": [...], "KR": [...]}, "closes": {symbol: [종가 또는 None, ...]},
          "volumes": {symbol: [거래량(천 주) 또는 None, ...]}}
    비교·포트폴리오 백테스트 차트에서 같은 날짜끼리 정확히 맞추기 위한 압축 저장 형식.
    이번 갱신에 실패한 종목은 직전 daily 저장값에서 날짜를 맞춰 재배치한다.
    거래량은 차트(15차 거래량 막대)용이며 단위는 천 주(1,000주) 정수다.
    """
    out = {"dates": {"US": [], "KR": []}, "closes": {}, "volumes": {}}
    all_symbols = list(all_symbols or series_by_symbol.keys())
    volumes_by_symbol = volumes_by_symbol or {}
    prev_dates = (prev or {}).get("dates") or {}
    prev_closes = (prev or {}).get("closes") or {}
    prev_volumes = (prev or {}).get("volumes") or {}
    for market in ("US", "KR"):
        syms = [s for s in all_symbols if market_of.get(s, "US") == market]
        fresh = [s for s in syms if s in series_by_symbol]
        if not fresh and not syms:
            continue
        all_dates = sorted({p["d"] for s in fresh for p in series_by_symbol[s] if p.get("d")}
                           | set(prev_dates.get(market) or []))
        dates = all_dates[-days:]
        if not dates:
            continue
        out["dates"][market] = dates
        idx = {d: i for i, d in enumerate(dates)}
        for s in syms:
            if s in series_by_symbol:
                arr: list[float | None] = [None] * len(dates)
                for p in series_by_symbol[s]:
                    j = idx.get(p.get("d"))
                    if j is not None:
                        arr[j] = round(float(p["v"]), 4)
                vols = volumes_by_symbol.get(s) or {}
                if vols:
                    varr: list[int | None] = [None] * len(dates)
                    for d, v in vols.items():
                        j = idx.get(d)
                        if j is not None and v is not None:
                            varr[j] = int(round(float(v) / 1000.0))
                    if any(x is not None for x in varr):
                        out["volumes"][s] = varr
            else:
                old = {d: c for d, c in zip(prev_dates.get(market) or [], prev_closes.get(s) or [])}
                arr = [old.get(d) for d in dates] if old else [None] * len(dates)
                old_vol = {d: c for d, c in zip(prev_dates.get(market) or [], prev_volumes.get(s) or [])}
                if old_vol:
                    out["volumes"][s] = [old_vol.get(d) for d in dates]
            out["closes"][s] = arr
    return out


def _pct_avg(values: list[float | None]) -> float | None:
    vals = [float(v) for v in values if isinstance(v, (int, float)) and math.isfinite(v)]
    if not vals:
        return None
    return round(sum(vals) / len(vals), 2)


def build_heatmap(data: dict) -> dict:
    """리더스 데이터에서 히트맵 타일(미국 11개 섹터 · 반도체/빅테크 · 한국 대표 업종)을 만든다."""
    leaders = data.get("leaders") or {}
    etfs = {e.get("symbol"): e for e in leaders.get("etfs") or [] if isinstance(e, dict)}
    mega = {m.get("symbol"): m for m in leaders.get("mega") or [] if isinstance(m, dict)}
    kr = {k.get("symbol"): k for k in leaders.get("kr") or [] if isinstance(k, dict)}
    ret_keys = ("d1", "w1", "m1", "m3", "m6", "y1")

    def _ret_of(item: dict | None) -> dict:
        r = (item or {}).get("ret") or {}
        return {k: r.get(k) for k in ret_keys}

    def _avg_ret(items: list[dict]) -> dict:
        return {k: _pct_avg([(it.get("ret") or {}).get(k) for it in items]) for k in ret_keys}

    # 1) 미국 11개 섹터 ETF
    us_tiles = []
    for cfg in US_SECTOR_TILES:
        etf = etfs.get(cfg["symbol"])
        members = [m for m in leaders.get("mega") or [] if m.get("sector") == cfg["sector"]]
        us_tiles.append({
            "key": cfg["symbol"], "label": cfg["label"], "sub": cfg["symbol"],
            "kind": "sector", "symbol": cfg["symbol"], "market": "US",
            "ret": _ret_of(etf),
            "members": [m["symbol"] for m in members],
            "related": [s for s in cfg.get("related", []) if s in etfs],
            "count": len(members),
        })

    # 2) 반도체·빅테크 (ETF 2개 + 대표주)
    semis_members = [s for s in SEMI_SYMBOLS if s in mega]
    st_tiles = []
    for sym in SEMI_ETFS:
        etf = etfs.get(sym)
        if not etf:
            continue
        st_tiles.append({
            "key": sym, "label": etf.get("theme") or sym, "sub": sym, "kind": "sector",
            "symbol": sym, "market": "US", "ret": _ret_of(etf),
            "members": semis_members, "related": [], "count": len(semis_members),
        })
    for sym in SEMI_SYMBOLS + BIG_TECH_SYMBOLS:
        m = mega.get(sym)
        if not m:
            continue
        st_tiles.append({
            "key": sym, "label": m.get("name") or sym, "sub": sym, "kind": "stock",
            "symbol": sym, "market": "US", "ret": _ret_of(m),
            "members": [], "related": [], "count": 0,
            "tag": "반도체" if sym in SEMI_SYMBOLS else "빅테크",
        })

    # 3) 한국 대표 업종(추적 국내주식 섹터 평균) + 국내 ETF
    kr_items = leaders.get("kr") or []
    kr_stocks = [k for k in kr_items if k.get("kind") != "etf"]
    kr_etfs = [k for k in kr_items if k.get("kind") == "etf"]
    sectors: list[str] = []
    for k in kr_stocks:
        sec = k.get("sector") or "기타"
        if sec not in sectors:
            sectors.append(sec)
    kr_tiles = []
    for sec in sectors:
        members = [k for k in kr_stocks if (k.get("sector") or "기타") == sec]
        kr_tiles.append({
            "key": "kr-" + sec, "label": sec, "sub": f"{len(members)}종목", "kind": "sector",
            "symbol": None, "market": "KR", "ret": _avg_ret(members),
            "members": [k["symbol"] for k in members], "related": [], "count": len(members),
        })
    for k in kr_etfs:
        kr_tiles.append({
            "key": k["symbol"], "label": k.get("name") or k.get("theme") or k["symbol"],
            "sub": k["symbol"].replace(".KS", ""), "kind": "etf", "symbol": k["symbol"],
            "market": "KR", "ret": _ret_of(k), "members": [], "related": [], "count": 0,
        })

    return {
        "asOf": leaders.get("asOf"),
        "groups": [
            {"key": "us_sectors", "title": "미국 11개 섹터",
             "subtitle": "SPDR 섹터 ETF 기준 · 타일을 누르면 섹터 대표 종목으로 드릴다운", "tiles": us_tiles},
            {"key": "semis_tech", "title": "반도체 · 빅테크",
             "subtitle": "추적 중인 반도체 ETF·대표주와 빅테크 시총 상위주", "tiles": st_tiles},
            {"key": "kr", "title": "한국 대표 업종",
             "subtitle": "국내 대표주 업종 평균 등락률 + 국내 ETF (원화 기준)", "tiles": kr_tiles},
        ],
    }


def fetch_pe_ratio(symbol: str, session: requests.Session | None = None) -> dict:
    """Yahoo fundamentals-timeseries 의 분기 PER(quarterlyPeRatio) 최신값."""
    s = session or default_session()
    url = ("https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/"
           + requests.utils.quote(symbol, safe=""))
    now = now_utc()
    r = s.get(url, params={
        "symbol": symbol, "type": "quarterlyPeRatio",
        "period1": int((now - timedelta(days=760)).timestamp()),
        "period2": int((now + timedelta(days=30)).timestamp()),
    }, timeout=TIMEOUT)
    r.raise_for_status()
    res = (((r.json().get("timeseries") or {}).get("result")) or [None])[0]
    if not res:
        raise ValueError(f"fundamentals empty for {symbol}")
    vals = [v for v in (res.get("quarterlyPeRatio") or [])
            if isinstance(v, dict) and (v.get("reportedValue") or {}).get("raw") is not None]
    if not vals:
        raise ValueError(f"no quarterlyPeRatio for {symbol}")
    last = vals[-1]
    return {"peRatio": round(float(last["reportedValue"]["raw"]), 2), "peAsOf": last.get("asOfDate")}


def _raw_num(v) -> float | None:
    """Yahoo 응답의 {"raw": 숫자} 또는 숫자를 float 로 꺼낸다."""
    if isinstance(v, dict):
        v = v.get("raw")
    if isinstance(v, (int, float)) and math.isfinite(v):
        return float(v)
    return None


def _fin_round(v: float | None) -> float | int | None:
    """재무 금액 반올림 — 큰 금액은 정수로 줄여 JSON 크기를 아낀다."""
    if v is None:
        return None
    return int(round(v)) if abs(v) >= 1000 else round(v, 4)


def fetch_fundamentals_timeseries(symbol: str, session: requests.Session | None = None) -> dict:
    """Yahoo fundamentals-timeseries 에서 연간·분기 손익/재무상태 계열을 모은다."""
    s = session or default_session()
    now = now_utc()
    r = s.get(FIN_TS_URL + requests.utils.quote(symbol, safe=""), params={
        "symbol": symbol, "type": ",".join(FIN_TS_TYPES),
        "period1": int((now - timedelta(days=6 * 365)).timestamp()),
        "period2": int((now + timedelta(days=30)).timestamp()),
    }, timeout=TIMEOUT)
    r.raise_for_status()
    blocks = ((r.json().get("timeseries") or {}).get("result")) or []
    out: dict[str, list[dict]] = {}
    for block in blocks:
        if not isinstance(block, dict):
            continue
        for key, arr in block.items():
            if key in ("meta", "timestamp") or not isinstance(arr, list):
                continue
            rows = []
            for v in arr:
                if not isinstance(v, dict):
                    continue
                val = _raw_num(v.get("reportedValue"))
                d = v.get("asOfDate")
                if val is not None and d:
                    rows.append({"date": str(d), "value": val, "currency": v.get("currencyCode")})
            if rows:
                rows.sort(key=lambda x: x["date"])
                out[key] = rows
    return out


def _get_quote_crumb(session) -> str:
    """Yahoo quoteSummary 인증용 crumb — 세션에 캐시해 종목마다 재요청하지 않는다."""
    crumb = getattr(session, "_yh_crumb", None)
    if crumb:
        return crumb
    try:
        session.get("https://fc.yahoo.com", timeout=FRED_TIMEOUT)
    except Exception:
        pass  # 404 여도 쿠키만 받으면 된다
    r = session.get("https://query2.finance.yahoo.com/v1/test/getcrumb", timeout=TIMEOUT)
    r.raise_for_status()
    crumb = (getattr(r, "text", "") or "").strip()
    if not crumb or len(crumb) > 40 or "<" in crumb:
        raise ValueError("crumb unavailable")
    try:
        session._yh_crumb = crumb
    except Exception:
        pass
    return crumb


def fetch_quote_summary(symbol: str, session: requests.Session | None = None) -> dict:
    """Yahoo quoteSummary 에서 PER·PBR·ROE·부채비율·배당수익률·실적 발표일을 꺼낸다."""
    s = session or default_session()
    crumb = _get_quote_crumb(s)
    r = s.get(QUOTE_SUMMARY_URL + requests.utils.quote(symbol, safe=""), params={
        "modules": QUOTE_SUMMARY_MODULES, "crumb": crumb,
    }, timeout=TIMEOUT)
    r.raise_for_status()
    result = ((r.json().get("quoteSummary") or {}).get("result")) or []
    if not result:
        raise ValueError(f"quoteSummary empty for {symbol}")
    res = result[0] or {}
    dks = res.get("defaultKeyStatistics") or {}
    sd = res.get("summaryDetail") or {}
    fd = res.get("financialData") or {}
    pr = res.get("price") or {}
    earning = (res.get("calendarEvents") or {}).get("earnings") or {}
    e_dates = [e.get("fmt") for e in (earning.get("earningsDate") or [])
               if isinstance(e, dict) and e.get("fmt")]
    return {
        "currency": pr.get("currency") or sd.get("currency") or fd.get("financialCurrency"),
        "marketCap": _raw_num(sd.get("marketCap")),
        "trailingPE": _raw_num(sd.get("trailingPE")),
        "priceToBook": _raw_num(dks.get("priceToBook")),
        "returnOnEquity": _raw_num(fd.get("returnOnEquity")),
        "debtToEquity": _raw_num(fd.get("debtToEquity")),
        "operatingMargins": _raw_num(fd.get("operatingMargins")),
        "profitMargins": _raw_num(fd.get("profitMargins")),
        "dividendYield": _raw_num(sd.get("dividendYield")),
        "sharesOutstanding": _raw_num(dks.get("sharesOutstanding")),
        "earningsDate": e_dates[0] if e_dates else None,
        "earningsEstimate": bool(earning.get("isEarningsDateEstimate")) if e_dates else None,
        "epsAverage": _raw_num(earning.get("earningsAverage")),
        "revenueAverage": _raw_num(earning.get("revenueAverage")),
    }


def _merge_fin_periods(ts: dict, prefix: str) -> list[dict]:
    """timeseries 의 연간/분기 손익 계열을 날짜 기준으로 합치고 이익률을 계산한다."""
    dates: set[str] = set()
    for key in ("OperatingRevenue", "OperatingIncome", "NetIncome", "CostOfRevenue", "GrossProfit",
                "ResearchAndDevelopment", "SellingGeneralAndAdministration",
                "StockholdersEquity", "OrdinarySharesNumber"):
        for r in ts.get(prefix + key, []):
            dates.add(r["date"])

    def val(key: str, date: str):
        for r in ts.get(prefix + key, []):
            if r["date"] == date:
                return r["value"]
        return None

    out: list[dict] = []
    for d in sorted(dates):
        rev = val("OperatingRevenue", d)
        op = val("OperatingIncome", d)
        ni = val("NetIncome", d)
        cor = val("CostOfRevenue", d)
        gp = val("GrossProfit", d)
        rnd = val("ResearchAndDevelopment", d)
        sga = val("SellingGeneralAndAdministration", d)
        eq = val("StockholdersEquity", d)
        sh = val("OrdinarySharesNumber", d)
        if (rev is None and op is None and ni is None and cor is None and gp is None
                and rnd is None and sga is None and eq is None and sh is None):
            continue
        row: dict = {"date": d, "revenue": _fin_round(rev),
                     "operatingIncome": _fin_round(op), "netIncome": _fin_round(ni)}
        # 10차: 기간별 기말 자본총계·발행주식수(ROE·PER·PBR 시계열용)
        if eq is not None:
            row["equity"] = _fin_round(eq)
        if sh is not None:
            row["shares"] = _fin_round(sh)
        # 7차: 손익 구조 상세 — 수집된 항목만 넣고 없는 항목은 키를 만들지 않는다
        if cor is not None:
            row["costOfRevenue"] = _fin_round(cor)
        if gp is not None:
            row["grossProfit"] = _fin_round(gp)
        if rnd is not None:
            row["researchAndDevelopment"] = _fin_round(rnd)
        if sga is not None:
            row["sellingGeneralAndAdministration"] = _fin_round(sga)
        if rev not in (None, 0) and op is not None:
            row["operatingMargin"] = round(op / rev * 100.0, 2)
        if rev not in (None, 0) and ni is not None:
            row["netMargin"] = round(ni / rev * 100.0, 2)
        if rev not in (None, 0) and gp is not None:
            row["grossMargin"] = round(gp / rev * 100.0, 2)
        out.append(row)
    return out


def _build_fin_breakdown(annual: list[dict], quarterly: list[dict],
                         source: str = "Yahoo Finance fundamentals-timeseries") -> dict | None:
    """손익 흐름 카드용 상세 블록(최신 연간 우선, 없으면 최신 분기).

    총매출 → 매출원가 / 매출총이익 → 영업비용(연구개발비 + 판관비) → 영업이익.
    금융주처럼 매출원가·연구개발비가 공시되지 않는 종목은 None 을 돌려주고(추정 금지)
    프론트엔드가 안내 문구로 처리한다.
    """
    detail_keys = ("costOfRevenue", "grossProfit", "researchAndDevelopment", "sellingGeneralAndAdministration")

    def from_rows(rows: list[dict], basis: str) -> dict | None:
        for r in reversed(rows or []):
            rev = r.get("revenue")
            if rev in (None, 0):
                continue
            if not any(r.get(k) is not None for k in detail_keys):
                continue
            rnd = r.get("researchAndDevelopment")
            sga = r.get("sellingGeneralAndAdministration")
            parts = [v for v in (rnd, sga) if v is not None]
            opex = sum(parts) if parts else None
            implied = None
            if r.get("grossProfit") is not None and r.get("operatingIncome") is not None:
                implied = r["grossProfit"] - r["operatingIncome"]
            if opex is None:
                opex = implied
            opex_basis = None
            if parts:
                opex_basis = "연구개발비 + 판관비" if len(parts) == 2 else ("연구개발비" if rnd is not None else "판매관리비")
            elif implied is not None:
                opex_basis = "매출총이익 − 영업이익"

            def ratio(v):
                return round(v / rev * 100.0, 2) if v is not None else None

            return {
                "basis": basis,
                "asOf": r.get("date"),
                "revenue": _fin_round(rev),
                "costOfRevenue": _fin_round(r.get("costOfRevenue")),
                "grossProfit": _fin_round(r.get("grossProfit")),
                "researchAndDevelopment": _fin_round(rnd),
                "sellingGeneralAndAdministration": _fin_round(sga),
                "operatingExpenses": _fin_round(opex) if opex is not None else None,
                "operatingExpensesImplied": _fin_round(implied) if implied is not None else None,
                "operatingExpensesBasis": opex_basis,
                "operatingIncome": _fin_round(r.get("operatingIncome")),
                "grossMargin": ratio(r.get("grossProfit")),
                "operatingMargin": ratio(r.get("operatingIncome")),
                "costRatio": ratio(r.get("costOfRevenue")),
                "rndRatio": ratio(rnd),
                "sgaRatio": ratio(sga),
                "opexRatio": ratio(opex),
                "source": source,
            }
        return None

    return from_rows(annual, "annual") or from_rows(quarterly, "quarterly")


def fetch_financials(symbol: str, session: requests.Session | None = None) -> dict:
    """한 종목의 재무분석 블록(연간/분기 손익 + PER·PBR·ROE·부채비율·배당수익률)을 만든다.

    수집하지 못한 항목은 None 으로 두고 추정치·가짜 수치를 만들지 않는다.
    아무 값도 얻지 못하면 ValueError 를 내서 호출부가 직전 값을 유지하게 한다.
    """
    s = session or default_session()
    errors: list[str] = []
    ts: dict = {}
    try:
        ts = fetch_fundamentals_timeseries(symbol, session=s)
    except Exception as exc:
        errors.append(f"timeseries: {exc}")
    qs: dict = {}
    try:
        qs = fetch_quote_summary(symbol, session=s)
    except Exception as exc:
        errors.append(f"quoteSummary: {exc}")

    annual = _merge_fin_periods(ts, "annual")[-4:]
    quarterly = _merge_fin_periods(ts, "quarterly")[-5:]
    latest_annual = annual[-1] if annual else None
    latest_q = quarterly[-1] if quarterly else None

    currency = qs.get("currency")
    # 재무제표 자체의 표시 통화(예: TSM ADR 은 주가는 USD, 재무제표는 TWD)
    fin_currency = None
    for key in ("annualOperatingRevenue", "quarterlyOperatingRevenue", "annualNetIncome", "annualTotalAssets"):
        for r in ts.get(key, []):
            if r.get("currency"):
                fin_currency = r["currency"]
                break
        if fin_currency:
            break
    if not currency:
        currency = fin_currency
    currency = currency or ("KRW" if str(symbol).endswith((".KS", ".KQ")) else "USD")

    # PER — 분기 PER(기존 peRatio) 우선, 없으면 quoteSummary trailingPE → fetch_pe_ratio
    per = per_asof = None
    qpe = ts.get("quarterlyPeRatio") or ts.get("annualPeRatio") or []
    if qpe:
        per = round(qpe[-1]["value"], 2)
        per_asof = qpe[-1]["date"]
    if per is None and qs.get("trailingPE") is not None:
        per = round(qs["trailingPE"], 2)
    if per is None:
        try:
            pe = fetch_pe_ratio(symbol, session=s)
            per, per_asof = pe["peRatio"], pe.get("peAsOf")
        except Exception as exc:
            errors.append(f"peRatio: {exc}")

    def _latest(key: str):
        rows = ts.get(key) or []
        return rows[-1] if rows else None

    eq = _latest("annualStockholdersEquity")
    debt = _latest("annualTotalDebt")
    assets = _latest("annualTotalAssets")

    roe = None
    if qs.get("returnOnEquity") is not None:
        roe = round(qs["returnOnEquity"] * 100.0, 2)
    elif latest_annual and latest_annual.get("netIncome") is not None and eq and eq["value"] > 0:
        roe = round(latest_annual["netIncome"] / eq["value"] * 100.0, 2)

    debt_to_assets = None
    if debt and assets and assets["value"] > 0:
        debt_to_assets = round(debt["value"] / assets["value"] * 100.0, 2)
    debt_ratio = None
    if qs.get("debtToEquity") is not None:
        debt_ratio = round(qs["debtToEquity"], 2)
    elif debt_to_assets is not None:
        debt_ratio = debt_to_assets

    pbr = qs.get("priceToBook")
    if pbr is not None and pbr < 0.05:  # Yahoo 가 값을 비울 때 0·동종 오류값을 넣는 경우가 있어 결측으로 본다
        pbr = None
    pbr_basis = None
    if pbr is None and qs.get("marketCap") and eq and eq["value"] > 0:
        pbr = qs["marketCap"] / eq["value"]
        pbr_basis = "시가총액 ÷ 최근 자본총계"
    pbr = round(pbr, 2) if pbr is not None else None

    div_yield = None
    if qs.get("dividendYield") is not None:
        div_yield = round(qs["dividendYield"] * 100.0, 2)

    op_margin = None
    if qs.get("operatingMargins") is not None:
        op_margin = round(qs["operatingMargins"] * 100.0, 2)
    elif latest_annual:
        op_margin = latest_annual.get("operatingMargin")
    net_margin = None
    if qs.get("profitMargins") is not None:
        net_margin = round(qs["profitMargins"] * 100.0, 2)
    elif latest_annual:
        net_margin = latest_annual.get("netMargin")

    summary_src = latest_annual or latest_q or {}
    breakdown = _build_fin_breakdown(annual, quarterly)
    fin = {
        "breakdownPeriods": _fin_period_rows(annual, quarterly, "Yahoo Finance fundamentals-timeseries"),
        "asOf": (latest_q or latest_annual or {}).get("date"),
        "fiscalYearEnd": (latest_annual or {}).get("date"),
        "currency": currency,
        "financialCurrency": fin_currency or currency,
        "annual": annual,
        "quarterly": quarterly,
        "breakdown": breakdown,
        "revenue": summary_src.get("revenue"),
        "operatingIncome": summary_src.get("operatingIncome"),
        "netIncome": summary_src.get("netIncome"),
        "operatingMargin": op_margin,
        "netMargin": net_margin,
        "per": per,
        "perAsOf": per_asof,
        "pbr": pbr,
        "roe": roe,
        "debtRatio": debt_ratio,
        "debtToAssets": debt_to_assets,
        "dividendYield": div_yield,
        "sharesOutstanding": qs.get("sharesOutstanding"),
        "marketCap": _fin_round(qs.get("marketCap")),
        "earningsDate": qs.get("earningsDate"),
        "earningsEstimate": qs.get("earningsEstimate"),
        "epsAverage": _fin_round(qs.get("epsAverage")),
        "revenueAverage": _fin_round(qs.get("revenueAverage")),
        "source": "Yahoo Finance fundamentals-timeseries · quoteSummary",
        "fetchedAt": iso_utc(now_utc()),
    }
    if pbr is not None and pbr_basis:
        fin["pbrBasis"] = pbr_basis
    has_data = bool(annual or quarterly or any(
        fin.get(k) is not None for k in ("per", "pbr", "roe", "debtRatio", "dividendYield", "revenue")
    ))
    if not has_data:
        raise ValueError("financials empty: " + "; ".join(errors)[:200])
    return fin


def _fin_period_rows(annual: list[dict], quarterly: list[dict], source: str) -> dict:
    """손익 흐름 카드의 [연간]/[분기] 전환용 기간별 상세 목록.

    annual·quarterly 각 기간 행에 이미 매출원가·매출총이익·연구개발비·판관비가 들어 있으므로
    프론트엔드가 기간 선택 칩으로 바로 손익 흐름도를 그릴 수 있게 기간 라벨과 함께 정리한다.
    """
    def pack(rows: list[dict], basis: str) -> list[dict]:
        out = []
        for r in rows or []:
            row_date = r.get("date")
            if not row_date:
                continue
            out.append({
                "basis": basis, "date": row_date,
                "revenue": r.get("revenue"), "costOfRevenue": r.get("costOfRevenue"),
                "grossProfit": r.get("grossProfit"),
                "researchAndDevelopment": r.get("researchAndDevelopment"),
                "sellingGeneralAndAdministration": r.get("sellingGeneralAndAdministration"),
                "operatingIncome": r.get("operatingIncome"), "netIncome": r.get("netIncome"),
                "grossMargin": r.get("grossMargin"), "operatingMargin": r.get("operatingMargin"),
                "netMargin": r.get("netMargin"),
            })
        return out
    return {"source": source, "annual": pack(annual, "annual"), "quarterly": pack(quarterly, "quarterly")}


# ---------------------------------------------------------------------------
# 10차 업그레이드: ROE · PER · PBR · 배당수익률 시계열 (기간별 종가 + 주식수 + 배당 이력)
# ---------------------------------------------------------------------------
def fetch_price_dividend_history(symbol: str, session: requests.Session | None = None,
                                 range_: str = "5y") -> dict:
    """Yahoo chart API 로 최근 5년 일간 종가와 배당 이벤트(주당 배당금)를 함께 가져온다.

    - series: [{"d": "YYYY-MM-DD", "v": 종가}] (날짜 오름차순)
    - dividends: [{"date": "YYYY-MM-DD", "amount": 주당 배당금}] (배당락일 기준, 날짜 오름차순)
    실제 공개 데이터만 돌려주며 값이 없으면 빈 목록이 된다.
    """
    s = session or default_session()
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{requests.utils.quote(symbol, safe='')}"
    r = s.get(url, params={"range": range_, "interval": "1d", "events": "div",
                           "includePrePost": "false"}, timeout=TIMEOUT)
    r.raise_for_status()
    payload = r.json()
    result = ((payload.get("chart") or {}).get("result") or [None])[0]
    if not result:
        raise ValueError(f"Yahoo chart empty result for {symbol}: {payload.get('chart', {}).get('error')}")
    meta = result.get("meta") or {}
    tzname = meta.get("exchangeTimezoneName") or "America/New_York"
    try:
        tz = ZoneInfo(tzname)
    except Exception:
        tz = timezone.utc
    ts = result.get("timestamp") or []
    quote = ((result.get("indicators") or {}).get("quote") or [{}])[0]
    closes = quote.get("close") or []
    seen: dict[str, float] = {}
    for t, c in zip(ts, closes):
        if c is None:
            continue
        try:
            cf = float(c)
        except Exception:
            continue
        if not math.isfinite(cf):
            continue
        d = datetime.fromtimestamp(int(t), tz).strftime("%Y-%m-%d")
        seen[d] = cf
    series = [{"d": d, "v": seen[d]} for d in sorted(seen)]
    div_events = ((result.get("events") or {}).get("dividends")) or {}
    dividends: list[dict] = []
    if isinstance(div_events, dict):
        for key, ev in div_events.items():
            if not isinstance(ev, dict):
                continue
            try:
                amount = float(ev.get("amount"))
            except Exception:
                continue
            if not math.isfinite(amount):
                continue
            raw_ts = ev.get("date") or key
            try:
                d = datetime.fromtimestamp(int(raw_ts), tz).strftime("%Y-%m-%d")
            except Exception:
                continue
            dividends.append({"date": d, "amount": amount})
    dividends.sort(key=lambda x: x["date"])
    return {"series": series, "dividends": dividends, "currency": meta.get("currency")}


def _date_key(value) -> str:
    return str(value or "")[:10]


def _parse_day(value) -> datetime | None:
    try:
        return datetime.strptime(_date_key(value), "%Y-%m-%d")
    except Exception:
        return None


def _close_on_or_before(series: list[dict], date: str) -> float | None:
    """일간 종가 목록에서 date 당일 또는 그 직전 거래일 종가."""
    if not series:
        return None
    target = _date_key(date)
    lo, hi, ans = 0, len(series) - 1, None
    while lo <= hi:
        mid = (lo + hi) // 2
        if _date_key(series[mid].get("d")) <= target:
            ans = series[mid].get("v")
            lo = mid + 1
        else:
            hi = mid - 1
    return float(ans) if ans is not None else None


def _shares_for_date(timeline: list[tuple[str, float]], date: str) -> float | None:
    """날짜 오름차순 주식수 이력에서 date 당일 또는 직전 시점의 발행주식수."""
    ans = None
    for d, n in timeline:
        if d <= _date_key(date):
            ans = n
        else:
            break
    if ans is None and timeline:
        ans = timeline[0][1]
    return ans


def _ttm_at(rows: list[dict], idx: int, key: str) -> float | None:
    """rows[idx] 로 끝나는 최근 4개 분기 합(TTM). 4개가 연속 분기가 아니면 None."""
    if idx < 3:
        return None
    last4 = rows[idx - 3: idx + 1]
    if any(r.get(key) is None for r in last4):
        return None
    d0, d1 = _parse_day(last4[0].get("date")), _parse_day(last4[-1].get("date"))
    if not d0 or not d1:
        return None
    # 4개 분기 = 3개 분기 간격(약 270일) ~ 1년(365일). 범위를 벗어나면 연속 분기가 아니다.
    span = (d1 - d0).days
    if not (240 <= span <= 430):
        return None
    return sum(float(r[key]) for r in last4)


def enrich_fin_trends(symbol: str, fin: dict, price_hist: dict | None,
                      shares_history: list[dict] | None = None,
                      prev: dict | None = None, now: datetime | None = None,
                      fx_hist: dict | None = None) -> dict:
    """financials 의 기간별 행에 ROE·PER·PBR·배당수익률 시계열을 채운다(10차 업그레이드).

    - ROE(%) : 연간 = 당기순이익 ÷ 기말 자본총계 × 100, 분기 = TTM 순이익(없으면 분기×4 연환산) ÷ 기말 자본총계 × 100
    - PER(배) : 기말 종가 × 발행주식수 ÷ 순이익 (적자·TTM 없음·가격 없음 → null, 추정 금지)
    - PBR(배) : 기말 종가 × 발행주식수 ÷ 기말 자본총계 (자본잠식·가격 없음 → null)
    - 배당수익률(%) : 연도별 실제 지급 배당금 합계 ÷ 연말 종가 × 100 (무배당은 0%), 분기 행은 최근 12개월 배당 기준
    가격·배당 이력을 못 가져오면 직전 저장값(prev)의 추이를 유지한다.
    """
    if not isinstance(fin, dict):
        return fin
    prev = prev if isinstance(prev, dict) else {}
    now = now or now_utc()
    rows_a = [r for r in (fin.get("annual") or []) if isinstance(r, dict) and r.get("date")]
    rows_q = [r for r in (fin.get("quarterly") or []) if isinstance(r, dict) and r.get("date")]
    series = [{"d": _date_key(p.get("d")), "v": p.get("v")}
              for p in ((price_hist or {}).get("series") or [])
              if isinstance(p, dict) and p.get("d") is not None and isinstance(p.get("v"), (int, float))]
    series.sort(key=lambda p: p["d"])

    # 발행주식수 타임라인: DART 연도별 이력 + 기간 행의 주식수 + 현재 주식수
    timeline: list[tuple[str, float]] = []
    for ent in (shares_history or []):
        if isinstance(ent, dict) and ent.get("date") and ent.get("shares"):
            timeline.append((_date_key(ent["date"]), float(ent["shares"])))
    for r in rows_a + rows_q:
        if r.get("shares"):
            timeline.append((_date_key(r["date"]), float(r["shares"])))
    if fin.get("sharesOutstanding"):
        timeline.append((_date_key(fin.get("asOf") or now.strftime("%Y-%m-%d")), float(fin["sharesOutstanding"])))
    # 시가총액 앵커 = 시가총액 ÷ 최신 종가. Yahoo 기간별 주식수가 ADR 비율(TSM 1:5)이나
    # 단위 오류(BRK-B)로 2배 이상 어긋나면 앵커 주식수로 보정한다(추정이 아닌 공개 시가총액 기준).
    anchor_shares = None
    mktcap = fin.get("marketCap") or fin.get("marketCapKrw")
    if mktcap and series:
        last_price = series[-1]["v"]
        if last_price and last_price > 0:
            anchor_shares = float(mktcap) / float(last_price)
    if anchor_shares and anchor_shares > 0:
        for r in rows_a + rows_q:
            if r.get("shares") and not (0.5 <= float(r["shares"]) / anchor_shares <= 2.0):
                r["shares"] = int(round(anchor_shares))
        timeline = [(d, n) for d, n in timeline if 0.5 <= n / anchor_shares <= 2.0]
        if not timeline:
            timeline.append((_date_key(fin.get("asOf") or now.strftime("%Y-%m-%d")), anchor_shares))
        if fin.get("sharesOutstanding") and not (0.5 <= float(fin["sharesOutstanding"]) / anchor_shares <= 2.0):
            fin["sharesOutstanding"] = int(round(anchor_shares))
    timeline.sort(key=lambda x: x[0])
    merged_tl: list[tuple[str, float]] = []
    for d, n in timeline:
        if merged_tl and merged_tl[-1][0] == d:
            merged_tl[-1] = (d, n)
        else:
            merged_tl.append((d, n))

    prev_rows: dict[str, dict] = {}
    for r in (prev.get("annual") or []) + (prev.get("quarterly") or []):
        if isinstance(r, dict) and r.get("date"):
            prev_rows[_date_key(r["date"])] = r

    # 재무제표 통화와 주가 통화가 다르면(예: TSM ADR — 주가 USD, 재무제표 TWD) 환율 이력으로 환산
    fin_cur = fin.get("financialCurrency") or fin.get("currency")
    quote_cur = fin.get("currency") or fin_cur
    fx_mismatch = bool(fin_cur and quote_cur and fin_cur != quote_cur)
    fx_series = [{"d": _date_key(p.get("d")), "v": p.get("v")}
                 for p in ((fx_hist or {}).get("series") or [])
                 if isinstance(p, dict) and p.get("d") is not None and isinstance(p.get("v"), (int, float))]
    fx_series.sort(key=lambda p: p["d"])

    def _fx_to_quote(date: str) -> float | None:
        """재무제표 통화 1단위 → 주가 통화(예: TWD=X 가 1 USD = 32 TWD 이면 1/32)."""
        rate = _close_on_or_before(fx_series, date) if fx_series else None
        if rate is None or rate <= 0:
            return None
        return 1.0 / rate

    def _fill_rows(rows: list[dict], basis: str) -> None:
        for i, r in enumerate(rows):
            d = _date_key(r["date"])
            old = prev_rows.get(d, {})
            if r.get("equity") is None and old.get("equity") is not None:
                r["equity"] = old["equity"]
            sh = r.get("shares") or _shares_for_date(merged_tl, d)
            if sh:
                r["shares"] = int(round(sh))
            ni = r.get("netIncome")
            eq = r.get("equity")
            if basis == "annual":
                ni_roe, ni_per = ni, ni
            else:
                ttm_ni = _ttm_at(rows, i, "netIncome")
                ni_roe = ttm_ni if ttm_ni is not None else (ni * 4 if ni is not None else None)
                ni_per = ttm_ni  # 분기 PER 은 TTM 순이익이 있을 때만 계산(추정 금지)
            # ROE
            if eq is not None and eq > 0 and ni_roe is not None:
                r["roe"] = round(ni_roe / eq * 100.0, 2)
            else:
                r.pop("roe", None)
            # 기말 종가 — 없으면 직전 저장값 유지
            price = _close_on_or_before(series, d) if series else None
            if price is not None:
                r["price"] = round(price, 4)
            else:
                if old.get("price") is not None:
                    r["price"] = old["price"]
                    price = old["price"]
                else:
                    r.pop("price", None)
            if price is not None and r.get("shares"):
                mcap = price * r["shares"]
                ni_q, eq_q = ni_per, eq
                if fx_mismatch:
                    fx = _fx_to_quote(d)
                    ni_q = (ni_per * fx) if (ni_per is not None and fx is not None) else None
                    eq_q = (eq * fx) if (eq is not None and fx is not None) else None
                if ni_q is not None and ni_q > 0:
                    r["per"] = round(mcap / ni_q, 2)
                else:
                    r.pop("per", None)
                if eq_q is not None and eq_q > 0:
                    r["pbr"] = round(mcap / eq_q, 2)
                else:
                    r.pop("pbr", None)
            else:
                if old.get("per") is not None:
                    r["per"] = old["per"]
                else:
                    r.pop("per", None)
                if old.get("pbr") is not None:
                    r["pbr"] = old["pbr"]
                else:
                    r.pop("pbr", None)

    _fill_rows(rows_a, "annual")
    _fill_rows(rows_q, "quarterly")

    # 배당수익률 — 가격·배당 이력을 가져온 경우에만 다시 계산(실패 시 직전 값 유지)
    if price_hist is not None:
        divs = [dv for dv in (price_hist.get("dividends") or [])
                if isinstance(dv, dict) and dv.get("date") and dv.get("amount") is not None]
        divs.sort(key=lambda dv: _date_key(dv["date"]))
        # 1) 캘린더 연도별 배당수익률 — 최근 4개 완료 연도
        end_year = now.year - 1
        trend: list[dict] = []
        for y in range(end_year - 3, end_year + 1):
            # 그 해의 거래일 종가가 실제로 있을 때만 그 해를 넣는다 — 가격 이력이 작년에 끊긴 종목에
            # 작년 종가로 새해 행을 지어내면 배당 0%처럼 보이는 가짜 연도가 생긴다(새해 날짜 경계).
            if not any(_date_key(p.get("d"))[:4] == str(y) and p.get("v") is not None for p in series):
                continue
            close = _close_on_or_before(series, f"{y}-12-31") if series else None
            if close is None or close <= 0:
                continue
            dps = sum(float(dv["amount"]) for dv in divs if _date_key(dv["date"])[:4] == str(y))
            trend.append({
                "date": f"{y}-12-31",
                "dps": round(dps, 4),
                "dividendYield": round(dps / close * 100.0, 2),
            })
        if trend:
            fin["dividendTrend"] = trend
        # 2) 분기 행: 직전 12개월 배당금 합계 ÷ 분기말 종가 (무배당은 0%)
        for r in rows_q:
            d = _date_key(r["date"])
            close = _close_on_or_before(series, d) if series else None
            day = _parse_day(d)
            if close is None or close <= 0 or not day:
                r.pop("dividendYield", None)
                continue
            start = (day - timedelta(days=365)).strftime("%Y-%m-%d")
            ttm_div = sum(float(dv["amount"]) for dv in divs if start < _date_key(dv["date"]) <= d)
            r["dividendYield"] = round(ttm_div / close * 100.0, 2)
        # 3) 현재 배당수익률은 최신 분기 TTM 값으로 맞춘다(DART 직전값 오류 보정 포함)
        if rows_q and rows_q[-1].get("dividendYield") is not None:
            fin["dividendYield"] = rows_q[-1]["dividendYield"]
            fin["dividendYieldBasis"] = f"최근 12개월 배당금 ÷ 주가 ({rows_q[-1]['date']} 종가)"
        fin["trendSource"] = "Yahoo Finance 일간 종가·배당 이력 + DART/Yahoo 발행주식수"
    else:
        if prev.get("dividendTrend"):
            fin["dividendTrend"] = prev["dividendTrend"]
        for r in rows_q:
            old = prev_rows.get(_date_key(r.get("date")), {})
            if old.get("dividendYield") is not None:
                r["dividendYield"] = old["dividendYield"]
        if prev.get("trendSource"):
            fin["trendSource"] = prev["trendSource"]
    fin["trendBasis"] = {
        "roe": "연간 당기순이익(분기 TTM 또는 연환산) ÷ 기말 자본총계 × 100",
        "per": "기말 종가 × 발행주식수 ÷ 순이익(분기 TTM). 적자·TTM 없음은 null",
        "pbr": "기말 종가 × 발행주식수 ÷ 기말 자본총계",
        "dividendYield": "연도별 실제 배당금 합계 ÷ 연말 종가 × 100(무배당 0%)",
    }
    return fin


def fetch_financials_dart(item: dict, session: requests.Session | None = None,
                          api_key: str | None = None, now: datetime | None = None,
                          pause: float = 0.0) -> dict:
    """국내 종목 하나의 재무분석 블록을 OPEN DART 공식 공시에서 만든다(8차 업그레이드).

    DART 가 제공하지 않는 PER·배당수익률·다음 실적 발표일은 직전 저장값(prev financials)을 유지한다.
    """
    prev = item.get("financials") if isinstance(item.get("financials"), dict) else {}
    fin = dart.fetch_dart_financials(
        item["symbol"], price=item.get("price"), session=session, key=api_key,
        prev=prev, now=now, pause=pause,
    )
    fin["breakdown"] = _build_fin_breakdown(fin.get("annual") or [], fin.get("quarterly") or [],
                                            source=fin.get("source"))
    fin["breakdownPeriods"] = _fin_period_rows(fin.get("annual") or [], fin.get("quarterly") or [],
                                               fin.get("source"))
    return fin


def update_fundamentals(data: dict, session: requests.Session | None = None,
                        status: dict | None = None, sleep: float = 0.0) -> dict:
    """추적 종목(미국 대형주 + 국내 주식)의 재무분석 블록과 PER·실적 일정을 갱신한다. 실패 시 직전 값 유지.

    OPENDART_API_KEY 가 있으면 국내 주식은 금융감독원 OPEN DART 공식 공시 재무제표를 우선 사용하고,
    키가 없거나 DART 수집이 실패한 종목은 기존 Yahoo 파이프라인으로 폴백한다.
    21차(P0-1): 단, 이미 저장된 재무 블록이 DART 공식 공시(dataSource == "DART")라면 키가 없거나
    DART 호출이 실패해도 Yahoo 폴백으로 덮어쓰지 않고 그대로 보존한다(dart_preserved_existing).
    """
    session = session or default_session()
    status = status if status is not None else {}
    leaders = data.get("leaders") or {}
    targets = list(leaders.get("mega") or []) + [k for k in leaders.get("kr") or [] if k.get("kind") == "stock"]
    dart_key = dart.api_key()
    ok = fail = 0
    dart_ok = dart_fail = dart_preserved = 0
    for item in targets:
        sym = str(item.get("symbol") or "")
        is_kr = item.get("market") == "KR" or sym.endswith((".KS", ".KQ"))
        fin = None
        if dart_key and is_kr:
            try:
                fin = fetch_financials_dart(item, session=session, api_key=dart_key, pause=sleep)
                dart_ok += 1
            except Exception:
                dart_fail += 1
        # 21차(P0-1): 기존 DART 공식 재무 블록은 키 없음·DART 실패 시에도 Yahoo 로 덮어쓰지 않는다.
        # (Yahoo 폴백은 저장된 DART 블록이 전혀 없을 때만 사용)
        prev_existing = item.get("financials") if isinstance(item.get("financials"), dict) else {}
        preserve_dart = fin is None and is_kr and prev_existing.get("dataSource") == "DART"
        if preserve_dart:
            dart_preserved += 1
        elif fin is None:
            try:
                fin = fetch_financials(sym, session=session)
                ok += 1
            except Exception:
                item.setdefault("peRatio", None)
                fail += 1
        if fin is not None:
            # 10차: 기간별 ROE·PER·PBR·배당수익률 시계열 — 5년 일간 종가·배당 이력으로 계산
            prev_fin = item.get("financials") if isinstance(item.get("financials"), dict) else {}
            price_hist = None
            try:
                price_hist = fetch_price_dividend_history(sym, session=session)
            except Exception:
                price_hist = None
            if sleep:
                time.sleep(sleep)
            # 재무제표 통화와 주가 통화가 다르면(예: TSM ADR) 환율 이력으로 환산해 PER·PBR 계산
            fx_hist = None
            fcur, qcur = fin.get("financialCurrency"), fin.get("currency")
            if fcur and qcur and fcur != qcur:
                try:
                    fx_hist = fetch_price_dividend_history(f"{fcur}=X", session=session)
                except Exception:
                    fx_hist = None
                if sleep:
                    time.sleep(sleep)
            try:
                enrich_fin_trends(sym, fin, price_hist, shares_history=fin.get("sharesHistory"),
                                  prev=prev_fin, now=now_utc(), fx_hist=fx_hist)
            except Exception:
                pass  # 추이 계산 실패로 재무 블록 자체를 잃지 않는다
            item["financials"] = fin
            if fin.get("per") is not None:
                item["peRatio"] = fin["per"]
                item["peAsOf"] = fin.get("perAsOf")
            else:
                item.setdefault("peRatio", None)
        if sleep:
            time.sleep(sleep)
    status["yahoo:fundamentals"] = f"ok ({ok} ok, {fail} fallback)"
    if dart_key:
        status["dart:financials"] = f"ok ({dart_ok} ok, {dart_fail} fallback)" + (
            f", dart_preserved_existing ({dart_preserved})" if dart_preserved else "")
    elif dart_preserved:
        status["dart:financials"] = f"dart_preserved_existing (no OPENDART_API_KEY · {dart_preserved} kept)"
    # 실적 발표 일정 (재무 블록의 earningsDate 에서 모음)
    earn = []
    for k in targets:
        fin = k.get("financials") or {}
        if fin.get("earningsDate"):
            earn.append({
                "symbol": k.get("symbol"), "name": k.get("name") or k.get("symbol"),
                "market": k.get("market") or ("KR" if str(k.get("symbol")).endswith(".KS") else "US"),
                "date": fin["earningsDate"], "estimate": fin.get("earningsEstimate"),
                "epsAverage": fin.get("epsAverage"), "revenueAverage": fin.get("revenueAverage"),
            })
    earn.sort(key=lambda e: (str(e.get("date")), str(e.get("symbol"))))
    data["earnings"] = earn
    data["earnings_meta"] = {
        "updatedAt": iso_utc(now_utc()),
        "source": "Yahoo Finance quoteSummary calendarEvents (다음 실적 발표일 · 추정 포함)",
    }
    return status


def update_macro(data: dict, session: requests.Session | None = None,
                 status: dict | None = None, sleep: float = 0.0) -> dict:
    """금·구리·비트코인 시세와 3년 일간 시계열(data["series"][id])을 갱신한다."""
    session = session or default_session()
    status = status if status is not None else {}
    prev = {m.get("id"): m for m in data.get("macro") or [] if isinstance(m, dict)}
    series_all = data.setdefault("series", {})
    out = []
    for cfg in MACRO_EXTRA_CONFIG:
        cur = dict(prev.get(cfg["id"]) or {})
        cur.update({
            "id": cfg["id"], "name": cfg["name"], "symbol": cfg["symbol"],
            "decimals": cfg["decimals"], "prefix": cfg["prefix"], "suffix": cfg["suffix"],
            "style": cfg["style"], "meaning": cfg["meaning"], "source": cfg["source"],
        })
        try:
            res = fetch_yahoo_chart(cfg["symbol"], "3y", "1d", session=session)
            series = _round_series(res["series"])
            series_all[cfg["id"]] = series
            cur["value"] = round(float(res["price"]), 6)
            cur["as_of"] = res["as_of"]
            cur["as_of_label"] = kst_label(res["as_of"])
            cur["stale"] = False
            cur["display"] = format_value(cfg, cur["value"])
            cur["changes"] = compute_changes(cfg, series)
            status[f"yahoo:{cfg['symbol']}"] = "ok"
        except Exception as exc:
            cur.setdefault("value", None)
            cur.setdefault("display", "—")
            cur.setdefault("as_of", None)
            cur["as_of_label"] = kst_label(cur.get("as_of")) if cur.get("as_of") else "—"
            cur["stale"] = True
            cur["changes"] = compute_changes(cfg, series_all.get(cfg["id"], []))
            status[f"yahoo:{cfg['symbol']}"] = f"fallback: {str(exc)[:120]}"
        out.append(cur)
        if sleep:
            time.sleep(sleep)
    data["macro"] = out
    return status


def _margin_month_key(raw) -> str | None:
    """'2026-11' · 'Nov-26' · '2026-11-01' → '2026-11'."""
    if raw is None:
        return None
    s = str(raw).strip()
    m = re.match(r"^(\d{4})[-/.](\d{1,2})(?:[-/.]\d{1,2})?", s)
    if m:
        y, mo = int(m.group(1)), int(m.group(2))
        return f"{y:04d}-{mo:02d}" if 1 <= mo <= 12 else None
    m = re.match(r"^([A-Za-z]{3})[a-z]*[-\s/']?(\d{2,4})$", s)
    if m and m.group(1).lower() in MONTH_ABBR:
        y = int(m.group(2))
        if y < 100:
            y += 2000 if y < 70 else 1900
        return f"{y:04d}-{MONTH_ABBR[m.group(1).lower()]:02d}"
    return None


def _parse_finra_xlsx(blob: bytes) -> list[dict]:
    """FINRA 공식 margin-statistics.xlsx (시트 1장) → [{'month': 'YYYY-MM', 'debit': 백만달러}].

    openpyxl 없이 표준 zipfile + ElementTree 로만 읽는다(Actions 의존성 최소화).
    A열 Year-Month('YYYY-MM'), B열 Debit Balances($ millions).
    """
    import io
    import zipfile

    NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
    try:
        zf = zipfile.ZipFile(io.BytesIO(blob))
    except zipfile.BadZipFile as exc:
        raise ValueError(f"not an xlsx file: {exc}")
    shared: list[str] = []
    if "xl/sharedStrings.xml" in zf.namelist():
        root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
        for si in root.findall(NS + "si"):
            shared.append("".join(t.text or "" for t in si.iter(NS + "t")))
    sheets = sorted(n for n in zf.namelist() if re.match(r"xl/worksheets/sheet\d+\.xml$", n))
    if not sheets:
        raise ValueError("xlsx has no worksheet")
    root = ET.fromstring(zf.read(sheets[0]))
    seen: dict[str, float] = {}
    for row in root.iter(NS + "row"):
        cells: dict[str, str] = {}
        for c in row.findall(NS + "c"):
            col_m = re.match(r"([A-Z]+)", c.get("r") or "")
            col = col_m.group(1) if col_m else "A"
            t = c.get("t")
            if t == "inlineStr":
                val = "".join(x.text or "" for x in c.iter(NS + "t"))
            else:
                v = c.find(NS + "v")
                val = v.text if v is not None else ""
                if t == "s" and str(val).strip().isdigit():
                    idx = int(val)
                    val = shared[idx] if 0 <= idx < len(shared) else ""
            cells[col] = str(val or "").strip()
        month = _margin_month_key(cells.get("A"))
        if not month:
            continue
        try:
            debit = float(str(cells.get("B", "")).replace(",", ""))
        except ValueError:
            continue
        if math.isfinite(debit) and debit > 0:
            seen[month] = debit
    if not seen:
        raise ValueError("no margin rows in xlsx")
    return [{"month": m, "debit": seen[m]} for m in sorted(seen)]


def _parse_margin_csv(text: str) -> list[dict]:
    """월별 신용잔고 CSV(headers: date, debit_balances, …) → [{'month','debit'}]."""
    lines = [ln for ln in (text or "").splitlines() if ln.strip()]
    if len(lines) < 2:
        raise ValueError("empty margin CSV")
    header = [h.strip().lower() for h in next(csv.reader([lines[0]]))]
    di = next((i for i, h in enumerate(header) if h in ("date", "month", "year-month") or h.startswith("month")), 0)
    bi = next((i for i, h in enumerate(header) if "debit" in h), None)
    if bi is None:
        raise ValueError("debit column not found")
    seen: dict[str, float] = {}
    for row in csv.reader(lines[1:]):
        if len(row) <= max(di, bi):
            continue
        month = _margin_month_key(row[di])
        if not month:
            continue
        try:
            debit = float(str(row[bi]).replace(",", ""))
        except ValueError:
            continue
        if math.isfinite(debit) and debit > 0:
            seen[month] = debit
    if not seen:
        raise ValueError("no margin rows in CSV")
    return [{"month": m, "debit": seen[m]} for m in sorted(seen)]


def _fmt_margin_display(v_millions: float) -> str:
    if v_millions >= 1e6:
        return f"${v_millions / 1e6:.2f}T"
    if v_millions >= 1e3:
        return f"${v_millions / 1e3:.0f}B"
    return f"${v_millions:,.0f}M"


def _build_margin_debt(rows: list[dict], source: str, source_url: str) -> dict:
    """월별 차변 잔고 → 전년동기비(YoY %) 시계열 + 최신값 블록."""
    dedup: dict[str, float] = {}
    for r in rows or []:
        m = _margin_month_key(r.get("month") or r.get("d"))
        try:
            v = float(r.get("debit") if r.get("debit") is not None else r.get("v"))
        except (TypeError, ValueError):
            continue
        if m and math.isfinite(v) and v > 0:
            dedup[m] = v
    months = sorted(dedup)
    if len(months) < 13:
        raise ValueError("margin debt rows too short for YoY")
    monthly: list[dict] = []
    yoy_series: list[dict] = []
    for i, m in enumerate(months):
        y, mo = int(m[:4]), int(m[5:7])
        yoy = None
        if i >= 12:
            pm = months[i - 12]
            if int(pm[:4]) * 12 + int(pm[5:7]) == y * 12 + mo - 12:
                prev = dedup[pm]
                if prev > 0:
                    yoy = round((dedup[m] / prev - 1.0) * 100.0, 2)
        d = f"{m}-01"
        monthly.append({"d": d, "debt": round(dedup[m], 1), "yoy": yoy})
        if yoy is not None:
            yoy_series.append({"d": d, "v": yoy})
    latest = monthly[-1]
    yoy = latest.get("yoy")
    return {
        "id": "margin_debt",
        "name": "빛투 (FINRA 신용잔고 YoY)",
        "as_of": latest["d"],
        "as_of_label": f"{latest['d'][:4]}년 {int(latest['d'][5:7])}월 기준",
        "value": latest["debt"],
        "unit": "USD millions",
        "display": _fmt_margin_display(latest["debt"]),
        "yoy": yoy,
        "yoy_display": (f"{'+' if yoy > 0 else ''}{yoy:.1f}%" if yoy is not None else "—"),
        "monthly": monthly,
        "yoy_series": yoy_series,
        "source": source,
        "source_url": source_url,
        "fetchedAt": iso_utc(now_utc()),
        "stale": False,
    }


def fetch_margin_debt(session: requests.Session | None = None) -> dict:
    """FINRA 월별 신용잔고를 공식 Excel → 공개 CSV 순으로 시도한다."""
    s = session or default_session()
    errors: list[str] = []
    try:
        r = s.get(FINRA_MARGIN_XLSX_URL, timeout=TIMEOUT)
        r.raise_for_status()
        content = getattr(r, "content", b"") or b""
        if not content.startswith(b"PK"):
            raise ValueError("response is not xlsx (bot block page)")
        rows = _parse_finra_xlsx(content)
        md = _build_margin_debt(rows, "FINRA Margin Statistics (공식 Excel · 월별 차변 잔고, $ millions)", FINRA_MARGIN_PAGE_URL)
        md["source_key"] = "finra_xlsx"
        return md
    except Exception as exc:
        errors.append(f"finra xlsx: {exc}")
    try:
        r = s.get(MARGIN_DEBT_CSV_URL, timeout=TIMEOUT)
        r.raise_for_status()
        rows = _parse_margin_csv(getattr(r, "text", "") or "")
        md = _build_margin_debt(rows, "FINRA Margin Statistics 월별 원자료 (공개 CSV 폴백 · thetrading.tools)", MARGIN_DEBT_CSV_URL)
        md["source_key"] = "public_csv"
        return md
    except Exception as exc:
        errors.append(f"public csv: {exc}")
    raise ValueError("margin debt sources failed: " + "; ".join(errors)[:240])


def update_margin_debt(data: dict, session: requests.Session | None = None,
                       status: dict | None = None) -> dict:
    """FINRA 신용잔고를 갱신해 data['margin_debt'] 와 series['margin_debt'](YoY) 에 저장한다.

    모든 소스가 실패하면 직전 저장값을 유지하고 stale=True 로 표시한다.
    """
    session = session or default_session()
    status = status if status is not None else {}
    prev = data.get("margin_debt") if isinstance(data.get("margin_debt"), dict) else None
    try:
        md = fetch_margin_debt(session=session)
        data["margin_debt"] = md
        data.setdefault("series", {})["margin_debt"] = list(md.get("yoy_series") or [])
        status["finra:margin_debt"] = f"ok ({md.get('source_key')})"
    except Exception as exc:
        if prev:
            prev["stale"] = True
            data["margin_debt"] = prev
            ys = prev.get("yoy_series") or []
            if ys:
                data.setdefault("series", {})["margin_debt"] = ys
        status["finra:margin_debt"] = f"fallback: {str(exc)[:120]}"
    return status


# ---------------------------------------------------------------------------
# 18차: 증시 지수 × 핵심 지표 겹쳐보기(장기 시계열) · 한·미 유동성(M1/M2·스테이블코인·MVRV)
#   - 겹쳐보기: S&P500·나스닥100·다우존스 + 15개 지표의 장기 시계열을 압축 저장({"t":[epochDay],"v":[...]})
#       · 최근 3년은 일간, 그 이전은 주간 마지막 값으로 압축해 파일 크기를 3MB 이하로 유지한다.
#   - 유동성: 미국 M1/M2(FRED H.6, DBnomics 경유) · 한국 M1/M2(한국은행 ECOS 키통계) ·
#             달러 스테이블코인 시총(DefiLlama) · 비트코인 MVRV Z-스코어(Coin Metrics 로 자체 계산) ·
#             연준 대차대조표(H.4.1)·기준금리(H.15)
#   - FRED 원사이트(fred.stlouisfed.org)는 이 환경에서 타임아웃이라 DBnomics 미러 등 접근 가능한
#     공개 소스만 사용한다. 받지 못한 값은 지어내지 않고 비워 두거나 직전 저장값을 유지한다.
# ---------------------------------------------------------------------------
OVERLAY_START_YEAR = 1990
OVERLAY_DAILY_YEARS = 3          # 최근 3년 일간 · 이전 구간은 주간 종가로 압축
DBNOMICS_SERIES_URL = "https://api.db.nomics.world/v22/series/{provider}/{dataset}/{series}"
DBNOMICS_TIMEOUT = 25
ECOS_SAMPLE_KEY = "sample"       # 한국은행 ECOS 공개 샘플키(1회 10건 이내 조회)
ECOS_KEYSTAT_URL = "https://ecos.bok.or.kr/api/KeyStatisticList/{key}/json/kr/{start}/{end}/"
DEFILLAMA_STABLECOIN_URL = "https://stablecoins.llama.fi/stablecoincharts/all"
COINMETRICS_URL = "https://community-api.coinmetrics.io/v4/timeseries/asset-metrics"
MVRV_LINK = "https://www.lookintobitcoin.com/charts/mvrv-zscore/"

OVERLAY_INDEX_CONFIG = [
    {"id": "spx", "name": "S&P 500", "symbol": "^GSPC"},
    {"id": "ndx", "name": "나스닥 100", "symbol": "^NDX"},
    {"id": "dji", "name": "다우존스", "symbol": "^DJI"},
]

# NBER 공식 미국 경기침체(월 단위 시작·종료일) — 1990년 이후. 출처: NBER Business Cycle Dating Committee
NBER_RECESSIONS = [
    {"start": "1990-07-01", "end": "1991-03-31", "label": "1990 침체"},
    {"start": "2001-03-01", "end": "2001-11-30", "label": "IT버블·2001 침체"},
    {"start": "2007-12-01", "end": "2009-06-30", "label": "2008 금융위기"},
    {"start": "2020-02-01", "end": "2020-04-30", "label": "코로나 쇼크"},
]
# S&P 500 고점 대비 15% 이상 하락 구간에 붙일 이름(없으면 "{연도} 급락 -x%"로 자동 생성)
CRASH_LABELS = {
    1998: "1998 러시아·LTCM 위기",
    2010: "2010 유럽 재정위기",
    2011: "2011 미국 신용등급 강등",
    2015: "2015 중국 위안화 쇼크",
    2018: "2018 금리 인상 급락",
    2022: "2022 급락",
    2025: "2025 급락",
    2026: "2026 급락",
}


def _parse_day(s: str) -> datetime | None:
    try:
        return datetime.strptime(str(s)[:10], "%Y-%m-%d")
    except Exception:
        return None


def epoch_day(date_str: str) -> int | None:
    """'YYYY-MM-DD' → 1970-01-01 기준 일수(정수)."""
    d = _parse_day(date_str)
    if d is None:
        return None
    return (d - datetime(1970, 1, 1)).days


def compact_series(points: list[dict], now: datetime | None = None,
                   daily_years: float = OVERLAY_DAILY_YEARS) -> dict:
    """[{d,v}] → {"t":[epochDay...], "v":[...]}.

    최근 daily_years 년은 일간 그대로, 그 이전 구간은 주(ISO week)별 마지막 값만 남겨
    파일 크기를 줄인다(차트 '전체' 구간은 주간 해상도 · 숫자를 지어내지 않음).
    """
    rows = []
    for p in points or []:
        d = _parse_day(p.get("d"))
        try:
            v = float(p.get("v"))
        except Exception:
            continue
        if d is None or not math.isfinite(v):
            continue
        rows.append((d, round(v, 4)))
    if not rows:
        return {"t": [], "v": []}
    rows.sort(key=lambda x: x[0])
    cutoff = (now or now_utc()).replace(tzinfo=None) - timedelta(days=int(365.25 * daily_years))
    out_t: list[int] = []
    out_v: list[float] = []
    last_week = None
    for d, v in rows:
        ed = int((d - datetime(1970, 1, 1)).days)
        if d >= cutoff:
            out_t.append(ed)
            out_v.append(v)
            continue
        iso = d.isocalendar()
        wk = (iso[0], iso[1])
        if wk == last_week:
            out_t[-1] = ed
            out_v[-1] = v
        else:
            out_t.append(ed)
            out_v.append(v)
            last_week = wk
    return {"t": out_t, "v": out_v}


def expand_compact(series: dict | None) -> list[dict]:
    """{"t":[...],"v":[...]} → [{d,v}] (테스트·검증용)."""
    if not isinstance(series, dict):
        return []
    out = []
    for t, v in zip(series.get("t") or [], series.get("v") or []):
        try:
            d = datetime(1970, 1, 1) + timedelta(days=int(t))
        except Exception:
            continue
        out.append({"d": d.strftime("%Y-%m-%d"), "v": float(v)})
    return out


def _yahoo_range_points(symbol: str, p1: int, p2: int, interval: str,
                        session: requests.Session | None = None) -> list[dict]:
    """Yahoo chart API 기간 지정(period1~period2) 종가 목록."""
    s = session or default_session()
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{requests.utils.quote(symbol, safe='')}"
    r = s.get(url, params={"period1": int(p1), "period2": int(p2), "interval": interval,
                           "includePrePost": "false"}, timeout=TIMEOUT)
    r.raise_for_status()
    result = ((r.json().get("chart") or {}).get("result") or [None])[0]
    if not result:
        raise ValueError(f"Yahoo chart empty result for {symbol}")
    meta = result.get("meta") or {}
    tzname = meta.get("exchangeTimezoneName") or "America/New_York"
    try:
        tz = ZoneInfo(tzname)
    except Exception:
        tz = timezone.utc
    ts = result.get("timestamp") or []
    closes = (((result.get("indicators") or {}).get("quote") or [{}])[0]).get("close") or []
    seen: dict[str, float] = {}
    for t, c in zip(ts, closes):
        if c is None:
            continue
        try:
            cf = float(c)
        except Exception:
            continue
        if math.isfinite(cf):
            seen[datetime.fromtimestamp(int(t), tz).strftime("%Y-%m-%d")] = cf
    return [{"d": d, "v": seen[d]} for d in sorted(seen)]


def fetch_yahoo_long(symbol: str, session: requests.Session | None = None,
                     start_year: int = OVERLAY_START_YEAR,
                     now: datetime | None = None) -> list[dict]:
    """Yahoo 장기 종가 — 최근 25년은 일간, 그 이전(1990~)은 주간."""
    now = now or now_utc()
    p2 = int(now.timestamp()) + 86400
    p1_daily = int((now - timedelta(days=365 * 25)).timestamp())
    p1_start = int(datetime(start_year, 1, 1, tzinfo=timezone.utc).timestamp())
    merged: dict[str, float] = {}
    older: list[dict] = []
    if p1_start < p1_daily - 86400:
        try:
            older = _yahoo_range_points(symbol, p1_start, p1_daily, "1wk", session)
        except Exception:
            older = []
    daily = _yahoo_range_points(symbol, p1_daily, p2, "1d", session)
    for p in older:
        merged[p["d"]] = p["v"]
    for p in daily:
        merged[p["d"]] = p["v"]
    series = [{"d": d, "v": merged[d]} for d in sorted(merged)]
    if len(series) < 30:
        raise ValueError(f"Yahoo long {symbol}: not enough data ({len(series)})")
    return series


def fetch_dbnomics(provider: str, dataset: str, series_code: str,
                   session: requests.Session | None = None,
                   timeout: int = DBNOMICS_TIMEOUT) -> list[dict]:
    """DBnomics 공개 API(v22)에서 시계열 하나를 받아 [{d,v}]로 돌려준다.

    FRED 원사이트가 막힌 환경에서 FRED H.6/H.15/H.41, IMF IFS, OECD CLI 의 공개 미러로 쓴다.
    월간('YYYY-MM')은 'YYYY-MM-01'로 맞춘다.
    """
    s = session or default_session()
    url = DBNOMICS_SERIES_URL.format(provider=provider, dataset=dataset, series=series_code)
    r = s.get(url, params={"observations": "1"}, timeout=timeout)
    r.raise_for_status()
    docs = ((r.json().get("series") or {}).get("docs") or [])
    if not docs:
        raise ValueError(f"DBnomics {provider}/{dataset}/{series_code}: no series")
    doc = docs[0]
    rows = []
    for p, v in zip(doc.get("period") or [], doc.get("value") or []):
        if v is None:
            continue
        try:
            fv = float(v)
        except Exception:
            continue
        if not math.isfinite(fv):
            continue
        p = str(p)
        if len(p) == 7:
            d = p + "-01"
        elif len(p) >= 10:
            d = p[:10]
        else:
            continue
        rows.append({"d": d, "v": fv})
    if len(rows) < 2:
        raise ValueError(f"DBnomics {provider}/{dataset}/{series_code}: not enough rows")
    return rows


def monthly_yoy(rows: list[dict]) -> tuple[list[dict], float | None, str | None]:
    """월간 [{d,v}] → 전년동월비(%) 시계열, 최신 YoY, 기준월."""
    by_month = {}
    for p in rows or []:
        d = str(p.get("d") or "")[:7]
        if len(d) == 7:
            by_month[d] = float(p["v"])
    months = sorted(by_month)
    out = []
    for m in months:
        y, mm = int(m[:4]), m[5:7]
        prev = f"{y - 1:04d}-{mm}"
        if prev in by_month and by_month[prev]:
            out.append({"d": m + "-01", "v": round((by_month[m] / by_month[prev] - 1) * 100.0, 4)})
    if not out:
        return [], None, None
    return out, out[-1]["v"], out[-1]["d"]


def fetch_treasury_spreads(session: requests.Session | None = None,
                           start_year: int = OVERLAY_START_YEAR,
                           end_year: int | None = None) -> dict:
    """미 재무부 일간 금리 CSV(연도별) → 10Y·2Y·10Y-2Y 금리차 일간 시계열."""
    s = session or default_session()
    end_year = end_year or now_utc().year
    y10: dict[str, float] = {}
    y2: dict[str, float] = {}
    for year in range(start_year, end_year + 1):
        url = TREASURY_YIELD_URL.format(year=year)
        r = s.get(url, timeout=TIMEOUT)
        # 새해 첫날에는 올해 CSV 가 아직 공개되지 않아 404 다 — 그 해만 건너뛰고 작년까지의 곡선으로 계속한다
        if r.status_code == 404 and year == end_year:
            continue
        r.raise_for_status()
        reader = csv.reader(str(r.text).splitlines())
        header = next(reader, None)
        if not header:
            continue
        cols = {c.strip(): i for i, c in enumerate(header)}
        i10, i2 = cols.get("10 Yr"), cols.get("2 Yr")
        if i10 is None or i2 is None:
            continue
        for row in reader:
            if len(row) <= max(i10, i2):
                continue
            raw_date = row[0].strip()
            try:
                d = datetime.strptime(raw_date, "%m/%d/%Y").strftime("%Y-%m-%d")
                v10 = float(row[i10])
                v2 = float(row[i2])
            except ValueError:
                continue
            if math.isfinite(v10) and math.isfinite(v2):
                y10[d], y2[d] = v10, v2
    spread = [{"d": d, "v": round(y10[d] - y2[d], 4)} for d in sorted(y10) if d in y2]
    if len(spread) < 30:
        raise ValueError("US Treasury yield curve: not enough rows")
    return {
        "y10": [{"d": d, "v": y10[d]} for d in sorted(y10)],
        "y2": [{"d": d, "v": y2[d]} for d in sorted(y2)],
        "spread": spread,
    }


def fetch_bls_unemployment(session: requests.Session | None = None,
                           start_year: int = 1990, end_year: int | None = None) -> list[dict]:
    """BLS 실업률(LNS14000000) 월간 — API 가 1회 10년까지만 허용해 10년씩 나눠 받는다."""
    end_year = end_year or now_utc().year
    merged: dict[str, float] = {}
    y = start_year
    while y <= end_year:
        ey = min(y + 9, end_year)
        part = fetch_bls_series("LNS14000000", list(range(y, ey + 1)), session=session)
        merged.update(part)
        y = ey + 1
    rows = [{"d": m + "-01", "v": v} for m, v in sorted(merged.items())]
    if len(rows) < 24:
        raise ValueError("BLS unemployment: not enough rows")
    return rows


def fetch_ecos_key_stats(session: requests.Session | None = None) -> dict:
    """한국은행 ECOS 키통계(KeyStatisticList, 샘플키) → 최신 M1·M2 등 주요 통계.

    샘플키는 1회 10건까지만 조회된다. 통화량(M1·M2)은 목록 맨 앞 1~20번 안에 있어 2번 호출로 받는다.
    """
    s = session or default_session()
    rows: list[dict] = []
    for start in (1, 11):
        url = ECOS_KEYSTAT_URL.format(key=ECOS_SAMPLE_KEY, start=start, end=start + 9)
        r = s.get(url, timeout=TIMEOUT)
        r.raise_for_status()
        payload = r.json()
        block = payload.get("KeyStatisticList") or {}
        part = block.get("row") or []
        if not part:
            if payload.get("RESULT"):
                raise ValueError(f"ECOS: {payload['RESULT'].get('CODE')} {payload['RESULT'].get('MESSAGE', '')[:60]}")
            break
        rows.extend(part)
    if not rows:
        raise ValueError("ECOS KeyStatisticList: empty")
    out = {"fetched": rows, "m1": None, "m2": None}
    for row in rows:
        name = str(row.get("KEYSTAT_NAME") or "")
        if name.startswith("M1") and out["m1"] is None:
            out["m1"] = row
        elif name.startswith("M2") and out["m2"] is None:
            out["m2"] = row
    return out


def fetch_stablecoin_series(session: requests.Session | None = None) -> list[dict]:
    """DefiLlama → 달러 표시 스테이블코인 총 시가총액(일간, USD)."""
    s = session or default_session()
    r = s.get(DEFILLAMA_STABLECOIN_URL, timeout=TIMEOUT)
    r.raise_for_status()
    rows: dict[str, float] = {}
    for p in r.json():
        try:
            ts = int(p.get("date"))
            circ = p.get("totalCirculatingUSD") or p.get("totalCirculating") or {}
            v = float(circ.get("peggedUSD"))
        except Exception:
            continue
        if not math.isfinite(v) or v <= 0:
            continue
        d = datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%d")
        rows[d] = v
    series = [{"d": d, "v": rows[d]} for d in sorted(rows)]
    if len(series) < 30:
        raise ValueError("DefiLlama stablecoins: not enough rows")
    return series


def compute_mvrv_z(market_caps: dict[str, float], mvrv: dict[str, float]) -> list[dict]:
    """비트코인 MVRV Z-스코어 = (시가총액 − 실현시가총액) ÷ 시가총액 표준편차(2010년 이후 누적).

    실현시가총액 = 시가총액 ÷ MVRV 비율(CapMVRVCur). 표준편차는 그 시점까지의 누적(expanding) 값.
    (LookIntoBitcoin 등의 표준 정의와 같은 식 — 같은 날짜 값이 거의 일치함을 확인)
    """
    days = sorted(set(market_caps) & set(mvrv))
    out = []
    n = 0
    s1 = 0.0
    s2 = 0.0
    for d in days:
        m = float(market_caps[d])
        ratio = float(mvrv[d])
        if not (math.isfinite(m) and math.isfinite(ratio)) or ratio <= 0 or m <= 0:
            continue
        rc = m / ratio
        n += 1
        s1 += m
        s2 += m * m
        mean = s1 / n
        var = max(s2 / n - mean * mean, 0.0)
        sd = math.sqrt(var)
        if sd <= 0:
            continue
        out.append({"d": d, "v": round((m - rc) / sd, 4)})
    return out


def fetch_coinmetrics_mvrv(session: requests.Session | None = None,
                           start: str = "2010-07-18") -> list[dict]:
    """Coin Metrics Community API(무료·키 불필요) → BTC 시가총액·MVRV 비율로 Z-스코어를 계산."""
    s = session or default_session()

    def metric(name: str) -> dict[str, float]:
        r = s.get(COINMETRICS_URL, params={"assets": "btc", "metrics": name, "frequency": "1d",
                                           "page_size": 10000, "start_time": start}, timeout=TIMEOUT)
        r.raise_for_status()
        data = (r.json() or {}).get("data") or []
        out = {}
        for row in data:
            try:
                out[str(row["time"])[:10]] = float(row[name])
            except Exception:
                continue
        if len(out) < 30:
            raise ValueError(f"CoinMetrics {name}: not enough rows")
        return out

    mc = metric("CapMrktCurUSD")
    mv = metric("CapMVRVCur")
    series = compute_mvrv_z(mc, mv)
    if len(series) < 30:
        raise ValueError("MVRV Z: not enough rows")
    return series


def build_recession_bands(spx_rows: list[dict], nber: list[dict] | None = None) -> list[dict]:
    """NBER 공식 경기침체 + S&P 500 고점 대비 15% 이상 하락 구간을 합쳐 회색 음영 띠 목록으로.

    - NBER 침체: 공식 시작·종료일(월 단위).
    - 급락 구간: 실제 S&P 500 일간 종가에서 고점→저점 하락률이 15% 이상인 구간(회복 전까지의 저점).
    - 서로 겹치거나 45일 이내로 붙어 있으면 한 띠로 합친다(예: 2020-02~04 코로나).
    """
    nber = nber if nber is not None else NBER_RECESSIONS
    bands = []
    for b in nber:
        s, e = _parse_day(b["start"]), _parse_day(b["end"])
        if s and e:
            bands.append({"start": b["start"], "end": b["end"], "label": b["label"],
                          "nber": True, "dd": None, "_s": s, "_e": e})
    # S&P 500 고점 대비 15% 이상 하락 에피소드
    rows = []
    for p in spx_rows or []:
        d = _parse_day(p.get("d"))
        try:
            v = float(p.get("v"))
        except Exception:
            continue
        if d is not None and math.isfinite(v) and v > 0:
            rows.append((d, v))
    rows.sort(key=lambda x: x[0])
    episodes = []
    peak_v, peak_d = None, None
    in_ep = False
    trough_v, trough_d = None, None
    for d, v in rows:
        if peak_v is None or v > peak_v:
            if in_ep and trough_d is not None:
                episodes.append({"start": peak_d, "end": trough_d, "dd": (trough_v / peak_v - 1) * 100})
                in_ep = False
            peak_v, peak_d = v, d
            continue
        dd = (v / peak_v - 1) * 100
        if dd <= -15.0:
            if not in_ep:
                in_ep = True
                trough_v, trough_d = v, d
            elif v < trough_v:
                trough_v, trough_d = v, d
    if in_ep and trough_d is not None:
        episodes.append({"start": peak_d, "end": trough_d, "dd": (trough_v / peak_v - 1) * 100})

    for ep in episodes:
        s, e = ep["start"], ep["end"]
        merged = None
        for b in bands:
            if s <= b["_e"] + timedelta(days=45) and e >= b["_s"] - timedelta(days=45):
                merged = b
                break
        if merged:
            merged["_s"] = min(merged["_s"], s)
            merged["_e"] = max(merged["_e"], e)
            if merged.get("dd") is None or abs(ep["dd"]) > abs(merged["dd"]):
                merged["dd"] = round(ep["dd"], 1)
        else:
            year = s.year
            label = CRASH_LABELS.get(year) or f"{year} 급락 {abs(ep['dd']):.0f}%"
            bands.append({"start": s.strftime("%Y-%m-%d"), "end": e.strftime("%Y-%m-%d"),
                          "label": label, "nber": False, "dd": round(ep["dd"], 1), "_s": s, "_e": e})

    out = []
    for b in sorted(bands, key=lambda x: x["_s"]):
        item = {"start": b["_s"].strftime("%Y-%m-%d"), "end": b["_e"].strftime("%Y-%m-%d"),
                "label": b["label"], "nber": bool(b["nber"])}
        if b.get("dd") is not None:
            item["dd"] = b["dd"]
        out.append(item)
    return out


def build_overlay(data: dict, session: requests.Session | None = None,
                  status: dict | None = None, now: datetime | None = None) -> dict:
    """겹쳐보기 차트용 장기 시계열(data['overlay'])을 갱신한다. 실패한 시리즈는 직전 저장값 유지."""
    session = session or default_session()
    status = status if status is not None else {}
    now = now or now_utc()
    prev = data.get("overlay") if isinstance(data.get("overlay"), dict) else {}
    prev_idx = prev.get("indices") or {}
    prev_ind = prev.get("indicators") or {}
    indices: dict = {}
    indicators: dict = {}
    meta: dict = {}

    def mark(name: str, ok: bool, err: str = "") -> None:
        status[f"overlay:{name}"] = "ok" if ok else f"fallback: {str(err)[:120]}"

    def grab(name: str, fn):
        try:
            rows = fn()
            if not rows or len(rows) < 2:
                raise ValueError("empty")
            mark(name, True)
            return rows
        except Exception as exc:  # noqa: BLE001 - 소스별 실패는 기록하고 계속
            mark(name, False, exc)
            return None

    def put(target: dict, prev_map: dict, key: str, rows: list[dict] | None) -> None:
        if rows:
            target[key] = compact_series(rows, now=now)
        elif prev_map.get(key):
            target[key] = prev_map[key]

    # 1) 시장 지수 3종 (Yahoo 장기)
    spx_rows = None
    for cfg in OVERLAY_INDEX_CONFIG:
        rows = grab(cfg["symbol"], lambda c=cfg: fetch_yahoo_long(c["symbol"], session=session, now=now))
        if cfg["id"] == "spx":
            spx_rows = rows
        put(indices, prev_idx, cfg["id"], rows)

    # 2) 변동성 (Yahoo)
    put(indicators, prev_ind, "vix", grab("^VIX", lambda: fetch_yahoo_long("^VIX", session=session, now=now)))
    put(indicators, prev_ind, "move", grab("^MOVE", lambda: fetch_yahoo_long("^MOVE", session=session, now=now)))

    # 3) 금리차 2종 (미 재무부 CSV + Fed H.15 연방기금금리)
    tsy = grab("treasury_curve", lambda: fetch_treasury_spreads(session=session, start_year=OVERLAY_START_YEAR,
                                                                end_year=now.year))
    # 금리차 소스가 실패해도 직전 저장 시리즈를 유지한다(성공한 소스만 put).
    put(indicators, prev_ind, "spread", tsy["spread"] if tsy else None)
    ff = grab("fedfunds", lambda: fetch_dbnomics("FED", "H15", "RIFSPFF_N.D", session=session))
    spread_ff_rows = None
    if tsy and ff:
        ff_map = {}
        for p in ff:
            ff_map[p["d"]] = p["v"]
        ff_days = sorted(ff_map)
        import bisect
        ff_dt = [datetime.strptime(d, "%Y-%m-%d") for d in ff_days]
        sf = []
        for p in tsy["y10"]:
            dt = datetime.strptime(p["d"], "%Y-%m-%d")
            i = bisect.bisect_right(ff_dt, dt) - 1
            if i >= 0 and (dt - ff_dt[i]).days <= 7:
                sf.append({"d": p["d"], "v": round(p["v"] - ff_map[ff_days[i]], 4)})
        if len(sf) >= 30:
            spread_ff_rows = sf
    put(indicators, prev_ind, "spread_ff", spread_ff_rows)

    # 4) 경기선행지표(OECD CLI) YoY — Conference Board LEI 는 유료라 공개 OECD CLI 로 대체
    cli = grab("cli", lambda: fetch_dbnomics("OECD", "DSD_STES@DF_CLI", "USA.M.LI.IX._Z.AA.IX._Z.H", session=session))
    if cli:
        cli_yoy, _, _ = monthly_yoy(cli)
        cli_yoy = [p for p in cli_yoy if p["d"] >= f"{OVERLAY_START_YEAR}-01-01"]
        put(indicators, prev_ind, "cli_yoy", cli_yoy)

    # 5) 실업률 (BLS)
    unemp = grab("unemployment", lambda: fetch_bls_unemployment(session=session, start_year=OVERLAY_START_YEAR,
                                                                 end_year=now.year))
    if unemp:
        put(indicators, prev_ind, "unemployment", [p for p in unemp if p["d"] >= f"{OVERLAY_START_YEAR}-01-01"])

    # 6) 통화량 YoY (미국 FRED H.6 · 한국 IMF IFS) — 유동성 카드와 같은 원자료를 쓴다
    us_m2 = grab("us_m2", lambda: fetch_dbnomics("FED", "H6_H6_M2", "M2.M", session=session))
    if us_m2:
        yoy, _, _ = monthly_yoy(us_m2)
        put(indicators, prev_ind, "us_m2_yoy", [p for p in yoy if p["d"] >= f"{OVERLAY_START_YEAR}-01-01"])
    kr_m2 = grab("kr_m2", lambda: fetch_dbnomics("IMF", "IFS", "M.KR.FDSB_XDC", session=session))
    if kr_m2:
        yoy, _, _ = monthly_yoy(kr_m2)
        put(indicators, prev_ind, "kr_m2_yoy", yoy)

    # 7) 달러 스테이블코인 시총 (DefiLlama)
    put(indicators, prev_ind, "stablecoin",
        grab("stablecoin", lambda: fetch_stablecoin_series(session=session)))

    # 8) 연준 대차대조표 (H.4.1, 총자산 − 연결제거)
    walcl_rows = grab("walcl", lambda: fetch_dbnomics("FED", "H41", "RESPPMA_N.WW", session=session))
    if walcl_rows:
        # H.4.1 원자료는 백만 달러 단위 → 차트 눈금($T)에 맞게 달러로 환산해 저장
        put(indicators, prev_ind, "walcl", [{"d": p["d"], "v": p["v"] * 1e6} for p in walcl_rows])

    # 9) 미국 vs 신흥국 (SPY ÷ EEM)
    spy = grab("SPY", lambda: fetch_yahoo_long("SPY", session=session, now=now, start_year=2003))
    eem = grab("EEM", lambda: fetch_yahoo_long("EEM", session=session, now=now, start_year=2003))
    if spy and eem:
        import bisect
        e_days = [p["d"] for p in eem]
        ratios = []
        for p in spy:
            i = bisect.bisect_right(e_days, p["d"]) - 1
            if i >= 0 and eem[i]["v"]:
                ratios.append({"d": p["d"], "v": round(p["v"] / eem[i]["v"], 4)})
        put(indicators, prev_ind, "spy_eem", ratios)

    # 10) 비트코인 MVRV Z-스코어 (Coin Metrics 로 자체 계산)
    put(indicators, prev_ind, "mvrv_z", grab("mvrv_z", lambda: fetch_coinmetrics_mvrv(session=session)))

    # 11) 보유 시리즈 재사용: HY 스프레드 · CNN 공포탐욕 · 종합위험도(주간)
    hy_rows = data.get("series", {}).get("hy") or []
    if hy_rows:
        put(indicators, prev_ind, "hy", hy_rows)
    cnn_rows = data.get("series", {}).get("cnn") or []
    if cnn_rows:
        put(indicators, prev_ind, "cnn", cnn_rows)
    risk_rows = ((data.get("risk") or {}).get("relation") or {}).get("risk") or []
    if risk_rows:
        put(indicators, prev_ind, "risk", risk_rows)

    # 12) 회색 음영 띠 (NBER 공식 침체 + S&P 500 15% 이상 급락)
    prev_bands = prev.get("recessions") or []
    bands = prev_bands
    if spx_rows:
        try:
            bands = build_recession_bands(spx_rows)
            mark("recessions", True)
        except Exception as exc:  # noqa: BLE001
            bands = prev_bands
            mark("recessions", False, exc)

    def span(series: dict) -> dict:
        ts_ = (series or {}).get("t") or []
        if not ts_:
            return {}
        d0 = (datetime(1970, 1, 1) + timedelta(days=int(ts_[0]))).strftime("%Y-%m-%d")
        d1 = (datetime(1970, 1, 1) + timedelta(days=int(ts_[-1]))).strftime("%Y-%m-%d")
        return {"start": d0, "end": d1, "n": len(ts_)}

    meta = {
        "generated_at": iso_utc(now),
        "compression": f"최근 {OVERLAY_DAILY_YEARS}년 일간 · 이전 구간 주간 종가",
        "source_notes": {
            "indices": "Yahoo Finance (^GSPC · ^NDX · ^DJI)",
            "vix_move": "Yahoo Finance (^VIX · ^MOVE)",
            "spread": "US Treasury 일간 금리 CSV (10Y − 2Y)",
            "spread_ff": "US Treasury 10Y − Fed H.15 연방기금 실효금리 (DBnomics 경유)",
            "cli_yoy": "OECD Composite Leading Indicator (미국, DBnomics 경유) YoY",
            "unemployment": "US BLS LNS14000000 (월간)",
            "us_m2_yoy": "FRED H.6 M2 (DBnomics 경유) YoY",
            "kr_m2_yoy": "IMF IFS 한국 광의통화(M.KR.FDSB_XDC) YoY",
            "stablecoin": "DefiLlama 스테이블코인 시가총액(USD)",
            "walcl": "FRED H.4.1 총자산 (DBnomics 경유)",
            "spy_eem": "Yahoo Finance SPY ÷ EEM",
            "mvrv_z": "Coin Metrics Community API 시가총액·MVRV 로 자체 계산",
            "hy": "FRED BAMLH0A0HYM2 (보유 시리즈)",
            "cnn": "CNN Fear & Greed (보유 시리즈)",
            "risk": "종합위험도 주간 시계열 (보유)",
        },
        "spans": {k: span(v) for k, v in list(indices.items()) + list(indicators.items())},
    }
    overlay = {"indices": indices, "indicators": indicators, "recessions": bands, "meta": meta}
    data["overlay"] = overlay
    return overlay


def _fmt_usd_short(v_usd: float) -> str:
    """큰 달러 금액을 $6.74T / $310.5B 형태로."""
    if v_usd is None:
        return "—"
    if abs(v_usd) >= 1e12:
        return f"${v_usd / 1e12:.2f}T"
    if abs(v_usd) >= 1e9:
        return f"${v_usd / 1e9:.1f}B"
    if abs(v_usd) >= 1e6:
        return f"${v_usd / 1e6:.1f}M"
    return f"${v_usd:,.0f}"


def _kr_trillion(v_billion_krw: float) -> str:
    """십억원 → 조원 표기 (예: 4,286,535.7 십억원 = 4,286.5조원)."""
    if v_billion_krw is None:
        return "—"
    jo = v_billion_krw / 1000.0
    return f"{jo:,.1f}조원"


def _state_of_yoy(yoy: float | None, neutral: float = 0.5) -> tuple[str, str]:
    if yoy is None:
        return "unknown", "—"
    if yoy > neutral:
        return "expand", "확대"
    if yoy < -neutral:
        return "contract", "수축"
    return "flat", "보합"


def build_liquidity(data: dict, session: requests.Session | None = None,
                    status: dict | None = None, now: datetime | None = None) -> dict:
    """한·미 유동성 카드(data['liquidity']) — M1/M2 · 스테이블코인 시총 · MVRV Z · 연준 스탠스."""
    session = session or default_session()
    status = status if status is not None else {}
    now = now or now_utc()
    prev = data.get("liquidity") if isinstance(data.get("liquidity"), dict) else {}
    prev_items = {it.get("id"): it for it in (prev.get("items") or []) if isinstance(it, dict)}

    def mark(name: str, ok: bool, err: str = "") -> None:
        status[f"liquidity:{name}"] = "ok" if ok else f"fallback: {str(err)[:120]}"

    def grab(name: str, fn):
        try:
            rows = fn()
            if not rows:
                raise ValueError("empty")
            mark(name, True)
            return rows
        except Exception as exc:  # noqa: BLE001
            mark(name, False, exc)
            return None

    items: dict[str, dict] = {}

    # --- 미국 M1/M2 (FRED H.6 via DBnomics) ---
    us_defs = [("us_m1", "M1", "M1 (협의통화)", "FED", "H6_H6_M1", "M1.M"),
               ("us_m2", "M2", "M2 (광의통화)", "FED", "H6_H6_M2", "M2.M")]
    for item_id, short, name, prov, dset, code in us_defs:
        rows = grab(f"us_{short}", lambda p=prov, d=dset, c=code: fetch_dbnomics(p, d, c, session=session))
        if not rows:
            continue
        yoy_rows, yoy_val, yoy_date = monthly_yoy(rows)
        last = rows[-1]
        state, state_label = _state_of_yoy(yoy_val)
        items[item_id] = {
            "id": item_id, "region": "미국", "flag": "🇺🇸", "name": name, "short": short,
            "value": round(last["v"], 2), "unit": "USD billions",
            "display": _fmt_usd_short(last["v"] * 1e9),
            "as_of": last["d"], "as_of_label": f"{last['d'][:4]}년 {int(last['d'][5:7])}월",
            "yoy": round(yoy_val, 2) if yoy_val is not None else None,
            "yoy_display": (f"{yoy_val:+.1f}%" if yoy_val is not None else "—"),
            "yoy_as_of": yoy_date,
            "state": state, "state_label": state_label,
            "series": compact_series(yoy_rows[-60:], now=now, daily_years=99),
            "balance_series": compact_series(rows[-60:], now=now, daily_years=99),
            "source": f"FRED H.6 {short} (DBnomics 경유) · 월간 계절조정",
            "ok": True, "partial": False,
        }

    # --- 한국 M1/M2: 최신 잔액은 한국은행 ECOS 키통계, M2 이력·YoY 는 IMF IFS ---
    ecos = grab("ecos_keystat", lambda: [fetch_ecos_key_stats(session=session)])
    ecos_stats = ecos[0] if ecos else None
    kr_prev = (prev.get("items") or [])
    kr_prev_by_region = {it.get("region"): it for it in kr_prev if it.get("region") == "한국"}
    if ecos_stats:
        for key, item_id, short, name in (("m1", "kr_m1", "M1", "M1 (협의통화, 평잔)"),
                                           ("m2", "kr_m2", "M2", "M2 (광의통화, 평잔)")):
            row = ecos_stats.get(key)
            if not row:
                continue
            try:
                v_bil = float(row.get("DATA_VALUE"))
            except Exception:
                continue
            cycle = str(row.get("CYCLE") or "")
            as_of = f"{cycle[:4]}-{cycle[4:6]}-01" if len(cycle) == 6 else ""
            item = {
                "id": item_id, "region": "한국", "flag": "🇰🇷", "name": name, "short": short,
                "value": round(v_bil, 1), "unit": "KRW billions",
                "display": _kr_trillion(v_bil),
                "as_of": as_of,
                "as_of_label": (f"{cycle[:4]}년 {int(cycle[4:6])}월" if len(cycle) == 6 else cycle),
                "yoy": None, "yoy_display": "—", "yoy_as_of": None,
                "state": "unknown", "state_label": "—",
                "series": {"t": [], "v": []}, "balance_series": {"t": [], "v": []},
                "source": "한국은행 ECOS 키통계(KeyStatisticList 샘플키) · 월간 평잔",
                "ok": True, "partial": True,
                "note": "최신 잔액만 공개 샘플키로 조회됩니다 — 전년비·이력은 한국은행 ECOS 인증키가 필요해요.",
            }
            items[item_id] = item

    # 한국 M2 이력·YoY (IMF IFS)
    kr_hist = grab("kr_m2", lambda: fetch_dbnomics("IMF", "IFS", "M.KR.FDSB_XDC", session=session))
    if kr_hist:
        yoy_rows, yoy_val, yoy_date = monthly_yoy(kr_hist)
        state, state_label = _state_of_yoy(yoy_val)
        if "kr_m2" in items:
            it = items["kr_m2"]
            it["yoy"] = round(yoy_val, 2) if yoy_val is not None else None
            it["yoy_display"] = (f"{yoy_val:+.1f}%" if yoy_val is not None else "—")
            it["yoy_as_of"] = yoy_date
            it["yoy_as_of_label"] = (f"{yoy_date[:4]}년 {int(yoy_date[5:7])}월" if yoy_date else None)
            it["state"] = state
            it["state_label"] = state_label
            it["series"] = compact_series(yoy_rows[-60:], now=now, daily_years=99)
            it["balance_series"] = compact_series(kr_hist[-60:], now=now, daily_years=99)
            it["source"] = "한국은행 ECOS 키통계(최신 잔액) · IMF IFS 한국 광의통화(이력·전년비)"
            it["note"] = ("전년비·추이는 IMF IFS 공개 이력 기준(" + (it.get("yoy_as_of_label") or "—") +
                          "까지)이라 최신 잔액 기준월과 시차가 있어요.")
            it["partial"] = True
        elif prev_items.get("kr_m2"):
            fallback = dict(prev_items["kr_m2"])
            fallback["stale"] = True
            items["kr_m2"] = fallback

    # --- 달러 스테이블코인 시총 (DefiLlama) ---
    sc = grab("stablecoin", lambda: fetch_stablecoin_series(session=session))
    if sc:
        last = sc[-1]
        year_ago = last["v"]
        # 전년 동일(가장 가까운 이전 날짜) 대비 YoY
        target = _parse_day(last["d"]) - timedelta(days=365)
        yoy_val = None
        for p in reversed(sc):
            pd = _parse_day(p["d"])
            if pd and pd <= target:
                if p["v"]:
                    yoy_val = (last["v"] / p["v"] - 1) * 100.0
                break
        state, state_label = _state_of_yoy(yoy_val)
        items["stablecoin"] = {
            "id": "stablecoin", "region": "글로벌", "flag": "🌐", "name": "달러 스테이블코인 시총", "short": "스테이블코인",
            "value": round(last["v"], 0), "unit": "USD",
            "display": _fmt_usd_short(last["v"]),
            "as_of": last["d"], "as_of_label": last["d"],
            "yoy": round(yoy_val, 2) if yoy_val is not None else None,
            "yoy_display": (f"{yoy_val:+.1f}%" if yoy_val is not None else "—"),
            "yoy_as_of": last["d"], "yoy_as_of_label": f"{last['d']} (1년 전 대비)",
            "state": state, "state_label": state_label,
            "series": compact_series(sc, now=now),
            "balance_series": {"t": [], "v": []},
            "source": "DefiLlama 스테이블코인 시가총액 (달러 페그 합산, 일간)",
            "ok": True, "partial": False,
            "note": "USDT·USDC 등 달러 연동 스테이블코인의 총 시가총액 — 달러 유동성의 민간 확장을 보여줘요.",
        }
    elif prev_items.get("stablecoin"):
        items["stablecoin"] = dict(prev_items["stablecoin"], stale=True)

    # --- 연준 스탠스: 대차대조표(H.4.1) + 기준금리(연방기금 실효금리 H.15) ---
    walcl_rows = grab("walcl", lambda: fetch_dbnomics("FED", "H41", "RESPPMA_N.WW", session=session))
    ff_rows = grab("fedfunds", lambda: fetch_dbnomics("FED", "H15", "RIFSPFF_N.D", session=session))
    fed = dict(prev.get("fed") or {})
    if walcl_rows and len(walcl_rows) >= 14:
        last = walcl_rows[-1]
        val = last["v"] * 1e6  # millions USD → USD
        w13 = walcl_rows[-14]["v"] * 1e6
        chg13 = val - w13
        chg13_pct = (chg13 / w13 * 100.0) if w13 else None
        # 1년 전(약 52주) 대비
        yoy_val = None
        target = _parse_day(last["d"]) - timedelta(days=365)
        for p in reversed(walcl_rows):
            pd = _parse_day(p["d"])
            if pd and pd <= target:
                yoy_val = (val / (p["v"] * 1e6) - 1) * 100.0 if p["v"] else None
                break
        fed["walcl"] = {
            "value": round(val, 0), "display": _fmt_usd_short(val),
            "as_of": last["d"], "as_of_label": f"{last['d']} (주간 수요일 기준)",
            "change_13w": round(chg13, 0), "change_13w_display": _fmt_usd_short(abs(chg13)).replace("$", ("−$" if chg13 < 0 else "+$")),
            "change_13w_pct": round(chg13_pct, 2) if chg13_pct is not None else None,
            "yoy": round(yoy_val, 2) if yoy_val is not None else None,
            "yoy_display": (f"{yoy_val:+.1f}%" if yoy_val is not None else "—"),
            "series": compact_series(walcl_rows[-320:], now=now, daily_years=99),
            "source": "Federal Reserve H.4.1 총자산(연결제거) · 주간 · DBnomics 경유",
            "ok": True,
        }
    if ff_rows and len(ff_rows) >= 30:
        last = ff_rows[-1]
        # 최근 6개월(약 126 영업일) 변화
        base = ff_rows[-min(len(ff_rows), 127)]
        diff6 = last["v"] - base["v"]
        if diff6 <= -0.24:
            direction, direction_label = "cut", "인하 기조"
        elif diff6 >= 0.24:
            direction, direction_label = "hike", "인상 기조"
        else:
            direction, direction_label = "hold", "동결 기조"
        fed["policy_rate"] = {
            "value": round(last["v"], 2), "display": f"{last['v']:.2f}%",
            "as_of": last["d"], "as_of_label": f"{last['d']} (일간)",
            "change_6m": round(diff6, 2), "change_6m_display": f"{diff6:+.2f}%p",
            "direction": direction, "direction_label": direction_label,
            "series": compact_series(ff_rows[-1800:], now=now),
            "source": "Federal Reserve H.15 연방기금 실효금리 · 일간 · DBnomics 경유",
            "ok": True,
        }
    # 스탠스 판정: 대차대조표 13주 변화 + 기준금리 방향
    stance = "unknown"
    stance_label = "판단 보류"
    w13p = (fed.get("walcl") or {}).get("change_13w_pct")
    if w13p is not None:
        if w13p <= -0.3:
            stance, stance_label = "qt", "QT(양적긴축)"
        elif w13p >= 0.3:
            stance, stance_label = "qe", "QE(양적완화)"
        else:
            stance, stance_label = "neutral", "중립(대차대조표 유지)"
    fed["stance"] = stance
    fed["stance_label"] = stance_label
    parts = []
    if fed.get("walcl"):
        w = fed["walcl"]
        parts.append(f"대차대조표 {w['display']} ({w['as_of_label'][:10]}, 최근 13주 {w['change_13w_display']})")
    if fed.get("policy_rate"):
        p = fed["policy_rate"]
        parts.append(f"기준금리 {p['display']} ({p['as_of']}, 최근 6개월 {p['change_6m_display']} · {p['direction_label']})")
    fed["summary"] = (f"연준 스탠스: {stance_label}" + ((" — " + " · ".join(parts)) if parts else ""))
    fed["generated_at"] = iso_utc(now)

    # --- 비트코인 MVRV Z-스코어 ---
    mvrv_prev = prev.get("mvrv") if isinstance(prev.get("mvrv"), dict) else None
    mvrv_rows = grab("mvrv_z", lambda: fetch_coinmetrics_mvrv(session=session))
    if mvrv_rows:
        last = mvrv_rows[-1]
        z = last["v"]
        if z >= 7:
            zone_key, zone_label = "danger", "과열 위험 구간 (7 이상)"
        elif z < 0:
            zone_key, zone_label = "low", "과매도 구간 (0 미만)"
        elif z < 0.5:
            zone_key, zone_label = "near_low", "과매도 경계 (0~0.5)"
        else:
            zone_key, zone_label = "neutral", "중립 구간 (0.5 ~ 7)"
        mvrv = {
            "ok": True, "value": round(z, 4), "display": f"{z:.2f}",
            "as_of": last["d"], "as_of_label": f"{last['d']} 기준",
            "zone": zone_key, "zone_label": zone_label,
            "series": compact_series(mvrv_rows[-1500:], now=now),
            "source": "Coin Metrics Community API (BTC 시가총액 · MVRV 비율) 로 자체 계산",
            "formula": "MVRV Z = (시가총액 − 실현시가총액) ÷ 시가총액 표준편차(2010년 이후 누적)",
            "link": MVRV_LINK,
            "link_label": "LookIntoBitcoin MVRV Z-Score 차트(무료)",
        }
    elif mvrv_prev:
        mvrv = dict(mvrv_prev, stale=True)
    else:
        mvrv = {"ok": False, "zone": "unknown", "zone_label": "데이터 준비 중", "link": MVRV_LINK,
                "link_label": "LookIntoBitcoin MVRV Z-Score 차트(무료)"}

    ordered_ids = ["us_m1", "us_m2", "kr_m1", "kr_m2", "stablecoin"]
    ordered = []
    for item_id in ordered_ids:
        if item_id in items:
            ordered.append(items[item_id])
        elif item_id in prev_items:
            ordered.append(dict(prev_items[item_id], stale=True))
    liquidity = {
        "generated_at": iso_utc(now),
        "fed": fed,
        "items": ordered,
        "mvrv": mvrv,
        "notes": [
            "M1(협의통화)·M2(광의통화)는 각국 중앙은행이 발표하는 월간 평잔 기준이며, 전년동월비(YoY)가 플러스면 유동성 확대, 마이너스면 수축으로 표시합니다.",
            "미국 수치는 FRED H.6 를 DBnomics 공개 미러로 받았습니다(FRED 원사이트는 이 환경에서 응답 시간 초과).",
            "한국은행 ECOS 는 공개 샘플키로 키통계(최신 잔액)만 조회되어, 한국 M1 은 전년비·이력이 비어 있습니다. 한국 M2 이력·전년비는 IMF IFS 공개 시리즈로 보강했습니다.",
            "스테이블코인 시총은 DefiLlama 달러 페그 합산이며, MVRV Z-스코어는 Coin Metrics 무료 공개 데이터로 표준식을 계산한 값입니다(투자 판단 참고용).",
        ],
    }
    data["liquidity"] = liquidity
    return liquidity


def update_overlay_liquidity(data: dict, session: requests.Session | None = None,
                             status: dict | None = None, now: datetime | None = None) -> dict:
    """18차 겹쳐보기 장기 시계열 + 한·미 유동성 데이터를 갱신한다."""
    status = status if status is not None else {}
    build_overlay(data, session=session, status=status, now=now)
    build_liquidity(data, session=session, status=status, now=now)
    return status


def _ytd_view(items: list[dict], name_fn, sector_fn, total: int, note_prefix: str,
              as_of: str | None, as_of_label: str, extra: str = "") -> dict | None:
    """추적 중인 종목 목록에서 실제 YTD 수익률 순위(위·아래)를 계산한다."""
    rows = []
    for it in items:
        ytd_val = it.get("ytd")
        if ytd_val is None:
            continue
        rows.append({
            "symbol": it.get("symbol"),
            "name": name_fn(it),
            "sector": sector_fn(it),
            "ytd": round(float(ytd_val), 2),
            "drawdown": it.get("drawdown"),
        })
    rows.sort(key=lambda r: r["ytd"], reverse=True)
    n = len(rows)
    if n == 0:
        return None
    # 위·아래 목록이 겹치지 않도록 각각 min(10, 절반)개씩
    k = min(10, max(1, n // 2)) if n >= 2 else 1
    top = [dict(r, rank=i + 1) for i, r in enumerate(rows[:k])]
    bottom = [dict(r, rank=n - k + 1 + i) for i, r in enumerate(rows[n - k:])]
    note = (
        f"대상: {note_prefix} 중 올해 수익률을 계산한 {n}개 · "
        "계산 기준 최신가 vs 전년 마지막 거래일 종가 (배당 재투자 미반영 가격 수익률) · "
        f"시세 기준 {as_of_label} · 출처 Yahoo Finance 일간 종가"
        + (f" · {extra}" if extra else "")
        + " · 올해 상장해 연초 종가가 없는 종목은 순위에서 제외. "
        "많이 내린 종목이 저평가라는 뜻은 아니며, 과거 수익률 순위일 뿐 매수 권유가 아닙니다."
    )
    return {"top": top, "bottom": bottom, "note": note, "count": n, "total": total,
            "asOfLabel": as_of_label, "asOf": as_of}


def _kr_asset_item(tpl: dict, prev: dict | None) -> dict:
    """국내 추적 종목 항목: 직전 값(있으면)을 유지하고 정적 메타를 반영한다."""
    item = {
        "price": None, "ret": {}, "ytd": None, "sinceListed": None,
        "drawdown": None, "peakDate": None, "asOf": None, "stale": False,
    }
    if isinstance(prev, dict):
        item.update(prev)
    item.update(tpl)
    return item


def update_leaders(data: dict, session: requests.Session | None = None,
                   status: dict | None = None, sleep: float = 0.0) -> dict:
    """주도주 ETF 42개 + 시총 상위주 32개(미국) + 국내 대표주·ETF 16개를 Yahoo 차트로 갱신한다.

    각 종목의 2년 주간 히스토리(50일·200일선 포함)를 저장하고, 미국 74개 종목·ETF의
    실제 200일선 상회 비율(시장 폭)과 실제 YTD 순위를 매번 다시 계산한다.
    국내 종목은 market="KR" 로 별도 목록(leaders.kr)에 저장하며, 미국 시장 폭 계산에는
    포함하지 않는다.
    """
    session = session or default_session()
    status = status if status is not None else {}
    leaders = data.setdefault("leaders", {})
    etfs = leaders.get("etfs") or []
    mega = leaders.get("mega") or []
    prev_kr = {k.get("symbol"): k for k in (leaders.get("kr") or []) if isinstance(k, dict)}
    kr = [_kr_asset_item(tpl, prev_kr.get(tpl["symbol"])) for tpl in kr_asset_templates()]
    for item in etfs + mega:
        item["market"] = "US"
        item.setdefault("currency", "USD")
    hist_all = data.setdefault("history", {})
    series_by_symbol: dict[str, list[dict]] = {}
    volumes_by_symbol: dict[str, dict[str, float]] = {}
    market_of: dict[str, str] = {}
    ok = fail = 0
    for items in (etfs, mega, kr):
        for i, item in enumerate(items):
            sym = item["symbol"]
            market_of[sym] = item.get("market") or ("KR" if str(sym).endswith((".KS", ".KQ")) else "US")
            try:
                res = fetch_yahoo_chart(sym, LEADER_FETCH_RANGE, "1d", session=session)
                series_by_symbol[sym] = res.get("series") or []
                vols = {p["d"]: p["v"] for p in (res.get("volumes") or []) if p.get("d") and p.get("v") is not None}
                if vols:
                    volumes_by_symbol[sym] = vols
                merged = _compute_leader_metrics(sym, res, item)
                hist = build_history(res.get("series") or [], volumes=vols or None)
                if hist:
                    hist_all[sym] = hist
                items[i] = merged
                ok += 1
            except Exception:
                item["stale"] = True
                fail += 1
            if sleep:
                time.sleep(sleep)
    status["yahoo:leaders"] = f"ok ({ok} ok, {fail} fallback)"
    # 시총 순 정렬 (시총 없는 종목은 뒤로)
    leaders["mega"] = sorted(mega, key=lambda m: (m.get("marketCap") is None, -(m.get("marketCap") or 0)))
    leaders["etfs"] = etfs
    leaders["kr"] = kr
    us_tracked = leaders["etfs"] + leaders["mega"]
    all_tracked = us_tracked + leaders["kr"]
    as_ofs = [e.get("asOf") for e in all_tracked if e.get("asOf")]
    leaders["asOf"] = max(as_ofs) if as_ofs else None
    leaders["queriedAt"] = iso_utc(now_utc())
    leaders["ok_count"] = ok
    leaders["fail_count"] = fail

    # --- 200일선 상회 여부와 시장 폭 (미국 추적 74개 기준) -------------------
    def _above200(sym: str) -> bool | None:
        h = hist_all.get(sym) or {}
        cs = h.get("c") or []
        mas = h.get("ma200") or []
        if not cs or not mas or mas[-1] in (None, 0):
            return None
        return float(cs[-1]) >= float(mas[-1])

    for item in all_tracked:
        ab = _above200(item["symbol"])
        if ab is not None:
            item["above200"] = bool(ab)

    def _breadth_of(rows: list[dict]) -> dict | None:
        flags = [r["above200"] for r in rows if isinstance(r.get("above200"), bool)]
        if not flags:
            return None
        above = sum(1 for f in flags if f)
        return {"above": above, "total": len(flags), "pct": round(above / len(flags) * 100.0, 1)}

    b_all = _breadth_of(us_tracked)
    b_stocks = _breadth_of(leaders["mega"])
    b_etfs = _breadth_of(leaders["etfs"])
    if b_all:
        hist_dates = [hist_all[s]["d"][-1] for s in
                      {x["symbol"] for x in us_tracked if isinstance(x.get("above200"), bool)}
                      if hist_all.get(s) and hist_all[s].get("d")]
        n_stocks, n_etfs = len(leaders["mega"]), len(leaders["etfs"])
        breadth = {
            "pct": b_all["pct"], "above": b_all["above"], "total": b_all["total"],
            "date": max(hist_dates) if hist_dates else None,
            "source": (
                f"이 대시보드가 추적하는 미국 주식 {n_stocks}개·ETF {n_etfs}개 중 최신 종가가 자기 200일 이동평균선 위에 있는 종목 비율"
                f" ({b_all['above']}/{b_all['total']} · 200일 자료가 없는 종목은 분모에서 제외 · 국내 종목은 제외) · "
                "Yahoo Finance 일간 종가로 매 갱신마다 다시 계산"
            ),
            "breakdown": {"stocks": b_stocks, "etfs": b_etfs},
            "updatedAt": iso_utc(now_utc()),
        }
        risk = data.setdefault("risk", {})
        risk["breadth"] = breadth

    # --- 지수 구성종목 여부(S&P 500 · 나스닥100) ---------------------------
    try:
        membership = fetch_index_membership(session=session)
        sp_set = {str(s).upper().replace(".", "-") for s in (membership.get("sp500") or [])}
        nd_set = {str(s).upper().replace(".", "-") for s in (membership.get("nasdaq100") or [])}
        if not sp_set or not nd_set:
            raise ValueError("membership lists empty")
        for m in leaders["mega"]:
            key = str(m.get("symbol", "")).upper().replace(".", "-")
            m["inSp500"] = key in sp_set
            m["inNasdaq100"] = key in nd_set
        status["index:membership"] = f"ok (S&P 500 {len(sp_set)} · 나스닥100 {len(nd_set)})"
    except Exception as exc:
        # 실패하면 직전 갱신에서 저장한 구성종목 표시를 그대로 쓴다.
        status["index:membership"] = f"fallback: {str(exc)[:120]}"

    # --- YTD 순위: 추적 중인 주식·ETF의 실제 YTD로 매번 다시 계산 -----------
    ytd = leaders.setdefault("ytd", {})
    as_of_iso = leaders.get("asOf")
    as_of_label = kst_label(as_of_iso) if as_of_iso else "—"

    if any(isinstance(m.get("inSp500"), bool) for m in leaders["mega"]):
        sp_items = [m for m in leaders["mega"] if m.get("inSp500") is True]
        view = _ytd_view(
            sp_items, lambda m: m.get("name") or m["symbol"], lambda m: m.get("sector") or "주식",
            len(sp_items),
            f"이 대시보드가 추적하는 시총 상위 주식 중 S&P 500 구성종목 {len(sp_items)}개 (S&P 500 전체 500개가 아닌 추적 대표주 기준)",
            as_of_iso, as_of_label, "구성종목 목록은 Slickcharts 공개 목록 기준",
        )
        if view:
            ytd["sp500"] = view
        nd_items = [m for m in leaders["mega"] if m.get("inNasdaq100") is True]
        view = _ytd_view(
            nd_items, lambda m: m.get("name") or m["symbol"], lambda m: m.get("sector") or "주식",
            len(nd_items),
            f"이 대시보드가 추적하는 시총 상위 주식 중 나스닥100 구성종목 {len(nd_items)}개 (나스닥100 전체가 아닌 추적 대표주 기준)",
            as_of_iso, as_of_label, "구성종목 목록은 Slickcharts 공개 목록 기준",
        )
        if view:
            ytd["nasdaq100"] = view

    sec_theme = [e for e in leaders["etfs"] if e.get("group") in ("섹터", "테마")]
    view = _ytd_view(
        sec_theme, lambda e: f"{e.get('theme') or e['symbol']} ETF", lambda e: f"{e.get('group')} ETF",
        len(sec_theme), f"이 대시보드가 추적하는 섹터·테마 ETF {len(sec_theme)}개 전체",
        as_of_iso, as_of_label,
    )
    if view:
        ytd["etf"] = view

    view = _ytd_view(
        leaders["etfs"], lambda e: f"{e.get('theme') or e['symbol']} ETF", lambda e: f"{e.get('group')} ETF",
        len(leaders["etfs"]),
        f"이 대시보드가 추적하는 ETF {len(leaders['etfs'])}개 전체(시장·섹터·테마·원자재·채권·국가)",
        as_of_iso, as_of_label,
    )
    if view:
        ytd["etf_all"] = view

    # --- 국내 대표주·ETF YTD 순위 -----------------------------------------
    kr_stocks = [k for k in leaders["kr"] if k.get("kind") != "etf"]
    kr_etfs = [k for k in leaders["kr"] if k.get("kind") == "etf"]
    view = _ytd_view(
        kr_stocks, lambda k: k.get("name") or k["symbol"], lambda k: k.get("sector") or "국내 주식",
        len(kr_stocks),
        f"이 대시보드가 추적하는 국내 대표주 {len(kr_stocks)}개 전체",
        as_of_iso, as_of_label, "원화(KRW) 기준 · Yahoo Finance .KS 심볼",
    )
    if view:
        ytd["kr_stock"] = view
    view = _ytd_view(
        kr_etfs, lambda k: k.get("name") or k.get("theme") or k["symbol"], lambda k: f"{k.get('group') or 'ETF'} ETF",
        len(kr_etfs),
        f"이 대시보드가 추적하는 국내 ETF {len(kr_etfs)}개 전체",
        as_of_iso, as_of_label, "원화(KRW) 기준 · Yahoo Finance .KS 심볼",
    )
    if view:
        ytd["kr_etf"] = view

    # --- 4차 업그레이드: 비교·포트폴리오용 일간 종가 블록과 히트맵 타일 ----------
    all_syms = [x["symbol"] for x in all_tracked]
    data["daily"] = build_daily_closes(
        series_by_symbol, market_of, all_symbols=all_syms, prev=data.get("daily"), days=504,
        volumes_by_symbol=volumes_by_symbol,
    )
    data["heatmap"] = build_heatmap(data)
    return status


# ---------------------------------------------------------------------------
# 23차: 종목 유니버스 수집 (data/universe.json) — 국내외 250~300종목
# ---------------------------------------------------------------------------
_UNIVERSE_THREAD_LOCAL = threading.local()


def _universe_thread_session() -> requests.Session:
    """유니버스 병렬 수집용 스레드별 HTTP 세션(연결 재사용)."""
    sess = getattr(_UNIVERSE_THREAD_LOCAL, "session", None)
    if sess is None:
        sess = default_session()
        _UNIVERSE_THREAD_LOCAL.session = sess
    return sess


def build_universe_templates(data: dict) -> list[dict]:
    """기존 추적 90종목(leaders) 메타 + 새로 확충할 후보 목록을 하나의 유니버스 목록으로 합친다.

    반환 순서: 미국 주식 → 미국 ETF → 국내 주식 → 국내 ETF (각 그룹 안은 기존 → 신규).
    중복 심볼은 먼저 나온 메타를 유지한다. 여기서 수치를 만들지 않는다(수집 단계에서 채움).
    """
    leaders = data.get("leaders") or {}
    buckets: dict[str, list[dict]] = {"us_stock": [], "us_etf": [], "kr_stock": [], "kr_etf": []}
    seen: set[str] = set()

    def add(bucket: str, tpl: dict) -> None:
        sym = tpl.get("symbol")
        if not sym or sym in seen:
            return
        seen.add(sym)
        buckets[bucket].append(tpl)

    for m in leaders.get("mega") or []:
        if not isinstance(m, dict):
            continue
        tpl = {
            "symbol": m.get("symbol"), "name": m.get("name") or m.get("symbol"),
            "sector": m.get("sector") or "주식", "kind": "stock", "market": "US", "currency": "USD",
        }
        for k in ("marketCap", "peRatio", "peAsOf"):
            if m.get(k) is not None:
                tpl[k] = m[k]
        add("us_stock", tpl)
    for e in leaders.get("etfs") or []:
        if not isinstance(e, dict):
            continue
        add("us_etf", {
            "symbol": e.get("symbol"), "name": e.get("theme") or e.get("symbol"),
            "theme": e.get("theme") or e.get("symbol"), "group": e.get("group") or "테마",
            "sector": e.get("group") or "ETF", "kind": "etf", "market": "US", "currency": "USD",
        })
    for k in leaders.get("kr") or []:
        if not isinstance(k, dict):
            continue
        sym = k.get("symbol")
        if not sym:
            continue
        if k.get("kind") == "etf":
            add("kr_etf", {
                "symbol": sym, "name": k.get("name") or k.get("theme") or sym,
                "theme": k.get("theme") or k.get("name") or sym, "group": k.get("group") or "테마",
                "sector": k.get("group") or "ETF", "kind": "etf", "market": "KR", "currency": "KRW",
                "exchange": "KSE",
            })
        else:
            tpl = {
                "symbol": sym, "name": k.get("name") or sym, "sector": k.get("sector") or "국내 주식",
                "kind": "stock", "market": "KR", "currency": "KRW", "exchange": "KSE",
            }
            for key in ("peRatio", "peAsOf"):
                if k.get(key) is not None:
                    tpl[key] = k[key]
            add("kr_stock", tpl)

    for s in UNIVERSE_US_STOCKS:
        add("us_stock", {
            "symbol": s["symbol"], "name": s["name"], "sector": s["sector"],
            "kind": "stock", "market": "US", "currency": "USD",
        })
    for e in UNIVERSE_US_ETFS:
        add("us_etf", {
            "symbol": e["symbol"], "name": e["name"], "theme": e["theme"], "group": e["group"],
            "sector": e["group"], "kind": "etf", "market": "US", "currency": "USD",
        })
    for s in UNIVERSE_KR_STOCKS:
        add("kr_stock", {
            "symbol": s["symbol"], "name": s["name"], "sector": s["sector"],
            "kind": "stock", "market": "KR", "currency": "KRW",
            "exchange": "KOSDAQ" if str(s["symbol"]).endswith(".KQ") else "KSE",
        })
    for e in UNIVERSE_KR_ETFS:
        add("kr_etf", {
            "symbol": e["symbol"], "name": e["name"], "theme": e["theme"], "group": e["group"],
            "sector": e["group"], "kind": "etf", "market": "KR", "currency": "KRW", "exchange": "KSE",
        })
    return buckets["us_stock"] + buckets["us_etf"] + buckets["kr_stock"] + buckets["kr_etf"]


def _universe_above200(series: list[dict]) -> bool | None:
    """최신 종가가 200일 단순이동평균 위인지(자료가 200일 미만이면 None)."""
    closes = [float(p["v"]) for p in series if p.get("v") is not None]
    if len(closes) < 200:
        return None
    ma = sum(closes[-200:]) / 200.0
    return closes[-1] >= ma


def build_universe_daily(series_by_symbol: dict[str, list[dict]],
                         volumes_by_symbol: dict[str, dict[str, float]],
                         market_of: dict[str, str],
                         days: int = UNIVERSE_DAILY_DAYS) -> dict:
    """유니버스 종목별 최근 1년 일간 종가·거래량을 시장별 공통 거래일 축으로 압축 저장한다.

    거래량 단위는 기존 daily 블록과 같은 천 주(1,000주) 정수다. 없는 날은 null.
    """
    out: dict = {"dates": {"US": [], "KR": []}, "closes": {}, "volumes": {}}
    for market in ("US", "KR"):
        syms = [s for s in market_of if market_of.get(s) == market]
        if not syms:
            continue
        all_dates = sorted({p["d"] for s in syms for p in series_by_symbol.get(s, []) if p.get("d")})
        dates = all_dates[-days:]
        out["dates"][market] = dates
        idx = {d: i for i, d in enumerate(dates)}
        for s in syms:
            arr: list[float | None] = [None] * len(dates)
            for p in series_by_symbol.get(s, []):
                j = idx.get(p.get("d"))
                if j is not None:
                    arr[j] = round(float(p["v"]), 2)
            out["closes"][s] = arr
            vols = volumes_by_symbol.get(s) or {}
            varr: list[int | None] = [None] * len(dates)
            has_vol = False
            for d, v in vols.items():
                j = idx.get(d)
                if j is not None and v is not None:
                    varr[j] = int(round(float(v) / 1000.0))
                    has_vol = True
            if has_vol:
                out["volumes"][s] = varr
    return out


def update_universe(data: dict, universe_path: str | Path,
                    session: requests.Session | None = None,
                    status: dict | None = None, now: datetime | None = None,
                    dry_run: bool = False,
                    max_workers: int = UNIVERSE_MAX_WORKERS) -> dict:
    """국내외 대표주·ETF 유니버스 스냅샷(data/universe.json)을 병렬로 수집·저장한다.

    - Yahoo Finance chart API 2년 일봉으로 기존 지표 계산 함수(_compute_leader_metrics)를 재사용한다.
    - 일부 종목이 실패하면 직전 universe.json 의 해당 종목 값(+ 일간 시세)을 보존하고 stale=True 로 표시한다.
    - 직전 값도 없는 실패 종목은 목록에서 제외한다(수치를 추정하지 않는다).
    - market_data.json(leaders)은 건드리지 않는다 — 기존 3MB 상한·호환 유지.
    """
    status = status if status is not None else {}
    now = now or now_utc()
    universe_path = Path(universe_path)
    try:
        prev = json.loads(universe_path.read_text(encoding="utf-8"))
        if not isinstance(prev, dict):
            prev = {}
    except Exception:
        prev = {}
    prev_items = {it.get("symbol"): it for it in (prev.get("items") or [])
                  if isinstance(it, dict) and it.get("symbol")}
    prev_daily = prev.get("daily") if isinstance(prev.get("daily"), dict) else {}
    prev_dates = prev_daily.get("dates") if isinstance(prev_daily.get("dates"), dict) else {}
    prev_closes = prev_daily.get("closes") if isinstance(prev_daily.get("closes"), dict) else {}
    prev_volumes = prev_daily.get("volumes") if isinstance(prev_daily.get("volumes"), dict) else {}

    templates = build_universe_templates(data)

    def fetch_one(tpl: dict):
        sym = tpl["symbol"]
        last_exc: Exception | None = None
        for attempt in range(UNIVERSE_RETRIES + 1):
            try:
                sess = session if session is not None else _universe_thread_session()
                res = fetch_yahoo_chart(sym, UNIVERSE_FETCH_RANGE, "1d", session=sess)
                return sym, res, None
            except Exception as exc:  # noqa: BLE001 - 네트워크·파싱 실패 모두 폴백 대상
                last_exc = exc
                if attempt < UNIVERSE_RETRIES:
                    time.sleep(UNIVERSE_RETRY_BASE * (2 ** attempt))
        return sym, None, last_exc

    results: dict[str, tuple[dict | None, Exception | None]] = {}
    if templates:
        workers = max(1, min(int(max_workers or 1), len(templates)))
        with ThreadPoolExecutor(max_workers=workers) as ex:
            futs = [ex.submit(fetch_one, tpl) for tpl in templates]
            for fut in as_completed(futs):
                sym, res, err = fut.result()
                results[sym] = (res, err)

    items: list[dict] = []
    series_by_symbol: dict[str, list[dict]] = {}
    volumes_by_symbol: dict[str, dict[str, float]] = {}
    market_of: dict[str, str] = {}
    fallback: list[str] = []
    excluded: list[str] = []
    ok = 0
    for tpl in templates:
        sym = tpl["symbol"]
        market = tpl.get("market") or ("KR" if str(sym).endswith((".KS", ".KQ")) else "US")
        market_of[sym] = market
        res, _err = results.get(sym, (None, None))
        prev_item = prev_items.get(sym)
        if res is not None:
            try:
                metrics = _compute_leader_metrics(sym, res, None)
                item = dict(tpl)
                item.update(metrics)
                item["symbol"] = sym
                item["market"] = market
                item["kind"] = tpl.get("kind") or "stock"
                item["name"] = tpl.get("name") or sym
                if tpl.get("sector"):
                    item["sector"] = tpl["sector"]
                item["currency"] = metrics.get("currency") or tpl.get("currency")
                item["exchange"] = res.get("exchange") or tpl.get("exchange")
                item["above200"] = _universe_above200(res.get("series") or [])
                for key in ("marketCap", "peRatio", "peAsOf"):
                    if item.get(key) is None and prev_item and prev_item.get(key) is not None:
                        item[key] = prev_item[key]
                items.append(item)
                series_by_symbol[sym] = res.get("series") or []
                vols = {p["d"]: p["v"] for p in (res.get("volumes") or [])
                        if p.get("d") and p.get("v") is not None}
                if vols:
                    volumes_by_symbol[sym] = vols
                ok += 1
                continue
            except Exception:  # noqa: BLE001 - 계산 실패도 폴백
                pass
        if prev_item:
            kept = dict(prev_item)
            kept["stale"] = True
            kept.setdefault("market", market)
            kept.setdefault("kind", tpl.get("kind") or "stock")
            kept.setdefault("name", tpl.get("name") or sym)
            items.append(kept)
            fallback.append(sym)
            p_dates = prev_dates.get(market) or prev_dates.get(kept.get("market")) or []
            p_closes = prev_closes.get(sym) or []
            series_by_symbol[sym] = [{"d": d, "v": c} for d, c in zip(p_dates, p_closes)
                                    if c is not None]
            p_vols = prev_volumes.get(sym) or []
            pv = {d: v for d, v in zip(p_dates, p_vols) if v is not None}
            if pv:
                volumes_by_symbol[sym] = pv
        else:
            excluded.append(sym)

    counts = {
        "total": len(items),
        "us": sum(1 for it in items if it.get("market") == "US"),
        "kr": sum(1 for it in items if it.get("market") == "KR"),
        "stock": sum(1 for it in items if it.get("kind") != "etf"),
        "etf": sum(1 for it in items if it.get("kind") == "etf"),
        "us_stock": sum(1 for it in items if it.get("market") == "US" and it.get("kind") != "etf"),
        "us_etf": sum(1 for it in items if it.get("market") == "US" and it.get("kind") == "etf"),
        "kr_stock": sum(1 for it in items if it.get("market") == "KR" and it.get("kind") != "etf"),
        "kr_etf": sum(1 for it in items if it.get("market") == "KR" and it.get("kind") == "etf"),
    }
    as_ofs = [it.get("asOf") for it in items if it.get("asOf") and not it.get("stale")]
    daily = build_universe_daily(series_by_symbol, volumes_by_symbol, market_of)
    universe = {
        "schema_version": 1,
        "generated_at": iso_utc(now),
        "as_of": max(as_ofs) if as_ofs else None,
        "counts": counts,
        "items": items,
        "daily": daily,
        "excluded": excluded,
        "source": (
            "Yahoo Finance chart API 일간 2년(지표) · 최근 1년 일간 종가·거래량(천 주) 저장 · "
            "국내·미국 대표주/ETF 검색·비교·포트폴리오·상세용 스냅샷 · 투자 참고용"
        ),
    }
    if not dry_run:
        universe_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = universe_path.with_suffix(universe_path.suffix + ".tmp")
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(universe, f, ensure_ascii=False, separators=(",", ":"))
        tmp.replace(universe_path)
        # GitHub Actions 에서는 워크플로 YAML 의 커밋 단계가 data/market_data.json 만 git add 한다.
        # (GitHub App 에 workflows 파일 수정 권한이 없어 YAML 을 직접 바꿀 수 없을 때의 안전장치)
        # GITHUB_ACTIONS=true 이면 같은 저장소 안의 universe.json 을 git index 에 올려 기존 커밋 단계가 함께 커밋하게 한다.
        if os.environ.get("GITHUB_ACTIONS") == "true":
            try:
                resolved = universe_path.resolve()
                if resolved.is_relative_to(ROOT.resolve()):
                    subprocess.run(["git", "add", "--", str(resolved.relative_to(ROOT.resolve()))],
                                   cwd=str(ROOT), check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            except Exception:
                pass
    msg = f"ok ({ok} ok, {len(fallback)} fallback" + (f", {len(excluded)} excluded" if excluded else "") + ")"
    status["yahoo:universe"] = msg
    return {"counts": counts, "failed": fallback + excluded, "excluded": excluded,
            "fallback": fallback, "as_of": universe["as_of"], "status": msg}


def update_news(data: dict, session: requests.Session | None = None,
                status: dict | None = None, now: datetime | None = None) -> dict:
    status = status if status is not None else {}
    now = now or now_utc()
    try:
        fresh = build_live_news(session=session)
        merged = merge_news(data.get("news", []), fresh, now=now)
        data["news"] = merged
        meta = data.setdefault("news_meta", {})
        meta["fetchedAt"] = iso_utc(now)
        meta["fetchedAtLabel"] = kst_label(iso_utc(now))
        meta["freshCount"] = len([n for n in fresh if n["id"] in {m["id"] for m in merged}])
        meta["status"] = "ok"
        meta["failedSummaries"] = 0
        meta.pop("notice", None)
        meta["source"] = "Google News RSS (헤드라인 자동 수집) + 스냅샷 시드 뉴스"
        status["news:google"] = f"ok ({len(fresh)} fetched, {len(merged)} shown)"
        # 26차: 시그널 레이더 — 실측 특이점 지표에 최근 수집 뉴스를 키워드로 연결한다.
        # (뉴스 수집·매칭이 실패해도 일반 뉴스·기존 signal_news 를 잃지 않는다)
        try:
            try:
                extra = build_signal_news(session=session)
            except Exception as exc:
                extra = []
                status["news:signal:extra"] = f"fallback: {str(exc)[:100]}"
            block = build_signal_radar(data, list(merged) + list(fresh), extra, now=now)
            data["signal_news"] = block
            status["news:signal"] = f"ok ({len(block['items'])} signals, {block['newsCount']} matched news)"
        except Exception as exc:
            status["news:signal"] = f"fallback: {str(exc)[:120]}"
    except Exception as exc:
        data.setdefault("news_meta", {})["status"] = f"fallback: {str(exc)[:120]}"
        data["news_meta"]["fetchedAt"] = iso_utc(now)
        data["news_meta"]["fetchedAtLabel"] = kst_label(iso_utc(now))
        status["news:google"] = f"fallback: {str(exc)[:120]}"
    return status


def update_research(data: dict, session: requests.Session | None = None,
                    status: dict | None = None, now: datetime | None = None) -> dict:
    """6차 업그레이드: 산업·기업 리포트 피드(섹터별 Google News RSS)를 갱신한다.

    실패하면 기존 reports 를 그대로 두고 status·meta 에 fallback 만 남긴다.
    """
    status = status if status is not None else {}
    now = now or now_utc()
    meta = data.setdefault("reports_meta", {})
    meta.setdefault("sectors", REPORT_SECTORS)
    meta.setdefault("links", RESEARCH_LINKS)
    try:
        fresh = build_live_reports(session=session)
        merged = merge_reports(data.get("reports", []), fresh, now=now)
        data["reports"] = merged
        meta["fetchedAt"] = iso_utc(now)
        meta["fetchedAtLabel"] = kst_label(iso_utc(now))
        meta["status"] = "ok"
        meta["source"] = "Google News RSS (산업·섹터별 검색)"
        meta["sectors"] = REPORT_SECTORS
        meta["links"] = RESEARCH_LINKS
        meta["count"] = len(merged)
        status["research:reports"] = f"ok ({len(fresh)} fetched, {len(merged)} shown)"
    except Exception as exc:
        meta["status"] = f"fallback: {str(exc)[:120]}"
        meta["fetchedAt"] = iso_utc(now)
        status["research:reports"] = f"fallback: {str(exc)[:120]}"
    return status


def update_calendar(data: dict, session: requests.Session | None = None,
                    status: dict | None = None, now: datetime | None = None) -> dict:
    """경제 캘린더 자동 보강.

    - 연준 공식 FOMC 일정 페이지에서 회의·의사록 공개일을 읽어 빠진 일정을 추가한다.
    - BLS 공개 API 에서 CPI(전년·전월 대비)와 고용보고서(비농업 일자리·실업률) 실제값을 읽어
      이미 발표된 이벤트의 실제값을 채운다.
    실패하면 기존 캘린더를 그대로 두고 status 에 fallback 만 남긴다.
    """
    session = session or default_session()
    status = status if status is not None else {}
    now = now or now_utc()
    cal = data.setdefault("calendar", [])
    if not isinstance(cal, list):
        cal = []
        data["calendar"] = cal

    def _has_near(title_prefix: str, when: datetime, days: float = 1.5) -> bool:
        for e in cal:
            if not str(e.get("title", "")).startswith(title_prefix):
                continue
            t = parse_iso(e.get("at"))
            if t and abs((t - when).total_seconds()) <= days * 86400:
                return True
        return False

    added = 0
    try:
        meetings = fetch_fomc_calendar(session=session)
        for mt in meetings:
            decision = mt["decision"]
            if decision >= now - timedelta(days=30):
                # 같은 무렵(±2일)에 이미 FOMC 관련 일정이 있으면 중복·충돌을 피해 건너뛴다.
                if not _has_near("FOMC", decision, days=2.0):
                    d = decision.astimezone(NEW_YORK)
                    cal.append({
                        "id": f"fomc-auto-{d.strftime('%Y%m%d')}",
                        "title": "FOMC 금리 결정", "country": "미국", "agency": "연준",
                        "at": iso_utc(decision), "major": True,
                        "note": f"{mt['year']}년 {mt['month']}월 {mt['start']}~{mt['end']}일 회의",
                        "sourceName": "미 연준(Federal Reserve) FOMC 일정",
                        "sourceUrl": FOMC_CALENDAR_URL,
                        "actualText": None, "prevText": None, "marketMove": None,
                    })
                    added += 1
            minutes = mt.get("minutes")
            if minutes and now - timedelta(days=90) <= minutes <= now + timedelta(days=400):
                if not _has_near("FOMC 의사록", minutes, days=1.5):
                    d = minutes.astimezone(NEW_YORK)
                    cal.append({
                        "id": f"fomc-minutes-auto-{d.strftime('%Y%m%d')}",
                        "title": "FOMC 의사록 공개", "country": "미국", "agency": "연준",
                        "at": iso_utc(minutes), "major": True,
                        "note": f"{mt['month']}월 {mt['start']}~{mt['end']}일 회의 의사록",
                        "sourceName": "미 연준(Federal Reserve) FOMC 일정",
                        "sourceUrl": FOMC_CALENDAR_URL,
                        "actualText": None, "prevText": None, "marketMove": None,
                    })
                    added += 1
        status["calendar:fomc"] = f"ok ({len(meetings)} meetings, {added} added)"
    except Exception as exc:
        status["calendar:fomc"] = f"fallback: {str(exc)[:120]}"

    # BLS 공개 API 실제값 채우기 (CPI · 고용보고서)
    filled = 0
    try:
        cur_year = now.astimezone(NEW_YORK).year
        years = [cur_year - 1, cur_year]
        cpi = fetch_bls_series(BLS_SERIES["cpi"], years, session=session)
        pay = fetch_bls_series(BLS_SERIES["payrolls"], years, session=session)
        unemp = fetch_bls_series(BLS_SERIES["unemployment"], years, session=session)

        def _mk(y: int, m: int) -> str:
            return f"{y:04d}-{m:02d}"

        def _prev(y: int, m: int) -> str:
            return _mk(y - 1, 12) if m == 1 else _mk(y, m - 1)

        for ev in cal:
            if ev.get("actualText"):
                continue
            at = parse_iso(ev.get("at"))
            if not at or at > now:
                continue
            m = re.match(r"(\d{4})년\s*(\d{1,2})월분", str(ev.get("note") or ""))
            if not m:
                continue
            y, mo = int(m.group(1)), int(m.group(2))
            if y < min(years) or y > max(years):
                continue
            k = _mk(y, mo)
            title = str(ev.get("title") or "")
            if title == "미국 소비자물가(CPI)":
                cur = cpi.get(k)
                prev = cpi.get(_prev(y, mo))
                year_ago = cpi.get(_mk(y - 1, mo))
                if cur and prev and year_ago:
                    yoy = (cur / year_ago - 1.0) * 100.0
                    mom = (cur / prev - 1.0) * 100.0
                    ev["actualText"] = f"전년 대비 {yoy:+.1f}% · 전월 대비 {mom:+.1f}%"
                    ev["actualSource"] = "BLS CPI-U (계절조정 전)"
                    filled += 1
            elif title == "미국 고용보고서":
                cur = pay.get(k)
                prev = pay.get(_prev(y, mo))
                ur = unemp.get(k)
                if cur is not None and prev is not None and ur is not None:
                    ev["actualText"] = f"비농업 일자리 {cur - prev:+,.0f}천명 · 실업률 {ur:.1f}%"
                    ev["actualSource"] = "BLS 고용상황 보고서"
                    filled += 1
        status["calendar:bls"] = f"ok ({filled} actuals filled)"
    except Exception as exc:
        status["calendar:bls"] = f"fallback: {str(exc)[:120]}"

    # 날짜순 정렬 및 범위 메타 갱신
    cal.sort(key=lambda e: str(e.get("at") or ""))
    month_keys = []
    for e in cal:
        t = parse_iso(e.get("at"))
        if t:
            month_keys.append(t.astimezone(KST).strftime("%Y-%m"))
    if month_keys:
        meta = data.setdefault("calendar_meta", {})
        meta["rangeStart"] = min(month_keys)
        meta["rangeEnd"] = max(month_keys)
        meta["lastAutoUpdate"] = iso_utc(now)
        meta["guideTitle"] = (
            f"수록 {meta['rangeStart'].replace('-', '.')}~{meta['rangeEnd'].replace('-', '.')} · 예상치 미제공 ? 자세히"
        )
        meta["autoSources"] = "연준 FOMC 일정 · BLS 공개 API 실제값 (실패 시 기존 일정 유지)"
    return status


def run_update(data_path: str | Path = DEFAULT_DATA_PATH, session: requests.Session | None = None,
               now: datetime | None = None, skip_leaders: bool = False,
               skip_news: bool = False, skip_calendar: bool = False,
               skip_research: bool = False,
               sleep: float = 0.0, dry_run: bool = False,
               universe_path: str | Path | None = None) -> dict:
    """전체 갱신을 실행하고 JSON 파일에 저장한다. 요약 dict 를 반환."""
    data_path = Path(data_path)
    with open(data_path, "r", encoding="utf-8") as f:
        data = json.load(f)
    session = session or default_session()
    now = now or now_utc()
    today_kst = now.astimezone(KST).strftime("%Y-%m-%d")
    status: dict = {}
    universe_summary = None
    update_indicators(data, session=session, status=status, sleep=sleep)
    update_macro(data, session=session, status=status, sleep=sleep)
    update_margin_debt(data, session=session, status=status)
    update_overlay_liquidity(data, session=session, status=status, now=now)
    if not skip_leaders:
        update_leaders(data, session=session, status=status, sleep=sleep)
        update_fundamentals(data, session=session, status=status, sleep=sleep)
        # 시장 폭(breadth)이 새로 계산됐으므로 위험도·신호·경보를 다시 계산한다.
        data["risk"] = compute_risk(data, today=today_kst)
        # 23차: 종목 유니버스(검색·비교·포트폴리오·상세용 250~300종목)를 별도 파일로 갱신
        upath = Path(universe_path) if universe_path else data_path.parent / "universe.json"
        try:
            universe_summary = update_universe(data, upath, session=session, status=status,
                                               now=now, dry_run=dry_run)
        except Exception as exc:  # noqa: BLE001 - 유니버스 실패로 기존 갱신까지 잃지 않는다
            status["yahoo:universe"] = f"fallback: {str(exc)[:120]}"
            universe_summary = {"error": str(exc)[:200]}
    if not skip_calendar:
        update_calendar(data, session=session, status=status, now=now)
    if not skip_news:
        update_news(data, session=session, status=status, now=now)
    if not skip_research:
        update_research(data, session=session, status=status, now=now)
    data["updated_at"] = iso_utc(now)
    data["updated_at_kst"] = kst_label(iso_utc(now))
    data["market_status"] = market_status_label(now)
    data["update_status"] = {"updated_at": iso_utc(now), "sources": status}
    if not dry_run:
        tmp = data_path.with_suffix(data_path.suffix + ".tmp")
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
        tmp.replace(data_path)
    return {"updated_at": data["updated_at"], "sources": status,
            "score": (data.get("risk") or {}).get("score"),
            "stage": (data.get("risk") or {}).get("stage"),
            "universe": universe_summary}


def _load_dotenv(path: Path | None = None) -> None:
    """로컬 `.env`(있으면)의 KEY=VALUE 를 환경변수로 올린다. 이미 있는 환경변수는 덮지 않는다.

    API 키는 코드에 적지 않고 .env(gitignore) 또는 GitHub Actions secret 으로만 주입한다.
    """
    p = path or (ROOT / ".env")
    try:
        lines = p.read_text(encoding="utf-8").splitlines()
    except OSError:
        return
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip()
        v = v.strip().strip('"').strip("'")
        if k and k not in os.environ:
            os.environ[k] = v


def main(argv: list[str] | None = None) -> int:
    _load_dotenv()
    parser = argparse.ArgumentParser(description="시장지표 대시보드 데이터 갱신")
    parser.add_argument("--data", default=str(DEFAULT_DATA_PATH), help="market_data.json 경로")
    parser.add_argument("--skip-leaders", action="store_true", help="주도주 ETF/빅테크 갱신 건너뛰기")
    parser.add_argument("--skip-news", action="store_true", help="뉴스 갱신 건너뛰기")
    parser.add_argument("--skip-calendar", action="store_true", help="경제 캘린더 보강 건너뛰기")
    parser.add_argument("--skip-research", action="store_true", help="산업 리포트 피드 갱신 건너뛰기")
    parser.add_argument("--sleep", type=float, default=0.15, help="Yahoo 요청 간 대기(초)")
    parser.add_argument("--dry-run", action="store_true", help="파일을 쓰지 않고 결과만 출력")
    args = parser.parse_args(argv)
    t0 = time.time()
    summary = run_update(args.data, skip_leaders=args.skip_leaders, skip_news=args.skip_news,
                         skip_calendar=args.skip_calendar, skip_research=args.skip_research,
                         sleep=args.sleep, dry_run=args.dry_run)
    print(json.dumps({"summary": summary, "elapsed_sec": round(time.time() - t0, 1)},
                     ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
