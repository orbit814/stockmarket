(function () {
"use strict";

/* ==========================================================================
   마켓 펄스 (MARKET PULSE) — 26차 업그레이드 프론트엔드
   오르빗(ORBIT) 스타일 · 6개 메뉴: 오늘의 브리핑 / 섹터·종목 / 거시경제 / 리서치 / 캘린더 / 포트폴리오
   (데스크톱 상단 메뉴 = 모바일 하단 탭바 = 6개 축, 하위 뷰는 서브탭으로 전환)
   데이터: data/market_data.json (정적 JSON · GitHub Pages 호스팅)
   5차: 시그널 레이더 · 리스크-수익률 산점도 · 준실시간(자동 폴링·경과 시간·LIVE 보조 배지)
   6차: 종목별 재무분석 · 산업 리포트/전체 뉴스/13F/경제·실적 캘린더 탭 · 경보/신호/관계 차트/지표 표 복원
   11차: 5개 메뉴 통일 · 브리핑 컴팩트화(주도주 → 섹터·종목) · 거시경제 개편(전체 지표 요약 최상단)
   26차: 시장 국면(지금이 어느 시기인가) 게이지 · 시그널 레이더 뉴스 연동 특이점 지표 · 리서치/캘린더 메뉴 분리
   27차: '오늘의 시장' 개편(시장 폭 쉬운 한 줄 해설 스트립 + 뉴스 연동 특이점 지표 통합) · RSI(14) 중심 종목 시그널(0~100 바·구간 배지·필터·정렬) · 거시경제 핵심 지표 카드 표 위로
   ========================================================================== */

const WATCH_KEY = "market-dashboard:watch:v1";
const PORTFOLIO_KEY = "market-dashboard:portfolio:v1";
const LEGACY_WATCH_KEY_OLD = "market-dashboard:watch";
const COLORS = ["#4f46e5", "#e11d48", "#059669", "#d97706"];
const RET_KEYS = ["d1", "w1", "m1", "m3", "m6", "y1"];
const PERIOD_LABEL = { d1: "1일", w1: "1주", m1: "1개월", m3: "3개월", m6: "6개월", y1: "1년" };
const HEAT_SCALE = { d1: 3, w1: 7, m1: 12, m3: 22, m6: 35, y1: 60 };
const DAY_COUNT = { m1: 21, m3: 63, m6: 126, "1y": 252, "2y": 504 };
const TAB_KEYS = ["briefing", "sector", "macro", "research", "calendar", "portfolio"];
// 준실시간 보강: 정적 GitHub Pages 에서 가능한 최선의 UX
const DATA_URL = "./data/market_data.json";
const UNIVERSE_URL = "./data/universe.json"; // 23차: 검색·비교·포트폴리오·상세용 확충 종목(250~300) 비동기 로드
const LIVE_FX_URL = "https://open.er-api.com/v6/latest/USD";
const LIVE_CRYPTO_URL = "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum&vs_currencies=usd&include_24hr_change=true&include_last_updated_at=true";
const CRYPTO_PRIMARY_URLS = [
  "https://api.coinpaprika.com/v1/tickers/btc-bitcoin?quotes=USD",
  "https://api.coinpaprika.com/v1/tickers/eth-ethereum?quotes=USD",
];
const LIVE_TIMEOUT_MS = 3000;
const LIVE_REFRESH_MS = 120000;   // 환율·암호화폐 보조 피드 2분마다 (무료 API 호출 한도 보호)
const LIVE_BACKOFF_MS = 300000;   // 실시간 피드 실패(429 등) 시 5분간 재시도하지 않음
const DATA_POLL_MS = 180000;      // market_data.json 자동 폴링 3분마다
const AGO_TICK_MS = 15000;        // '몇 분 전 갱신' 카운터 갱신
const RADAR_VISIBLE_LIMIT = 8;
// 11차: 예전 7탭 주소(#tab-heatmap …)와 옛 하위 뷰 주소를 5개 메뉴 구조로 이어 준다.
const LEGACY_TABS = {
  home: ["briefing", "risk"], indicators: ["macro", "table"], leaders: ["sector", "heatmap"], stock: ["sector", "screener"],
  heatmap: ["sector", "heatmap"], screener: ["sector", "screener"], compare: ["sector", "compare"],
  research: ["research", "reports"], calendar: ["calendar", "month"], watch: ["portfolio", "watch"],
  "research-calendar": ["calendar", "month"], // 26차: 옛 캘린더 앵커 호환
};
const LEGACY_SUBS = {
  "briefing/movers": ["sector", "movers"],
  // 27차: 시그널 레이더 · 오늘의 시장 요약 → 오늘의 시장 하나로 통합 — 옛 주소(#tab-briefing/radar · #tab-briefing/summary)는 오늘의 시장으로 이어진다.
  "briefing/radar": ["briefing", "market"], "briefing/summary": ["briefing", "market"],
  // 26차: 리서치·일정 → 리서치 / 캘린더 메뉴 분리 — 옛 주소(#tab-research/calendar 등)는 캘린더 탭 월간 달력으로 이어진다.
  "research/calendar": ["calendar", "month"],
  // 25차: 히트맵 타일 그룹은 '주도주' 탭의 가로 막대 보드로 이동 — 옛 그룹 주소는 그 보드로 바로 연결한다
  "heatmap/all": ["sector", "heatmap"], "heatmap/us_sectors": ["sector", "movers", "us_sectors"],
  "heatmap/semis_tech": ["sector", "movers", "semis_tech"], "heatmap/kr": ["sector", "movers", "kr"],
  "screener/screener": ["sector", "screener"], "screener/scatter": ["sector", "scatter"],
  "compare/compare": ["sector", "compare"],
};
const RESEARCH_SECTORS = ["전체", "반도체", "AI", "2차전지", "바이오", "자동차", "금융", "거시"];
const NEWS_CATS = ["전체", "투자 대가", "연준·금리", "트럼프·정책", "빅테크·AI", "해외 중앙은행", "물가·고용", "에너지·원자재", "규제·보안", "실적", "테슬라·전기차", "지정학·시장", "생활·소비"];
const NEWS_ALIASES = {
  "빌 애크먼": "bill ackman pershing square", "워런 버핏": "warren buffett berkshire", "스탠리 드러켄밀러": "stanley druckenmiller",
  "레이 달리오": "ray dalio bridgewater", "하워드 막스": "howard marks oaktree", "마이클 버리": "michael burry scion",
  "칼 아이칸": "carl icahn", "데이비드 테퍼": "david tepper appaloosa", "댄 로브": "dan loeb third point",
  "캐시 우드": "cathie wood ark", "조지 소로스": "george soros", "피터 린치": "peter lynch",
};
const RESEARCH_LINKS_FALLBACK = [
  { name: "한경 컨센서스", url: "https://consensus.hankyung.com/" },
  { name: "네이버 금융 리서치", url: "https://finance.naver.com/research/" },
];
const CAL_ALIASES = {
  "금통위": ["기준금리", "금융통화위원회"], "cpi": ["소비자물가"], "소비자물가": ["cpi", "소비자물가동향"],
  "물가": ["소비자물가", "생산자물가", "pce", "cpi"], "fomc": ["금리결정", "의사록"], "연준": ["fomc"],
  "pce": ["개인소비지출"], "gdp": ["국내총생산"], "고용": ["고용보고서", "실업률", "구인"], "구인": ["jolts"],
};
let archiveMonths = [];

let DATA = null;
let UNIVERSE = [];
let BY_SYMBOL = {};
let HIST = {};
let IND_BY_ID = {};
let UNIVERSE_DATA = null;       // data/universe.json 원본(확충 종목 지표 + 최근 1년 일간 시세)
let UNIVERSE_LOAD_STATE = "idle"; // idle | loading | loaded | failed

const SUB_DEFAULT = { briefing: "risk", sector: "heatmap", macro: "table", research: "reports", calendar: "month", portfolio: "backtest" };
const RESEARCH_SUBS = { "research-reports": "reports", "research-news": "news", "research-gurus": "gurus", "research-calendar": "calendar" };

const state = {
  tab: "briefing",
  sub: { briefing: "risk", sector: "heatmap", macro: "table", research: "reports", calendar: "month", portfolio: "backtest" },
  moversPeriod: "d1",
  moversUniverse: "stock",
  // 25차: 주도주 가로 막대 보드 — 보드(섹터 그룹 3 + 비교 보드 3) · 지표(기간 수익률 / 고점 대비 하락률) · 기간
  leadBoard: "us_sectors",
  leadMetric: "ret",
  leadPeriod: "d1",
  leadSignal: "all", // 25차: 신호 필터 (all / high / up / down / deep)
  heatPeriod: "d1",
  heatDrill: null, // {groupKey, tileKey} — 주도주 막대에서 연 섹터 상세(드릴다운)도 같은 상태를 쓴다
  screener: { market: "all", kind: "all", rsi: "all", nearHigh: false, sortKey: "d1", sortDir: "desc", view: "table", query: "" },
  compare: { period: "1y", symbols: [], query: "", autoFilled: false },
  macroPeriod: "1y",
  quadPeriod: "1y", // 15차: 4사분면 궤적 표시 기간 (3m / 6m / 1y)
  overlay: { index: "spx", indicator: "vix", period: "10y", range: null }, // 18차: 증시 지수 × 핵심 지표 겹쳐보기 선택 · 19차: range = 확대 구간 {sT,eT}(일 수)
  rotMarket: "US", // 16차: 섹터 로테이션(RRG) 시장 (US / KR)
  rotTail: "none", // 17차: RRG 꼬리 기간 — 기본은 없음(점·라벨만 깔끔하게) · 4w / 8w / 12w
  rotSnap: "now", // 17차: RRG 시점 스냅샷 — now(지금·기본) / 4w / 8w / 12w 전
  rotFocus: null, // 16차: RRG에서 궤적을 강조할 섹터 key
  rotTimeline: "1y", // 16차: 바통 터치 타임라인 기간 (6m / 1y)
  detail: { symbol: null, range: "2y", showMA: true, flowBasis: "annual", flowDate: null, finMetric: "income" },
  portfolio: { period: "1y", query: "" },
  radar: { tab: "nearHigh", expanded: false },
  signalMore: false, // 26차: 시그널 레이더 — 뉴스 연동 특이점 지표 더 보기
  rsiSignal: { filter: "all", sort: "desc", expanded: false }, // 27차: RSI(14) 종목 시그널 필터·정렬·전체 펼침
  scatterMarket: "all",
  research: {
    reportSector: "전체",
    newsMode: "latest", newsCat: "전체", newsQuery: "", archiveMonth: "",
    calView: "month", calCat: "all", calWeek: "", // 25차: 캘린더 보기(주간 보드·월간 달력·목록·2027 금리 결정) · 카테고리 필터 · 주간 시작일
    calMonth: "", calSelected: "", calCountry: "전체", calMajor: false, calQuery: "",
  },
};

// 준실시간 보조 피드 상태 (실패 시 null 로 두고 market_data.json 값 폴백)
// fx = open.er-api.com 일간 기준환율(매일 00:00 UTC 고시) · btc/eth = CoinGecko 실시간(예비 CoinPaprika)
const live = { fx: null, fxAt: null, fxAsOf: null, btc: null, eth: null, cryptoAt: null, cryptoAsOf: null, cryptoSource: null, loadedAt: null, fxRetryAt: 0, cryptoRetryAt: 0 };
let goldenCache = null;
let leadDdCache = {}; // 25차: 고점 대비 하락률(최근 252거래일 최고 종가 대비) 캐시 — buildUniverse 에서 초기화
let LEAD_REG = {}; // 25차: 주도주 가로 막대 행 레지스트리 (data-lead-id → 행 모델)

let watchlist = { indicators: [], symbols: [] };
let portfolio = []; // [{symbol, weight}]

/* ------------------------------ 공통 유틸 ------------------------------ */
function $(s, r) { return (r || document).querySelector(s); }
function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
function esc(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function isNum(v) { return typeof v === "number" && isFinite(v); }
function safeNum(v) { const n = Number(v); return isFinite(n) ? n : null; }
function fmtPct(v, d) {
  if (!isNum(v)) return "—";
  const digits = d == null ? 1 : d;
  const eps = 0.5 * Math.pow(10, -digits);
  const x = Math.abs(v) < eps ? 0 : v;
  return (x > 0 ? "+" : "") + Number(x).toFixed(digits) + "%";
}
function pctCls(v) { return !isNum(v) || Math.abs(v) < 0.0001 ? "flat" : (v > 0 ? "up" : "down"); }
function fmtNum(v, d) {
  if (!isNum(v)) return "—";
  return Number(v).toLocaleString("ko-KR", { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 });
}
function priceTxt(v, currency) {
  if (!isNum(v)) return "—";
  if (currency === "KRW") return fmtNum(v, 0) + "원";
  const dec = Math.abs(v) < 10 ? 3 : 2;
  return "$" + Number(v).toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec });
}
function capTxt(v) {
  if (!isNum(v)) return "—";
  if (v >= 1e12) return (v / 1e12).toFixed(2) + "조 달러";
  if (v >= 1e9) return (v / 1e9).toFixed(0) + "억 달러";
  return "$" + fmtNum(v, 0);
}
function kst(iso) {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "—";
    const parts = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d);
    const m = {}; parts.forEach(p => { m[p.type] = p.value; });
    return m.month + "/" + m.day + " " + m.hour + ":" + m.minute;
  } catch (e) { return iso; }
}
function kstFull(iso) {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "—";
    return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(d) + " KST";
  } catch (e) { return iso; }
}
function shortDate(d) {
  if (!d) return "";
  const s = String(d);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(5, 7) + "/" + s.slice(8, 10);
  return s;
}
function norm(s) { return String(s || "").toLowerCase().replace(/[\s\-_·.,'’"()[\]·:：!?]+/g, ""); }
function displaySym(sym) { return String(sym || "").replace(/\.(KS|KQ)$/i, ""); }
function toast(msg) {
  const root = $("#toast-root");
  if (!root) return;
  const el = document.createElement("div");
  el.className = "toast"; el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => { try { root.removeChild(el); } catch (e) {} }, 2200);
}

/* ------------------------------ 🦊 펄스 폭스(Pulse Fox) 마스코트 ------------------------------ */
// 7차 업그레이드: 시그니처 캐릭터. mood(표정) × season(시즌 코스튬) 플랫 벡터 SVG.
const FOX_SEASONS = ["auto", "santa", "newyear", "spring", "summer", "autumn"];
const FOX_SEASON_NAME = { santa: "산타 모자", newyear: "복주머니 방한모", spring: "벚꽃 핀", summer: "선글라스", autumn: "가을 스카프" };
const FOX_MOOD_NAME = { normal: "똑똑한 미소", dizzy: "어지럼", happy: "반달 눈 미소", cool: "쿨한 미소" };
const FOX_SEASON_MONTHS = ["autumn", "newyear", "spring", "spring", "spring", "summer", "summer", "summer", "autumn", "autumn", "autumn", "santa"]; // 1~12월
function monthSeason(month) {
  const m = month || (new Date().getMonth() + 1);
  return FOX_SEASON_MONTHS[Math.max(1, Math.min(12, m)) - 1] || "autumn";
}
// 15차: 시즌 미리보기 선택기를 없애고 달에 맞는 코스튬만 자동으로 입힌다.
function resolvedFoxSeason(season) {
  return FOX_SEASON_NAME[season] ? season : monthSeason();
}

function foxFlower(cx, cy, r) {
  let out = "";
  for (let i = 0; i < 5; i++) {
    const a = (-90 + i * 72) * Math.PI / 180;
    out += '<circle cx="' + (cx + Math.cos(a) * r).toFixed(1) + '" cy="' + (cy + Math.sin(a) * r).toFixed(1) + '" r="' + (r * 0.82).toFixed(1) + '" fill="#f9a8d4"/>';
  }
  out += '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r * 0.55).toFixed(1) + '" fill="#fde047"/>';
  return out;
}

function foxInner(mood, season) {
  mood = FOX_MOOD_NAME[mood] ? mood : "normal";
  season = resolvedFoxSeason(season);
  const scarf = {
    santa: ["#dc2626", "#fecaca", "#991b1b"],
    newyear: ["#1d4ed8", "#bfdbfe", "#1e3a8a"],
    spring: ["#ec4899", "#fbcfe8", "#be185d"],
    summer: ["#0ea5e9", "#bae6fd", "#0369a1"],
    autumn: ["#b45309", "#fcd34d", "#92400e"],
  }[season] || ["#b45309", "#fcd34d", "#92400e"];
  const shades = mood === "cool" || (season === "summer" && mood === "normal");
  const headShades = season === "summer" && (mood === "dizzy" || mood === "happy");
  let s = "";
  // 귀(뒤) + 안쪽 귀 + 짙은 귀끝
  s += '<path d="M17 40 L11 11 L40 22 Z" fill="#fb923c" stroke="#fb923c" stroke-width="5" stroke-linejoin="round"/>';
  s += '<path d="M83 40 L89 11 L60 22 Z" fill="#fb923c" stroke="#fb923c" stroke-width="5" stroke-linejoin="round"/>';
  s += '<path d="M18.5 35 L14.5 16 L33 22.5 Z" fill="#fecdd3"/>';
  s += '<path d="M81.5 35 L85.5 16 L67 22.5 Z" fill="#fecdd3"/>';
  s += '<path d="M11 11 L19 19.5 L12.5 21.5 Z" fill="#7c2d12"/>';
  s += '<path d="M89 11 L81 19.5 L87.5 21.5 Z" fill="#7c2d12"/>';
  // 얼굴 + 흰 볼·주둥이 + 이마 털
  s += '<path d="M50 19 C73 19 88 35 87 53 C86 72 70 85 50 85 C30 85 14 72 13 53 C12 35 27 19 50 19 Z" fill="#fb923c"/>';
  s += '<path d="M50 41 C63 41 77 51 76 63 C75 75 63 84 50 84 C37 84 25 75 24 63 C23 51 37 41 50 41 Z" fill="#fff7ed"/>';
  s += '<path d="M50 19 L45 30 L50 27.5 L55 30 Z" fill="#fff7ed" opacity=".9"/>';
  // 볼터치
  if (mood !== "dizzy") {
    s += '<ellipse cx="23" cy="62" rx="5" ry="3" fill="#fca5a5" opacity=".55"/>';
    s += '<ellipse cx="77" cy="62" rx="5" ry="3" fill="#fca5a5" opacity=".55"/>';
  }
  // 눈 · 안경 · 선글라스
  if (shades) {
    s += '<rect x="23" y="42" width="24" height="14" rx="6" fill="#0f172a"/>';
    s += '<rect x="53" y="42" width="24" height="14" rx="6" fill="#0f172a"/>';
    s += '<path d="M47 48 H53" stroke="#0f172a" stroke-width="3"/>';
    s += '<path d="M23 47 L16 44 M77 47 L84 44" stroke="#0f172a" stroke-width="2.6" stroke-linecap="round"/>';
    s += '<path d="M28 46 L36 46 M58 46 L66 46" stroke="#fff" stroke-width="2" opacity=".75" stroke-linecap="round"/>';
    if (mood === "cool") s += '<path d="M52 69 L54 74 L55.5 69 Z" fill="#fff"/>';
  } else {
    if (mood === "dizzy") {
      s += '<path d="M31 43 L41 53 M41 43 L31 53 M59 43 L69 53 M69 43 L59 53" stroke="#2b1a10" stroke-width="2.8" stroke-linecap="round" fill="none"/>';
    } else if (mood === "happy") {
      s += '<path d="M30 51 Q36 43 42 51 M58 51 Q64 43 70 51" stroke="#2b1a10" stroke-width="2.8" stroke-linecap="round" fill="none"/>';
    } else {
      s += '<ellipse cx="36" cy="48" rx="4.6" ry="5.4" fill="#2b1a10"/><circle cx="37.6" cy="46" r="1.6" fill="#fff"/>';
      s += '<ellipse cx="64" cy="48" rx="4.6" ry="5.4" fill="#2b1a10"/><circle cx="65.6" cy="46" r="1.6" fill="#fff"/>';
    }
    // 시그니처 둥근 안경
    s += '<g fill="rgba(255,255,255,.28)" stroke="#4f46e5" stroke-width="2.2"><circle cx="36" cy="48" r="10.5"/><circle cx="64" cy="48" r="10.5"/></g>';
    s += '<path d="M46.5 47 Q50 44.5 53.5 47 M25.5 48 L17 45 M74.5 48 L83 45" stroke="#4f46e5" stroke-width="2.2" fill="none" stroke-linecap="round"/>';
  }
  // 코 + 입
  s += '<path d="M50 58.5 C53 58.5 54.5 60.5 54.5 62 C54.5 64 52.5 65.5 50 65.5 C47.5 65.5 45.5 64 45.5 62 C45.5 60.5 47 58.5 50 58.5 Z" fill="#3b2314"/>';
  if (mood === "happy") {
    s += '<path d="M42 66 Q50 76 58 66 Q50 69.5 42 66 Z" fill="#7c2d12"/><path d="M47 70 Q50 73.5 53 70" fill="#fb7185"/>';
  } else if (mood === "dizzy") {
    s += '<path d="M43 69 Q46.5 65.5 50 69 Q53.5 72.5 57 69" stroke="#3b2314" stroke-width="2" fill="none" stroke-linecap="round"/>';
    s += '<path d="M80 26 C85 33 87 38 83 42 C79 46 73 41 75 35 Z" fill="#38bdf8"/><circle cx="79.5" cy="36" r="1.5" fill="#e0f2fe"/>';
    s += '<path d="M90 40 C92.5 43.5 93.5 46 91.5 48 C89.5 50 86.5 47.5 87.5 44 Z" fill="#7dd3fc"/>';
  } else if (mood === "cool" || shades) {
    s += '<path d="M44 67.5 Q50 72 57 66.5" stroke="#3b2314" stroke-width="2" fill="none" stroke-linecap="round"/>';
  } else {
    s += '<path d="M50 65.5 Q46.5 70 43 67.5 M50 65.5 Q53.5 70 57 67.5" stroke="#3b2314" stroke-width="2" fill="none" stroke-linecap="round"/>';
  }
  // 머플러 (시즌 색)
  s += '<path d="M20 78 Q50 93 80 78 L80 85 Q50 100 20 85 Z" fill="' + scarf[0] + '"/>';
  s += '<path d="M24 83 Q50 96 76 83" stroke="' + scarf[1] + '" stroke-width="2.2" fill="none" opacity=".9"/>';
  s += '<path d="M66 84 L75 98 L63 96 Z" fill="' + scarf[2] + '"/>';
  // 시즌 코스튬
  if (season === "santa") {
    s += '<path d="M24 31 C28 8 52 0 72 8 C64 11 56 14 48 16 C40 19 34 25 34 33 Z" fill="#dc2626"/>';
    s += '<path d="M22 31 Q50 21 80 27 Q83 33 79 36 Q50 29 24 37 Q20 34 22 31 Z" fill="#ffffff"/>';
    s += '<circle cx="74" cy="9" r="6.5" fill="#ffffff"/>';
  } else if (season === "newyear") {
    s += '<path d="M23 31 C25 10 44 5 50 5 C56 5 75 10 77 31 Q50 24 23 31 Z" fill="#1e3a8a"/>';
    s += '<path d="M21 30 Q50 20 79 30 Q80 36 76 38 Q50 29 24 38 Q20 36 21 30 Z" fill="#ffffff"/>';
    s += '<path d="M22 33 Q15 48 22 60 L31 50 Q27 42 28 35 Z" fill="#1e3a8a"/>';
    s += '<path d="M78 33 Q85 48 78 60 L69 50 Q73 42 72 35 Z" fill="#1e3a8a"/>';
    s += '<circle cx="22" cy="62" r="3.4" fill="#e11d48"/><circle cx="78" cy="62" r="3.4" fill="#e11d48"/>';
    s += '<path d="M50 5 L46 15 L50 13 L54 15 Z" fill="#e11d48"/>';
    // 복주머니 액세서리
    s += '<g transform="translate(73 77)"><path d="M1 5 C6 -1 14 0 16 7 C18 14 13 20 7 20 C1 20 -3 14 -1 8 Z" fill="#e11d48"/><path d="M2 7 Q8 10 14 6" stroke="#facc15" stroke-width="2" fill="none"/><circle cx="8" cy="14.5" r="2.4" fill="#fde047"/></g>';
  } else if (season === "spring") {
    s += foxFlower(27, 23, 4.4) + foxFlower(43, 12, 5) + foxFlower(62, 13, 4.4) + foxFlower(74, 23, 3.6);
  } else if (season === "autumn") {
    // 가을 단풍잎 포인트
    s += '<g class="fox-leaf" transform="translate(78 16) rotate(16)"><path d="M0 -9 L3 -4 L8 -5 L5 0 L9 4 L3 3 L0 9 L-3 3 L-9 4 L-5 0 L-8 -5 L-3 -4 Z" fill="#dc2626"/><path d="M0 2 L0 8" stroke="#7c2d12" stroke-width="1.5" stroke-linecap="round"/></g>';
  }
  // 여름에 어지럼·반달 눈 표정일 때는 선글라스를 머리 위에 올려둔다 (표정 유지)
  if (headShades) {
    s += '<g class="fox-head-shades" transform="translate(50 17)"><rect x="-16" y="-5" width="14" height="9" rx="4" fill="#0f172a"/><rect x="2" y="-5" width="14" height="9" rx="4" fill="#0f172a"/><path d="M-2 -1 H2" stroke="#0f172a" stroke-width="2.5"/><path d="M-12 -3 L-8 -3 M6 -3 L10 -3" stroke="#fff" stroke-width="1.6" opacity=".7" stroke-linecap="round"/></g>';
  }
  return s;
}

function foxSvg(mood, season, size) {
  const sz = size || 44;
  const moodKey = FOX_MOOD_NAME[mood] ? mood : "normal";
  const seasonKey = resolvedFoxSeason(season);
  const label = "펄스 폭스(" + FOX_MOOD_NAME[moodKey] + " · " + FOX_SEASON_NAME[seasonKey] + ")";
  return '<svg class="fox-svg fox-' + moodKey + '" viewBox="0 0 100 100" width="' + sz + '" height="' + sz + '" role="img" aria-label="' + esc(label) + '">' + foxInner(moodKey, seasonKey) + "</svg>";
}

function syncFoxBrand() {
  const el = $("#brand-fox");
  if (el) el.innerHTML = foxSvg("normal", undefined, 30);
}

/* ------------------------------ 로컬 저장 ------------------------------ */
function loadWatch() {
  try {
    let raw = localStorage.getItem(WATCH_KEY);
    if (!raw) raw = localStorage.getItem(LEGACY_WATCH_KEY_OLD);
    const w = JSON.parse(raw || "{}");
    return { indicators: Array.isArray(w.indicators) ? w.indicators : [], symbols: Array.isArray(w.symbols) ? w.symbols.filter(Boolean) : [] };
  } catch (e) { return { indicators: [], symbols: [] }; }
}
function saveWatch() { try { localStorage.setItem(WATCH_KEY, JSON.stringify(watchlist)); } catch (e) {} }
function isWatched(sym) { return watchlist.symbols.indexOf(sym) >= 0; }
function toggleWatch(sym) {
  const i = watchlist.symbols.indexOf(sym);
  if (i >= 0) { watchlist.symbols.splice(i, 1); toast("관심종목에서 뺐어요"); }
  else { watchlist.symbols.push(sym); toast("관심종목에 추가했어요"); }
  saveWatch();
  syncWatchButtons(sym);
  if (state.tab === "portfolio") renderPortfolio();
  if (state.detail.symbol === sym) renderDetailModal();
}
function syncWatchButtons(sym) {
  const on = isWatched(sym);
  $$('[data-action="toggle-watch"]').forEach(b => {
    if (b.getAttribute("data-sym") !== sym) return;
    b.classList.toggle("on", on);
    const label = b.getAttribute("data-watch-label") === "star" ? null : (on ? "★ 관심 해제" : "☆ 관심 추가");
    if (label) b.textContent = label;
    if (b.getAttribute("data-watch-label") === "star") b.textContent = on ? "★" : "☆";
    b.setAttribute("aria-pressed", on ? "true" : "false");
  });
}
function loadPortfolio() {
  try {
    const arr = JSON.parse(localStorage.getItem(PORTFOLIO_KEY) || "[]");
    if (!Array.isArray(arr)) return [];
    return arr.filter(r => r && typeof r.symbol === "string").map(r => ({ symbol: r.symbol, weight: isNum(Number(r.weight)) ? Number(r.weight) : 10 }));
  } catch (e) { return []; }
}
function savePortfolio() { try { localStorage.setItem(PORTFOLIO_KEY, JSON.stringify(portfolio)); } catch (e) {} }

/* ------------------------------ 데이터 · 유니버스 ------------------------------ */
function buildUniverse() {
  const L = (DATA && DATA.leaders) || {};
  const out = [];
  (L.mega || []).forEach(m => out.push(Object.assign({}, m, {
    kind: "stock", market: m.market || "US", currency: m.currency || "USD",
    name: m.name || m.symbol, sector: m.sector || "주식",
  })));
  (L.etfs || []).forEach(e => out.push(Object.assign({}, e, {
    kind: "etf", market: e.market || "US", currency: e.currency || "USD",
    name: e.theme || e.symbol, sector: e.group || "ETF",
  })));
  (L.kr || []).forEach(k => out.push(Object.assign({}, k, {
    kind: k.kind || "stock", market: "KR", currency: "KRW",
    name: k.name || k.theme || k.symbol, sector: k.sector || k.group || "국내",
  })));
  // 23차: data/universe.json 이 로드됐으면 기존 90종목에 없는 확충 종목을 합친다(기존 종목은 leaders 의 상세 데이터 유지).
  if (UNIVERSE_DATA && Array.isArray(UNIVERSE_DATA.items)) {
    const have = {};
    out.forEach(it => { have[it.symbol] = true; });
    UNIVERSE_DATA.items.forEach(u => {
      if (!u || !u.symbol || have[u.symbol]) return;
      have[u.symbol] = true;
      out.push(Object.assign({}, u, {
        kind: u.kind || "stock", market: u.market === "KR" ? "KR" : "US",
        currency: u.currency || (u.market === "KR" ? "KRW" : "USD"),
        name: u.name || u.theme || u.symbol,
        sector: u.sector || u.group || (u.kind === "etf" ? "ETF" : "주식"),
        universeOnly: true,
      }));
    });
  }
  UNIVERSE = out;
  BY_SYMBOL = {};
  out.forEach(it => { BY_SYMBOL[it.symbol] = it; });
  HIST = Object.assign({}, (DATA && DATA.history) || {});
  hydrateUniverseHistory();
  IND_BY_ID = {};
  ((DATA && DATA.indicators) || []).forEach(i => { IND_BY_ID[i.id] = i; });
  goldenCache = null;
  rotCache = {}; // 16차: 로테이션 합성지수·RRG 캐시 초기화
  leadDdCache = {}; // 25차: 고점 대비 하락률 캐시 초기화
}

/* ------------------------------ 23차: 전체 종목 유니버스 ------------------------------ */
function universeCounts() {
  const c = { total: UNIVERSE.length, KR: 0, US: 0, stock: 0, etf: 0 };
  UNIVERSE.forEach(it => {
    if (it.market === "KR") c.KR++; else if (it.market === "US") c.US++;
    if (it.kind === "etf") c.etf++; else c.stock++;
  });
  return c;
}
function leaderSymbols() {
  const L = (DATA && DATA.leaders) || {};
  const set = {};
  (L.mega || []).forEach(m => { if (m && m.symbol) set[m.symbol] = true; });
  (L.etfs || []).forEach(e => { if (e && e.symbol) set[e.symbol] = true; });
  (L.kr || []).forEach(k => { if (k && k.symbol) set[k.symbol] = true; });
  return set;
}
function isoWeekKey(dateStr) {
  const t = new Date(dateStr + "T00:00:00Z");
  if (isNaN(t.getTime())) return dateStr;
  const day = (t.getUTCDay() + 6) % 7; // 월요일 시작
  t.setUTCDate(t.getUTCDate() - day);
  return t.toISOString().slice(0, 10);
}
function hydrateUniverseHistory() {
  // 확충 종목은 DATA.history(주간)가 없으므로 일간 종가에서 주간 종가를 만들어 관심종목 미니 차트를 채운다.
  const daily = (DATA && DATA.daily) || {};
  UNIVERSE.forEach(it => {
    if (!it.universeOnly || HIST[it.symbol]) return;
    const mkt = it.market === "KR" ? "KR" : "US";
    const dates = ((daily.dates || {})[mkt]) || [];
    const closes = ((daily.closes || {})[it.symbol]) || [];
    const d = [], c = [];
    let lastWeek = null, lastClose = null, lastDate = null;
    for (let i = 0; i < dates.length; i++) {
      if (!isNum(closes[i])) continue;
      const wk = isoWeekKey(dates[i]);
      if (wk !== lastWeek && lastClose != null) { d.push(lastDate); c.push(lastClose); lastClose = null; }
      lastWeek = wk; lastClose = closes[i]; lastDate = dates[i];
    }
    if (lastClose != null) { d.push(lastDate); c.push(lastClose); }
    if (c.length) HIST[it.symbol] = { d: d, c: c };
  });
}
function mergeUniverseDaily(payload) {
  if (!DATA || !payload) return;
  const ud = payload.daily || {};
  const daily = DATA.daily || (DATA.daily = { dates: { US: [], KR: [] }, closes: {}, volumes: {} });
  const leaders = leaderSymbols();
  ["US", "KR"].forEach(mkt => {
    const uDates = ((ud.dates || {})[mkt]) || [];
    if (!uDates.length) return;
    const oldDates = ((daily.dates || {})[mkt]) || [];
    const oldIdx = {};
    oldDates.forEach((d, i) => { oldIdx[d] = i; });
    const dates = oldDates.slice();
    let changed = false;
    uDates.forEach(d => { if (!(d in oldIdx)) { dates.push(d); changed = true; } });
    if (changed) {
      dates.sort();
      ["closes", "volumes"].forEach(kind => {
        const map = daily[kind] || {};
        Object.keys(map).forEach(sym => {
          const arr = map[sym];
          if (!Array.isArray(arr) || arr.length !== oldDates.length) return;
          const m = {};
          oldDates.forEach((d, i) => { m[d] = arr[i]; });
          map[sym] = dates.map(d => (d in m ? m[d] : null));
        });
      });
    }
    daily.dates = daily.dates || {};
    daily.dates[mkt] = dates;
    const idx = {};
    dates.forEach((d, i) => { idx[d] = i; });
    const closes = daily.closes || (daily.closes = {});
    const volumes = daily.volumes || (daily.volumes = {});
    const fill = (uMap, target) => {
      Object.keys(uMap || {}).forEach(sym => {
        const symMarket = String(sym).endsWith(".KS") || String(sym).endsWith(".KQ") ? "KR" : "US";
        if (symMarket !== mkt) return;
        if (leaders[sym]) return; // 기존 90종목은 market_data.json 의 2년 일간 데이터 유지
        const uArr = uMap[sym] || [];
        const arr = new Array(dates.length).fill(null);
        uDates.forEach((d, j) => { const i = idx[d]; if (i != null && isNum(uArr[j])) arr[i] = uArr[j]; });
        target[sym] = arr;
      });
    };
    fill(ud.closes, closes);
    fill(ud.volumes, volumes);
  });
}
function applyUniverseData(payload) {
  if (!payload || !Array.isArray(payload.items)) return false;
  UNIVERSE_DATA = payload;
  UNIVERSE_LOAD_STATE = "loaded";
  mergeUniverseDaily(payload);
  if (DATA) buildUniverse();
  return true;
}
function IND(id) { return IND_BY_ID[id] || null; }
function seriesById(id) { return ((DATA && DATA.series) || {})[id] || []; }
function sliceSeries(series, period) {
  const n = { "3m": 63, "6m": 126, "1y": 252, "2y": 504, "3y": 99999 }[period] || 252;
  const arr = series || [];
  return arr.slice(-n);
}
function universeByMarket(market) {
  if (market === "US") return UNIVERSE.filter(x => x.market === "US");
  if (market === "KR") return UNIVERSE.filter(x => x.market === "KR");
  return UNIVERSE.slice();
}
function stockName(item) { return item ? (item.name || item.theme || item.symbol) : ""; }

/* ------------------------------ 차트 헬퍼 ------------------------------ */
function sparkSvg(values, opts) {
  opts = opts || {};
  const w = opts.w || 120, h = opts.h || 36, pad = 2;
  const vals = (values || []).map(Number).filter(isFinite);
  if (vals.length < 2) return "";
  const min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
  const span = (max - min) || Math.abs(max) || 1;
  const pts = vals.map((v, i) => [
    pad + (i / (vals.length - 1)) * (w - 2 * pad),
    h - pad - ((v - min) / span) * (h - 2 * pad),
  ]);
  const line = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
  const color = opts.color || (vals[vals.length - 1] >= vals[0] ? "#dc2626" : "#2563eb");
  let area = "";
  if (opts.area) {
    const last = pts[pts.length - 1], first = pts[0];
    area = '<path d="' + line + " L " + last[0].toFixed(1) + " " + (h - pad) + " L " + first[0].toFixed(1) + " " + (h - pad) + ' Z" fill="' + color + '" opacity=".12"/>';
  }
  return '<svg viewBox="0 0 ' + w + " " + h + '" preserveAspectRatio="none" aria-hidden="true">' + area +
    '<path d="' + line + '" fill="none" stroke="' + color + '" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>';
}

let chartWatermarkSeq = 0;
function findFoxMarkers(pts, cfg) {
  // 임계값을 넘은 고점(≥high)/저점(≤low) 중 가장 두드러진 지점을 골라 펄스 폭스 마커로 표시한다.
  const n = (pts || []).length;
  if (!n || !cfg) return [];
  const limit = cfg.maxEach || 2;
  const win = Math.max(2, Math.round(n / 36));
  const highs = [], lows = [];
  for (let i = 0; i < n; i++) {
    const v = pts[i].v;
    const lo = Math.max(0, i - win), hi = Math.min(n - 1, i + win);
    if (cfg.high != null && v >= cfg.high) {
      let peak = true;
      for (let j = lo; j <= hi; j++) { if (pts[j].v > v) { peak = false; break; } }
      if (peak && (i === n - 1 || pts[i + 1].v <= v)) highs.push(i);
    }
    if (cfg.low != null && v <= cfg.low) {
      let trough = true;
      for (let j = lo; j <= hi; j++) { if (pts[j].v < v) { trough = false; break; } }
      if (trough && (i === n - 1 || pts[i + 1].v >= v)) lows.push(i);
    }
  }
  const pick = (arr, cmp) => arr.slice().sort(cmp).slice(0, limit).sort((a, b) => a - b);
  const topHigh = pick(highs, (a, b) => pts[b].v - pts[a].v);
  const topLow = pick(lows, (a, b) => pts[a].v - pts[b].v);
  return topHigh.map(i => ({ i: i, mood: cfg.highMood || "dizzy" }))
    .concat(topLow.map(i => ({ i: i, mood: cfg.lowMood || "happy" })));
}

/* ------------------------------ 25차: 공통 워터마크 (Market Pulse) ------------------------------ */
// 모든 주요 차트(SVG)·비교 표 컨테이너에 은은한 출처 워터마크 — opacity 0.07 · pointer-events:none · user-select:none
// 숫자·툴팁·축 라벨 위에 지나가더라도 읽기를 해치지 않는 농도로만 깐다.
const WM_TEXT = "Market Pulse";
const WM_URL = "orbit814.github.io/stockmarket";
function wmSvgLayer(W, H, opts) {
  opts = opts || {};
  const padL = opts.padL || 0, padR = opts.padR || 0, padT = opts.padT || 0, padB = opts.padB || 0;
  const right = W - padR, top = padT, bottom = H - padB;
  const pw = right - (padL || 0), ph = bottom - top;
  const corner = !!opts.corner;
  const fs = corner ? Math.max(11, Math.min(20, Math.round(pw * 0.024))) : Math.max(10, Math.min(48, Math.round(Math.min(pw, ph) * (opts.scale || 0.11))));
  const ufs = Math.max(7.2, Math.round(Math.min(11, fs * 0.42) * 10) / 10);
  const cx = opts.x != null ? opts.x : ((padL || 0) + right) / 2;
  const cy = opts.y != null ? opts.y : (top + bottom) / 2;
  const wmStyle = 'style="pointer-events:none;user-select:none"';
  let out = '<g class="wm-layer" aria-hidden="true" pointer-events="none" ' + wmStyle + '>';
  if (corner) {
    out += '<text class="wm-word" x="' + (right - 4) + '" y="' + (top + fs + 2) + '" text-anchor="end" font-family="Pretendard, Arial, sans-serif" font-weight="800" font-size="' + fs + '" letter-spacing="0.3" fill="#0f172a" opacity="0.07" ' + wmStyle + '>' + WM_TEXT + '</text>';
    out += '<text class="wm-url" x="' + (right - 4) + '" y="' + (top + fs + 2 + ufs + 3) + '" text-anchor="end" font-family="Pretendard, Arial, sans-serif" font-weight="800" font-size="' + ufs + '" fill="#0f172a" opacity="0.07" ' + wmStyle + '>' + WM_URL + '</text>';
  } else {
    out += '<text class="wm-word" x="' + cx + '" y="' + (cy + fs * 0.36).toFixed(1) + '" text-anchor="middle" font-family="Pretendard, Arial, sans-serif" font-weight="800" font-size="' + fs + '" letter-spacing="0.4" fill="#0f172a" opacity="0.07" ' + wmStyle + '>' + WM_TEXT + '</text>';
    if (opts.url === "tr") out += '<text class="wm-url" x="' + (right - 3) + '" y="' + (top + ufs + 4).toFixed(1) + '" text-anchor="end" font-family="Pretendard, Arial, sans-serif" font-weight="800" font-size="' + ufs + '" fill="#0f172a" opacity="0.07" ' + wmStyle + '>' + WM_URL + '</text>';
    else out += '<text class="wm-url" x="' + (right - 3) + '" y="' + (bottom - 4).toFixed(1) + '" text-anchor="end" font-family="Pretendard, Arial, sans-serif" font-weight="800" font-size="' + ufs + '" fill="#0f172a" opacity="0.07" ' + wmStyle + '>' + WM_URL + '</text>';
  }
  out += "</g>";
  return out;
}

function lineChartSvg(lines, opts) {
  opts = opts || {};
  const W = 820, H = opts.height || 236, padL = 50, padR = 14, padT = 14, padB = 26;
  const active = (lines || []).map(l => Object.assign({}, l, {
    pts: (l.values || []).filter(p => p && p.v != null && isFinite(Number(p.v))).map(p => ({ d: p.d, v: Number(p.v) })),
  })).filter(l => l.pts.length >= 2);
  if (!active.length) return '<div class="chart-empty">차트를 그릴 데이터가 부족합니다.</div>';
  let min = Infinity, max = -Infinity;
  active.forEach(l => l.pts.forEach(p => { if (p.v < min) min = p.v; if (p.v > max) max = p.v; }));
  const rawMin = min, rawMax = max;
  if (opts.zeroLine) { min = Math.min(min, 0); max = Math.max(max, 0); }
  if (!isFinite(min) || !isFinite(max)) return '<div class="chart-empty">차트를 그릴 데이터가 부족합니다.</div>';
  if (opts.refLines && opts.refLines.length) {
    opts.refLines.forEach(r => { if (isNum(r.value)) { min = Math.min(min, r.value); max = Math.max(max, r.value); } });
  }
  if (min === max) { min -= 1; max += 1; }
  const range = max - min;
  min -= range * 0.07; max += range * 0.09;
  // 가격·지수처럼 모두 양수인 시리즈는 아래 여백이 음수로 내려가지 않게 0에서 멈춘다.
  if (!opts.zeroLine && rawMin >= 0 && min < 0) min = 0;
  const xOf = (i, n) => padL + (n <= 1 ? 0 : (i / (n - 1)) * (W - padL - padR));
  const yOf = v => padT + (1 - (v - min) / (max - min)) * (H - padT - padB);
  const fmtY = opts.fmtY || (v => (Math.abs(v) >= 1000 ? fmtNum(v, 0) : Number(v).toFixed(1)));
  // 24차: 그래프 터치/호버 수치 툴팁 — 차트마다 포인트 데이터를 LC_REG 에 등록하고 data-lc-id 로 연결
  const tipCfg = opts.tip === false ? null : (opts.tip || {});
  const lcId = tipCfg ? "lc" + (++lcSeq) : "";
  let s = '<svg' + (lcId ? ' class="lc-svg" data-lc-id="' + lcId + '"' : '') + ' viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + esc(opts.label || "차트") + '">';
  const plotW = W - padL - padR, plotH = H - padT - padB;
  // 🦊 차트 백그라운드 펄스 폭스 워터마크 (opacity 0.075 — 숫자·선 가독성 유지)
  if (opts.watermark) {
    const wmMood = typeof opts.watermark === "string" ? opts.watermark : "normal";
    const cid = "chart-wm-" + (++chartWatermarkSeq);
    const size = Math.min(plotH * 0.98, plotW * 0.4);
    const wx = padL + plotW / 2 - size / 2, wy = padT + plotH / 2 - size / 2;
    s += '<clipPath id="' + cid + '"><rect x="' + padL + '" y="' + padT + '" width="' + plotW + '" height="' + plotH + '" rx="6"/></clipPath>';
    s += '<g class="chart-fox-wm" clip-path="url(#' + cid + ')" opacity="0.075" aria-hidden="true"><g transform="translate(' + wx.toFixed(1) + " " + wy.toFixed(1) + ") scale(" + (size / 100).toFixed(3) + ')">' + foxInner(wmMood, undefined) + "</g></g>";
  }
  const ticks = 4;
  for (let t = 0; t <= ticks; t++) {
    const v = min + (max - min) * (t / ticks);
    const yy = yOf(v).toFixed(1);
    s += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + yy + '" y2="' + yy + '" stroke="#e2e8f0" stroke-width="1"/>';
    s += '<text x="' + (padL - 6) + '" y="' + (Number(yy) + 3.5).toFixed(1) + '" text-anchor="end" font-size="10.5" fill="#94a3b8">' + esc(fmtY(v)) + "</text>";
  }
  if (opts.zeroLine && min < 0 && max > 0) {
    const y0 = yOf(0).toFixed(1);
    s += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + y0 + '" y2="' + y0 + '" stroke="#94a3b8" stroke-width="1" stroke-dasharray="4 4"/>';
  }
  // 기준선 (예: VIX +20 주의 / +30 공포, MOVE +80 주의 / +110 경계)
  if (opts.refLines && opts.refLines.length) {
    opts.refLines.forEach(r => {
      if (!isNum(r.value)) return;
      const yy = yOf(r.value);
      if (yy < padT - 1 || yy > H - padB + 1) return;
      const yS = yy.toFixed(1);
      s += '<line class="chart-refline" x1="' + padL + '" x2="' + (W - padR) + '" y1="' + yS + '" y2="' + yS + '" stroke="' + (r.color || "#f59e0b") + '" stroke-width="1.2" stroke-dasharray="5 4" opacity=".85"/>';
      if (r.label) s += '<text class="chart-refline-label" x="' + (W - padR - 3) + '" y="' + (yy - 4).toFixed(1) + '" text-anchor="end" font-size="10.5" font-weight="800" fill="' + (r.color || "#f59e0b") + '">' + esc(r.label) + "</text>";
    });
  }
  const ref = active.reduce((a, b) => (b.pts.length > a.pts.length ? b : a));
  const nRef = ref.pts.length;
  if (tipCfg) {
    const keys = Object.keys(LC_REG);
    if (keys.length > 80) keys.slice(0, keys.length - 60).forEach(k => delete LC_REG[k]);
    LC_REG[lcId] = {
      lines: active, W: W, H: H, padL: padL, padR: padR, padT: padT, padB: padB, min: min, max: max, refN: nRef,
      fmtValue: tipCfg.fmtValue || fmtY, valueLabel: tipCfg.valueLabel || null, tipDate: tipCfg.tipDate || null,
      title: tipCfg.title || opts.label || null,
    };
  }
  const idxs = nRef >= 3 ? [0, Math.floor((nRef - 1) / 2), nRef - 1] : [0, nRef - 1];
  idxs.forEach((idx, k) => {
    const p = ref.pts[idx];
    const xx = xOf(idx, nRef).toFixed(1);
    const anchor = idx === 0 ? "start" : (idx === nRef - 1 ? "end" : "middle");
    if (k === 1 && nRef >= 3 && idx === 0) return;
    s += '<text x="' + xx + '" y="' + (H - 7) + '" text-anchor="' + anchor + '" font-size="10.5" fill="#94a3b8">' + esc(opts.fmtX ? opts.fmtX(p.d) : shortDate(p.d)) + "</text>";
  });
  active.forEach((l, li) => {
    const n = l.pts.length;
    if (l.area) {
      const bottomY = (opts.zeroLine && min < 0 && max > 0) ? yOf(0) : (H - padB);
      const path = l.pts.map((p, i) => (i ? "L" : "M") + xOf(i, n).toFixed(1) + " " + yOf(p.v).toFixed(1)).join(" ") +
        " L " + xOf(n - 1, n).toFixed(1) + " " + bottomY.toFixed(1) + " L " + xOf(0, n).toFixed(1) + " " + bottomY.toFixed(1) + " Z";
      s += '<path d="' + path + '" fill="' + l.color + '" opacity="' + (l.areaOpacity || 0.12) + '"/>';
    }
    const d = l.pts.map((p, i) => (i ? "L" : "M") + xOf(i, n).toFixed(1) + " " + yOf(p.v).toFixed(1)).join(" ");
    s += '<path d="' + d + '" fill="none" stroke="' + l.color + '" stroke-width="' + (l.width || 2) + '" stroke-linejoin="round" stroke-linecap="round"' + (l.dashed ? ' stroke-dasharray="6 5"' : '') + ' vector-effect="non-scaling-stroke"/>';
    const last = l.pts[n - 1];
    const lx = xOf(n - 1, n).toFixed(1), ly = yOf(last.v).toFixed(1);
    // 최근 포인트 강조 원
    if (opts.highlightLast && li === 0) {
      s += '<circle class="chart-last-halo" cx="' + lx + '" cy="' + ly + '" r="8" fill="' + l.color + '" opacity="0.16"/>';
      s += '<circle cx="' + lx + '" cy="' + ly + '" r="5.6" fill="none" stroke="' + l.color + '" stroke-width="1.4" opacity="0.45"/>';
    }
    s += '<circle cx="' + lx + '" cy="' + ly + '" r="3.2" fill="#fff" stroke="' + l.color + '" stroke-width="2"/>';
  });
  // 🦊 고점/저점 펄스 폭스 마커 (첫 번째 선 기준)
  if (opts.signal && active.length) {
    const base = active[0];
    const n = base.pts.length;
    findFoxMarkers(base.pts, opts.signal).forEach(m => {
      const p = base.pts[m.i];
      if (!p) return;
      const cx = xOf(m.i, n), cy = yOf(p.v);
      const msize = 28;
      let my = m.mood === "dizzy" ? cy - msize - 8 : cy + 8;
      my = Math.max(padT + 1, Math.min(H - padB - msize - 1, my));
      const mx = Math.max(padL + 1, Math.min(W - padR - msize - 1, cx - msize / 2));
      s += '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="4.2" fill="' + base.color + '" opacity=".22"/>';
      s += '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="2.4" fill="' + base.color + '"/>';
      s += '<g class="chart-fox-marker" data-mood="' + m.mood + '" transform="translate(' + mx.toFixed(1) + " " + my.toFixed(1) + ") scale(" + (msize / 100).toFixed(3) + ')">' +
        (m.mood === "dizzy" ? "<title>고점 구간 · 어지럼 펄스 폭스</title>" : "<title>저점 구간 · 반달 눈 펄스 폭스</title>") + foxInner(m.mood, undefined) + "</g>";
    });
  }
  // 24차: 세로 가이드선 + 선별 현재 점(툴팁이 켜져 있을 때만) — 처음에는 투명, 터치/호버 시 표시
  if (tipCfg) {
    s += '<line class="lc-guide" x1="0" x2="0" y1="' + padT + '" y2="' + (H - padB) + '" stroke="#475569" stroke-width="1" stroke-dasharray="3 3" opacity="0" pointer-events="none"/>';
    active.forEach((l, li) => {
      s += '<circle class="lc-dot" data-lc-dot="' + li + '" cx="0" cy="0" r="4" fill="#fff" stroke="' + l.color + '" stroke-width="2" opacity="0" pointer-events="none"/>';
    });
  }
  // 25차: 공통 워터마크 — 펄스 폭스 워터마크와 겹치지 않게 플롯 오른쪽 위에 작게
  s += wmSvgLayer(W, H, { corner: true, padL: padL, padR: padR, padT: padT, padB: padB });
  s += "</svg>";
  return s;
}

/* ------------------------------ 24차: 라인 차트 · 타임라인 터치/호버 수치 툴팁 ------------------------------ */
const LC_REG = {}; // lcId → { lines, W, H, padL, padR, padT, padB, min, max, fmtValue, ... }
let lcSeq = 0;
let ftPinned = false;
let lcActive = null; // 지금 가이드선을 보여 주고 있는 차트 svg

function floatTipEl() {
  let tip = document.getElementById("float-tip");
  if (!tip) {
    tip = document.createElement("div");
    tip.id = "float-tip";
    tip.className = "float-tip";
    tip.hidden = true;
    tip.setAttribute("role", "tooltip");
    document.body.appendChild(tip);
  }
  return tip;
}
function floatTipHide() { const tip = document.getElementById("float-tip"); if (tip && !tip.hidden) tip.hidden = true; }
function floatTipVisible() { const tip = document.getElementById("float-tip"); return !!(tip && !tip.hidden); }
function floatTipShow(html, clientX, clientY) {
  const tip = floatTipEl();
  tip.innerHTML = html;
  tip.hidden = false;
  const vw = window.innerWidth || document.documentElement.clientWidth || 390;
  const vh = window.innerHeight || document.documentElement.clientHeight || 800;
  const tw = tip.offsetWidth || 200, th = tip.offsetHeight || 80;
  let x = clientX + 14;
  if (x + tw > vw - 8) x = clientX - tw - 14;
  x = Math.max(8, Math.min(Math.max(8, vw - tw - 8), x));
  let y = clientY + 14;
  if (y + th > vh - 8) y = clientY - th - 14;
  y = Math.max(8, Math.min(Math.max(8, vh - th - 8), y));
  tip.style.left = Math.round(x) + "px";
  tip.style.top = Math.round(y) + "px";
}
function lcQuoteTxt(v, m) {
  try { return m.fmtValue ? m.fmtValue(v) : fmtNum(v, 2); } catch (e) { return fmtNum(v, 2); }
}
function lcTipDateTxt(d, m) {
  if (m.tipDate) return m.tipDate(d);
  const t = String(d == null ? "" : d);
  return t.length >= 10 ? t.slice(0, 10) : t;
}
function lcClearChart() {
  if (!lcActive) return;
  const svg = lcActive.svg;
  if (svg && svg.isConnected) {
    const g = svg.querySelector(".lc-guide"); if (g) g.setAttribute("opacity", "0");
    svg.querySelectorAll(".lc-dot").forEach(d => d.setAttribute("opacity", "0"));
  }
  lcActive = null;
}
function floatTipHideAll() { lcClearChart(); floatTipHide(); }
function lcHitFromEvent(ev) {
  const t = ev.target;
  if (!(t instanceof Element) || !t.closest) return null;
  const svg = t.closest("svg.lc-svg");
  if (!svg) return null;
  const m = LC_REG[svg.getAttribute("data-lc-id")];
  return m ? { svg: svg, m: m } : null;
}
function lcShowAt(hit, clientX, clientY) {
  const svg = hit.svg, m = hit.m;
  const rect = svg.getBoundingClientRect();
  if (!rect.width) return false;
  const plotL = m.padL, plotW = m.W - m.padL - m.padR, plotH = m.H - m.padT - m.padB;
  const sx = ((clientX - rect.left) / rect.width) * m.W;
  let t = (sx - plotL) / Math.max(1, plotW);
  t = Math.max(0, Math.min(1, t));
  if (lcActive && lcActive.svg !== svg) lcClearChart();
  lcActive = { svg: svg };
  const refN = Math.max(2, m.refN || Math.max.apply(null, m.lines.map(l => l.pts.length)));
  const ri = Math.min(refN - 1, Math.max(0, Math.round(t * (refN - 1))));
  const gx = m.padL + (ri / (refN - 1)) * plotW;
  const guide = svg.querySelector(".lc-guide");
  if (guide) { guide.setAttribute("x1", gx.toFixed(1)); guide.setAttribute("x2", gx.toFixed(1)); guide.setAttribute("opacity", "1"); }
  const yOf = v => m.padT + (1 - (v - m.min) / Math.max(1e-9, m.max - m.min)) * plotH;
  const single = m.lines.length === 1;
  let dateTxt = "", rows = "";
  m.lines.forEach((l, li) => {
    const n = l.pts.length;
    const idx = Math.min(n - 1, Math.max(0, Math.round(t * (n - 1))));
    const p = l.pts[idx];
    if (!p) return;
    const dot = svg.querySelector('.lc-dot[data-lc-dot="' + li + '"]');
    if (dot) {
      dot.setAttribute("cx", (m.padL + (n <= 1 ? 0 : (idx / (n - 1)) * plotW)).toFixed(1));
      dot.setAttribute("cy", yOf(p.v).toFixed(1));
      dot.setAttribute("opacity", "1");
    }
    if (!dateTxt) dateTxt = lcTipDateTxt(p.d, m);
    const base = l.pts[0];
    const baseV = base ? Number(base.v) : null;
    const ret = isNum(baseV) && baseV > 0 ? (p.v / baseV - 1) * 100 : null;
    if (single) {
      rows += '<div class="ft-row"><span>' + esc(m.valueLabel || l.name || "값") + '</span><b class="num">' + esc(lcQuoteTxt(p.v, m)) + "</b></div>" +
        '<div class="ft-row"><span>기준일(' + esc(lcTipDateTxt(base.d, m)) + ') 대비</span><b class="num ' + pctCls(ret) + '">' + fmtPct(ret, 2) + "</b></div>";
    } else {
      rows += '<div class="ft-row"><i style="background:' + l.color + '"></i><span>' + esc(l.name || "값") + '</span><b class="num">' + esc(lcQuoteTxt(p.v, m)) + "</b></div>" +
        '<div class="ft-sub"><span>기준일 대비</span><b class="num ' + pctCls(ret) + '">' + fmtPct(ret, 2) + "</b></div>";
    }
  });
  const base0 = m.lines[0] && m.lines[0].pts[0] ? lcTipDateTxt(m.lines[0].pts[0].d, m) : "";
  const html = (m.title ? '<div class="ft-title">' + esc(m.title) + "</div>" : "") +
    '<div class="ft-date num">' + esc(dateTxt) + "</div>" + rows +
    (single ? '<div class="ft-note">기준일 = 그래프 왼쪽 시작일 (' + esc(base0) + ")</div>" : "");
  floatTipShow(html, clientX, clientY);
  return true;
}
function tlHitFromEvent(ev) {
  const t = ev.target;
  if (!(t instanceof Element) || !t.closest) return null;
  const el = t.closest("[data-tl-key]");
  if (!el || !el.closest || !el.closest("table.rot-tl")) return null;
  return el;
}

/* ------------------------------ 12차: 위험도 등급 배지 색상 헬퍼 ------------------------------ */
// 등급 기준은 scripts/update_market.py 의 level_of 와 같다: <35 안정 · <55 주의 · <70 경계 · 그 이상 위험.
// 모든 위험도 등급 배지는 이 헬퍼를 거쳐 색을 맞춘다(주의가 초록 fallback 으로 빠지던 버그 방지).
// 안정=초록 · 주의=노랑/호박 · 경계=주황 · 위험/극심=빨강
const RISK_ZONE_CLASS = { safe: "badge-risk-safe", caution: "badge-risk-caution", alert: "badge-risk-alert", danger: "badge-risk-danger", neutral: "badge-slate" };
const RISK_ZONE_HEX = { safe: "#16a34a", caution: "#b45309", alert: "#c2410c", danger: "#dc2626", neutral: "#475569" };
function riskZoneKey(zone, score) {
  const z = String(zone || "");
  if (z.indexOf("극심") >= 0 || z.indexOf("위험") >= 0) return "danger";
  if (z.indexOf("경계") >= 0) return "alert";
  if (z.indexOf("주의") >= 0) return "caution";
  if (z.indexOf("안정") >= 0) return "safe";
  if (score !== null && score !== undefined && score !== "") {
    const v = Number(score);
    if (isFinite(v)) return v < 35 ? "safe" : v < 55 ? "caution" : v < 70 ? "alert" : "danger";
  }
  return "neutral";
}
function riskZoneClass(zone, score) { return RISK_ZONE_CLASS[riskZoneKey(zone, score)] || "badge-slate"; }
function riskZoneColor(zone, score) { return RISK_ZONE_HEX[riskZoneKey(zone, score)] || "#475569"; }
// 경보 단계(해당 없음 · 주의 · 비중 축소 검토 · 강한 위험) 전용
function riskStageClass(stage) {
  const s = String(stage || "");
  if (s.indexOf("위험") >= 0) return "badge-risk-danger";
  if (s.indexOf("축소") >= 0) return "badge-risk-alert";
  if (s.indexOf("주의") >= 0) return "badge-risk-caution";
  return "badge-risk-safe";
}
// 위험 신호 심각도(경고 · 주의 · 위험)
function riskSeverityClass(sev) {
  const s = String(sev || "");
  if (s.indexOf("위험") >= 0) return "badge-risk-danger";
  if (s.indexOf("경고") >= 0) return "badge-risk-alert";
  if (s.indexOf("주의") >= 0) return "badge-risk-caution";
  return "badge-slate";
}

function ringSvg(score) {
  const r = 44, c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, Number(score) || 0));
  const color = pct >= 70 ? "#dc2626" : pct >= 55 ? "#c2410c" : pct >= 35 ? "#b45309" : "#16a34a";
  const off = c * (1 - pct / 100);
  return '<svg viewBox="0 0 108 108" aria-hidden="true">' +
    '<g class="ring-fox-wm" opacity="0.09" transform="translate(54 54) scale(0.62) translate(-50 -50)">' + foxInner("normal", undefined) + "</g>" +
    '<circle cx="54" cy="54" r="' + r + '" fill="none" stroke="#e2e8f0" stroke-width="9"/>' +
    '<circle cx="54" cy="54" r="' + r + '" fill="none" stroke="' + color + '" stroke-width="9" stroke-linecap="round" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + off.toFixed(1) + '"/>' +
    "</svg>";
}

/* ------------------------------ 내비게이션 (9차: 호버 드롭다운 + 스크롤 없는 하위 뷰 전환) ------------------------------ */
// 상단 메뉴·드롭다운 항목은 index.html 이 단일 원천이다. 하위 뷰 키·순서·표시 이름을 모두 거기서 읽어
// "메뉴명 = 서브탭 이름 = 화면 제목" 이 100% 일치하도록 유지한다.
function navItems() {
  return $$("#top-nav [data-nav-tab][data-nav-sub]").map(el => ({
    tab: el.getAttribute("data-nav-tab"),
    sub: el.getAttribute("data-nav-sub"),
    label: String(el.textContent || "").trim(),
  }));
}
function subviewsOf(tab) { return navItems().filter(it => it.tab === tab); }
function subKeysOf(tab) { return subviewsOf(tab).map(it => it.sub); }
function validSubOf(tab, sub) {
  const keys = subKeysOf(tab);
  if (sub && keys.indexOf(sub) >= 0) return sub;
  if (keys.indexOf(SUB_DEFAULT[tab]) >= 0) return SUB_DEFAULT[tab];
  return keys[0] || "";
}
function subLabel(tab, sub) {
  const found = subviewsOf(tab).filter(it => it.sub === sub)[0];
  return found ? found.label : (tab + " · " + sub);
}
function ensureSub(tab) {
  const sub = validSubOf(tab, state.sub[tab]);
  state.sub[tab] = sub;
  return sub;
}
function subBarHtml(tab) {
  const cur = ensureSub(tab);
  const items = subviewsOf(tab);
  return '<nav class="subtab-bar" aria-label="하위 뷰 바로 전환" role="tablist">' +
    items.map(it => '<button type="button" role="tab" class="subtab' + (it.sub === cur ? " active" : "") + '" data-action="go-sub" data-go-tab="' + esc(tab) + '" data-go-sub="' + esc(it.sub) + '" aria-selected="' + (it.sub === cur ? "true" : "false") + '">' + esc(it.label) + "</button>").join("") +
    "</nav>";
}
function subOpen(tab, sub) {
  return '<div class="subview" data-sub="' + esc(sub) + '"' + (ensureSub(tab) === sub ? "" : " hidden") + ">";
}

function normalizeLocation() {
  const raw = String(location.hash || "").replace(/^#/, "");
  let path = raw;
  if (path.indexOf("tab-") === 0) path = path.slice(4);
  else if (path.indexOf("/") === 0) path = path.slice(1);
  const parts = path.split(/[/?]/);
  let tab = parts[0] || "";
  let sub = parts[1] || "";
  let anchor = null;
  // 11차: 예전 7탭의 하위 뷰 주소(예: #tab-heatmap/us_sectors, #tab-briefing/movers) → 5개 메뉴의 하위 뷰
  const legacySub = LEGACY_SUBS[tab + "/" + sub];
  if (legacySub) { tab = legacySub[0]; sub = legacySub[1]; anchor = legacySub[2] || null; }
  else if (LEGACY_TABS[tab]) { const mapped = LEGACY_TABS[tab]; tab = mapped[0]; sub = sub || mapped[1]; }
  if (TAB_KEYS.indexOf(tab) < 0) return null;
  return { tab: tab, sub: validSubOf(tab, sub), leadBoard: anchor };
}
function normalizeTabFromHash() {
  const loc = normalizeLocation();
  return loc ? loc.tab : null;
}

// 현재 보고 있는 메뉴·하위 부제만 active 로 표시한다(중복 하이라이트 없음).
function syncNav(tab, sub) {
  if (!sub) sub = ensureSub(tab);
  $$(".bottom-tab[data-tab]").forEach(el => {
    const on = el.getAttribute("data-tab") === tab;
    el.classList.toggle("active", on);
    if (on) el.setAttribute("aria-current", "page"); else el.removeAttribute("aria-current");
  });
  $$(".brand[data-tab]").forEach(el => el.classList.toggle("active", el.getAttribute("data-tab") === tab));
  $$("#top-nav .nav-menu").forEach(menu => {
    const has = !!menu.querySelector('[data-nav-tab="' + tab + '"]');
    menu.classList.toggle("current", has);
    const trig = menu.querySelector("[data-menu-trigger]");
    if (trig) trig.classList.toggle("active", has);
  });
  $$("[data-nav-tab][data-nav-sub]").forEach(el => {
    const on = el.getAttribute("data-nav-tab") === tab && el.getAttribute("data-nav-sub") === sub;
    el.classList.toggle("active", on);
    el.setAttribute("aria-current", on ? "page" : "false");
  });
}

function closeDropdowns(except) {
  $$("#top-nav .nav-menu").forEach(m => {
    if (m === except) return;
    m.classList.remove("open");
    const trig = m.querySelector("[data-menu-trigger]");
    if (trig) trig.setAttribute("aria-expanded", "false");
  });
}
function toggleDropdown(menu) {
  if (!menu) return;
  menu.classList.remove("dismissed");
  const willOpen = !menu.classList.contains("open");
  closeDropdowns(menu);
  menu.classList.toggle("open", willOpen);
  const trig = menu.querySelector("[data-menu-trigger]");
  if (trig) trig.setAttribute("aria-expanded", willOpen ? "true" : "false");
}
function closeAllMenu() {
  const p = $("#all-menu-panel");
  if (!p || p.hidden) return;
  p.hidden = true;
  const btn = $("#all-menu-btn");
  if (btn) { btn.setAttribute("aria-expanded", "false"); btn.classList.remove("active"); }
}
function toggleAllMenu() {
  const p = $("#all-menu-panel");
  if (!p) return;
  const open = p.hidden;
  p.hidden = !open;
  const btn = $("#all-menu-btn");
  if (btn) { btn.setAttribute("aria-expanded", open ? "true" : "false"); btn.classList.toggle("active", open); }
  if (open) closeDropdowns();
}
function buildAllMenuPanel() {
  const grid = $("#all-menu-grid");
  if (!grid) return;
  grid.innerHTML = $$("#top-nav .nav-menu").map(menu => {
    const trig = menu.querySelector("[data-menu-trigger]");
    const title = trig ? (trig.getAttribute("data-menu-label") || "") : "";
    const cols = $$(".mega-col, .nav-list", menu).map(col => {
      const gt = col.querySelector(".mega-title");
      const items = $$("[data-nav-tab][data-nav-sub]", col).map(it =>
        '<button type="button" class="am-item" data-nav-tab="' + esc(it.getAttribute("data-nav-tab")) + '" data-nav-sub="' + esc(it.getAttribute("data-nav-sub")) + '">' + esc(String(it.textContent || "").trim()) + "</button>"
      ).join("");
      return (gt ? '<div class="am-group-title">' + esc(String(gt.textContent || "").trim()) + "</div>" : "") + '<div class="am-list">' + items + "</div>";
    }).join("");
    return '<div class="am-col"><div class="am-col-title">' + esc(title) + "</div>" + cols + "</div>";
  }).join("");
}
function bindTopNav() {
  $$("#top-nav .nav-menu").forEach(menu => {
    menu.addEventListener("mouseenter", function () {
      closeDropdowns(menu);
      const trig = menu.querySelector("[data-menu-trigger]");
      if (trig) trig.setAttribute("aria-expanded", "true");
    });
    menu.addEventListener("mouseleave", function () {
      menu.classList.remove("dismissed");
      const trig = menu.querySelector("[data-menu-trigger]");
      if (trig && !menu.classList.contains("open")) trig.setAttribute("aria-expanded", "false");
    });
  });
}

const TAB_RENDERERS = {
  briefing: function () { renderBriefing(); },
  sector: function () { renderSector(); },
  macro: function () { renderMacro(); },
  research: function () { renderResearch(); },
  calendar: function () { renderCalendarTab(); },
  portfolio: function () { renderPortfolio(); },
};

// 하위 뷰 전환: 스크롤 없이 해당 뷰만 다시 그려 보여 준다.
function goSub(tab, sub, opts) {
  if (TAB_KEYS.indexOf(tab) < 0) tab = "briefing";
  sub = validSubOf(tab, sub);
  const prevSub = state.sub[tab];
  state.tab = tab;
  state.sub[tab] = sub;
  if (tab === "sector" && prevSub !== sub) state.heatDrill = null;
  $$(".tab-section").forEach(el => el.classList.toggle("active", el.id === "tab-" + tab));
  syncNav(tab, sub);
  if (DATA) {
    const fn = TAB_RENDERERS[tab];
    if (fn) fn();
    syncNav(tab, sub);
  }
  if (!opts || !opts.keepScroll) window.scrollTo({ top: 0, behavior: "auto" });
  if (!opts || !opts.fromHash) { try { history.replaceState(null, "", "#tab-" + tab + "/" + sub); } catch (e) {} }
  closeDropdowns();
  closeAllMenu();
}
function showTab(key, opts) {
  if (TAB_KEYS.indexOf(key) < 0) key = "briefing";
  const sub = validSubOf(key, (opts && opts.sub) || state.sub[key]);
  if (opts && opts.silent) {
    state.tab = key;
    state.sub[key] = sub;
    $$(".tab-section").forEach(el => el.classList.toggle("active", el.id === "tab-" + key));
    syncNav(key, sub);
    return;
  }
  goSub(key, sub, opts);
}

/* ==========================================================================
   ① 오늘의 브리핑
   ========================================================================== */
function kpiCardHtml(ind, opts) {
  if (!ind) return "";
  const d1 = (ind.changes || {}).d1 || {};
  const cls = pctCls(ind.value != null && d1.abs != null ? d1.abs : null);
  const spark = sparkSvg(sliceSeries(seriesById(ind.id), "1y").map(p => p.v), { w: 84, h: 32, area: true, color: cls === "up" ? "#dc2626" : cls === "down" ? "#2563eb" : "#6366f1" });
  return '<div class="kpi-card" data-action="open-detail-ind" data-ind="' + esc(ind.id) + '">' +
    '<div class="kpi-label"><span>' + esc(ind.name) + '</span>' + (ind.stale ? '<span class="badge badge-warn">지연</span>' : "") + "</div>" +
    '<div class="kpi-value num">' + esc(ind.display || "—") + "</div>" +
    '<div class="kpi-foot"><div class="kpi-delta ' + cls + '">' + esc(d1.text || "—") + (d1.pct != null ? "<small>" + (String(d1.text || "").indexOf("%") >= 0 ? "전일 대비" : fmtPct(d1.pct, 2) + " (전일)") + "</small>" : "") + "</div>" +
    '<div class="kpi-spark">' + spark + "</div></div></div>";
}

/* ------------------------------ ①-A 시그널 레이더 ------------------------------ */
function maDevOf(it, k) {
  const m = it && it.maDev ? it.maDev : {};
  return isNum(m[k]) ? m[k] : null;
}
function smaAt(arr, i, n) {
  if (!arr || i + 1 < n) return null;
  let sum = 0;
  for (let j = i + 1 - n; j <= i; j++) {
    const v = arr[j];
    if (!isNum(v)) return null;
    sum += v;
  }
  return sum / n;
}
function buildGoldenCache() {
  goldenCache = {};
  const daily = (DATA && DATA.daily) || {};
  const datesBy = daily.dates || {};
  const closesBy = daily.closes || {};
  UNIVERSE.forEach(it => {
    const market = it.market === "KR" ? "KR" : "US";
    const dates = datesBy[market] || [];
    const closes = closesBy[it.symbol] || [];
    let i = Math.min(closes.length, dates.length) - 1;
    while (i >= 0 && !isNum(closes[i])) i--;
    if (i < 60) return;
    const ma20 = smaAt(closes, i, 20);
    const ma60 = smaAt(closes, i, 60);
    if (!isNum(ma20) || !isNum(ma60)) return;
    const aligned = ma20 > ma60;
    let crossDays = null;
    if (aligned) {
      for (let back = 1; back <= 10; back++) {
        const a = smaAt(closes, i - back, 20);
        const b = smaAt(closes, i - back, 60);
        if (!isNum(a) || !isNum(b)) break;
        if (a <= b) { crossDays = back; break; }
      }
    }
    goldenCache[it.symbol] = { aligned: aligned, crossDays: crossDays, date: dates[i] || null };
  });
  return goldenCache;
}
function goldenOf(it) {
  const c = goldenCache || buildGoldenCache();
  return c[it.symbol] || null;
}

const RADAR_SIGNALS = [
  {
    id: "nearHigh", icon: "🔥", label: "52주 신고가 근접", short: "신고가", tone: "up",
    desc: "52주 고점 대비 -3% 이내 — 신고가 돌파를 앞둔 종목",
    match: it => isNum(it.drawdown) && it.drawdown >= -3,
    sort: (a, b) => (b.drawdown || 0) - (a.drawdown || 0),
    metric: it => fmtPct(it.drawdown, 2) + " 고점 대비",
    sub: it => "52주 위치 " + (isNum(it.pos52) ? it.pos52.toFixed(0) + "%" : "—") + " · RSI " + (isNum(it.rsi14) ? it.rsi14.toFixed(1) : "—"),
  },
  {
    id: "oversold", icon: "🩺", label: "RSI 과매도 반등 후보", short: "과매도", tone: "down",
    desc: "RSI(14) 35 이하 — 과매도 구간의 되돌림 반등 후보",
    match: it => isNum(it.rsi14) && it.rsi14 <= 35,
    sort: (a, b) => (a.rsi14 || 99) - (b.rsi14 || 99),
    metric: it => "RSI " + it.rsi14.toFixed(1),
    sub: it => "1일 " + fmtPct(it.ret ? it.ret.d1 : null) + " · 52주 위치 " + (isNum(it.pos52) ? it.pos52.toFixed(0) + "%" : "—"),
  },
  {
    id: "momentum", icon: "📈", label: "20일·60일 골든·정배열 모멘텀", short: "정배열", tone: "up",
    desc: "20일선이 60일선 위(정배열)이고 현재가가 20일선·60일선 위 · 최근 10거래일 골든크로스 포함",
    match: it => {
      const g = goldenOf(it);
      const d20 = maDevOf(it, "ma20"), d60 = maDevOf(it, "ma60");
      const above20 = isNum(d20) && d20 > 0;
      const above60 = isNum(d60) && d60 > 0;
      if (g && g.crossDays != null && above60) return true;
      return !!(g && g.aligned && above20 && above60);
    },
    sort: (a, b) => {
      const ga = goldenOf(a), gb = goldenOf(b);
      const ca = ga && ga.crossDays != null ? ga.crossDays : 999;
      const cb = gb && gb.crossDays != null ? gb.crossDays : 999;
      if (ca !== cb) return ca - cb;
      return (maDevOf(b, "ma20") || 0) - (maDevOf(a, "ma20") || 0);
    },
    metric: it => {
      const g = goldenOf(it);
      if (g && g.crossDays != null) return "골든크로스 " + g.crossDays + "일 전";
      return "20일선 +" + (maDevOf(it, "ma20") || 0).toFixed(1) + "%";
    },
    sub: it => "60일선 " + fmtPct(maDevOf(it, "ma60"), 1) + " · 1년 " + fmtPct(it.ret ? it.ret.y1 : null),
  },
  {
    id: "highvol", icon: "⚠️", label: "고변동 주의", short: "고변동", tone: "warn",
    desc: "연환산 변동성 50% 이상 — 비중·손절 관리가 필요한 종목",
    match: it => isNum(it.vol1y) && it.vol1y >= 50,
    sort: (a, b) => (b.vol1y || 0) - (a.vol1y || 0),
    metric: it => "변동성 " + it.vol1y.toFixed(1) + "%",
    sub: it => "1년 " + fmtPct(it.ret ? it.ret.y1 : null) + " · RSI " + (isNum(it.rsi14) ? it.rsi14.toFixed(1) : "—"),
  },
];
const RADAR_BY_ID = {};
RADAR_SIGNALS.forEach(sig => { RADAR_BY_ID[sig.id] = sig; });

function radarBuckets() {
  const out = {};
  RADAR_SIGNALS.forEach(sig => {
    out[sig.id] = UNIVERSE.filter(sig.match).sort(sig.sort);
  });
  return out;
}

function radarInnerHtml() {
  const buckets = radarBuckets();
  const activeId = RADAR_BY_ID[state.radar.tab] ? state.radar.tab : "nearHigh";
  const active = RADAR_BY_ID[activeId];
  const items = buckets[activeId] || [];
  const toneBadge = { up: "badge-up", down: "badge-down", warn: "badge-warn" };
  const tabs = RADAR_SIGNALS.map(sig => {
    const n = (buckets[sig.id] || []).length;
    return '<button type="button" class="radar-tab' + (sig.id === activeId ? " active" : "") + '" data-action="radar-tab" data-val="' + sig.id + '" role="tab" aria-selected="' + (sig.id === activeId ? "true" : "false") + '">' +
      '<span aria-hidden="true">' + sig.icon + "</span>" + esc(sig.short) +
      '<span class="radar-count num">' + n + "</span></button>";
  }).join("");
  const expanded = !!state.radar.expanded;
  const shown = expanded ? items : items.slice(0, RADAR_VISIBLE_LIMIT);
  const rows = shown.map(it => {
    const metricCls = active.tone === "down" ? "down" : active.tone === "warn" ? "warn" : "up";
    return '<button type="button" class="radar-item" data-action="open-detail" data-sym="' + esc(it.symbol) + '" title="' + esc(stockName(it)) + ' 상세 보기">' +
      '<span class="ri-main"><span class="ri-name">' + esc(stockName(it)) + '</span>' +
      '<span class="ri-sub">' + esc(displaySym(it.symbol)) + ' · <span class="t-market ' + (it.market === "US" ? "us" : "kr") + '">' + (it.market === "US" ? "미국" : "국내") + "</span> " + (it.kind === "etf" ? "ETF" : "주식") + "</span></span>" +
      '<span class="ri-side"><span class="ri-metric num ' + metricCls + '">' + esc(active.metric(it)) + '</span><span class="ri-sub num">' + esc(active.sub(it)) + "</span></span></button>";
  }).join("");
  const moreBtn = items.length > RADAR_VISIBLE_LIMIT
    ? '<button type="button" class="btn btn-sm btn-soft radar-more" data-action="radar-more">' + (expanded ? "▲ 접기" : "▼ " + (items.length - RADAR_VISIBLE_LIMIT) + "개 더 보기") + "</button>"
    : "";
  return '<div class="radar-tabs" role="tablist" aria-label="시그널 종류">' + tabs + "</div>" +
    '<div class="radar-active-head"><span class="badge ' + (toneBadge[active.tone] || "badge-indigo") + '">' + active.icon + " " + esc(active.label) + ' <b class="num">' + items.length + "</b></span>" +
    '<span class="radar-desc">' + esc(active.desc) + " · 카드를 누르면 종목 상세가 열립니다.</span></div>" +
    (rows ? '<div class="radar-grid">' + rows + "</div>" : '<div class="empty-state radar-empty"><b>조건에 맞는 종목이 없습니다</b>다른 시그널 탭을 눌러 보세요.</div>') +
    (moreBtn ? '<div class="radar-more-wrap">' + moreBtn + "</div>" : "");
}

/* ------------------------------ 26차: 시그널 레이더 — 최근 뉴스 연동 특이점 지표 ------------------------------ */
// 백엔드 data.signal_news.items: 실측 변동폭·수준·구간 전환으로 고른 특이점 지표 + 키워드로 매칭된 실제 기사.
// 매칭된 기사가 없는 지표는 억지 문구 없이 수치 변화만 보여 준다.
const SIGNAL_TONE_BADGE = { up: "badge-up", down: "badge-down", warn: "badge-warn", bad: "badge-bad", good: "badge-good", flat: "badge-slate", info: "badge-indigo" };
function signalNewsCardHtml(it) {
  const toneCls = SIGNAL_TONE_BADGE[it.tone] || "badge-slate";
  const chgCls = it.changePct == null ? "flat" : (it.changePct > 0 ? "up" : it.changePct < 0 ? "down" : "flat");
  const news = (it.news || []).map(n =>
    '<li class="sn-item"><a class="sn-link" href="' + esc(n.url) + '" target="_blank" rel="noopener noreferrer" title="' + esc(n.title) + ' — 원문 새 탭에서 열기">' +
    '<span class="sn-title">' + esc(n.title) + '</span>' +
    '<span class="sn-meta">' + (n.tagText ? '<span class="sn-tag">' + esc(n.tagText) + '</span>' : "") +
    '<span class="sn-src">' + esc(n.source || "") + '</span>' +
    '<span class="sn-time num">' + esc(kst(n.publishedAt)) + '</span>' +
    '<span class="sn-open" aria-hidden="true">↗</span></span></a></li>').join("");
  return '<article class="snews-card' + (news ? " has-news" : " no-news") + '" data-signal="' + esc(it.key || "") + '">' +
    '<div class="sn-head"><div class="sn-name"><span class="sn-emoji" aria-hidden="true">' + esc(it.emoji || "📌") + '</span>' + esc(it.label || "") + '</div>' +
    '<span class="badge ' + toneCls + ' sn-state">' + esc(it.state || "—") + "</span></div>" +
    '<div class="sn-quote"><b class="num sn-value">' + esc(it.display || "—") + '</b>' +
    (it.changeText ? '<span class="num sn-change ' + chgCls + '">' + esc(it.changeText) + '</span>' : "") +
    (it.changeBasis ? '<span class="note sn-basis">' + esc(it.changeBasis) + '</span>' : "") +
    (it.extra ? '<span class="badge badge-warn sn-extra">' + esc(it.extra) + '</span>' : "") + "</div>" +
    (it.note ? '<p class="sn-note num">' + esc(it.note) + '</p>' : "") +
    (news ? '<ul class="sn-news" aria-label="매칭된 최신 뉴스">' + news + '</ul>' : "") +
    "</article>";
}
function signalNewsHtml() {
  const sn = (DATA && DATA.signal_news) || {};
  const items = sn.items || [];
  const head = '<div class="snews-head-row"><h3 class="radar-subhead">📰 뉴스 연동 특이점 지표' +
    (items.length ? ' <span class="badge badge-slate num">' + items.length + '개</span>' : "") + '</h3>' +
    (sn.generatedAtLabel ? '<span class="snews-updated num">' + esc(sn.generatedAtLabel) + ' 기준</span>' : "") + '</div>';
  if (!items.length) {
    return head + '<div class="empty-state snews-empty"><b>지금은 변동폭이 두드러진 특이점 지표가 없습니다</b>지표가 안정 구간에 머무르고 있습니다.</div>';
  }
  const limit = 6;
  const shown = state.signalMore ? items : items.slice(0, limit);
  const moreBtn = items.length > limit
    ? '<div class="radar-more-wrap"><button type="button" class="btn btn-sm btn-soft radar-more" data-action="signal-more">' + (state.signalMore ? "▲ 접기" : "▼ " + (items.length - limit) + "개 더 보기") + "</button></div>"
    : "";
  return head +
    '<p class="snews-intro">최근 Google News RSS 헤드라인과 실제 지표 변동을 키워드로 연결했습니다 — 제목·언론사·발행시각·원문 링크가 모두 확인된 기사만 매칭합니다. 기사를 누르면 원문이 새 탭에서 열립니다.</p>' +
    '<div class="snews-grid">' + shown.map(signalNewsCardHtml).join("") + "</div>" + moreBtn +
    '<p class="note snews-note">' + esc(sn.note || "") + ' · ' + esc(sn.source || "Google News RSS") + "</p>";
}
function renderSignalNews() {
  const box = $("#signal-news-box");
  if (box) box.innerHTML = signalNewsHtml();
}

/* ------------------------------ 27차: RSI(14) 구간 · 시각 바 · 종목 시그널 ------------------------------ */
// 사용자 기준: 80↑ 🔴 극과매수(매수 중단/차익실현) · 70~80 🟠 과매수(매수 중단 검토) · 30~70 중립(60↑ 강세 · 40↓ 약세)
//            · 20~30 🟢 과매도(분할매수 관심) · 20↓ 🟢 극과매도(강한 저점 관심)
const RSI_BANDS = [
  { key: "extreme_ob", emoji: "🔴", label: "극과매수", action: "매수 중단/차익실현", short: "극과매수", badge: "badge-rsi-xob", tone: "xob" },
  { key: "ob", emoji: "🟠", label: "과매수", action: "매수 중단 검토", short: "과매수", badge: "badge-rsi-ob", tone: "ob" },
  { key: "neutral_strong", emoji: "", label: "중립 · 강세", action: "60↑ 강세", short: "중립·강세", badge: "badge-slate", tone: "neutral" },
  { key: "neutral", emoji: "", label: "중립", action: "", short: "중립", badge: "badge-slate", tone: "neutral" },
  { key: "neutral_weak", emoji: "", label: "중립 · 약세", action: "40↓ 약세", short: "중립·약세", badge: "badge-slate", tone: "neutral" },
  { key: "os", emoji: "🟢", label: "과매도", action: "분할매수 관심", short: "과매도", badge: "badge-rsi-os", tone: "os" },
  { key: "extreme_os", emoji: "🟢", label: "극과매도", action: "강한 저점 관심", short: "극과매도", badge: "badge-rsi-xos", tone: "xos" },
];
function rsiBand(v) {
  if (!isNum(v)) return null;
  if (v >= 80) return RSI_BANDS[0];
  if (v >= 70) return RSI_BANDS[1];
  if (v > 30) return v >= 60 ? RSI_BANDS[2] : v <= 40 ? RSI_BANDS[4] : RSI_BANDS[3];
  if (v > 20) return RSI_BANDS[5];
  return RSI_BANDS[6];
}
function rsiBandFull(b) {
  if (!b) return "—";
  if (b.tone === "neutral") return b.label;
  return b.emoji + " " + b.label + " · " + b.action;
}
// 0~100 시각 바 — 20/30/70/80 구간 색띠 + 30 · 70 · 80 기준선 눈금 + 현재값 핀
function rsiBarHtml(v, opts) {
  opts = opts || {};
  const b = rsiBand(v);
  const val = isNum(v) ? Math.max(0, Math.min(100, v)) : 0;
  const aria = isNum(v) ? ("RSI(14) " + v.toFixed(1) + " — " + rsiBandFull(b)) : "RSI(14) 값 없음";
  return '<span class="rsi-bar' + (opts.cls ? " " + opts.cls : "") + '" role="img" aria-label="' + esc(aria) + '">' +
    '<span class="rsi-zones" aria-hidden="true"><i class="rz-ext-os" style="width:20%"></i><i class="rz-os" style="width:10%"></i><i class="rz-neutral" style="width:40%"></i><i class="rz-ob" style="width:10%"></i><i class="rz-ext-ob" style="width:20%"></i></span>' +
    '<i class="rsi-tick rt-30" style="left:30%"><b>30</b></i>' +
    '<i class="rsi-tick rt-70" style="left:70%"><b>70</b></i>' +
    '<i class="rsi-tick rt-80" style="left:80%"><b>80</b></i>' +
    (isNum(v) ? '<span class="rsi-pin rp-' + b.tone + '" style="left:' + val.toFixed(1) + '%"><i></i></span>' : "") +
    "</span>";
}
const RSI_VISIBLE_LIMIT = 9;
function rsiSignalData() {
  const s = state.rsiSignal || (state.rsiSignal = { filter: "all", sort: "desc", expanded: false });
  const list = UNIVERSE.filter(it => isNum(it.rsi14));
  const counts = {
    all: list.length,
    halt: list.filter(it => it.rsi14 >= 70).length,
    extreme: list.filter(it => it.rsi14 >= 80).length,
    oversold: list.filter(it => it.rsi14 <= 30).length,
  };
  let rows = list.slice();
  if (s.filter === "halt") rows = rows.filter(it => it.rsi14 >= 70);
  else if (s.filter === "extreme") rows = rows.filter(it => it.rsi14 >= 80);
  else if (s.filter === "oversold") rows = rows.filter(it => it.rsi14 <= 30);
  rows.sort((a, b) => (s.sort === "asc" ? 1 : -1) * (a.rsi14 - b.rsi14));
  return { rows: rows, counts: counts, s: s };
}
function rsiSignalRowHtml(it) {
  const v = it.rsi14;
  const b = rsiBand(v);
  const d1 = it.ret ? it.ret.d1 : null;
  return '<button type="button" class="rsi-item rsi-item-' + b.tone + '" data-action="open-detail" data-sym="' + esc(it.symbol) + '" title="' + esc(stockName(it)) + ' 상세 보기">' +
    '<span class="rsi-main"><span class="rsi-name">' + esc(stockName(it)) + ' <span class="rsi-sym">' + esc(displaySym(it.symbol)) + '</span></span>' +
    '<span class="rsi-meta"><span class="t-market ' + (it.market === "US" ? "us" : "kr") + '">' + (it.market === "US" ? "미국" : "국내") + "</span> " + (it.kind === "etf" ? "ETF" : "주식") +
    ' · 1일 <span class="num ' + pctCls(d1) + '">' + fmtPct(d1, 1) + '</span> · 52주 위치 <span class="num">' + (isNum(it.pos52) ? it.pos52.toFixed(0) + "%" : "—") + "</span></span>" +
    '<span class="rsi-badge ' + b.badge + '">' + esc(rsiBandFull(b)) + "</span></span>" +
    '<span class="rsi-side"><span class="rsi-num-wrap"><span class="rsi-num num rsi-t-' + b.tone + '">' + (isNum(v) ? v.toFixed(1) : "—") + '</span><span class="rsi-of">RSI(14)</span></span>' +
    rsiBarHtml(v, { cls: "rsi-bar-row" }) + "</span></button>";
}
function rsiSignalsHtml() {
  const data = rsiSignalData();
  const s = data.s, rows = data.rows, c = data.counts;
  const chips = [
    ["all", "전체", c.all],
    ["halt", "매수 중단 (70↑)", c.halt],
    ["extreme", "극과매수 (80↑)", c.extreme],
    ["oversold", "과매도 (30↓)", c.oversold],
  ].map(x => '<button type="button" class="rsi-chip' + (s.filter === x[0] ? " active" : "") + '" data-action="rsi-filter" data-val="' + x[0] + '" aria-pressed="' + (s.filter === x[0] ? "true" : "false") + '">' + x[1] + ' <span class="num rsi-chip-n">' + x[2] + "</span></button>").join("");
  const sorts = [["desc", "RSI 높은순 ↓"], ["asc", "RSI 낮은순 ↑"]].map(x => '<button type="button" class="' + (s.sort === x[0] ? "active" : "") + '" data-action="rsi-sort" data-val="' + x[0] + '" aria-pressed="' + (s.sort === x[0] ? "true" : "false") + '">' + x[1] + "</button>").join("");
  const shown = s.expanded ? rows : rows.slice(0, RSI_VISIBLE_LIMIT);
  const listHtml = shown.length ? '<div class="rsi-grid">' + shown.map(rsiSignalRowHtml).join("") + "</div>"
    : '<div class="empty-state radar-empty"><b>이 RSI 구간에 해당하는 종목이 없습니다</b>다른 필터를 골라 보세요.</div>';
  const moreBtn = rows.length > RSI_VISIBLE_LIMIT ? '<div class="radar-more-wrap"><button type="button" class="btn btn-sm btn-soft radar-more" data-action="rsi-more">' + (s.expanded ? "▲ 접기" : "▼ " + (rows.length - RSI_VISIBLE_LIMIT) + "개 더 보기") + "</button></div>" : "";
  return '<p class="rsi-guide"><b>RSI(14) 기준</b> — <span class="rsi-g xob">80↑ 🔴 극과매수 · 매수 중단/차익실현</span> · <span class="rsi-g ob">70~80 🟠 과매수 · 매수 중단 검토</span> · <span class="rsi-g neu">30~70 중립(60↑ 강세 · 40↓ 약세)</span> · <span class="rsi-g os">20~30 🟢 과매도 · 분할매수 관심</span> · <span class="rsi-g xos">20↓ 🟢 극과매도 · 강한 저점 관심</span></p>' +
    '<div class="rsi-toolbar"><div class="rsi-chips" role="tablist" aria-label="RSI 빠른 필터">' + chips + '</div>' +
    '<div class="seg seg-sm rsi-sort" role="group" aria-label="RSI 정렬">' + sorts + "</div></div>" +
    '<p class="rsi-summary num">현재 <b>' + c.halt + "</b>종목이 RSI 70↑(매수 중단 검토) · <b>" + c.extreme + "</b>종목이 80↑(극과매수) · <b>" + c.oversold + "</b>종목이 30↓(과매도) 구간입니다. (" + c.all + "개 종목 RSI(14) 기준)</p>" +
    listHtml + moreBtn +
    '<p class="note rsi-note">※ 강한 추세장에서는 RSI 70↑·30↓이 오래 지속될 수 있어 거래량·이동평균·지지선과 함께 참고하세요.</p>';
}
function renderRsiSignals() {
  const box = $("#rsi-signals-box");
  if (box) box.innerHTML = rsiSignalsHtml();
}

/* ------------------------------ 27차: 오늘의 시장 — 시장 체력 한 줄 해설 스트립 ------------------------------ */
function marketBreadthNarrative(b) {
  const pct = b && isNum(b.pct) ? b.pct : null;
  if (pct == null) return { grade: "—", tone: "neutral", line: "시장 폭 데이터를 아직 불러오지 못했습니다." };
  let grade, tone;
  if (pct >= 70) { grade = "강함"; tone = "strong"; }
  else if (pct >= 50) { grade = "양호"; tone = "good"; }
  else if (pct >= 40) { grade = "중립"; tone = "neutral"; }
  else if (pct >= 25) { grade = "약함"; tone = "weak"; }
  else { grade = "매우 약함"; tone = "weak"; }
  const above = isNum(b.above) ? b.above : null, total = isNum(b.total) ? b.total : null;
  const base = total ? ("미국 추적 종목 " + total + "개 중 " + above + "개(" + pct.toFixed(1) + "%)만 200일선 위") : ("200일선 위 비중 " + pct.toFixed(1) + "%");
  const easy = pct >= 50 ? "절반 이상은 200일선 위" : "절반에 못 미침";
  return { grade: grade, tone: tone, line: base + " — " + easy + ", 시장 체력은 '" + grade + "' 수준입니다." };
}
function universeBreadthStats() {
  const out = { up: 0, down: 0, flat: 0, n: 0, above60: 0, ma60n: 0 };
  UNIVERSE.forEach(it => {
    const d1 = it.ret ? it.ret.d1 : null;
    if (isNum(d1)) { out.n++; if (d1 > 0) out.up++; else if (d1 < 0) out.down++; else out.flat++; }
    const m60 = maDevOf(it, "ma60");
    if (isNum(m60)) { out.ma60n++; if (m60 > 0) out.above60++; }
  });
  return out;
}
function breadthStripHtml(r) {
  r = r || {};
  const b = r.breadth || {};
  const bpct = isNum(b.pct) ? b.pct : null;
  const bd = b.breakdown || {};
  const nar = marketBreadthNarrative(b);
  const us = universeBreadthStats();
  const upPct = us.n ? (us.up / us.n * 100) : null;
  const m60Pct = us.ma60n ? (us.above60 / us.ma60n * 100) : null;
  const idxChip = function (x, name) {
    if (!x || !isNum(x.pct)) return "";
    return '<span class="mb-chip">' + name + " 200일선 " + (x.above ? "위" : "아래") + " " + fmtPct(x.pct, 1) + "</span>";
  };
  return '<section class="market-breadth mb-' + esc(nar.tone) + '" aria-label="시장 체력 한 줄 해설" id="market-breadth">' +
    '<div class="mb-head"><div class="mb-score-wrap"><span class="mb-kicker">📊 시장 체력</span>' +
    '<div class="mb-score num">' + (bpct == null ? "—" : bpct.toFixed(1) + "%") + ' <small>200일선 위 비중</small></div>' +
    '<span class="mb-grade mb-grade-' + esc(nar.tone) + '">체력 ' + esc(nar.grade) + "</span></div>" +
    '<p class="mb-line">' + esc(nar.line) + "</p></div>" +
    '<div class="breadth-track" role="img" aria-label="200일선 위 비중 ' + (bpct == null ? "—" : bpct + "%") + '"><i style="width:' + (bpct == null ? 0 : Math.max(0, Math.min(100, bpct))) + '%"></i><span class="mid"></span></div>' +
    '<div class="breadth-scale"><span>0% (약함)</span><span>50% 중립선</span><span>100% (강함)</span></div>' +
    '<div class="mb-chips">' +
    (bd.stocks ? '<span class="mb-chip">주식 200일선 위 ' + bd.stocks.above + "/" + bd.stocks.total + " · " + Number(bd.stocks.pct).toFixed(1) + "%</span>" : "") +
    (bd.etfs ? '<span class="mb-chip">ETF 200일선 위 ' + bd.etfs.above + "/" + bd.etfs.total + " · " + Number(bd.etfs.pct).toFixed(1) + "%</span>" : "") +
    (upPct == null ? "" : '<span class="mb-chip">직전 거래일 상승 ' + us.up + "/" + us.n + " · " + upPct.toFixed(1) + "%</span>") +
    (m60Pct == null ? "" : '<span class="mb-chip">60일선 위 ' + us.above60 + "/" + us.ma60n + " · " + m60Pct.toFixed(1) + "%</span>") +
    idxChip(r.spx200, "S&P 500") + idxChip(r.ndx200, "나스닥100") + "</div>" +
    '<p class="breadth-note">' + esc((b.date ? b.date + " 기준 · " : "") + (b.source || "")) + "</p></section>";
}

// 5차 '오늘의 시그널 레이더' → 27차 '오늘의 시장'으로 개편 (뉴스 연동 특이점 지표 + RSI 종목 시그널 + 패턴 신호)
function radarCardHtml(stripHtml) {
  const r = (DATA && DATA.risk) || {};
  return '<section class="card card-pad radar-card today-market" aria-label="오늘의 시장" id="radar-card">' +
    '<div class="card-head" style="margin-bottom:10px"><div><h2 class="card-title">⚡ 오늘의 시장</h2>' +
    '<p class="card-sub">오늘 시장 체력(시장 폭)을 쉬운 한 줄로 먼저 읽고, 최근 뉴스와 연결된 매크로 특이점 지표 → RSI(14)로 본 종목 시그널 순서로 봅니다.</p></div>' +
    '<span class="badge badge-indigo">자동 스캔</span></div>' +
    (stripHtml || breadthStripHtml(r)) +
    '<div id="signal-news-box">' + signalNewsHtml() + "</div>" +
    '<h3 class="radar-subhead radar-subhead-stocks">🔥 종목 시그널 <span class="badge badge-indigo">RSI(14) 중심</span></h3>' +
    '<div id="rsi-signals-box">' + rsiSignalsHtml() + "</div>" +
    '<h3 class="radar-subhead radar-subhead-pattern">🔎 패턴별 종목 신호</h3>' +
    '<p class="snews-intro">신고가 근접 · 과매도 반등 후보 · 20/60일선 정배열 · 고변동 종목을 패턴별로 모아 봅니다.</p>' +
    '<div id="radar-box">' + radarInnerHtml() + "</div></section>";
}

function renderRadar() {
  const box = $("#radar-box");
  if (box) box.innerHTML = radarInnerHtml();
  renderSignalNews();
  renderRsiSignals();
}

/* ------------------------------ 6차 복원: 경보 · 신호 · 관계 차트 ------------------------------ */
function riskConditionTable(conds) {
  const list = conds || [];
  const stateBadge = c => c.met ? '<span class="badge badge-bad">✓ 충족</span>' : '<span class="badge badge-slate">미충족</span>';
  // 데스크톱: 4열 조건 표 (상태·조건·현재·거리)
  const table = '<div class="table-wrap risk-table-wrap"><table class="tbl risk-table"><thead><tr><th>상태</th><th>조건</th><th>현재</th><th>거리</th></tr></thead><tbody>' +
    list.map(c => '<tr><td>' + stateBadge(c) + '</td>' +
      '<td style="white-space:normal;font-weight:600;min-width:120px">' + esc(c.condition || "") + '</td>' +
      '<td class="num"><b>' + esc(c.current || "—") + '</b></td>' +
      '<td style="white-space:normal">' + esc(c.distance || "") + '</td></tr>').join("") +
    '</tbody></table></div>';
  // 모바일(≤640px): 조건마다 깔끔한 2줄 카드 — 1줄: 상태 배지 + 조건명 / 2줄: 현재값 · 거리
  // (좁은 열에서 "둘\n다\n20\n0일…" 처럼 한 글자씩 세로로 꺾이는 현상 방지)
  const cards = '<div class="risk-cards">' +
    list.map(c => '<div class="risk-card">' +
      '<div class="rc-line1">' + stateBadge(c) + '<span class="rc-cond">' + esc(c.condition || "") + '</span></div>' +
      '<div class="rc-line2"><span class="rc-cur num">현재 <b>' + esc(c.current || "—") + '</b></span><span class="rc-dot" aria-hidden="true">·</span><span class="rc-dist">거리 ' + esc(c.distance || "") + '</span></div></div>').join("") +
    '</div>';
  return table + cards;
}

function alertCardHtml(r) {
  if (!r || (r.stage == null && !(r.stages || []).length)) return "";
  const b = r.breadth || {};
  let bBreak = "";
  if (b.breakdown) {
    const bs = b.breakdown.stocks || {}, be = b.breakdown.etfs || {};
    if (bs.total != null && be.total != null) bBreak = " · 주식 " + bs.above + "/" + bs.total + " · ETF " + be.above + "/" + be.total;
  }
  const bMeta = b.pct != null ? '<p class="note">시장 폭 ' + Number(b.pct).toFixed(1) + '%' +
    (b.above != null && b.total != null ? ' (' + b.above + '/' + b.total + '개, 기준 ' + esc(b.date || "—") + ')' : '') + bBreak +
    ' · 계산 기준: ' + esc(b.source || "") + '</p>' : "";
  const stageTone = riskStageClass(r.stage);
  const stages = (r.stages || []).map(st =>
    '<div class="risk-stage"><div class="risk-stage-head"><h3>' + esc(st.title || "") +
    ' <span class="badge ' + (st.met ? "badge-bad" : "badge-slate") + ' num">' + esc(String(st.met_count != null ? st.met_count : "—")) + ' / ' + esc(String(st.total != null ? st.total : "—")) + ' 충족</span></h3>' +
    '<span class="note">' + esc(st.rule || "") + '</span></div>' + riskConditionTable(st.conditions) + '</div>').join("");
  const rec = r.recovery ? '<div class="risk-stage recovery"><div class="risk-stage-head"><h3>🔄 ' + esc(r.recovery.title || "다시 담기 검토 조건") +
    ' <span class="badge ' + (r.recovery.total && r.recovery.met_count >= r.recovery.total ? "badge-good" : "badge-slate") + ' num">' +
    esc(String(r.recovery.met_count != null ? r.recovery.met_count : 0)) + ' / ' + esc(String(r.recovery.total != null ? r.recovery.total : (r.recovery.conditions || []).length)) + ' 충족</span></h3></div>' +
    riskConditionTable(r.recovery.conditions) + '</div>' : "";
  return '<section class="card card-pad" aria-label="매도·비중축소 경보" id="brief-alert">' +
    '<div class="card-head"><div><h2 class="card-title">🚨 매도·비중축소 경보 — 현재 단계: ' + esc(r.stage || "—") +
    (r.stage_since ? ' <span class="note">(' + esc(r.stage_since) + '부터)</span>' : '') + '</h2>' +
    '<p class="card-sub">' + esc(r.status_line || "") + '</p></div>' +
    '<span class="badge ' + stageTone + '">' + esc(r.stage || "—") + '</span></div>' +
    (r.next_line ? '<p class="risk-line">' + esc(r.next_line) + '</p>' : "") +
    (r.trend_line ? '<p class="risk-line num">' + esc(r.trend_line) + '</p>' : "") +
    '<div class="risk-stages">' + stages + rec + '</div>' + bMeta +
    (r.cap_note ? '<p class="note">' + esc(r.cap_note) + '</p>' : "") +
    '<p class="note">위험 관리 단계 표시이며 매수·매도 권유가 아닙니다.</p></section>';
}

function signalsCardHtml(r) {
  if (!r) return "";
  const sigs = r.signals || [];
  const rows = sigs.map(s => '<li class="signal-item"><span class="sev-badge ' + riskSeverityClass(s.severity) + '">' + esc(s.severity || "주의") + '</span>' +
    '<div class="sig-main"><div class="sig-title">' + esc(s.title || s.short || "") + '</div>' +
    '<div class="sig-desc">' + esc(s.desc || "") + (s.since ? ' · <span class="num">' + esc(s.since) + '부터</span>' : '') + '</div></div></li>').join("");
  return '<section class="card card-pad" aria-label="지금 켜진 신호" id="brief-signals">' +
    '<div class="card-head"><div><h2 class="card-title">🔔 지금 켜진 신호 <span class="badge ' + (sigs.length ? "badge-warn" : "badge-good") + ' num">' + sigs.length + '개</span></h2>' +
    '<p class="card-sub">지표 값에서 규칙 기반으로 자동 감지한 위험 신호입니다. 같은 신호가 유지되는 동안 “부터” 날짜를 보존합니다.</p></div></div>' +
    (sigs.length ? '<ul class="signal-list">' + rows + '</ul>' : '<div class="empty-state"><b>지금 켜진 위험 신호가 없습니다</b>지표가 안정 구간에 있습니다.</div>') +
    ((r.chips || []).length ? '<div class="chip-row mt-8">' + r.chips.map(c => '<span class="chip num"><b>' + esc(c.text) + '</b>' +
      (c.basis ? ' <span class="note">' + esc(c.basis) + '</span>' : '') + ' <span class="note">' + esc(c.date || "") + '</span></span>').join("") + '</div>' : '') +
    '</section>';
}

/* ==========================================================================
   18차: 📉 증시 지수 × 핵심 지표 겹쳐보기
   - 왼쪽 축: 시장 지수(S&P 500 · 나스닥 100 · 다우존스), 오른쪽 축: 선택한 핵심 지표
   - 회색 세로 띠: NBER 공식 미국 경기침체 + S&P 500 고점 대비 15% 이상 급락기(차트 범위에 걸치는 구간만)
   - 지표별 기준선(점선) · 위험/기회 구간 띠 · 마우스/터치 툴팁(날짜 · 지수 · 지표 · 기준 대비 상태 · 침체 여부)
   ※ 기존 '종합위험도와 증시 관계' 차트 자리를 업그레이드했습니다.
   ========================================================================== */
const OV_INDICES = [
  { id: "spx", label: "S&P 500", color: "#2563eb" },
  { id: "ndx", label: "나스닥 100", color: "#7c3aed" },
  { id: "dji", label: "다우존스", color: "#0f766e" },
];
const OV_PERIODS = [
  { key: "1y", label: "1년", days: 365 },
  { key: "3y", label: "3년", days: 1095 },
  { key: "5y", label: "5년", days: 1826 },
  { key: "10y", label: "10년", days: 3652 },
  { key: "all", label: "전체(최대)", days: 0 },
];
// 19차: 브러시·드래그·날짜 입력으로 고른 사용자 지정 확대 구간
const OV_CUSTOM_PERIOD = { key: "custom", label: "사용자 지정", days: 0 };
const OV_MIN_SPAN = 14; // 최소 확대 구간(일) — 이보다 좁아지지 않는다
const OV_DRAG_PX = 12; // 메인 차트 드래그 확대 최소 이동 거리(px) — 짧은 움직임은 호버 툴팁으로 둔다
const OV_TAGS = [
  { key: "buy", label: "🟢 매수 타이밍 참고" },
  { key: "sell", label: "🔴 매도/과열 경계 참고" },
  { key: "liq", label: "💧 유동성" },
  { key: "trend", label: "🌐 추세·참고" },
];
function ovUsd(v) {
  if (!isNum(v)) return "—";
  if (Math.abs(v) >= 1e12) return "$" + (v / 1e12).toFixed(2) + "T";
  if (Math.abs(v) >= 1e9) return "$" + (v / 1e9).toFixed(1) + "B";
  if (Math.abs(v) >= 1e6) return "$" + (v / 1e6).toFixed(1) + "M";
  return "$" + v.toFixed(0);
}
const OV_INDICATORS = [
  { id: "vix", label: "공포지수 (VIX)", tag: "buy", color: "#0ea5e9", tick: v => v.toFixed(0), fmt: v => v.toFixed(2),
    refLines: [{ value: 20, label: "20 주의" }, { value: 30, label: "30 공포", color: "#dc2626" }],
    shades: [{ when: "above", value: 30, color: "#dc2626" }],
    zones: [{ lt: 15, label: "평온 (15 미만)" }, { lt: 20, label: "보통 (15~20)" }, { lt: 30, label: "주의 (20~30)" }, { label: "공포 (30 이상)" }],
    note: "VIX 가 30 위로 치솟는 구간이 역사적으로 공포 매수 기회였습니다." },
  { id: "risk", label: "종합위험도 지수 (1년 전=100)", tag: "buy", color: "#b91c1c", tick: v => v.toFixed(0), fmt: v => v.toFixed(1),
    refLines: [{ value: 150, label: "150 경계" }, { value: 200, label: "200 위험", color: "#dc2626" }],
    shades: [{ when: "above", value: 200, color: "#dc2626" }],
    zones: [{ lt: 110, label: "안정 (110 미만)" }, { lt: 150, label: "보통 (110~150)" }, { lt: 200, label: "경계 (150~200)" }, { label: "위험 (200 이상)" }],
    note: "대시보드의 종합위험도(0~100점)를 1년 전=100으로 지수화한 보유 시계열입니다(최근 1년 일간). 지금 점수는 홈 상단의 종합위험도 카드에서 봅니다." },
  { id: "cnn", label: "CNN 공포·탐욕지수", tag: "buy", color: "#8b5cf6", tick: v => v.toFixed(0), fmt: v => v.toFixed(1),
    refLines: [{ value: 25, label: "25 공포" }, { value: 75, label: "75 탐욕", color: "#dc2626" }],
    shades: [{ when: "below", value: 25, color: "#16a34a" }],
    zones: [{ lt: 25, label: "극단 공포" }, { lt: 45, label: "공포" }, { lt: 56, label: "중립" }, { lt: 76, label: "탐욕" }, { label: "극단 탐욕" }],
    note: "25 아래 극단 공포는 역발상 매수 관점, 75 위는 과열 주의 구간입니다. 최근 1년만 보유합니다." },
  { id: "hy", label: "하이일드 스프레드 (HY OAS)", tag: "buy", color: "#0d9488", tick: v => v.toFixed(1) + "%", fmt: v => v.toFixed(2) + "%",
    refLines: [{ value: 4, label: "4% 주의" }, { value: 5, label: "5% 경계", color: "#dc2626" }],
    shades: [{ when: "above", value: 5, color: "#dc2626" }],
    zones: [{ lt: 4, label: "안정 (4% 미만)" }, { lt: 5, label: "주의 (4~5%)" }, { label: "경계 (5% 이상)" }],
    note: "신용 스프레드가 벌어질 때가 위험 — 좁을 때가 매수에 유리한 환경입니다." },
  { id: "spread", label: "장단기 금리차 (10Y−2Y)", tag: "sell", color: "#7c3aed", tick: v => v.toFixed(1), fmt: v => (v > 0 ? "+" : "") + v.toFixed(2) + "%p",
    refLines: [{ value: 0, label: "0 역전", color: "#dc2626" }],
    shades: [{ when: "below", value: 0, color: "#dc2626" }],
    zones: [{ lt: 0, label: "역전 (0 미만) — 경기 둔화 경고" }, { label: "정상 곡선 (0 이상)" }],
    note: "10년물이 2년물보다 낮아지는 역전(빨간 띠)은 역사적으로 침체 전조였습니다." },
  { id: "spread_ff", label: "장기채 vs 기준금리 (10Y−연방기금)", tag: "sell", color: "#c026d3", tick: v => v.toFixed(1), fmt: v => (v > 0 ? "+" : "") + v.toFixed(2) + "%p",
    refLines: [{ value: 0, label: "0 역전", color: "#dc2626" }],
    shades: [{ when: "below", value: 0, color: "#dc2626" }],
    zones: [{ lt: 0, label: "역전 (10년물 < 기준금리) — 매도 경계" }, { label: "정상 (10년물 > 기준금리)" }],
    note: "장기채 금리가 기준금리(연방기금 실효금리)보다 낮아지는 역전은 긴축의 끝자락을 알립니다." },
  { id: "cli_yoy", label: "경기선행지표 YoY (OECD CLI)", tag: "sell", color: "#ea580c", tick: v => v.toFixed(0) + "%", fmt: v => (v > 0 ? "+" : "") + v.toFixed(1) + "%",
    refLines: [{ value: -5, label: "−5% 위험", color: "#dc2626" }, { value: 0, label: "0%" }],
    shades: [{ when: "below", value: -5, color: "#dc2626" }],
    zones: [{ lt: -5, label: "−5% 아래 — 경기 둔화 위험" }, { lt: 0, label: "둔화 (0% 아래)" }, { label: "개선 (0% 이상)" }],
    note: "Conference Board 경기선행지수(LEI)는 유료라, 무료 공개되는 OECD 경기선행지표(CLI) 전년비로 대신합니다. −5%는 LEI 기준선을 참고한 값입니다." },
  { id: "move", label: "MOVE 지수 (채권 변동성)", tag: "sell", color: "#0891b2", tick: v => v.toFixed(0), fmt: v => v.toFixed(1),
    refLines: [{ value: 80, label: "80 주의" }, { value: 110, label: "110 경계", color: "#dc2626" }],
    shades: [{ when: "above", value: 110, color: "#dc2626" }],
    zones: [{ lt: 80, label: "안정 (80 미만)" }, { lt: 110, label: "주의 (80~110)" }, { label: "경계 (110 이상)" }],
    note: "채권시장 변동성이 커지면 주식에도 부담이 옵니다." },
  { id: "unemployment", label: "미국 실업률", tag: "sell", color: "#b45309", tick: v => v.toFixed(1) + "%", fmt: v => v.toFixed(1) + "%",
    refLines: [{ value: 5, label: "5% 경기둔화 참고", color: "#dc2626" }], shades: [],
    zones: [{ lt: 4, label: "낮음 (4% 미만)" }, { lt: 5, label: "보통 (4~5%)" }, { label: "높음 (5% 이상) — 경기 둔화 신호" }],
    note: "실업률이 오르기 시작하면 경기 둔화·매도 경계 신호로 봅니다." },
  { id: "us_m2_yoy", label: "미국 M2 YoY", tag: "liq", color: "#16a34a", tick: v => v.toFixed(0) + "%", fmt: v => (v > 0 ? "+" : "") + v.toFixed(1) + "%",
    refLines: [{ value: 0, label: "0% 수축 경계", color: "#dc2626" }],
    shades: [{ when: "below", value: 0, color: "#dc2626" }],
    zones: [{ lt: 0, label: "수축 (0% 미만)" }, { lt: 2, label: "완만한 증가" }, { label: "확대 (2% 이상)" }],
    note: "통화량이 줄면 유동성 수축 — 위험자산에 불리한 환경입니다." },
  { id: "kr_m2_yoy", label: "한국 M2 YoY", tag: "liq", color: "#059669", tick: v => v.toFixed(0) + "%", fmt: v => (v > 0 ? "+" : "") + v.toFixed(1) + "%",
    refLines: [{ value: 0, label: "0% 수축 경계", color: "#dc2626" }],
    shades: [{ when: "below", value: 0, color: "#dc2626" }],
    zones: [{ lt: 0, label: "수축 (0% 미만)" }, { lt: 2, label: "완만한 증가" }, { label: "확대 (2% 이상)" }],
    note: "한국은행 광의통화(M2) 전년비 — IMF IFS 공개 이력 기준(약 1년 시차)." },
  { id: "stablecoin", label: "달러 스테이블코인 시총", tag: "liq", color: "#0d9488", tick: v => ovUsd(v), fmt: v => ovUsd(v),
    refLines: [], shades: [], zones: [],
    note: "USDT·USDC 등 달러 페그 스테이블코인 총 시가총액 — 민간 달러 유동성의 확장을 보여줍니다." },
  { id: "walcl", label: "연준 대차대조표 (WALCL)", tag: "liq", color: "#4f46e5", tick: v => ovUsd(v), fmt: v => ovUsd(v),
    refLines: [], shades: [], zones: [],
    note: "연준 총자산(H.4.1) — 늘면 QE(완화), 줄면 QT(긴축)입니다." },
  { id: "spy_eem", label: "미국 vs 신흥국 (SPY÷EEM)", tag: "trend", color: "#d97706", tick: v => v.toFixed(1), fmt: v => v.toFixed(3),
    refLines: [], shades: [], zones: [],
    note: "선이 오르면 미국(S&P 500)이 신흥국(EEM)보다 강한 장세, 내리면 신흥국이 더 강한 장세입니다." },
  { id: "mvrv_z", label: "비트코인 MVRV Z-스코어", tag: "trend", color: "#f97316", tick: v => v.toFixed(0), fmt: v => v.toFixed(2),
    refLines: [{ value: 7, label: "7 과열 위험", color: "#dc2626" }, { value: 0, label: "0 과매도", color: "#16a34a" }],
    shades: [{ when: "above", value: 7, color: "#dc2626" }, { when: "below", value: 0, color: "#16a34a" }],
    zones: [{ lt: 0, label: "과매도 구간 (0 미만)" }, { lt: 0.5, label: "과매도 경계 (0~0.5)" }, { lt: 7, label: "중립 구간 (0.5~7)" }, { label: "과열 위험 구간 (7 이상)" }],
    note: "시가총액이 실현시가총액보다 얼마나 높은지를 표준편차로 나눈 값 — 7 이상 과열 위험 / 0 미만 과매도 / 0~0.5 과매도 경계 / 그 외 중립." },
];

function ovIdxCfg(id) { return OV_INDICES.filter(x => x.id === id)[0] || OV_INDICES[0]; }
function ovIndCfg(id) { return OV_INDICATORS.filter(x => x.id === id)[0] || OV_INDICATORS[0]; }
function ovPeriodCfg(key) {
  if (key === "custom") return OV_CUSTOM_PERIOD;
  return OV_PERIODS.filter(x => x.key === key)[0] || OV_PERIODS[3];
}
function ovExpand(compact) {
  const out = [];
  if (!compact || !compact.t || !compact.v) return out;
  const n = Math.min(compact.t.length, compact.v.length);
  for (let i = 0; i < n; i++) out.push({ t: Number(compact.t[i]), v: Number(compact.v[i]) });
  return out;
}
function ovSeries(id) {
  const ov = (DATA && DATA.overlay) || {};
  if (OV_INDICES.some(x => x.id === id)) return ovExpand((ov.indices || {})[id]);
  return ovExpand((ov.indicators || {})[id]);
}
function ovDay(t) { return new Date(t * 86400000).toISOString().slice(0, 10); }
function ovZone(cfg, v) {
  if (!cfg || !cfg.zones || !cfg.zones.length || !isNum(v)) return "";
  for (let i = 0; i < cfg.zones.length; i++) { const z = cfg.zones[i]; if (z.lt == null || v < z.lt) return z.label; }
  return "";
}
function ovSliceTail(rows, cutT) {
  if (!rows.length || cutT == null) return rows.slice();
  let i = 0; while (i < rows.length && rows[i].t < cutT) i++;
  return rows.slice(Math.max(0, i - 1));
}
// 19차: [sT, eT] 구간만 — 왼쪽 경계는 선이 끊기지 않게 바로 앞 점 1개를 포함
function ovSliceRange(rows, sT, eT) {
  if (!rows.length) return [];
  if (sT == null && eT == null) return rows.slice();
  let lo = 0, hi = rows.length;
  if (sT != null) { while (lo < hi) { const mid = (lo + hi) >> 1; if (rows[mid].t < sT) lo = mid + 1; else hi = mid; } }
  const out = [];
  for (let i = Math.max(0, lo - 1); i < rows.length; i++) {
    if (eT != null && rows[i].t > eT) break;
    out.push(rows[i]);
  }
  return out;
}
// 19차: 확대 구간을 전체 도메인 안으로 정규화 — 최소 14일, 도메인 밖으로 못 나간다
function ovNormRange(sT, eT, domS, domE) {
  let s = Math.round(sT), e = Math.round(eT);
  if (!isFinite(s) || !isFinite(e) || !(e > s)) return null;
  const maxSpan = Math.max(1, domE - domS);
  const span = Math.max(Math.min(OV_MIN_SPAN, maxSpan), Math.min(e - s, maxSpan));
  e = s + span;
  if (e > domE) { e = domE; s = e - span; }
  if (s < domS) { s = domS; e = Math.min(domE, s + span); }
  return { sT: s, eT: e };
}
function ovModel() {
  const st = state.overlay || {};
  const idxCfg = ovIdxCfg(st.index), indCfg = ovIndCfg(st.indicator);
  const idxAll = ovSeries(idxCfg.id), indAll = ovSeries(indCfg.id);
  if (idxAll.length < 2) return null;
  const dataEnd = Math.max(idxAll[idxAll.length - 1].t, indAll.length ? indAll[indAll.length - 1].t : -Infinity);
  const dataStart = Math.min(idxAll[0].t, indAll.length ? indAll[0].t : idxAll[0].t);
  const bands = (((DATA.overlay || {}).recessions) || []).map(b => ({
    s: Math.round(Date.parse(b.start + "T00:00:00Z") / 86400000),
    e: Math.round(Date.parse(b.end + "T00:00:00Z") / 86400000),
    label: b.label || "", nber: !!b.nber, dd: b.dd,
  })).filter(b => isFinite(b.s) && isFinite(b.e));
  const nr = (st.period === "custom" && st.range && isNum(st.range.sT) && isNum(st.range.eT))
    ? ovNormRange(st.range.sT, st.range.eT, dataStart, dataEnd) : null;
  const per = nr ? OV_CUSTOM_PERIOD : ovPeriodCfg(st.period === "custom" ? "10y" : st.period);
  let idxRows, indRows, startT, endT;
  if (nr) {
    // 19차: 브러시·드래그·날짜 입력으로 고른 사용자 지정 확대 구간
    startT = nr.sT; endT = nr.eT;
    idxRows = ovSliceRange(idxAll, startT, endT);
    indRows = ovSliceRange(indAll, startT, endT);
  } else {
    const cutT = per.days ? dataEnd - per.days : null;
    endT = dataEnd;
    idxRows = ovSliceTail(idxAll, cutT);
    indRows = ovSliceTail(indAll, cutT);
    startT = cutT != null ? cutT : Math.min(idxRows[0].t, indRows.length ? indRows[0].t : idxRows[0].t);
  }
  return { idxCfg: idxCfg, indCfg: indCfg, per: per, idxRows: idxRows, indRows: indRows,
           startT: startT, endT: endT, domStart: dataStart, domEnd: dataEnd, fullIdx: idxAll, fullInd: indAll, bands: bands,
           lastIdx: idxRows[idxRows.length - 1], lastInd: indRows.length ? indRows[indRows.length - 1] : null };
}
// 21차(P1-4): 선택 구간 밖이라 지표가 안 보일 때와, 지표에 시계열 자체가 없을 때를 구분한다
function ovGapMsg(indAll) {
  if (indAll && indAll.length >= 2) {
    return "선택한 구간에 데이터가 없습니다 (보유 기간: " + ovDay(indAll[0].t) + " ~ " + ovDay(indAll[indAll.length - 1].t) + ")";
  }
  return "이 지표는 아직 시계열이 없습니다.";
}

let ovGeom = null;
function ovChartSvg(m) {
  ovGeom = null;
  const narrow = typeof window !== "undefined" && window.innerWidth <= 640;
  const W = narrow ? 430 : 860, H = narrow ? 300 : 340;
  const padL = narrow ? 42 : 58, padR = narrow ? 46 : 66, padT = narrow ? 36 : 40, padB = narrow ? 26 : 30;
  const fs = narrow ? 11 : 10.5, fsBand = narrow ? 11 : 10;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  let mn = Infinity, mx = -Infinity;
  m.idxRows.forEach(p => { if (p.v < mn) mn = p.v; if (p.v > mx) mx = p.v; });
  if (!isFinite(mn) || !isFinite(mx)) return '<div class="chart-empty">차트를 그릴 데이터가 부족합니다.</div>';
  if (mn === mx) { mn -= 1; mx += 1; }
  let dr0 = mx - mn; mn -= dr0 * 0.06; mx += dr0 * 0.08;
  if (mn < 0 && m.idxRows.every(p => p.v >= 0)) mn = 0;
  let jn = Infinity, jx = -Infinity;
  m.indRows.forEach(p => { if (p.v < jn) jn = p.v; if (p.v > jx) jx = p.v; });
  const hasInd = m.indRows.length >= 2 && isFinite(jn);
  (m.indCfg.refLines || []).forEach(r => { if (isNum(r.value)) { if (r.value < jn) jn = r.value; if (r.value > jx) jx = r.value; } });
  if (!isFinite(jn) || !isFinite(jx)) { jn = 0; jx = 1; }
  if (jn === jx) { jn -= 1; jx += 1; }
  let jd0 = jx - jn; jn -= jd0 * 0.09; jx += jd0 * 0.09;
  const g = { W: W, H: H, padL: padL, padR: padR, padT: padT, padB: padB, plotW: plotW, plotH: plotH,
              startT: m.startT, endT: m.endT, minIdx: mn, maxIdx: mx, minInd: jn, maxInd: jx,
              idxCfg: m.idxCfg, indCfg: m.indCfg, idxRows: m.idxRows, indRows: m.indRows, fullInd: m.fullInd,
              bands: m.bands, hasInd: hasInd, narrow: narrow, domStart: m.domStart, domEnd: m.domEnd };
  // 19차: 하단 미니 타임라인 브러시 기하 — 전체 시계열 도메인[domStart, domEnd]을 가로 한 줄로
  let fmn = Infinity, fmx = -Infinity;
  (m.fullIdx || []).forEach(p => { if (p.v < fmn) fmn = p.v; if (p.v > fmx) fmx = p.v; });
  if (!isFinite(fmn) || !isFinite(fmx)) { fmn = 0; fmx = 1; }
  if (fmn === fmx) fmx = fmn + 1;
  const brH = narrow ? 58 : 64, brPadT = 5, brPadB = 14;
  g.br = { W: W, H: brH, padL: padL, padR: padR, padT: brPadT, padB: brPadB, plotW: plotW, plotH: brH - brPadT - brPadB,
           domStart: m.domStart, domEnd: m.domEnd, minV: fmn, maxV: fmx };
  ovGeom = g;
  const X = t => padL + (Math.max(m.startT, Math.min(m.endT, t)) - m.startT) / Math.max(1, m.endT - m.startT) * plotW;
  const YI = v => padT + (1 - (v - mn) / (mx - mn)) * plotH;
  const YJ = v => padT + (1 - (v - jn) / (jx - jn)) * plotH;
  let s = '<svg class="ov-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(m.idxCfg.label + " × " + m.indCfg.label + " 겹쳐보기 차트") + '">';
  s += '<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="#ffffff"/>';
  // 회색 침체·급락 음영 — 차트 X축 범위에 실제로 걸치는 구간만
  const vis = [];
  m.bands.forEach(b => {
    if (b.e < m.startT || b.s > m.endT) return;
    const bs = Math.max(b.s, m.startT), be = Math.min(b.e, m.endT);
    const x0 = X(bs), x1 = Math.max(x0 + 1.5, X(be));
    s += '<rect class="ov-band" x="' + x0.toFixed(1) + '" y="' + padT + '" width="' + (x1 - x0).toFixed(1) + '" height="' + plotH + '" fill="rgba(148,163,184,0.22)" rx="2"><title>' + esc(b.label) + (b.dd != null ? " (" + b.dd + "%)" : "") + '</title></rect>';
    vis.push({ x0: x0, x1: x1, label: b.label });
  });
  // 지표 위험/기회 구간 — 연속 구간을 옅은 세로 띠로
  (m.indCfg.shades || []).forEach(sh => {
    if (!hasInd) return;
    let runStart = null, prevT = null;
    const closeRun = endT => {
      if (runStart == null) return;
      const x0 = X(runStart), x1 = Math.max(x0 + 1, X(endT));
      s += '<rect class="ov-shade" x="' + x0.toFixed(1) + '" y="' + padT + '" width="' + (x1 - x0).toFixed(1) + '" height="' + plotH + '" fill="' + sh.color + '" opacity="0.10"/>';
      runStart = null;
    };
    m.indRows.forEach(p => {
      const hit = sh.when === "above" ? p.v > sh.value : p.v < sh.value;
      if (hit && runStart == null) runStart = p.t;
      if (!hit && runStart != null) closeRun(prevT != null ? prevT : p.t);
      prevT = p.t;
    });
    if (runStart != null) closeRun(prevT);
  });
  // 가로 그리드 + 왼쪽(지수)·오른쪽(지표) 눈금
  const fmtYTick = v => (Math.abs(v) >= 1000 ? fmtNum(v, 0) : (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)));
  for (let k = 0; k <= 4; k++) {
    const v = mn + (mx - mn) * (k / 4);
    const y = YI(v);
    s += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '" stroke="#e2e8f0" stroke-width="1"/>';
    s += '<text x="' + (padL - 7) + '" y="' + (y + 3.5).toFixed(1) + '" text-anchor="end" font-size="' + fs + '" font-weight="700" fill="' + m.idxCfg.color + '">' + esc(fmtYTick(v)) + '</text>';
  }
  if (hasInd) {
    for (let k = 0; k <= 4; k++) {
      const v = jn + (jx - jn) * (k / 4);
      const y = YJ(v);
      const txt = m.indCfg.tick ? m.indCfg.tick(v) : v.toFixed(1);
      s += '<text x="' + (W - padR + 7) + '" y="' + (y + 3.5).toFixed(1) + '" text-anchor="start" font-size="' + fs + '" font-weight="700" fill="' + m.indCfg.color + '">' + esc(txt) + '</text>';
    }
  }
  // X축 눈금 — 구간 길이에 따라 연도 경계(10년 이상) · YYYY.MM(6개월 초과) · MM.DD
  const spanD = m.endT - m.startT;
  const fmtX = t => { const d = ovDay(Math.round(t)); return spanD > 730 ? d.slice(0, 4) : (spanD > 180 ? d.slice(0, 7).replace("-", ".") : d.slice(5).replace("-", ".")); };
  const xticks = narrow ? 3 : 5;
  if (spanD > 730) {
    // 19차: 임의 구간(예: 3.7년)에서도 같은 연도가 두 번 찍히지 않게 연도 경계에만 눈금을 놓는다
    const y0 = new Date(m.startT * 86400000).getUTCFullYear(), y1 = new Date(m.endT * 86400000).getUTCFullYear();
    const stepY = Math.max(1, Math.ceil(Math.max(1, y1 - y0) / (narrow ? 3 : 6)));
    for (let y = y0; y <= y1; y++) {
      if ((y - y0) % stepY !== 0) continue;
      const ty = Math.round(Date.UTC(y, 0, 1) / 86400000);
      if (ty < m.startT - 2 || ty > m.endT) continue;
      const x = X(ty);
      const anchor = x < padL + 20 ? "start" : (x > padL + plotW - 20 ? "end" : "middle");
      s += '<text x="' + x.toFixed(1) + '" y="' + (H - 9) + '" text-anchor="' + anchor + '" font-size="' + fs + '" fill="#94a3b8">' + y + '</text>';
    }
  } else {
    for (let k = 0; k <= xticks; k++) {
      const t = m.startT + spanD * (k / xticks);
      const x = X(t);
      const anchor = k === 0 ? "start" : (k === xticks ? "end" : "middle");
      s += '<text x="' + x.toFixed(1) + '" y="' + (H - 9) + '" text-anchor="' + anchor + '" font-size="' + fs + '" fill="#94a3b8">' + esc(fmtX(t)) + '</text>';
    }
  }
  // 기준선(점선) — 라벨은 선·점 위에 다시 그려 가리지 않게 한다
  let refLabels = "";
  (m.indCfg.refLines || []).forEach(r => {
    if (!isNum(r.value)) return;
    const y = YJ(r.value);
    if (y < padT - 1 || y > H - padB + 1) return;
    s += '<line class="ov-refline" x1="' + padL + '" x2="' + (W - padR) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '" stroke="' + (r.color || "#64748b") + '" stroke-width="1.2" stroke-dasharray="5 4" opacity=".8"/>';
    if (r.label) refLabels += '<text class="ov-refline-label" x="' + (W - padR - 4) + '" y="' + (y - 4).toFixed(1) + '" text-anchor="end" font-size="' + fs + '" font-weight="800" fill="' + (r.color || "#64748b") + '" paint-order="stroke" stroke="#ffffff" stroke-width="2.5">' + esc(r.label) + '</text>';
  });
  // 선 — 지표(오른쪽 축) 먼저, 지수(왼쪽 축) 나중
  const pathOf = (rows, Y) => rows.map((p, i) => (i ? "L" : "M") + X(p.t).toFixed(1) + " " + Y(p.v).toFixed(1)).join(" ");
  if (hasInd) {
    s += '<path d="' + pathOf(m.indRows, YJ) + '" fill="none" stroke="' + m.indCfg.color + '" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"' + (m.indCfg.id === "risk" ? ' stroke-dasharray="5 3"' : '') + '/>';
  }
  s += '<path d="' + pathOf(m.idxRows, YI) + '" fill="none" stroke="' + m.idxCfg.color + '" stroke-width="2.3" stroke-linejoin="round" stroke-linecap="round"/>';
  if (hasInd && m.lastInd) s += '<circle cx="' + X(m.lastInd.t).toFixed(1) + '" cy="' + YJ(m.lastInd.v).toFixed(1) + '" r="3.4" fill="#fff" stroke="' + m.indCfg.color + '" stroke-width="2"/>';
  if (m.lastIdx) s += '<circle cx="' + X(m.lastIdx.t).toFixed(1) + '" cy="' + YI(m.lastIdx.v).toFixed(1) + '" r="3.8" fill="#fff" stroke="' + m.idxCfg.color + '" stroke-width="2.2"/>';
  s += refLabels;
  // 회색 띠 라벨 — 위쪽 두 줄에 배치, 겹치면 건너뜀
  const rowsY = [14, 27];
  const placed = [[], []];
  vis.forEach(v => {
    const wTxt = (v.label.length * (narrow ? 10.5 : 9.6)) + 8;
    const cx = Math.max(padL + wTxt / 2, Math.min(W - padR - wTxt / 2, (v.x0 + v.x1) / 2));
    for (let r = 0; r < 2; r++) {
      const clash = placed[r].some(iv => cx - wTxt / 2 < iv[1] && cx + wTxt / 2 > iv[0]);
      if (!clash) {
        placed[r].push([cx - wTxt / 2, cx + wTxt / 2]);
        s += '<text class="ov-band-label" x="' + cx.toFixed(1) + '" y="' + rowsY[r] + '" text-anchor="middle" font-size="' + fsBand + '" font-weight="700" fill="#64748b">' + esc(v.label) + '</text>';
        break;
      }
    }
  });
  // 크로스헤어·점 (툴팁용, 처음엔 숨김)
  s += '<line id="ov-cross" x1="0" x2="0" y1="' + padT + '" y2="' + (H - padB) + '" stroke="#64748b" stroke-width="1" stroke-dasharray="3 3" opacity="0"/>';
  s += '<circle id="ov-dot-idx" cx="0" cy="0" r="4.6" fill="#fff" stroke="' + m.idxCfg.color + '" stroke-width="2.2" opacity="0"/>';
  if (hasInd) s += '<circle id="ov-dot-ind" cx="0" cy="0" r="4.6" fill="#fff" stroke="' + m.indCfg.color + '" stroke-width="2.2" opacity="0"/>';
  s += '<rect class="ov-hit" x="' + padL + '" y="' + padT + '" width="' + plotW + '" height="' + plotH + '" fill="transparent"/>';
  // 19차: 메인 차트 직접 드래그 확대 선택 사각형 (처음엔 숨김 · pointer-events 없음)
  s += '<rect id="ov-zoom-sel" class="ov-zoom-sel" x="' + padL + '" y="' + padT + '" width="0" height="' + plotH + '" fill="rgba(79,70,229,0.14)" stroke="#4f46e5" stroke-width="1.2" opacity="0" pointer-events="none"/>';
  s += wmSvgLayer(W, H, { padL: padL, padR: padR, padT: padT, padB: padB, url: "tr", scale: 0.11 });
  s += '</svg>';
  return s;
}

let ovTouchPinned = false, ovDocBound = false;
function ovHideTip() {
  const wrap = $("#ov-chart-wrap");
  if (!wrap) return;
  const tip = wrap.querySelector(".ov-tip");
  if (tip) tip.hidden = true;
  const c = wrap.querySelector("#ov-cross"); if (c) c.setAttribute("opacity", "0");
  const di = wrap.querySelector("#ov-dot-idx"); if (di) di.setAttribute("opacity", "0");
  const dj = wrap.querySelector("#ov-dot-ind"); if (dj) dj.setAttribute("opacity", "0");
}
function ovShowAt(ev) {
  const wrap = $("#ov-chart-wrap"), g = ovGeom;
  if (!wrap || !g) return;
  const svg = wrap.querySelector(".ov-svg");
  const tip = wrap.querySelector(".ov-tip");
  if (!svg || !tip || !g.idxRows.length) return;
  const rect = svg.getBoundingClientRect();
  const scale = rect.width / g.W;
  const vx = (ev.clientX - rect.left) / scale;
  let t = g.startT + ((vx - g.padL) / Math.max(1, g.plotW)) * (g.endT - g.startT);
  t = Math.max(g.startT, Math.min(g.endT, t));
  // 지수: 가장 가까운 날짜
  let lo = 0, hi = g.idxRows.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (g.idxRows[mid].t < t) lo = mid + 1; else hi = mid; }
  let i = lo;
  if (i > 0 && Math.abs(g.idxRows[i - 1].t - t) <= Math.abs(g.idxRows[i].t - t)) i -= 1;
  const ip = g.idxRows[i];
  // 지표: 그 날짜 이전의 가장 최근 값(월간·주간 지표도 자연스럽게)
  let ind = null;
  if (g.hasInd) {
    let a = 0, b = g.indRows.length - 1, ans = -1;
    while (a <= b) { const mid2 = (a + b) >> 1; if (g.indRows[mid2].t <= ip.t) { ans = mid2; a = mid2 + 1; } else b = mid2 - 1; }
    if (ans < 0) ans = 0;
    ind = g.indRows[ans];
  }
  const X = tt => g.padL + (Math.max(g.startT, Math.min(g.endT, tt)) - g.startT) / Math.max(1, g.endT - g.startT) * g.plotW;
  const YI = v => g.padT + (1 - (v - g.minIdx) / (g.maxIdx - g.minIdx)) * g.plotH;
  const YJ = v => g.padT + (1 - (v - g.minInd) / (g.maxInd - g.minInd)) * g.plotH;
  const x = X(ip.t);
  const cross = wrap.querySelector("#ov-cross"); if (cross) { cross.setAttribute("x1", x.toFixed(1)); cross.setAttribute("x2", x.toFixed(1)); cross.setAttribute("opacity", "1"); }
  const dIdx = wrap.querySelector("#ov-dot-idx"); if (dIdx) { dIdx.setAttribute("cx", x.toFixed(1)); dIdx.setAttribute("cy", YI(ip.v).toFixed(1)); dIdx.setAttribute("opacity", "1"); }
  const dInd = wrap.querySelector("#ov-dot-ind");
  if (dInd && ind) { dInd.setAttribute("cx", X(ind.t).toFixed(1)); dInd.setAttribute("cy", YJ(ind.v).toFixed(1)); dInd.setAttribute("opacity", "1"); }
  const day = ovDay(ip.t);
  const band = g.bands.filter(b => ip.t >= b.s && ip.t <= b.e)[0];
  let html = '<div class="ov-tip-date num"><b>' + esc(day) + '</b>' + (band ? ' <span class="badge badge-slate">' + (band.nber ? "침체" : "급락") + ' · ' + esc(band.label) + '</span>' : '') + '</div>';
  html += '<div class="ov-tip-row"><i style="background:' + g.idxCfg.color + '"></i><span>' + esc(g.idxCfg.label) + '</span><b class="num">' + esc(fmtNum(ip.v, 2)) + '</b></div>';
  if (ind) {
    const zone = ovZone(g.indCfg, ind.v);
    html += '<div class="ov-tip-row"><i style="background:' + g.indCfg.color + '"></i><span>' + esc(g.indCfg.label) + '</span><b class="num">' + esc(g.indCfg.fmt(ind.v)) + '</b></div>';
    if (zone) html += '<div class="ov-tip-sub">' + esc(zone) + '</div>';
    if (ovDay(ind.t) !== day) html += '<div class="ov-tip-note">지표 기준일 ' + esc(ovDay(ind.t)) + ' (그 날짜 이전의 가장 최근 값)</div>';
  } else {
    html += '<div class="ov-tip-note">' + esc(ovGapMsg(g.fullInd)) + '</div>';
  }
  tip.innerHTML = html;
  tip.hidden = false;
  const wrapRect = wrap.getBoundingClientRect();
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  let left = ev.clientX - wrapRect.left + 14;
  if (left + tw > wrapRect.width - 4) left = ev.clientX - wrapRect.left - tw - 14;
  left = Math.max(4, Math.min(wrapRect.width - tw - 4, left));
  let top = ev.clientY - wrapRect.top - th - 12;
  if (top < 4) top = ev.clientY - wrapRect.top + 16;
  tip.style.left = left.toFixed(1) + "px";
  tip.style.top = top.toFixed(1) + "px";
}
/* ==========================================================================
   19차: 차트 기간 확대·축소 — FRED 스타일 미니 타임라인 브러시 · 메인 차트 드래그 확대 · 버튼 · 날짜 입력
   - state.overlay.period === "custom" 이면 state.overlay.range = { sT, eT } (에포크 일 수) 구간을 그린다
   - 브러시/드래그 중에는 화면 일부(#ov-view · 범례 · 도구 줄)만 다시 그리고 나머지 카드 버튼은 그대로 둔다
   ========================================================================== */
function ovBrushSvg(m) {
  const g = ovGeom, b = g && g.br;
  if (!g || !b || !m.fullIdx || m.fullIdx.length < 2) return "";
  const W = b.W, H = b.H, padL = b.padL, padT = b.padT, plotW = b.plotW, plotH = b.plotH;
  const ds = b.domStart, de = b.domEnd;
  const BX = t => padL + (Math.max(ds, Math.min(de, t)) - ds) / Math.max(1, de - ds) * plotW;
  const BY = v => padT + (1 - (v - b.minV) / Math.max(1e-9, b.maxV - b.minV)) * plotH;
  let s = '<svg class="ov-brush" id="ov-brush" viewBox="0 0 ' + W + ' ' + H + '" role="group" aria-label="기간 선택 미니 타임라인 — 양쪽 손잡이나 가운데 선택 창을 드래그해 확대 구간을 바꿉니다">';
  s += '<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="#f8fafc"/>';
  // 회색 침체·급락 띠 (전체 기간)
  m.bands.forEach(bd => {
    if (bd.e < ds || bd.s > de) return;
    const x0 = BX(Math.max(bd.s, ds)), x1 = Math.max(x0 + 1, BX(Math.min(bd.e, de)));
    s += '<rect x="' + x0.toFixed(1) + '" y="' + padT + '" width="' + (x1 - x0).toFixed(1) + '" height="' + plotH + '" fill="rgba(148,163,184,0.32)"/>';
  });
  // 전체 시계열 미니 프리뷰 (최대 ~360점으로 솎아 그린다)
  const n = m.fullIdx.length, step = Math.max(1, Math.ceil(n / 360));
  let d = "";
  for (let i = 0; i < n; i += step) { const p = m.fullIdx[i]; d += (d ? "L" : "M") + BX(p.t).toFixed(1) + " " + BY(p.v).toFixed(1) + " "; }
  const lp = m.fullIdx[n - 1];
  d += "L" + BX(lp.t).toFixed(1) + " " + BY(lp.v).toFixed(1);
  s += '<path d="' + d + '" fill="none" stroke="' + m.idxCfg.color + '" stroke-opacity="0.5" stroke-width="1.2" stroke-linejoin="round"/>';
  // 연도 눈금
  const y0 = new Date(ds * 86400000).getUTCFullYear(), y1 = new Date(de * 86400000).getUTCFullYear();
  const yrSpan = y1 - y0;
  const yrStep = yrSpan > 26 ? (g.narrow ? 10 : 5) : (yrSpan > (g.narrow ? 14 : 10) ? (g.narrow ? 5 : 2) : (g.narrow ? 2 : 1));
  for (let y = Math.ceil(y0 / yrStep) * yrStep; y <= y1; y += yrStep) {
    const ty = Math.round(Date.UTC(y, 0, 1) / 86400000);
    if (ty < ds || ty > de) continue;
    const x = BX(ty);
    const anchor = x > padL + plotW - 26 ? "end" : "start";
    s += '<text x="' + (anchor === "end" ? x - 2 : x + 2).toFixed(1) + '" y="' + (H - 3) + '" text-anchor="' + anchor + '" font-size="9.5" fill="#94a3b8">' + y + '</text>';
  }
  const sx0 = BX(m.startT), sx1 = Math.max(sx0 + 2, BX(m.endT));
  // 선택 구간 밖은 옅게 가림
  s += '<rect x="' + padL + '" y="' + padT + '" width="' + Math.max(0, sx0 - padL).toFixed(1) + '" height="' + plotH + '" fill="#ffffff" opacity="0.6" pointer-events="none"/>';
  s += '<rect x="' + sx1.toFixed(1) + '" y="' + padT + '" width="' + Math.max(0, padL + plotW - sx1).toFixed(1) + '" height="' + plotH + '" fill="#ffffff" opacity="0.6" pointer-events="none"/>';
  // 트랙(선택 밖 누르면 그 위치로 창 이동)
  s += '<rect class="ov-br-track" data-ov-br="track" x="' + padL + '" y="' + padT + '" width="' + plotW + '" height="' + plotH + '" fill="transparent"/>';
  // 선택 창(가운데 드래그 = 좌우 이동/패닝)
  s += '<rect class="ov-br-win" data-ov-br="pan" x="' + sx0.toFixed(1) + '" y="' + padT + '" width="' + (sx1 - sx0).toFixed(1) + '" height="' + plotH + '" fill="rgba(79,70,229,0.14)" stroke="#4f46e5" stroke-width="1.5" rx="2"/>';
  // 좌우 손잡이 + 터치 영역 — 창이 좁을수록 손잡이 영역을 줄여 가운데(패닝)를 잡을 수 있게 한다
  const selW = sx1 - sx0;
  const tinyWin = selW < 14; // 아주 좁은 창: 손잡이 대신 가운데 패닝만 (크기는 버튼·날짜 입력으로)
  const hW = 10, hHit = Math.min(22, Math.max(10, selW / 2));
  [['l', sx0], ['r', sx1]].forEach(h => {
    const cx = h[1];
    s += '<rect class="ov-br-handle" x="' + (cx - hW / 2).toFixed(1) + '" y="' + (padT - 2) + '" width="' + hW + '" height="' + (plotH + 4) + '" rx="3" fill="#4f46e5" pointer-events="none"/>';
    s += '<line x1="' + cx.toFixed(1) + '" x2="' + cx.toFixed(1) + '" y1="' + (padT + plotH * 0.28).toFixed(1) + '" y2="' + (padT + plotH * 0.72).toFixed(1) + '" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round" opacity="0.9" pointer-events="none"/>';
    if (!tinyWin) s += '<rect class="ov-br-hit" data-ov-br="' + h[0] + '" x="' + (cx - hHit / 2).toFixed(1) + '" y="' + (padT - 4) + '" width="' + hHit.toFixed(1) + '" height="' + (plotH + 8) + '" fill="transparent"/>';
  });
  if (tinyWin) {
    const pw = 28, cxw = (sx0 + sx1) / 2;
    const px = Math.max(padL, Math.min(padL + plotW - pw, cxw - pw / 2));
    s += '<rect class="ov-br-panhit" data-ov-br="pan" x="' + px.toFixed(1) + '" y="' + (padT - 4) + '" width="' + pw + '" height="' + (plotH + 8) + '" fill="transparent"/>';
  }
  s += '</svg>';
  return s;
}

let ovDrag = null, ovDocDragBound = false, ovRafPending = false;
function ovVxOf(el, clientX, vw) {
  const r = el.getBoundingClientRect();
  return (clientX - r.left) / Math.max(1, r.width) * vw;
}
function ovBrushTimeAt(vx) {
  const b = ovGeom && ovGeom.br;
  if (!b) return null;
  const x = Math.max(b.padL, Math.min(b.padL + b.plotW, vx));
  return b.domStart + (x - b.padL) / Math.max(1, b.plotW) * (b.domEnd - b.domStart);
}
// 상태에 구간 저장 — 도메인 전체를 덮으면 "전체(최대)" 프리셋으로 표시한다
function ovStoreRange(sT, eT) {
  const g = ovGeom; if (!g) return;
  const s = Math.round(sT), e = Math.round(eT);
  if (s <= g.domStart && e >= g.domEnd) { state.overlay.period = "all"; state.overlay.range = null; }
  else { state.overlay.period = "custom"; state.overlay.range = { sT: s, eT: e }; }
}
function ovRefreshView() {
  const view = $("#ov-view");
  const m = ovModel();
  if (!view || !m) return;
  view.innerHTML = ovChartSvg(m) + ovBrushSvg(m);
  const tip = $("#ov-tip"); if (tip) tip.hidden = true;
  const lg = $("#ov-legend"); if (lg) lg.innerHTML = ovLegendHtml(m);
  const zr = $("#ov-zoom-row"); if (zr) zr.innerHTML = ovZoomRowHtml(m);
  const rd = $("#ov-read"); if (rd) rd.innerHTML = ovReadHtml(m);
  const nt = $("#ov-note"); if (nt) nt.innerHTML = ovNoteHtml(m);
  $$('#brief-relation [data-action="overlay-period"]').forEach(b => {
    const on = !state.overlay.range && b.getAttribute("data-val") === state.overlay.period;
    b.classList.toggle("active", on); b.setAttribute("aria-pressed", on ? "true" : "false");
  });
  bindOverlayChart();
}
function ovScheduleRefresh() {
  if (ovRafPending) return;
  ovRafPending = true;
  requestAnimationFrame(function () { ovRafPending = false; ovRefreshView(); });
}
function ovSetRange(sT, eT) {
  const g = ovGeom; if (!g) return;
  const r = ovNormRange(sT, eT, g.domStart, g.domEnd);
  if (!r) return;
  ovStoreRange(r.sT, r.eT);
  ovRefreshView();
}
function ovZoomBy(factor) {
  const g = ovGeom; if (!g) return;
  const span = g.endT - g.startT, c = (g.startT + g.endT) / 2;
  const full = g.domEnd - g.domStart;
  const ns = Math.max(Math.min(OV_MIN_SPAN, full), Math.min(full, span * factor));
  if (Math.round(ns) === Math.round(span)) { if (factor > 1) return; }
  const s = Math.round(c - ns / 2);
  ovSetRange(s, s + Math.round(ns));
}
function ovPanBy(dir) {
  const g = ovGeom; if (!g) return;
  const span = g.endT - g.startT;
  const step = Math.max(1, Math.round(span * 0.8));
  const s = g.startT + dir * step;
  if (dir < 0 && g.startT <= g.domStart) return;
  if (dir > 0 && g.endT >= g.domEnd) return;
  ovSetRange(s, s + span);
}
function ovDateToT(v) {
  const m2 = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ""));
  if (!m2) return null;
  return Math.round(Date.UTC(Number(m2[1]), Number(m2[2]) - 1, Number(m2[3])) / 86400000);
}
function ovApplyDateInput(isFrom, val) {
  const g = ovGeom; if (!g) return;
  const t = ovDateToT(val);
  if (t == null) { ovRefreshView(); return; }
  let s = g.startT, e = g.endT;
  if (isFrom) { s = t; if (s >= e) e = s + OV_MIN_SPAN; }
  else { e = t; if (e <= s) s = e - OV_MIN_SPAN; }
  ovSetRange(s, e);
}
function ovBrushDown(ev) {
  const g = ovGeom, b = g && g.br;
  const brush = ev.currentTarget;
  if (!g || !b) return;
  const roleEl = ev.target instanceof Element ? ev.target.closest("[data-ov-br]") : null;
  const role = roleEl ? roleEl.getAttribute("data-ov-br") : null;
  if (!role) return;
  if (ev.pointerType === "mouse" && ev.button !== 0) return;
  if (ev.cancelable) ev.preventDefault();
  ovTouchPinned = false;
  ovHideTip();
  const t = ovBrushTimeAt(ovVxOf(brush, ev.clientX, b.W));
  if (t == null) return;
  let sT = g.startT, eT = g.endT, r = role;
  if (role === "track") {
    const span = eT - sT;
    let ns = t - span / 2;
    ns = Math.max(b.domStart, Math.min(b.domEnd - span, ns));
    sT = ns; eT = ns + span; r = "pan";
    ovStoreRange(sT, eT);
    ovScheduleRefresh();
  }
  ovDrag = { kind: "brush", role: r, t0: t, startT: sT, endT: eT, domStart: b.domStart, domEnd: b.domEnd,
             brW: b.W, lastS: Math.round(sT), lastE: Math.round(eT), moved: false };
}
function ovDocPointerMove(ev) {
  if (!ovDrag) return;
  const g = ovGeom;
  if (!g) return;
  if (ovDrag.kind === "zoom") {
    const svg = ovDrag.svg;
    if (!svg || !svg.isConnected) return;
    const vx = ovVxOf(svg, ev.clientX, g.W);
    ovDrag.curVx = vx;
    if (!ovDrag.moved) {
      if (Math.abs(ev.clientX - ovDrag.startX) < OV_DRAG_PX) return;
      ovDrag.moved = true;
      ovTouchPinned = false;
      ovHideTip();
      svg.classList.add("ov-dragging");
    }
    const sel = svg.querySelector("#ov-zoom-sel");
    if (sel) {
      const x0 = Math.max(g.padL, Math.min(g.padL + g.plotW, Math.min(ovDrag.startVx, vx)));
      const x1 = Math.max(g.padL, Math.min(g.padL + g.plotW, Math.max(ovDrag.startVx, vx)));
      sel.setAttribute("x", x0.toFixed(1));
      sel.setAttribute("width", Math.max(0, x1 - x0).toFixed(1));
      sel.setAttribute("opacity", "1");
    }
    if (ev.cancelable) ev.preventDefault();
    return;
  }
  if (ovDrag.kind === "brush") {
    const bs = $("#ov-brush");
    if (!bs) return;
    const t = ovBrushTimeAt(ovVxOf(bs, ev.clientX, ovDrag.brW));
    if (t == null) return;
    const d = ovDrag;
    let sT = d.startT, eT = d.endT;
    if (d.role === "l") sT = Math.max(d.domStart, Math.min(t, d.endT - OV_MIN_SPAN));
    else if (d.role === "r") eT = Math.min(d.domEnd, Math.max(t, d.startT + OV_MIN_SPAN));
    else if (d.role === "pan") {
      const span = d.endT - d.startT;
      let ns = d.startT + (t - d.t0);
      ns = Math.max(d.domStart, Math.min(d.domEnd - span, ns));
      sT = ns; eT = ns + span;
    }
    if (Math.round(sT) === d.lastS && Math.round(eT) === d.lastE) return;
    d.lastS = Math.round(sT); d.lastE = Math.round(eT);
    d.moved = true;
    ovStoreRange(sT, eT);
    ovScheduleRefresh();
    if (ev.cancelable) ev.preventDefault();
  }
}
function ovDocPointerUp(ev) {
  const d = ovDrag;
  if (!d) return;
  const cancelled = !!(ev && ev.type === "pointercancel");
  if (d.kind === "brush" && ev && ev.type === "pointerup" && ev.clientX != null) ovDocPointerMove(ev);
  ovDrag = null;
  if (d.kind !== "zoom") return;
  const svg = d.svg;
  if (svg && svg.isConnected) {
    svg.classList.remove("ov-dragging");
    if (cancelled) {
      const sel0 = svg.querySelector("#ov-zoom-sel");
      if (sel0) sel0.setAttribute("opacity", "0");
      return;
    }
    if (d.moved) {
      const g = ovGeom;
      if (g) {
        const x0 = Math.max(g.padL, Math.min(g.padL + g.plotW, Math.min(d.startVx, d.curVx)));
        const x1 = Math.max(g.padL, Math.min(g.padL + g.plotW, Math.max(d.startVx, d.curVx)));
        const t0 = g.startT + (x0 - g.padL) / Math.max(1, g.plotW) * (g.endT - g.startT);
        const t1 = g.startT + (x1 - g.padL) / Math.max(1, g.plotW) * (g.endT - g.startT);
        if (t1 - t0 >= Math.min(OV_MIN_SPAN, (g.endT - g.startT) * 0.5)) {
          ovSetRange(t0, t1);
          ovHideTip();
          return;
        }
        const sel = svg.querySelector("#ov-zoom-sel");
        if (sel) sel.setAttribute("opacity", "0");
      }
    }
  }
  // 드래그 없이 터치로 짧게 누르면 기존처럼 툴팁 고정
  if (!d.moved && ev && ev.type === "pointerup" && ev.pointerType === "touch") {
    ovTouchPinned = true;
    ovShowAt(ev);
  }
}
function ovBindDocDrag() {
  if (ovDocDragBound) return;
  ovDocDragBound = true;
  document.addEventListener("pointermove", ovDocPointerMove);
  document.addEventListener("pointerup", ovDocPointerUp);
  document.addEventListener("pointercancel", ovDocPointerUp);
}
function bindOverlayChart() {
  ovBindDocDrag();
  const wrap = $("#ov-chart-wrap");
  if (!wrap) return;
  const svg = wrap.querySelector(".ov-svg");
  if (svg) {
    const at = ev => ovShowAt(ev);
    const leave = ev => { if (ev && ev.pointerType === "touch" && ovTouchPinned) return; ovHideTip(); };
    svg.addEventListener("pointermove", ev => {
      if (ovDrag && ovDrag.kind === "zoom" && ovDrag.moved) return;
      if (ovDrag && ovDrag.kind === "brush") return;
      at(ev);
    });
    // 19차: 메인 차트 위를 가로로 쭉 드래그하면 그 구간으로 확대 (12px 이상 움직일 때만 — 짧으면 호버 툴팁)
    svg.addEventListener("pointerdown", ev => {
      const g = ovGeom;
      if (!g) return;
      if (ev.pointerType === "mouse" && ev.button !== 0) return;
      const vx = ovVxOf(svg, ev.clientX, g.W);
      if (vx < g.padL - 8 || vx > g.padL + g.plotW + 8) return;
      ovDrag = { kind: "zoom", svg: svg, startX: ev.clientX, startVx: vx, curVx: vx, moved: false };
      if (ev.pointerType === "touch") at(ev);
    });
    svg.addEventListener("pointerleave", leave);
  }
  const brush = wrap.querySelector("#ov-brush");
  if (brush) brush.addEventListener("pointerdown", ovBrushDown);
  if (!ovDocBound) {
    ovDocBound = true;
    document.addEventListener("pointerdown", ev => {
      if (!(ev.target instanceof Element) || !ev.target.closest("#ov-chart-wrap")) { ovTouchPinned = false; ovHideTip(); }
    }, true);
  }
}

function ovControlHtml(m) {
  const idxBtns = OV_INDICES.map(x => '<button type="button" class="ov-btn' + (x.id === m.idxCfg.id ? " active" : "") + '" data-action="overlay-index" data-val="' + x.id + '" aria-pressed="' + (x.id === m.idxCfg.id ? "true" : "false") + '">' + esc(x.label) + '</button>').join("");
  const indGroups = OV_TAGS.map(tg => {
    const list = OV_INDICATORS.filter(x => x.tag === tg.key);
    if (!list.length) return "";
    return '<div class="ov-ind-group"><span class="ov-ind-tag">' + esc(tg.label) + '</span><div class="ov-ind-btns">' +
      list.map(x => '<button type="button" class="ov-btn ov-ind-btn' + (x.id === m.indCfg.id ? " active" : "") + '" data-action="overlay-ind" data-val="' + x.id + '" aria-pressed="' + (x.id === m.indCfg.id ? "true" : "false") + '"' + (x.id === m.indCfg.id ? ' style="border-color:' + x.color + ';color:' + x.color + ';background:' + x.color + '14"' : "") + '>' + esc(x.label) + '</button>').join("") +
      '</div></div>';
  }).join("");
  const perBtns = OV_PERIODS.map(p => '<button type="button" class="ov-btn' + (p.key === m.per.key ? " active" : "") + '" data-action="overlay-period" data-val="' + p.key + '" aria-pressed="' + (p.key === m.per.key ? "true" : "false") + '">' + esc(p.label) + '</button>').join("");
  return '<div class="ov-ctl">' +
    '<div class="ov-ctl-row"><span class="ov-ctl-label">📈 시장 지수 <span class="note">왼쪽 축</span></span><div class="seg ov-seg" role="tablist" aria-label="시장 지수 선택">' + idxBtns + '</div></div>' +
    '<div class="ov-ctl-row"><span class="ov-ctl-label">📊 겹쳐볼 지표 <span class="note">오른쪽 축</span></span><div class="ov-ind-groups">' + indGroups + '</div></div>' +
    '<div class="ov-ctl-row"><span class="ov-ctl-label">🗓️ 기간</span><div class="seg ov-seg" role="tablist" aria-label="겹쳐보기 기간">' + perBtns + '</div></div>' +
    '</div>';
}

function ovLegendHtml(m) {
  const idxLast = m.lastIdx, indLast = m.lastInd;
  return '<span class="lg"><span class="sw" style="background:' + m.idxCfg.color + '"></span>' + esc(m.idxCfg.label) + ' <span class="note">(왼쪽 축)</span> <b class="num">' + esc(idxLast ? fmtNum(idxLast.v, 2) : "—") + '</b> <span class="note">' + (idxLast ? ovDay(idxLast.t) : "") + '</span></span>' +
    (indLast
      ? '<span class="lg"><span class="sw" style="background:' + m.indCfg.color + '"></span>' + esc(m.indCfg.label) + ' <span class="note">(오른쪽 축)</span> <b class="num">' + esc(m.indCfg.fmt(indLast.v)) + '</b> <span class="note">' + ovDay(indLast.t) + '</span></span>'
      : '<span class="lg ov-lg-gap"><span class="sw" style="background:' + m.indCfg.color + '"></span>' + esc(m.indCfg.label) + ' <span class="note">(오른쪽 축) — ' + esc(ovGapMsg(m.fullInd)) + '</span></span>') +
    '<span class="lg"><span class="sw ov-sw-gray"></span>회색 영역: 경기침체·주요 급락기 <span class="note">(NBER 공식 침체 + S&amp;P 500 15% 이상 급락)</span></span>';
}
function ovReadHtml(m) {
  const indLast = m.lastInd;
  if (!indLast) {
    // 21차(P1-4): 구간 밖이면 보유 기간을 정확히 안내(잘못된 "시계열 없음" 문구 방지)
    const hasSeries = !!(m.fullInd && m.fullInd.length >= 2);
    return '<p class="ov-read ov-read-gap">' + esc(ovGapMsg(m.fullInd)) +
      (hasSeries ? ' <span class="note">— 기간을 넓히거나 다른 지표를 골라 보세요.</span>' : '') + '</p>';
  }
  const zone = ovZone(m.indCfg, indLast.v);
  return '<p class="ov-read"><b>' + esc(m.indCfg.label) + ' ' + esc(m.indCfg.fmt(indLast.v)) + '</b>' + (zone ? ' — ' + esc(zone) : '') + (m.indCfg.note ? ' · <span class="note">' + esc(m.indCfg.note) + '</span>' : '') + '</p>';
}
function ovNoteHtml(m) {
  const spanTxt = ovDay(m.startT) + " ~ " + ovDay(m.endT);
  return '<p class="note mt-8">표시 구간 ' + esc(spanTxt) + ' (' + esc(m.per.label) + ') · 최근 3년은 일간, 그 이전은 주간 종가로 압축 · 출처: 지수·VIX·MOVE = Yahoo Finance, 금리차 = US Treasury 일간 금리, 경기선행지표 = OECD CLI YoY, 실업률 = US BLS, 통화량 = FRED H.6(DBnomics 경유) · IMF IFS, 스테이블코인 = DefiLlama, MVRV Z = Coin Metrics 자체 계산 · 회색 영역은 NBER 공식 경기침체와 S&amp;P 500 고점 대비 15% 이상 하락 구간만 실제 차트 범위에 맞춰 표시합니다 · 참고용이며 투자 권유가 아닙니다.</p>';
}
// 19차: 확대·축소 도구 줄 — 버튼 5개 + 시작일~종료일 직접 입력(input type=date)
function ovZoomRowHtml(m) {
  const from = ovDay(m.startT), to = ovDay(m.endT), dS = ovDay(m.domStart), dE = ovDay(m.domEnd);
  const span = Math.round(m.endT - m.startT);
  const spanTxt = span >= 365 ? (span / 365.25).toFixed(1) + "년" : span + "일";
  return '<div class="ov-ctl-row ov-zoom-row">' +
    '<span class="ov-ctl-label">🔍 확대·축소 <span class="note">차트 위 드래그</span></span>' +
    '<div class="ov-zoom-tools">' +
      '<div class="ov-zoom-btns" role="group" aria-label="차트 기간 확대·축소">' +
        '<button type="button" class="ov-btn ov-zoom-btn" data-action="overlay-zoom-in" title="현재 구간 가운데를 기준으로 2배 확대">＋ 확대</button>' +
        '<button type="button" class="ov-btn ov-zoom-btn" data-action="overlay-zoom-out" title="현재 구간을 2배로 축소">－ 축소</button>' +
        '<button type="button" class="ov-btn ov-zoom-btn" data-action="overlay-pan" data-val="-1" title="이전 기간으로 이동">◀ 이전</button>' +
        '<button type="button" class="ov-btn ov-zoom-btn" data-action="overlay-pan" data-val="1" title="다음 기간으로 이동">▶ 다음</button>' +
        '<button type="button" class="ov-btn ov-zoom-btn ov-zoom-reset" data-action="overlay-reset" title="전체 기간으로 되돌리기">↺ 전체 초기화</button>' +
      '</div>' +
      '<div class="ov-date-range">' +
        '<label class="ov-date-lbl" for="ov-date-from">시작일</label><input type="date" id="ov-date-from" class="ov-date num" min="' + dS + '" max="' + dE + '" value="' + from + '" aria-label="표시 시작일">' +
        '<span class="ov-date-sep" aria-hidden="true">~</span>' +
        '<label class="ov-date-lbl" for="ov-date-to">종료일</label><input type="date" id="ov-date-to" class="ov-date num" min="' + dS + '" max="' + dE + '" value="' + to + '" aria-label="표시 종료일">' +
        '<span class="ov-span num" id="ov-span">' + esc(spanTxt) + '</span>' +
      '</div>' +
    '</div></div>';
}
function relationCardHtml(r) {
  const m = ovModel();
  const head = '<div class="card-head"><div><h2 class="card-title">📉 증시 지수 × 핵심 지표 겹쳐보기</h2>' +
    '<p class="card-sub">기존 <b>종합위험도와 증시 관계</b> 차트를 업그레이드 — 왼쪽에서 시장 지수(S&amp;P 500 · 나스닥 100 · 다우존스)를, 아래에서 겹쳐 볼 지표를 골라 보세요. 회색 세로 영역은 경기침체·주요 급락기입니다. 차트를 가로로 드래그하거나 차트 아래 미니 타임라인의 손잡이로 기간을 확대·축소할 수 있습니다.</p></div></div>';
  if (!m) return '<section class="card card-pad overlay-card" id="brief-relation" aria-label="증시 지수 × 핵심 지표 겹쳐보기">' + head + '<div class="empty-state">겹쳐보기용 장기 시계열이 아직 없습니다. 다음 데이터 갱신 후 표시됩니다.</div></section>';
  return '<section class="card card-pad overlay-card" id="brief-relation" aria-label="증시 지수 × 핵심 지표 겹쳐보기">' + head + ovControlHtml(m) +
    '<div class="rel-legend ov-legend" id="ov-legend">' + ovLegendHtml(m) + '</div>' +
    '<div class="ov-chart-wrap chart-box" id="ov-chart-wrap"><div class="ov-tip" id="ov-tip" hidden></div><div id="ov-view">' + ovChartSvg(m) + ovBrushSvg(m) + '</div></div>' +
    '<div class="ov-zoom-wrap" id="ov-zoom-row">' + ovZoomRowHtml(m) + '</div>' +
    '<div id="ov-read">' + ovReadHtml(m) + '</div>' +
    '<div id="ov-note">' + ovNoteHtml(m) + '</div>' +
    '</section>';
}


/* ==========================================================================
   18차: 💧 한·미 유동성(통화량) 한눈에 보기 — 오늘의 브리핑
   미국·한국 M1/M2 전년비 · 달러 스테이블코인 시총 · 비트코인 MVRV Z · 연준 스탠스
   ========================================================================== */
function liqVals(compact) { return ((compact && compact.v) || []).map(Number).filter(isFinite); }
function liqBadge(it) {
  if (it.state === "expand") return '<span class="badge badge-good">유동성 확대</span>';
  if (it.state === "contract") return '<span class="badge badge-warn">유동성 수축</span>';
  if (it.state === "flat") return '<span class="badge badge-slate">보합</span>';
  return '<span class="badge badge-slate">' + (it.partial ? "최신 잔액만" : "전년비 미제공") + '</span>';
}
function liqItemHtml(it) {
  const yoyCls = pctCls(it.yoy);
  const vals = liqVals(it.series);
  const color = it.state === "expand" ? "#16a34a" : it.state === "contract" ? "#dc2626" : "#6366f1";
  const spark = vals.length >= 3 ? sparkSvg(vals.slice(-48), { w: 130, h: 34, color: color, area: true }) : "";
  const yoyTxt = it.yoy != null ? it.yoy_display : "—";
  const asOf = '기준 ' + esc(it.as_of_label || "—") + (it.yoy_as_of_label && it.yoy_as_of_label !== it.as_of_label ? ' · 전년비 ' + esc(it.yoy_as_of_label) : '');
  return '<div class="liq-item liq-' + esc(it.state || "unknown") + (it.stale ? " stale" : "") + '" data-liq="' + esc(it.id) + '">' +
    '<div class="liq-h"><span class="liq-region">' + esc(it.region || "") + '</span><b class="liq-name">' + esc(it.short || "") + '</b>' + liqBadge(it) + '</div>' +
    '<div class="liq-subname note">' + esc(it.name || "") + '</div>' +
    '<div class="liq-v num">' + esc(it.display || "—") + '</div>' +
    '<div class="liq-meta"><span class="liq-yoy num ' + yoyCls + '">' + esc(yoyTxt) + '</span><span class="note">전년비</span></div>' +
    (spark ? '<div class="liq-spark">' + spark + '</div>' : '<div class="liq-nospark note">' + esc(it.note || "추이 데이터 준비 중") + '</div>') +
    '<div class="note liq-asof">' + asOf + '</div>' +
    '<div class="note liq-src">' + esc(it.source || "") + '</div>' +
    (it.stale ? '<span class="badge badge-warn">지연</span>' : "") +
    '</div>';
}
function liqMvrvHtml(mv) {
  if (!mv) return "";
  const link = mv.link || "https://www.lookintobitcoin.com/charts/mvrv-zscore/";
  const linkLabel = mv.link_label || "LookIntoBitcoin MVRV Z-Score 차트(무료)";
  if (!mv.ok) {
    return '<div class="liq-mvrv"><div class="liq-mvrv-main"><b>🟠 비트코인 MVRV Z-스코어</b> <span class="badge badge-slate">데이터 준비 중</span> <span class="note">무료 공개 소스에서 받지 못했습니다 — 공식 무료 차트에서 직접 확인하세요.</span></div>' +
      '<a class="btn btn-sm btn-soft" href="' + esc(link) + '" target="_blank" rel="noopener noreferrer">' + esc(linkLabel) + ' ↗</a></div>';
  }
  const cls = mv.zone === "danger" ? "badge-bad" : (mv.zone === "low" || mv.zone === "near_low") ? "badge-good" : "badge-slate";
  const vals = liqVals(mv.series);
  const spark = vals.length >= 3 ? sparkSvg(vals.slice(-120), { w: 140, h: 34, color: "#f97316", area: true }) : "";
  return '<div class="liq-mvrv"><div class="liq-mvrv-main"><b>🟠 비트코인 MVRV Z-스코어 <span class="num">' + esc(mv.display || "—") + '</span></b> <span class="badge ' + cls + '">' + esc(mv.zone_label || "") + '</span>' +
    '<span class="note">기준 ' + esc(mv.as_of_label || mv.as_of || "") + ' · 7 이상 과열 위험 / 0 미만 과매도 / 0~0.5 과매도 경계 / 그 외 중립 · ' + esc(mv.source || "") + ' · ' + esc(mv.formula || "") + '</span></div>' +
    (spark ? '<div class="liq-mvrv-spark">' + spark + '</div>' : "") +
    '<a class="btn btn-sm btn-soft" href="' + esc(link) + '" target="_blank" rel="noopener noreferrer">' + esc(linkLabel) + ' ↗</a></div>';
}
function liquidityCardHtml() {
  const L = DATA && DATA.liquidity;
  if (!L) return "";
  const fed = L.fed || {};
  const items = L.items || [];
  const mv = L.mvrv || {};
  const fedCls = fed.stance === "qt" ? "liq-fed-qt" : fed.stance === "qe" ? "liq-fed-qe" : "liq-fed-neutral";
  const walSpark = sparkSvg(liqVals((fed.walcl || {}).series).slice(-60), { w: 120, h: 30, color: "#4f46e5", area: true });
  const fedBadge = fed.stance === "qe" ? "badge-good" : fed.stance === "qt" ? "badge-warn" : "badge-slate";
  return '<section class="card card-pad liq-card" id="liquidity-card" aria-label="한·미 유동성(통화량) 한눈에 보기">' +
    '<div class="card-head"><div><h2 class="card-title">💧 한·미 유동성(통화량) 한눈에 보기</h2>' +
    '<p class="card-sub">미국·한국 M1(협의통화)·M2(광의통화) 전년비 · 달러 스테이블코인 시총 · 비트코인 MVRV Z-스코어 — 지금 돈이 늘고 있는지 줄고 있는지 한 화면에서 봅니다.</p></div>' +
    '<span class="badge ' + fedBadge + '">🏦 ' + esc(fed.stance_label || "연준 스탠스 —") + '</span></div>' +
    (fed.summary ? '<div class="liq-fed ' + fedCls + '"><div class="liq-fed-main"><b>🏦 연준 스탠스</b> <span class="liq-fed-text">' + esc(String(fed.summary).replace(/^연준 스탠스:\s*/, "")) + '</span>' +
      '<div class="liq-fed-subs"><span class="note">대차대조표 13주 변화율이 −0.3% 이하면 QT, +0.3% 이상이면 QE, 그 사이는 중립으로 판정합니다.</span></div></div>' +
      (walSpark ? '<div class="liq-fed-spark" title="연준 대차대조표 (최근 주간)">' + walSpark + '</div>' : "") + '</div>' : "") +
    '<div class="liq-grid">' + items.map(liqItemHtml).join("") + '</div>' +
    liqMvrvHtml(mv) +
    '<div class="liq-notes">' + (L.notes || []).map(n => '<span class="note">· ' + esc(n) + '</span>').join("") + '</div>' +
    '</section>';
}

/* ==========================================================================
   🧭 거시경제 4사분면 국면 지도 (성장률 모멘텀 × 물가 모멘텀) — 오늘의 브리핑
   - 오건영식 ‘4사분면’(성장 × 물가)을 이 대시보드가 실제로 가진 시장가격 시계열만으로 점수화한다.
   - lookback = 최근 3개월(91일). 각 구성지표 변화를 tanh 로 −100~+100 압축 후 단순 평균.
   - ISM·GDP·CPI 같은 미보유 지표는 지어내지 않고, 금리차·구리/금·S&P500·HY·WTI·10년물·금·달러 프록시를 쓴다.
   - 15차: 4개 국면에 쉬운 설명을 붙이고, 궤적을 1년 전까지 늘렸으며, 3개월/6개월/1년 기간 전환을 넣었다.
   ========================================================================== */
const QUAD_ASSETS = ["주식", "채권", "원자재/금", "달러/현금", "비트코인"];
const QUAD_INFO = {
  goldilocks: {
    label: "골디락스", sub: "성장↑ · 물가↓", svgline: "경기 좋아짐 · 물가 안정",
    easy: "경기는 살아나는데 물가는 잠잠한, 가장 편안한 국면이에요. 주식(성장·기술주)과 장기채가 편합니다.",
    ink: "#15803d", soft: "#dcfce7",
    assets: ["주식(성장·기술주)", "장기채"],
    alloc: [55, 25, 10, 5, 5],
    reason: "성장 모멘텀은 개선되고 물가는 안정된 국면 — 주식(성장·기술주)과 장기채가 유리한 전형적인 ‘골디락스’ 구간입니다.",
  },
  reflation: {
    label: "리플레이션", sub: "성장↑ · 물가↑", svgline: "경기 회복 · 물가 상승",
    easy: "경기가 회복되면서 물가도 같이 오르는 국면이에요. 인플레이션이지만 경기는 좋은 쪽이라 원자재·경기민감주·비트코인이 상대적으로 유리합니다.",
    ink: "#c2410c", soft: "#ffedd5",
    assets: ["원자재", "경기민감·가치주", "비트코인"],
    alloc: [40, 10, 25, 15, 10],
    reason: "성장과 물가가 함께 오르는 국면 — 원자재, 경기민감·가치주, 비트코인 같은 실물·위험자산이 상대적으로 유리합니다.",
  },
  recession: {
    label: "경기침체 / 디플레이션", sub: "성장↓ · 물가↓", svgline: "경기 둔화 · 물가 하락",
    easy: "경기와 물가가 함께 가라앉는 국면이에요. 국채(장기채)·달러·현금성 자산처럼 안전한 곳이 편합니다.",
    ink: "#1d4ed8", soft: "#dbeafe",
    assets: ["국채(장기채)", "달러", "현금성 자산"],
    alloc: [20, 45, 10, 20, 5],
    reason: "성장 모멘텀과 물가 모멘텀이 함께 둔화된 국면 — 국채(장기채)·달러·현금성 자산 중심의 방어적 배분이 어울립니다.",
  },
  stagflation: {
    label: "스태그플레이션", sub: "성장↓ · 물가↑", svgline: "경기 둔화 · 물가 상승",
    easy: "경기는 둔해지는데 물가만 오르는, 가장 까다로운 국면이에요. 금·원자재, 달러·단기채, 방어주로 버티는 구간입니다.",
    ink: "#6b21a8", soft: "#f3e8ff",
    assets: ["금·원자재", "달러·단기채", "방어주"],
    alloc: [20, 20, 30, 25, 5],
    reason: "성장은 둔화되는데 물가 압력은 남아 있는 국면 — 금·원자재, 달러·단기채, 방어주 위주로 대응하는 것이 일반적입니다.",
  },
};
// 15차: 궤적 표시 기간 — 버튼을 누르면 궤적 구간·핀·강조가 즉시 바뀐다.
const QUAD_PERIODS = [
  { key: "3m", label: "3개월", months: 3, trail: [0, 1, 2, 3] },
  { key: "6m", label: "6개월", months: 6, trail: [0, 2, 4, 6] },
  { key: "1y", label: "1년", months: 12, trail: [0, 3, 6, 9, 12] },
];
const QUAD_SCORE_MONTHS = 3;  // 각 시점의 성장·물가 모멘텀은 ‘그 시점까지의 최근 3개월 변화’로 계산한다(방법 고정).
function quadPeriod() {
  return QUAD_PERIODS.filter(p => p.key === state.quadPeriod)[0] || QUAD_PERIODS[2];
}
function quadKey(x, y) {
  if (x >= 0) return y >= 0 ? "reflation" : "goldilocks";
  return y >= 0 ? "stagflation" : "recession";
}
function quadMonthsLabel(m) {
  if (!m) return "지금";
  if (m === 12) return "1년 전";
  return m + "개월 전";
}
function qPoint(series, target) {
  if (!series || !series.length) return null;
  let lo = 0, hi = series.length - 1, ans = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].d <= target) { ans = series[mid]; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}
function qShift(dateStr, days) {
  const d = new Date(dateStr + "T00:00:00Z");
  if (isNaN(d.getTime())) return dateStr;
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}
function qShiftMonths(dateStr, months) {
  const d = new Date(dateStr + "T00:00:00Z");
  if (isNaN(d.getTime()) || !months) return dateStr;
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}
function qPctChg(a, b) { return (a == null || b == null || !isFinite(a) || !isFinite(b) || a === 0 || b === 0) ? null : (b / a - 1) * 100; }
function qScore(value, scale) { return 100 * Math.tanh(value / scale); }
function qFmtSigned(v, d) { const a = Math.abs(v) < 0.5 * Math.pow(10, -d) ? 0 : v; return (a > 0 ? "+" : "") + a.toFixed(d); }
function qAvg(list) { const ok = list.filter(v => isNum(v)); return ok.length ? ok.reduce((s, v) => s + v, 0) / ok.length : null; }

function quadrantScoreAt(endDate, months) {
  const S = (DATA && DATA.series) || {};
  const win = Math.max(1, Math.round((months || QUAD_SCORE_MONTHS) * 30.44));
  const startDate = qShift(endDate, win);
  const growth = [], inflation = [];
  const ps = k => qPoint(S[k], startDate), pe = k => qPoint(S[k], endDate);
  const addRow = (arr, name, score, raw, rawText, detail, asOf) => { arr.push({ name, score: Math.round(score * 10) / 10, raw, rawText, detail, asOf }); };
  // --- 성장 모멘텀 (양수 = 확장, 음수 = 둔화) ---
  const sp0 = ps("spread"), sp1 = pe("spread");
  if (sp0 && sp1) { const d = sp1.v - sp0.v; addRow(growth, "장단기 금리차(10Y−2Y) 변화", qScore(d, 0.5), d, qFmtSigned(d, 2) + "%p", "10Y−2Y " + sp0.v.toFixed(2) + "%p → " + sp1.v.toFixed(2) + "%p", sp1.d); }
  const cu0 = ps("copper"), cu1 = pe("copper"), au0 = ps("gold"), au1 = pe("gold");
  if (cu0 && cu1 && au0 && au1 && au0.v && au1.v) {
    const cg = qPctChg(cu0.v / au0.v, cu1.v / au1.v);
    if (cg != null) addRow(growth, "구리/금 비율 변화", qScore(cg, 8), cg, qFmtSigned(cg, 1) + "%", "구리 $" + cu0.v.toFixed(2) + "→$" + cu1.v.toFixed(2) + " · 금 $" + fmtNum(au0.v, 0) + "→$" + fmtNum(au1.v, 0), cu1.d);
  }
  const sx0 = ps("spx"), sx1 = pe("spx");
  if (sx0 && sx1) { const r = qPctChg(sx0.v, sx1.v); if (r != null) addRow(growth, "S&P 500 수익률", qScore(r, 8), r, qFmtSigned(r, 1) + "%", "S&P 500 " + fmtNum(sx0.v, 0) + " → " + fmtNum(sx1.v, 0), sx1.d); }
  const hy0 = ps("hy"), hy1 = pe("hy");
  if (hy0 && hy1) { const d = (hy1.v - hy0.v) * 100; addRow(growth, "하이일드 스프레드 변화 (역방향)", qScore(-d, 60), d, qFmtSigned(d, 0) + "bp", "HY OAS " + hy0.v.toFixed(2) + "% → " + hy1.v.toFixed(2) + "%" + (hy1.d < endDate ? " (" + hy1.d.slice(5) + " 기준)" : ""), hy1.d); }
  // --- 물가 모멘텀 (양수 = 상승, 음수 = 안정/하락) ---
  const wt0 = ps("wti"), wt1 = pe("wti");
  if (wt0 && wt1) { const r = qPctChg(wt0.v, wt1.v); if (r != null) addRow(inflation, "WTI 유가 변화", qScore(r, 15), r, qFmtSigned(r, 1) + "%", "WTI $" + wt0.v.toFixed(1) + " → $" + wt1.v.toFixed(1), wt1.d); }
  const u0 = ps("us10y"), u1 = pe("us10y");
  if (u0 && u1) { const d = u1.v - u0.v; addRow(inflation, "미국 10년물 금리 변화", qScore(d, 0.6), d, qFmtSigned(d, 2) + "%p", "미 10년물 " + u0.v.toFixed(2) + "% → " + u1.v.toFixed(2) + "%", u1.d); }
  if (au0 && au1) { const r = qPctChg(au0.v, au1.v); if (r != null) addRow(inflation, "금 가격 변화", qScore(r, 12), r, qFmtSigned(r, 1) + "%", "금 $" + fmtNum(au0.v, 0) + " → $" + fmtNum(au1.v, 0), au1.d); }
  const dx0 = ps("dxy"), dx1 = pe("dxy");
  if (dx0 && dx1) { const r = qPctChg(dx0.v, dx1.v); if (r != null) addRow(inflation, "달러 인덱스(DXY) 변화 (역방향)", qScore(-r, 4.5), r, qFmtSigned(r, 1) + "%", "DXY " + dx0.v.toFixed(1) + " → " + dx1.v.toFixed(1), dx1.d); }
  const gx = qAvg(growth.map(c => c.score)), iy = qAvg(inflation.map(c => c.score));
  if (gx == null || iy == null) return null;
  return { date: endDate, startDate, x: Math.round(gx * 10) / 10, y: Math.round(iy * 10) / 10, key: quadKey(gx, iy), growth, inflation };
}

function quadrantModel() {
  if (!DATA) return null;
  const S = DATA.series || {};
  const spx = S.spx || [];
  const refDate = spx.length ? spx[spx.length - 1].d : (DATA.updated_at ? String(DATA.updated_at).slice(0, 10) : null);
  if (!refDate) return null;
  const now = quadrantScoreAt(refDate, QUAD_SCORE_MONTHS);
  if (!now) return null;
  const period = quadPeriod();
  const pts = [];
  period.trail.forEach(months => {
    const target = qShiftMonths(refDate, months);
    const p = months === 0 ? now : quadrantScoreAt(target, QUAD_SCORE_MONTHS);
    if (!p) return;  // 보유 시계열이 없는 과거 구간은 지어내지 않고 건너뛴다
    pts.push({ months: months, label: quadMonthsLabel(months), p: p, now: months === 0 });
  });
  pts.sort((a, b) => b.months - a.months);
  const missing = period.trail.filter(m => !pts.some(x => x.months === m)).map(quadMonthsLabel);
  return { refDate, period: period, now: now, pts: pts, missing: missing };
}

function quadMapMetrics() {
  const VB = 500, plotL = 46, plotT = 10, plotW = 444, plotH = 444;
  return {
    VB, plotL, plotT, plotW, plotH,
    px: x => plotL + ((x + 100) / 200) * plotW,
    py: y => plotT + ((100 - y) / 200) * plotH,
    leftPct: x => (plotL + ((x + 100) / 200) * plotW) / VB * 100,
    topPct: y => (plotT + ((100 - y) / 200) * plotH) / VB * 100,
  };
}

function quadrantChartSvg(m) {
  const mt = quadMapMetrics();
  const px = mt.px, py = mt.py;
  const x0 = mt.plotL, y0 = mt.plotT, w = mt.plotW, h = mt.plotH, cx = x0 + w / 2, cy = y0 + h / 2;
  const fmtS = v => (v > 0 ? "+" : "") + v.toFixed(1);
  const quads = [
    { key: "stagflation", x: x0, y: y0 },
    { key: "reflation", x: cx, y: y0 },
    { key: "recession", x: x0, y: cy },
    { key: "goldilocks", x: cx, y: cy },
  ];
  const rects = quads.map(q => {
    const inf = QUAD_INFO[q.key];
    const tx = q.x + 12;
    const ty = q.y + 26;  // 4개 국면 라벨 모두 각 사분면의 위쪽에 둔다(현재 점·궤적과 겹치지 않게)
    const assetLines = q.key === "goldilocks" ? ["주식(성장·기술주)", "장기채"]
      : q.key === "reflation" ? ["원자재 · 경기민감·가치주", "비트코인"]
      : q.key === "recession" ? ["국채(장기채) · 달러", "현금성 자산"]
      : ["금·원자재 · 달러·단기채", "방어주"];
    const isNow = m.now.key === q.key;
    return '<rect x="' + q.x + '" y="' + q.y + '" width="' + (w / 2) + '" height="' + (h / 2) + '" fill="' + inf.soft + '" opacity="' + (isNow ? "1" : "0.55") + '"/>' +
      '<text x="' + tx + '" y="' + ty + '" font-size="17" font-weight="800" fill="' + inf.ink + '">' + esc(inf.label) + '</text>' +
      '<text x="' + tx + '" y="' + (ty + 17) + '" font-size="12.5" font-weight="700" fill="' + inf.ink + '" opacity="0.9">' + esc(inf.svgline) + '</text>' +
      '<text x="' + tx + '" y="' + (ty + 35) + '" font-size="12.5" fill="#475569">' + esc(assetLines[0]) + '</text>' +
      '<text x="' + tx + '" y="' + (ty + 50) + '" font-size="12.5" fill="#475569">' + esc(assetLines[1]) + '</text>';
  }).join("");
  const grid = [-50, 50].map(v => '<line x1="' + px(v).toFixed(1) + '" y1="' + y0 + '" x2="' + px(v).toFixed(1) + '" y2="' + (y0 + h) + '" stroke="#cbd5e1" stroke-width="1" stroke-dasharray="3 4"/>' +
    '<line x1="' + x0 + '" y1="' + py(v).toFixed(1) + '" x2="' + (x0 + w) + '" y2="' + py(v).toFixed(1) + '" stroke="#cbd5e1" stroke-width="1" stroke-dasharray="3 4"/>').join("");
  const past = m.pts.filter(o => !o.now);
  const poly = m.pts.map(o => px(o.p.x).toFixed(1) + "," + py(o.p.y).toFixed(1)).join(" ");
  const trail = m.pts.length > 1 ? '<polyline class="q-trail" points="' + poly + '" fill="none" stroke="#4f46e5" stroke-width="2.2" stroke-dasharray="5 4" stroke-linecap="round" opacity="0.85"/>' : "";
  const marks = past.map((o, i) => {
    const mx = px(o.p.x), my = py(o.p.y);
    const num = i + 1;
    const anchorEnd = mx > x0 + w - 92;
    const lx = anchorEnd ? mx - 11 : mx + 11;
    return '<circle cx="' + mx.toFixed(1) + '" cy="' + my.toFixed(1) + '" r="9" fill="#fff" stroke="#4f46e5" stroke-width="2"><title>' + o.label + ' (' + o.p.date + ') 성장 ' + fmtS(o.p.x) + ' · 물가 ' + fmtS(o.p.y) + ' → ' + esc(QUAD_INFO[o.p.key].label) + '</title></circle>' +
      '<text x="' + mx.toFixed(1) + '" y="' + (my + 4).toFixed(1) + '" font-size="10.5" font-weight="800" fill="#4338ca" text-anchor="middle" pointer-events="none">' + num + '</text>' +
      '<text x="' + lx.toFixed(1) + '" y="' + (my - 12).toFixed(1) + '" font-size="11.5" font-weight="700" fill="#4338ca" text-anchor="' + (anchorEnd ? "end" : "start") + '" pointer-events="none">' + o.label + '</text>';
  }).join("");
  const nowMark = '<circle class="q-now-dot" cx="' + px(m.now.x).toFixed(1) + '" cy="' + py(m.now.y).toFixed(1) + '" r="8" fill="#4f46e5" stroke="#fff" stroke-width="2.5"><title>지금 (' + m.now.date + ') 성장 ' + fmtS(m.now.x) + ' · 물가 ' + fmtS(m.now.y) + ' → ' + esc(QUAD_INFO[m.now.key].label) + '</title></circle>';
  const aria = "거시경제 4사분면 지도. 현재 성장 모멘텀 " + fmtS(m.now.x) + ", 물가 모멘텀 " + fmtS(m.now.y) + ", 국면 " + QUAD_INFO[m.now.key].label;
  return '<svg class="q-svg" viewBox="0 0 500 500" role="img" aria-label="' + esc(aria) + '">' +
    '<defs><clipPath id="q-plot-clip"><rect x="' + x0 + '" y="' + y0 + '" width="' + w + '" height="' + h + '" rx="12"/></clipPath></defs>' +
    '<g clip-path="url(#q-plot-clip)">' + rects + grid +
    '<line x1="' + x0 + '" y1="' + cy + '" x2="' + (x0 + w) + '" y2="' + cy + '" stroke="#94a3b8" stroke-width="1.6"/>' +
    '<line x1="' + cx + '" y1="' + y0 + '" x2="' + cx + '" y2="' + (y0 + h) + '" stroke="#94a3b8" stroke-width="1.6"/>' +
    trail + marks + nowMark + '</g>' +
    '<rect x="' + x0 + '" y="' + y0 + '" width="' + w + '" height="' + h + '" rx="12" fill="none" stroke="#cbd5e1" stroke-width="1.2"/>' +
    '<text x="' + x0 + '" y="' + (y0 + h + 28) + '" font-size="12" font-weight="700" fill="#475569">← 성장 둔화</text>' +
    '<text x="' + (x0 + w) + '" y="' + (y0 + h + 28) + '" font-size="12" font-weight="700" fill="#475569" text-anchor="end">성장 확장 →</text>' +
    '<text x="' + (x0 + w / 2) + '" y="' + (y0 + h + 28) + '" font-size="11" fill="#94a3b8" text-anchor="middle">성장률 모멘텀</text>' +
    '<text transform="rotate(-90 14 ' + cy + ')" x="14" y="' + cy + '" font-size="12" font-weight="700" fill="#475569" text-anchor="middle">물가 모멘텀 ↑ (아래: 안정·하락)</text>' +
    wmSvgLayer(500, 500, { x: cx, y: cy, url: "tr", scale: 0.085, padL: x0, padT: y0, padR: 500 - x0 - w, padB: 500 - y0 - h }) +
    '</svg>';
}

function quadPeriodBarHtml() {
  const cur = quadPeriod().key;
  const btns = QUAD_PERIODS.map(p => '<button type="button" class="q-period-btn' + (cur === p.key ? " active" : "") + '" data-action="quad-period" data-val="' + p.key + '" aria-pressed="' + (cur === p.key ? "true" : "false") + '">' + esc(p.label) + "</button>").join("");
  return '<div class="q-period" role="group" aria-label="궤적 표시 기간">' +
    '<span class="q-period-label">궤적 기간</span>' + btns + "</div>";
}

function quadGlanceHtml(nowKey) {
  const order = ["goldilocks", "reflation", "recession", "stagflation"];
  return '<div class="q-glance" role="list" aria-label="4개 국면 쉬운 설명">' + order.map(k => {
    const inf = QUAD_INFO[k];
    const on = k === nowKey;
    return '<div class="q-glance-item' + (on ? " now" : "") + '" role="listitem" style="border-color:' + (on ? inf.ink : "#e2e8f0") + ";background:" + (on ? inf.soft : "#fff") + '">' +
      '<div class="q-glance-head"><b style="color:' + inf.ink + '">' + esc(inf.label) + '</b>' +
      '<span class="q-glance-sub">' + esc(inf.sub) + '</span>' + (on ? '<span class="q-glance-now" style="background:' + inf.ink + '">현재</span>' : "") + '</div>' +
      '<p class="q-glance-easy">' + esc(inf.easy) + '</p></div>';
  }).join("") + "</div>";
}

function quadrantCardHtml() {
  const m = quadrantModel();
  if (!m) return "";
  const now = m.now, info = QUAD_INFO[now.key];
  const mt = quadMapMetrics();
  const fmtS = v => (v > 0 ? "+" : "") + v.toFixed(1);
  const svg = quadrantChartSvg(m);
  const fox = '<div class="q-fox" style="left:' + mt.leftPct(now.x).toFixed(2) + '%;top:' + mt.topPct(now.y).toFixed(2) + '%" title="현재 위치 · ' + esc(info.label) + '">' + foxSvg("normal", undefined, 36) + '<span class="q-fox-tag">지금</span></div>';
  const allocRows = QUAD_ASSETS.map((name, i) => {
    const pct = info.alloc[i];
    return '<div class="q-alloc-row"><span class="q-alloc-name">' + esc(name) + '</span>' +
      '<span class="q-alloc-track"><i class="q-alloc-bar q-a' + i + '" style="width:' + pct + '%"></i></span>' +
      '<b class="q-alloc-pct num">' + pct + '%</b></div>';
  }).join("");
  const prefChips = info.assets.map(a => '<span class="chip q-pref-chip">' + esc(a) + '</span>').join("");
  function compBlock(title, avgVal, list) {
    const rows = list.map(c => '<div class="q-comp-row"><div class="q-comp-main"><span class="q-comp-name">' + esc(c.name) + '</span><span class="q-comp-detail">' + esc(c.detail) + '</span></div>' +
      '<span class="q-comp-raw num">' + esc(c.rawText) + '</span><span class="q-comp-score num ' + (c.score > 0 ? "pos" : c.score < 0 ? "neg" : "zero") + '">' + fmtS(c.score) + '</span></div>').join("");
    return '<div class="q-comp-card"><div class="q-comp-head"><span>' + title + '</span><b class="num ' + (avgVal > 0 ? "pos" : avgVal < 0 ? "neg" : "zero") + '">' + fmtS(avgVal) + '</b></div>' + rows + '</div>';
  }
  let pastNum = 0;
  const trajItems = m.pts.map(x => {
    const p = x.p;
    if (x.now) {
      return '<span class="q-traj-chip now" style="border-color:' + info.ink + ';background:' + info.soft + '"><em>지금</em>' + esc(QUAD_INFO[p.key].label) + ' <span class="num">(' + fmtS(p.x) + ', ' + fmtS(p.y) + ')</span></span>';
    }
    pastNum += 1;
    const inf = QUAD_INFO[p.key];
    return '<span class="q-traj-chip" title="' + esc(p.date) + ' 기준"><i class="q-traj-no">' + pastNum + '</i><em>' + esc(x.label) + '</em>' + esc(inf.label) + ' <span class="num">(' + fmtS(p.x) + ', ' + fmtS(p.y) + ')</span></span>';
  }).join('<span class="q-traj-arrow" aria-hidden="true">→</span>');
  const missNote = m.missing.length ? '<p class="note q-miss">보유 시계열이 그 시점까지 닿지 않아 ' + esc(m.missing.join(" · ")) + ' 지점은 표시하지 않았습니다(값을 지어내지 않음).</p>' : "";
  return '<section class="card card-pad quad-card" id="quadrant-card" aria-label="거시경제 4사분면 국면 지도">' +
    '<div class="card-head"><div><h2 class="card-title">🧭 거시경제 4사분면 국면 지도</h2>' +
    '<p class="card-sub">성장률 모멘텀(X) × 물가 모멘텀(Y) · 각 시점의 최근 3개월 변화를 −100~+100 점수로 · 기준 <span class="num">' + esc(m.refDate) + '</span> · 시장가격 프록시 8개 지표</p></div>' +
    '<span class="badge quad-now-badge" style="background:' + info.soft + ';color:' + info.ink + '">현재: ' + esc(info.label) + ' · ' + esc(info.sub) + '</span></div>' +
    quadPeriodBarHtml() +
    '<div class="quad-grid">' +
      '<div class="q-map-wrap"><div class="q-map">' + svg + fox + '</div>' +
      '<div class="q-legend"><span><i class="q-dot q-dot-now"></i>지금</span><span><i class="q-dot q-dot-past"></i>' + esc(quadPeriod().label) + ' 궤적</span><span>X: −100 둔화 ↔ +100 확장</span><span>Y: +100 상승 ↔ −100 안정</span></div></div>' +
      '<div class="quad-side">' +
        '<div class="q-now-line"><span class="q-xy num">현재 좌표 — 성장 <b class="' + (now.x > 0 ? "pos" : "neg") + '">' + fmtS(now.x) + '</b> · 물가 <b class="' + (now.y > 0 ? "pos" : "neg") + '">' + fmtS(now.y) + '</b></span>' +
        '<span class="badge quad-quad-badge" style="background:' + info.soft + ';color:' + info.ink + '">' + esc(info.label) + '</span></div>' +
        '<h3 class="quad-h3">📊 현재 국면 참고 배분 (모델 제안)</h3>' +
        '<div class="q-alloc">' + allocRows + '</div>' +
        '<div class="q-pref"><span class="q-pref-label">이 국면의 선호 자산</span>' + prefChips + '</div>' +
        '<p class="q-reason">' + esc(info.reason) + '</p>' +
        '<p class="note">참고용 모델 제안이며 투자 권유가 아닙니다. 국면별 고정 예시 비중이며 개인의 투자 성향·기간·세금을 반영하지 않았습니다.</p>' +
      '</div>' +
    '</div>' +
    quadGlanceHtml(now.key) +
    '<div class="q-comps">' +
      compBlock("📈 성장 모멘텀 구성 (평균)", now.x, now.growth) +
      compBlock("🔥 물가 모멘텀 구성 (평균)", now.y, now.inflation) +
    '</div>' +
    '<div class="q-traj"><span class="q-traj-title">' + esc(quadPeriod().label) + ' 궤적</span>' + trajItems + '</div>' + missNote +
    '<p class="note q-formula">산출식: 각 구성지표의 최근 3개월 변화를 표준 눈금(금리차 ±0.50%p · 구리/금 ±8% · S&amp;P500 ±8% · HY ±60bp · WTI ±15% · 10년물 ±0.60%p · 금 ±12% · 달러 ±4.5%)으로 나눈 뒤 tanh 로 −100~+100 압축해 성장 4개·물가 4개를 단순 평균합니다. 역방향 지표(하이일드 스프레드, 달러 인덱스)는 부호를 뒤집습니다. 궤적의 과거 지점(①·②…)도 <b>그 시점까지의 최근 3개월 변화</b>로 같은 방법으로 계산했고, 위 버튼은 궤적을 어디까지 보여줄지(3개월·6개월·1년)만 바꿉니다. ISM·GDP·CPI 실시간 지표는 이 대시보드에 없어 쓰지 않았고, 위 8개는 모두 실제 보유 시세·금리 시계열에서 계산한 프록시입니다.</p>' +
  '</section>';
}

/* ==========================================================================
   26차: 🧭 시장 국면(지금이 어느 시기인가)
   - 백엔드 risk.phase(실측 지표 기반 규칙 판정)를 그대로 그리고, 없을 때만 같은 규칙을 JS 로 계산한다.
   - 0~100 종합위험도 스펙트럼(게이지) 위에 현재 위치 핀 + 4단계 위험도 구간 밴드.
   ========================================================================== */
const MARKET_PHASES = [
  { key: "stable", step: 1, emoji: "🟢", label: "안정·확장기", from: 0, to: 35, color: "#16a34a" },
  { key: "caution", step: 2, emoji: "🟡", label: "경계·변곡점", from: 35, to: 55, color: "#ca8a04" },
  { key: "stress", step: 3, emoji: "🟠", label: "스트레스·조정기", from: 55, to: 70, color: "#ea580c" },
  { key: "crisis", step: 4, emoji: "🔴", label: "위기·침체 경보", from: 70, to: 100, color: "#dc2626" },
];
function phaseByKey(k) { return MARKET_PHASES.filter(p => p.key === k)[0] || MARKET_PHASES[1]; }
function phaseIndVal(id) {
  const it = ((DATA && DATA.indicators) || []).filter(x => x.id === id)[0];
  return it && isNum(Number(it.value)) ? Number(it.value) : null;
}
// 백엔드 risk.phase 가 없거나 손상됐을 때만 쓰는 폴백(백엔드 classify_market_phase 와 같은 규칙)
function marketPhaseOf(r) {
  r = r || {};
  if (r.phase && MARKET_PHASES.some(p => p.key === r.phase.key)) return r.phase;
  const score = isNum(r.score) ? r.score : 0;
  const vix = phaseIndVal("vix"), move = phaseIndVal("move"), hy = phaseIndVal("hy"), spread = phaseIndVal("spread");
  const bp = r.breadth && isNum(r.breadth.pct) ? r.breadth.pct : null;
  const spxAbove = !r.spx200 || r.spx200.above !== false;
  const ndxAbove = !r.ndx200 || r.ndx200.above !== false;
  const stage = r.stage || "";
  let key = "stable";
  if (stage === "강한 위험" || (score >= 70 && ((vix != null && vix >= 30) || (move != null && move >= 120) || (hy != null && hy >= 5)))) key = "crisis";
  else if (stage === "비중 축소 검토" || score >= 55 || (vix != null && vix >= 30) || (move != null && move >= 120) || (hy != null && hy >= 4.5) || (bp != null && bp < 40 && (!spxAbove || !ndxAbove))) key = "stress";
  else if (stage === "주의" || score >= 35 || (vix != null && vix >= 20) || (move != null && move >= 80) || (hy != null && hy >= 4.0) || (bp != null && bp < 50) || !spxAbove || !ndxAbove || (spread != null && spread < 0)) key = "caution";
  const def = phaseByKey(key);
  return {
    key: key, step: def.step, emoji: def.emoji, label: def.label, color: def.color,
    title: "지금은 " + def.label + " 시기입니다", headline: "", detail: "",
    reasons: [{ label: "종합위험도", value: String(r.score != null ? r.score : "—") + "점", state: r.zone || "—" }],
    score: r.score, bands: MARKET_PHASES, history: null,
  };
}
function marketPhaseHtml(r) {
  const ph = marketPhaseOf(r);
  const def = phaseByKey(ph.key);
  const bands = (ph.bands && ph.bands.length ? ph.bands : MARKET_PHASES);
  let sc = isNum(r.score) ? r.score : (isNum(ph.score) ? ph.score : null);
  const pinPct = sc == null ? 0 : Math.max(0, Math.min(100, sc));
  const reasons = (ph.reasons || []).map(x =>
    '<li class="phase-reason"><span class="pr-label">' + esc(x.label) + '</span>' +
    '<b class="pr-value num">' + esc(x.value) + '</b>' +
    '<span class="pr-state">' + esc(x.state || "") + "</span></li>").join("");
  const bandSegs = bands.map(b => {
    const w = Math.max(0, (Number(b.to) || 0) - (Number(b.from) || 0));
    return '<span class="pg-band pg-' + esc(b.key) + '" style="width:' + w + '%;background:' + esc(b.color || def.color) + '" title="' + esc((b.emoji || "") + " " + (b.label || "") + " (" + b.from + "~" + b.to + ")") + '"></span>';
  }).join("");
  const ticks = bands.map(b => '<span class="pg-tick num" style="left:' + (Number(b.from) || 0) + '%">' + esc(String(b.from)) + "</span>").join("") +
    '<span class="pg-tick num" style="left:100%">100</span>';
  const legend = bands.map(b =>
    '<span class="pg-leg' + (b.key === ph.key ? " on" : "") + '"><i style="background:' + esc(b.color || def.color) + '"></i>' +
    esc((b.emoji || "") + " " + (b.label || "")) + ' <span class="num">' + esc(String(b.from) + "~" + String(b.to)) + "</span></span>").join("");
  const h = ph.history;
  const hist = h ? '<p class="phase-hist num">📚 ' + esc(h.note || "최근 1년 위험도 지수") + ' <b>' + esc(String(h.index)) + '</b>' +
    (isNum(h.change_pct) ? " (시작 대비 " + (h.change_pct >= 0 ? "+" : "") + h.change_pct + "%)" : "") +
    (h.high ? " · 최고 " + esc(String(h.high.value)) + " (" + esc(h.high.date || "—") + ")" : "") +
    (h.low ? " · 최저 " + esc(String(h.low.value)) + " (" + esc(h.low.date || "—") + ")" : "") + "</p>" : "";
  return '<section class="card card-pad phase-card phase-' + esc(ph.key) + '" id="market-phase" aria-label="시장 국면 — 지금이 어느 시기인가">' +
    '<div class="phase-head"><span class="phase-kicker">🧭 지금이 어느 시기인가</span>' +
    '<span class="phase-step num">' + esc(String(ph.step || def.step)) + ' / 4 단계</span></div>' +
    '<div class="phase-title-row"><span class="phase-badge phase-badge-' + esc(ph.key) + '">' + esc((ph.emoji || def.emoji) + " " + (ph.label || def.label)) + '</span>' +
    '<h2 class="phase-title">' + esc(ph.title || ("지금은 " + def.label + " 시기입니다")) + "</h2></div>" +
    (ph.headline ? '<p class="phase-headline">' + esc(ph.headline) + "</p>" : "") +
    (ph.detail ? '<p class="phase-detail">' + esc(ph.detail) + "</p>" : "") +
    (reasons ? '<ul class="phase-reasons" aria-label="핵심 근거 3가지">' + reasons + "</ul>" : "") +
    '<div class="phase-gauge" role="img" aria-label="종합위험도 0~100 스펙트럼 위 현재 위치 ' + (sc == null ? "—" : sc) + '점">' +
    '<div class="pg-track">' + bandSegs + '</div>' +
    (sc == null ? "" : '<span class="pg-pin' + (pinPct < 12 ? " edge-l" : pinPct > 88 ? " edge-r" : "") + '" style="left:' + pinPct + '%"><span class="pg-pin-label num">현재 ' + esc(String(sc)) + '점</span><span class="pg-pin-dot"></span></span>') +
    '<div class="pg-ticks">' + ticks + "</div></div>" +
    '<div class="phase-legend">' + legend + "</div>" + hist +
    '<p class="note">' + esc(ph.rule || "경보 단계·종합위험도(0~100)·VIX·MOVE·하이일드·시장 폭·200일선·금리차·BTC MVRV Z 실측값으로 판정한 참고용 국면입니다.") + "</p></section>";
}

function renderBriefing() {
  const el = $("#tab-briefing");
  if (!DATA) return;
  const r = DATA.risk || {};
  const b = r.briefing || {};

  const cps = (b.checkpoints || []).map(cp => {
    const toneLabel = { warn: "주의", watch: "관찰", good: "양호" }[cp.tone] || "관찰";
    const badge = riskZoneClass(toneLabel);  // 12차: 라벨 기준 — 주의=호박, 관찰=슬레이트, 양호=초록
    return '<div class="briefing-checkpoint tone-' + esc(cp.tone || "watch") + '">' +
      '<div class="cp-head"><span class="badge ' + badge + '">' + toneLabel + '</span>' + esc(cp.label) + "</div>" +
      '<div class="cp-text">' + esc(cp.text) + "</div></div>";
  }).join("");

  const lines = [r.status_line, r.next_line, r.trend_line].filter(Boolean).map(t => "<li>" + esc(t) + "</li>").join("");

  // 27차: 시장 폭은 '오늘의 시장' 상단의 한 줄 해설 스트립으로 흡수한다 (실데이터 기반)
  const breadthHtml = breadthStripHtml(r);

  // 뉴스 (상위 6건)
  const news = (DATA.news || []).slice(0, 6).map(n => {
    const title = n.titleKo || n.title || "";
    return '<a class="news-card" href="' + esc(n.url || "#") + '" target="_blank" rel="noopener noreferrer">' +
      '<div class="n-top"><span class="badge badge-indigo">' + esc(n.category || "뉴스") + "</span>" + ((n.gurus || []).length ? '<span class="badge badge-warn">' + esc(n.gurus[0]) + "</span>" : "") + "</div>" +
      '<div class="n-title">' + esc(title) + "</div>" +
      '<div class="n-meta">' + esc(n.source || "") + " · " + kst(n.publishedAt) + "</div></a>";
  }).join("");

  // 다가오는 경제 일정
  const nowMs = DATA.updated_at ? new Date(DATA.updated_at).getTime() : Date.now();
  const upcoming = (DATA.calendar || []).filter(ev => {
    const t = new Date(ev.at).getTime();
    return isFinite(t) && t >= nowMs - 12 * 3600 * 1000;
  }).sort((a, b2) => new Date(a.at) - new Date(b2.at)).slice(0, 8);
  const calHtml = upcoming.length ? upcoming.map(ev => {
    const isKr = ev.country === "한국";
    return '<div class="cal-row"><span class="cal-date num">' + esc(kst(ev.at)) + "</span>" +
      '<span class="badge ' + (isKr ? "badge-warn" : "badge-indigo") + '">' + esc(ev.country || "") + "</span>" +
      '<div class="cal-main"><div class="cal-title">' + esc(ev.title) + (ev.major ? ' <span class="badge badge-bad">주요</span>' : "") + "</div>" +
      '<div class="cal-note">' + esc(ev.actualText || ev.note || ev.agency || "") + "</div></div></div>";
  }).join("") : '<div class="empty-state">예정된 주요 경제 일정이 없습니다.</div>';

  // 🦊 펄스 폭스 웰컴 — 위험도에 따라 표정이 바뀐다
  const foxMood = (r.score != null && r.score >= 70) ? "dizzy" : (r.score != null && r.score >= 50 ? "normal" : "happy");
  const foxSeasonNow = resolvedFoxSeason();
  const foxWelcome = '<div class="fox-welcome" id="fox-welcome">' + foxSvg(foxMood, undefined, 84) +
    '<div class="fw-text"><div class="fw-name">🦊 펄스 폭스</div><div class="fw-season">' + FOX_SEASON_NAME[foxSeasonNow] + ' 코스튬</div>' +
    '<div class="fw-tip">' + (foxMood === "dizzy" ? "위험 신호가 켜졌어요, 조심해요!" : foxMood === "normal" ? "차분히 지켜보는 중이에요" : "변동성이 낮아 한숨 돌려요") + '</div></div></div>';

  const sub = ensureSub("briefing");
  el.innerHTML =
    '<div class="page-head"><div><h1 class="page-title">' + esc(subLabel("briefing", sub)) + '</h1>' +
    '<p class="page-sub">' + esc(dataIsStale() ? "저장된 데이터 기준" : (DATA.market_status || "시장 요약")) + " · " + esc(r.as_of_label || "") + " · 규칙 기반 자동 요약</p></div>" +
    '<div class="page-head-right"><span class="badge ' + riskZoneClass(r.zone, r.score) + '">종합위험도 ' + esc(String(r.score != null ? r.score : "—")) + "점 · " + esc(r.zone || "") + "</span></div></div>" +
    subBarHtml("briefing") +
    subOpen("briefing", "risk") +
    marketPhaseHtml(r) +
    '<section class="brief-hero" aria-label="시장 핵심 요약">' +
    '<div class="brief-hero-grid">' +
    '<div class="ring-wrap"><div class="ring">' + ringSvg(r.score) + '<div class="ring-center"><span class="ring-score num">' + esc(String(r.score != null ? r.score : "—")) + '</span><span class="ring-unit">/ 100</span></div></div>' +
    '<div class="ring-meta"><span class="ring-zone">종합위험도 · ' + esc(r.zone || "—") + '</span><span class="ring-regime">' + esc(r.regime || "—") + "</span>" +
    '<span class="note">' + (r.stage ? "경보 단계: " + esc(r.stage) : "") + (r.stage_since ? " (" + esc(r.stage_since) + "~)" : "") + "</span></div></div>" +
    foxWelcome +
    "<div><h2 class=\"brief-headline\">" + esc(b.headline || r.headline || "시장 요약을 준비 중입니다") + "</h2>" +
    '<p class="brief-summary num">' + esc(b.summary || r.summary || "") + "</p>" +
    (lines ? '<ul class="brief-lines">' + lines + "</ul>" : "") +
    '<p class="brief-meta num">' + esc(b.asOfLabel || r.as_of_label || "") + " · " + esc(b.disclaimer || r.disclaimer || "참고용 정보이며 매수·매도 권유가 아닙니다.") + "</p></div>" +
    "</div>" +
    "</section>" +

    // 27차: 거시경제 4사분면 국면 지도는 거시경제 ▸ 전체 지표 요약(핵심 지표 카드 → 4사분면 → 전체 지표 요약 표)으로 이동
    liquidityCardHtml() +
    alertCardHtml(r) +
    signalsCardHtml(r) +
    relationCardHtml(r) +
    "</div>" +

    subOpen("briefing", "market") + radarCardHtml(breadthHtml) +
    (cps ? '<section aria-label="오늘의 시장 체크포인트"><h2 class="section-title">🧭 오늘의 시장 체크포인트</h2>' +
    '<p class="section-sub">종합위험도·장단기 금리차·10년물·VIX·MOVE·CNN 심리·시장 폭·하이일드 스프레드를 점수화해 고른 주목 포인트 3가지입니다.</p>' +
    '<div class="brief-cps" style="margin-top:10px">' + cps + "</div></section>" : "") +

    '<section class="card card-pad" aria-label="주요 뉴스"><div class="card-head"><div><h2 class="card-title">🗞️ 주요 뉴스</h2><p class="card-sub">' + esc((DATA.news_meta || {}).source || "Google News RSS") + " · " + esc((DATA.news_meta || {}).fetchedAtLabel || "") + '</p></div>' +
    '<a class="btn btn-sm btn-soft" href="#tab-research" data-tab="research" data-action="research-jump" data-val="research-news">전체 뉴스 보기 →</a></div><div class="news-grid">' + (news || '<div class="empty-state">표시할 뉴스가 없습니다.</div>') + "</div></section>" +

    '<section class="card card-pad" aria-label="다가오는 경제 일정"><div class="card-head"><div><h2 class="card-title">🗓️ 다가오는 경제 일정</h2><p class="card-sub">한국 시간(KST) 기준 · 공식 발표 일정 위주 · 전체 ' + (DATA.calendar || []).length + '건</p></div>' +
    '<a class="btn btn-sm btn-soft" href="#tab-calendar/month" data-tab="calendar" data-action="research-jump" data-val="research-calendar">전체 캘린더 보기 →</a></div><div class="cal-list">' + calHtml + "</div></section>" +
    "</div>";
  bindOverlayChart();
}

/* ------------------------------ ①-C 주도주 (25차: 오르빗 스타일 양방향 가로 막대 보드) ------------------------------ */
// 25차: 예전 '오늘의 주도주' → '주도주'. 히트맵 타일 3그룹(미국 11개 섹터 · 반도체·빅테크 · 한국 대표 업종)을 이 탭으로 옮겨
// 0% 기준선에서 양쪽으로 뻗는 가로 막대로 다시 그리고, 주요 지수 ETF · 빅테크 · 반도체주 비교 보드를 더했다.
const LEAD_METRICS = [
  { key: "ret", label: "기간 수익률" },
  { key: "dd", label: "고점 대비 하락률" },
];
// 25차: 실측 데이터에서 자동으로 붙는 신호 배지 — 임계값을 넘는 값이 실제로 있을 때만 붙인다(가짜 신호 0).
const LEAD_SIGNALS = [
  { key: "high", label: "신고가", emoji: "🆕", cls: "sig-high" },
  { key: "up", label: "급등", emoji: "🔥", cls: "sig-up" },
  { key: "down", label: "급락", emoji: "🧊", cls: "sig-down" },
  { key: "deep", label: "낙폭과대", emoji: "📉", cls: "sig-deep" },
];
// 급등·급락은 선택 기간 기준(1일 ±3.0%, 그 외 ±5.0%), 신고가·낙폭과대는 52주 고점 대비 하락률 기준
function leadSignalThresholds(period) {
  const move = period === "d1" ? 3.0 : 5.0;
  return { high: -2.0, up: move, down: -move, deep: -25.0 };
}
function leadSignalRuleText() {
  return "신호 기준: 🆕 신고가 52주 고점 대비 ≥ -2.0% · 🔥 급등 선택 기간 ≥ +5.0%(1일 ≥ +3.0%) · 🧊 급락 ≤ -5.0%(1일 ≤ -3.0%) · 📉 낙폭과대 52주 고점 대비 ≤ -25.0%";
}
// 비교 보드 — 실제 추적 유니버스(universe.json · market_data.json)에 있는 종목만 쓴다. 없는 티커는 넣지 않는다.
const LEAD_COMPARE_BOARDS = [
  { key: "index_etf", title: "주요 지수 ETF",
    items: [{ sym: "DIA", label: "다우30" }, { sym: "SPY", label: "S&P500" }, { sym: "QQQ", label: "나스닥100" }, { sym: "MAGS", label: "빅7" }, { sym: "SOXX", label: "반도체" }, { sym: "SMH", label: "반도체 SMH" }],
    footnote: "지수 추종 ETF 실제 종가 기준 — 유니버스에 없는 티커는 넣지 않았습니다." },
  { key: "bigtech", title: "주요 빅테크",
    items: [{ sym: "AAPL" }, { sym: "AMZN" }, { sym: "META" }, { sym: "MSFT" }, { sym: "GOOGL" }, { sym: "TSLA" }, { sym: "NVDA" }],
    footnote: "상장 종목 실측 기준(비상장 제외)" },
  { key: "semis", title: "주요 반도체주",
    items: [{ sym: "MU" }, { sym: "AMD" }, { sym: "INTC" }, { sym: "ASML" }, { sym: "AVGO" }, { sym: "TSM" }, { sym: "NVDA" }],
    footnote: "추적 유니버스에 수록된 상장 종목 실측 기준 — 샌디스크(SNDK)는 유니버스에 없어 제외" },
];

function leadBoards() {
  const out = [];
  ((DATA && DATA.heatmap && DATA.heatmap.groups) || []).forEach(g => out.push({ key: g.key, title: g.title, subtitle: g.subtitle || "", kind: "heat", group: g }));
  LEAD_COMPARE_BOARDS.forEach(b => out.push(Object.assign({ kind: "compare" }, b)));
  return out;
}
function leadBoardKey() {
  const boards = leadBoards();
  if (boards.some(b => b.key === state.leadBoard)) return state.leadBoard;
  return boards.length ? boards[0].key : "";
}
function leadMarketOf(sym) { return /\.(KS|KQ)$/i.test(String(sym || "")) ? "KR" : "US"; }

// 25차: 고점 대비 하락률 — DATA.daily 일간 종가(mergeUniverseDaily 로 유니버스 292종목도 합쳐짐)의 최근 252거래일(1년)을 쓴다.
// 252개가 안 되는 종목은 있는 만큼(보유 기간 전체)만 사용하고, 2개 미만이면 지어내지 않고 null.
function leadDrawdownOf(sym) {
  if (!sym) return null;
  if (Object.prototype.hasOwnProperty.call(leadDdCache, sym)) return leadDdCache[sym];
  const daily = (DATA && DATA.daily) || {};
  const mkt = leadMarketOf(sym);
  const dates = ((daily.dates || {})[mkt]) || [];
  const arr = ((daily.closes || {})[sym]) || null;
  let res = null;
  if (arr && arr.length) {
    const pts = [];
    for (let i = arr.length - 1; i >= 0 && pts.length < 252; i--) {
      if (isNum(arr[i])) pts.push({ d: dates[i] || "", v: arr[i] });
    }
    pts.reverse();
    if (pts.length >= 2) {
      let hi = -Infinity, hiD = "";
      pts.forEach(p => { if (p.v > hi) { hi = p.v; hiD = p.d; } });
      const last = pts[pts.length - 1].v;
      if (hi > 0) res = { dd: (last / hi - 1) * 100, high: hi, highDate: hiD, price: last, n: pts.length };
    }
  }
  leadDdCache[sym] = res;
  return res;
}

// 한 보드의 막대 행 모델 — 값이 없는 항목은 지어내지 않고 건너뛴다. 내림차순 정렬.
// 각 행은 기간별 수익률(r.ret)과 52주 고점 대비 하락률(r.dd)을 함께 들고 있어 신호·툴팁이 같은 실측값을 쓴다.
function leadRowModel(board, metric, period) {
  const rows = [];
  if (board.kind === "heat") {
    ((board.group && board.group.tiles) || []).forEach(t => {
      let ddv = null, ddNote = "";
      if (t.symbol) { const d = leadDrawdownOf(t.symbol); if (d) ddv = d.dd; }
      else if ((t.members || []).length) {
        const vals = t.members.map(s => { const d = leadDrawdownOf(s); return d ? d.dd : null; }).filter(isNum);
        if (vals.length && vals.length === t.members.length) { ddv = vals.reduce((a, b) => a + b, 0) / vals.length; ddNote = "구성 " + vals.length + "종목 동일가중 평균"; }
      }
      const rets = t.ret || {};
      const v = metric === "dd" ? ddv : rets[period];
      if (!isNum(v)) return;
      rows.push({
        id: "hm:" + board.key + ":" + t.key, boardKey: board.key, key: t.key, groupKey: board.key,
        kind: t.kind || "sector", sym: t.symbol || null, members: t.members || [], tile: t, ret: rets,
        name: t.label, sub: t.symbol ? displaySym(t.symbol) : (t.sub || ((t.members || []).length + "종목")),
        value: v, dd: isNum(ddv) ? ddv : null, ddNote: ddNote, metric: metric, period: period,
      });
    });
  } else {
    (board.items || []).forEach(def => {
      const it = BY_SYMBOL[def.sym];
      if (!it) return;
      let ddv = null;
      const d = leadDrawdownOf(def.sym);
      if (d) ddv = d.dd;
      else if (isNum(it.drawdown)) ddv = it.drawdown;
      const v = metric === "dd" ? ddv : (it.ret ? it.ret[period] : null);
      if (!isNum(v)) return;
      rows.push({
        id: "cmp:" + board.key + ":" + def.sym, boardKey: board.key, key: def.sym, groupKey: null,
        kind: it.kind === "etf" ? "etf" : "stock", sym: def.sym, members: [], it: it, ret: it.ret || {},
        name: def.label || stockName(it), sub: displaySym(def.sym),
        value: v, dd: isNum(ddv) ? ddv : null, ddNote: "", metric: metric, period: period,
      });
    });
  }
  rows.sort((a, b) => b.value - a.value);
  return rows;
}

// 25차: 행에 붙을 신호 키 목록 — 실제 값이 임계값을 넘을 때만
function leadRowSignals(r) {
  const th = leadSignalThresholds(r.period);
  const out = [];
  if (isNum(r.dd)) {
    if (r.dd >= th.high) out.push("high");
    if (r.dd <= th.deep) out.push("deep");
  }
  const pv = r.ret ? r.ret[r.period] : null;
  if (isNum(pv)) {
    if (pv >= th.up) out.push("up");
    if (pv <= th.down) out.push("down");
  }
  return out;
}
function leadSignalMeta(key) { return LEAD_SIGNALS.filter(s => s.key === key)[0] || null; }
function leadSignalReason(key, r) {
  const th = leadSignalThresholds(r.period);
  if (key === "high") return "고점 대비 " + fmtPct(r.dd, 1) + " ≥ -2.0%";
  if (key === "deep") return "고점 대비 " + fmtPct(r.dd, 1) + " ≤ -25.0%";
  const pv = r.ret ? r.ret[r.period] : null;
  if (key === "up") return PERIOD_LABEL[r.period] + " " + fmtPct(pv, 1) + " ≥ +" + th.up.toFixed(1) + "%";
  return PERIOD_LABEL[r.period] + " " + fmtPct(pv, 1) + " ≤ -" + Math.abs(th.down).toFixed(1) + "%";
}

function leadBoardSubtitle(board) {
  if (board.kind !== "heat") return board.footnote || "";
  // 데이터(market_data.json)의 히트맵 설명은 예전 '타일' 문구라 화면에는 '막대'로 바꿔 보여 준다.
  return String(board.subtitle || "").replace(/타일/g, "막대");
}

// 25차: 툴팁 — 이름·티커 + 지금 지표(색 점 강조, 소수 3자리) + 기간별 수익률 + 고점 대비 + 현재가/최근 1년 최고
function leadTipHtml(rw) {
  const metric = rw.metric === "dd" ? "dd" : "ret";
  const p = rw.period;
  const it = rw.sym ? BY_SYMBOL[rw.sym] : null;
  const ret = rw.tile ? (rw.tile.ret || {}) : ((it && it.ret) || {});
  const dot = v => (pctCls(v) === "up" ? "#f43f5e" : pctCls(v) === "down" ? "#60a5fa" : "#94a3b8");
  let html = '<div class="ft-title">' + esc(rw.name) +
    (rw.sym ? ' <span class="ft-tag">' + esc(displaySym(rw.sym)) + "</span>" : "") +
    (rw.tile && rw.tile.tag ? ' <span class="ft-tag">' + esc(rw.tile.tag) + "</span>" : "") +
    (!rw.sym && rw.sub ? ' <span class="ft-tag">' + esc(rw.sub) + "</span>" : "") + "</div>";
  html += '<div class="ft-row lead-ft-now"><i style="background:' + dot(rw.value) + '"></i><span>' + (metric === "dd" ? "고점 대비 하락률" : esc(PERIOD_LABEL[p]) + " 수익률") +
    '</span><b class="num ' + pctCls(rw.value) + '">' + fmtPct(rw.value, 3) + "</b></div>";
  const sigs = leadRowSignals(rw);
  sigs.forEach(k => {
    const sm = leadSignalMeta(k);
    if (sm) html += '<div class="ft-row lead-ft-sig"><span>' + sm.emoji + " " + esc(sm.label) + '</span><b class="num">' + esc(leadSignalReason(k, rw)) + "</b></div>";
  });
  RET_KEYS.forEach(k => {
    if (metric === "ret" && k === p) return;
    const v = ret[k];
    if (!isNum(v)) return;
    html += '<div class="ft-row"><span>' + PERIOD_LABEL[k] + ' 수익률</span><b class="num ' + pctCls(v) + '">' + fmtPct(v, 2) + "</b></div>";
  });
  if (metric !== "dd") {
    let ddv = null, ddTxt = "";
    if (rw.sym) { const d = leadDrawdownOf(rw.sym); ddv = d ? d.dd : (it && isNum(it.drawdown) ? it.drawdown : null); }
    else if ((rw.members || []).length) {
      const vals = rw.members.map(s => { const d = leadDrawdownOf(s); return d ? d.dd : null; }).filter(isNum);
      if (vals.length && vals.length === rw.members.length) { ddv = vals.reduce((a, b) => a + b, 0) / vals.length; ddTxt = " (구성 평균)"; }
    }
    if (isNum(ddv)) html += '<div class="ft-row"><span>고점 대비 하락률' + ddTxt + '</span><b class="num ' + pctCls(ddv) + '">' + fmtPct(ddv, 2) + "</b></div>";
  }
  if (rw.sym) {
    const cur = it ? it.currency : (leadMarketOf(rw.sym) === "KR" ? "KRW" : "USD");
    const price = it && isNum(it.price) ? it.price : ((() => { const d = leadDrawdownOf(rw.sym); return d ? d.price : null; })());
    if (isNum(price)) html += '<div class="ft-row"><span>현재가</span><b class="num">' + priceTxt(price, cur) + "</b></div>";
    const d = leadDrawdownOf(rw.sym);
    if (d) html += '<div class="ft-row"><span>최근 1년 최고</span><b class="num">' + priceTxt(d.high, cur) + ' <span class="note">' + esc(d.highDate) + "</span></b></div>";
  }
  let note = "";
  if (rw.kind === "sector" && rw.sym) note = "대표 ETF " + displaySym(rw.sym) + " 1종목의 실제 종가 기준" + ((rw.members || []).length ? " · 대표 종목 " + rw.members.length + "개는 예시" : "");
  else if (rw.kind === "etf") note = "ETF " + displaySym(rw.sym) + " 실제 종가 기준";
  else if (rw.kind === "stock") note = "종목 실제 종가 기준";
  else if ((rw.members || []).length) {
    const names = rw.members.map(s => (BY_SYMBOL[s] ? stockName(BY_SYMBOL[s]) : displaySym(s))).join("·");
    note = "구성 " + rw.members.length + "종목(" + names + ") 동일가중 평균" + (metric === "dd" || /평균/.test(rw.ddNote || "") ? " · 고점 대비는 종목별 하락률 평균" : "");
  }
  if (metric === "dd") note += (note ? " · " : "") + "최근 1년(252거래일) 최고 종가 대비 현재가";
  if (note) html += '<div class="ft-note">' + esc(note) + "</div>";
  return html;
}

// 25차: 막대 한 줄 — 가운데 0% 기준선, 양의 값은 오른쪽(빨강), 음의 값은 왼쪽(파랑), 막대 끝에 소수 2자리 라벨
function leadBarRowHtml(r, maxAbs, period) {
  const v = r.value;
  const ratio = Math.max(0, Math.min(1, Math.abs(v) / (maxAbs || 1)));
  const w = v === 0 ? 0 : Math.max(1.6, ratio * 100);
  const cls = pctCls(v);
  const label = fmtPct(v, 2);
  const unit = r.metric === "dd" ? "고점 대비 하락률" : PERIOD_LABEL[period] + " 수익률";
  const bar = '<span class="ldb-bar ' + cls + '" style="width:' + w.toFixed(2) + '%"></span>';
  const val = '<span class="ldb-val ' + cls + ' num">' + label + "</span>";
  const left = v < 0 ? val + bar : "";
  const right = v >= 0 ? bar + val : "";
  const sigs = leadRowSignals(r);
  const sigHtml = sigs.length ? '<span class="ldb-sigs">' + sigs.map(k => {
    const sm = leadSignalMeta(k);
    return sm ? '<span class="ldb-sig ' + sm.cls + '">' + sm.emoji + " " + esc(sm.label) + "</span>" : "";
  }).join("") + "</span>" : "";
  return '<button type="button" class="ldb-row' + (sigs.length ? " has-sig" : "") + '" role="listitem" data-action="lead-row" data-lead-id="' + esc(r.id) + '" data-signals="' + esc(sigs.join(" ")) + '" aria-label="' +
    esc(r.name + " " + r.sub + " " + unit + " " + label + (sigs.length ? " · " + sigs.map(k => { const sm = leadSignalMeta(k); return sm ? sm.label : k; }).join(", ") : "")) + '">' +
    '<span class="ldb-name"><span class="ldb-name-line"><span class="ldb-label">' + esc(r.name) + '</span><span class="ldb-sub num">' + esc(r.sub) + "</span></span>" + sigHtml + "</span>" +
    '<span class="ldb-track"><span class="ldb-zero" aria-hidden="true"></span>' +
      '<span class="ldb-half ldb-half-l">' + left + "</span>" +
      '<span class="ldb-half ldb-half-r">' + right + "</span>" +
    "</span></button>";
}

function leadBarsCardHtml() {
  if (!DATA) return "";
  const boards = leadBoards();
  const bk = leadBoardKey();
  const board = boards.filter(b => b.key === bk)[0];
  if (!board) return "";
  const metric = state.leadMetric === "dd" ? "dd" : "ret";
  const period = RET_KEYS.indexOf(state.leadPeriod) >= 0 ? state.leadPeriod : "d1";
  const rows = leadRowModel(board, metric, period);
  LEAD_REG = {};
  rows.forEach(r => { LEAD_REG[r.id] = r; });
  // 25차: 신호별 건수(필터와 무관하게 보드 전체 기준) + 선택한 신호만 추려 막대로 그린다
  const sigCount = { high: 0, up: 0, down: 0, deep: 0 };
  const rowSigs = {};
  rows.forEach(r => { const s = leadRowSignals(r); rowSigs[r.id] = s; s.forEach(k => { sigCount[k] += 1; }); });
  const sigFilter = LEAD_SIGNALS.some(s => s.key === state.leadSignal) ? state.leadSignal : "all";
  const shown = sigFilter === "all" ? rows : rows.filter(r => rowSigs[r.id].indexOf(sigFilter) >= 0);
  const maxAbs = shown.reduce((m, r) => Math.max(m, Math.abs(r.value)), 0) || 1;
  const metricSeg = LEAD_METRICS.map(x => '<button type="button" class="' + (metric === x.key ? "active" : "") + '" role="tab" aria-selected="' + (metric === x.key ? "true" : "false") + '" data-action="lead-metric" data-val="' + x.key + '">' + esc(x.label) + "</button>").join("");
  const boardSeg = boards.map(b => '<button type="button" class="' + (bk === b.key ? "active" : "") + '" role="tab" aria-selected="' + (bk === b.key ? "true" : "false") + '" data-action="lead-board" data-val="' + esc(b.key) + '">' + esc(b.title) + "</button>").join("");
  const periodSeg = metric === "ret"
    ? '<div class="lead-control-block"><span class="toolbar-label">기간</span><div class="seg seg-sm lead-period-seg" role="tablist" aria-label="주도주 기간">' +
      RET_KEYS.map(k => '<button type="button" class="' + (period === k ? "active" : "") + '" role="tab" aria-selected="' + (period === k ? "true" : "false") + '" data-action="lead-period" data-val="' + k + '">' + PERIOD_LABEL[k] + "</button>").join("") + "</div></div>"
    : '<div class="lead-control-block"><span class="lead-dd-chip">📉 최근 52주(1년 거래일) 최고가 대비 현재가</span></div>';
  const metricWord = metric === "dd" ? "고점 대비 하락률" : PERIOD_LABEL[period] + " 수익률";
  // 신호 필터 칩 바 — 전체 · 신고가 · 급등 · 급락 · 낙폭과대 (각 건수 배지)
  const sigChips = '<button type="button" class="lead-sig-chip' + (sigFilter === "all" ? " active" : "") + '" data-action="lead-signal" data-val="all" aria-pressed="' + (sigFilter === "all" ? "true" : "false") + '">전체 <b class="num">' + rows.length + "</b></button>" +
    LEAD_SIGNALS.map(s => '<button type="button" class="lead-sig-chip ' + s.cls + (sigFilter === s.key ? " active" : "") + '" data-action="lead-signal" data-val="' + s.key + '" aria-pressed="' + (sigFilter === s.key ? "true" : "false") + '">' + s.emoji + " " + esc(s.label) + ' <b class="num">' + sigCount[s.key] + "</b></button>").join("");
  // 한 줄 자동 시장 요약 — 실측 값에서 바로 계산 (강세 1위 · 약세 1위 / 하락률 보기에서는 선방·낙폭 1위 / 신고가 근접 N곳)
  let summaryChips = "";
  if (rows.length) {
    const top = rows[0], bot = rows[rows.length - 1];
    if (metric === "dd") {
      summaryChips += '<span class="lead-sum-chip">🛡️ 선방 1위 <b>' + esc(top.name) + ' <span class="num ' + pctCls(top.value) + '">' + fmtPct(top.value, 1) + "</span></b></span>";
      if (rows.length > 1) summaryChips += '<span class="lead-sum-chip">📉 낙폭 최대 <b>' + esc(bot.name) + ' <span class="num ' + pctCls(bot.value) + '">' + fmtPct(bot.value, 1) + "</span></b></span>";
    } else {
      summaryChips += '<span class="lead-sum-chip up">🔥 강세 1위 <b>' + esc(top.name) + ' <span class="num">' + fmtPct(top.value, 1) + "</span></b></span>";
      if (rows.length > 1) summaryChips += '<span class="lead-sum-chip ' + (bot.value < 0 ? "down" : "flat") + '">' + (bot.value < 0 ? "🧊 약세 1위" : "▽ 최하위") + ' <b>' + esc(bot.name) + ' <span class="num">' + fmtPct(bot.value, 1) + "</span></b></span>";
    }
    if (sigCount.high > 0) summaryChips += '<span class="lead-sum-chip sig-high">🆕 신고가 근접 <b class="num">' + sigCount.high + "곳</b></span>";
  }
  const chartHtml = shown.length
    ? '<div class="lead-chart wm-box" role="list" aria-label="' + esc(board.title + " " + metricWord + " 가로 막대") + '">' + shown.map(r => leadBarRowHtml(r, maxAbs, period)).join("") + "</div>"
    : (rows.length
      ? '<div class="empty-state lead-empty"><b>현재 해당 신호 종목 없음</b>' + esc((leadSignalMeta(sigFilter) || {}).label || "") + " 신호가 붙은 항목이 이 보드에 없습니다. 다른 신호나 보드를 골라 보세요.</div>"
      : '<div class="empty-state"><b>표시할 실측 데이터가 없습니다</b>' + (board.kind === "compare" ? "전체 종목 데이터(data/universe.json)를 불러오면 표시됩니다." : "다른 보드나 기간을 선택해 보세요.") + "</div>");
  const subTxt = leadBoardSubtitle(board);
  const calcNote = metric === "dd"
    ? "고점 대비 하락률 = 최근 1년(252거래일) 최고 종가 대비 현재 종가 — 모두 0% 이하라 왼쪽 파랑 막대만, 덜 빠진 순으로 표시합니다."
    : "기간 수익률 = 실제 일간 종가 기준 — 값이 없는 종목은 표시하지 않습니다.";
  const footParts = [subTxt, calcNote, leadSignalRuleText()].filter(Boolean).join(" · ");
  return '<section class="card card-pad lead-card" aria-label="주도주 가로 막대">' +
    '<div class="card-head lead-head"><div><h3 class="card-title">📊 주도주 가로 막대</h3>' +
    '<p class="card-sub">가운데 0% 기준선에서 오른쪽 빨강 = 상승 · 왼쪽 파랑 = 하락(한국식) · 위에서부터 큰 값 내림차순. 막대를 누르면 상세가 열립니다.</p></div>' +
    '<div class="seg seg-sm lead-metric-seg" role="tablist" aria-label="주도주 지표">' + metricSeg + "</div></div>" +
    '<div class="lead-controls">' +
      '<div class="lead-control-block"><span class="toolbar-label">보드</span><div class="seg seg-sm lead-board-seg" role="tablist" aria-label="주도주 보드">' + boardSeg + "</div></div>" +
      periodSeg +
    "</div>" +
    '<div class="lead-board-meta"><b class="lead-board-title">' + esc(board.title) + '</b><span class="badge badge-slate num">' + rows.length + '개 · ' + esc(metricWord) + '</span><span class="lead-sig-note note">급등·급락 신호는 선택 기간(' + esc(PERIOD_LABEL[period]) + ') 기준</span></div>' +
    (summaryChips ? '<div class="lead-summary" aria-label="한 줄 시장 요약">' + summaryChips + "</div>" : "") +
    '<div class="lead-sigbar" role="group" aria-label="신호 필터"><span class="toolbar-label">신호</span>' + sigChips + "</div>" +
    chartHtml +
    '<div class="lead-legend"><span class="lead-lg"><i class="lead-sw up" aria-hidden="true"></i>상승 · 오른쪽 빨강</span><span class="lead-lg"><i class="lead-sw down" aria-hidden="true"></i>하락 · 왼쪽 파랑</span>' +
      '<span class="note">· 가운데 세로선 = 0% · 막대 길이는 가장 큰 절대값 기준 비례 · 값은 소수 2자리, 터치·호버 툴팁은 소수 3자리</span></div>' +
    '<p class="lead-foot note">' + esc(footParts) + '</p>' +
    (state.heatDrill ? '<div id="lead-drill">' + heatDrillHtml() + "</div>" : "") +
    "</section>";
}

function moversSubviewHtml() {
  if (!DATA) return "";
  const mvUniverse = UNIVERSE.filter(it => {
    if (state.moversUniverse === "all") return true;
    return it.kind === state.moversUniverse;
  }).filter(it => it.ret && isNum(it.ret[state.moversPeriod]));
  const sorted = mvUniverse.slice().sort((a, b2) => (b2.ret[state.moversPeriod] || 0) - (a.ret[state.moversPeriod] || 0));
  const top10 = sorted.slice(0, 10), bottom10 = sorted.slice(-10).reverse();
  function moverRow(it, idx, up) {
    const v = it.ret[state.moversPeriod];
    return '<button type="button" class="mover-row ' + (up ? "up" : "down") + '" data-action="open-detail" data-sym="' + esc(it.symbol) + '">' +
      '<span class="rank-badge num">' + (idx + 1) + "</span>" +
      '<span class="mover-main"><span class="mover-name">' + esc(stockName(it)) + '</span><span class="mover-sub">' + esc(displaySym(it.symbol)) + " · " + priceTxt(it.price, it.currency) + "</span></span>" +
      '<span class="mover-ret ' + (up ? "up" : "down") + '">' + fmtPct(v, 1) + "</span></button>";
  }
  const moversHead = '<div class="card-head"><div><h3 class="card-title">🚀 상승 · 하락 주도주 Top 10</h3><p class="card-sub">' +
    (state.moversUniverse === "stock" ? "미국 대형주 + 국내 대표주 " : state.moversUniverse === "etf" ? "추적 ETF " : "전체 추적 종목 ") +
    mvUniverse.length + "개 중 " + PERIOD_LABEL[state.moversPeriod] + " 수익률 순</p></div>" +
    '<div class="seg seg-sm" role="tablist" aria-label="주도주 기간">' +
    RET_KEYS.slice(0, 5).map(k => '<button type="button" class="' + (state.moversPeriod === k ? "active" : "") + '" data-action="set-period" data-set="moversPeriod" data-val="' + k + '">' + PERIOD_LABEL[k] + "</button>").join("") +
    "</div></div>" +
    '<div class="seg seg-sm" style="margin-bottom:10px" role="tablist" aria-label="주도주 대상">' +
    [["stock", "주식"], ["etf", "ETF"], ["all", "전체"]].map(x => '<button type="button" class="' + (state.moversUniverse === x[0] ? "active" : "") + '" data-action="set-period" data-set="moversUniverse" data-val="' + x[0] + '">' + x[1] + "</button>").join("") +
    "</div>";
  const moversHtml = '<div class="grid-2">' +
    '<div class="card card-pad"><h4 class="card-title" style="margin-bottom:6px"><span class="badge badge-up">▲ 상승 Top 10</span></h4><div class="mover-list">' + top10.map((it, i) => moverRow(it, i, true)).join("") + "</div></div>" +
    '<div class="card card-pad"><h4 class="card-title" style="margin-bottom:6px"><span class="badge badge-down">▼ 하락 Top 10</span></h4><div class="mover-list">' + bottom10.map((it, i) => moverRow(it, i, false)).join("") + "</div></div>" +
    "</div>";
  return '<div class="subview-stack">' + leadBarsCardHtml() + '<section class="card card-pad" aria-label="주도주">' + moversHead + moversHtml + "</section></div>";
}

/* ==========================================================================
   ② 섹터·종목 — 섹터 순환매(RRG) · 주도주 · 종목 검색 · 종목 비교 · 리스크-수익률 산점도
   ========================================================================== */
function renderSector() {
  const el = $("#tab-sector");
  if (!DATA) return;
  if (typeof floatTipHideAll === "function") floatTipHideAll();
  const sub = ensureSub("sector");
  const subDesc = sub === "heatmap" ? "섹터 순환매 — RRG 4사분면 지도로 지금 주도·쉬는 중·반등 준비·소외 섹터를 보고, 바통 터치 타임라인으로 월별 1위 교대를 봅니다. 섹터 가로 막대는 '주도주' 탭에 있습니다."
    : sub === "movers" ? "미국 11개 섹터 · 반도체·빅테크 · 한국 대표 업종과 주요 지수 ETF · 빅테크 · 반도체주를 0% 기준 양방향 가로 막대로 비교하고, 상승·하락 주도주 Top 10을 봅니다."
    : sub === "screener" ? "미국 대형주·ETF와 국내 대표주·ETF " + UNIVERSE.length + "개를 기간 수익률·RSI·52주 신고가 근접 조건으로 골라 보세요."
    : sub === "scatter" ? "연환산 변동성(X)과 1년 수익률(Y)을 한 지도에서 비교해 고수익·저변동 우량 영역을 찾습니다."
    : "2~4개 종목을 골라 시작값을 100으로 맞춘 정규화 수익률을 겹쳐 보고, 핵심 지표를 나란히 비교합니다.";
  const right = sub === "screener" ? screenerViewSegHtml() : "";
  el.innerHTML =
    '<div class="page-head"><div><h1 class="page-title">' + esc(subLabel("sector", sub)) + "</h1>" +
    '<p class="page-sub">' + esc(subDesc) + "</p></div>" +
    (right ? '<div class="page-head-right">' + right + "</div>" : "") + "</div>" +
    subBarHtml("sector") +
    subOpen("sector", "heatmap") + heatmapSubviewHtml() + "</div>" +
    subOpen("sector", "movers") + moversSubviewHtml() + "</div>" +
    subOpen("sector", "screener") + screenerSubviewHtml() + "</div>" +
    subOpen("sector", "compare") + compareSubviewHtml() + "</div>" +
    subOpen("sector", "scatter") + scatterCardHtml() + "</div>";
  renderScreenerResults();
}

// 기존 핸들러 호환 진입점 — 섹터·종목 탭 전체를 다시 그린다.
function renderHeatmap() { renderSector(); }
function renderScreener() { renderSector(); }
function renderCompare() { renderSector(); }

/* ==========================================================================
   ③ 시장 · 섹터 데이터 헬퍼 (25차: 타일 그룹은 '주도주' 탭 가로 막대로 이동 — 여기에는 섹터 상세 드릴다운 헬퍼만 남긴다)
   ========================================================================== */
function setupHeatmapData() {
  return (DATA && DATA.heatmap) || { groups: [] };
}

function findHeatTile(groupKey, tileKey) {
  const hm = setupHeatmapData();
  for (const g of hm.groups || []) {
    if (groupKey && g.key !== groupKey) continue;
    for (const t of g.tiles || []) if (t.key === tileKey) return { group: g, tile: t };
  }
  return null;
}

// 16차: 화면 상단에 🔄 섹터 로테이션 지도(RRG) + 4국면 요약, 아래에 바통 터치 타임라인
// 25차: 히트맵 타일(미국 11개 섹터 · 반도체·빅테크 · 한국 대표 업종)은 주도주 탭의 가로 막대로 옮겼다.
//      이 화면(섹터 순환매)에는 RRG 4사분면 · 4국면 요약 · 바통 터치 타임라인만 남긴다.
function heatmapSubviewHtml() {
  if (!DATA) return "";
  return '<div class="subview-stack">' +
    rotRotationTopHtml() +
    '<div class="rot-asof note">섹터 순환매 기준일 ' + esc(kst((DATA.heatmap || {}).asOf || (DATA.leaders || {}).asOf)) + ' KST · 일간 종가에서 브라우저가 직접 계산 (추가 외부 호출 0건)</div>' +
    rotTimelineCardHtml() +
    "</div>";
}

// 24차: 드릴다운 카드에 '계산 기준'을 명시 — 등락률·차트가 대표 종목 평균이 아니라 ETF(또는 구성 종목 평균) 기준임을 분명히
function heatDrillBasisHtml(t, memberCount) {
  if (!t || t.kind !== "sector") return "";
  let who = "", note = "";
  if (t.symbol && BY_SYMBOL[t.symbol]) {
    const it = BY_SYMBOL[t.symbol];
    const isEtf = it.kind === "etf";
    const code = displaySym(t.symbol);
    const longName = etfBasisName(t.symbol, it);
    who = '<b>' + esc(code) + "</b> (" + esc(longName + (isEtf ? " 전체 가격" : " 종가")) + ")";
    note = isEtf
      ? "위 기간 등락률과 아래 차트는 " + esc(code) + " 1종목의 실제 종가 기준" + (memberCount ? " — 아래 대표 종목 " + memberCount + "개는 예시이며 평균 계산에 넣지 않습니다." : ".")
      : "";
  } else if ((t.members || []).length) {
    const names = (t.members || []).map(s => (BY_SYMBOL[s] ? stockName(BY_SYMBOL[s]) : displaySym(s)));
    who = "구성 종목 <b>" + names.length + "개</b> 동일가중 평균 (" + esc(names.join("·")) + ")";
    note = "이 업종 타일은 위 구성 종목의 등락률을 똑같이 평균한 값입니다.";
  } else {
    return "";
  }
  return '<div class="drill-basis" id="drill-basis">📌 계산 기준: ' + who + (note ? " · " + note : "") + "</div>";
}

function heatDrillHtml() {
  if (!state.heatDrill) return "";
  const found = findHeatTile(state.heatDrill.groupKey, state.heatDrill.tileKey);
  if (!found) return "";
  const t = found.tile;
  const p = state.heatPeriod;
  const members = (t.members || []).map(s => BY_SYMBOL[s]).filter(Boolean);
  const related = (t.related || []).map(s => BY_SYMBOL[s]).filter(Boolean);
  const stats = RET_KEYS.map(k => '<span class="chip num"><b>' + PERIOD_LABEL[k] + "</b> " + fmtPct(t.ret ? t.ret[k] : null) + "</span>").join("");

  let memberTable = "";
  if (members.length) {
    memberTable = '<div class="drill-subhead">' + (t.kind === "sector" ? "이 섹터의 대표 종목 " + members.length + "개 (예시)" : "구성 종목") + "</div>" +
      '<div class="table-wrap"><table class="tbl"><thead><tr><th>종목</th><th class="r">현재가</th>' +
      RET_KEYS.map(k => '<th class="r">' + PERIOD_LABEL[k] + "</th>").join("") +
      '<th class="r">RSI(14)</th><th class="r">52주 위치</th></tr></thead><tbody>' +
      members.map(m => {
        const rsi = isNum(m.rsi14) ? m.rsi14 : null;
        const rsiBadge = rsi == null ? "" : rsi <= 30 ? ' <span class="badge badge-down">과매도</span>' : rsi >= 70 ? ' <span class="badge badge-up">과매수</span>' : "";
        return '<tr class="clickable" data-action="open-detail" data-sym="' + esc(m.symbol) + '">' +
          '<td><span class="t-name">' + esc(stockName(m)) + '</span><span class="t-sym">' + esc(displaySym(m.symbol)) + "</span></td>" +
          '<td class="r num">' + priceTxt(m.price, m.currency) + "</td>" +
          RET_KEYS.map(k => '<td class="r num ' + pctCls(m.ret ? m.ret[k] : null) + (k === p ? " " : "") + '" style="font-weight:' + (k === p ? "800" : "600") + '">' + fmtPct(m.ret ? m.ret[k] : null) + "</td>").join("") +
          '<td class="r num">' + (rsi == null ? "—" : rsi.toFixed(1) + rsiBadge) + "</td>" +
          '<td class="r"><span class="pos-wrap"><span class="meter"><span style="width:' + (isNum(m.pos52) ? Math.max(0, Math.min(100, m.pos52)) : 0) + '%"></span></span><span class="num">' + (isNum(m.pos52) ? m.pos52.toFixed(0) + "%" : "—") + "</span></span></td></tr>";
      }).join("") + "</tbody></table></div>";
  } else if (t.kind === "sector") {
    memberTable = '<div class="note" style="padding:8px 0">이 대시보드가 추적하는 종목 중 이 섹터에 속한 종목은 아직 없습니다.' +
      (related.length ? " 아래 관련 ETF를 함께 살펴보세요." : "") + "</div>";
  }

  const relatedHtml = related.length ? '<div class="drill-subhead">관련 ETF</div><div class="chip-row">' +
    related.map(e => '<button type="button" class="chip" data-action="open-detail" data-sym="' + esc(e.symbol) + '"><b>' + esc(stockName(e)) + '</b> <span class="num ' + pctCls(e.ret ? e.ret[p] : null) + '">' + fmtPct(e.ret ? e.ret[p] : null) + "</span></button>").join("") + "</div>" : "";

  let etfChart = "";
  if (t.symbol && BY_SYMBOL[t.symbol]) {
    const sym = t.symbol;
    const sIt = BY_SYMBOL[sym];
    const h = HIST[sym];
    if (h && h.d && h.c) {
      const vals = h.d.map((d, i) => ({ d: d, v: h.c[i] })).filter(pt => pt.v != null && isFinite(Number(pt.v))).slice(-52);
      const code = displaySym(sym);
      etfChart = '<div class="drill-subhead">' + esc(stockName(sIt)) + " (" + esc(code) + ') 최근 1년 추이 <span class="note">· 그래프를 터치/호버하면 그 날짜의 주가·수익률이 나옵니다</span></div><div class="chart-box">' +
        lineChartSvg([{ name: code + " 주가", color: "#4f46e5", values: vals, area: true }], {
          height: 150, label: stockName(sIt) + " 최근 1년",
          fmtY: v => (sIt.currency === "KRW" ? fmtNum(v, 0) : fmtNum(v, 2)),
          tip: { title: stockName(sIt) + " (" + code + ")", valueLabel: "주가", fmtValue: v => priceTxt(v, sIt.currency) },
        }) + "</div>";
    }
  }
  const basisHtml = heatDrillBasisHtml(t, members.length);

  return '<div class="card card-pad drilldown" id="heatmap-drill-card">' +
    '<div class="drill-head"><div class="drill-title">' + esc(t.label) +
    '<span class="badge badge-indigo">' + (t.kind === "sector" ? "섹터" : t.kind === "etf" ? "ETF" : "종목") + "</span>" +
    (t.symbol ? '<span class="badge badge-slate num">' + esc(t.sub || t.symbol) + "</span>" : "") + "</div>" +
    '<div class="page-head-right"><button type="button" class="btn btn-sm" data-action="open-detail" data-sym="' + esc(t.symbol || (members[0] ? members[0].symbol : "")) + '"' + (t.symbol || members.length ? "" : " disabled") + '>상세 보기</button>' +
    '<button type="button" class="btn btn-sm" data-action="close-drill" aria-label="드릴다운 닫기">✕ 닫기</button></div></div>' +
    basisHtml +
    '<div class="drill-stats">' + stats + "</div>" + etfChart + memberTable + relatedHtml + "</div>";
}

/* ==========================================================================
   🔄 16차: 섹터 로테이션(순환매) RRG 지도 · 4국면 요약 · 바통 터치 타임라인
   - 100% 클라이언트 계산: data/market_data.json 의 daily.dates / daily.closes 만 사용(추가 외부 호출 0건)
   - 기준(벤치마크): 미국 = S&P 500(SPY) · 한국 = 코스피200(KODEX 200 069500.KS)
   - 섹터·테마 지수: 구성 ETF·종목의 일간 수익률을 동일가중 합성(단일 ETF는 그 ETF의 종가 그대로)
   - RS-Ratio    = 100 × (상대강도 RS = 섹터지수 ÷ 기준지수) ÷ 최근 70거래일(14주) 평균 RS → 100 위 = 시장보다 강함
   - RS-Momentum = 100 × RS-Ratio(오늘) ÷ RS-Ratio(10거래일 전)                     → 100 위 = 상대강도 가속
   - 4국면: 주도(≥100, ≥100) · 쉬는 중(≥100, <100) · 반등 준비(<100, ≥100) · 소외(<100, <100)
   ========================================================================== */
const ROT_LOOKBACK = 70, ROT_MOM_LAG = 10, ROT_MIN_WINDOW = 21;
const ROT_MARKETS = [
  { key: "US", label: "🇺🇸 미국 섹터·테마", short: "미국", bench: "SPY", benchLabel: "S&P 500 (SPY)" },
  { key: "KR", label: "🇰🇷 한국 대표 업종", short: "한국", bench: "069500.KS", benchLabel: "코스피200 (KODEX 200)" },
];
const ROT_TAILS = [
  { key: "none", label: "없음", weeks: 0 },
  { key: "4w", label: "4주", weeks: 4 },
  { key: "8w", label: "8주", weeks: 8 },
  { key: "12w", label: "12주", weeks: 12 },
];
// 17차: 과거 시점 스냅샷 — 선택한 시점의 국면으로 점·라벨만 깔끔하게 이동(선 없음)
const ROT_SNAPS = [
  { key: "now", label: "지금", weeks: 0 },
  { key: "4w", label: "4주 전", weeks: 4 },
  { key: "8w", label: "8주 전", weeks: 8 },
  { key: "12w", label: "12주 전", weeks: 12 },
];
// 꼬리 '없음'일 때 선택한 섹터 1개에만 그리는 궤적 길이(주)
const ROT_FOCUS_TAIL_WEEKS = 12;
const ROT_SNAP_WEEK_STEP = 5; // 1주 = 5거래일
const ROT_TIMELINES = [
  { key: "6m", label: "6개월", months: 6 },
  { key: "1y", label: "1년", months: 12 },
];
const ROT_QUADS = {
  leading: { label: "주도", en: "Leading", emoji: "🔥", short: "지금 붐 — 강하고 탄력↑", desc: "지금 붐인 섹터 — 강하고 탄력도 좋음", ink: "#b91c1c", soft: "#fef2f2", edge: "#fecaca" },
  weakening: { label: "쉬는 중", en: "Weakening", emoji: "😴", short: "숨 고르기·차익실현", desc: "주도였다가 잠시 숨 고르기·차익실현 중인 섹터", ink: "#b45309", soft: "#fffbeb", edge: "#fde68a" },
  improving: { label: "반등 준비", en: "Improving", emoji: "🌱", short: "다음 붐 후보", desc: "바닥에서 다음 붐으로 올라오는 차기 주도 후보", ink: "#15803d", soft: "#f0fdf4", edge: "#bbf7d0" },
  lagging: { label: "소외", en: "Lagging", emoji: "💤", short: "약하고 힘 없음", desc: "시장 대비 약하고 힘도 없는 섹터", ink: "#1d4ed8", soft: "#eff6ff", edge: "#bfdbfe" },
};
const ROT_QUAD_ORDER = ["leading", "weakening", "improving", "lagging"];
// 섹터·테마 정의: symbols = 가격 합성 원천(ETF 또는 종목 바스켓), members = 대표 종목 후보(1개월 수익률 상위순으로 표시)
const ROT_GROUPS_US = [
  { key: "tech", label: "기술", kind: "섹터", symbols: ["XLK"], members: ["AAPL", "MSFT", "NVDA", "AVGO", "TSM", "MU", "AMD", "PLTR", "ORCL", "CRM"] },
  { key: "comm", label: "커뮤니케이션", kind: "섹터", symbols: ["XLC"], members: ["GOOGL", "META", "NFLX"] },
  { key: "disc", label: "경기소비재", kind: "섹터", symbols: ["XLY"], members: ["AMZN", "TSLA", "HD"] },
  { key: "fin", label: "금융", kind: "섹터", symbols: ["XLF"], members: ["BRK-B", "V", "JPM", "MA", "BAC"] },
  { key: "health", label: "헬스케어", kind: "섹터", symbols: ["XLV"], members: ["LLY", "JNJ", "ABBV", "UNH"] },
  { key: "energy", label: "에너지", kind: "섹터", symbols: ["XLE"], members: ["XOM"] },
  { key: "indust", label: "산업재", kind: "섹터", symbols: ["XLI"], members: [] },
  { key: "staples", label: "필수소비재", kind: "섹터", symbols: ["XLP"], members: ["WMT", "COST", "KO", "PG"] },
  { key: "materials", label: "소재", kind: "섹터", symbols: ["XLB"], members: [] },
  { key: "util", label: "유틸리티", kind: "섹터", symbols: ["XLU"], members: [] },
  { key: "realest", label: "부동산", kind: "섹터", symbols: ["XLRE"], members: [] },
  { key: "semis", label: "반도체", kind: "테마", symbols: ["SMH"], members: ["NVDA", "AVGO", "TSM", "AMD", "MU"] },
  { key: "aibig", label: "AI·빅테크", kind: "바스켓", symbols: ["NVDA", "MSFT", "AAPL", "GOOGL", "AMZN", "META", "AVGO", "TSM"], members: ["NVDA", "MSFT", "AAPL", "GOOGL", "AMZN", "META", "AVGO", "TSM"] },
  { key: "cyber", label: "사이버보안", kind: "테마", symbols: ["BUG"], members: [] },
  { key: "software", label: "소프트웨어", kind: "테마", symbols: ["IGV"], members: ["CRM", "ORCL"] },
  { key: "cloud", label: "클라우드", kind: "테마", symbols: ["SKYY"], members: [] },
  { key: "grid", label: "전력·인프라", kind: "테마", symbols: ["GRID"], members: [] },
  { key: "nuclear", label: "원자력·우라늄", kind: "테마", symbols: ["URA"], members: [] },
  { key: "defense", label: "방산·국방", kind: "테마", symbols: ["SHLD"], members: [] },
  { key: "biotech", label: "바이오테크", kind: "테마", symbols: ["XBI"], members: ["LLY", "ABBV"] },
];
const ROT_GROUPS_KR = [
  { key: "kr_semis", label: "반도체", kind: "업종", symbols: ["005930.KS", "000660.KS"], members: ["005930.KS", "000660.KS"] },
  { key: "kr_batt", label: "2차전지", kind: "업종", symbols: ["373220.KS"], members: ["373220.KS"] },
  { key: "kr_bio", label: "바이오", kind: "업종", symbols: ["207940.KS"], members: ["207940.KS"] },
  { key: "kr_auto", label: "자동차", kind: "업종", symbols: ["005380.KS"], members: ["005380.KS"] },
  { key: "kr_defense", label: "방산", kind: "업종", symbols: ["012450.KS"], members: ["012450.KS"] },
  { key: "kr_power", label: "전력기기", kind: "업종", symbols: ["267260.KS"], members: ["267260.KS"] },
  { key: "kr_internet", label: "인터넷", kind: "업종", symbols: ["035420.KS"], members: ["035420.KS"] },
  { key: "kr_fin", label: "금융", kind: "업종", symbols: ["105560.KS"], members: ["105560.KS"] },
  { key: "kr_steel", label: "철강·소재", kind: "업종", symbols: ["005490.KS"], members: ["005490.KS"] },
];
const ROT_COLORS = ["#2563eb", "#dc2626", "#059669", "#d97706", "#7c3aed", "#0891b2", "#db2777", "#65a30d", "#ea580c", "#4338ca", "#0d9488", "#be123c", "#a16207", "#1d4ed8", "#9333ea", "#15803d", "#b45309", "#0369a1", "#e11d48", "#64748b"];
let rotCache = {};
let rotTipPinned = false;

function rotCfgOf(market) { return market === "KR" ? ROT_MARKETS[1] : ROT_MARKETS[0]; }
function rotGroupsFor(market) { return market === "KR" ? ROT_GROUPS_KR : ROT_GROUPS_US; }
// 24차: 섹터·테마의 대표 ETF·계산 기준 — 단일 ETF·종목은 그 종가 자체, 여러 개면 동일가중 바스켓
function etfBasisName(sym, it) {
  const nm = it ? (stockName(it) || displaySym(sym)) : displaySym(sym);
  const isEtf = (it && it.kind === "etf") || /^[A-Z]{1,5}$/.test(String(sym));
  if (!isEtf) return nm;
  const isSpdrSector = /^XL[A-Z]$/.test(sym);
  return (isSpdrSector ? "SPDR " : "") + nm + (isSpdrSector ? " 섹터 ETF" : " ETF");
}
function rotBasisOf(g, market) {
  const syms = ((g && g.symbols) || []).slice();
  if (syms.length === 1) {
    const sym = syms[0], it = BY_SYMBOL[sym];
    const isEtf = it ? it.kind === "etf" : /^[A-Z]{1,5}$/.test(sym);
    const badge = (!isEtf && market === "KR" && it) ? stockName(it) : displaySym(sym);
    const longName = it ? etfBasisName(sym, it) : sym;
    const sameName = !isEtf && longName === badge;
    return {
      kind: isEtf ? "etf" : "stock", badge: badge, quoteSym: sym, symbols: syms, name: longName,
      calc: isEtf ? (badge + " (" + longName + " 전체 가격)")
        : (sameName ? badge + " 종목 가격" : badge + " (" + longName + " 종가)"),
      line: isEtf ? ("계산 기준: " + badge + " (" + longName + " 1종목의 실제 가격 전체 — 등락률·차트가 " + badge + " 종가 기준)")
        : ("계산 기준: " + badge + (sameName ? " 종목 하나의 실제 가격 그대로" : " (" + longName + " 종가 그대로)")),
      ref: null,
    };
  }
  const codes = syms.map(s => { const it = BY_SYMBOL[s]; return (it && it.kind !== "etf" && /\.(KS|KQ)$/i.test(s)) ? stockName(it) : displaySym(s); });
  const names = syms.map(s => (BY_SYMBOL[s] ? stockName(BY_SYMBOL[s]) : displaySym(s)));
  // 참고 ETF는 실제 유니버스에 있을 때만 표시(없는 티커를 지어내지 않는다)
  const ref = (g && g.key === "aibig" && BY_SYMBOL["MAGS"]) ? "MAGS (" + stockName(BY_SYMBOL["MAGS"]) + " ETF · 구성 종목이 달라 참고용)" : null;
  return {
    kind: "basket", badge: syms.length + "종목", quoteSym: null, symbols: syms, name: syms.length + "종목 동일가중 바스켓",
    calc: syms.length + "종목 동일가중 바스켓 (" + codes.join("·") + ")",
    line: "계산 기준: " + syms.length + "종목 동일가중 바스켓 (" + names.join("·") + ") — " + syms.length + "개 종목의 일간 등락률을 똑같이 평균",
    ref: ref,
  };
}
function rotDateAxis(market) { const dd = (DATA && DATA.daily) || {}; return ((dd.dates || {})[market]) || []; }
function rotClosesMap() { return (DATA && DATA.daily && DATA.daily.closes) || {}; }
function rotTailWeeks() { const t = ROT_TAILS.filter(x => x.key === state.rotTail)[0] || ROT_TAILS[0]; return t.weeks; }
function rotSnapWeeks() { const s = ROT_SNAPS.filter(x => x.key === state.rotSnap)[0] || ROT_SNAPS[0]; return s.weeks; }
function rotSnapOf() { return ROT_SNAPS.filter(x => x.key === state.rotSnap)[0] || ROT_SNAPS[0]; }
function rotTimelineMonths() { const t = ROT_TIMELINES.filter(x => x.key === state.rotTimeline)[0] || ROT_TIMELINES[1]; return t.months; }

function rotQuadOf(x, y) {
  if (!isNum(x) || !isNum(y)) return null;
  if (x >= 100) return y >= 100 ? "leading" : "weakening";
  return y >= 100 ? "improving" : "lagging";
}

// 섹터·테마 합성지수: 구성 ETF·종목의 일간 수익률을 동일가중 평균해 이어 붙인다(시작 100).
function rotCompositeOf(market, g) {
  const ck = market + "|comp|" + g.key;
  if (rotCache[ck]) return rotCache[ck];
  const dates = rotDateAxis(market), closes = rotClosesMap(), n = dates.length;
  const out = new Array(n).fill(null);
  const prev = {};
  let idx = 100, started = false;
  for (let t = 0; t < n; t++) {
    let sum = 0, cnt = 0;
    for (let j = 0; j < g.symbols.length; j++) {
      const s = g.symbols[j], arr = closes[s];
      if (!arr) continue;
      const x = arr[t];
      if (!isNum(x)) continue;
      if (isNum(prev[s]) && prev[s] > 0) { sum += x / prev[s] - 1; cnt += 1; }
      prev[s] = x;
    }
    if (cnt > 0) { idx *= 1 + sum / cnt; started = true; out[t] = idx; }
    else if (started) out[t] = out[t - 1];
  }
  rotCache[ck] = out;
  return out;
}

function rotGroupCalc(market, g) {
  const ck = market + "|rrg|" + g.key;
  if (rotCache[ck]) return rotCache[ck];
  const dates = rotDateAxis(market), n = dates.length;
  const comp = rotCompositeOf(market, g);
  const bench = rotClosesMap()[rotCfgOf(market).bench] || [];
  const rs = new Array(n).fill(null);
  for (let t = 0; t < n; t++) if (isNum(comp[t]) && isNum(bench[t]) && bench[t] > 0) rs[t] = comp[t] / bench[t];
  const ratio = new Array(n).fill(null), mom = new Array(n).fill(null);
  for (let t = 0; t < n; t++) {
    if (!isNum(rs[t])) continue;
    let sum = 0, cnt = 0;
    const from = Math.max(0, t - ROT_LOOKBACK + 1);
    for (let j = from; j <= t; j++) { if (isNum(rs[j])) { sum += rs[j]; cnt += 1; } }
    if (cnt < ROT_MIN_WINDOW) continue;
    ratio[t] = 100 * rs[t] / (sum / cnt);
  }
  for (let t = 0; t < n; t++) {
    const p = t - ROT_MOM_LAG;
    if (isNum(ratio[t]) && p >= 0 && isNum(ratio[p]) && ratio[p] > 0) mom[t] = 100 * ratio[t] / ratio[p];
  }
  let last = -1;
  for (let t = n - 1; t >= 0; t--) { if (isNum(ratio[t]) && isNum(mom[t])) { last = t; break; } }
  const retOf = days => { if (last < 0 || last - days < 0) return null; const a = comp[last - days], b = comp[last]; return isNum(a) && isNum(b) && a > 0 ? (b / a - 1) * 100 : null; };
  const res = {
    key: g.key, label: g.label, kind: g.kind, symbols: g.symbols, members: g.members || [],
    comp: comp, ratio: ratio, mom: mom, last: last,
    x: last >= 0 ? ratio[last] : null, y: last >= 0 ? mom[last] : null,
    m1: retOf(21), m3: retOf(63), date: last >= 0 ? dates[last] : null, tail: [],
  };
  res.quad = rotQuadOf(res.x, res.y);
  rotCache[ck] = res;
  return res;
}

// 17차: 한 시점(t)의 좌표·국면·1·3개월 수익률 — 과거 스냅샷(4·8·12주 전)도 같은 방식으로 계산한다
function rotPointAt(c, t) {
  if (t < 0 || !isNum(c.ratio[t]) || !isNum(c.mom[t])) return { t: t, x: null, y: null, quad: null, m1: null, m3: null };
  const retOf = days => {
    const a = t - days >= 0 ? c.comp[t - days] : null, b = c.comp[t];
    return isNum(a) && isNum(b) && a > 0 ? (b / a - 1) * 100 : null;
  };
  const x = c.ratio[t], y = c.mom[t];
  return { t: t, x: x, y: y, quad: rotQuadOf(x, y), m1: retOf(21), m3: retOf(63) };
}

// 주 단위(5거래일 간격) 꼬리 — t 시점에서 weeks주 전까지
function rotTailPoints(c, dates, t, weeks) {
  const out = [];
  if (t < 0 || !(weeks > 0)) return out;
  for (let k = weeks; k >= 0; k--) {
    const i = t - ROT_SNAP_WEEK_STEP * k;
    if (i < 0 || !isNum(c.ratio[i]) || !isNum(c.mom[i])) continue;
    out.push({ t: i, x: c.ratio[i], y: c.mom[i], d: dates[i], now: k === 0 });
  }
  return out;
}

// 현재(또는 선택한 과거 시점) 시장의 전체 모델 — 섹터 위치(x, y)와 꼬리(주 단위 5거래일 간격)
// 17차: 기본 꼬리 '없음'이면 꼬리를 그리지 않고, 섹터를 하나 선택하면 그 섹터 1개만 궤적을 그린다.
function rotModel(market) {
  market = market === "KR" ? "KR" : "US";
  if (!DATA || !DATA.daily) return null;
  const dates = rotDateAxis(market);
  if (!dates.length) return null;
  const weeks = rotTailWeeks();
  const snap = rotSnapOf();
  const snapWeeks = snap.weeks;
  const focusKey = rotGroupsFor(market).some(g => g.key === state.rotFocus) ? state.rotFocus : null;
  const groups = rotGroupsFor(market).map((g, i) => {
    const c = rotGroupCalc(market, g);
    const t = c.last >= 0 ? c.last - ROT_SNAP_WEEK_STEP * snapWeeks : -1;
    const pt = rotPointAt(c, t);
    const fw = weeks > 0 ? weeks : (focusKey === g.key ? ROT_FOCUS_TAIL_WEEKS : 0);
    return Object.assign({}, c, {
      color: ROT_COLORS[i % ROT_COLORS.length],
      pt: t, x: pt.x, y: pt.y, quad: pt.quad, m1: pt.m1, m3: pt.m3,
      date: t >= 0 ? dates[t] : null,
      tail: rotTailPoints(c, dates, t, fw),
    });
  });
  return {
    market: market, dates: dates, asOf: dates[dates.length - 1], cfg: rotCfgOf(market),
    weeks: weeks, snap: snap, snapWeeks: snapWeeks, snapLabel: snap.label,
    snapDate: groups.length ? groups[0].date : dates[dates.length - 1],
    focus: focusKey, focusWeeks: weeks > 0 ? weeks : ROT_FOCUS_TAIL_WEEKS,
    groups: groups,
  };
}

function rotFocusKey(m) {
  if (!m || !state.rotFocus) return null;
  return m.groups.some(g => g.key === state.rotFocus) ? state.rotFocus : null;
}
function rotGroupByKey(market, key) {
  const m = rotModel(market);
  if (!m) return null;
  return m.groups.filter(g => g.key === key)[0] || null;
}
function rotRepLabel(sym) {
  const it = BY_SYMBOL[sym];
  if (!it) return displaySym(sym);
  if (it.kind === "etf") return (it.theme || it.name || sym) + " ETF";
  return stockName(it);
}
// 대표 종목: members 중 1개월 수익률 상위 limit개. members가 비어 있는 테마 ETF는 그 ETF 자체를 대표로.
// 17차: 시점 스냅샷(g.pt) 기준으로 그 시점까지의 21거래일 수익률을 일간 종가에서 계산한다.
function rotReps(g, limit) {
  const t = isNum(g.pt) ? g.pt : (g.last >= 0 ? g.last : -1);
  const closes = rotClosesMap();
  const ret1At = sym => {
    const arr = closes[sym];
    if (t < 21 || !arr) return null;
    const a = arr[t - 21], b = arr[t];
    return isNum(a) && isNum(b) && a > 0 ? (b / a - 1) * 100 : null;
  };
  const arr = (g.members || []).map(s => BY_SYMBOL[s]).filter(it => it && it.ret);
  arr.sort((a, b) => {
    const av = ret1At(a.symbol), bv = ret1At(b.symbol);
    return (isNum(bv) ? bv : -1e9) - (isNum(av) ? av : -1e9);
  });
  if (arr.length) return arr.slice(0, limit || 3).map(it => ({ sym: it.symbol, name: stockName(it), ret1: ret1At(it.symbol), ret3: null }));
  return (g.symbols || []).map(s => BY_SYMBOL[s]).filter(Boolean).slice(0, 1).map(it => ({ sym: it.symbol, name: rotRepLabel(it.symbol), ret1: ret1At(it.symbol), ret3: null }));
}

/* ------------------------------ RRG 차트 (SVG) ------------------------------ */
function rotNiceAxis(lo, hi, minSpan) {
  let span = hi - lo;
  if (!(span >= minSpan)) { const mid = (hi + lo) / 2; lo = mid - minSpan / 2; hi = mid + minSpan / 2; span = minSpan; }
  const pad = span * 0.07;
  lo -= pad; hi += pad;
  const rawStep = (hi - lo) / 4;
  const mag = Math.pow(10, Math.floor(Math.log(rawStep) / Math.LN10));
  const norm = rawStep / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  // 축 끝은 눈금 간격의 절반 단위까지만 넓혀 빈 공간을 줄인다(눈금 자체는 step 배수)
  const half = step / 2;
  const dlo = Math.floor(lo / half) * half, dhi = Math.ceil(hi / half) * half;
  const ticks = [];
  for (let v = Math.ceil(dlo / step) * step; v <= dhi + step * 1e-6; v += step) ticks.push(Math.round(v * 1e4) / 1e4);
  if (ticks.indexOf(100) < 0) { ticks.push(100); ticks.sort((a, b) => a - b); }
  if (dhi <= dlo) return { lo: dlo, hi: dlo + step, step: step, ticks: ticks };
  return { lo: dlo, hi: dhi, step: step, ticks: ticks };
}
function rotTickTxt(v, step) { return Math.abs(step) < 0.999 ? String(Math.round(v * 10) / 10) : String(Math.round(v)); }

// 라벨 겹침을 피해 점 주변(가까운 곳 → 먼 곳)에 섹터 이름을 배치. 먼 라벨은 가는 꼬리선으로 점과 잇는다.
function rotLabelLayout(groups, px, py, L, T, W, H, focus, dotR) {
  const fs = 11;
  const R0 = isNum(dotR) ? dotR : 6; // 17차: 점이 커진 만큼 라벨 시작 반경도 넉넉하게
  const placed = [];
  const addBox = (x0, y0, x1, y1) => placed.push({ x0: x0, y0: y0, x1: x1, y1: y1 });
  // 4국면 라벨이 놓이는 모서리도 장애물로
  addBox(L + 4, T + 2, L + 4 + 96, T + 34);
  addBox(L + W - 4 - 96, T + 2, L + W - 4, T + 34);
  addBox(L + 4, T + H - 36, L + 4 + 96, T + H - 2);
  addBox(L + W - 4 - 96, T + H - 36, L + W - 4, T + H - 2);
  groups.forEach(g => addBox(px(g.x) - R0 - 1.5, py(g.y) - R0 - 1.5, px(g.x) + R0 + 1.5, py(g.y) + R0 + 1.5));
  const hit = box => placed.some(o => !(box.x1 <= o.x0 || box.x0 >= o.x1 || box.y1 <= o.y0 || box.y0 >= o.y1));
  const inPlot = box => box.x0 >= L + 2 && box.x1 <= L + W - 2 && box.y0 >= T + 2 && box.y1 <= T + H - 2;
  const out = {};
  const order = groups.slice().sort((a, b) => {
    if (focus === a.key || focus === b.key) return focus === a.key ? -1 : 1;
    return ((b.x - 100) + Math.abs(b.y - 100)) - ((a.x - 100) + Math.abs(a.y - 100));
  });
  order.forEach(g => {
    const w = g.label.length * fs * 0.98 + 4, h = fs + 3;
    const X = px(g.x), Y = py(g.y);
    const radii = [R0 + 5, R0 + 13, R0 + 23, R0 + 35, R0 + 49, R0 + 65, R0 + 83];
    const angs = [0, 0.42, -0.42, 0.85, -0.85, 1.3, -1.3, 1.75, -1.75, 2.2, -2.2, 2.6, -2.6, 3.0, -3.0, 3.14];
    let best = null;
    for (let ri = 0; ri < radii.length && !best; ri++) {
      const r = radii[ri];
      for (let ai = 0; ai < angs.length; ai++) {
        const a = angs[ai];
        const dx = Math.cos(a) * r, dy = Math.sin(a) * r;
        const lx = X + dx, base = Y + dy + 4;
        const anchor = dx > r * 0.35 ? "start" : dx < -r * 0.35 ? "end" : "middle";
        const x0 = anchor === "start" ? lx : anchor === "end" ? lx - w : lx - w / 2;
        const box = { x0: x0, y0: base - fs + 1, x1: x0 + w, y1: base - fs + 1 + h };
        if (!inPlot(box) || hit(box)) continue;
        const ax = anchor === "start" ? x0 - 1 : anchor === "end" ? x0 + w + 1 : lx;
        const ay = anchor === "middle" ? (dy < 0 ? box.y0 - 1 : box.y1 + 1) : base - fs / 2 + 1;
        best = { x: lx, y: base, anchor: anchor, box: box, ax: ax, ay: ay, r: r, leader: r > R0 + 8 };
        break;
      }
    }
    if (!best) {
      // 자리를 못 찾으면: 강조 중인 섹터만 가까운 곳에라도 얹고, 나머지는 라벨을 숨긴다(겹침 방지)
      if (focus !== g.key) { out[g.key] = null; return; }
      let anchor = "start", lx = X + R0 + 4;
      if (lx + w > L + W - 2) { anchor = "end"; lx = X - R0 - 4; }
      if (anchor === "end" && lx - w < L + 2) { anchor = "middle"; lx = X; }
      const base = Math.max(T + fs + 1, Math.min(T + H - 3, Y + 4));
      best = { x: lx, y: base, anchor: anchor, box: null, ax: lx, ay: base - fs / 2, r: R0 + 5, leader: false };
    }
    if (best.box) placed.push(best.box);
    out[g.key] = best;
  });
  return out;
}

function rotRrgSvg(m, focus) {
  const VB = 500, L = 44, T = 10, W = 444, H = 444;
  const R = L + W, B = T + H;
  const valid = m.groups.filter(g => isNum(g.x) && isNum(g.y));
  if (!valid.length) return '<div class="empty-state">RRG를 계산할 일간 종가가 부족합니다.</div>';
  const clean = m.weeks === 0 && !focus; // 17차: 꼬리 없음 · 선택 없음 = 점·라벨만 깔끔하게
  const dotR = clean ? 6.4 : 5.2;
  let xmin = 100, xmax = 100, ymin = 100, ymax = 100;
  const acc = (x, y) => { if (!isNum(x) || !isNum(y)) return; xmin = Math.min(xmin, x); xmax = Math.max(xmax, x); ymin = Math.min(ymin, y); ymax = Math.max(ymax, y); };
  // 17차: 꼬리를 그릴 때만 궤적까지 축 범위에 넣는다 — 기본(점만) 화면은 점 범위에 맞춰 축을 좁혀 점·라벨이 넓게 퍼진다
  m.groups.forEach(g => { acc(g.x, g.y); if (!clean) (g.tail || []).forEach(p => acc(p.x, p.y)); });
  const ax = rotNiceAxis(xmin, xmax, 6), ay = rotNiceAxis(ymin, ymax, 6);
  const px = x => L + ((x - ax.lo) / (ax.hi - ax.lo)) * W;
  const py = y => T + (1 - (y - ay.lo) / (ay.hi - ay.lo)) * H;
  const x100 = px(100), y100 = py(100);

  // 1) 4국면 배경 + 국면 라벨
  const quadDefs = [
    { q: "improving", x: L, y: T, w: Math.max(0, x100 - L), h: Math.max(0, y100 - T), tx: L + 7, ty: T + 17, anchor: "start" },
    { q: "leading", x: x100, y: T, w: Math.max(0, R - x100), h: Math.max(0, y100 - T), tx: R - 7, ty: T + 17, anchor: "end" },
    { q: "lagging", x: L, y: y100, w: Math.max(0, x100 - L), h: Math.max(0, B - y100), tx: L + 7, ty: B - 24, anchor: "start" },
    { q: "weakening", x: x100, y: y100, w: Math.max(0, R - x100), h: Math.max(0, B - y100), tx: R - 7, ty: B - 24, anchor: "end" },
  ];
  const quadEls = quadDefs.map(o => {
    const inf = ROT_QUADS[o.q];
    return '<rect x="' + o.x.toFixed(1) + '" y="' + o.y.toFixed(1) + '" width="' + o.w.toFixed(1) + '" height="' + o.h.toFixed(1) + '" fill="' + inf.soft + '"/>' +
      '<text x="' + o.tx.toFixed(1) + '" y="' + o.ty.toFixed(1) + '" font-size="13" font-weight="800" fill="' + inf.ink + '" text-anchor="' + o.anchor + '" pointer-events="none">' + inf.emoji + " " + esc(inf.label) + "</text>" +
      '<text x="' + o.tx.toFixed(1) + '" y="' + (o.ty + 13.5).toFixed(1) + '" font-size="9.5" font-weight="700" fill="' + inf.ink + '" opacity="0.78" text-anchor="' + o.anchor + '" pointer-events="none">' + esc(inf.short) + "</text>";
  }).join("");

  // 2) 눈금 + 100 기준선 + 축 설명
  const gridX = ax.ticks.filter(v => v !== 100).map(v => '<line x1="' + px(v).toFixed(1) + '" y1="' + T + '" x2="' + px(v).toFixed(1) + '" y2="' + B + '" stroke="#cbd5e1" stroke-width="1" stroke-dasharray="2 4"/>' +
    '<text x="' + px(v).toFixed(1) + '" y="' + (B + 14) + '" font-size="9.5" fill="#64748b" text-anchor="middle">' + rotTickTxt(v, ax.step) + "</text>").join("");
  const gridY = ay.ticks.filter(v => v !== 100).map(v => '<line x1="' + L + '" y1="' + py(v).toFixed(1) + '" x2="' + R + '" y2="' + py(v).toFixed(1) + '" stroke="#cbd5e1" stroke-width="1" stroke-dasharray="2 4"/>' +
    '<text x="' + (L - 4) + '" y="' + (py(v) + 3.3).toFixed(1) + '" font-size="9.5" fill="#64748b" text-anchor="end">' + rotTickTxt(v, ay.step) + "</text>").join("");
  const center = '<line x1="' + x100.toFixed(1) + '" y1="' + T + '" x2="' + x100.toFixed(1) + '" y2="' + B + '" stroke="#94a3b8" stroke-width="1.4"/>' +
    '<line x1="' + L + '" y1="' + y100.toFixed(1) + '" x2="' + R + '" y2="' + y100.toFixed(1) + '" stroke="#94a3b8" stroke-width="1.4"/>' +
    '<text x="' + (L + W / 2) + '" y="' + (B + 30) + '" font-size="10.5" font-weight="800" fill="#475569" text-anchor="middle">상대 강도 (RS-Ratio) →</text>' +
    '<text x="' + L + '" y="' + (B + 30) + '" font-size="9.5" fill="#94a3b8" text-anchor="start">← 약함</text>' +
    '<text x="' + R + '" y="' + (B + 30) + '" font-size="9.5" fill="#94a3b8" text-anchor="end">강함 →</text>' +
    '<text transform="rotate(-90 12 ' + (T + H / 2) + ')" x="12" y="' + (T + H / 2) + '" font-size="10.5" font-weight="800" fill="#475569" text-anchor="middle">상대 모멘텀 (RS-Momentum) ↑</text>';

  // 3) 섹터 꼬리(주 단위 궤적) + 현재(또는 스냅샷) 점
  const order = m.groups.slice().sort((a, b) => (focus === a.key ? 1 : 0) - (focus === b.key ? 1 : 0));
  const marks = order.map(g => {
    if (!isNum(g.x) || !isNum(g.y)) return "";
    const isFocus = focus === g.key;
    const dim = !!focus && !isFocus;
    const cls = "rot-group" + (dim ? " dim" : "") + (isFocus ? " on" : "");
    const gx = px(g.x), gy = py(g.y);
    const tail = (g.tail || []).filter(p => isNum(p.x) && isNum(p.y));
    const tpts = tail.map(p => px(p.x).toFixed(1) + "," + py(p.y).toFixed(1)).join(" ");
    const tdots = tail.filter(p => !p.now).map(p => '<circle class="rot-tail-dot" data-key="' + esc(g.key) + '" cx="' + px(p.x).toFixed(1) + '" cy="' + py(p.y).toFixed(1) + '" r="' + (isFocus ? 2.3 : 2) + '" fill="#fff" stroke="' + g.color + '" stroke-width="' + (isFocus ? 1.5 : 1.2) + '"/>').join("");
    const poly = tail.length > 1 ? '<polyline points="' + tpts + '" fill="none" stroke="' + g.color + '" stroke-width="' + (isFocus ? 2.4 : 1.6) + '" stroke-linejoin="round" stroke-linecap="round" opacity="' + (isFocus ? 0.95 : 0.58) + '"/>' : "";
    const qLabel = g.quad ? ROT_QUADS[g.quad].label : "—";
    const snapTxt = m.snapWeeks > 0 && g.date ? " · " + g.date + " (" + m.snapLabel + ")" : "";
    const title = g.label + " · " + qLabel + " · RS-Ratio " + g.x.toFixed(1) + " · RS-Momentum " + g.y.toFixed(1) + snapTxt;
    const rDot = isFocus ? (clean ? 7.6 : 6.2) : dotR;
    return '<g class="' + cls + '" data-key="' + esc(g.key) + '">' + poly + tdots +
      '<circle class="rot-dot" data-action="rot-focus" data-key="' + esc(g.key) + '" cx="' + gx.toFixed(1) + '" cy="' + gy.toFixed(1) + '" r="' + rDot + '" fill="' + g.color + '" stroke="#ffffff" stroke-width="1.8"><title>' + esc(title) + "</title></circle>" +
      '<circle class="rot-hit" data-action="rot-focus" data-key="' + esc(g.key) + '" cx="' + gx.toFixed(1) + '" cy="' + gy.toFixed(1) + '" r="' + Math.max(12, dotR + 6) + '" fill="transparent"/>' + "</g>";
  }).join("");

  // 4) 섹터 라벨(겹침 회피) — 점 주변에 흰 헤일로로 얹고, 먼 라벨은 꼬리선으로 연결
  const layout = rotLabelLayout(valid, px, py, L, T, W, H, focus, dotR);
  const labels = order.map(g => {
    const p = layout[g.key]; if (!p) return "";
    const dim = !!focus && focus !== g.key;
    const leader = p.leader ? '<line x1="' + px(g.x).toFixed(1) + '" y1="' + py(g.y).toFixed(1) + '" x2="' + p.ax.toFixed(1) + '" y2="' + p.ay.toFixed(1) + '" stroke="' + g.color + '" stroke-width="0.9" opacity="0.55" pointer-events="none"/>' : "";
    return '<g class="rot-group rot-label' + (dim ? " dim" : "") + (focus === g.key ? " on" : "") + '" data-key="' + esc(g.key) + '">' + leader +
      '<text x="' + p.x.toFixed(1) + '" y="' + p.y.toFixed(1) + '" font-size="11" font-weight="800" fill="' + g.color + '" text-anchor="' + p.anchor + '" stroke="#ffffff" stroke-width="3" stroke-linejoin="round" paint-order="stroke" pointer-events="none">' + esc(g.label) + "</text></g>";
  }).join("");

  const lead = valid.filter(g => g.quad === "leading").map(g => g.label);
  const asOfTxt = m.snapWeeks > 0 ? m.snapLabel + " 시점 " + m.snapDate : "기준일 " + m.asOf;
  const aria = "섹터 로테이션 지도(RRG). " + m.cfg.short + " · 기준 " + m.cfg.benchLabel + " · " + asOfTxt + " · 주도: " + (lead.join(", ") || "없음") + " · 섹터 " + valid.length + "개" + (clean ? " · 점과 라벨만 표시" : "");
  return '<svg class="rot-svg" viewBox="0 0 ' + VB + " " + VB + '" role="img" aria-label="' + esc(aria) + '">' +
    '<defs><clipPath id="rot-plot-clip"><rect x="' + L + '" y="' + T + '" width="' + W + '" height="' + H + '" rx="10"/></clipPath></defs>' +
    '<g clip-path="url(#rot-plot-clip)">' + quadEls + "</g>" + gridX + gridY + center + marks + labels +
    '<rect x="' + L + '" y="' + T + '" width="' + W + '" height="' + H + '" rx="10" fill="none" stroke="#cbd5e1" stroke-width="1.2"/>' +
    wmSvgLayer(VB, VB, { x: L + W / 2, y: T + H / 2, url: "tr", scale: 0.085, padL: L, padR: VB - R, padT: T, padB: VB - B }) +
    "</svg>";
}

/* ------------------------------ RRG 카드 본문 · 4국면 요약 ------------------------------ */
function rotChipsHtml(m, focus) {
  const all = '<button type="button" class="chip rot-chip' + (focus ? "" : " active") + '" data-action="rot-focus-clear" aria-pressed="' + (focus ? "false" : "true") + '">전체 보기</button>';
  return '<div class="rot-chips" role="group" aria-label="섹터 강조 선택">' + all +
    m.groups.map(g => '<button type="button" class="chip rot-chip' + (focus === g.key ? " active" : "") + '" data-action="rot-focus" data-key="' + esc(g.key) + '" aria-pressed="' + (focus === g.key ? "true" : "false") + '"><span class="rot-dotc" style="background:' + g.color + '"></span>' + esc(g.label) + "</button>").join("") + "</div>";
}

function rotFocusBarHtml(g) {
  if (!isNum(g.x) || !isNum(g.y)) return "";
  const q = ROT_QUADS[g.quad] || ROT_QUADS.lagging;
  const reps = rotReps(g, 3);
  const snap = rotSnapOf();
  const basis = rotBasisOf(g, state.rotMarket);
  const when = snap.weeks > 0 && g.date ? '<span class="badge badge-indigo num">' + esc(snap.label) + " · " + esc(g.date) + "</span>" : "";
  const repTxt = reps.length ? reps.map(r => '<button type="button" class="rot-rep" data-action="open-detail" data-sym="' + esc(r.sym) + '">' + esc(r.name) + ' <b class="num ' + pctCls(r.ret1) + '">' + fmtPct(r.ret1, 1) + "</b></button>").join('<span class="rot-rep-sep">·</span>') : "—";
  const isRepsExample = g.kind === "섹터" || g.kind === "테마";
  return '<div class="rot-focus-bar" id="rot-focus-bar" style="border-color:' + q.edge + ";background:" + q.soft + '">' +
    '<span class="rot-fb-title"><span class="rot-dotc" style="background:' + g.color + '"></span>' + esc(g.label) + ' <span class="rot-ticbadge num">' + esc(basis.badge) + "</span></span>" + when +
    '<span class="badge" style="background:#fff;color:' + q.ink + ";box-shadow:inset 0 0 0 1px " + q.edge + '">' + q.emoji + " " + esc(q.label) + " · " + esc(q.en) + "</span>" +
    '<span class="num rot-fb-num">RS-Ratio <b>' + g.x.toFixed(1) + "</b> · RS-Momentum <b>" + g.y.toFixed(1) + "</b></span>" +
    '<span class="num rot-fb-num">1개월 <b class="' + pctCls(g.m1) + '">' + fmtPct(g.m1, 1) + '</b> · 3개월 <b class="' + pctCls(g.m3) + '">' + fmtPct(g.m3, 1) + "</b></span>" +
    '<span class="rot-fb-reps">대표 ' + repTxt + "</span>" +
    '<button type="button" class="btn btn-xs rot-fb-clear" data-action="rot-focus-clear" aria-label="섹터 강조 해제">✕ 해제</button>' +
    '<span class="rot-fb-basis">📌 ' + esc(basis.line) + (isRepsExample ? " · 위 대표 종목은 예시이며 계산에 넣지 않습니다" : "") +
      (basis.ref ? " · 참고 ETF: " + esc(basis.ref) : "") + "</span>" +
    "</div>";
}

function rotSummaryItemHtml(g) {
  const reps = rotReps(g, 2);
  const on = state.rotFocus === g.key;
  const repHtml = reps.map(r => '<button type="button" class="rot-rep" data-action="open-detail" data-sym="' + esc(r.sym) + '" title="' + esc(r.name) + ' 상세 보기">' + esc(r.name) + ' <b class="num ' + pctCls(r.ret1) + '">' + fmtPct(r.ret1, 1) + "</b></button>").join('<span class="rot-rep-sep">·</span>');
  const basis = rotBasisOf(g, state.rotMarket);
  return '<div class="rot-sum-item' + (on ? " on" : "") + '" data-fkey="' + esc(g.key) + '">' +
    '<button type="button" class="rot-sum-btn" data-action="rot-focus" data-key="' + esc(g.key) + '" aria-pressed="' + (on ? "true" : "false") + '" title="위 지도에서 이 섹터 궤적만 강조">' +
      '<span class="rot-dotc" style="background:' + g.color + '"></span>' +
      '<span class="rot-sum-name">' + esc(g.label) + '</span>' +
      '<span class="rot-sum-tick num" title="' + esc(basis.calc) + '">' + esc(basis.badge) + "</span>" +
      '<span class="rot-sum-rets"><span class="num ' + pctCls(g.m1) + '">1M ' + fmtPct(g.m1, 1) + '</span> <span class="num ' + pctCls(g.m3) + '">3M ' + fmtPct(g.m3, 1) + "</span></span>" +
    "</button>" +
    '<div class="rot-sum-reps"><span class="rot-reps-label">대표</span>' + (repHtml || '<span class="rot-rep-none">—</span>') + "</div></div>";
}

function rotSummaryBodyHtml() {
  const m = rotModel(state.rotMarket);
  if (!m) return '<div class="empty-state">요약할 로테이션 데이터가 없습니다.</div>';
  const snapOn = m.snapWeeks > 0;
  const by = { leading: [], weakening: [], improving: [], lagging: [] };
  m.groups.forEach(g => { if (g.quad) by[g.quad].push(g); });
  const names = arr => (arr.length ? arr.slice().sort((a, b) => b.x - a.x).map(g => g.label).join(" · ") : "없음");
  const line = '<div class="rot-sum-line">' +
    (snapOn ? '<div class="rot-sum-when"><span class="badge badge-indigo">📅 ' + esc(m.snapLabel) + " · " + esc(m.snapDate) + ' 기준</span> <span class="note">위 지도에서 고른 시점과 연동 — 지금(' + esc(m.asOf) + ')과 비교해 보세요.</span></div>' : "") +
    '<span class="rot-sl"><b>🔥 ' + (snapOn ? "그때 주도" : "지금 주도") + '</b> ' + esc(names(by.leading)) + "</span>" +
    '<span class="rot-sl"><b>😴 쉬는 중</b> ' + esc(names(by.weakening)) + "</span>" +
    '<span class="rot-sl"><b>🌱 다음 붐 후보</b> ' + esc(names(by.improving)) + "</span>" +
    '<span class="rot-sl"><b>💤 소외</b> ' + esc(names(by.lagging)) + "</span></div>";
  const cols = ROT_QUAD_ORDER.map(qk => {
    const inf = ROT_QUADS[qk];
    const arr = by[qk].slice().sort((a, b) => b.x - a.x);
    const items = arr.map(rotSummaryItemHtml).join("") || '<div class="rot-sum-empty">이 국면에 있는 섹터가 없습니다</div>';
    return '<div class="rot-qcol rot-q-' + qk + '" style="--q-soft:' + inf.soft + ";--q-ink:" + inf.ink + ";--q-edge:" + inf.edge + '">' +
      '<div class="rot-qhead"><span class="rot-qemoji" aria-hidden="true">' + inf.emoji + '</span><b class="rot-qname">' + inf.label + '</b><span class="rot-qen">' + inf.en + '</span><span class="rot-qcount num">' + arr.length + "</span></div>" +
      '<p class="rot-qdesc">' + esc(inf.desc) + "</p>" +
      '<div class="rot-qlist">' + items + "</div></div>";
  }).join("");
  return line + '<div class="rot-sum-grid">' + cols + "</div>" +
    '<p class="note rot-sum-note">' + (snapOn ? esc(m.snapLabel) + " 시점 기준일 " + esc(m.snapDate) : "기준일 " + esc(m.asOf)) + " (" + esc(m.cfg.short) + ", 기준 " + esc(m.cfg.benchLabel) + ") · 국면은 위 RRG의 " + (snapOn ? esc(m.snapLabel) + " 시점" : "지금") + " 위치(RS-Ratio·RS-Momentum 100 기준) · 1M·3M은 그 시점 섹터 합성지수의 21·63거래일 수익률 · 대표 종목 옆 숫자는 그 시점 기준 1개월 수익률(1개월 상위 2개) · 수익률·궤적은 대표 ETF(단일 ETF는 그 종가, AI·빅테크는 8종목 동일가중) 전체 가격 기준이며 옆의 대표 종목은 예시입니다 · 투자 권유 아님 · 섹터를 누르면 위 지도에서 그 궤적만 강조됩니다.</p>";
}

function rotRrgBodyHtml() {
  const m = rotModel(state.rotMarket);
  if (!m) return '<div class="empty-state">일간 종가가 없어 로테이션 지도를 계산할 수 없습니다.</div>';
  const focus = rotFocusKey(m);
  const fg = focus ? m.groups.filter(g => g.key === focus)[0] : null;
  const snapOn = m.snapWeeks > 0;
  const mkTabs = ROT_MARKETS.map(mk => '<button type="button" class="' + (state.rotMarket === mk.key ? "active" : "") + '" data-action="rot-market" data-val="' + mk.key + '" aria-pressed="' + (state.rotMarket === mk.key ? "true" : "false") + '">' + esc(mk.label) + "</button>").join("");
  const snapTabs = ROT_SNAPS.map(s => '<button type="button" class="' + (state.rotSnap === s.key ? "active" : "") + '" data-action="rot-snap" data-val="' + s.key + '" aria-pressed="' + (state.rotSnap === s.key ? "true" : "false") + '">' + s.label + "</button>").join("");
  const tailTabs = ROT_TAILS.map(t => '<button type="button" class="' + (state.rotTail === t.key ? "active" : "") + '" data-action="rot-tail" data-val="' + t.key + '" aria-pressed="' + (state.rotTail === t.key ? "true" : "false") + '">' + t.label + "</button>").join("");
  const tailOn = m.weeks > 0 || !!focus;
  const tailWeeks = m.weeks > 0 ? m.weeks : (focus ? ROT_FOCUS_TAIL_WEEKS : 0);
  const snapBanner = snapOn
    ? '<div class="rot-snap-banner" id="rot-snap-banner">📅 <b>' + esc(m.snapLabel) + '</b> 시점 지도 · ' + esc(m.snapDate) + ' 종가 기준 <span class="note">— 모든 점·궤적·요약이 그 시점 기준입니다.</span>' +
      '<button type="button" class="btn btn-xs rot-snap-now" data-action="rot-snap" data-val="now">지금으로 ↩</button></div>'
    : "";
  const dotLegend = snapOn ? "점 = " + esc(m.snapLabel) + " (" + esc(m.snapDate) + ") 위치" : "점 = 오늘 위치";
  const tailLegend = tailOn
    ? '<span class="rot-lg"><i class="rot-lg-tail"></i>꼬리 = 최근 ' + tailWeeks + '주 궤적 (흰 점 = 주 단위' + (m.weeks === 0 ? " · 선택한 섹터만" : "") + ")</span>"
    : '<span class="rot-lg">점·섹터 칩을 클릭/탭하면 그 섹터만 강조(<b>' + ROT_FOCUS_TAIL_WEEKS + "주</b> 궤적 표시)</span>";
  return '<div class="rot-ctl">' +
      '<div class="rot-ctl-row"><div class="seg seg-sm" role="tablist" aria-label="로테이션 시장">' + mkTabs + "</div></div>" +
      '<div class="rot-ctl-row">' +
        '<div class="rot-seg"><span class="toolbar-label">시점</span><div class="seg seg-sm" role="tablist" aria-label="지도 시점">' + snapTabs + "</div></div>" +
        '<div class="rot-seg"><span class="toolbar-label">꼬리</span><div class="seg seg-sm" role="tablist" aria-label="궤적 기간">' + tailTabs + "</div></div>" +
      "</div>" +
      '<span class="note rot-ctl-note">기준 ' + esc(m.cfg.benchLabel) + " · RS-Ratio = 최근 " + ROT_LOOKBACK + "거래일 평균 대비 상대강도 · RS-Momentum = " + ROT_MOM_LAG + "거래일 변화 · " + esc(m.snapDate) + " 종가" + (snapOn ? " (" + esc(m.snapLabel) + ")" : "") + "</span>" +
    "</div>" +
    snapBanner +
    '<div class="rot-map-wrap"><div class="rot-map">' + rotRrgSvg(m, focus) + '</div><div class="rot-tip scatter-tip" id="rot-tip" hidden></div></div>' +
    '<div class="rot-map-foot">' +
      '<span class="rot-lg"><i class="rot-lg-dot' + (snapOn ? " snap" : "") + '"></i>' + dotLegend + "</span>" +
      tailLegend +
      '<span class="rot-lg">기준 100: 오른쪽·위로 갈수록 시장 대비 강함·가속</span>' +
    "</div>" +
    '<div id="rot-focus-slot">' + (fg ? rotFocusBarHtml(fg) : "") + "</div>" +
    '<div class="rot-chips-wrap"><span class="toolbar-label">섹터 강조</span>' + rotChipsHtml(m, focus) + "</div>";
}

/* ------------------------------ 바통 터치 타임라인 ------------------------------ */
function rotMonthCols(market, months) {
  const dates = rotDateAxis(market);
  if (!dates.length) return [];
  const list = [];
  for (let i = 0; i < dates.length; i++) {
    const ym = dates[i].slice(0, 7);
    if (!list.length || list[list.length - 1].ym !== ym) list.push({ ym: ym, end: i });
    else list[list.length - 1].end = i;
  }
  if (list.length < 2) return [];
  const take = Math.min(months, list.length - 1);
  const start = list.length - take;
  const cols = [];
  for (let i = start; i < list.length; i++) {
    const prevEnd = i === start ? list[start - 1].end : list[i - 1].end;
    cols.push({ ym: list[i].ym, y: Number(list[i].ym.slice(0, 4)), m: Number(list[i].ym.slice(5, 7)), end: list[i].end, prevEnd: prevEnd });
  }
  return cols;
}

function rotHeatColor(v, scale) {
  if (!isNum(v)) return { bg: "#f8fafc", fg: "#94a3b8" };
  const t = Math.min(1, Math.abs(v) / (scale || 12));
  if (Math.abs(v) < 0.05) return { bg: "#f1f5f9", fg: "#475569" };
  if (v > 0) return { bg: "hsl(2 74% " + (95 - t * 44).toFixed(0) + "%)", fg: t > 0.5 ? "#ffffff" : "#7f1d1d" };
  return { bg: "hsl(221 74% " + (95 - t * 44).toFixed(0) + "%)", fg: t > 0.5 ? "#ffffff" : "#1e3a8a" };
}

function rotTimelineModel(market) {
  const m = rotModel(market);
  if (!m) return null;
  const cols = rotMonthCols(market, rotTimelineMonths());
  if (!cols.length) return null;
  const rows = m.groups.map(g => {
    const rets = cols.map(c => { const a = g.comp[c.prevEnd], b = g.comp[c.end]; return isNum(a) && isNum(b) && a > 0 ? (b / a - 1) * 100 : null; });
    return { g: g, rets: rets, ranks: cols.map(() => null) };
  });
  cols.forEach((c, ci) => {
    const arr = [];
    rows.forEach((r, ri) => { if (isNum(r.rets[ci])) arr.push({ ri: ri, v: r.rets[ci] }); });
    arr.sort((a, b) => b.v - a.v);
    arr.forEach((o, k) => { rows[o.ri].ranks[ci] = k + 1; });
    c.leader = arr.length ? rows[arr[0].ri].g : null;
    c.count = arr.length;
  });
  let maxAbs = 6;
  rows.forEach(r => r.rets.forEach(v => { if (isNum(v)) maxAbs = Math.max(maxAbs, Math.abs(v)); }));
  const lastCi = cols.length - 1;
  rows.sort((a, b) => {
    const av = a.rets[lastCi], bv = b.rets[lastCi];
    if (isNum(av) && isNum(bv)) return bv - av;
    if (isNum(av)) return -1;
    if (isNum(bv)) return 1;
    return a.g.label < b.g.label ? -1 : 1;
  });
  return { market: market, cfg: m.cfg, asOf: m.asOf, cols: cols, rows: rows, scale: Math.min(30, Math.max(6, maxAbs)) };
}

function rotTimelineInnerHtml() {
  const tl = rotTimelineModel(state.rotMarket);
  if (!tl) return '<div class="empty-state">타임라인을 계산할 일간 종가가 부족합니다.</div>';
  const segs = ROT_TIMELINES.map(t => '<button type="button" class="' + (state.rotTimeline === t.key ? "active" : "") + '" data-action="rot-tl-period" data-val="' + t.key + '" aria-pressed="' + (state.rotTimeline === t.key ? "true" : "false") + '">' + t.label + "</button>").join("");
  const baton = tl.cols.map(c => '<span class="rot-baton-step"><b class="num">' + c.m + "월</b> " + esc(c.leader ? c.leader.label : "—") + "</span>").join('<span class="rot-baton-arrow" aria-hidden="true">→</span>');
  let prevYear = null;
  const head = tl.cols.map(c => {
    const showY = prevYear === null || prevYear !== c.y;
    prevYear = c.y;
    return '<th class="rt-mh" scope="col"><span class="rt-mm num">' + c.m + '<span class="rt-mw">월</span></span>' + (showY ? '<span class="rt-yy num">' + String(c.y).slice(2) + "</span>" : "") + "</th>";
  }).join("");
  const body = tl.rows.map(r => {
    const basis = rotBasisOf(r.g, tl.market);
    const cells = r.rets.map((v, i) => {
      const col = rotHeatColor(v, tl.scale);
      const rank = r.ranks[i];
      const top = rank === 1;
      const label = r.g.label + " · " + tl.cols[i].ym + " · " + (rank == null ? "자료 없음" : rank + "위") + " · " + fmtPct(v, 1) + " · 기준 " + basis.calc;
      return '<td class="rt-cell' + (top ? " top" : "") + '" style="background:' + col.bg + ";color:" + col.fg + '" data-tl-key="' + esc(r.g.key) + '" data-tl-ci="' + i + '" aria-label="' + esc(label) + '">' +
        '<b class="rt-rank num">' + (rank == null ? "—" : rank) + '</b><span class="rt-ret num">' + fmtPct(v, 0) + "</span></td>";
    }).join("");
    // 24차: 섹터명 아래 계산 기준 배지(XLK·XLY·SMH 같은 ETF 티커 또는 '8종목' 바스켓)
    return '<tr><th class="rt-name" scope="row" data-tl-key="' + esc(r.g.key) + '" data-tl-ci="-1" aria-label="' + esc(r.g.label + " · 기준 " + basis.calc) + '">' +
      '<span class="rt-nm-line"><span class="rot-dotc" style="background:' + r.g.color + '"></span>' + esc(r.g.label) + '</span>' +
      '<span class="rt-tick num">' + esc(basis.badge) + "</span></th>" + cells + "</tr>";
  }).join("");
  return '<div class="rot-tl-ctl">' +
      '<div class="seg seg-sm" role="tablist" aria-label="타임라인 기간">' + segs + "</div>" +
      '<span class="note rot-ctl-note">' + esc(tl.cfg.short) + " 섹터·테마 " + tl.rows.length + "개 · 월별 수익률(합성지수) 순위 · 최신 " + esc(tl.asOf) + " · 칸 색은 월 수익률(±" + Math.round(tl.scale) + "% 기준)</span>" +
    "</div>" +
    '<div class="rot-baton" aria-label="월별 1위 바통"><span class="rot-baton-label">👑 1위 바통</span>' + baton + "</div>" +
    '<div class="rot-tl-wrap"><table class="rot-tl" aria-label="월별 섹터 수익률 순위 히트맵"><thead><tr><th class="rt-name rt-corner" scope="col">섹터</th>' + head + "</tr></thead><tbody>" + body + "</tbody></table></div>" +
    '<p class="note rot-tl-note">숫자 = 그 달 수익률 순위(1이 가장 높음) · 👑 테두리 = 그 달 1등 · 색 = 월 수익률(빨강 상승 · 파랑 하락) · 맨 오른쪽이 가장 최근 달. 섹터명 아래 회색 배지 = 그 섹터 수익률의 계산 기준(<b>XLK</b> 같은 ETF 티커 1종목, <b>8종목</b>은 동일가중 바스켓) — 대표 종목 몇 개만 평균낸 값이 아닙니다. 칸을 터치/호버하면 월 수익률·순위·계산 기준이 나옵니다. · 투자 권유 아님</p>';
}

/* ------------------------------ 카드 껍데기 · 강조 · 새로고침 · 툴팁 ------------------------------ */
function rotRotationTopHtml() {
  return '<section class="card card-pad rot-card" id="rot-rrg-card" aria-label="섹터 로테이션 지도 (RRG 4사분면 회전 차트)">' +
    '<div class="card-head"><div><h2 class="card-title">🔄 섹터 로테이션 지도 <span class="rot-tag">RRG</span></h2>' +
    '<p class="card-sub">가로 = 상대 강도(RS-Ratio) · 세로 = 상대 모멘텀(RS-Momentum), 둘 다 100 기준. 시계방향(반등 준비 → 주도 → 쉬는 중 → 소외 → 반등 준비)으로 도는 흐름이 섹터 순환매입니다. 기본은 점·라벨만 깔끔하게 보여 주고, 섹터를 누르면 그 섹터의 궤적만 그립니다.</p></div></div>' +
    '<div id="rot-rrg-body">' + rotRrgBodyHtml() + "</div></section>" +
    '<section class="card card-pad rot-summary-card" id="rot-summary-card" aria-label="한눈에 보는 4국면 요약">' +
    '<div class="card-head"><div><h2 class="card-title">🧩 한눈에 보는 4국면 요약</h2>' +
    '<p class="card-sub">지금(또는 위 지도에서 고른 시점) 어느 국면에 어떤 섹터가 있는지 — 국면별 섹터와 대표 종목, 최근 1개월·3개월 수익률. 시점을 바꾸면 이 요약도 함께 바뀌고, 섹터를 누르면 위 지도에서 그 궤적만 강조합니다.</p></div></div>' +
    '<div id="rot-summary-body">' + rotSummaryBodyHtml() + "</div></section>";
}
function rotTimelineCardHtml() {
  return '<section class="card card-pad rot-tl-card" id="rot-timeline-card" aria-label="섹터 순환매 바통 터치 타임라인">' +
    '<div class="card-head"><div><h2 class="card-title">🏁 섹터 순환매 바통 터치 타임라인</h2>' +
    '<p class="card-sub">월별 수익률 순위 히트맵 — 그 달 1등이 바통을 이어받습니다. “3개월 전엔 A가 1등, 지난달엔 B, 지금은 C” 하는 순환매 흐름을 한눈에.</p></div></div>' +
    '<div id="rot-timeline-inner">' + rotTimelineInnerHtml() + "</div></section>";
}

// 섹터 강조(포커스) — 다시 그리지 않고 클래스만 바꿔 궤적만 남기고 나머지는 흐리게
function rotApplyFocus() {
  const m = rotModel(state.rotMarket);
  const focus = rotFocusKey(m);
  $$(".rot-group[data-key]").forEach(el => {
    const k = el.getAttribute("data-key");
    el.classList.toggle("dim", !!focus && k !== focus);
    el.classList.toggle("on", !!focus && k === focus);
  });
  $$(".rot-chip[data-key]").forEach(b => {
    const on = b.getAttribute("data-key") === focus;
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
  });
  $$(".rot-chip[data-action='rot-focus-clear']").forEach(b => {
    b.classList.toggle("active", !focus);
    b.setAttribute("aria-pressed", !focus ? "true" : "false");
  });
  $$(".rot-sum-item").forEach(el => el.classList.toggle("on", !!focus && el.getAttribute("data-fkey") === focus));
  $$(".rot-sum-btn").forEach(b => b.setAttribute("aria-pressed", b.getAttribute("data-key") === focus ? "true" : "false"));
  const slot = $("#rot-focus-slot");
  if (slot) {
    const g = focus && m ? m.groups.filter(x => x.key === focus)[0] : null;
    slot.innerHTML = g ? rotFocusBarHtml(g) : "";
  }
}

// 시장·꼬리 기간·타임라인 기간이 바뀌면 세 카드의 내용만 다시 그린다(스크롤 위치 유지)
function refreshRotation() {
  const rb = $("#rot-rrg-body"), sb = $("#rot-summary-body"), tb = $("#rot-timeline-inner");
  if (!rb || !sb || !tb) { if (DATA) renderSector(); return; }
  rotTipPinned = false;
  rb.innerHTML = rotRrgBodyHtml();
  sb.innerHTML = rotSummaryBodyHtml();
  tb.innerHTML = rotTimelineInnerHtml();
  rotApplyFocus();
}

function rotTipHtml(g) {
  const q = ROT_QUADS[g.quad] || ROT_QUADS.lagging;
  const reps = rotReps(g, 2);
  const snap = rotSnapOf();
  const when = snap.weeks > 0 && g.date ? '<div class="rt-row"><span>시점</span><b>' + esc(snap.label) + " · " + esc(g.date) + "</b></div>" : "";
  const repTxt = reps.length ? reps.map(r => r.name + " " + fmtPct(r.ret1, 1)).join(" · ") : "—";
  const basis = rotBasisOf(g, state.rotMarket);
  const quoteIt = basis.quoteSym ? BY_SYMBOL[basis.quoteSym] : null;
  const quoteRow = quoteIt && isNum(quoteIt.price) ? '<div class="rt-row"><span>기준 주가 (' + esc(basis.badge) + ')</span><b class="num">' + esc(priceTxt(quoteIt.price, quoteIt.currency)) + "</b></div>" : "";
  const refIt = basis.ref ? BY_SYMBOL["MAGS"] : null;
  const refRow = refIt && isNum(refIt.price) ? '<div class="rt-row"><span>참고 ETF (MAGS)</span><b class="num">' + esc(priceTxt(refIt.price, refIt.currency)) + "</b></div>" : "";
  return '<div class="rt-name">' + esc(g.label) + ' <span class="rt-kind">' + esc(g.kind) + "</span></div>" + when +
    '<div class="rt-row"><span>국면</span><b>' + q.emoji + " " + esc(q.label) + " (" + esc(q.en) + ")</b></div>" +
    '<div class="rt-row"><span>계산 기준</span><b>' + esc(basis.calc) + "</b></div>" + quoteRow + refRow +
    '<div class="rt-row"><span>RS-Ratio</span><b class="num">' + g.x.toFixed(1) + "</b></div>" +
    '<div class="rt-row"><span>RS-Momentum</span><b class="num">' + g.y.toFixed(1) + "</b></div>" +
    '<div class="rt-row"><span>1개월 수익률</span><b class="num ' + pctCls(g.m1) + '">' + fmtPct(g.m1, 1) + "</b></div>" +
    '<div class="rt-row"><span>3개월 수익률</span><b class="num ' + pctCls(g.m3) + '">' + fmtPct(g.m3, 1) + "</b></div>" +
    '<div class="rt-reps"><span>대표 주도주</span> ' + esc(repTxt) + "</div>";
}
function rotDotFromEvent(ev) {
  const t = ev.target;
  if (!(t instanceof Element) || !t.closest) return null;
  const direct = t.closest(".rot-dot, .rot-hit, .rot-tail-dot");
  if (direct) return direct;
  // 24차: 선택한 섹터의 궤적(선)을 터치해도 그 섹터 툴팁이 나오게
  const g = t.closest("svg.rot-svg .rot-group[data-key]");
  return g && g.querySelector && g.querySelector(".rot-dot") ? g : null;
}
function rotShowTip(g, clientX, clientY) {
  const tip = $("#rot-tip");
  if (!tip || !g) return false;
  const wrap = tip.parentNode;
  if (!wrap) return false;
  tip.innerHTML = rotTipHtml(g);
  tip.hidden = false;
  const wr = wrap.getBoundingClientRect();
  let x = clientX - wr.left + 14, y = clientY - wr.top - 12;
  const tw = tip.offsetWidth || 210, th = tip.offsetHeight || 120;
  if (x + tw > wr.width - 4) x = Math.max(4, clientX - wr.left - tw - 12);
  if (y < 4) y = 4;
  if (y + th > wr.height - 4) y = Math.max(4, wr.height - th - 4);
  tip.style.left = x + "px";
  tip.style.top = y + "px";
  return true;
}
document.addEventListener("pointermove", function (ev) {
  const tip = $("#rot-tip");
  if (!tip) return;
  if (rotTipPinned) return;
  const dot = rotDotFromEvent(ev);
  if (!dot) { if (!tip.hidden) tip.hidden = true; return; }
  const g = rotGroupByKey(state.rotMarket, dot.getAttribute("data-key"));
  if (!g) { tip.hidden = true; return; }
  rotShowTip(g, ev.clientX, ev.clientY);
});
document.addEventListener("pointerdown", function (ev) {
  const tip = $("#rot-tip");
  if (!tip) return;
  const dot = rotDotFromEvent(ev);
  if (!dot) { if (rotTipPinned) { rotTipPinned = false; tip.hidden = true; } return; }
  const g = rotGroupByKey(state.rotMarket, dot.getAttribute("data-key"));
  if (!g) return;
  rotShowTip(g, ev.clientX, ev.clientY);
  if (ev.pointerType === "touch") rotTipPinned = true;
});
// 21차(P2-6): 모바일 탭으로 섹터를 강조하면 지도가 다시 그려지며 툴팁이 사라지던 문제 —
// 새로 그린 점 위치에 같은 툴팁을 다시 고정해 준다.
function rotPinTipFor(key) {
  const tip = $("#rot-tip");
  if (!tip || !key) return false;
  const dot = document.querySelector('#rot-rrg-body .rot-dot[data-key="' + String(key).replace(/"/g, "") + '"]');
  const g = rotGroupByKey(state.rotMarket, key);
  if (!dot || !g) return false;
  const r = dot.getBoundingClientRect();
  if (!rotShowTip(g, r.left + r.width / 2, r.top + r.height / 2)) return false;
  rotTipPinned = true;
  return true;
}

/* ------------------------------ 24차: 바통 터치 타임라인 칸 툴팁 (터치/호버) ------------------------------ */
function rotTlTipHtmlFor(el) {
  const key = el.getAttribute("data-tl-key");
  const ci = Number(el.getAttribute("data-tl-ci"));
  if (!key) return "";
  const tl = rotTimelineModel(state.rotMarket);
  if (!tl) return "";
  const row = tl.rows.filter(r => r.g.key === key)[0];
  if (!row) return "";
  const g = row.g, b = rotBasisOf(g, tl.market);
  const lastCi = tl.cols.length - 1;
  const showCi = ci >= 0 && ci < tl.cols.length ? ci : lastCi;
  const col = tl.cols[showCi];
  const v = row.rets[showCi], rank = row.ranks[showCi];
  const note = b.kind === "etf"
    ? "대표 ETF " + b.badge + " 1종목의 월간 가격 등락률입니다(대표 종목 평균 아님)."
    : b.kind === "basket"
      ? b.symbols.map(s => displaySym(s)).join("·") + " " + b.symbols.length + "종목 동일가중 바스켓의 월간 수익률입니다."
      : "이 종목 하나의 월간 가격 등락률입니다.";
  return '<div class="ft-title"><span class="rot-dotc" style="background:' + g.color + '"></span>' + esc(g.label) +
      ' <span class="ft-tag">' + esc(col.ym) + "</span>" + (ci < 0 ? ' <span class="ft-tag">최신 달</span>' : "") + "</div>" +
    '<div class="ft-row"><span>월 수익률</span><b class="num ' + pctCls(v) + '">' + fmtPct(v, 1) + "</b></div>" +
    '<div class="ft-row"><span>순위</span><b class="num">' + (rank == null ? "—" : rank + "위 / " + col.count + "개") + "</b></div>" +
    '<div class="ft-row"><span>계산 기준</span><b>' + esc(b.calc) + "</b></div>" +
    '<div class="ft-note">' + esc(note) + "</div>";
}
function tlShowAt(el, clientX, clientY) {
  const html = rotTlTipHtmlFor(el);
  if (!html) return false;
  floatTipShow(html, clientX, clientY);
  return true;
}
/* ------------------------------ 25차: 주도주 가로 막대 터치/호버 툴팁 ------------------------------ */
// 모바일 터치: 첫 탭 = 툴팁 고정, 같은 막대를 다시 탭 = 상세 열기(데스크톱 클릭 = 상세).
let leadTouchPrev = null;
let leadTouchConsume = false;
function leadHitFromEvent(ev) {
  const t = ev.target;
  if (!(t instanceof Element) || !t.closest) return null;
  const el = t.closest("[data-lead-id]");
  return el && el.closest(".lead-chart") ? el : null;
}
function leadShowAt(el, clientX, clientY) {
  const rw = LEAD_REG[el.getAttribute("data-lead-id") || ""];
  if (!rw) return false;
  floatTipShow(leadTipHtml(rw), clientX, clientY);
  return true;
}
// 라인 차트(svg.lc-svg) · 타임라인 칸(data-tl-key) · 주도주 막대(data-lead-id) 공통 — 마우스 호버와 모바일 터치(탭 고정) 모두
let ftDocBound = false;
function bindFloatTipEvents() {
  if (ftDocBound) return;
  ftDocBound = true;
  document.addEventListener("pointermove", function (ev) {
    if (ftPinned) return;
    const lc = lcHitFromEvent(ev);
    if (lc) { lcShowAt(lc, ev.clientX, ev.clientY); return; }
    const tl = tlHitFromEvent(ev);
    if (tl) { lcClearChart(); floatTipHide(); tlShowAt(tl, ev.clientX, ev.clientY); return; }
    const lr = leadHitFromEvent(ev);
    if (lr) { lcClearChart(); leadShowAt(lr, ev.clientX, ev.clientY); return; }
    if (lcActive || floatTipVisible()) floatTipHideAll();
  });
  document.addEventListener("pointerdown", function (ev) {
    const lc = lcHitFromEvent(ev);
    if (lc) {
      if (ev.pointerType === "touch") ftPinned = true;
      lcShowAt(lc, ev.clientX, ev.clientY);
      return;
    }
    const tl = tlHitFromEvent(ev);
    if (tl) {
      if (ev.pointerType === "touch") ftPinned = true;
      lcClearChart(); floatTipHide();
      tlShowAt(tl, ev.clientX, ev.clientY);
      return;
    }
    const lr = leadHitFromEvent(ev);
    if (lr) {
      lcClearChart();
      if (ev.pointerType === "touch") {
        const id = lr.getAttribute("data-lead-id") || "";
        const same = !!(leadTouchPrev && leadTouchPrev.id === id && Date.now() - leadTouchPrev.ts < 6000);
        leadTouchConsume = !same; // 첫 탭은 툴팁만, 같은 막대 두 번째 탭은 상세 열기
        leadTouchPrev = { id: id, ts: Date.now() };
        ftPinned = true;
      }
      leadShowAt(lr, ev.clientX, ev.clientY);
      return;
    }
    leadTouchPrev = null;
    if (ftPinned) ftPinned = false;
    if (lcActive || floatTipVisible()) floatTipHideAll();
  });
  window.addEventListener("scroll", function () {
    leadTouchPrev = null;
    if (ftPinned) ftPinned = false;
    if (lcActive || floatTipVisible()) floatTipHideAll();
  }, true);
}
bindFloatTipEvents();

/* ==========================================================================
   ③ 종목 검색 · 랭킹
   ========================================================================== */
function screenerRows() {
  const s = state.screener;
  const q = norm(s.query);
  let rows = UNIVERSE.filter(it => {
    if (s.market !== "all" && it.market !== s.market) return false;
    if (s.kind !== "all" && it.kind !== s.kind) return false;
    if (q && norm(stockName(it)).indexOf(q) < 0 && norm(it.symbol).indexOf(q) < 0 && norm(it.sector).indexOf(q) < 0) return false;
    if (s.rsi === "oversold" && !(isNum(it.rsi14) && it.rsi14 <= 30)) return false;
    if (s.rsi === "overbought" && !(isNum(it.rsi14) && it.rsi14 >= 70)) return false;
    if (s.nearHigh && !(isNum(it.drawdown) && it.drawdown >= -5)) return false;
    return true;
  });
  const key = s.sortKey, dir = s.sortDir === "asc" ? 1 : -1;
  rows.sort((a, b) => {
    let va, vb;
    if (key === "name") { va = stockName(a); vb = stockName(b); return va.localeCompare(vb, "ko") * dir; }
    if (key === "symbol") { va = a.symbol; vb = b.symbol; return va.localeCompare(vb) * dir; }
    if (RET_KEYS.indexOf(key) >= 0) { va = a.ret ? a.ret[key] : null; vb = b.ret ? b.ret[key] : null; }
    else { va = a[key]; vb = b[key]; }
    if (!isNum(va) && !isNum(vb)) return 0;
    if (!isNum(va)) return 1;
    if (!isNum(vb)) return -1;
    return (va - vb) * dir;
  });
  return rows;
}

function rsiCellHtml(it) {
  if (!isNum(it.rsi14)) return "—";
  const v = it.rsi14;
  const b = rsiBand(v);
  return '<span class="num rsi-cell rsi-t-' + b.tone + '" style="font-weight:800">' + v.toFixed(1) + '</span> <span class="badge ' + b.badge + '">' + esc(b.short) + "</span>";
}
function posCellHtml(it) {
  if (!isNum(it.pos52)) return "—";
  const p = Math.max(0, Math.min(100, it.pos52));
  return '<span class="pos-wrap"><span class="meter"><span style="width:' + p + '%"></span></span><span class="num" style="font-weight:700">' + p.toFixed(0) + "%</span></span>";
}
function starBtnHtml(it) {
  const on = isWatched(it.symbol);
  return '<button type="button" class="star-btn' + (on ? " on" : "") + '" data-action="toggle-watch" data-sym="' + esc(it.symbol) + '" data-watch-label="star" aria-pressed="' + (on ? "true" : "false") + '" aria-label="' + esc(stockName(it)) + ' 관심종목 ' + (on ? "해제" : "추가") + '">' + (on ? "★" : "☆") + "</button>";
}

/* ------------------------------ ③-A 리스크-수익률 산점도 ------------------------------ */
function medianOf(arr) {
  const a = arr.filter(isNum).slice().sort((x, y) => x - y);
  if (!a.length) return null;
  const mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}
function scatterPoints(market) {
  return UNIVERSE.filter(it => {
    if (market && market !== "all" && it.market !== market) return false;
    return isNum(it.vol1y) && it.ret && isNum(it.ret.y1);
  });
}
function niceCeil(v) {
  if (!(v > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log(v) / Math.LN10));
  const n = v / p;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * p;
}
function scatterChartHtml() {
  const market = state.scatterMarket || "all";
  const pts = scatterPoints(market);
  if (pts.length < 3) return '<div class="chart-empty">산점도를 그릴 종목 데이터가 부족합니다.</div>';
  const W = 820, H = 400, padL = 54, padR = 18, padT = 18, padB = 40;
  const vols = pts.map(p => p.vol1y);
  const rets = pts.map(p => p.ret.y1);
  const xMax = niceCeil(Math.max.apply(null, vols) * 1.05);
  const yMinRaw = Math.min(Math.min.apply(null, rets), 0);
  const yMaxRaw = Math.max(Math.max.apply(null, rets), 0);
  const yPad = Math.max(2, (yMaxRaw - yMinRaw) * 0.08);
  const yMin = yMinRaw - yPad, yMax = yMaxRaw + yPad;
  const xMid = medianOf(vols), yMid = medianOf(rets);
  const xOf = v => padL + (v / xMax) * (W - padL - padR);
  const yOf = v => padT + (1 - (v - yMin) / (yMax - yMin)) * (H - padT - padB);
  let s = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="리스크-수익률 산점도 — X축 연환산 변동성, Y축 1년 수익률">';
  const qx = xOf(xMid).toFixed(1), qy = yOf(yMid).toFixed(1);
  // 사분면: 왼쪽 위(고수익·저변동) 우량 영역 하이라이트
  s += '<rect class="scatter-hl-zone" x="' + padL + '" y="' + padT + '" width="' + (xOf(xMid) - padL).toFixed(1) + '" height="' + (yOf(yMid) - padT).toFixed(1) + '" fill="#ecfdf5" stroke="#a7f3d0" stroke-width="1"/>';
  s += '<text x="' + (padL + 8) + '" y="' + (padT + 15) + '" font-size="11" font-weight="800" fill="#047857">🟢 고수익 · 저변동 (우량 영역)</text>';
  s += '<text x="' + (W - padR - 8) + '" y="' + (padT + 15) + '" text-anchor="end" font-size="11" font-weight="700" fill="#64748b">고수익 · 고변동 (공격형)</text>';
  s += '<text x="' + (padL + 8) + '" y="' + (H - padB - 8) + '" font-size="11" font-weight="700" fill="#64748b">저수익 · 저변동 (방어형)</text>';
  s += '<text x="' + (W - padR - 8) + '" y="' + (H - padB - 8) + '" text-anchor="end" font-size="11" font-weight="700" fill="#64748b">저수익 · 고변동 (주의)</text>';
  // 그리드 · 축 눈금
  const xTicks = 4, yTicks = 4;
  for (let t = 0; t <= xTicks; t++) {
    const v = (xMax * t) / xTicks;
    const xx = xOf(v).toFixed(1);
    s += '<line x1="' + xx + '" x2="' + xx + '" y1="' + padT + '" y2="' + (H - padB) + '" stroke="#e2e8f0" stroke-width="1"/>';
    s += '<text x="' + xx + '" y="' + (H - padB + 16) + '" text-anchor="middle" font-size="10.5" fill="#94a3b8">' + v.toFixed(v >= 100 ? 0 : 1) + "%</text>";
  }
  for (let t = 0; t <= yTicks; t++) {
    const v = yMin + ((yMax - yMin) * t) / yTicks;
    const yy = yOf(v).toFixed(1);
    s += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + yy + '" y2="' + yy + '" stroke="#e2e8f0" stroke-width="1"/>';
    s += '<text x="' + (padL - 6) + '" y="' + (Number(yy) + 3.5).toFixed(1) + '" text-anchor="end" font-size="10.5" fill="#94a3b8">' + (v > 0 ? "+" : "") + v.toFixed(0) + "%</text>";
  }
  if (yMin < 0 && yMax > 0) {
    const y0 = yOf(0).toFixed(1);
    s += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + y0 + '" y2="' + y0 + '" stroke="#94a3b8" stroke-width="1" stroke-dasharray="3 3" opacity=".7"/>';
  }
  // 중앙값 기준선
  if (isNum(xMid)) {
    s += '<line x1="' + qx + '" x2="' + qx + '" y1="' + padT + '" y2="' + (H - padB) + '" stroke="#64748b" stroke-width="1.2" stroke-dasharray="5 4"/>';
    s += '<text x="' + (Number(qx) + 4) + '" y="' + (H - padB - 4) + '" font-size="10" fill="#475569" font-weight="700">중앙값 변동성 ' + xMid.toFixed(1) + "%</text>";
  }
  if (isNum(yMid)) {
    s += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + qy + '" y2="' + qy + '" stroke="#64748b" stroke-width="1.2" stroke-dasharray="5 4"/>';
    s += '<text x="' + (W - padR - 4) + '" y="' + (Number(qy) - 5) + '" text-anchor="end" font-size="10" fill="#475569" font-weight="700">중앙값 1년 수익률 ' + fmtPct(yMid, 1) + "</text>";
  }
  // 점 (뒤에서 앞으로 겹치지 않게 정렬)
  const dots = pts.slice().sort((a, b) => (a.vol1y + a.ret.y1) - (b.vol1y + b.ret.y1));
  dots.forEach(it => {
    const cx = xOf(it.vol1y).toFixed(1), cy = yOf(it.ret.y1).toFixed(1);
    const hl = it.vol1y <= xMid && it.ret.y1 >= yMid;
    const isEtf = it.kind === "etf";
    const fill = it.market === "KR" ? "#ea580c" : "#4f46e5";
    s += '<circle class="scatter-dot' + (hl ? " hl" : "") + (isEtf ? " etf" : "") + '" data-action="open-detail" data-sym="' + esc(it.symbol) + '" cx="' + cx + '" cy="' + cy + '" r="' + (hl ? 6.2 : 5.2) + '" fill="' + fill + '" fill-opacity="' + (isEtf ? "0.55" : "0.9") + '" stroke="' + (hl ? "#059669" : "#ffffff") + '" stroke-width="' + (hl ? "2" : "1.4") + '"/>';
  });
  s += '<text x="' + ((padL + W - padR) / 2) + '" y="' + (H - 6) + '" text-anchor="middle" font-size="11" font-weight="700" fill="#475569">연환산 변동성 (리스크, %) →</text>';
  s += '<text x="14" y="' + ((padT + H - padB) / 2) + '" text-anchor="middle" font-size="11" font-weight="700" fill="#475569" transform="rotate(-90 14 ' + ((padT + H - padB) / 2) + ')">1년 수익률 (%) →</text>';
  s += wmSvgLayer(W, H, { padL: padL, padR: padR, padT: padT, padB: padB, url: "tr", scale: 0.10 });
  s += "</svg>";
  return s;
}
function scatterCardHtml() {
  const market = state.scatterMarket || "all";
  const n = scatterPoints(market).length;
  const segs = [["all", "전체"], ["US", "미국"], ["KR", "국내"]].map(x => '<button type="button" class="' + (market === x[0] ? "active" : "") + '" data-action="scatter-market" data-val="' + x[0] + '">' + x[1] + "</button>").join("");
  return '<section class="card card-pad scatter-card" aria-label="리스크-수익률 산점도" id="scatter-card">' +
    '<div class="card-head" style="margin-bottom:8px"><div><h2 class="card-title">🎯 리스크-수익률 지도 (산점도)</h2>' +
    '<p class="card-sub">X축 연환산 변동성(리스크) · Y축 1년 수익률 · 점 ' + n + '개 — 점에 마우스를 올리면 요약, 클릭하면 종목 상세 모달이 열립니다.</p></div>' +
    '<div class="seg seg-sm" role="tablist" aria-label="산점도 시장">' + segs + "</div></div>" +
    '<div class="scatter-wrap" id="scatter-wrap"><div class="scatter-scroll">' + scatterChartHtml() + "</div>" +
    '<div class="scatter-tip" id="scatter-tip" hidden></div></div>' +
    '<div class="scatter-legend">' +
    '<span class="lg"><span class="sw-dot" style="background:#4f46e5"></span>미국</span>' +
    '<span class="lg"><span class="sw-dot" style="background:#ea580c"></span>국내</span>' +
    '<span class="lg"><span class="sw-dot etf" style="background:#4f46e5"></span>ETF (연한 점)</span>' +
    '<span class="lg"><span class="sw-dot hl"></span>고수익·저변동 우량 영역 (초록 테두리)</span>' +
    '<span class="note">사분면은 표시된 종목의 중앙값(변동성·1년 수익률) 기준 — 점이 왼쪽 위에 있을수록 적은 위험으로 더 많이 올랐다는 뜻입니다.</span></div></section>';
}
function renderScatter() {
  const wrap = $("#scatter-wrap");
  if (!wrap) return;
  const scroll = $(".scatter-scroll", wrap);
  if (scroll) scroll.innerHTML = scatterChartHtml();
  const sub = $("#scatter-card .card-sub");
  if (sub) sub.textContent = "X축 연환산 변동성(리스크) · Y축 1년 수익률 · 점 " + scatterPoints(state.scatterMarket || "all").length + "개 — 점에 마우스를 올리면 요약, 클릭하면 종목 상세 모달이 열립니다.";
  const market = state.scatterMarket || "all";
  $$('#scatter-card [data-action="scatter-market"]').forEach(b => b.classList.toggle("active", b.getAttribute("data-val") === market));
  const tip = $("#scatter-tip");
  if (tip) tip.hidden = true;
}

function screenerViewSegHtml() {
  const s = state.screener;
  return '<div class="seg seg-sm" role="tablist" aria-label="보기 방식">' +
    '<button type="button" class="' + (s.view === "table" ? "active" : "") + '" data-action="set-view" data-val="table">▤ 테이블</button>' +
    '<button type="button" class="' + (s.view === "cards" ? "active" : "") + '" data-action="set-view" data-val="cards">▦ 카드</button>' +
    "</div>";
}

function screenerSubviewHtml() {
  if (!DATA) return "";
  const s = state.screener;
  const uCnt = universeCounts();
  const quick = s.kind === "etf" ? "ETF" : s.market === "KR" ? "KR" : s.market === "US" ? "US" : "all";
  const loadNote = UNIVERSE_LOAD_STATE === "loading"
    ? '<span class="note" id="universe-load-note">전체 종목 목록 불러오는 중…</span>'
    : UNIVERSE_LOAD_STATE === "failed"
      ? '<span class="note" id="universe-load-note">전체 목록을 불러오지 못해 기본 ' + uCnt.total + '종목으로 표시합니다.</span>'
      : '<span class="note" id="universe-load-note">한국·미국 대표주와 ETF를 한 화면에서 검색·비교합니다.</span>';
  return '<div class="card card-pad filter-card">' +
    '<div class="universe-head">' +
    '<span class="badge badge-indigo num" id="universe-count-badge">전체 ' + uCnt.total + '종목 · 한국 ' + uCnt.KR + ' / 미국 ' + uCnt.US + '</span>' +
    '<span class="badge badge-slate num">ETF ' + uCnt.etf + ' · 주식 ' + uCnt.stock + '</span>' +
    loadNote +
    '</div>' +
    '<div class="filter-row">' +
    '<div class="search-wrap"><input type="search" id="screener-search" class="input" placeholder="종목명 · 티커 · 섹터 검색 (예: 카카오, AMD, 알테오젠, 반도체)" value="' + esc(s.query) + '" aria-label="종목 검색"></div>' +
    '<div class="seg seg-sm" role="tablist" aria-label="시장·ETF 필터">' +
    [["all", "전체"], ["KR", "한국"], ["US", "미국"], ["ETF", "ETF"]].map(x => '<button type="button" class="' + (quick === x[0] ? "active" : "") + '" data-action="filter-quick" data-val="' + x[0] + '">' + x[1] + "</button>").join("") +
    "</div></div>" +
    '<div class="filter-row">' +
    '<span class="toolbar-label">RSI(14)</span>' +
    '<div class="seg seg-sm" role="tablist" aria-label="RSI 필터">' +
    [["all", "전체"], ["oversold", "과매도 ≤ 30"], ["overbought", "과매수 ≥ 70"]].map(x => '<button type="button" class="' + (s.rsi === x[0] ? "active" : "") + '" data-action="filter" data-filter="rsi" data-val="' + x[0] + '">' + x[1] + "</button>").join("") +
    "</div>" +
    '<label class="toggle-chip' + (s.nearHigh ? " on" : "") + '"><input type="checkbox" id="filter-nearhigh"' + (s.nearHigh ? " checked" : "") + "> 52주 신고가 -5% 이내</label>" +
    '<span class="toolbar-label">정렬</span>' +
    '<select class="input" id="screener-sort" aria-label="정렬 기준">' +
    [["d1", "1일 수익률"], ["w1", "1주 수익률"], ["m1", "1개월 수익률"], ["m3", "3개월 수익률"], ["m6", "6개월 수익률"], ["y1", "1년 수익률"], ["ytd", "올해(YTD) 수익률"], ["rsi14", "RSI(14)"], ["vol1y", "연환산 변동성"], ["marketCap", "시총"]].map(x => '<option value="' + x[0] + '"' + (s.sortKey === x[0] ? " selected" : "") + ">" + x[1] + "</option>").join("") +
    "</select>" +
    '<button type="button" class="btn btn-sm" data-action="toggle-sortdir" aria-label="정렬 방향 바꾸기">' + (s.sortDir === "desc" ? "↓ 내림차순" : "↑ 오름차순") + "</button>" +
    "</div></div>" +
    '<div id="screener-results"></div>' +
    "</div>";
}

function renderScreenerResults() {
  const box = $("#screener-results");
  if (!box) return;
  const s = state.screener;
  const rows = screenerRows();
  const countHtml = '<div class="result-line"><span><b class="num">' + rows.length + "</b>개 종목" +
    (s.query ? ' · "' + esc(s.query) + '" 검색' : "") +
    (s.rsi === "oversold" ? " · RSI ≤ 30 과매도" : s.rsi === "overbought" ? " · RSI ≥ 70 과매수" : "") +
    (s.nearHigh ? " · 52주 신고가 -5% 이내" : "") + "</span>" +
    '<button type="button" class="btn btn-sm" data-action="csv-download">⬇ CSV 내보내기</button></div>';

  if (!rows.length) {
    box.innerHTML = countHtml + '<div class="empty-state"><b>조건에 맞는 종목이 없습니다</b>필터를 완화하거나 검색어를 지워 보세요.</div>';
    return;
  }

  if (s.view === "cards") {
    const cards = rows.map(it => {
      const rsi = isNum(it.rsi14) ? it.rsi14 : null;
      return '<div class="stock-card" data-action="open-detail" data-sym="' + esc(it.symbol) + '" tabindex="0" role="button">' +
        '<div class="sc-head"><div style="min-width:0"><div class="sc-name">' + esc(stockName(it)) + '</div><div class="sc-sym">' + esc(displaySym(it.symbol)) + ' · <span class="t-market ' + (it.market === "US" ? "us" : "kr") + '">' + (it.market === "US" ? "미국" : "국내") + "</span> · " + (it.kind === "etf" ? "ETF" : "주식") + "</div></div>" + starBtnHtml(it) + "</div>" +
        '<div class="sc-price num">' + priceTxt(it.price, it.currency) + "</div>" +
        '<div class="sc-rets">' +
        ["d1", "m1", "m3", "y1"].map(k => '<span class="delta-chip ' + pctCls(it.ret ? it.ret[k] : null) + '">' + PERIOD_LABEL[k] + " " + fmtPct(it.ret ? it.ret[k] : null) + "</span>").join("") +
        "</div>" +
        '<div class="sc-foot"><span>RSI ' + (rsi == null ? "—" : rsi.toFixed(1) + ' <span class="badge ' + rsiBand(rsi).badge + '">' + esc(rsiBand(rsi).short) + "</span>") + "</span>" + posCellHtml(it) + "</div></div>";
    }).join("");
    box.innerHTML = countHtml + '<div class="stock-card-grid">' + cards + "</div>";
    return;
  }

  const cols = [
    { key: "name", label: "종목", cls: "sortable" },
    { key: "price", label: "현재가", cls: "r" },
  ].concat(RET_KEYS.map(k => ({ key: k, label: PERIOD_LABEL[k], cls: "r sortable" })))
    .concat([
      { key: "rsi14", label: "RSI(14)", cls: "r sortable" },
      { key: "pos52", label: "52주 위치", cls: "r sortable" },
      { key: "vol1y", label: "변동성", cls: "r sortable hide-mobile" },
      { key: "ytd", label: "YTD", cls: "r sortable hide-mobile" },
    ]);

  const th = cols.map(c => {
    const isSort = RET_KEYS.indexOf(c.key) >= 0 || ["name", "rsi14", "pos52", "vol1y", "ytd"].indexOf(c.key) >= 0;
    if (!isSort) return '<th class="' + c.cls + '">' + c.label + "</th>";
    const active = s.sortKey === c.key;
    const arrow = active ? (s.sortDir === "desc" ? "▼" : "▲") : "↕";
    return '<th class="' + c.cls + (active ? " active" : "") + '"><button type="button" data-action="sort" data-key="' + c.key + '" title="' + c.label + ' 기준 정렬">' + c.label + ' <span class="sort-arrow">' + arrow + "</span></button></th>";
  }).join("");

  const body = rows.map(it => {
    return '<tr class="clickable" data-action="open-detail" data-sym="' + esc(it.symbol) + '">' +
      '<td><span class="t-name">' + starBtnHtml(it) + esc(stockName(it)) + '</span><span class="t-sym">' + esc(displaySym(it.symbol)) + '</span> <span class="t-market ' + (it.market === "US" ? "us" : "kr") + '">' + (it.market === "US" ? "미국" : "국내") + "</span>" + (it.kind === "etf" ? ' <span class="badge badge-slate">ETF</span>' : "") + "</td>" +
      '<td class="r num"><b>' + priceTxt(it.price, it.currency) + "</b></td>" +
      RET_KEYS.map(k => '<td class="r num ' + pctCls(it.ret ? it.ret[k] : null) + '" style="font-weight:700">' + fmtPct(it.ret ? it.ret[k] : null) + "</td>").join("") +
      '<td class="r num">' + rsiCellHtml(it) + "</td>" +
      '<td class="r">' + posCellHtml(it) + "</td>" +
      '<td class="r num hide-mobile">' + (isNum(it.vol1y) ? it.vol1y.toFixed(1) + "%" : "—") + "</td>" +
      '<td class="r num hide-mobile ' + pctCls(it.ytd) + '" style="font-weight:700">' + fmtPct(it.ytd) + "</td></tr>";
  }).join("");

  box.innerHTML = countHtml + '<div class="table-wrap"><table class="tbl" id="screener-table"><thead><tr>' + th + "</tr></thead><tbody>" + body + "</tbody></table></div>";
}

function buildCsv() {
  const rows = screenerRows();
  const header = ["symbol", "name", "market", "kind", "currency", "price", "d1", "w1", "m1", "m3", "m6", "y1", "ytd", "rsi14", "ma20_dev", "ma60_dev", "ma120_dev", "pos52", "high52", "low52", "vol1y", "drawdown", "peRatio", "marketCap"];
  const escCsv = v => {
    if (v == null) return "";
    const s = String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [header.join(",")];
  rows.forEach(it => {
    const m = it.maDev || {};
    lines.push([
      it.symbol, stockName(it), it.market, it.kind, it.currency, it.price,
      it.ret && it.ret.d1, it.ret && it.ret.w1, it.ret && it.ret.m1, it.ret && it.ret.m3, it.ret && it.ret.m6, it.ret && it.ret.y1,
      it.ytd, it.rsi14, m.ma20, m.ma60, m.ma120, it.pos52, it.high52, it.low52, it.vol1y, it.drawdown, it.peRatio, it.marketCap,
    ].map(escCsv).join(","));
  });
  return "\ufeff" + lines.join("\n");
}
function downloadCsv() {
  try {
    const blob = new Blob([buildCsv()], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "market_pulse_screener.csv";
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("종목 검색 결과 CSV를 내려받았어요");
  } catch (e) { toast("CSV 생성에 실패했어요"); }
}

/* ==========================================================================
   ④ 종목 비교
   ========================================================================== */
function normalizedSeries(sym, period) {
  const it = BY_SYMBOL[sym];
  const daily = DATA && DATA.daily;
  if (!it || !daily) return [];
  const market = it.market === "KR" ? "KR" : "US";
  const dates = (daily.dates || {})[market] || [];
  const closes = (daily.closes || {})[sym] || [];
  if (!dates.length || dates.length !== closes.length) return [];
  const n = DAY_COUNT[period] || 252;
  let end = closes.length - 1;
  while (end >= 0 && !isNum(closes[end])) end--;
  if (end < 1) return [];
  let start = Math.max(0, end - n + 1);
  while (start < end && !isNum(closes[start])) start++;
  if (end - start < 2) return [];
  const base = closes[start];
  if (!base) return [];
  const out = [];
  for (let i = start; i <= end; i++) {
    if (isNum(closes[i])) out.push({ d: dates[i], v: round2((closes[i] / base) * 100) });
  }
  return out;
}
function round2(v) { return Math.round(v * 100) / 100; }

function compareSubviewHtml() {
  if (!DATA) return "";
  const c = state.compare;
  // 관심종목이 2개 이상이고 비교함이 비어 있으면 관심종목으로 한 번만 시작
  if (!c.symbols.length && !c.autoFilled && watchlist.symbols.length >= 2) {
    c.autoFilled = true;
    c.symbols = watchlist.symbols.filter(s => BY_SYMBOL[s]).slice(0, 4);
  }
  const selectedHtml = c.symbols.length ? c.symbols.map((sym, i) => {
    const it = BY_SYMBOL[sym];
    if (!it) return "";
    return '<span class="sym-chip"><span class="dot" style="background:' + COLORS[i % COLORS.length] + '"></span>' + esc(stockName(it)) +
      ' <span class="t-sym">' + esc(displaySym(sym)) + '</span><button type="button" data-action="compare-remove" data-sym="' + esc(sym) + '" aria-label="' + esc(stockName(it)) + ' 비교에서 빼기">✕</button></span>';
  }).join("") : '<span class="note">아직 선택한 종목이 없습니다. 아래에서 2~4개 종목을 골라 보세요.</span>';

  return '<div class="card card-pad">' +
    '<div class="card-head"><div><h2 class="card-title">비교할 종목 선택 <span class="badge badge-slate num">' + c.symbols.length + ' / 4</span></h2>' +
    '<p class="card-sub">최대 4개 · 검색해서 추가하거나 아래 추천 칩을 누르세요.</p></div></div>' +
    '<div class="compare-picker"><div class="search-wrap"><input type="search" id="compare-search" class="input" placeholder="종목명 · 티커 검색 (예: AAPL, 삼성전자, S&P 500)" value="' + esc(c.query) + '" aria-label="비교할 종목 검색" autocomplete="off"></div>' +
    '<div id="compare-suggest" class="suggest-list" hidden></div></div>' +
    '<div class="compare-selected">' + selectedHtml + "</div>" +
    '<div class="drill-subhead">빠른 선택</div><div class="chip-row">' +
    ["SPY", "QQQ", "SMH", "AAPL", "NVDA", "MSFT", "META", "005930.KS", "000660.KS", "005380.KS", "069500.KS"].filter(s => BY_SYMBOL[s]).map(s =>
      '<button type="button" class="chip" data-action="compare-add" data-sym="' + esc(s) + '">+ ' + esc(stockName(BY_SYMBOL[s])) + " <span class=\"t-sym\">" + esc(displaySym(s)) + "</span></button>").join("") +
    "</div></div>" +
    '<div class="card card-pad">' +
    '<div class="card-head"><div><h2 class="card-title">정규화 수익률 (시작 = 100)</h2><p class="card-sub">같은 출발선에서 얼마나 올랐는지 비교 · 일간 종가 기준</p></div>' +
    '<div class="seg seg-sm" role="tablist" aria-label="비교 기간">' +
    [["m1", "1개월"], ["m3", "3개월"], ["m6", "6개월"], ["1y", "1년"], ["2y", "2년"]].map(x => '<button type="button" class="' + (c.period === x[0] ? "active" : "") + '" data-action="compare-period" data-val="' + x[0] + '">' + x[1] + "</button>").join("") +
    "</div></div>" +
    '<div id="compare-chart">' + compareChartHtml() + "</div>" +
    '<div id="compare-table" class="mt-12">' + compareTableHtml() + "</div></div>" +
    "";
}

function compareChartHtml() {
  const c = state.compare;
  if (!c.symbols.length) return '<div class="empty-state"><b>비교할 종목을 2개 이상 선택해 주세요</b>검색창에서 종목을 추가하거나 빠른 선택 칩을 눌러 보세요.</div>';
  const lines = [];
  const legend = [];
  // 23차: 확충 종목은 최근 1년 시세만 있어, 2년 비교에서도 전체를 1년 구간으로 맞춰 공정하게 비교한다.
  const shortUniverse = c.period === "2y" && c.symbols.some(s => BY_SYMBOL[s] && BY_SYMBOL[s].universeOnly);
  const effPeriod = shortUniverse ? "1y" : c.period;
  c.symbols.forEach((sym, i) => {
    const it = BY_SYMBOL[sym];
    const pts = normalizedSeries(sym, effPeriod);
    if (!pts.length) return;
    const color = COLORS[i % COLORS.length];
    lines.push({ name: stockName(it), color: color, values: pts, width: 2.2 });
    const last = pts[pts.length - 1].v;
    legend.push('<span class="lg"><span class="sw" style="background:' + color + '"></span>' + esc(stockName(it)) + ' <span class="num ' + pctCls(last - 100) + '">' + fmtPct(last - 100) + "</span></span>");
  });
  if (!lines.length) return '<div class="chart-empty">선택한 종목의 기간 데이터가 부족합니다.</div>';
  return '<div class="chart-legend">' + legend.join("") + "</div>" +
    '<div class="chart-box" id="compare-chart-svg">' + lineChartSvg(lines, {
      height: 300, label: "종목 비교 정규화 수익률", fmtY: v => v.toFixed(0), fmtX: d => shortDate(d),
      tip: { title: "종목 비교 (시작값 = 100)", fmtValue: v => Number(v).toFixed(1) },
    }) + "</div>" +
    (shortUniverse ? '<p class="note mt-8">확충 종목은 최근 1년 시세만 제공되어, 2년 구간에서도 모든 종목을 1년 구간으로 맞춰 비교했습니다.</p>' : "") +
    (lines.length === 1 ? '<p class="note mt-8">비교를 위해 종목을 하나 더 추가해 보세요.</p>' : "");
}

function compareTableHtml() {
  const c = state.compare;
  if (c.symbols.length < 1) return "";
  const rows = [
    { label: "현재가", get: it => priceTxt(it.price, it.currency), raw: null, best: null },
    { label: "1개월", get: it => fmtPct(it.ret && it.ret.m1), raw: it => it.ret && it.ret.m1, best: "max", cls: v => pctCls(v) },
    { label: "3개월", get: it => fmtPct(it.ret && it.ret.m3), raw: it => it.ret && it.ret.m3, best: "max", cls: v => pctCls(v) },
    { label: "1년", get: it => fmtPct(it.ret && it.ret.y1), raw: it => it.ret && it.ret.y1, best: "max", cls: v => pctCls(v) },
    { label: "연환산 변동성", get: it => isNum(it.vol1y) ? it.vol1y.toFixed(1) + "%" : "—", raw: it => it.vol1y, best: "min" },
    { label: "RSI(14)", get: it => isNum(it.rsi14) ? it.rsi14.toFixed(1) : "—", raw: it => it.rsi14, best: null },
    { label: "52주 위치", get: it => isNum(it.pos52) ? it.pos52.toFixed(0) + "%" : "—", raw: it => it.pos52, best: null },
    { label: "20일선 이격", get: it => fmtPct(it.maDev && it.maDev.ma20), raw: it => it.maDev && it.maDev.ma20, best: null, cls: v => pctCls(v) },
    { label: "60일선 이격", get: it => fmtPct(it.maDev && it.maDev.ma60), raw: it => it.maDev && it.maDev.ma60, best: null, cls: v => pctCls(v) },
    { label: "올해(YTD)", get: it => fmtPct(it.ytd), raw: it => it.ytd, best: "max", cls: v => pctCls(v) },
    { label: "시가총액", get: it => capTxt(it.marketCap), raw: it => it.marketCap, best: "max" },
    { label: "PER", get: it => isNum(it.peRatio) ? it.peRatio.toFixed(1) + "배" : "—", raw: it => it.peRatio, best: "min" },
    { label: "영업이익률", get: it => isNum((it.financials || {}).operatingMargin) ? it.financials.operatingMargin.toFixed(1) + "%" : "—", raw: it => (it.financials || {}).operatingMargin, best: "max" },
    { label: "ROE", get: it => isNum((it.financials || {}).roe) ? it.financials.roe.toFixed(1) + "%" : "—", raw: it => (it.financials || {}).roe, best: "max" },
    { label: "PBR", get: it => isNum((it.financials || {}).pbr) ? it.financials.pbr.toFixed(2) + "배" : "—", raw: it => (it.financials || {}).pbr, best: null },
    { label: "부채비율", get: it => isNum((it.financials || {}).debtRatio) ? it.financials.debtRatio.toFixed(1) + "%" : "—", raw: it => (it.financials || {}).debtRatio, best: "min" },
  ];
  const items = c.symbols.map(s => BY_SYMBOL[s]).filter(Boolean);
  const head = '<tr><th>지표</th>' + items.map((it, i) =>
    '<th><button type="button" class="cmp-name-btn" data-action="open-detail" data-sym="' + esc(it.symbol) + '"><span class="dot" style="width:8px;height:8px;border-radius:50%;background:' + COLORS[i % COLORS.length] + ';display:inline-block"></span>' + esc(stockName(it)) + ' <span class="t-sym">' + esc(displaySym(it.symbol)) + "</span></button></th>").join("") + "</tr>";
  const body = rows.map(r => {
    let bestIdx = -1;
    if (r.best && items.length > 1) {
      const vals = items.map(it => r.raw ? r.raw(it) : null);
      const valid = vals.map((v, i) => ({ v: v, i: i })).filter(x => isNum(x.v));
      if (valid.length) {
        const target = r.best === "max" ? Math.max.apply(null, valid.map(x => x.v)) : Math.min.apply(null, valid.map(x => x.v));
        if (valid.filter(x => x.v === target).length < valid.length) bestIdx = valid.find(x => x.v === target).i;
      }
    }
    return "<tr><td class=\"cmp-metric\">" + r.label + "</td>" + items.map((it, i) => {
      const raw = r.raw ? r.raw(it) : null;
      const cls = r.cls ? r.cls(raw) : "";
      return '<td class="num ' + cls + (i === bestIdx ? " cmp-best" : "") + '" style="font-weight:700">' + esc(r.get(it)) + (i === bestIdx ? '<span class="cmp-best-badge">BEST</span>' : "") + "</td>";
    }).join("") + "</tr>";
  }).join("");
  return '<div class="cmp-table-wrap"><table class="cmp-table"><thead>' + head + "</thead><tbody>" + body + "</tbody></table></div>";
}

function renderCompareSuggest() {
  const box = $("#compare-suggest");
  if (!box) return;
  const c = state.compare;
  const q = norm(c.query);
  let items = UNIVERSE.filter(it => c.symbols.indexOf(it.symbol) < 0);
  if (q) items = items.filter(it => norm(stockName(it)).indexOf(q) >= 0 || norm(it.symbol).indexOf(q) >= 0 || norm(it.sector).indexOf(q) >= 0);
  else items = items.slice(0, 14);
  items = items.slice(0, 14);
  if (!items.length) { box.innerHTML = '<div class="pf-empty" style="padding:10px">검색 결과가 없습니다.</div>'; box.hidden = false; return; }
  box.innerHTML = items.map(it =>
    '<button type="button" class="suggest-item" data-action="compare-add" data-sym="' + esc(it.symbol) + '"><span><span class="s-name">' + esc(stockName(it)) + '</span><span class="s-sym">' + esc(displaySym(it.symbol)) + " · " + (it.market === "US" ? "미국" : "국내") + " " + (it.kind === "etf" ? "ETF" : "주식") + '</span></span><span class="num ' + pctCls(it.ret ? it.ret[state.compare.period] : null) + '" style="font-weight:700;font-size:12px">' + fmtPct(it.ret ? it.ret[state.compare.period] : null) + "</span></button>").join("");
  box.hidden = false;
}
function renderCompareResults() {
  const chart = $("#compare-chart"); if (chart) chart.innerHTML = compareChartHtml();
  const table = $("#compare-table"); if (table) table.innerHTML = compareTableHtml();
}
function addCompare(sym) {
  const c = state.compare;
  if (!BY_SYMBOL[sym]) return;
  if (c.symbols.indexOf(sym) >= 0) { toast("이미 비교에 담긴 종목이에요"); return; }
  if (c.symbols.length >= 4) { toast("비교는 최대 4개까지 가능해요"); return; }
  c.symbols.push(sym);
  c.query = "";
  renderCompare();
  const box = $("#compare-suggest"); if (box) box.hidden = true;
}

/* ==========================================================================
   🌍 거시경제 — 📋 전체 지표 요약(첫 화면) · 📈 금리·변동성·빚투 · 🛢️ 원자재·환율·종합위험 추이
   ========================================================================== */
function macroSeriesValue(id) {
  const macro = (DATA && DATA.macro) || [];
  return macro.filter(m => m.id === id)[0] || null;
}

function macroReads() {
  const out = [];
  const us10 = IND("us10y"), sp = IND("spread"), vix = IND("vix"), move = IND("move"),
    hy = IND("hy"), ig = IND("ig"), cnn = IND("cnn"), dxy = IND("dxy"), fx = IND("usdkrw");
  const add = (area, tone, text) => out.push({ area: area, tone: tone, text: text });
  const toneWord = { good: "안정", neutral: "중립", watch: "주의", warn: "경계" };

  if (us10 && isNum(us10.value)) {
    const tone = us10.value >= 4.5 ? "warn" : us10.value >= 4.0 ? "watch" : "good";
    let t = "미국 10년물 " + us10.display + (tone === "warn" ? " — 4.5% 이상 고금리 구간으로 주식 밸류에이션에 부담" : tone === "watch" ? " — 4%대로 중립보다 다소 높은 수준" : " — 4% 미만으로 주식에 우호적");
    if (sp && isNum(sp.value)) t += sp.value < 0 ? " · 10년-2년 금리차 " + sp.value.toFixed(2) + "%p 역전(경기 둔화 신호)" : " · 10년-2년 금리차 +" + sp.value.toFixed(2) + "%p 정상 곡선";
    add("금리", tone, t + ".");
  }
  if (vix && isNum(vix.value)) {
    const tone = vix.value < 15 ? "good" : vix.value < 20 ? "neutral" : vix.value < 30 ? "watch" : "warn";
    let t = "VIX " + vix.display + " (" + (vix.value < 15 ? "안정" : vix.value < 20 ? "보통" : vix.value < 30 ? "주의" : "경계") + ")";
    if (move && isNum(move.value)) {
      t += " · MOVE " + move.display + " (" + (move.value < 80 ? "안정" : move.value < 100 ? "보통" : move.value < 120 ? "주의" : "경계") + ")";
    }
    add("변동성", tone, t + ". 주식·채권 변동성이 함께 낮으면 위험 선호가 유지되는 환경입니다.");
  }
  const md = DATA && DATA.margin_debt;
  if (md && isNum(md.yoy)) {
    const y = md.yoy;
    const tone = y >= 50 ? "warn" : y >= 25 ? "watch" : y <= -15 ? "watch" : y < 0 ? "neutral" : "good";
    let t = "빛투(신용잔고 전년동기비) " + md.yoy_display + " — 신용잔고 " + md.display + " (" + (md.as_of_label || "") + ")";
    if (y >= 50) t += ". 과열 구간(＋50% 이상)으로 레버리지가 빠르게 불었어요.";
    else if (y <= -15) t += ". 레버리지가 줄어드는 침체 구간이에요.";
    else t += ". 레버리지가 완만하게 " + (y >= 0 ? "늘고" : "줄고") + " 있어요.";
    if (md.stale) t += " (직전 저장값)";
    add("레버리지", tone, t);
  }
  if (hy && isNum(hy.value)) {
    const tone = hy.value < 4.0 ? "good" : hy.value < 5.0 ? "watch" : "warn";
    let t = "하이일드 신용스프레드 " + hy.display + " (" + (hy.value < 4 ? "안정" : hy.value < 5 ? "주의" : "경계") + ")";
    if (ig && isNum(ig.value)) t += " · 투자등급 " + ig.display;
    add("신용", tone, t + ". 스프레드가 낮고 안정적이면 기업 자금 조달 여건이 우호적입니다.");
  }
  if (dxy && isNum(dxy.value)) {
    const tone = dxy.value >= 105 ? "watch" : dxy.value < 100 ? "good" : "neutral";
    let t = "달러인덱스 " + dxy.display + " (" + (dxy.value >= 105 ? "달러 강세 — 한국·신흥국 부담" : dxy.value < 100 ? "달러 약세 — 위험자산 우호적" : "달러 중립") + ")";
    if (fx && isNum(fx.value)) {
      t += " · 원/달러 " + fx.display + " (" + (fx.value >= 1400 ? "원화 약세 주의" : fx.value >= 1350 ? "원화 약세 경계" : "원화 안정") + ")";
    }
    add("달러·환율", tone, t + ".");
  }
  if (cnn && isNum(cnn.value)) {
    const v = cnn.value;
    const tone = (v < 25 || v > 75) ? "watch" : "neutral";
    add("심리", tone, "CNN 공포·탐욕지수 " + cnn.display + " (" + (v < 25 ? "극단 공포 구간 — 역발상 관점" : v < 45 ? "공포" : v <= 55 ? "중립" : v <= 75 ? "탐욕" : "극단 탐욕 — 과열 주의") + ").");
  }
  const parts = [];
  const gold = macroSeriesValue("gold"), copper = macroSeriesValue("copper"), btc = macroSeriesValue("btc"), wti = IND("wti");
  const chg1m = it => it && it.changes && it.changes.m1 ? it.changes.m1.pct : null;
  if (gold) parts.push("금 " + gold.display + " (" + fmtPct(chg1m(gold), 1) + ")");
  if (wti && isNum(wti.value)) parts.push("WTI " + wti.display + " (" + fmtPct(wti.changes && wti.changes.m1 ? wti.changes.m1.pct : null, 1) + ")");
  if (copper) parts.push("구리 " + copper.display + " (" + fmtPct(chg1m(copper), 1) + ")");
  if (btc) parts.push("BTC " + btc.display + " (" + fmtPct(chg1m(btc), 1) + ")");
  if (parts.length) add("원자재", "neutral", "최근 1개월: " + parts.join(" · ") + ". 금·구리는 경기와 달러, 유가는 물가, 비트코인은 위험 선호의 온도계로 참고합니다.");
  return { reads: out, toneWord: toneWord };
}

function macroChartCard(opts) {
  const period = state.macroPeriod;
  const series = opts.series || [];
  const sliced = sliceSeries(series, period);
  const lines = opts.lines ? opts.lines.map(l => ({ name: l.name, color: l.color, values: sliceSeries(l.series, period), area: l.area, width: l.width, dashed: l.dashed })) : [{
    name: opts.title, color: opts.color || "#4f46e5", values: sliced, area: true, width: 2.2,
  }];
  let valueHtml = "";
  if (opts.value != null) {
    const chg = opts.changes && opts.changes.d1;
    valueHtml = '<div class="cc-right"><div class="cc-val num">' + esc(opts.value) + "</div>" +
      '<div class="cc-sub num ' + pctCls(chg && chg.abs != null ? chg.abs : null) + '">' + esc(chg && chg.text ? chg.text : "—") + " (전일)</div></div>";
  }
  return '<div class="card card-pad chart-card"><div class="cc-top"><div><h3 class="cc-title">' + esc(opts.title) + '</h3><div class="cc-sub">' + esc(opts.subtitle || "") + "</div></div>" + valueHtml + "</div>" +
    '<div class="chart-box">' + lineChartSvg(lines, {
      height: opts.height || 190, label: opts.title, zeroLine: !!opts.zeroLine, fmtY: opts.fmtY || (v => v.toFixed(2)), fmtX: d => shortDate(d),
      refLines: opts.refLines, signal: opts.signal, watermark: opts.watermark !== false ? (typeof opts.watermark === "string" ? opts.watermark : "normal") : false,
      highlightLast: opts.highlightLast !== false,
    }) + "</div>" + (opts.note ? '<p class="note mt-8">' + esc(opts.note) + "</p>" : "") + "</div>";
}

function indStatusBadge(ind) {
  if (ind.stale) return { label: "지연", cls: "badge-warn", title: "일시 수집 실패로 이전 값 유지" };
  if (ind.delayed) return { label: "일간 공표", cls: "badge-slate", title: "일간 공표라 실시간이 아님" };
  if (ind.rating) return { label: String(ind.rating), cls: "badge-indigo", title: "지표 등급" };
  return { label: "정상", cls: "badge-good", title: "최신 수집" };
}

function liquidityRowsHtml() {
  const items = (DATA && DATA.liquidity && DATA.liquidity.items) || [];
  if (!items.length) return "";
  return items.map(it => {
    const st = it.state === "expand" ? { label: "확대", cls: "badge-good" } : it.state === "contract" ? { label: "수축", cls: "badge-warn" } : it.state === "flat" ? { label: "보합", cls: "badge-slate" } : { label: it.partial ? "잔액만" : "—", cls: "badge-slate" };
    const yoyCell = it.yoy != null ? '<span class="num ' + pctCls(it.yoy) + '">' + esc(it.yoy_display) + "</span> <span class=\"note\">YoY</span>" : '<span class="note">—</span>';
    return '<tr class="liq-row"><td class="ind-name-cell"><b>💧 ' + esc(it.name) + ' <span class="note">' + esc(it.region) + '</span></b><span class="ind-sub">' + esc(it.source || "") + '</span></td>' +
      '<td class="r num"><b>' + esc(it.display || "—") + '</b></td>' +
      '<td class="r num">' + yoyCell + '</td><td class="r num">—</td><td class="r num">—</td>' +
      '<td class="c"><span class="badge ' + st.cls + '">' + st.label + '</span></td><td>' + esc(it.as_of_label || "—") + '</td></tr>';
  }).join("");
}

function indicatorTableHtml() {
  const inds = DATA.indicators || [];
  if (!inds.length) return "";
  const rows = inds.map(ind => {
    const c = ind.changes || {};
    const st = indStatusBadge(ind);
    const cell = (k) => {
      const ch = c[k] || {};
      const cls = ind.style === "abs" ? pctCls(ch.abs) : pctCls(ch.abs);
      return '<td class="r num ' + cls + '">' + esc(ch.text || "—") + "</td>";
    };
    return '<tr class="ind-row" data-ind-id="' + esc(ind.id) + '"><td class="ind-name-cell"><b>' + esc(ind.name) + '</b><span class="ind-sub">' + esc(ind.meaning || "") + '</span></td>' +
      '<td class="r num"><b>' + esc(ind.display || "—") + "</b></td>" + cell("d1") + cell("w1") + cell("m1") +
      '<td class="c"><span class="badge ' + st.cls + '" title="' + esc(st.title) + '">' + esc(st.label) + '</span></td>' +
      '<td>' + esc(ind.as_of_label || "—") + '</td></tr>';
  }).join("");
  return '<section class="card card-pad" aria-label="전체 지표 요약 표" id="indicator-table"><div class="card-head"><div><h2 class="card-title">📋 전체 지표 요약 표 <span class="badge badge-slate num">' + inds.length + '개</span>' + ((DATA.liquidity && (DATA.liquidity.items || []).length) ? ' <span class="badge badge-slate num">💧 통화량 ' + DATA.liquidity.items.length + '개</span>' : '') + '</h2>' +
    '<p class="card-sub">16개 핵심 지표 + 💧 한·미 통화량(M1·M2·스테이블코인) 행을 한눈에 비교 — 현재값·전일 대비·상태 배지·기준시각입니다. 통화량 행은 전년비(YoY) 기준이며 표는 옆으로 밀어 볼 수 있습니다.</p></div></div>' +
    '<div class="table-wrap"><table class="tbl ind-table"><thead><tr><th>지표명</th><th class="r">현재값</th><th class="r">전일대비</th><th class="r">1주</th><th class="r">1개월</th><th class="c">상태</th><th>기준시각</th></tr></thead><tbody>' + rows + liquidityRowsHtml() + '</tbody></table></div>' +
    '<p class="note mt-8">상태 배지: 정상(최신 수집) / 지연(일시 수집 실패로 이전 값 유지) / 일간 공표(실시간 아님) / 지표 등급. 기준시각·출처는 각 지표 카드 상세에도 표시됩니다.</p></section>';
}

// 21차(P1-3): 거시 핵심 지표 미니 카드 → 요약 표의 해당 지표 행으로 부드럽게 스크롤 + 잠깐 하이라이트
let indRowHitTimer = null;
function focusIndicatorRow(indId) {
  if (!indId) return false;
  const row = document.querySelector('#indicator-table tr[data-ind-id="' + String(indId).replace(/"/g, "") + '"]');
  if (!row) return false;
  if (indRowHitTimer) clearTimeout(indRowHitTimer);
  $$("#indicator-table tr.ind-row-hit").forEach(r => r.classList.remove("ind-row-hit"));
  void row.offsetWidth; // 같은 행을 다시 눌러도 애니메이션이 다시 시작되게
  row.classList.add("ind-row-hit");
  try { row.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (e) { row.scrollIntoView(); }
  indRowHitTimer = setTimeout(function () { row.classList.remove("ind-row-hit"); }, 2400);
  return true;
}

function marginDebtPeriodSlice(series, period) {
  const months = { "3m": 3, "6m": 6, "1y": 12, "2y": 24, "3y": 36 }[period] || 12;
  const arr = series || [];
  return arr.slice(-Math.min(arr.length, months + 1));
}

function marginDebtCardHtml() {
  const md = DATA && DATA.margin_debt;
  if (!md) return "";
  const all = (md.yoy_series || []).filter(p => p && isNum(p.v));
  if (all.length < 2) return "";
  const sliced = marginDebtPeriodSlice(all, state.macroPeriod);
  const periodLabel = { "3m": "3개월", "6m": "6개월", "1y": "1년", "2y": "2년", "3y": "3년" }[state.macroPeriod] || "1년";
  return '<div class="card card-pad chart-card margin-debt-card" id="margin-debt-card">' +
    '<div class="cc-top"><div><h3 class="cc-title">🦊 빛투 (Margin Debt YoY)</h3>' +
    '<div class="cc-sub">FINRA 신용잔고 전년동기비 · 월간 · 0% 기준선 · 과열 고점(≥+50%) · 침체 저점(≤−15%) 펄스 폭스 마커 · ' + esc(periodLabel) + '</div></div>' +
    '<div class="cc-right"><div class="cc-val num ' + pctCls(md.yoy) + '">' + esc(md.yoy_display || "—") + '</div>' +
    '<div class="cc-sub num">신용잔고 ' + esc(md.display || "—") + ' · ' + esc(md.as_of_label || "—") + '</div></div></div>' +
    '<div class="chart-box">' + lineChartSvg([{ name: "Margin Debt YoY", color: "#7c3aed", values: sliced, area: true, width: 2.2 }], {
      height: 190, label: "빛투 FINRA 신용잔고 전년동기비 차트", zeroLine: true,
      fmtY: v => (v > 0 ? "+" : "") + v.toFixed(0) + "%", fmtX: d => String(d).slice(0, 7).replace("-", "."),
      refLines: [{ value: 50, color: "#f59e0b", label: "+50% 과열" }, { value: -15, color: "#2563eb", label: "−15% 침체" }],
      signal: { high: 50, low: -15, highMood: "dizzy", lowMood: "happy", maxEach: 2 },
      watermark: "normal", highlightLast: true,
    }) + "</div>" +
    '<p class="note mt-8">출처: ' + esc(md.source || "FINRA Margin Statistics") + ' · ' + esc(md.as_of_label || "") + (md.stale ? ' · <span class="badge badge-warn">지연</span> 일시 수집 실패로 직전 저장값 유지' : '') + ' · 월별 원자료에서 전년동기비를 직접 계산합니다.</p>' +
    "</div>";
}

function renderMacro() {
  const el = $("#tab-macro");
  if (!DATA) return;
  const r = DATA.risk || {};
  const inds = (DATA.indicators || []).map(ind => {
    const d1 = (ind.changes || {}).d1 || {};
    const cls = pctCls(d1.abs);
    const spark = sparkSvg(sliceSeries(seriesById(ind.id), "1y").map(p => p.v), { w: 64, h: 26, color: cls === "up" ? "#dc2626" : cls === "down" ? "#2563eb" : "#6366f1" });
    return '<div class="ind-mini' + (ind.stale ? " stale" : "") + '" data-action="open-detail-ind" data-ind="' + esc(ind.id) + '" title="' + esc(ind.meaning || "") + '">' +
      '<div class="im-top"><span class="im-name">' + esc(ind.name) + "</span>" + (ind.stale ? '<span class="badge badge-warn">지연</span>' : "") + "</div>" +
      '<div class="im-value num">' + esc(ind.display || "—") + "</div>" +
      '<div class="im-row"><div class="im-chg ' + cls + '">' + esc(d1.text || "—") + "<small>1주 " + esc(((ind.changes || {}).w1 || {}).text || "—") + " · 1개월 " + esc(((ind.changes || {}).m1 || {}).text || "—") + "</small></div>" +
      '<div class="im-spark">' + spark + "</div></div></div>";
  }).join("");

  const us10 = IND("us10y"), us2 = IND("us2y"), spread = IND("spread"), vix = IND("vix"), move = IND("move"), cnn = IND("cnn"),
    dxy = IND("dxy"), fx = IND("usdkrw"), wti = IND("wti");
  const gold = macroSeriesValue("gold"), copper = macroSeriesValue("copper"), btc = macroSeriesValue("btc");
  function indOpts(ind) {
    if (!ind) return null;
    return { value: ind.display, changes: ind.changes, series: seriesById(ind.id) };
  }
  const charts = [];
  const assetCharts = [];
  if (us10 && us2) {
    charts.push(macroChartCard({
      title: "미국 국채 금리 (10년 vs 2년)", subtitle: "10년물 " + us10.display + " · 2년물 " + (us2.display || "—") + " · 단위 %",
      lines: [
        { name: "10년물", color: "#4f46e5", series: seriesById("us10y"), width: 2.2 },
        { name: "2년물", color: "#f59e0b", series: seriesById("us2y"), width: 2 },
      ],
      fmtY: v => v.toFixed(1) + "%",
    }));
  }
  if (spread) charts.push(macroChartCard(Object.assign({
    title: "10년-2년 금리차", subtitle: "0 아래면 장단기 금리 역전 · 단위 %p", zeroLine: true, color: "#7c3aed",
    fmtY: v => v.toFixed(2) + "%p",
  }, indOpts(spread))));
  if (vix) charts.push(macroChartCard(Object.assign({
    title: "VIX (주식 변동성)", subtitle: "노란 점선 +20 주의 · 빨간 점선 +30 공포 · 고점(≥25) 😵 / 저점(≤15) 😊 펄스 폭스 · 단위 포인트", color: "#0ea5e9", fmtY: v => v.toFixed(0),
    refLines: [{ value: 20, color: "#f59e0b", label: "+20 주의" }, { value: 30, color: "#dc2626", label: "+30 공포" }],
    signal: { high: 25, low: 15, highMood: "dizzy", lowMood: "happy", maxEach: 2 },
  }, indOpts(vix))));
  if (move) charts.push(macroChartCard(Object.assign({
    title: "MOVE (채권 변동성)", subtitle: "노란 점선 +80 주의 · 빨간 점선 +110 경계 · 고점(≥110) 😵 / 저점(≤80) 😊 펄스 폭스 · 단위 포인트", color: "#0891b2", fmtY: v => v.toFixed(0),
    refLines: [{ value: 80, color: "#f59e0b", label: "+80 주의" }, { value: 110, color: "#dc2626", label: "+110 경계" }],
    signal: { high: 110, low: 80, highMood: "dizzy", lowMood: "happy", maxEach: 2 },
  }, indOpts(move))));
  const mdCard = marginDebtCardHtml();
  if (mdCard) charts.push(mdCard);
  if (cnn) assetCharts.push(macroChartCard(Object.assign({ title: "CNN 공포·탐욕지수", subtitle: "0~100 · 10 미만 극단 공포 주목", color: "#8b5cf6", fmtY: v => v.toFixed(0) }, indOpts(cnn))));
  if (dxy) assetCharts.push(macroChartCard(Object.assign({ title: "달러인덱스 (DXY)", subtitle: "달러의 힘 — 높을수록 신흥국·원화 부담", color: "#059669", fmtY: v => v.toFixed(0) }, indOpts(dxy))));
  if (fx) assetCharts.push(macroChartCard(Object.assign({ title: "원/달러 환율", subtitle: "KRW · 높을수록 원화 약세", color: "#d97706", fmtY: v => fmtNum(v, 0) + "원" }, indOpts(fx))));
  if (gold && seriesById("gold").length) assetCharts.push(macroChartCard({ title: "금 (Gold 선물)", subtitle: "COMEX 금 선물 · 단위 $", color: "#ca8a04", value: gold.display, changes: gold.changes, series: seriesById("gold"), fmtY: v => "$" + fmtNum(v, 0) }));
  if (wti) assetCharts.push(macroChartCard(Object.assign({ title: "WTI 유가", subtitle: "NYMEX WTI 선물 · 단위 $", color: "#dc2626", fmtY: v => "$" + v.toFixed(0) }, indOpts(wti))));
  if (copper && seriesById("copper").length) assetCharts.push(macroChartCard({ title: "구리 (Copper 선물)", subtitle: "COMEX 구리 선물 · 단위 $", color: "#b45309", value: copper.display, changes: copper.changes, series: seriesById("copper"), fmtY: v => "$" + v.toFixed(2) }));
  if (btc && seriesById("btc").length) assetCharts.push(macroChartCard({ title: "비트코인 (BTC)", subtitle: "BTC-USD · 단위 $", color: "#f97316", value: btc.display, changes: btc.changes, series: seriesById("btc"), fmtY: v => "$" + (v >= 1000 ? fmtNum(v, 0) : v.toFixed(0)) }));

  const mr = macroReads();
  const toneBadge = { good: "badge-risk-safe", neutral: "badge-slate", watch: "badge-risk-caution", warn: "badge-risk-alert" };
  const readsHtml = mr.reads.map(x => '<div class="read-row"><span class="read-area">' + esc(x.area) + '</span><span class="badge ' + toneBadge[x.tone] + '">' + esc(mr.toneWord[x.tone]) + '</span><span class="read-text">' + esc(x.text) + "</span></div>").join("");
  const vs = [["3m", "3개월"], ["6m", "6개월"], ["1y", "1년"], ["2y", "2년"], ["3y", "3년"]].map(x => '<button type="button" class="' + (state.macroPeriod === x[0] ? "active" : "") + '" data-action="set-period" data-set="macroPeriod" data-val="' + x[0] + '">' + x[1] + "</button>").join("");
  const groupsHtml = (r.groups || []).map(g => {
    const score = Math.max(0, Math.min(100, Number(g.score) || 0));
    return '<div class="group-bar"><div class="gb-top"><span>' + esc(g.label) + '</span><span class="gb-score">' + score + " · " + '<span class="badge ' + riskZoneClass(g.level, score) + '">' + esc(g.level || "") + '</span></span></div><div class="meter"><span style="width:' + score + '%"></span></div></div>';
  }).join("");

  const sub = ensureSub("macro");
  const periodTxt = esc({ "3m": "3개월", "6m": "6개월", "1y": "1년", "2y": "2년", "3y": "3년" }[state.macroPeriod] || "1년");
  const subDesc = sub === "rates" ? "미국 국채 금리·장단기 금리차·변동성(VIX·MOVE)·빚투(신용잔고)를 한 화면에서 봅니다."
    : sub === "assets" ? "달러·원/달러 환율·원자재·비트코인·심리 지표와 종합위험도 구성·해석을 봅니다."
    : "16개 핵심 지표를 1년 미니 차트 카드로 먼저 한눈에 보고, 거시경제 4사분면 국면 지도 → 아래 📋 전체 지표 요약 표 순서로 봅니다.";
  el.innerHTML =
    '<div class="page-head"><div><h1 class="page-title">' + esc(subLabel("macro", sub)) + '</h1>' +
    '<p class="page-sub">' + esc(subDesc) + "</p></div>" +
    '<div class="page-head-right">' + (sub === "table" ? "" : '<div class="seg seg-sm" role="tablist" aria-label="차트 기간">' + vs + "</div>") + "</div></div>" +
    subBarHtml("macro") +
    subOpen("macro", "table") +
    '<section aria-label="핵심 지표 16개"><h2 class="section-title">핵심 지표 카드</h2><p class="section-sub">각 카드는 1년 미니 차트 · 변화는 전일 / 1주 / 1개월 기준입니다. 카드를 누르면 아래 📋 전체 지표 요약 표의 해당 지표 행으로 이동해 잠깐 강조합니다.</p><div class="ind-grid" style="margin-top:10px">' + inds + "</div></section>" +
    quadrantCardHtml() +
    indicatorTableHtml() +
    "</div>" +
    subOpen("macro", "rates") +
    '<section aria-label="금리·변동성·빚투 차트"><h2 class="section-title">금리 · 변동성 · 빚투 추이</h2><p class="section-sub">' + periodTxt + ' 구간 추이(차트 기간 버튼으로 3개월~3년 전환) · 출처 Yahoo Finance · CNBC · FINRA</p>' +
    '<div class="grid-2" style="margin-top:10px">' + charts.join("") + "</div></section>" +
    "</div>" +
    subOpen("macro", "assets") +
    '<section class="card card-pad" aria-label="시장 국면 해석"><div class="card-head"><div><h2 class="card-title">🧠 시장 국면 해석</h2>' +
    '<p class="card-sub">' + esc(r.regime || "") + " · " + esc(r.as_of_label || "") + " · 규칙 기반 자동 해석(참고용)</p></div>" +
    '<span class="badge ' + riskZoneClass(r.zone, r.score) + '">종합위험도 ' + esc(String(r.score != null ? r.score : "—")) + "점 · " + esc(r.zone || "") + "</span></div>" +
    '<p style="margin:0 0 8px;font-size:13.5px;font-weight:700;color:var(--ink)">' + esc(r.headline || "") + "</p>" +
    '<p class="note" style="margin:0 0 12px">' + esc(r.summary || "") + "</p>" +
    '<div class="group-bars" style="margin-bottom:14px">' + groupsHtml + "</div>" +
    '<div class="read-list">' + readsHtml + "</div>" +
    (r.next_line ? '<p class="note" style="margin:12px 0 0;padding-top:10px;border-top:1px solid var(--line-soft)">' + esc(r.next_line) + (r.trend_line ? " · " + esc(r.trend_line) : "") + "</p>" : "") +
    "</section>" +
    '<section aria-label="원자재·환율 차트"><h2 class="section-title">원자재 · 환율 · 심리 추이</h2><p class="section-sub">' + periodTxt + ' 구간 추이 · 출처 Yahoo Finance · CNN · FRED</p>' +
    '<div class="grid-2" style="margin-top:10px">' + assetCharts.join("") + "</div></section>" +
    "</div>";
}

/* ==========================================================================
   ⑥ 관심종목 · 포트폴리오
   ========================================================================== */
function renderPortfolio() {
  const el = $("#tab-portfolio");
  if (!DATA) return;
  const pf = state.portfolio;

  // 관심종목 카드
  const watchSymbols = watchlist.symbols.filter(s => BY_SYMBOL[s]);
  const watchHtml = watchSymbols.length ? '<div class="watch-grid">' + watchSymbols.map(sym => {
    const it = BY_SYMBOL[sym];
    const h = HIST[sym];
    const spark = h && h.c ? sparkSvg(h.c.slice(-52), { w: 260, h: 42, area: true }) : "";
    const rsi = isNum(it.rsi14) ? it.rsi14.toFixed(1) : "—";
    return '<div class="watch-card" data-action="open-detail" data-sym="' + esc(sym) + '" tabindex="0" role="button">' +
      '<div class="wc-head"><div style="min-width:0"><div class="wc-name">' + esc(stockName(it)) + '</div><div class="sc-sym">' + esc(displaySym(sym)) + " · " + (it.market === "US" ? "미국" : "국내") + " " + (it.kind === "etf" ? "ETF" : "주식") + " · RSI " + rsi + (isNum(it.rsi14) ? " · " + esc(rsiBand(it.rsi14).short) : "") + "</div></div>" +
      '<button type="button" class="star-btn on" data-action="toggle-watch" data-sym="' + esc(sym) + '" data-watch-label="star" aria-label="관심종목에서 빼기" aria-pressed="true">★</button></div>' +
      '<div class="wc-price num">' + priceTxt(it.price, it.currency) + "</div>" +
      '<div class="wc-rets">' + ["d1", "m1", "y1"].map(k => '<span class="delta-chip ' + pctCls(it.ret ? it.ret[k] : null) + '">' + PERIOD_LABEL[k] + " " + fmtPct(it.ret ? it.ret[k] : null) + "</span>").join("") + "</div>" +
      '<div class="wc-spark">' + spark + "</div></div>";
  }).join("") + "</div>" : '<div class="empty-state"><b>아직 관심종목이 없어요</b>종목 검색에서 ☆ 아이콘을 누르거나 종목 상세 창에서 "☆ 관심 추가"를 누르면 여기에 모입니다.</div>';

  // 포트폴리오 편집기 행
  const pfRows = portfolio.length ? portfolio.map(row => {
    const it = BY_SYMBOL[row.symbol];
    return '<div class="pf-row"><div class="pf-main"><div class="pf-name">' + esc(it ? stockName(it) : row.symbol) + '</div><div class="pf-sym">' + esc(displaySym(row.symbol)) + (it ? " · " + (it.market === "US" ? "미국" : "국내") + " " + (it.kind === "etf" ? "ETF" : "주식") : "") + "</div></div>" +
      '<span class="pf-weight-wrap"><input type="number" class="input pf-weight num" data-pf-weight="' + esc(row.symbol) + '" min="0" max="100" step="1" value="' + esc(String(row.weight)) + '" aria-label="' + esc(it ? stockName(it) : row.symbol) + ' 비중 %"><span class="pf-unit">%</span></span>' +
      '<button type="button" class="star-btn" data-action="pf-remove" data-sym="' + esc(row.symbol) + '" aria-label="포트폴리오에서 빼기" title="빼기">✕</button></div>';
  }).join("") : '<div class="pf-empty">아직 담은 종목이 없습니다. 아래에서 종목을 검색해 추가하거나 관심종목에서 불러오세요.</div>';

  const sub = ensureSub("portfolio");
  const watchSection = '<section class="card card-pad" aria-label="관심종목"><div class="card-head"><div><h2 class="card-title">⭐ 관심종목 <span class="badge badge-slate num">' + watchSymbols.length + '개</span></h2>' +
    '<p class="card-sub">종목 검색·히트맵·종목 상세의 ☆ 버튼으로 추가 · 브라우저(localStorage)에 저장</p></div>' +
    '<div class="page-head-right">' + (watchSymbols.length ? '<button type="button" class="btn btn-sm btn-soft" data-action="watch-to-pf">관심종목을 포트폴리오로 불러오기</button>' : "") + "</div></div>" + watchHtml + "</section>";
  const strategyCard = '<section class="card card-pad" aria-label="관심종목 활용 전략"><div class="card-head"><div><h2 class="card-title">🧭 관심종목 · 전략 메모</h2>' +
    '<p class="card-sub">관심종목을 모아 두고 아래 흐름으로 확인해 보세요.</p></div></div>' +
    '<ul class="strategy-list">' +
    '<li><b>① 비교</b> 관심종목이 2개 이상이면 상단 <b>🔥 섹터·종목 ▸ 종목 비교</b>에서 정규화 수익률을 겹쳐 비교합니다.</li>' +
    '<li><b>② 백테스트</b> <b>관심종목을 포트폴리오로 불러오기</b>로 비중을 넣고 1~2년 합산 수익률을 S&P 500과 비교합니다.</li>' +
    '<li><b>③ 신호 확인</b> 52주 신고가 근접·RSI 과열/과매도·골든 모멘텀 같은 신호는 <b>오늘의 시장</b>과 <b>종목 검색</b>에서 확인합니다.</li>' +
    '</ul></section>';

  el.innerHTML =
    '<div class="page-head"><div><h1 class="page-title">' + esc(subLabel("portfolio", sub)) + '</h1>' +
    '<p class="page-sub">' + (sub === "watch" ? "관심종목은 이 브라우저에 저장되고, 모으면 포트폴리오 백테스트·종목 비교로 이어집니다." : "포트폴리오 비중을 넣으면 과거 1~2년 합산 수익률을 백테스트하고 S&P 500과 비교합니다.") + '</p></div></div>' +
    subBarHtml("portfolio") +
    subOpen("portfolio", "backtest") +
    '<section aria-label="포트폴리오 백테스트"><div class="portfolio-layout">' +
    '<div class="card card-pad"><div class="card-head"><div><h2 class="card-title">🧮 포트폴리오 구성</h2><p class="card-sub">종목별 비중(%)을 입력하세요. 합계가 100%가 아니면 자동 정규화합니다.</p></div></div>' +
    '<div class="compare-picker"><div class="search-wrap"><input type="search" id="pf-search" class="input" placeholder="종목 추가 검색 (예: AAPL, 삼성전자, QQQ)" value="' + esc(pf.query) + '" aria-label="포트폴리오 종목 검색" autocomplete="off"></div><div id="pf-suggest" class="suggest-list" hidden></div></div>' +
    '<div id="pf-rows" class="mt-8">' + pfRows + "</div>" +
    '<div class="pf-actions"><button type="button" class="btn btn-sm" data-action="pf-equal">⚖️ 동일비중으로 맞추기</button>' +
    '<button type="button" class="btn btn-sm btn-danger" data-action="pf-clear">비우기</button></div></div>' +
    '<div class="card card-pad"><div class="card-head"><div><h2 class="card-title">📈 합산 수익률 백테스트</h2><p class="card-sub">시작값 100 · 배당 재투자 미반영 가격 수익률 · 일간 종가 기준</p></div>' +
    '<div class="seg seg-sm" role="tablist" aria-label="백테스트 기간"><button type="button" class="' + (pf.period === "1y" ? "active" : "") + '" data-action="pf-period" data-val="1y">1년</button><button type="button" class="' + (pf.period === "2y" ? "active" : "") + '" data-action="pf-period" data-val="2y">2년</button></div></div>' +
    '<div id="pf-result">' + portfolioResultHtml() + "</div></div>" +
    "</div></section>" +
    "</div>" +
    subOpen("portfolio", "watch") + watchSection + strategyCard + "</div>";
}

function buildBacktest(period) {
  const entries = portfolio.map(r => ({ row: r, it: BY_SYMBOL[r.symbol] })).filter(e => e.it && (DATA.daily.closes || {})[e.it.symbol]);
  if (!entries.length) return { error: "empty" };
  const raw = entries.map(e => Math.max(0, Number(e.row.weight) || 0));
  let wsum = raw.reduce((a, b) => a + b, 0);
  const weights = wsum > 0 ? raw.map(v => v / wsum) : entries.map(() => 1 / entries.length);
  const markets = {};
  entries.forEach(e => { markets[e.it.market === "KR" ? "KR" : "US"] = true; });
  const timelineSet = {};
  Object.keys(markets).forEach(m => ((DATA.daily.dates || {})[m] || []).forEach(d => { timelineSet[d] = true; }));
  const timeline = Object.keys(timelineSet).sort();
  if (!timeline.length) return { error: "nodata" };

  function ffilled(sym, market) {
    const dates = (DATA.daily.dates || {})[market] || [];
    const closes = (DATA.daily.closes || {})[sym] || [];
    const map = {};
    for (let i = 0; i < dates.length; i++) if (isNum(closes[i])) map[dates[i]] = closes[i];
    const arr = new Array(timeline.length).fill(null);
    let last = null;
    for (let i = 0; i < timeline.length; i++) {
      const v = map[timeline[i]];
      if (isNum(v)) last = v;
      arr[i] = last;
    }
    return arr;
  }
  const symSeries = entries.map(e => ffilled(e.it.symbol, e.it.market === "KR" ? "KR" : "US"));

  const lastDate = timeline[timeline.length - 1];
  const lastMs = new Date(lastDate + "T00:00:00Z").getTime();
  const cutoffMs = lastMs - (period === "2y" ? 730 : 365) * 86400000;
  let startIdx = 0;
  while (startIdx < timeline.length && new Date(timeline[startIdx] + "T00:00:00Z").getTime() < cutoffMs) startIdx++;
  symSeries.forEach(arr => {
    let fi = arr.findIndex(v => isNum(v));
    if (fi > startIdx) startIdx = fi;
  });
  if (startIdx < 0 || startIdx >= timeline.length - 3) return { error: "short" };

  const bases = symSeries.map(arr => arr[startIdx]);
  if (bases.some(v => !isNum(v) || v === 0)) return { error: "short" };
  const points = [];
  for (let i = startIdx; i < timeline.length; i++) {
    let lvl = 0;
    for (let k = 0; k < symSeries.length; k++) {
      const v = symSeries[k][i];
      if (isNum(v)) lvl += weights[k] * (v / bases[k]);
    }
    points.push({ d: timeline[i], v: Math.round(lvl * 100 * 100) / 100 });
  }
  if (points.length < 3) return { error: "short" };

  // 벤치마크: SPY (미국장 기준 · 타임라인에 맞춰 ffill)
  const spyArr = ffilled("SPY", "US");
  let spyStart = startIdx;
  while (spyStart < timeline.length && !isNum(spyArr[spyStart])) spyStart++;
  let benchPoints = [];
  if (spyStart < timeline.length - 1 && isNum(spyArr[spyStart])) {
    benchPoints = [];
    for (let i = spyStart; i < timeline.length; i++) {
      if (isNum(spyArr[i])) benchPoints.push({ d: timeline[i], v: Math.round((spyArr[i] / spyArr[spyStart]) * 100 * 100) / 100 });
    }
  }

  const first = points[0].v, last = points[points.length - 1].v;
  const totalRet = (last / first - 1) * 100;
  let peak = points[0].v, mdd = 0;
  const rets = [];
  for (let i = 1; i < points.length; i++) {
    rets.push(points[i].v / points[i - 1].v - 1);
    if (points[i].v > peak) peak = points[i].v;
    const dd = (points[i].v / peak - 1) * 100;
    if (dd < mdd) mdd = dd;
  }
  const mean = rets.reduce((a, b) => a + b, 0) / (rets.length || 1);
  const variance = rets.reduce((a, r) => a + (r - mean) * (r - mean), 0) / Math.max(1, rets.length - 1);
  const vol = Math.sqrt(variance * 252) * 100;
  let benchRet = null;
  if (benchPoints.length > 1) benchRet = (benchPoints[benchPoints.length - 1].v / benchPoints[0].v - 1) * 100;
  const weightRows = entries.map((e, k) => ({
    symbol: e.it.symbol, name: stockName(e.it), weight: weights[k] * 100,
    ret: (symSeries[k][timeline.length - 1] / bases[k] - 1) * 100,
  }));
  return { points: points, bench: benchPoints, totalRet: totalRet, mdd: mdd, vol: vol, benchRet: benchRet, weights: weightRows, startDate: timeline[startIdx], endDate: lastDate, normSum: wsum };
}

function portfolioResultHtml() {
  if (!portfolio.length) return '<div class="empty-state"><b>포트폴리오를 구성해 주세요</b>왼쪽에서 종목을 추가하고 비중(%)을 입력하면 1~2년 합산 수익률 차트가 여기에 나타납니다.</div>';
  const bt = buildBacktest(state.portfolio.period);
  if (bt.error) {
    const msg = bt.error === "empty" ? "담은 종목의 일간 시세가 없습니다." : "선택한 기간에 공통으로 계산할 수 있는 시세가 부족합니다. 종목을 바꾸거나 기간을 1년으로 줄여 보세요.";
    return '<div class="empty-state"><b>백테스트를 계산할 수 없어요</b>' + msg + "</div>";
  }
  const lines = [{ name: "내 포트폴리오", color: "#4f46e5", values: bt.points, width: 2.4, area: true, areaOpacity: 0.1 }];
  if (bt.bench.length > 1) lines.push({ name: "S&P 500 (SPY)", color: "#94a3b8", values: bt.bench, width: 1.8, dashed: true });
  const legend = '<span class="lg"><span class="sw" style="background:#4f46e5"></span>내 포트폴리오 <span class="num ' + pctCls(bt.totalRet) + '">' + fmtPct(bt.totalRet) + "</span></span>" +
    (bt.benchRet != null ? '<span class="lg"><span class="sw dashed" style="color:#94a3b8"></span>S&amp;P 500 <span class="num ' + pctCls(bt.benchRet) + '">' + fmtPct(bt.benchRet) + "</span></span>" : "");
  const excess = bt.benchRet != null ? bt.totalRet - bt.benchRet : null;
  const stats = '<div class="pf-stats">' +
    '<div class="stat-box"><div class="sb-label">기간 수익률</div><div class="sb-value num ' + pctCls(bt.totalRet) + '">' + fmtPct(bt.totalRet) + '</div><div class="sb-sub num">' + esc(bt.startDate) + " ~ " + esc(bt.endDate) + "</div></div>" +
    '<div class="stat-box"><div class="sb-label">S&amp;P 500 대비</div><div class="sb-value num ' + pctCls(excess) + '">' + (excess == null ? "—" : (excess > 0 ? "+" : "") + excess.toFixed(1) + "%p") + '</div><div class="sb-sub">벤치마크 같은 기간</div></div>' +
    '<div class="stat-box"><div class="sb-label">최대 낙폭 (MDD)</div><div class="sb-value num down">' + bt.mdd.toFixed(1) + '%</div><div class="sb-sub">고점 대비 최대 하락</div></div>' +
    '<div class="stat-box"><div class="sb-label">연환산 변동성</div><div class="sb-value num">' + bt.vol.toFixed(1) + '%</div><div class="sb-sub">일간 수익률 기준</div></div></div>';
  const wchips = bt.weights.map(w => '<span class="chip num">' + esc(w.name) + " " + w.weight.toFixed(1) + "% <span class=\"" + pctCls(w.ret) + "\">" + fmtPct(w.ret) + "</span></span>").join("");
  const sumNote = (bt.normSum > 0 && Math.abs(bt.normSum - 100) > 0.01) ? '<p class="note mt-8">입력 비중 합계 ' + bt.normSum.toFixed(0) + "% → 100%로 정규화해 계산했습니다.</p>" : "";
  return '<div class="chart-legend">' + legend + "</div>" +
    '<div class="chart-box" id="portfolio-chart">' + lineChartSvg(lines, { height: 280, label: "포트폴리오 백테스트", fmtY: v => v.toFixed(0), fmtX: d => shortDate(d), tip: { title: "포트폴리오 백테스트 (시작값 = 100)", fmtValue: v => Number(v).toFixed(1) } }) + "</div>" +
    stats + '<div class="chip-row" style="margin-bottom:4px">' + wchips + "</div>" + sumNote;
}

function renderPfSuggest() {
  const box = $("#pf-suggest");
  if (!box) return;
  const q = norm(state.portfolio.query);
  let items = UNIVERSE.filter(it => !portfolio.some(r => r.symbol === it.symbol));
  if (q) items = items.filter(it => norm(stockName(it)).indexOf(q) >= 0 || norm(it.symbol).indexOf(q) >= 0 || norm(it.sector).indexOf(q) >= 0);
  else items = items.slice(0, 12);
  items = items.slice(0, 12);
  if (!items.length) { box.innerHTML = '<div class="pf-empty" style="padding:10px">검색 결과가 없습니다.</div>'; box.hidden = false; return; }
  box.innerHTML = items.map(it =>
    '<button type="button" class="suggest-item" data-action="pf-add" data-sym="' + esc(it.symbol) + '"><span><span class="s-name">' + esc(stockName(it)) + '</span><span class="s-sym">' + esc(displaySym(it.symbol)) + " · " + (it.market === "US" ? "미국" : "국내") + " " + (it.kind === "etf" ? "ETF" : "주식") + '</span></span><span class="num ' + pctCls(it.ret ? it.ret.y1 : null) + '" style="font-weight:700;font-size:12px">1년 ' + fmtPct(it.ret ? it.ret.y1 : null) + "</span></button>").join("");
  box.hidden = false;
}
function addPortfolio(sym) {
  if (!BY_SYMBOL[sym]) return;
  if (portfolio.some(r => r.symbol === sym)) { toast("이미 포트폴리오에 있어요"); return; }
  if (portfolio.length >= 8) { toast("포트폴리오는 최대 8종목까지 담을 수 있어요"); return; }
  portfolio.push({ symbol: sym, weight: 20 });
  savePortfolio();
  state.portfolio.query = "";
  renderPortfolio();
  const box = $("#pf-suggest"); if (box) box.hidden = true;
}
function renderPortfolioResultOnly() {
  const box = $("#pf-result");
  if (box) box.innerHTML = portfolioResultHtml();
}

/* ==========================================================================
   종목 상세 모달
   ========================================================================== */
function detailRelatedNews(item) {
  const name = norm(stockName(item));
  const sym = norm(displaySym(item.symbol));
  const pool = (DATA.news || []);
  return pool.filter(n => {
    const t = norm((n.titleKo || "") + " " + (n.title || ""));
    if (sym.length >= 3 && t.indexOf(sym) >= 0) return true;
    if (name.length >= 2 && t.indexOf(name) >= 0) return true;
    return false;
  }).slice(0, 3);
}

/* ==========================================================================
   15차: 종목 상세 차트 — 일간 종가 · 50일/200일선 · 거래량 · RSI(14) · 호버 툴팁
   - 이동평균선은 저장값(history.ma50/ma200)에 기대지 않고 일간 종가에서 직접 계산한다.
     (신규 상장 등 저장값이 짧은 종목에서도 있는 만큼 정확히 그려지도록)
   - 거래량은 data.daily.volumes (천 주), RSI 는 Wilder 방식 14일.
   ========================================================================== */
const DT_PADT = 12, DT_PADB = 22;
// 좁은 화면(모바일 390px)에서는 viewBox 폭을 줄여 축 숫자·선이 작아 보이지 않게 한다.
function dtGeom() {
  const W = (typeof window !== "undefined" && window.innerWidth <= 640) ? 430 : 820;
  return { W: W, padL: W < 500 ? 56 : 50, padR: W < 500 ? 10 : 14, fs: W < 500 ? 11.5 : 10.5 };
}


function dtMA(closes, window) {
  const out = [];
  let sum = 0;
  for (let i = 0; i < closes.length; i++) {
    const v = isNum(closes[i]) ? closes[i] : 0;
    sum += v;
    if (i >= window) sum -= isNum(closes[i - window]) ? closes[i - window] : 0;
    out.push(i >= window - 1 ? sum / window : null);
  }
  return out;
}

function dtRSI(closes, period) {
  period = period || 14;
  const out = new Array(closes.length).fill(null);
  let gain = 0, loss = 0;
  for (let i = 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const g = Math.max(0, diff), l = Math.max(0, -diff);
    if (i <= period) {
      gain += g; loss += l;
      if (i === period) {
        gain /= period; loss /= period;
        out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
      }
    } else {
      gain = (gain * (period - 1) + g) / period;
      loss = (loss * (period - 1) + l) / period;
      out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    }
  }
  return out;
}

function dtSeries(sym, range) {
  const it = BY_SYMBOL[sym] || {};
  const daily = (DATA && DATA.daily) || {};
  const market = it.market === "KR" ? "KR" : "US";
  const dates = ((daily.dates || {})[market]) || [];
  const closes = ((daily.closes || {})[sym]) || [];
  const volumes = ((daily.volumes || {})[sym]) || [];
  let rows = [];
  for (let i = 0; i < dates.length; i++) {
    if (!isNum(closes[i])) continue;
    rows.push({ d: dates[i], c: closes[i], vol: isNum(volumes[i]) ? volumes[i] : null });
  }
  let basis = "일간";
  if (rows.length < 30) {  // 일간 자료가 모자라면 주간 히스토리로 대체
    const h = HIST[sym] || {};
    const hd = h.d || [];
    rows = [];
    for (let i = 0; i < hd.length; i++) {
      if (!isNum((h.c || [])[i])) continue;
      rows.push({ d: hd[i], c: h.c[i], vol: isNum((h.vol || [])[i]) ? h.vol[i] : null });
    }
    basis = "주간";
  }
  if (rows.length < 2) return null;
  const closesAll = rows.map(r => r.c);
  const ma50 = dtMA(closesAll, 50);
  const ma200 = dtMA(closesAll, 200);
  const rsi = dtRSI(closesAll, 14);
  const volBase = rows.map(r => (r.vol == null ? 0 : r.vol));
  const volMA = dtMA(volBase, 20);
  const pick = range === "1y" ? (basis === "일간" ? 252 : 52) : rows.length;
  const from = Math.max(0, rows.length - pick);
  const series = {
    basis: basis,
    dates: [], closes: [], vols: [], ma50: [], ma200: [], rsi: [], volMA: [], chg: [],
  };
  for (let i = from; i < rows.length; i++) {
    series.dates.push(rows[i].d);
    series.closes.push(rows[i].c);
    series.vols.push(rows[i].vol);
    series.ma50.push(ma50[i]);
    series.ma200.push(ma200[i]);
    series.rsi.push(rsi[i]);
    series.volMA.push(volMA[i]);
    const prev = i > 0 ? rows[i - 1].c : null;
    series.chg.push(prev ? (rows[i].c / prev - 1) * 100 : null);
  }
  series.n = series.dates.length;
  series.hasVol = series.vols.some(v => isNum(v) && v > 0);
  series.hasRsi = series.rsi.some(v => isNum(v));
  return series;
}

function dtX(i, n) {
  const G = dtGeom();
  return G.padL + (n <= 1 ? 0 : (i / (n - 1)) * (G.W - G.padL - G.padR));
}

function dtLinePath(values, yOf, n) {
  let d = "", pen = false;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (!isNum(v)) { pen = false; continue; }
    d += (pen ? "L" : "M") + dtX(i, n).toFixed(1) + " " + yOf(v).toFixed(1) + " ";
    pen = true;
  }
  return d.trim();
}

function dtCrosshair(kind, color) {
  return '<line class="dt-cross-line" data-dt-cross="' + kind + '" x1="0" x2="0" y1="0" y2="0" stroke="#94a3b8" stroke-width="1" stroke-dasharray="3 3" opacity="0" pointer-events="none"/>' +
    '<circle class="dt-cross-dot" data-dt-dot="' + kind + '" cx="0" cy="0" r="4" fill="#fff" stroke="' + color + '" stroke-width="2" opacity="0" pointer-events="none"/>';
}

function dtPriceSvg(series, it, showMA) {
  const G = dtGeom(), W = G.W, padL = G.padL, padR = G.padR, fs = G.fs;
  const n = series.n, H = W < 500 ? 232 : 250;
  const plotW = W - padL - padR, plotH = H - DT_PADT - DT_PADB;
  const all = series.closes.slice();
  if (showMA) {
    series.ma50.forEach(v => { if (isNum(v)) all.push(v); });
    series.ma200.forEach(v => { if (isNum(v)) all.push(v); });
  }
  let min = Math.min.apply(null, all), max = Math.max.apply(null, all);
  if (!isFinite(min) || !isFinite(max)) return "";
  if (min === max) { min -= 1; max += 1; }
  const pad = (max - min) * 0.08;
  min = Math.max(0, min - pad); max += pad;
  const yOf = v => DT_PADT + (1 - (v - min) / (max - min)) * plotH;
  const wide = max >= 100 || (it && it.currency === "KRW");
  const fmtY = wide ? (v => fmtNum(v, 0)) : (v => fmtNum(v, 2));
  let s = '<svg class="dt-svg" data-dt="price" data-min="' + min + '" data-max="' + max + '" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + esc(stockName(it) + " " + series.basis + " 종가 차트") + '">';
  for (let t = 0; t <= 4; t++) {
    const v = min + (max - min) * (t / 4);
    const yy = yOf(v).toFixed(1);
    s += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + yy + '" y2="' + yy + '" stroke="#eef2f7" stroke-width="1"/>';
    s += '<text x="' + (padL - 6) + '" y="' + (Number(yy) + 3.5).toFixed(1) + '" text-anchor="end" font-size="' + fs + '" fill="#94a3b8">' + esc(fmtY(v)) + "</text>";
  }
  // 가격 아래 옅은 면
  const pricePath = dtLinePath(series.closes, yOf, n);
  if (pricePath) {
    const lastValid = series.closes.map((v, i) => (isNum(v) ? i : -1)).filter(i => i >= 0);
    if (lastValid.length > 1) {
      const a = lastValid[0], b = lastValid[lastValid.length - 1];
      s += '<path d="' + pricePath + " L " + dtX(b, n).toFixed(1) + " " + (DT_PADT + plotH) + " L " + dtX(a, n).toFixed(1) + " " + (DT_PADT + plotH) + ' Z" fill="#4f46e5" opacity="0.07"/>';
    }
  }
  if (showMA) {
    s += '<path d="' + dtLinePath(series.ma200, yOf, n) + '" fill="none" stroke="#94a3b8" stroke-width="1.8" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>';
    s += '<path d="' + dtLinePath(series.ma50, yOf, n) + '" fill="none" stroke="#f59e0b" stroke-width="1.8" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>';
  }
  s += '<path d="' + pricePath + '" fill="none" stroke="#4f46e5" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>';
  const lastI = series.closes.length - 1;
  s += '<circle cx="' + dtX(lastI, n).toFixed(1) + '" cy="' + yOf(series.closes[lastI]).toFixed(1) + '" r="3.6" fill="#fff" stroke="#4f46e5" stroke-width="2"/>';
  // X축 날짜 3개
  const fmtX = series.n > 120 ? (d => String(d).slice(2, 7).replace("-", ".")) : shortDate;
  [0, Math.floor((n - 1) / 2), n - 1].forEach((idx, k) => {
    if (k === 1 && idx === 0) return;
    const anchor = idx === 0 ? "start" : idx === n - 1 ? "end" : "middle";
    s += '<text x="' + dtX(idx, n).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="' + anchor + '" font-size="' + fs + '" fill="#94a3b8">' + esc(fmtX(series.dates[idx])) + "</text>";
  });
  s += dtCrosshair("price", "#4f46e5");
  s += wmSvgLayer(W, H, { corner: true, padL: padL, padR: padR, padT: DT_PADT, padB: DT_PADB });
  s += "</svg>";
  return s;
}

function dtVolSvg(series) {
  const G = dtGeom(), W = G.W, padL = G.padL, padR = G.padR, fs = G.fs;
  const n = series.n, H = W < 500 ? 92 : 96;
  const plotW = W - padL - padR, plotH = H - DT_PADT - DT_PADB;
  const vals = series.vols.filter(v => isNum(v));
  if (!vals.length) return "";
  const max = Math.max.apply(null, vals) || 1;
  const yOf = v => DT_PADT + (1 - v / max) * plotH;
  const bw = Math.max(0.7, (plotW / Math.max(1, n)) * 0.72);
  let s = '<svg class="dt-svg" data-dt="vol" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + esc("거래량 차트") + '">';
  s += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + DT_PADT + '" y2="' + DT_PADT + '" stroke="#eef2f7" stroke-width="1"/>';
  s += '<text x="' + (padL - 6) + '" y="' + (DT_PADT + 8) + '" text-anchor="end" font-size="' + (fs - 0.5) + '" fill="#94a3b8">' + esc(dtVolTxt(max)) + "</text>";
  s += '<text x="' + padL + '" y="' + (H - 5) + '" font-size="' + fs + '" font-weight="700" fill="#64748b">거래량</text>';
  for (let i = 0; i < n; i++) {
    const v = series.vols[i];
    if (!isNum(v) || v <= 0) continue;
    const up = i > 0 && isNum(series.chg[i]) ? series.chg[i] >= 0 : true;
    const y = yOf(v);
    s += '<rect x="' + (dtX(i, n) - bw / 2).toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bw.toFixed(2) + '" height="' + Math.max(0.6, DT_PADT + plotH - y).toFixed(1) + '" fill="' + (up ? "#ef4444" : "#3b82f6") + '" opacity="0.55"/>';
  }
  s += '<path d="' + dtLinePath(series.volMA, yOf, n) + '" fill="none" stroke="#f59e0b" stroke-width="1.5" vector-effect="non-scaling-stroke"/>';
  s += dtCrosshair("vol", "#f59e0b");
  s += wmSvgLayer(W, H, { corner: true, padL: padL, padR: padR, padT: DT_PADT, padB: DT_PADB });
  s += "</svg>";
  return s;
}

function dtRsiSvg(series) {
  const G = dtGeom(), W = G.W, padL = G.padL, padR = G.padR, fs = G.fs;
  const n = series.n, H = W < 500 ? 104 : 112;
  const plotH = H - DT_PADT - DT_PADB;
  if (!series.hasRsi) return "";
  const yOf = v => DT_PADT + (1 - v / 100) * plotH;
  let s = '<svg class="dt-svg" data-dt="rsi" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + esc("RSI(14) 차트 · 30 과매도 / 70 과매수") + '">';
  s += '<rect x="' + padL + '" y="' + DT_PADT + '" width="' + (W - padL - padR) + '" height="' + (yOf(70) - DT_PADT).toFixed(1) + '" fill="#fef2f2"/>';
  s += '<rect x="' + padL + '" y="' + yOf(30).toFixed(1) + '" width="' + (W - padL - padR) + '" height="' + (DT_PADT + plotH - yOf(30)).toFixed(1) + '" fill="#eff6ff"/>';
  [70, 50, 30].forEach(v => {
    const yy = yOf(v).toFixed(1);
    s += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + yy + '" y2="' + yy + '" stroke="' + (v === 50 ? "#e2e8f0" : v === 70 ? "#fca5a5" : "#93c5fd") + '" stroke-width="1" stroke-dasharray="' + (v === 50 ? "0" : "4 3") + '"/>';
    s += '<text x="' + (padL - 6) + '" y="' + (Number(yy) + 3.5).toFixed(1) + '" text-anchor="end" font-size="' + (fs - 0.5) + '" fill="' + (v === 70 ? "#ef4444" : v === 30 ? "#3b82f6" : "#94a3b8") + '">' + v + "</text>";
    if (v !== 50) s += '<text class="dt-rsi-tag" x="' + (padL + 6) + '" y="' + (Number(yy) + (v === 30 ? 12 : -4)).toFixed(1) + '" text-anchor="start" font-size="' + (fs - 1) + '" font-weight="800" fill="' + (v === 70 ? "#ef4444" : "#3b82f6") + '">' + (v === 70 ? "과매수" : "과매도") + "</text>";
  });
  s += '<path d="' + dtLinePath(series.rsi, yOf, n) + '" fill="none" stroke="#7c3aed" stroke-width="1.9" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>';
  const lastRsiIdx = series.rsi.map((v, i) => (isNum(v) ? i : -1)).filter(i => i >= 0).pop();
  if (lastRsiIdx != null && lastRsiIdx >= 0) {
    s += '<circle cx="' + dtX(lastRsiIdx, n).toFixed(1) + '" cy="' + yOf(series.rsi[lastRsiIdx]).toFixed(1) + '" r="3.2" fill="#fff" stroke="#7c3aed" stroke-width="1.8"/>';
  }
  s += '<text x="' + padL + '" y="' + (H - 5) + '" font-size="' + fs + '" font-weight="700" fill="#64748b">RSI(14)</text>';
  s += dtCrosshair("rsi", "#7c3aed");
  s += wmSvgLayer(W, H, { corner: true, padL: padL, padR: padR, padT: DT_PADT, padB: DT_PADB });
  s += "</svg>";
  return s;
}

function dtVolTxt(v) {
  if (!isNum(v)) return "—";
  if (v >= 100000) return (v / 10000).toFixed(0) + "억주";
  if (v >= 10000) return Math.round(v / 100) + "만주";
  return v + "천주";
}

function detailChartHtml(sym, range) {
  const it = BY_SYMBOL[sym];
  if (!it) return '<div class="chart-empty">차트 데이터가 부족합니다.</div>';
  const series = dtSeries(sym, range);
  if (!series) return '<div class="chart-empty">차트 데이터가 부족합니다.</div>';
  state.detail.chartData = series;
  const showMA = state.detail.showMA !== false;
  const last = series.n - 1;
  const maTxt = v => (isNum(v) ? priceTxt(v, it.currency) : "—");
  const legend = '<span class="lg"><span class="sw" style="background:#4f46e5"></span>종가</span>' +
    (showMA
      ? '<span class="lg"><span class="sw" style="background:#f59e0b"></span>50' + (series.basis === "주간" ? "주" : "일") + '선 ' + esc(maTxt(series.ma50[last])) + '</span>' +
        '<span class="lg"><span class="sw" style="background:#94a3b8"></span>200' + (series.basis === "주간" ? "주" : "일") + '선 ' + esc(maTxt(series.ma200[last])) + "</span>"
      : '<span class="note">이동평균선 숨김</span>') +
    (series.hasVol ? '<span class="lg"><span class="sw" style="background:#ef4444"></span>거래량</span>' : "") +
    (series.hasRsi ? '<span class="lg"><span class="sw" style="background:#7c3aed"></span>RSI(14) ' + esc(isNum(series.rsi[last]) ? series.rsi[last].toFixed(1) : "—") + "</span>" : "");
  const hasMa50 = isNum(series.ma50[last]), hasMa200 = isNum(series.ma200[last]);
  const unitWord = series.basis === "주간" ? "주" : "일";
  let maNote = "";
  if (showMA && !hasMa200 && !hasMa50) {
    maNote = '<p class="note dt-ma-note">상장한 지 얼마 되지 않아 이동평균선(' + unitWord + ' 기준)을 계산할 자료가 아직 모자랍니다. 자료가 쌓이면 자동으로 그려집니다.</p>';
  } else if (showMA && !hasMa200) {
    maNote = '<p class="note dt-ma-note">상장한 지 오래되지 않아 200' + unitWord + '선을 계산할 자료가 모자랍니다(50' + unitWord + '선까지만 표시).</p>';
  }
  return '<div class="dt-wrap">' +
    '<div class="chart-legend">' + legend + '</div>' +
    '<div class="dt-hint note">차트를 마우스로 가리키거나 터치하면 그 날짜의 수치가 나옵니다.</div>' +
    (dtPriceSvg(series, it, showMA) ? '<div class="dt-chart">' + dtPriceSvg(series, it, showMA) + '</div>' : '<div class="chart-empty">차트 데이터가 부족합니다.</div>') +
    (series.hasVol ? '<div class="dt-chart dt-chart-sub">' + dtVolSvg(series) + '</div>' : '<p class="note">거래량 데이터가 아직 없습니다.</p>') +
    (series.hasRsi ? '<div class="dt-chart dt-chart-sub">' + dtRsiSvg(series) + '</div>' : "") +
    maNote +
    '<div class="dt-tip" hidden aria-hidden="true"></div>' +
    "</div>";
}

/* --- 호버/터치 툴팁 --- */
function dtTipHtml(series, i, it) {
  const c = series.closes[i];
  const chg = series.chg[i];
  const ma = v => (isNum(v) ? priceTxt(v, it.currency) : "—");
  const rsi = series.rsi[i];
  // 24차: 차트 기간 시작일 대비 수익률 — 그 날짜에 사서 지금까지 왔을 때의 등락률
  let baseI = 0;
  for (let k = 0; k < series.closes.length; k++) { if (isNum(series.closes[k])) { baseI = k; break; } }
  const baseV = series.closes[baseI];
  const sinceRet = isNum(c) && isNum(baseV) && baseV > 0 ? (c / baseV - 1) * 100 : null;
  const rows = [
    ["종가", priceTxt(c, it.currency), ""],
    ["전일 대비", isNum(chg) ? fmtPct(chg, 2) : "—", pctCls(chg)],
    ["기간 시작(" + series.dates[baseI] + ") 대비", isNum(sinceRet) ? fmtPct(sinceRet, 2) : "—", pctCls(sinceRet)],
    [series.basis === "주간" ? "50주선" : "50일선", ma(series.ma50[i]), ""],
    [series.basis === "주간" ? "200주선" : "200일선", ma(series.ma200[i]), ""],
    ["거래량", isNum(series.vols[i]) ? dtVolTxt(series.vols[i]) : "—", ""],
    ["RSI(14)", isNum(rsi) ? rsi.toFixed(1) + (rsi >= 70 ? " (과매수)" : rsi <= 30 ? " (과매도)" : "") : "—", isNum(rsi) ? (rsi >= 70 ? "up" : rsi <= 30 ? "down" : "") : ""],
  ];
  return '<div class="dt-tip-date num">' + esc(series.dates[i]) + "</div>" +
    rows.map(r => '<div class="dt-tip-row"><span>' + r[0] + '</span><b class="num ' + r[2] + '">' + esc(r[1]) + "</b></div>").join("");
}

function dtHideTip() {
  const wrap = $("#detail-chart-wrap");
  if (!wrap) return;
  const tip = wrap.querySelector(".dt-tip");
  if (tip) { tip.hidden = true; tip.style.left = ""; tip.style.top = ""; }
  wrap.querySelectorAll(".dt-cross-line, .dt-cross-dot").forEach(el => el.setAttribute("opacity", "0"));
}

function dtShowPoint(i, clientX, clientY) {
  const wrap = $("#detail-chart-wrap");
  const series = state.detail.chartData;
  if (!wrap || !series) return;
  const it = BY_SYMBOL[state.detail.symbol] || {};
  i = Math.max(0, Math.min(series.n - 1, i));
  const x = dtX(i, series.n);
  const priceSvg = wrap.querySelector('[data-dt="price"]');
  if (!priceSvg) return;
  const svgRect = priceSvg.getBoundingClientRect();
  const scale = svgRect.width / Number(String(priceSvg.getAttribute("viewBox")).split(" ")[2]);
  const xpx = svgRect.left + x * scale;
  // 세 차트의 크로스헤어 이동
  wrap.querySelectorAll(".dt-cross-line").forEach(line => {
    line.setAttribute("x1", x.toFixed(1));
    line.setAttribute("x2", x.toFixed(1));
    line.setAttribute("y1", DT_PADT);
    const svg = line.closest("svg");
    const hh = svg ? Number(svg.getAttribute("viewBox").split(" ")[3]) : 0;
    line.setAttribute("y2", String(hh - DT_PADB));
    line.setAttribute("opacity", "1");
  });
  const priceY = priceSvgData(series, i, priceSvg);
  const dotPrice = wrap.querySelector('[data-dt-dot="price"]');
  if (dotPrice && priceY != null) { dotPrice.setAttribute("cx", x.toFixed(1)); dotPrice.setAttribute("cy", priceY.toFixed(1)); dotPrice.setAttribute("opacity", "1"); }
  const rsiSvg = wrap.querySelector('[data-dt="rsi"]');
  const dotRsi = wrap.querySelector('[data-dt-dot="rsi"]');
  if (rsiSvg && dotRsi && isNum(series.rsi[i])) {
    const rh = Number(rsiSvg.getAttribute("viewBox").split(" ")[3]);
    const plotH = rh - DT_PADT - DT_PADB;
    dotRsi.setAttribute("cx", x.toFixed(1));
    dotRsi.setAttribute("cy", (DT_PADT + (1 - series.rsi[i] / 100) * plotH).toFixed(1));
    dotRsi.setAttribute("opacity", "1");
  }
  const tip = wrap.querySelector(".dt-tip");
  if (!tip) return;
  tip.innerHTML = dtTipHtml(series, i, it);
  tip.hidden = false;
  const wrapRect = wrap.getBoundingClientRect();
  let left = xpx - wrapRect.left;
  // 24차: 툴팁 실제 너비의 절반으로 clamp — 좁은 모바일 화면에서도 좌우 밖으로 잘리지 않는다
  const half = (tip.offsetWidth || 156) / 2 + 2;
  left = Math.max(Math.min(half, wrapRect.width / 2), Math.min(Math.max(wrapRect.width - half, wrapRect.width / 2), left));
  tip.style.left = left.toFixed(1) + "px";
  tip.style.top = (svgRect.top - wrapRect.top + 4).toFixed(1) + "px";
}

// 가격 차트의 y 좌표를 화면 좌표 없이 다시 계산 (크로스헤어 점 위치용)
// 축 범위는 dtPriceSvg 가 svg 에 data-min/data-max 로 남긴 값을 그대로 쓴다(보조지표 토글과 무관하게 일치).
function priceSvgData(series, i, svg) {
  const v = series.closes[i];
  if (!isNum(v)) return null;
  const H = Number(svg.getAttribute("viewBox").split(" ")[3]);
  const plotH = H - DT_PADT - DT_PADB;
  const min = Number(svg.getAttribute("data-min")), max = Number(svg.getAttribute("data-max"));
  if (!isFinite(min) || !isFinite(max) || max === min) return null;
  return DT_PADT + (1 - (v - min) / (max - min)) * plotH;
}

let dtTouchPinned = false, dtDocBound = false;
function bindDetailChart() {
  const wrap = $("#detail-chart-wrap");
  if (!wrap) return;
  const priceSvg = wrap.querySelector('[data-dt="price"]');
  if (!priceSvg) return;
  const at = ev => {
    const series = state.detail.chartData;
    if (!series) return;
    const rect = priceSvg.getBoundingClientRect();
    const G = dtGeom();
    const scale = rect.width / G.W;
    const plotL = rect.left + G.padL * scale, plotR = rect.left + (G.W - G.padR) * scale;
    let t = (ev.clientX - plotL) / Math.max(1, plotR - plotL);
    t = Math.max(0, Math.min(1, t));
    dtShowPoint(Math.round(t * (series.n - 1)), ev.clientX, ev.clientY);
  };
  const leave = ev => {
    // 터치로 짚은 툴팁은 손을 떼도 남겨 둔다(다른 곳을 누르면 사라짐).
    if (ev && ev.pointerType === "touch" && dtTouchPinned) return;
    dtHideTip();
  };
  priceSvg.addEventListener("pointermove", at);
  priceSvg.addEventListener("pointerdown", ev => { if (ev.pointerType === "touch") dtTouchPinned = true; at(ev); });
  priceSvg.addEventListener("pointerleave", leave);
  wrap.addEventListener("pointerleave", leave);
  if (!dtDocBound) {
    dtDocBound = true;
    document.addEventListener("pointerdown", ev => {
      if (!(ev.target instanceof Element) || !ev.target.closest(".dt-wrap")) { dtTouchPinned = false; dtHideTip(); }
    }, true);
  }
}

function detailStatsHtml(it) {
  const ret = it.ret || {};
  const md = it.maDev || {};
  const rsi = isNum(it.rsi14) ? it.rsi14 : null;
  const rsiTone = rsi == null ? "" : '<span class="badge ' + rsiBand(rsi).badge + '">' + esc(rsiBand(rsi).short) + "</span>";
  const boxes = [
    ["1일", fmtPct(ret.d1), pctCls(ret.d1)], ["1주", fmtPct(ret.w1), pctCls(ret.w1)],
    ["1개월", fmtPct(ret.m1), pctCls(ret.m1)], ["3개월", fmtPct(ret.m3), pctCls(ret.m3)],
    ["6개월", fmtPct(ret.m6), pctCls(ret.m6)], ["1년", fmtPct(ret.y1), pctCls(ret.y1)],
    ["올해(YTD)", fmtPct(it.ytd), pctCls(it.ytd)], ["2년 고점 대비", fmtPct(it.drawdown), pctCls(it.drawdown)],
  ].map(b => '<div class="detail-stat"><div class="ds-label">' + b[0] + '</div><div class="ds-value num ' + b[2] + '">' + b[1] + "</div></div>").join("");

  const extra = [
    ["RSI(14)", rsi == null ? "—" : rsi.toFixed(1), rsiTone],
    ["연환산 변동성", isNum(it.vol1y) ? it.vol1y.toFixed(1) + "%" : "—", ""],
    ["시가총액", capTxt(it.marketCap), ""],
    ["PER (분기)", isNum(it.peRatio) ? it.peRatio.toFixed(1) + "배" : "—", it.peAsOf ? '<span class="note">' + esc(it.peAsOf) + " 기준</span>" : ""],
  ].map(b => '<div class="detail-stat"><div class="ds-label">' + b[0] + '</div><div class="ds-value num">' + b[1] + (b[2] ? " " + b[2] : "") + "</div></div>").join("");

  const maBar = [["MA20", md.ma20], ["MA60", md.ma60], ["MA120", md.ma120]].map(x => {
    const v = isNum(x[1]) ? x[1] : null;
    const w = v == null ? 0 : Math.max(0, Math.min(100, 50 + v * 2));
    return '<div class="detail-bar-row"><span style="width:48px">' + x[0] + ' 이격</span><span class="meter"><span style="width:' + w + '%"></span></span><span class="num ' + pctCls(v) + '" style="width:56px;text-align:right">' + fmtPct(v, 2) + "</span></div>";
  }).join("");

  const pos = isNum(it.pos52) ? it.pos52 : null;
  const rangeBar = pos == null ? "" : '<div class="detail-bar-row"><span style="width:48px">52주 위치</span><span class="meter"><span style="width:' + Math.max(0, Math.min(100, pos)) + '%"></span></span><span class="num" style="width:56px;text-align:right">' + pos.toFixed(0) + "%</span></div>" +
    '<div class="note" style="display:flex;justify-content:space-between;padding-left:56px;padding-right:64px">' + priceTxt(it.low52, it.currency) + "<span>52주 최저 ~ 최고</span>" + priceTxt(it.high52, it.currency) + "</div>";

  return '<div class="detail-stats">' + boxes + "</div>" +
    '<div class="detail-section-title">기술적 지표</div>' +
    '<div class="detail-stats">' + extra + "</div>" +
    '<div class="detail-section-title">이동평균 이격도 · 52주 위치</div>' + maBar + rangeBar;
}

function finCompact(v, currency) {
  if (!isNum(v)) return "—";
  const abs = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (currency === "KRW") {
    if (abs >= 1e12) return sign + (abs / 1e12).toFixed(1) + "조원";
    if (abs >= 1e8) return sign + (abs / 1e8).toFixed(0) + "억원";
    return sign + fmtNum(v, 0) + "원";
  }
  if (abs >= 1e12) return sign + "$" + (abs / 1e12).toFixed(2) + "T";
  if (abs >= 1e9) return sign + "$" + (abs / 1e9).toFixed(1) + "B";
  if (abs >= 1e6) return sign + "$" + (abs / 1e6).toFixed(1) + "M";
  return sign + "$" + fmtNum(v, 0);
}

// 10차: 재무 추이 차트 지표 6종 — [매출·영업이익·순이익] [영업이익률·순이익률] [ROE] [PER] [PBR] [배당수익률]
const FIN_METRIC_KEYS = ["income", "margin", "roe", "per", "pbr", "div"];
function finMetricNorm(metric) {
  if (metric === "revop" || metric === "net") return "income";
  if (metric === "opm" || metric === "npm") return "margin";
  return FIN_METRIC_KEYS.indexOf(metric) >= 0 ? metric : "income";
}
function finMetricKind(metric) { return metric === "income" ? "amount" : (metric === "per" || metric === "pbr") ? "mult" : "pct"; }
function finBarSpec(metric, currency) {
  const amt = v => finCompact(v, currency);
  if (metric === "income") return [
    { key: "revenue", name: "매출", color: "#4f46e5", fmt: amt },
    { key: "operatingIncome", name: "영업이익", color: "#059669", fmt: amt },
    { key: "netIncome", name: "순이익", color: "#0891b2", fmt: amt },
  ];
  if (metric === "margin") return [
    { key: "operatingMargin", name: "영업이익률", color: "#7c3aed", fmt: v => v.toFixed(1) + "%" },
    { key: "netMargin", name: "순이익률", color: "#db2777", fmt: v => v.toFixed(1) + "%" },
  ];
  if (metric === "roe") return [{ key: "roe", name: "ROE", color: "#d97706", fmt: v => v.toFixed(1) + "%" }];
  if (metric === "per") return [{ key: "per", name: "PER", color: "#2563eb", fmt: v => v.toFixed(1) + "배" }];
  if (metric === "pbr") return [{ key: "pbr", name: "PBR", color: "#0d9488", fmt: v => v.toFixed(2) + "배" }];
  return [{ key: "dividendYield", name: "배당수익률", color: "#ca8a04", fmt: v => v.toFixed(2) + "%" }];
}
function finAxisLabel(v, kind, currency, step) {
  const r1 = x => Math.round(x * 10) / 10;
  if (kind === "pct") {
    // 21차(P2-7): 눈금 간격이 0.1%p보다 작으면(배당수익률 등 작은 값) 소수 2자리로 표시해
    // "0.1%, 0.1%" 처럼 반올림으로 중복되는 눈금 라벨을 없앤다
    if (step != null && step > 0 && step < 0.1) return (Math.round(v * 100) / 100) + "%";
    return r1(v) + "%";
  }
  if (kind === "mult") return (Math.round(v * 100) / 100) + "x";
  const a = Math.abs(v);
  if (v === 0) return currency === "KRW" ? "0" : "$0";
  if (currency === "KRW") {
    if (a >= 1e12) return r1(v / 1e12) + "조";
    if (a >= 1e8) return r1(v / 1e8) + "억";
    return fmtNum(v, 0);
  }
  if (a >= 1e12) return "$" + (Math.round(v / 1e12 * 100) / 100) + "T";
  if (a >= 1e9) return "$" + r1(v / 1e9) + "B";
  if (a >= 1e6) return "$" + r1(v / 1e6) + "M";
  return "$" + fmtNum(v, 0);
}
function finNiceTicks(minV, maxV, count) {
  const lo0 = Math.min(0, minV), hi0 = Math.max(0, maxV);
  let hi = hi0, lo = lo0;
  if (hi === lo) hi = lo + 1;
  const raw = (hi - lo) / (count || 4);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const tLo = Math.floor(lo / step + 1e-9) * step;
  const tHi = Math.ceil(hi / step - 1e-9) * step;
  const ticks = [];
  const n = Math.round((tHi - tLo) / step);
  for (let i = 0; i <= n; i++) ticks.push(Math.round((tLo + step * i) * 1e6) / 1e6);
  return { lo: tLo, hi: tHi, ticks: ticks };
}
function finBarsSvg(periods, currency, label, metric) {
  const mode = finMetricNorm(metric);
  const barSpec = finBarSpec(mode, currency);
  const rows = (periods || []).filter(p => p && barSpec.some(b => isNum(p[b.key])));
  if (!rows.length) return "";
  const kind = finMetricKind(mode);
  const W = 360, H = 168, padL = 48, padR = 8, padT = 12, padB = 24;
  const vals = [];
  rows.forEach(p => barSpec.forEach(bar => { if (isNum(p[bar.key])) vals.push(p[bar.key]); }));
  let maxV = Math.max.apply(null, vals.concat([0]));
  let minV = Math.min.apply(null, vals.concat([0]));
  if (maxV === 0 && minV === 0) maxV = 1;
  const ax = finNiceTicks(minV, maxV, 4);
  const tickStep = ax.ticks.length > 1 ? Math.abs(ax.ticks[1] - ax.ticks[0]) : 1;
  const span = (ax.hi - ax.lo) || 1;
  const plotH = H - padT - padB, plotW = W - padL - padR;
  const y = v => padT + ((ax.hi - v) / span) * plotH;
  const zeroY = y(0);
  const gw = plotW / rows.length;
  const nBars = barSpec.length;
  const gap = nBars > 1 ? 2 : 0;
  const barW = Math.max(3.5, Math.min(mode === "income" ? 17 : 26, (gw * 0.72 - gap * (nBars - 1)) / nBars));
  const groupW = nBars * barW + (nBars - 1) * gap;
  let s = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + esc(label + " " + barSpec.map(b => b.name).join("·")) + ' 추이 막대 차트" data-fin-chart="' + mode + '">';
  // Y축 눈금선과 숫자 라벨(단위 포함)
  ax.ticks.forEach(t => {
    const yy = y(t);
    const isZero = Math.abs(t) < 1e-9;
    s += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + yy.toFixed(1) + '" y2="' + yy.toFixed(1) + '" stroke="' + (isZero ? "#cbd5e1" : "#e2e8f0") + '" stroke-width="' + (isZero ? 1 : 0.8) + '"/>';
    s += '<text class="fin-y-tick" x="' + (padL - 5) + '" y="' + (yy + 3).toFixed(1) + '" text-anchor="end" font-size="9" fill="#94a3b8">' + esc(finAxisLabel(t, kind, currency, tickStep)) + '</text>';
  });
  s += '<line x1="' + padL + '" x2="' + padL + '" y1="' + padT + '" y2="' + (H - padB) + '" stroke="#cbd5e1" stroke-width="1"/>';
  const basisWord = label === "연간" ? "annual" : "quarterly";
  rows.forEach((p, i) => {
    const cx = padL + gw * i + gw / 2;
    const pLabel = flowPeriodLabel(basisWord, p.date);
    const tipParts = [];
    s += '<g class="fin-col" data-col="' + i + '">';
    barSpec.forEach((bar, bi) => {
      const v = p[bar.key];
      if (!isNum(v)) return;
      tipParts.push(bar.name + " " + bar.fmt(v));
      const top = Math.min(y(v), zeroY), h = Math.max(1.5, Math.abs(y(v) - zeroY));
      const bx = cx - groupW / 2 + bi * (barW + gap);
      s += '<rect class="fin-bar" x="' + bx.toFixed(1) + '" y="' + top.toFixed(1) + '" width="' + barW.toFixed(2) + '" height="' + h.toFixed(1) + '" rx="2" fill="' + bar.color + '"/>';
    });
    const tip = pLabel + " · " + tipParts.join(" / ");
    const lbl = String(p.date || "").slice(2, 7).replace("-", ".");
    s += '<text x="' + cx.toFixed(1) + '" y="' + (H - 7) + '" text-anchor="middle" font-size="9.5" fill="#94a3b8">' + esc(lbl) + "</text>";
    // 기간 열 전체가 호버·터치 영역 — 마우스를 올리거나 탭하면 기간·정확한 수치 툴팁
    s += '<rect class="fin-hit" x="' + (padL + gw * i).toFixed(1) + '" y="' + padT + '" width="' + gw.toFixed(1) + '" height="' + plotH + '" fill="transparent" data-tip="' + esc(tip) + '"/>';
    s += "</g>";
  });
  s += wmSvgLayer(W, H, { corner: true, padL: padL, padR: padR, padT: padT, padB: padB });
  s += "</svg>";
  return s;
}
function finChartCardHtml(title, legend, svg, emptyMsg) {
  return '<div class="fin-chart-card"><div class="fin-chart-title">' + title + legend + '</div>' +
    (svg || '<div class="fin-empty">' + emptyMsg + '</div>') +
    (svg ? '<div class="fin-tip" role="status" aria-live="polite"></div>' : "") + '</div>';
}

function plPctOf(v, rev) { return isNum(v) && isNum(rev) && rev ? (v / rev * 100) : null; }

function flowPeriodsOf(it) {
  // 8차: breakdownPeriods(기간별 상세) 우선, 없으면 annual/quarterly 행에서 직접 구성
  const f = it.financials || {};
  const bp = f.breakdownPeriods || {};
  const norm = (rows, basis) => (rows || []).filter(r => r && r.date).map(r => Object.assign({ basis: basis }, r));
  const annual = (bp.annual && bp.annual.length) ? bp.annual : norm(f.annual, "annual");
  const quarterly = (bp.quarterly && bp.quarterly.length) ? bp.quarterly : norm(f.quarterly, "quarterly");
  return { annual: annual, quarterly: quarterly };
}

function flowQuarterNo(date) {
  // 달력 분기(3·6·9·12월 말)가 아닌 회계분기(NVDA 1·4·7·10월 말 등)는 null
  const m = String(date || "").slice(5, 7);
  return m === "03" ? 1 : m === "06" ? 2 : m === "09" ? 3 : m === "12" ? 4 : null;
}
function flowPeriodLabel(basis, date) {
  const d = String(date || "");
  if (!d) return "";
  if (basis === "annual") return d.slice(0, 4) + "년";
  const q = flowQuarterNo(d);
  if (q) return d.slice(0, 4) + "년 " + q + "분기";
  return d.slice(0, 4) + "년 " + Number(d.slice(5, 7)) + "월말 분기";
}
function flowChipLabel(basis, date) {
  const d = String(date || "");
  if (!d) return "";
  if (basis === "annual") return d.slice(2, 4) + "년";
  const q = flowQuarterNo(d);
  if (q) return d.slice(2, 4) + "." + q + "Q";
  return d.slice(2, 4) + "." + d.slice(5, 7);
}

function flowBreakdownFromRow(row, basis, f) {
  // 선택한 연간/분기 행에서 손익 흐름 카드가 쓰는 breakdown 블록을 만든다(파이썬 _build_fin_breakdown 과 같은 계산).
  if (!row) return null;
  const num = v => isNum(v) ? v : null;
  const rev = num(row.revenue), gp = num(row.grossProfit), op = num(row.operatingIncome);
  const cor = num(row.costOfRevenue), rnd = num(row.researchAndDevelopment), sga = num(row.sellingGeneralAndAdministration);
  const parts = [rnd, sga].filter(v => isNum(v));
  const implied = (gp != null && op != null) ? (gp - op) : null;
  const opex = parts.length ? parts.reduce((a, b) => a + b, 0) : implied;
  const ratio = v => (isNum(v) && rev ? Math.round(v / rev * 10000) / 100 : null);
  return {
    basis: basis, asOf: row.date,
    revenue: rev, costOfRevenue: cor, grossProfit: gp,
    researchAndDevelopment: rnd, sellingGeneralAndAdministration: sga,
    operatingExpenses: opex, operatingExpensesImplied: implied,
    operatingExpensesBasis: parts.length === 2 ? "연구개발비 + 판관비" : (rnd != null ? "연구개발비" : (sga != null ? "판매관리비" : null)),
    operatingIncome: op, netIncome: num(row.netIncome),
    grossMargin: ratio(gp), operatingMargin: ratio(op), costRatio: ratio(cor),
    rndRatio: ratio(rnd), sgaRatio: ratio(sga), opexRatio: ratio(opex),
    source: (f && f.source) || "Yahoo Finance fundamentals-timeseries",
  };
}

function detailProfitFlowHtml(it) {
  // 7차 업그레이드: "💰 얼마 벌고 어디에 썼나?" — 총매출 → 매출원가/매출총이익 → 영업비용(R&D+판관비) → 영업이익
  // 8차: [연간]/[분기] 전환 + 기간 선택 칩 + DART 공식 공시 출처 표시
  const f = it.financials || {};
  const cur = f.currency || it.currency;
  const title = '<div class="detail-section-title">💰 얼마 벌고 어디에 썼나?</div>';
  const periods = flowPeriodsOf(it);
  const hasAnnual = periods.annual.length > 0, hasQuarterly = periods.quarterly.length > 0;
  let basis = state.detail.flowBasis === "quarterly" ? "quarterly" : "annual";
  if (basis === "quarterly" && !hasQuarterly) basis = "annual";
  if (basis === "annual" && !hasAnnual && hasQuarterly) basis = "quarterly";
  const list = basis === "quarterly" ? periods.quarterly : periods.annual;
  let row = null;
  if (list.length) {
    const want = state.detail.flowDate;
    row = list.filter(r => r.date === want)[0] || list[list.length - 1];
  }
  const b = row ? flowBreakdownFromRow(row, basis, f) : (f.breakdown || null);
  const srcText = (f.dataSource === "DART")
    ? ("금융감독원 OPEN DART" + (f.fsDiv ? " (" + (f.fsDiv === "OFS" ? "별도재무제표" : "연결재무제표") + ")" : ""))
    : ((b && b.source) || f.source || "Yahoo Finance");
  const srcLine = '출처: ' + esc(srcText) + (f.disclosureLabel ? ' · ' + esc(f.disclosureLabel) : '');
  const basisBtns = ['annual', 'quarterly'].map(k => {
    const dis = k === 'annual' ? !hasAnnual : !hasQuarterly;
    const lbl = k === 'annual' ? '연간' : '분기';
    return '<button type="button" class="' + (basis === k ? 'active' : '') + '" role="tab" aria-selected="' + (basis === k ? 'true' : 'false') + '" data-action="flow-basis" data-val="' + k + '"' + (dis ? ' disabled' : '') + '>' + lbl + '</button>';
  }).join("");
  const periodBtns = list.map(r => {
    const on = row && r.date === row.date;
    return '<button type="button" class="chip' + (on ? ' active' : '') + '" data-action="flow-period" data-val="' + esc(r.date) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + esc(flowChipLabel(basis, r.date)) + '</button>';
  }).join("");
  const controls = '<div class="pl-controls" data-flow-basis="' + esc(basis) + '">' +
    '<div class="seg seg-sm pl-basis-seg" role="tablist" aria-label="손익 흐름 기간 단위">' + basisBtns + '</div>' +
    '<div class="pl-period-chips" role="tablist" aria-label="손익 흐름 기간 선택">' + periodBtns + '</div></div>';
  const periodTitle = flowPeriodLabel(basis, b.asOf) + (basis === "annual" ? " 회계연도" : "");
  const rev = b && isNum(b.revenue) ? b.revenue : null;
  const usable = !!(b && rev && isNum(b.grossProfit) && isNum(b.operatingIncome));
  if (!usable) {
    let extra = "";
    if (b && isNum(b.sellingGeneralAndAdministration)) {
      extra = '<p class="note">공시된 판매관리비: <b class="num">' + finCompact(b.sellingGeneralAndAdministration, cur) + "</b>" + (b.asOf ? " · " + esc(String(b.asOf).slice(0, 7)) + " 기준" : "") + "</p>";
    } else if (b && isNum(b.operatingIncome)) {
      extra = '<p class="note">공시된 영업이익: <b class="num">' + finCompact(b.operatingIncome, cur) + "</b>" + (b.asOf ? " · " + esc(String(b.asOf).slice(0, 7)) + " 기준" : "") + "</p>";
    }
    return title + '<div class="pl-card pl-empty" id="pl-flow-card">' + controls +
      '<div class="pl-empty-row"><div class="pl-empty-fox">' + foxSvg("normal", undefined, 54) + '</div>' +
      '<div class="pl-empty-text"><b>손익 흐름을 그릴 수 없어요</b>' +
      '<p>이 기간은 매출원가·매출총이익·영업이익 구조가 공시되지 않아 손익 흐름 카드를 표시하지 않습니다. (금융주 등은 해당 항목이 없습니다)</p>' + extra + "</div></div>" +
      '<p class="pl-source">' + srcLine + '</p></div>';
  }
  const rawCost = isNum(b.costOfRevenue) ? b.costOfRevenue : (rev - b.grossProfit);
  // Yahoo 가 매출원가 없이 매출총이익을 매출과 같게(100%) 공시하는 종목 — 0원 원가로 단정하지 않고 "미공시"로 표시
  const costMissing = !isNum(b.costOfRevenue) && (rev - b.grossProfit) <= rev * 0.005;
  const cost = costMissing ? null : rawCost;
  const costDerived = !isNum(b.costOfRevenue) && !costMissing;
  const rnd = isNum(b.researchAndDevelopment) ? b.researchAndDevelopment : null;
  const sga = isNum(b.sellingGeneralAndAdministration) ? b.sellingGeneralAndAdministration : null;
  const gross = b.grossProfit, op = b.operatingIncome;
  const implied = isNum(b.operatingExpensesImplied) ? b.operatingExpensesImplied : (gross - op);
  // 흐름이 산술적으로 맞도록(매출총이익 − 영업비용 = 영업이익) 총 영업비용은 매출총이익−영업이익을 우선 사용
  let opex = isNum(implied) && implied >= 0 ? implied : (isNum(b.operatingExpenses) ? b.operatingExpenses : ((rnd || 0) + (sga || 0)));
  const partSum = (rnd || 0) + (sga || 0);
  const otherOpex = Math.max(0, opex - partSum);
  const showOther = otherOpex > Math.max(rev * 0.005, 1);
  const pct = v => plPctOf(v, rev);
  const pctTxt = v => { const p2 = pct(v); return isNum(p2) ? p2.toFixed(1) + "%" : "—"; };
  const opPct = pct(op), grossPct = pct(gross), costPct = cost == null ? null : pct(cost);
  const rndPct = rnd != null ? pct(rnd) : null, sgaPct = sga != null ? pct(sga) : null;
  const otherPct = showOther ? pct(otherOpex) : 0;
  const segs = [];
  if (isNum(costPct) && cost != null) segs.push({ k: "원가", v: costPct, c: "#fb7185" });
  if (isNum(rndPct)) segs.push({ k: "연구개발", v: rndPct, c: "#f59e0b" });
  if (isNum(sgaPct)) segs.push({ k: "판관비", v: sgaPct, c: "#fbbf24" });
  if (isNum(otherPct) && otherPct > 0) segs.push({ k: "기타 비용", v: otherPct, c: "#fcd34d" });
  if (isNum(opPct) && opPct > 0) segs.push({ k: "영업이익", v: opPct, c: "#34d399" });
  const segTotal = segs.reduce((a, x) => a + Math.max(0, x.v), 0) || 1;
  const barHtml = segs.length ? '<div class="pl-comp-bar" role="img" aria-label="매출 100% 구성">' +
    segs.map(x => '<i style="width:' + (Math.max(0, x.v) / segTotal * 100).toFixed(1) + '%;background:' + x.c + '" title="' + x.k + " " + x.v.toFixed(1) + '%"></i>').join("") + "</div>" +
    '<div class="pl-legend">' + segs.map(x => '<span><i style="background:' + x.c + '"></i>' + x.k + ' <b class="num">' + x.v.toFixed(1) + '%</b></span>').join("") + "</div>" : "";
  const basisTxt = flowPeriodLabel(basis, b.asOf) + " · 매출 = 100%";
  const foxMood = opPct != null && opPct < 0 ? "dizzy" : opPct != null && opPct >= 20 ? "cool" : opPct != null && opPct >= 5 ? "happy" : "normal";
  const tip = "매출 " + finCompact(rev, cur) + " — " + (cost == null ? "매출원가가 공시되지 않아(매출총이익=매출)" : "원가 " + pctTxt(cost) + "를 빼고 매출총이익률 " + (isNum(grossPct) ? grossPct.toFixed(1) + "%" : "—")) +
    ", 영업비용 " + pctTxt(opex) + "(연구개발 " + (rnd != null ? pctTxt(rnd) : "—") + " · 판관비 " + (sga != null ? pctTxt(sga) : "—") + (showOther ? " · 기타 " + pctTxt(otherOpex) : "") + ")를 쓰고도 " +
    (opPct != null && opPct >= 0 ? "영업이익률 " + opPct.toFixed(1) + "%를 남겼어요." : "영업손실 " + (opPct != null ? Math.abs(opPct).toFixed(1) + "%" : "—") + "을 냈어요.");
  return title +
    '<div class="pl-card" id="pl-flow-card">' + controls +
      '<div class="pl-head"><div class="pl-title">' + esc(periodTitle) + ' 매출 → 원가·총이익 → 비용 → 이익 흐름</div><span class="badge badge-slate">' + esc(basisTxt) + "</span></div>" +
      '<div class="pl-stage pl-rev"><div class="pl-label">① 총매출</div><div class="pl-amount num">' + finCompact(rev, cur) + '</div><div class="pl-ratio num">100%</div></div>' +
      '<div class="pl-arrow" aria-hidden="true">▼</div>' +
      '<div class="pl-duo">' +
        '<div class="pl-stage pl-cost"><div class="pl-label">② 매출원가' + (costMissing ? ' <small>(미공시)</small>' : (costDerived ? ' <small>(매출−총이익)</small>' : "")) + '</div><div class="pl-amount num">' + (cost == null ? "—" : finCompact(cost, cur)) + '</div><div class="pl-ratio num">' + (cost == null ? "공개 데이터에 없음" : "매출의 " + pctTxt(cost)) + "</div></div>" +
        '<div class="pl-stage pl-gross"><div class="pl-label">③ 매출총이익</div><div class="pl-amount num">' + finCompact(gross, cur) + '</div><div class="pl-ratio num">' + (costMissing ? "매출원가 미공시 · 매출총이익 = 매출" : "매출의 " + pctTxt(gross) + " · 매출총이익률 " + (isNum(grossPct) ? grossPct.toFixed(1) + "%" : "—")) + "</div></div>" +
      "</div>" +
      '<div class="pl-arrow" aria-hidden="true">▼</div>' +
      '<div class="pl-stage pl-opex"><div class="pl-label">④ 영업비용 <small>(연구개발비 + 판관비)</small></div><div class="pl-amount num">' + finCompact(opex, cur) + '</div><div class="pl-ratio num">매출의 ' + pctTxt(opex) + "</div>" +
        '<div class="pl-chips">' +
          '<span class="pl-chip chip-rnd">연구개발비 <b class="num">' + (rnd != null ? finCompact(rnd, cur) : "—") + '</b> <small>' + (rndPct != null ? rndPct.toFixed(1) + "%" : "—") + "</small></span>" +
          '<span class="pl-chip chip-sga">판관비 <b class="num">' + (sga != null ? finCompact(sga, cur) : "—") + '</b> <small>' + (sgaPct != null ? sgaPct.toFixed(1) + "%" : "—") + "</small></span>" +
          (showOther ? '<span class="pl-chip chip-etc">기타 영업비용 <b class="num">' + finCompact(otherOpex, cur) + '</b> <small>' + pctTxt(otherOpex) + "</small></span>" : "") +
        "</div>" +
      "</div>" +
      '<div class="pl-arrow" aria-hidden="true">▼</div>' +
      '<div class="pl-stage pl-op"><div class="pl-label">⑤ 영업이익</div><div class="pl-amount num">' + finCompact(op, cur) + '</div><div class="pl-ratio num">영업이익률 ' + (isNum(opPct) ? opPct.toFixed(1) + "%" : "—") + "</div></div>" +
      barHtml +
      '<div class="pl-foot"><div class="pl-foot-fox">' + foxSvg(foxMood, undefined, 54) + '</div><div class="pl-foot-text">' + esc(tip) + "</div></div>" +
      '<p class="pl-source">' + srcLine + '</p>' +
    "</div>";
}

function finMetricChipsHtml(metric) {
  const m = finMetricNorm(metric);
  const opts = [["income", "매출 · 영업이익 · 순이익"], ["margin", "영업이익률 · 순이익률(%)"],
                ["roe", "ROE(%)"], ["per", "PER(배)"], ["pbr", "PBR(배)"], ["div", "배당수익률(%)"]];
  return '<div class="fin-metric-bar"><span class="fin-metric-label">📈 추이 차트 지표</span><div class="seg seg-sm" role="tablist" aria-label="재무 추이 차트 지표">' +
    opts.map(o => '<button type="button" class="' + (m === o[0] ? "active" : "") + '" data-action="fin-metric" data-val="' + o[0] + '" aria-pressed="' + (m === o[0] ? "true" : "false") + '">' + o[1] + '</button>').join("") +
    '</div></div>';
}
function finMetricTitle(metric) {
  return { income: "매출·영업이익·순이익", margin: "영업이익률·순이익률", roe: "ROE", per: "PER", pbr: "PBR", div: "배당수익률" }[finMetricNorm(metric)];
}
function finMetricLegend(metric) {
  const spec = finBarSpec(finMetricNorm(metric), "USD");
  return '<span class="fin-legend">' + spec.map(b => '<span><i style="background:' + b.color + '"></i>' + esc(b.name) + '</span>').join("") + '</span>';
}

function detailFinBodyHtml(it) {
  const f = it.financials || {};
  const cur = f.currency || it.currency;
  const metric = finMetricNorm(state.detail.finMetric);
  const cards = [
    ["매출액", finCompact(f.revenue, cur), f.fiscalYearEnd ? "최근 회계연도 " + f.fiscalYearEnd.slice(0, 4) + "년" : "", "income"],
    ["영업이익", finCompact(f.operatingIncome, cur), "", "income"],
    ["순이익", finCompact(f.netIncome, cur), "", "income"],
    ["영업이익률", isNum(f.operatingMargin) ? f.operatingMargin.toFixed(1) + "%" : "—", "TTM 기준", "margin"],
    ["순이익률", isNum(f.netMargin) ? f.netMargin.toFixed(1) + "%" : "—", "TTM 기준", "margin"],
    ["PER", isNum(f.per) ? f.per.toFixed(1) + "배" : "—", f.perAsOf ? f.perAsOf + " 기준" : "", "per"],
    ["PBR", isNum(f.pbr) ? f.pbr.toFixed(2) + "배" : "—", f.pbrBasis || "주가순자산비율", "pbr"],
    ["ROE", isNum(f.roe) ? f.roe.toFixed(1) + "%" : "—", f.roeBasis || "자기자본이익률", "roe"],
    ["부채비율", isNum(f.debtRatio) ? f.debtRatio.toFixed(1) + "%" : "—", isNum(f.debtToAssets) ? "부채/자산 " + f.debtToAssets.toFixed(1) + "%" : "부채/자본"],
    ["배당수익률", isNum(f.dividendYield) ? f.dividendYield.toFixed(2) + "%" : "—", f.dividendYieldBasis || "최근 12개월 배당 기준", "div"],
  ].map(c => {
    const clickable = !!c[3];
    const attrs = clickable ? ' data-action="fin-metric" data-val="' + c[3] + '" role="button" tabindex="0" aria-pressed="' + (metric === c[3] ? "true" : "false") + '"' : "";
    return '<div class="detail-stat' + (clickable ? ' stat-clickable' + (metric === c[3] ? ' active' : '') : '') + '"' + attrs + '><div class="ds-label">' + c[0] + '</div><div class="ds-value num">' + esc(c[1]) + '</div>' + (c[2] ? '<div class="ds-sub">' + esc(c[2]) + '</div>' : '') + '</div>';
  }).join("");
  const legend = finMetricLegend(metric);
  const mTitle = finMetricTitle(metric);
  // 배당수익률은 캘린더 연도별 배당 이력( dividendTrend ), 분기는 최근 12개월 배당 기준
  const annRows = metric === "div" ? (f.dividendTrend || []) : f.annual;
  const qRows = f.quarterly;
  const annLabel = metric === "div" ? "연간 배당수익률(캘린더 연도)" : "연간 " + mTitle;
  const qLabel = metric === "div" ? "최근 분기 배당수익률(최근 12개월)" : "최근 분기 " + mTitle;
  const annChart = finChartCardHtml(annLabel, legend, finBarsSvg(annRows, cur, "연간", metric),
    (metric === "div" ? "연간 배당수익률" : "연간 " + mTitle) + " 데이터가 없습니다.");
  const qChart = finChartCardHtml(qLabel, legend, finBarsSvg(qRows, cur, "분기", metric),
    "분기 " + (metric === "div" ? "배당수익률" : mTitle) + " 데이터가 없습니다.");
  return detailProfitFlowHtml(it) +
    '<div class="detail-stats fin-stats">' + cards + '</div>' +
    finMetricChipsHtml(metric) +
    '<div class="fin-charts">' + annChart + qChart + '</div>' +
    '<p class="note mt-8">ROE·PER·PBR은 각 기간 결산기말 종가와 그 시점 발행주식수로 계산했고, 적자·자료 없음은 표시하지 않아요(추정 금지). 배당수익률은 연도별 실제 배당금 합계 ÷ 연말 종가 기준(무배당 0%)입니다.</p>' +
    '<p class="note mt-8">출처: ' + esc(f.source || "Yahoo Finance") + (f.asOf ? ' · 최근 분기 ' + esc(f.asOf) : '') + (f.disclosureLabel ? ' · ' + esc(f.disclosureLabel) : '') + (f.fetchedAt ? ' · 수집 ' + esc(kst(f.fetchedAt)) : '') + ' · 수집하지 못한 항목은 — 로 표시하며 추정값으로 채우지 않습니다.</p>';
}

// 10차: 재무 추이 차트 툴팁 — 마우스 호버 · 모바일 터치/클릭으로 기간별 정확한 수치 표시
let finTipPinned = null;
function finTipHideAll() {
  $$(".fin-tip.show").forEach(t => t.classList.remove("show", "pinned"));
  finTipPinned = null;
}
function finTipShow(hit) {
  const card = hit.closest(".fin-chart-card");
  const tip = card ? card.querySelector(".fin-tip") : null;
  if (!tip) return;
  const text = hit.getAttribute("data-tip") || "";
  const seg = text.split(" / ");
  const head = seg[0].split(" · ");
  const first = head.length > 1 ? [head.slice(1).join(" · ")] : [];
  const lines = first.concat(seg.slice(1));
  tip.innerHTML = '<div class="fin-tip-head">' + esc(head[0]) + '</div>' + lines.map(l => '<div class="fin-tip-line">' + esc(l) + '</div>').join("");
  tip.classList.add("show");
  const cr = card.getBoundingClientRect(), hr = hit.getBoundingClientRect();
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  let left = hr.left + hr.width / 2 - cr.left - tw / 2;
  left = Math.max(2, Math.min(left, cr.width - tw - 2));
  let top = hr.top - cr.top - th - 4;
  if (top < 2) top = Math.min(cr.height - th - 2, hr.top - cr.top + 8);
  tip.style.left = left + "px";
  tip.style.top = Math.max(2, top) + "px";
}

function detailFinancialsHtml(it) {
  const sectionTitle = '<div class="detail-section-title">📊 재무분석</div>';
  if (it.kind === "etf") {
    return sectionTitle + '<div class="chart-empty">ETF는 개별 기업 재무제표가 없습니다. 구성 종목의 재무는 각 종목 상세에서 확인할 수 있어요.</div>';
  }
  const f = it.financials;
  const hasAny = f && ((f.annual || []).length || (f.quarterly || []).length || isNum(f.per) || isNum(f.pbr) || isNum(f.roe) || isNum(f.revenue));
  if (!hasAny) {
    if (it.universeOnly) {
      return sectionTitle + '<div class="chart-empty">이 확충 종목은 시세·기술적 지표 중심으로 제공하며, 재무제표는 아직 수집하지 않았습니다. 추정값으로 채우지 않습니다.</div>';
    }
    return sectionTitle + '<div class="chart-empty">이 종목은 무료 공개 데이터에서 재무 지표를 수집하지 못했습니다. 추정값으로 채우지 않습니다.</div>';
  }
  const dartBadge = f.dataSource === "DART" ? ' <span class="badge badge-dart">OPEN DART 공식 공시</span>' : "";
  const dartTitle = f.dataSource === "DART"
    ? '<div class="detail-section-title">📊 재무분석' + dartBadge + '</div>'
    : sectionTitle;
  return dartTitle + '<div id="detail-fin-body">' + detailFinBodyHtml(it) + '</div>';
}

function updateDetailFin() {
  const box = $("#detail-fin-body");
  const it = state.detail.symbol ? BY_SYMBOL[state.detail.symbol] : null;
  if (typeof finTipPinned !== "undefined") finTipPinned = null;
  if (box && it) box.innerHTML = detailFinBodyHtml(it);
}

// 재무 차트 툴팁 — 마우스 호버(pointermove), 모바일 터치·클릭(pointerdown)에서 기간별 수치 표시
document.addEventListener("pointermove", function (ev) {
  if (ev.pointerType === "touch") return;
  const hit = ev.target instanceof Element ? ev.target.closest(".fin-hit") : null;
  if (!hit) return;
  if (finTipPinned && finTipPinned !== hit) return;
  finTipShow(hit);
});
document.addEventListener("pointerout", function (ev) {
  const hit = ev.target instanceof Element ? ev.target.closest(".fin-hit") : null;
  if (!hit) return;
  const card = hit.closest(".fin-chart-card");
  const tip = card ? card.querySelector(".fin-tip") : null;
  if (tip && !tip.classList.contains("pinned")) tip.classList.remove("show");
});
document.addEventListener("pointerdown", function (ev) {
  const hit = ev.target instanceof Element ? ev.target.closest(".fin-hit") : null;
  if (!hit) { if (finTipPinned) finTipHideAll(); return; }
  const card = hit.closest(".fin-chart-card");
  const tip = card ? card.querySelector(".fin-tip") : null;
  if (!tip) return;
  if (tip.classList.contains("pinned")) {
    tip.classList.remove("pinned", "show");
    if (finTipPinned === hit) finTipPinned = null;
    return;
  }
  finTipHideAll();
  finTipPinned = hit;
  finTipShow(hit);
  tip.classList.add("pinned");
});

function updateDetailChart() {
  const box = $("#detail-chart-wrap");
  if (!box || !state.detail.symbol) return;
  box.innerHTML = detailChartHtml(state.detail.symbol, state.detail.range);
  // 21차(P1-2): 기간 세그(1년/2년)의 active·aria-pressed 를 현재 range 와 즉시 동기화
  $$('[data-action="detail-range"]').forEach(function (seg) {
    const on = seg.getAttribute("data-val") === state.detail.range;
    seg.classList.toggle("active", on);
    seg.setAttribute("aria-pressed", on ? "true" : "false");
  });
  const btn = $("#detail-ma-btn");
  if (btn) {
    const on = state.detail.showMA !== false;
    btn.classList.toggle("btn-soft", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    btn.textContent = dtMaBtnLabel(on);
    btn.title = on ? "50일·200일 이동평균선을 숨깁니다" : "50일·200일 이동평균선을 표시합니다";
  }
  bindDetailChart();
}

// 15차: 버튼 글자가 ‘동작’이 아니라 ‘현재 상태’를 보여주도록 바꿨다(눌린 채로 안 보이던 혼동 제거).
function dtMaBtnLabel(on) {
  return "📈 50·200일선 " + (on ? "켜짐" : "꺼짐");
}

function renderDetailModal() {
  const root = $("#modal-root");
  if (!root) return;
  const sym = state.detail.symbol;
  const it = sym ? BY_SYMBOL[sym] : null;
  if (!it) { root.innerHTML = ""; return; }
  const d1 = it.ret ? it.ret.d1 : null;
  const watched = isWatched(sym);
  const news = detailRelatedNews(it);
  const newsHtml = news.length ? '<div class="detail-section-title">관련 뉴스</div><div class="detail-news-list">' +
    news.map(n => '<a class="detail-news-item" href="' + esc(n.url || "#") + '" target="_blank" rel="noopener noreferrer"><span style="flex:1 1 auto;color:inherit;font-weight:600">' + esc(n.titleKo || n.title) + "</span><span>" + esc(n.source || "") + " · " + kst(n.publishedAt) + "</span></a>").join("") + "</div>" : "";

  root.innerHTML = '<div class="modal-backdrop" data-action="close-modal">' +
    '<div class="detail-dialog" role="dialog" aria-modal="true" aria-label="' + esc(stockName(it)) + ' 상세" data-dialog="1">' +
    '<div class="modal-head"><div><h2 class="modal-title">' + esc(stockName(it)) + ' <span class="t-sym" style="font-size:13px">' + esc(displaySym(it.symbol)) + "</span>" +
    '<span class="t-market ' + (it.market === "US" ? "us" : "kr") + '">' + (it.market === "US" ? "미국" : "국내") + "</span>" +
    (it.kind === "etf" ? '<span class="badge badge-slate">ETF</span>' : "") +
    (it.stale ? ' <span class="badge badge-warn">시세 지연</span>' : "") + "</h2>" +
    '<div class="modal-sub"><span>' + esc(it.sector || "") + (it.group ? " · " + esc(it.group) : "") + "</span><span class=\"num\">기준 " + esc(kst(it.asOf)) + " KST</span></div></div>" +
    '<button type="button" class="modal-close" data-action="close-modal" aria-label="닫기">✕</button></div>' +
    '<div class="detail-price-row"><div class="detail-price num">' + priceTxt(it.price, it.currency) + "</div>" +
    '<span class="delta-chip ' + pctCls(d1) + '">' + fmtPct(d1, 2) + " (1일)</span>" +
    '<div class="detail-actions"><button type="button" class="btn btn-sm' + (watched ? " btn-soft" : "") + '" data-action="toggle-watch" data-sym="' + esc(sym) + '" aria-pressed="' + (watched ? "true" : "false") + '">' + (watched ? "★ 관심 해제" : "☆ 관심 추가") + "</button>" +
    '<button type="button" class="btn btn-sm" data-action="add-compare" data-sym="' + esc(sym) + '">⚖️ 비교에 담기</button></div></div>' +
    '<div class="detail-chart-head"><div><span class="note">일간 종가 · 기간을 고르면 이동평균선·거래량·RSI 가 함께 바뀝니다' + (it.universeOnly ? ' · 확충 종목은 최근 1년 일간 시세 기준입니다' : '') + '</span></div>' +
    '<div class="page-head-right"><button type="button" class="btn btn-sm' + (state.detail.showMA !== false ? " btn-soft" : "") + '" id="detail-ma-btn" data-action="detail-ma-toggle" aria-pressed="' + (state.detail.showMA !== false ? "true" : "false") + '" title="' + (state.detail.showMA !== false ? "50일·200일 이동평균선을 숨깁니다" : "50일·200일 이동평균선을 표시합니다") + '">' + dtMaBtnLabel(state.detail.showMA !== false) + '</button>' +
    '<div class="seg seg-sm" role="tablist" aria-label="차트 기간"><button type="button" class="' + (state.detail.range === "1y" ? "active" : "") + '" data-action="detail-range" data-val="1y" aria-pressed="' + (state.detail.range === "1y" ? "true" : "false") + '">1년</button><button type="button" class="' + (state.detail.range === "2y" ? "active" : "") + '" data-action="detail-range" data-val="2y" aria-pressed="' + (state.detail.range === "2y" ? "true" : "false") + '">2년</button></div></div></div>' +
    '<div id="detail-chart-wrap">' + detailChartHtml(sym, state.detail.range) + '</div>' +
    detailStatsHtml(it) +
    detailFinancialsHtml(it) + newsHtml +
    '<p class="note mt-12">' + esc(it.source ? "출처: " + it.source + " · " : "") + "투자 판단의 참고용이며 매수·매도 권유가 아닙니다.</p>" +
    "</div></div>";
  document.body.style.overflow = "hidden";
  bindDetailChart();
}
function openDetail(sym) {
  if (!BY_SYMBOL[sym]) return;
  state.detail.symbol = sym;
  state.detail.range = "2y";
  state.detail.showMA = true;
  state.detail.flowBasis = "annual";
  state.detail.flowDate = null;
  state.detail.finMetric = "income";
  if (typeof finTipHideAll === "function") finTipHideAll();
  renderDetailModal();
}
function closeDetail() {
  state.detail.symbol = null;
  const root = $("#modal-root");
  if (root) root.innerHTML = "";
  document.body.style.overflow = "";
}

/* ==========================================================================
   ⑧ 리서치 · 일정 (산업 리포트 · 전체 뉴스 · 13F 대가 · 경제/실적 캘린더)
   ========================================================================== */
function kstDate(iso) {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "—";
    const parts = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d);
    const m = {}; parts.forEach(p => { m[p.type] = p.value; });
    return m.year + "." + m.month + "." + m.day;
  } catch (e) { return String(iso).slice(0, 10); }
}
function kstKey(ms) {
  const d = new Date(ms + 9 * 3600000);
  return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0");
}

/* --- 🏭 산업 · 기업 리포트 --- */
function reportCardHtml(rep) {
  return '<a class="report-card" href="' + esc(rep.url || "#") + '" target="_blank" rel="noopener noreferrer">' +
    '<div class="report-top"><span class="badge badge-indigo">' + esc(rep.sector || "산업") + '</span><span class="note num">' + esc(kst(rep.publishedAt)) + '</span></div>' +
    '<div class="report-title">' + esc(rep.title || "") + '</div>' +
    '<div class="report-meta">' + esc(rep.source || "") + ' · 원문 보기 ↗</div></a>';
}
function reportsBodyHtml() {
  const all = DATA.reports || [];
  const r = state.research;
  const sel = RESEARCH_SECTORS.indexOf(r.reportSector) >= 0 ? r.reportSector : "전체";
  const items = sel === "전체" ? all : all.filter(x => x.sector === sel);
  const counts = {};
  all.forEach(x => { counts[x.sector] = (counts[x.sector] || 0) + 1; });
  const chips = RESEARCH_SECTORS.map(s => '<button type="button" class="chip' + (sel === s ? " active" : "") + '" data-action="report-sector" data-val="' + esc(s) + '">' + esc(s) + ' <span class="num">' + (s === "전체" ? all.length : (counts[s] || 0)) + '</span></button>').join("");
  const meta = DATA.reports_meta || {};
  const links = (meta.links && meta.links.length ? meta.links : RESEARCH_LINKS_FALLBACK).map(l =>
    '<a class="chip" href="' + esc(l.url) + '" target="_blank" rel="noopener noreferrer" title="' + esc(l.desc || l.name) + '">🔗 ' + esc(l.name) + ' ↗</a>').join("");
  return '<div class="chip-row" style="margin-bottom:8px" role="group" aria-label="산업·섹터 필터">' + chips + '</div>' +
    (links ? '<div class="chip-row" style="margin-bottom:12px" role="group" aria-label="리서치 바로가기">' + links + '</div>' : '') +
    (items.length ? '<div class="report-grid">' + items.map(reportCardHtml).join("") + '</div>' : '<div class="empty-state"><b>표시할 리포트가 없습니다</b>다른 섹터를 선택해 보세요.</div>') +
    '<p class="note mt-12">출처: ' + esc(meta.source || "Google News RSS (산업·섹터별 검색)") + (meta.fetchedAtLabel ? ' · 수집 ' + esc(meta.fetchedAtLabel) : '') + ' · 자동 수집된 산업·기업 기사 헤드라인이며 증권사 공식 리포트 원문은 위 바로가기에서 확인하세요.</p>';
}

/* --- 🗞️ 전체 뉴스 & 구루·기관 동향 --- */
function newsCatMatch(item, cat) {
  if (!cat || cat === "전체") return true;
  if (cat === "투자 대가") return (item.gurus || []).length > 0;
  return item.category === cat;
}
function newsQueryMatch(item, query) {
  const tokens = String(query || "").trim().split(/\s+/).map(norm).filter(Boolean);
  if (!tokens.length) return true;
  const hay = norm([item.title, item.titleKo, item.comment || "", item.source, item.sourceLabel || "", item.category,
    (item.gurus || []).join(" "), (item.gurus || []).map(g => NEWS_ALIASES[g] || "").join(" ")].join(" "));
  return tokens.every(t => hay.indexOf(t) >= 0);
}
function researchMonthItems(month) {
  const m = archiveMonths.filter(x => x.month === month)[0];
  return m ? (m.items || []) : [];
}
function newsSortCompare(a, b) {
  const ta = a.displayTier == null ? 12 : Number(a.displayTier), tb = b.displayTier == null ? 12 : Number(b.displayTier);
  if (ta !== tb) return ta - tb;
  return String(a.publishedAt || "") < String(b.publishedAt || "") ? 1 : (String(a.publishedAt || "") > String(b.publishedAt || "") ? -1 : 0);
}
function newsCatCount(cat, items) {
  return items.filter(i => newsCatMatch(i, cat)).length;
}
function researchNewsCardHtml(n) {
  const gurus = n.gurus || [];
  return '<a class="news-card" href="' + esc(n.url || "#") + '" target="_blank" rel="noopener noreferrer">' +
    '<div class="n-top"><span class="badge badge-indigo">' + esc(n.category || "뉴스") + '</span>' +
    (gurus.length ? '<span class="badge badge-warn">투자 대가 · ' + esc(gurus.join(" · ")) + '</span>' : '') + '</div>' +
    '<div class="n-title">' + esc(n.titleKo || n.title || "") + '</div>' +
    (n.comment ? '<div class="n-summary">' + esc(n.comment) + '</div>' : '') +
    '<div class="n-meta">' + esc(n.sourceLabel || n.source || "") + ' · ' + kst(n.publishedAt) + '</div></a>';
}
function researchArchiveRowHtml(n) {
  const gurus = n.gurus || [];
  return '<a class="archive-row" href="' + esc(n.url || "#") + '" target="_blank" rel="noopener noreferrer">' +
    '<span class="ar-date num">' + esc(kstDate(n.publishedAt)) + '</span>' +
    '<span class="ar-main"><span class="ar-title">' + esc(n.titleKo || n.title || "") + '</span>' +
    '<span class="ar-meta">' + esc(n.category || "") + (gurus.length ? " · 투자 대가 " + esc(gurus.join(", ")) : '') + ' · ' + esc(n.source || "") + '</span></span>' +
    '<span class="ar-arrow" aria-hidden="true">↗</span></a>';
}
function renderNewsChips() {
  const wrap = $("#news-cats");
  if (!wrap) return;
  const r = state.research;
  const searching = r.newsQuery.trim().length > 0;
  const pool = searching ? null : (r.newsMode === "archive" ? researchMonthItems(r.archiveMonth) : (DATA.news || []));
  if (pool && r.newsCat !== "전체" && newsCatCount(r.newsCat, pool) === 0) r.newsCat = "전체";
  const cats = NEWS_CATS.filter(c => !pool || c === "전체" || newsCatCount(c, pool) > 0);
  wrap.innerHTML = cats.map(c => '<button type="button" class="chip' + (r.newsCat === c ? " active" : "") + '" data-action="news-cat" data-val="' + esc(c) + '" aria-pressed="' + (r.newsCat === c ? "true" : "false") + '">' +
    esc(c) + (pool ? ' <span class="num">' + newsCatCount(c, pool) + '</span>' : '') + '</button>').join("");
}
function renderArchiveControls() {
  const controls = $("#news-archive-controls");
  const select = $("#archive-month-select");
  if (!controls || !select) return;
  const r = state.research;
  controls.hidden = !(r.newsMode === "archive" && !r.newsQuery.trim());
  select.innerHTML = archiveMonths.map(m => {
    const p = m.month.split("-");
    return '<option value="' + esc(m.month) + '"' + (m.month === r.archiveMonth ? " selected" : "") + '>' + p[0] + "년 " + Number(p[1]) + "월 · " + (m.items || []).length + "건</option>";
  }).join("");
  const clr = $("#news-search-clear");
  if (clr) clr.hidden = !r.newsQuery;
}
function renderNewsList() {
  const list = $("#news-list");
  const line = $("#news-result-line");
  if (!list) return;
  const r = state.research;
  const q = r.newsQuery.trim();
  if (q) {
    const latest = (DATA.news || []).filter(n => newsCatMatch(n, r.newsCat) && newsQueryMatch(n, q)).sort(newsSortCompare);
    const arch = [];
    archiveMonths.forEach(m => (m.items || []).forEach(n => { if (newsCatMatch(n, r.newsCat) && newsQueryMatch(n, q)) arch.push(n); }));
    arch.sort((a, b2) => String(a.publishedAt || "") < String(b2.publishedAt || "") ? 1 : -1);
    if (line) line.textContent = "‘" + q + "’ 검색 결과 · 최신 " + latest.length + "건 · 아카이브 " + arch.length + "건" + (r.newsCat !== "전체" ? " · " + r.newsCat + " 안에서" : "");
    let html = "";
    if (latest.length) html += '<h3 class="sub-head">최신 뉴스</h3><div class="news-grid">' + latest.map(researchNewsCardHtml).join("") + "</div>";
    if (arch.length) html += '<h3 class="sub-head">아카이브 (2024년 1월~) <span class="note num">' + arch.length + '건 중 ' + Math.min(60, arch.length) + '건</span></h3><div class="archive-list">' + arch.slice(0, 60).map(researchArchiveRowHtml).join("") + "</div>";
    list.innerHTML = html || '<div class="empty-state"><b>검색 결과가 없습니다</b>다른 검색어를 입력해 보세요.</div>';
    return;
  }
  if (r.newsMode === "archive") {
    const items = researchMonthItems(r.archiveMonth).filter(n => newsCatMatch(n, r.newsCat));
    const parts = (r.archiveMonth || "").split("-");
    if (line) line.textContent = r.archiveMonth ? parts[0] + "년 " + Number(parts[1]) + "월 아카이브 · " + items.length + "건 표시" : "아카이브가 비어 있습니다";
    list.innerHTML = items.length ? '<div class="archive-list">' + items.map(researchArchiveRowHtml).join("") + "</div>" : '<div class="empty-state"><b>이 달 아카이브에 기사가 없습니다</b>다른 달을 선택해 보세요.</div>';
    return;
  }
  const latest = (DATA.news || []).filter(n => newsCatMatch(n, r.newsCat)).sort(newsSortCompare);
  if (line) line.textContent = "최신 뉴스 " + latest.length + "건" + (r.newsCat !== "전체" ? " · " + r.newsCat : "");
  list.innerHTML = latest.length ? '<div class="news-grid">' + latest.map(researchNewsCardHtml).join("") + "</div>" : '<div class="empty-state"><b>표시할 뉴스가 없습니다</b>다른 카테고리를 선택하거나 아카이브를 확인해 보세요.</div>';
}
function renderResearchNewsParts() {
  $$('[data-action="news-mode"]').forEach(b => b.classList.toggle("active", b.getAttribute("data-val") === state.research.newsMode));
  renderArchiveControls();
  renderNewsChips();
  renderNewsList();
}
function moveArchiveMonth(delta) {
  const idx = archiveMonths.findIndex(m => m.month === state.research.archiveMonth);
  if (idx < 0) return;
  const next = archiveMonths[Math.max(0, Math.min(archiveMonths.length - 1, idx + delta))];
  if (!next) return;
  state.research.archiveMonth = next.month;
  renderArchiveControls();
  renderNewsChips();
  renderNewsList();
}

/* --- 🏛️ 대가들은 뭘 들고 있나 (13F) --- */
function gurusCardHtml() {
  const gurus = DATA.gurus || [];
  if (!gurus.length) return "";
  return '<section class="card card-pad" aria-label="대가들은 뭘 들고 있나 13F" id="research-gurus">' +
    '<div class="card-head"><div><h2 class="card-title">🏛️ 대가들은 뭘 들고 있나 (13F 포트폴리오) <span class="badge badge-slate num">' + gurus.length + '명</span></h2>' +
    '<p class="card-sub">SEC EDGAR 공식 13F 공시 기준 · 분기 종료 후 최대 45일 지연 자료라 지금 보유와 다를 수 있습니다. · ' + esc(DATA.gurus_queried_at || "") + '</p></div></div>' +
    '<div class="guru-grid">' + gurus.map(g => '<article class="guru-card"><h3 class="guru-name">' + esc(g.name) + ' <span class="note">· ' + esc(g.firm || "") + '</span></h3>' +
      '<p class="note num">기준 ' + esc(g.asOf || "—") + ' · 공시 ' + esc(g.filed || "—") + ' · 총 ' + esc(g.total || "—") + ' · ' + esc(String(g.count != null ? g.count : "—")) + '종목</p>' +
      '<div class="table-wrap mt-8"><table class="tbl guru-table"><thead><tr><th>상위 보유</th><th class="r">비중</th><th>변화</th></tr></thead><tbody>' +
      (g.holdings || []).map(h => '<tr><td><b>' + esc(h.ticker || "") + '</b> <span class="note">' + esc(h.name || "") + '</span></td><td class="r num">' + esc(h.weight || "—") + '</td><td>' + esc(h.change || "—") + '</td></tr>').join("") +
      '</tbody></table></div>' +
      (g.sold ? '<p class="note mt-8">전량 매도: ' + esc(g.sold) + '</p>' : '') +
      (g.url ? '<p class="note mt-8"><a href="' + esc(g.url) + '" target="_blank" rel="noopener noreferrer" style="color:var(--brand);font-weight:700">SEC EDGAR 원문 ↗</a></p>' : '') +
      '</article>').join("") + '</div></section>';
}

/* --- 📅 경제 · 실적 캘린더 --- */
/* ------------------------------ 25차: 캘린더 보강 — 주간 보드 · 월간 달력 · 목록 · 2027 금리 결정 일정표 ------------------------------ */
// 공식 발표로 확인한 일정만 수록한다(지어낸 날짜·이벤트 금지).
// · 2027 중앙은행 금리 결정일 — 연준(Fed) FOMC · ECB · 한국은행 · 일본은행 공식 일정(표의 날짜 = 결정일, 회의 마지막 날)
// · 2026.11~2027 증시 휴장일 — NYSE 공식 휴장일 캘린더 · KRX 휴장일(2027년 월력요항 · 거래소 규정)
const CAL_CB_YEAR = 2027;
const CAL_CB_BANKS = [
  { key: "FOMC", label: "FOMC", sub: "미국", name: "미국 연준", agency: "연준", country: "미국", source: "미국 연준(federalreserve.gov) FOMC 회의 일정",
    dates: [
      ["2027-01-27", "1월 26~27일 회의"],
      ["2027-03-17", "3월 16~17일 회의 · 경제전망·점도표"],
      ["2027-04-28", "4월 27~28일 회의"],
      ["2027-06-09", "6월 8~9일 회의 · 경제전망·점도표"],
      ["2027-07-28", "7월 27~28일 회의"],
      ["2027-09-15", "9월 14~15일 회의 · 경제전망·점도표"],
      ["2027-10-27", "10월 26~27일 전략회의 · 금리 결정 없음", "nodec"],
      ["2027-11-17", "11월 16~17일 회의 · 경제전망·점도표"],
    ] },
  { key: "ECB", label: "ECB", sub: "유럽", name: "유럽중앙은행", agency: "ECB", country: "유럽", source: "ECB 통화정책회의 일정(ecb.europa.eu)",
    dates: [
      ["2027-02-04", "2월 3~4일 회의"], ["2027-03-18", "3월 17~18일 회의"], ["2027-04-29", "4월 28~29일 회의"],
      ["2027-06-10", "6월 9~10일 회의"], ["2027-07-22", "7월 21~22일 회의"], ["2027-09-09", "9월 8~9일 회의"],
      ["2027-10-28", "10월 27~28일 회의"], ["2027-12-16", "12월 15~16일 회의"],
    ] },
  { key: "BOK", label: "금통위", sub: "한국", name: "한국은행", agency: "한국은행", country: "한국", source: "한국은행 통화정책방향 결정회의 일정",
    dates: [
      ["2027-01-14", "통화정책방향 결정회의"], ["2027-02-25", "통화정책방향 결정회의"], ["2027-04-09", "통화정책방향 결정회의"],
      ["2027-05-27", "통화정책방향 결정회의"], ["2027-07-15", "통화정책방향 결정회의"], ["2027-08-26", "통화정책방향 결정회의"],
      ["2027-10-15", "통화정책방향 결정회의"], ["2027-11-25", "통화정책방향 결정회의"],
    ] },
  { key: "BOJ", label: "BOJ", sub: "일본", name: "일본은행", agency: "일본은행", country: "일본", source: "일본은행 금융정책결정회의 일정(boj.or.jp)",
    dates: [
      ["2027-01-22", "1월 21~22일 회의"], ["2027-03-18", "3월 17~18일 회의"], ["2027-04-28", "4월 27~28일 회의"],
      ["2027-06-11", "6월 10~11일 회의"], ["2027-07-22", "7월 21~22일 회의"], ["2027-09-22", "9월 21~22일 회의"],
      ["2027-10-29", "10월 28~29일 회의"], ["2027-12-17", "12월 16~17일 회의"],
    ] },
];
// 한·미 증시 휴장일(공식): NYSE 공식 휴장일 캘린더 · KRX 휴장일. 2026.11~12 휴장일은 market_data.json 일간 거래일에서도 확인됨.
const CAL_HOLIDAYS = [
  { date: "2026-11-26", us: true, kr: false, name: "추수감사절" },
  { date: "2026-12-25", us: true, kr: true, name: "성탄절" },
  { date: "2026-12-31", us: false, kr: true, name: "연말 휴장일" },
  { date: "2027-01-01", us: true, kr: true, name: "신정" },
  { date: "2027-01-18", us: true, kr: false, name: "마틴 루터 킹 데이" },
  { date: "2027-02-08", us: false, kr: true, name: "설 연휴" },
  { date: "2027-02-09", us: false, kr: true, name: "설날 대체공휴일" },
  { date: "2027-02-15", us: true, kr: false, name: "대통령의 날(워싱턴 생일)" },
  { date: "2027-03-01", us: false, kr: true, name: "삼일절" },
  { date: "2027-03-26", us: true, kr: false, name: "성금요일" },
  { date: "2027-05-03", us: false, kr: true, name: "노동절 대체공휴일" },
  { date: "2027-05-05", us: false, kr: true, name: "어린이날" },
  { date: "2027-05-13", us: false, kr: true, name: "부처님오신날" },
  { date: "2027-05-31", us: true, kr: false, name: "메모리얼 데이" },
  { date: "2027-06-18", us: true, kr: false, name: "준틴스 데이(대체)" },
  { date: "2027-07-05", us: true, kr: false, name: "독립기념일(대체)" },
  { date: "2027-07-19", us: false, kr: true, name: "제헌절 대체공휴일" },
  { date: "2027-08-16", us: false, kr: true, name: "광복절 대체공휴일" },
  { date: "2027-09-06", us: true, kr: false, name: "노동절" },
  { date: "2027-09-14", us: false, kr: true, name: "추석 연휴" },
  { date: "2027-09-15", us: false, kr: true, name: "추석" },
  { date: "2027-09-16", us: false, kr: true, name: "추석 연휴" },
  { date: "2027-10-04", us: false, kr: true, name: "개천절 대체공휴일" },
  { date: "2027-10-11", us: false, kr: true, name: "한글날 대체공휴일" },
  { date: "2027-11-25", us: true, kr: false, name: "추수감사절" },
  { date: "2027-12-24", us: true, kr: false, name: "성탄절(대체)" },
  { date: "2027-12-27", us: false, kr: true, name: "성탄절 대체공휴일" },
  { date: "2027-12-31", us: false, kr: true, name: "연말 휴장일" },
];
const CAL_CATS = [
  { key: "all", label: "전체" },
  { key: "event", label: "주요 이벤트" },
  { key: "policy", label: "정책/통화" },
  { key: "data", label: "지표" },
  { key: "earnings", label: "실적" },
  { key: "speech", label: "발언" },
];
const CAL_DOW_KO = ["일", "월", "화", "수", "목", "금", "토"];
const CAL_VIEWS = [
  { key: "week", label: "주간 보드" },
  { key: "month", label: "월간 달력" },
  { key: "list", label: "전체 일정 목록" },
  { key: "rates", label: "2027 금리 결정" },
];

function calPad2(n) { return String(n).padStart(2, "0"); }
function calDayMs(key) { return Date.parse(key + "T00:00:00Z"); }
function calAddDays(key, n) { return new Date(calDayMs(key) + n * 86400000).toISOString().slice(0, 10); }
function calWeekStartOf(key) { const dow = new Date(calDayMs(key)).getUTCDay(); return calAddDays(key, -((dow + 6) % 7)); }
function calFmtMd(key) { const p = String(key).split("-"); return Number(p[1]) + "/" + Number(p[2]); }
function calFmtLong(key) { const p = String(key).split("-"); const dow = CAL_DOW_KO[new Date(calDayMs(key)).getUTCDay()]; return p[0] + "." + Number(p[1]) + "." + Number(p[2]) + "(" + dow + ")"; }
function calHolidaysOn(key) { return CAL_HOLIDAYS.filter(h => h.date === key); }
function calHolidayWho(h) { return h.us && h.kr ? "미국·한국" : (h.us ? "미국" : "한국"); }
function calStarsTxt(n) { return n >= 3 ? "★★★" : n === 2 ? "★★" : "★"; }

// 이벤트 카테고리 — 캘린더 실데이터의 제목·구분을 규칙으로 매핑한다(지어낸 분류 없음)
function calCategoryOf(ev) {
  if (!ev) return "data";
  if (ev.src === "earnings") return "earnings";
  const t = String(ev.title || "");
  if (/금리 결정 없음|전략 회의|전략회의/.test(t)) return "policy";
  if (/금리 결정|기준금리/.test(t)) return "event";
  if (/의사록|FOMC|연준|금통위|통화정책|ECB|BOJ|일본은행|한국은행/.test(t)) return "policy";
  if (/발언|기자회견|연설|강연|파월|총재/.test(t)) return "speech";
  if (/실적/.test(t)) return "earnings";
  return "data";
}
// 중요도 별점: ★★★ 금리 결정 · 미국 CPI · 미국 고용보고서 / ★★ 그 외 주요(major) / ★ 참고 일정
function calStarsOf(ev) {
  const t = String(ev.title || "");
  if (calCategoryOf(ev) === "event") return 3;
  if (/미국 소비자물가\(CPI\)|미국 고용보고서/.test(t)) return 3;
  if (ev.major) return 2;
  return 1;
}

let calEventCache = null;
// 캘린더에 표시하는 모든 일정 = market_data.json 캘린더 + (공식 확인) 2027 ECB·BOJ 등 금리 결정 + 추적 종목 실적 발표
function calAllEvents() {
  if (!DATA) return [];
  const stamp = (DATA.updated_at || "") + "|" + ((DATA.calendar || []).length) + "|" + ((DATA.earnings || []).length);
  if (calEventCache && calEventCache.stamp === stamp) return calEventCache.events;
  const base = (DATA.calendar || []).filter(Boolean).map(ev => {
    const ms = new Date(ev.at).getTime();
    return Object.assign({}, ev, { src: "data", virtual: false, ms: ms, dateKey: kstKey(ms) });
  });
  const extra = [];
  const hasNear = (dateKey, re) => base.concat(extra).some(x => x.title && re.test(x.title) && Math.abs(calDayMs(x.dateKey) - calDayMs(dateKey)) <= 2 * 86400000);
  CAL_CB_BANKS.forEach(bank => {
    const re = bank.key === "FOMC" ? /FOMC/ : bank.key === "BOK" ? /한국은행 기준금리/ : bank.key === "ECB" ? /ECB/ : /BOJ|일본은행/;
    bank.dates.forEach(d => {
      const date = d[0], note = d[1], flag = d[2] || "";
      if (hasNear(date, re)) return; // market_data.json 에 이미 같은 회의가 있으면 중복으로 넣지 않는다
      const noDec = flag === "nodec";
      const title = noDec ? "FOMC 전략회의 (금리 결정 없음)" : (bank.key === "BOK" ? "한국은행 기준금리 결정" : bank.key + " 금리 결정");
      extra.push({
        id: "cb-" + bank.key.toLowerCase() + "-" + date.replace(/-/g, ""), title: title, country: bank.country, agency: bank.agency,
        at: date + "T00:00:00+09:00", dateOnly: true, major: !noDec, note: note, sourceName: bank.source, sourceUrl: null,
        src: "cb", virtual: true, cbKey: bank.key, ms: Date.parse(date + "T00:00:00+09:00"), dateKey: date,
      });
    });
  });
  (DATA.earnings || []).forEach(e => {
    if (!e || !e.date) return;
    const nm = e.name || e.symbol;
    extra.push({
      id: "earn-" + e.symbol + "-" + e.date,
      title: nm + " 실적 발표" + (e.estimate ? " (추정)" : ""),
      country: e.market === "KR" ? "한국" : "미국", agency: e.market === "KR" ? "국내 상장" : "미국 상장",
      at: e.date + "T00:00:00+09:00", dateOnly: true, major: false,
      note: e.estimate ? "발표일 추정" : "확정 일정",
      src: "earnings", virtual: true, symbol: e.symbol, est: !!e.estimate,
      ms: Date.parse(e.date + "T00:00:00+09:00"), dateKey: e.date,
    });
  });
  const events = base.concat(extra).map(ev => { ev.category = calCategoryOf(ev); ev.stars = calStarsOf(ev); return ev; }).sort((a, b) => a.ms - b.ms);
  calEventCache = { stamp: stamp, events: events };
  return events;
}

function calEventsList() {
  return calAllEvents().slice().sort((a, b) => new Date(a.at) - new Date(b.at));
}
function shortCalLabel(ev) {
  const t = String(ev.title || "");
  if (t.indexOf("FOMC 전략") >= 0) return "FOMC 전략회의";
  if (t.indexOf("FOMC 금리") >= 0) return "FOMC";
  if (t.indexOf("의사록") >= 0) return "FOMC 의사록";
  if (t.indexOf("ECB") >= 0) return "ECB";
  if (t.indexOf("BOJ") >= 0 || t.indexOf("일본은행") >= 0) return "BOJ";
  if (t.indexOf("소비자물가(CPI)") >= 0) return "미국 CPI";
  if (t.indexOf("고용보고서") >= 0) return "고용보고서";
  if (t.indexOf("JOLTS") >= 0) return "JOLTS";
  if (t.indexOf("PCE") >= 0) return "PCE";
  if (t.indexOf("GDP") >= 0) return "GDP";
  if (t.indexOf("기준금리") >= 0) return "금통위";
  if (t.indexOf("생산자물가") >= 0) return "한국 PPI";
  if (t.indexOf("소비자물가동향") >= 0) return "한국 CPI";
  if (t.indexOf("소비자동향") >= 0) return "소비심리";
  if (t.indexOf("기업경기") >= 0) return "기업경기";
  if (t.indexOf("산업활동") >= 0) return "산업활동";
  if (ev.src === "earnings") return String(t).replace(" 실적 발표 (추정)", "").replace(" 실적 발표", "") + " 실적";
  return t;
}
function calMonthList() {
  const out = [];
  calAllEvents().forEach(ev => {
    const k = ev.dateKey.slice(0, 7);
    if (out.indexOf(k) < 0) out.push(k);
  });
  return out.sort();
}
function calMatch(ev, ignoreCat) {
  const r = state.research;
  if (!ignoreCat) {
    const cat = CAL_CATS.some(c => c.key === r.calCat) ? r.calCat : "all";
    if (cat !== "all" && ev.category !== cat) return false;
  }
  if (r.calCountry !== "전체" && ev.country !== r.calCountry) return false;
  if (r.calMajor && !(ev.stars >= 2)) return false;
  const tokens = String(r.calQuery || "").trim().split(/\s+/).map(norm).filter(Boolean);
  if (!tokens.length) return true;
  const hay = norm([ev.title, ev.agency, ev.country, ev.sourceName, ev.note, shortCalLabel(ev), ev.major ? "주요" : "참고", ev.dateKey].join(" "));
  return tokens.every(t => hay.indexOf(t) >= 0 || (CAL_ALIASES[t] || []).some(a => hay.indexOf(norm(a)) >= 0));
}
function calMoveHtml(ev) {
  const move = ev.marketMove;
  if (!move) return "";
  const items = (move.items || []).map(it => '<span class="note">' + esc(it.label) + '</span> <b class="num ' + (it.tone === "up" ? "up" : it.tone === "down" ? "down" : "flat") + '">' + esc(it.text) + '</b>').join(" · ");
  return '<div class="cal-move"><p class="cal-move-items"><b class="cal-move-title">발표 전후 시장 움직임</b>' + items + '</p><p class="note">' + esc(move.basis || "") + ' · 같은 날 다른 요인으로도 움직일 수 있어요</p></div>';
}
function calCatLabel(key) { const c = CAL_CATS.filter(x => x.key === key)[0]; return c ? c.label : ""; }
function calRowFull(ev, showForecast, showMove) {
  const when = ev.dateOnly ? kstDate(ev.at) : kst(ev.at);
  return '<li class="cal-row"><span class="cal-date num">' + esc(when) + '</span>' +
    '<span class="badge ' + (ev.country === "한국" ? "badge-warn" : "badge-indigo") + '">' + esc(ev.country || "") + '</span>' +
    '<div class="cal-main"><div class="cal-title">' + esc(ev.title || "") +
    ' <span class="cal-cat-tag cat-' + esc(ev.category) + '">' + esc(calCatLabel(ev.category)) + '</span>' +
    ' <span class="cal-stars num" aria-label="중요도 별 ' + ev.stars + '개">' + calStarsTxt(ev.stars) + '</span>' +
    (ev.virtual ? ' <span class="badge badge-slate">공식 일정</span>' : "") +
    (ev.note ? ' <span class="note" style="font-weight:500">' + esc(ev.note) + '</span>' : '') + '</div>' +
    '<div class="cal-note">' + esc(ev.agency || "") + (ev.sourceUrl ? ' · <a class="cal-src" href="' + esc(ev.sourceUrl) + '" target="_blank" rel="noopener noreferrer">일정 출처 ↗</a>' : "") + (ev.sourceName && ev.virtual ? ' · ' + esc(ev.sourceName) : "") + '</div>' +
    (ev.actualText ? '<p class="cal-actual">실제값 <b>' + esc(ev.actualText) + '</b>' + (ev.prevText ? ' · 이전값 ' + esc(ev.prevText) : '') + (ev.actualSource ? ' · <span class="note">출처 ' + esc(ev.actualSource) + '</span>' : '') + '</p>' : '') +
    (showForecast ? '<p class="note">예상치 미제공 — 라이선스가 확인된 컨센서스 출처가 연결되지 않아 추정으로 채우지 않습니다</p>' : '') +
    ((showForecast || showMove) ? calMoveHtml(ev) : '') + '</div></li>';
}
function nextEventLineHtml() {
  const now = Date.now();
  let next = null;
  calEventsList().forEach(ev => {
    const t = new Date(ev.at).getTime();
    if (t > now && (!next || t < new Date(next.at).getTime())) next = ev;
  });
  if (!next) return "";
  const daysLeft = Math.ceil((new Date(next.at).getTime() - now) / 86400000);
  const label = daysLeft <= 0 ? "오늘" : ("D-" + daysLeft);
  return '<span class="num" style="font-weight:800;color:var(--brand)">다음 주요 발표까지 ' + label + '</span> · <span class="num">' + esc(kst(next.at)) + ' (한국시간)</span> · <b>' + esc(next.title) + '</b>' + (next.note ? ' <span class="note">' + esc(next.note) + '</span>' : '') + ' <span class="note">· ' + esc(next.country || "") + '</span>';
}

/* --- 25차: 캘린더 보기 상태·범위 --- */
function calViewKey() {
  const s = state.sub.calendar;
  if (s === "week" || s === "month" || s === "list" || s === "rates") return s;
  const v = state.research.calView;
  return v === "week" || v === "list" || v === "rates" ? v : "month";
}
function calWeekStart() {
  const r = state.research;
  if (!r.calWeek) r.calWeek = calWeekStartOf(kstKey(Date.now()));
  return calWeekStartOf(r.calWeek);
}
function calMonthKey() {
  const r = state.research;
  const months = calMonthList();
  const nowM = kstKey(Date.now()).slice(0, 7);
  if (!r.calMonth || months.indexOf(r.calMonth) < 0) r.calMonth = months.indexOf(nowM) >= 0 ? nowM : (months.length ? months[months.length - 1] : nowM);
  return r.calMonth;
}
function calWeekEvents() {
  const ws = calWeekStart(), we = calAddDays(ws, 6);
  return calAllEvents().filter(ev => calMatch(ev) && ev.dateKey >= ws && ev.dateKey <= we);
}
function calScopeEventsIgnoringCat() {
  const v = calViewKey();
  const all = calAllEvents().filter(ev => calMatch(ev, true));
  if (v === "week") { const ws = calWeekStart(), we = calAddDays(ws, 6); return all.filter(ev => ev.dateKey >= ws && ev.dateKey <= we); }
  if (v === "month" || v === "rates") { const mk = calMonthKey(); return all.filter(ev => ev.dateKey.slice(0, 7) === mk); }
  return all;
}

/* --- 25차: 캘린더 툴바 (보기 전환 · 카테고리 필터 · 국가·주요 필터 · 검색) --- */
function calToolbarHtml() {
  const r = state.research;
  const cat = CAL_CATS.some(c => c.key === r.calCat) ? r.calCat : "all";
  const scope = calScopeEventsIgnoringCat();
  const counts = { all: scope.length };
  CAL_CATS.forEach(c => { if (c.key !== "all") counts[c.key] = scope.filter(ev => ev.category === c.key).length; });
  // 26차: 보기 전환은 캘린더 메뉴의 서브탭(주간·월간·목록·금리 결정)이 담당한다 — 카드 안 중복 버튼은 뺐다.
  const catChips = '<div class="chip-row cal-cat-chips" role="group" aria-label="일정 카테고리 필터">' + CAL_CATS.map(c => '<button type="button" class="chip cal-cat-chip' + (c.key === "all" ? "" : " cat-" + c.key) + (cat === c.key ? " active" : "") + '" data-action="cal-cat" data-val="' + c.key + '" aria-pressed="' + (cat === c.key ? "true" : "false") + '">' + esc(c.label) + ' <b class="num">' + counts[c.key] + "</b></button>").join("") + "</div>";
  const countryChips = '<div class="chip-row cal-country-chips" role="group" aria-label="국가·중요도 필터">' +
    ["전체", "미국", "한국"].map(c => '<button type="button" class="chip' + (r.calCountry === c ? " active" : "") + '" data-action="cal-country" data-val="' + c + '">' + c + "</button>").join("") +
    '<button type="button" class="chip' + (r.calMajor ? " active" : "") + '" data-action="cal-major" aria-pressed="' + (r.calMajor ? "true" : "false") + '">주요만 보기</button></div>';
  return '<div class="cal-toolbar">' + catChips +
    '<div class="cal-toolbar-row"><div class="search-wrap"><input type="search" id="calendar-search" class="input" placeholder="일정 검색 (예: FOMC, CPI, 금통위, 소비자물가)" value="' + esc(r.calQuery) + '" aria-label="캘린더 일정 검색" autocomplete="off"></div>' + countryChips + "</div></div>";
}

/* --- 25차: 월간 달력 — 일~토 7열 · 오늘 강조 · 휴장일 빨간 표기 · 별점 · 카테고리 태그 + Keywords/MEMO/Check List --- */
function calChipHtml(ev) {
  return '<span class="cal-chip cat-' + esc(ev.category) + (ev.stars >= 3 ? " hot" : "") + '">' + esc(shortCalLabel(ev)) + (ev.stars >= 2 ? ' <span class="cal-chip-stars">' + calStarsTxt(ev.stars) + "</span>" : "") + "</span>";
}
function calMonthKeywords(mk) {
  const evs = calAllEvents().filter(ev => calMatch(ev) && ev.dateKey.slice(0, 7) === mk);
  const rules = [
    [/FOMC|연준/, "FOMC"], [/기준금리|금통위/, "한국은행 금통위"], [/ECB/, "ECB"], [/BOJ|일본은행/, "BOJ"],
    [/소비자물가\(CPI\)/, "미국 CPI"], [/한국 소비자물가동향/, "한국 CPI"], [/고용보고서/, "미국 고용보고서"],
    [/JOLTS/, "JOLTS"], [/PCE/, "PCE"], [/GDP/, "GDP"], [/생산자물가/, "한국 PPI"], [/실적 발표/, "실적 발표"],
  ];
  const out = [];
  rules.forEach(([re, label]) => { if (out.indexOf(label) < 0 && evs.some(ev => re.test(String(ev.title || "")))) out.push(label); });
  return out.slice(0, 6);
}
function calKeywordsHtml(mk) {
  const kws = calMonthKeywords(mk);
  return '<div class="cal-side-card calm-keywords"><div class="cal-side-head"><b>Keywords</b><span class="note">이달 핵심 키워드</span></div>' +
    (kws.length ? '<div class="calm-kw-wrap">' + kws.map(k => '<span class="calm-kw">' + esc(k) + "</span>").join("") + "</div>" : '<p class="note">이 달 일정에서 뽑은 키워드가 없습니다.</p>') + "</div>";
}
function calMemoCardHtml(mk) {
  const hs = CAL_HOLIDAYS.filter(h => h.date.slice(0, 7) === mk).slice().sort((a, b) => (a.date < b.date ? -1 : 1));
  const mm = Number(mk.split("-")[1]);
  return '<div class="cal-side-card calm-memo"><div class="cal-side-head"><b>MEMO</b><span class="note">' + mm + '월 한·미 증시 휴장일</span></div>' +
    (hs.length ? '<ul class="calm-memo-list">' + hs.map(h => '<li><b class="num">' + esc(calFmtMd(h.date)) + '</b> <span class="calm-hol-flag">' + esc(h.us && h.kr ? "한·미" : h.us ? "미국" : "한국") + "</span> " + esc(h.name) + "</li>").join("") + "</ul>" : '<p class="note">이 달은 한·미 증시 휴장일이 없습니다.</p>') +
    '<p class="note">공식 휴장일 기준: NYSE 공식 캘린더 · KRX(2027년 월력요항·거래소 규정)</p></div>';
}
function calNextChecklistHtml(mk) {
  const parts = mk.split("-"), y = Number(parts[0]), m = Number(parts[1]);
  const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
  const nk = ny + "-" + calPad2(nm);
  const items = [];
  calAllEvents().filter(ev => ev.dateKey.slice(0, 7) === nk && ev.category !== "earnings").forEach(ev => {
    if (ev.stars >= 2) items.push({ date: ev.dateKey, text: ev.title, cat: ev.category });
  });
  CAL_HOLIDAYS.filter(h => h.date.slice(0, 7) === nk).forEach(h => items.push({ date: h.date, text: calHolidayWho(h) + " 휴장 · " + h.name, cat: "holiday" }));
  items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const uniq = [], seen = {};
  items.forEach(it => { const k = it.date + "|" + it.text; if (!seen[k]) { seen[k] = 1; uniq.push(it); } });
  return '<div class="cal-side-card calm-check"><div class="cal-side-head"><b>Check List</b><span class="note">' + nm + "월 주요 일정</span></div>" +
    (uniq.length ? '<ul class="calm-check-list">' + uniq.slice(0, 10).map(it => '<li' + (it.cat === "holiday" ? ' class="hol"' : "") + '><span class="num calm-check-d">' + esc(calFmtMd(it.date)) + '</span> <span class="calm-check-t">' + esc(it.text) + "</span></li>").join("") + "</ul>" : '<p class="note">다음 달 주요 일정이 없습니다.</p>') + "</div>";
}
function calMonthTopCardHtml(mk, title) {
  const evs = calAllEvents().filter(ev => calMatch(ev) && ev.dateKey.slice(0, 7) === mk && ev.category !== "earnings");
  const top = evs.slice().sort((a, b) => (b.stars - a.stars) || (a.ms - b.ms)).slice(0, 6);
  return '<div class="cal-side-card calm-top wm-box"><div class="cal-side-head"><b>' + esc(title || "이달의 주요 일정") + '</b><span class="note num">' + esc(mk.replace("-", ".")) + '</span></div>' +
    (top.length ? '<ol class="calm-top-list">' + top.map(ev => '<li><button type="button" class="calm-top-btn" data-action="cal-open-day" data-key="' + ev.dateKey + '"><span class="cal-catdot cat-' + esc(ev.category) + '"></span><span class="calm-top-t">' + esc(ev.title) + '</span><span class="num calm-top-d">' + esc(calFmtMd(ev.dateKey)) + '</span><span class="calw-stars num">' + calStarsTxt(ev.stars) + "</span></button></li>").join("") + "</ol>" : '<p class="note">이 달에는 표시할 주요 일정이 없습니다.</p>') + "</div>";
}
function calDayPanelHtml(key) {
  const evs = calAllEvents().filter(ev => calMatch(ev) && ev.dateKey === key).slice().sort((a, b) => (b.stars - a.stars) || (a.ms - b.ms));
  const hols = calHolidaysOn(key);
  const p = key.split("-");
  const todayKey = kstKey(Date.now());
  return '<div class="cal-day-panel"><p class="cal-day-head num">' + Number(p[1]) + "월 " + Number(p[2]) + "일" + (key === todayKey ? " (오늘)" : "") + ' <span class="note">일정 ' + evs.length + '건</span></p>' +
    (hols.length ? '<p class="cal-hol-note">🚫 ' + esc(hols.map(h => calHolidayWho(h) + " 증시 휴장 · " + h.name).join(" / ")) + "</p>" : "") +
    (evs.length ? '<ul class="cal-list">' + evs.map(ev => calRowFull(ev, true)).join("") + "</ul>" : '<p class="note" style="padding:0 14px">이 날은 표시할 일정이 없습니다.</p>') + "</div>";
}
function calMonthHtml() {
  const r = state.research;
  const mk = calMonthKey();
  const months = calMonthList();
  const parts = mk.split("-"), year = Number(parts[0]), month = Number(parts[1]);
  const filtered = calAllEvents().filter(ev => calMatch(ev));
  const monthEvs = filtered.filter(ev => ev.dateKey.slice(0, 7) === mk);
  const byDay = {};
  monthEvs.forEach(ev => { (byDay[ev.dateKey] = byDay[ev.dateKey] || []).push(ev); });
  Object.keys(byDay).forEach(k => byDay[k].sort((a, b) => (b.stars - a.stars) || (a.ms - b.ms)));
  const todayKey = kstKey(Date.now());
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells = [];
  for (let i = 0; i < first; i++) cells.push('<span class="cal-blank" aria-hidden="true"></span>');
  for (let d = 1; d <= days; d++) {
    const key = mk + "-" + calPad2(d);
    const evs = byDay[key] || [];
    const hols = calHolidaysOn(key);
    const isHol = hols.length > 0;
    const chips = evs.slice(0, 2).map(calChipHtml).join("");
    cells.push('<button type="button" class="cal-day' + (key === todayKey ? " today" : "") + (key === r.calSelected ? " selected" : "") + (isHol ? " holiday" : "") + '" data-action="cal-day" data-key="' + key + '" aria-label="' + esc(month + "월 " + d + "일 일정 " + evs.length + "건" + (isHol ? " · " + hols.map(calHolidayWho).join("·") + " 증시 휴장" : "")) + '">' +
      '<span class="cal-dtop"><span class="cal-dnum">' + d + "</span>" + (isHol ? '<span class="cal-hol-tag" title="' + esc(hols.map(h => calHolidayWho(h) + " 증시 휴장 · " + h.name).join(" / ")) + '">휴장</span>' : "") + "</span>" +
      chips + (evs.length > 2 ? '<span class="cal-more">+' + (evs.length - 2) + "건</span>" : "") + "</button>");
  }
  const nav = '<div class="cal-head calm-nav">' +
    '<button type="button" class="cal-nav" data-action="cal-move" data-val="-1" aria-label="이전 달 보기">‹</button>' +
    '<label class="sr-only" for="cal-month-select">달력 월 선택</label><select id="cal-month-select" class="input cal-month-select">' +
    months.map(m => { const p = m.split("-"); return '<option value="' + esc(m) + '"' + (m === mk ? " selected" : "") + ">" + p[0] + "년 " + Number(p[1]) + "월</option>"; }).join("") + "</select>" +
    '<button type="button" class="cal-nav" data-action="cal-move" data-val="1" aria-label="다음 달 보기">›</button>' +
    '<button type="button" class="btn btn-xs" data-action="cal-today">오늘</button>' +
    '<span class="num note" id="cal-month-count">이 달 ' + monthEvs.length + "건</span></div>";
  const detail = r.calSelected ? calDayPanelHtml(r.calSelected) : "";
  const side = calKeywordsHtml(mk) + calMonthTopCardHtml(mk, "이달의 주요 일정") + calMemoCardHtml(mk) + calNextChecklistHtml(mk);
  return '<div class="calm-layout wm-box"><div class="calm-main">' + nav +
    '<div class="calm-gridwrap"><div class="cal-week" aria-hidden="true"><span class="sun">일</span><span>월</span><span>화</span><span>수</span><span>목</span><span>금</span><span class="sat">토</span></div>' +
    '<div class="cal-grid" id="cal-grid">' + cells.join("") + "</div></div>" + detail +
    '<div class="cal-next" id="cal-next">' + nextEventLineHtml() + "</div></div>" +
    '<aside class="calm-side">' + side + "</aside></div>";
}

/* --- 25차: 주간 보드 — 월~일 7일 카드 · Weekly Focus TOP 3 · 이달의 주요 일정 --- */
function calWeekBoardHtml() {
  const ws = calWeekStart(), we = calAddDays(ws, 6);
  const weekEvs = calWeekEvents();
  const todayKey = kstKey(Date.now());
  const focus = weekEvs.filter(ev => ev.category !== "earnings").slice().sort((a, b) => (b.stars - a.stars) || (a.ms - b.ms)).slice(0, 3);
  const focusHtml = '<div class="calw-card calw-focus wm-box" aria-label="Weekly Focus TOP 3"><div class="calw-card-head"><b>Weekly Focus</b><span class="note">이번 주 중요도 TOP 3</span></div>' +
    (focus.length ? '<ol class="calw-focus-list">' + focus.map((ev, i) => '<li><span class="calw-rank num">' + (i + 1) + '</span><div class="calw-fop-main"><button type="button" class="calw-fop-title" data-action="cal-open-day" data-key="' + ev.dateKey + '">' + esc(ev.title) + '</button>' +
      '<div class="calw-fop-meta"><span class="cal-cat-tag cat-' + esc(ev.category) + '">' + esc(calCatLabel(ev.category)) + '</span> <span class="calw-stars num">' + calStarsTxt(ev.stars) + '</span> <span class="num note">' + esc(calFmtMd(ev.dateKey)) + (!ev.dateOnly ? " " + esc(kst(ev.at).split(" ")[1] || "") : "") + " · " + esc(ev.country || "") + "</span></div></div></li>").join("") + "</ol>" : '<p class="note">이번 주에는 표시할 주요 일정이 없습니다.</p>') + "</div>";
  const days = [];
  for (let i = 0; i < 7; i++) {
    const key = calAddDays(ws, i);
    const dow = new Date(calDayMs(key)).getUTCDay();
    const evs = weekEvs.filter(ev => ev.dateKey === key).sort((a, b) => (b.stars - a.stars) || (a.ms - b.ms));
    const hols = calHolidaysOn(key);
    const isToday = key === todayKey;
    const items = evs.map(ev => '<button type="button" class="calw-ev cat-' + esc(ev.category) + '" data-action="cal-open-day" data-key="' + key + '">' +
      '<span class="calw-ev-top"><span class="cal-catdot cat-' + esc(ev.category) + '"></span><b>' + esc(ev.title) + '</b> <span class="num calw-stars">' + calStarsTxt(ev.stars) + "</span></span>" +
      '<span class="calw-ev-meta">' + esc(ev.country || "") + (ev.agency ? " · " + esc(ev.agency) : "") + (!ev.dateOnly ? " · " + esc(kst(ev.at)) : "") + (ev.note ? " · " + esc(ev.note) : "") + "</span></button>").join("");
    days.push('<div class="calw-day' + (isToday ? " today" : "") + (hols.length ? " holiday" : "") + (dow === 6 ? " sat" : dow === 0 ? " sun" : "") + '" role="listitem">' +
      '<div class="calw-day-head"><span class="calw-dow">' + CAL_DOW_KO[dow] + '</span><span class="calw-date num">' + esc(calFmtMd(key)) + "</span>" + (isToday ? '<span class="calw-today-tag">오늘</span>' : "") + "</div>" +
      (hols.length ? '<div class="calw-hol">🚫 ' + esc(hols.map(h => calHolidayWho(h) + " 증시 휴장 · " + h.name).join(" / ")) + "</div>" : "") +
      (items ? '<div class="calw-evs">' + items + "</div>" : (hols.length ? "" : '<div class="calw-empty note">일정 없음</div>')) + "</div>");
  }
  const mk = we.slice(0, 7);
  const nav = '<div class="cal-head calw-nav">' +
    '<button type="button" class="cal-nav" data-action="cal-week-move" data-val="-1" aria-label="이전 주 보기">‹</button>' +
    '<b class="calw-range num">' + esc(calFmtLong(ws) + " ~ " + calFmtLong(we)) + "</b>" +
    '<button type="button" class="cal-nav" data-action="cal-week-move" data-val="1" aria-label="다음 주 보기">›</button>' +
    '<button type="button" class="btn btn-xs" data-action="cal-today">이번 주</button>' +
    '<span class="num note">이번 주 일정 ' + weekEvs.length + "건</span></div>";
  return '<div class="calw-layout wm-box">' + nav +
    '<div class="calw-grid-wrap"><div class="calw-side">' + focusHtml + calMonthTopCardHtml(mk, "이달의 주요 일정") + "</div>" +
    '<div class="calw-days" role="list" aria-label="월~일 주간 일정">' + days.join("") + "</div></div>" +
    '<div class="cal-next" id="cal-next">' + nextEventLineHtml() + "</div></div>";
}
function calWeekBoardInto() { const body = $("#cal-body"); if (body && DATA) body.innerHTML = calWeekBoardHtml(); }

/* --- 25차: 2027년 주요 중앙은행 금리 결정 일정표 (FOMC · ECB · 금통위 · BOJ) --- */
function calNextMeetingOf(bank, todayKey) {
  const list = bank.dates.filter(d => d[2] !== "nodec").map(d => d[0]).sort();
  return list.filter(d => d >= todayKey)[0] || null;
}
function calRatesHtml() {
  const todayKey = kstKey(Date.now());
  const nowMs = calDayMs(todayKey);
  const nexts = {};
  CAL_CB_BANKS.forEach(b => { nexts[b.key] = calNextMeetingOf(b, todayKey); });
  const head = '<tr><th scope="col">월</th>' + CAL_CB_BANKS.map(b => '<th scope="col">' + esc(b.label) + ' <span class="calr-hsub">' + esc(b.sub) + "</span></th>").join("") + "</tr>";
  const rows = [];
  for (let m = 1; m <= 12; m++) {
    const mm = calPad2(m);
    rows.push('<tr><th scope="row" class="calr-month">' + m + "월</th>" + CAL_CB_BANKS.map(b => {
      const hits = b.dates.filter(d => d[0].slice(5, 7) === mm);
      if (!hits.length) return '<td class="calr-none">—</td>';
      return "<td>" + hits.map(d => {
        const date = d[0], note = d[1], flag = d[2] || "";
        const nodec = flag === "nodec";
        const past = date < todayKey;
        const isNext = !nodec && nexts[b.key] === date;
        const dday = isNext ? Math.max(0, Math.round((calDayMs(date) - nowMs) / 86400000)) : null;
        return '<button type="button" class="calr-item' + (past ? " past" : "") + (isNext ? " next" : "") + (nodec ? " nodec" : "") + '" data-action="cal-open-month" data-key="' + date.slice(0, 7) + '" aria-label="' + esc(b.name + " " + date + " · " + note) + '">' +
          '<span class="calr-date num">' + Number(date.slice(5, 7)) + "/" + Number(date.slice(8, 10)) + "</span>" +
          (isNext ? '<span class="calr-dday num">D-' + dday + "</span>" : "") +
          (nodec ? '<span class="calr-tag">전략회의</span>' : (/점도표/.test(note) ? '<span class="calr-tag">점도표</span>' : "")) + "</button>";
      }).join("") + "</td>";
    }).join("") + "</tr>");
  }
  const cards = CAL_CB_BANKS.map(b => {
    const n = nexts[b.key];
    const dday = n ? Math.max(0, Math.round((calDayMs(n) - nowMs) / 86400000)) : null;
    return '<div class="calr-card"><b>' + esc(b.label) + ' <span class="note">' + esc(b.name) + '</span></b><span class="calr-card-next num">' + (n ? "다음 회의 " + esc(calFmtMd(n)) + ' <span class="calr-dday">D-' + dday + "</span>" : "예정된 회의 없음") + "</span></div>";
  }).join("");
  return '<div class="calr-wrap wm-box" aria-label="2027년 주요 중앙은행 금리 결정 일정표">' +
    '<div class="calr-head"><h3 class="calr-title">🏦 2027년 주요 중앙은행 금리 결정 일정표</h3><p class="card-sub">공식 발표로 확인한 2027년 회의 일정 — 결정일(회의 마지막 날) 기준 · 지난 날짜는 흐리게 · 다음 예정 회의는 D-day 강조 · 날짜를 누르면 월간 달력으로 이동합니다.</p></div>' +
    '<div class="calr-cards">' + cards + "</div>" +
    '<div class="calr-tablewrap"><table class="tbl calr-table"><thead>' + head + "</thead><tbody>" + rows.join("") + "</tbody></table></div>" +
    '<p class="note calr-foot">출처: 미국 연준(federalreserve.gov) FOMC 회의 일정 · ECB 통화정책회의 일정 · 한국은행 통화정책방향 결정회의 일정 · 일본은행 금융정책결정회의 일정(2027년). 미국 FOMC는 미국 현지 결정일 기준이라 한국시간으로는 다음 날 새벽일 수 있습니다. FOMC 10월 회의는 전략 논의 전용으로 금리 결정이 없습니다. 공식 발표로 확인하지 못한 일정은 넣지 않았습니다.</p>' +
    "</div>";
}

function renderCalendarGrid() {
  // 25차: 월간 달력 뷰 (하위 호환 이름)
  const body = $("#cal-body");
  if (body && DATA) body.innerHTML = calMonthHtml();
}
function renderCalendarList() {
  const list = $("#cal-list"), line = $("#cal-result-line");
  if (!list || !DATA) return;
  const r = state.research;
  const filtered = calAllEvents().filter(ev => calMatch(ev));
  const searching = String(r.calQuery || "").trim().length > 0;
  if (line) line.textContent = searching ? "검색 결과 " + filtered.length + "건" : "";
  if (searching) {
    const results = filtered.slice().reverse();
    list.innerHTML = results.length
      ? '<h3 class="sub-head">검색 결과 <span class="note num">' + results.length + '건 · 최신 날짜 먼저</span></h3><ul class="cal-list">' + results.slice(0, 60).map(ev => calRowFull(ev)).join("") + "</ul>"
      : '<div class="empty-state"><b>검색 결과가 없습니다</b>다른 검색어를 입력해 보세요.</div>';
    return;
  }
  const now = Date.now();
  const recent = filtered.filter(ev => { const t = new Date(ev.at).getTime(); return ev.major && t <= now && t >= now - 72 * 3600000; }).reverse();
  const upcoming = filtered.filter(ev => { const t = new Date(ev.at).getTime(); return t > now - 2 * 3600000 && recent.indexOf(ev) < 0; }).slice(0, 30);
  const html = (recent.length ? '<h3 class="sub-head">최근 발표 결과</h3><ul class="cal-list">' + recent.map(ev => calRowFull(ev, false, true)).join("") + "</ul>" : "") +
    (upcoming.length ? '<h3 class="sub-head">예정 일정</h3><ul class="cal-list">' + upcoming.map(ev => calRowFull(ev)).join("") + "</ul>" : "");
  list.innerHTML = html || '<div class="empty-state"><b>표시할 일정이 없습니다</b>검색어·필터를 바꿔 보세요.</div>';
}
function renderCalChips() {
  // 25차: 칩 상태는 renderCalendar()가 툴바를 통째로 다시 그리며 맞춘다 (하위 호환용 이름)
  const root = $("#cal-root");
  if (root && DATA) renderCalendar();
}
function renderCalBody() {
  const body = $("#cal-body");
  if (!body || !DATA) return;
  const view = calViewKey();
  if (view === "week") body.innerHTML = calWeekBoardHtml();
  else if (view === "rates") body.innerHTML = calRatesHtml();
  else if (view === "month") renderCalendarGrid();
  else {
    body.innerHTML = '<p class="num result-text" id="cal-result-line" aria-live="polite"></p><div id="cal-list"></div>';
    renderCalendarList();
  }
}
function renderCalendar() {
  const root = $("#cal-root");
  if (!root || !DATA) return;
  const cmeta = DATA.calendar_meta || {};
  root.innerHTML = calToolbarHtml() + '<div id="cal-body"></div>' +
    '<details class="cal-guide"><summary><span class="num">' + esc(cmeta.guideTitle || "예상치 미제공 · 자세히") + '</span> <span style="color:var(--brand)">? 자세히</span></summary><p>' + esc(cmeta.guideBody || "") + "</p></details>" +
    '<h3 class="sub-head">📈 실적 발표 일정 <span class="note">추적 종목 ' + ((DATA.earnings || []).length) + '개</span></h3><div id="earnings-list"></div>' +
    '<p class="note mt-12">연준·BLS·BEA·한국은행·국가데이터처·ECB·일본은행 공식 일정만 한국시간(KST)으로 바꿔 표시합니다. 일정은 기관 사정에 따라 바뀔 수 있습니다.' + (cmeta.lastAutoUpdate ? " · 캘린더 보강 " + esc(kstFull(cmeta.lastAutoUpdate)) : "") + "</p>";
  renderCalBody();
  renderEarningsList();
}
function moveCalMonth(delta) {
  const months = calMonthList();
  let idx = months.indexOf(calMonthKey());
  if (idx < 0) idx = months.length - 1;
  const next = months[Math.max(0, Math.min(months.length - 1, idx + delta))];
  if (!next) return;
  state.research.calMonth = next;
  state.research.calSelected = "";
}
function earningsRowHtml(e) {
  const it = BY_SYMBOL[e.symbol];
  const bits = [];
  if (isNum(e.epsAverage)) bits.push("EPS 컨센 " + e.epsAverage.toFixed(2));
  if (isNum(e.revenueAverage)) bits.push("매출 컨센 " + finCompact(e.revenueAverage, it ? it.currency : "USD"));
  return '<li class="cal-row"><span class="cal-date num">' + esc(e.date ? e.date.slice(5).replace("-", "/") : "—") + '</span>' +
    '<span class="badge ' + (e.market === "KR" ? "badge-warn" : "badge-indigo") + '">' + (e.market === "KR" ? "국내" : "미국") + '</span>' +
    '<div class="cal-main"><button type="button" class="link-btn cal-title" data-action="open-detail" data-sym="' + esc(e.symbol) + '">' + esc(e.name || e.symbol) + ' <span class="t-sym">' + esc(displaySym(e.symbol)) + '</span></button>' +
    '<div class="cal-note">' + esc(bits.join(" · ") || (e.estimate ? "발표일 추정" : "확정 일정")) + (e.estimate ? " · 추정" : "") + '</div></div></li>';
}
function renderEarningsList() {
  const el = $("#earnings-list");
  if (!el) return;
  const items = (DATA.earnings || []).filter(e => e && e.date);
  const today = kstKey(Date.now());
  const upcoming = items.filter(e => e.date >= today).slice(0, 12);
  const past = items.filter(e => e.date < today).slice(-6).reverse();
  if (!upcoming.length && !past.length) {
    el.innerHTML = '<div class="empty-state"><b>실적 발표 일정이 없습니다</b>추적 종목의 다음 실적 발표일을 수집하지 못했습니다.</div>';
    return;
  }
  el.innerHTML = (upcoming.length ? '<ul class="cal-list">' + upcoming.map(earningsRowHtml).join("") + '</ul>' : "") +
    (past.length ? '<p class="note mt-8">최근 발표(지난 일정)</p><ul class="cal-list">' + past.map(earningsRowHtml).join("") + '</ul>' : "") +
    '<p class="note mt-8">' + esc((DATA.earnings_meta || {}).source || "Yahoo Finance 실적 발표일") + ' · 발표일·예상치는 회사 사정에 따라 바뀔 수 있습니다. 행을 누르면 종목 상세(재무분석)가 열립니다.</p>';
}

function renderResearch() {
  const el = $("#tab-research");
  if (!el || !DATA) return;
  archiveMonths = ((DATA.archive || {}).months || []).slice().sort((a, b) => (a.month < b.month ? -1 : 1));
  const r = state.research;
  if (!r.archiveMonth) r.archiveMonth = archiveMonths.length ? archiveMonths[archiveMonths.length - 1].month : "";
  const cov = (DATA.archive || {}).coverage || {};
  const meta = DATA.news_meta || {};
  const rmeta = DATA.reports_meta || {};
  const cmeta = DATA.calendar_meta || {};
  const guideTitle = cmeta.guideTitle || "예상치 미제공 · 자세히";
  const guideBody = cmeta.guideBody || "";
  const covText = cov.rangeStart
    ? "아카이브 " + cov.rangeStart + "~" + (cov.rangeEnd || "") + " 전체 " + (cov.totalMonths || archiveMonths.length) + "개월 중 " + (cov.filledMonths || archiveMonths.length) + "개월 수록 · 총 " + (cov.totalItems || 0) + "건 (투자 대가 " + (cov.totalGuruItems || 0) + "건)"
    : (DATA.archive ? DATA.archive.note : "");
  const sub = ensureSub("research");
  const subDesc = sub === "reports" ? "산업·섹터별 증권사·언론 리포트를 모아 보고, 증권사 리포트 원문 바로가기까지 확인합니다."
    : sub === "news" ? "최신 헤드라인과 2024년 1월~ 아카이브를 카테고리 칩·검색으로 찾아봅니다."
    : "SEC EDGAR 13F 공시 기준 대가들의 분기 포트폴리오를 봅니다.";
  el.innerHTML =
    '<div class="page-head"><div><h1 class="page-title">' + esc(subLabel("research", sub)) + '</h1>' +
    '<p class="page-sub">' + esc(subDesc) + '</p></div></div>' +
    subBarHtml("research") +
    subOpen("research", "reports") +
    '<section class="card card-pad" id="research-reports" aria-label="산업·기업 리포트"><div class="card-head"><div><h2 class="card-title">🏭 산업 · 기업 리포트 <span class="badge badge-slate num">' + (DATA.reports || []).length + '건</span></h2>' +
    '<p class="card-sub">' + esc(rmeta.source || "Google News RSS (산업·섹터별 검색)") + (rmeta.fetchedAtLabel ? ' · 수집 ' + esc(rmeta.fetchedAtLabel) : '') + ' · 섹터 칩으로 골라 보고, 아래 바로가기로 증권사 리포트 원문을 확인하세요.</p></div></div>' +
    '<div id="research-reports-body">' + reportsBodyHtml() + '</div></section>' +
    "</div>" +

    subOpen("research", "news") +
    '<section class="card card-pad" id="research-news" aria-label="전체 뉴스·구루 동향"><div class="card-head"><div><h2 class="card-title">🗞️ 전체 뉴스 &amp; 구루 · 기관 동향 <span class="badge badge-slate num">' + (DATA.news || []).length + '건</span></h2>' +
    '<p class="card-sub">최신 헤드라인 ' + (DATA.news || []).length + '건과 2024년 1월~ 아카이브 · 카테고리 칩과 검색(제목·출처·대가 이름)을 지원합니다. · ' + esc(meta.source || "Google News RSS") + (meta.fetchedAtLabel ? ' · ' + esc(meta.fetchedAtLabel) : '') + '</p></div></div>' +
    '<div class="news-toolbar"><div class="search-wrap"><input type="search" id="news-search" class="input" placeholder="뉴스 검색 (예: 반도체, 버핏, CPI, 관세)" value="' + esc(r.newsQuery) + '" aria-label="뉴스 검색" autocomplete="off"></div>' +
    '<button type="button" class="btn btn-xs" id="news-search-clear" data-action="news-clear" aria-label="뉴스 검색어 지우기" hidden>✕ 검색 지우기</button>' +
    '<div class="seg seg-sm" role="tablist" aria-label="뉴스 보기 방식"><button type="button" class="' + (r.newsMode === "latest" ? "active" : "") + '" data-action="news-mode" data-val="latest">최신 뉴스</button><button type="button" class="' + (r.newsMode === "archive" ? "active" : "") + '" data-action="news-mode" data-val="archive">아카이브 2024.01~</button></div></div>' +
    '<div class="chip-row" id="news-cats" role="group" aria-label="뉴스 카테고리"></div>' +
    '<div id="news-archive-controls" class="cal-head" hidden><button type="button" class="cal-nav" data-action="archive-move" data-val="-1" aria-label="이전 달 아카이브 보기">‹</button>' +
    '<label class="sr-only" for="archive-month-select">아카이브 월 선택</label><select id="archive-month-select" class="input cal-month-select"></select>' +
    '<button type="button" class="cal-nav" data-action="archive-move" data-val="1" aria-label="다음 달 아카이브 보기">›</button></div>' +
    '<p class="num result-text" id="news-result-line" aria-live="polite"></p>' +
    '<div id="news-list"></div>' +
    '<p class="note mt-12">' + esc(covText) + '</p></section>' +
    "</div>" +

    subOpen("research", "gurus") + gurusCardHtml() + "</div>";
  renderNewsChips();
  renderArchiveControls();
  renderNewsList();
}

/* --- 26차: 📅 캘린더 탭 — 리서치에서 분리된 일정 전용 메뉴 (4개 보기: 주간·월간·목록·금리 결정) --- */
function renderCalendarTab() {
  const el = $("#tab-calendar");
  if (!el || !DATA) return;
  const sub = ensureSub("calendar");
  state.research.calView = sub; // 캘린더 보기 상태를 탭과 동기화 (기존 calViewKey 로직 호환)
  const desc = sub === "week" ? "이번 주 월~일 경제 일정을 하루별 카드로 보고, Weekly Focus TOP 3를 먼저 챙깁니다."
    : sub === "list" ? "전체 경제 일정을 날짜순 목록으로 검색·필터해서 봅니다."
    : sub === "rates" ? "2027년 주요 중앙은행(FOMC·ECB·금통위·BOJ) 금리 결정일을 한 표에 모았습니다."
    : "한 달 경제 일정을 달력으로 보고, Keywords·MEMO·Check List로 챙길 일을 정리합니다.";
  el.innerHTML =
    '<div class="page-head"><div><h1 class="page-title">' + esc(subLabel("calendar", sub)) + '</h1>' +
    '<p class="page-sub">' + esc(desc) + '</p></div></div>' +
    subBarHtml("calendar") +
    '<section class="card card-pad wm-box" id="research-calendar" aria-label="경제·실적 캘린더"><div class="card-head"><div><h2 class="card-title">📅 경제 · 실적 캘린더 <span class="badge badge-slate num">' + (DATA.calendar || []).length + '건</span></h2>' +
    '<p class="card-sub">한국 시간(KST) 기준 · 주간 보드 · 월간 달력 · 전체 일정 목록 · 2027 금리 결정 일정표. 공식 발표 일정 ' + (DATA.calendar || []).length + '건에 추적 종목 실적 발표일과 2027년 주요 중앙은행 금리 결정일을 함께 봅니다.</p></div></div>' +
    '<div id="cal-root"></div></section>';
  renderCalendar();
}

/* ==========================================================================
   ⑦ 준실시간 보강 — LIVE 보조 피드 · 경과 시간 · 자동 폴링 · ? 안내
   ========================================================================== */
function fetchJsonTimeout(url, ms) {
  return new Promise((resolve, reject) => {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      if (ctrl) { try { ctrl.abort(); } catch (e) {} }
      reject(new Error("timeout"));
    }, ms || LIVE_TIMEOUT_MS);
    const opts = { cache: "no-store", mode: "cors" };
    if (ctrl) opts.signal = ctrl.signal;
    fetch(url, opts).then(r => {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(j => {
      if (settled) return;
      settled = true; clearTimeout(timer); resolve(j);
    }).catch(e => {
      if (settled) return;
      settled = true; clearTimeout(timer); reject(e);
    });
  });
}

function loadLiveFx() {
  if (Date.now() < (live.fxRetryAt || 0)) return Promise.resolve();
  return fetchJsonTimeout(LIVE_FX_URL, LIVE_TIMEOUT_MS).then(j => {
    const v = j && j.rates ? Number(j.rates.KRW) : NaN;
    if (isFinite(v) && v > 0) {
      live.fx = Math.round(v * 100) / 100;
      live.fxAt = new Date();
      live.fxAsOf = isFinite(Number(j.time_last_update_unix)) ? new Date(Number(j.time_last_update_unix) * 1000) : null;
      live.loadedAt = new Date();
      live.fxRetryAt = 0;
    } else {
      live.fxRetryAt = Date.now() + LIVE_BACKOFF_MS;
    }
  }).catch(() => { live.fxRetryAt = Date.now() + LIVE_BACKOFF_MS; });
}

function applyCryptoQuotes(btcUsd, btcChg, ethUsd, ethChg, asOf, source) {
  let got = false;
  if (isFinite(btcUsd) && btcUsd > 0) { live.btc = { usd: btcUsd, chg: isFinite(btcChg) ? btcChg : null }; got = true; }
  if (isFinite(ethUsd) && ethUsd > 0) { live.eth = { usd: ethUsd, chg: isFinite(ethChg) ? ethChg : null }; got = true; }
  if (got) {
    live.cryptoAt = new Date();
    live.cryptoAsOf = asOf || new Date();
    live.cryptoSource = source;
    live.loadedAt = new Date();
    live.cryptoRetryAt = 0;
  }
  return got;
}

function loadLiveCrypto() {
  if (Date.now() < (live.cryptoRetryAt || 0)) return Promise.resolve();
  // 1순위: CoinGecko — BTC·ETH 가격 + 24시간 변동률 + 마지막 갱신 시각을 요청 1번으로 받는다.
  // (분당 호출 한도가 짧아서 한도에 걸려도 1분 안에 풀린다. 2분 간격 + 실패 시 5분 백오프로 한도를 지킨다.)
  const cgJob = fetchJsonTimeout(LIVE_CRYPTO_URL, LIVE_TIMEOUT_MS).then(j => {
    const b = j && j.bitcoin, e = j && j.ethereum;
    const ts = (b && Number(b.last_updated_at)) || (e && Number(e.last_updated_at)) || null;
    const ok = applyCryptoQuotes(
      b ? Number(b.usd) : NaN, b ? Number(b.usd_24h_change) : NaN,
      e ? Number(e.usd) : NaN, e ? Number(e.usd_24h_change) : NaN,
      ts ? new Date(ts * 1000) : new Date(), "CoinGecko");
    if (!ok) throw new Error("empty coingecko");
  });
  return cgJob.catch(() =>
    // 2순위 예비 피드: CoinPaprika — CORS 허용 무료 API. BTC·ETH 각각 시세 + 24시간 변동률 + 기준시각(last_updated).
    // (시간당 호출 한도가 있어(402/429) 예비로만 쓴다.) 둘 다 실패하면 5분간 재시도하지 않고
    // 직전 라이브 값 또는 market_data.json 저장값을 유지한다(콘솔 오류·레이트리밋 완화).
    Promise.all(CRYPTO_PRIMARY_URLS.map(u => fetchJsonTimeout(u, LIVE_TIMEOUT_MS).catch(() => null))).then(arr => {
      const [bj, ej] = arr;
      const q = x => (x && x.quotes && x.quotes.USD) ? x.quotes.USD : null;
      const bq = q(bj), eq = q(ej);
      const ok = applyCryptoQuotes(
        bq ? Number(bq.price) : NaN, bq ? Number(bq.percent_change_24h) : NaN,
        eq ? Number(eq.price) : NaN, eq ? Number(eq.percent_change_24h) : NaN,
        (bj && bj.last_updated) ? new Date(bj.last_updated) : new Date(), "CoinPaprika");
      if (!ok) live.cryptoRetryAt = Date.now() + LIVE_BACKOFF_MS;
    })
  );
}

function loadLiveFeeds() {
  // 오프라인(브라우저가 offline)이면 요청 자체를 하지 않아 콘솔 오류 없이 저장값을 유지한다.
  if (typeof navigator !== "undefined" && navigator.onLine === false) { renderLiveStrip(); return Promise.resolve(); }
  const jobs = [];
  if (Date.now() >= (live.fxRetryAt || 0)) jobs.push(loadLiveFx());
  if (Date.now() >= (live.cryptoRetryAt || 0)) jobs.push(loadLiveCrypto());
  if (!jobs.length) { renderLiveStrip(); return Promise.resolve(); }
  return Promise.all(jobs).then(() => { renderLiveStrip(); });
}

function nowClockKst() {
  try {
    return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date());
  } catch (e) { return ""; }
}
function liveBadgeHtml(isLive) {
  return isLive ? '<span class="live-badge">LIVE</span>' : '<span class="live-badge static">저장값</span>';
}
function liveDailyBadgeHtml() {
  // open.er-api.com 은 하루 한 번(00:00 UTC = 09:00 KST) 고시되는 일간 기준환율 — LIVE 로 표기하지 않는다.
  return '<span class="live-badge daily" title="일간 기준환율 · 매일 09시경 고시">일간</span>';
}
function renderLiveStrip() {
  const box = $("#live-strip");
  if (!box || !DATA) return;
  const fxInd = IND("usdkrw");
  const btcStatic = macroSeriesValue("btc");
  const items = [];
  const staticTitle = "market_data.json 저장값 · 기준 " + kstFull(DATA.updated_at);
  if (live.fx != null) {
    const fxAsOfTxt = live.fxAsOf ? kstFull(live.fxAsOf.toISOString()) : "—";
    items.push('<span class="live-item" data-live="fx" title="open.er-api.com 일간 기준환율 · ' + esc(fxAsOfTxt) + ' 고시 (매일 09시경 갱신)"><span class="live-label">USD/KRW</span><b class="num">' + fmtNum(live.fx, 1) + "원</b>" + liveDailyBadgeHtml() + "</span>");
  } else if (fxInd && isNum(fxInd.value)) {
    items.push('<span class="live-item" data-live="fx" title="' + esc(staticTitle) + '"><span class="live-label">USD/KRW</span><b class="num">' + esc(fxInd.display || fmtNum(fxInd.value, 0) + "원") + "</b>" + liveBadgeHtml(false) + "</span>");
  }
  function cryptoItem(label, key, liveVal, staticVal, staticDisplay) {
    if (liveVal && isNum(liveVal.usd)) {
      const chg = isNum(liveVal.chg) ? ' <small class="num ' + pctCls(liveVal.chg) + '">' + fmtPct(liveVal.chg, 1) + "</small>" : "";
      const src = (live.cryptoSource || "실시간") + (live.cryptoAsOf ? " · " + kstFull(live.cryptoAsOf.toISOString()) : "");
      return '<span class="live-item" data-live="' + key + '" title="' + esc(src + " 기준 · 2분마다 자동 조회 · 지연될 수 있음") + '"><span class="live-label">' + label + '</span><b class="num">$' + fmtNum(liveVal.usd, liveVal.usd >= 1000 ? 0 : 1) + "</b>" + chg + liveBadgeHtml(true) + "</span>";
    }
    if (staticVal != null) {
      return '<span class="live-item" data-live="' + key + '" title="' + esc(staticTitle) + '"><span class="live-label">' + label + '</span><b class="num">' + esc(staticDisplay) + "</b>" + liveBadgeHtml(false) + "</span>";
    }
    return "";
  }
  items.push(cryptoItem("BTC", "btc", live.btc, btcStatic ? btcStatic.value : null, btcStatic ? btcStatic.display : ""));
  items.push(cryptoItem("ETH", "eth", live.eth, null, ""));
  const cryptoLive = live.btc != null || live.eth != null;
  let note;
  if (cryptoLive) {
    note = '<span class="live-note">BTC·ETH 실시간 시세 · 2분마다 자동 조회 · USD/KRW는 일간 고시 환율(매일 09시경) · ' + esc(nowClockKst()) + " 조회</span>";
  } else if (live.fx != null) {
    note = '<span class="live-note">USD/KRW 일간 고시 환율 · 실시간 시세 연결 대기 중(연결되면 LIVE 배지) · ' + esc(nowClockKst()) + " 조회</span>";
  } else {
    note = '<span class="live-note">실시간 보조 피드 연결 대기 — 연결되면 LIVE 배지가 표시되고, 지금은 market_data.json 저장값입니다</span>';
  }
  box.innerHTML = items.join("") + note;
  box.hidden = false;
}

function fmtAgoText(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return "방금 갱신";
  const min = Math.floor(sec / 60);
  if (min < 60) return min + "분 전 갱신";
  const hr = Math.floor(min / 60);
  if (hr < 24) return hr + "시간 전 갱신";
  return Math.floor(hr / 24) + "일 전 갱신";
}
function updateLiveAgo() {
  const el = $("#live-ago");
  if (!el) return;
  if (!DATA || !DATA.updated_at) { el.textContent = "—"; return; }
  const t = new Date(DATA.updated_at).getTime();
  if (!isFinite(t)) { el.textContent = "—"; return; }
  const ago = Date.now() - t;
  el.textContent = "⏱ " + fmtAgoText(ago);
  el.title = "마지막 갱신 " + kstFull(DATA.updated_at) + " · 15초마다 자동 계산";
  el.classList.toggle("fresh", ago < 10 * 60 * 1000);
  renderStaleBanner();
}

// 데이터 기준시각이 오래됐는지 판단 — 평일 09~23시(KST)에는 9시간, 그 밖(야간·주말)에는 30시간을 넘기면 경고.
function fmtAgeShort(ms) {
  const min = Math.max(0, Math.floor(ms / 60000));
  if (min < 60) return min + "분";
  const hr = Math.floor(min / 60);
  if (hr < 24) return hr + "시간";
  return Math.floor(hr / 24) + "일";
}
function dataStaleInfo(iso) {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (!isFinite(t)) return null;
  const ageMs = Date.now() - t;
  let weekend = false, hour = 12;
  try {
    const parts = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", weekday: "short", hour: "2-digit", hour12: false }).formatToParts(new Date());
    parts.forEach(p => { if (p.type === "weekday") weekend = (p.value === "토" || p.value === "일"); if (p.type === "hour") hour = Number(p.value); });
  } catch (e) {}
  const active = !weekend && hour >= 9 && hour < 23;
  const limitH = active ? 9 : 30;
  return (ageMs > limitH * 3600000) ? { ageMs: ageMs } : null;
}
function dataIsStale() { return !!(DATA && dataStaleInfo(DATA.updated_at)); }
function renderStaleBanner() {
  const sb = $("#stale-banner");
  if (!sb || !DATA) return;
  const st = dataStaleInfo(DATA.updated_at);
  if (st) {
    sb.hidden = false;
    sb.textContent = "⏰ 데이터 기준시각이 " + fmtAgeShort(st.ageMs) + " 전입니다 — 최신 시세가 아직 반영되지 않았을 수 있어요. (마지막 갱신 " + kstFull(DATA.updated_at) + ")";
  } else {
    sb.hidden = true;
    sb.textContent = "";
  }
}

function pollData() {
  if (!DATA) return Promise.resolve();
  if (typeof navigator !== "undefined" && navigator.onLine === false) return Promise.resolve();
  return fetch(DATA_URL + "?t=" + Date.now(), { cache: "no-store" }).then(r => {
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }).then(d => {
    if (!d || !d.updated_at || d.updated_at === DATA.updated_at) return;
    DATA = d;
    window.__MARKET_DATA__ = d;
    renderAll();
    loadUniverse(true); // 23차: 새 데이터와 함께 전체 종목 스냅샷도 비동기 갱신
    updateLiveAgo();
    toast("새 데이터를 자동으로 불러왔어요");
  }).catch(() => {});
}

let liveTimer = null, pollTimer = null, agoTimer = null;
function startLiveTimers() {
  if (agoTimer) clearInterval(agoTimer);
  agoTimer = setInterval(updateLiveAgo, AGO_TICK_MS);
  if (liveTimer) clearInterval(liveTimer);
  liveTimer = setInterval(() => { if (!document.hidden) loadLiveFeeds(); }, LIVE_REFRESH_MS);
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => { if (!document.hidden) pollData(); }, DATA_POLL_MS);
}
window.addEventListener("online", function () { if (DATA) loadLiveFeeds(); });

function openHelpModal() {
  const root = $("#modal-root");
  if (!root) return;
  const help = [
    { t: "🧭 6개 메뉴 — 오늘의 브리핑 · 섹터·종목 · 거시경제 · 리서치 · 캘린더 · 포트폴리오",
      b: "데스크톱 상단 메뉴와 모바일 하단 탭바는 같은 6개 축입니다. ① <b>📰 오늘의 브리핑</b> — 종합 위험도 &amp; 경보(지금이 어느 시기인가 국면 게이지 · 핵심 근거 3가지) · 오늘의 시장(시장 체력 한 줄 해설 + 최근 뉴스와 연결된 특이점 지표 + RSI(14) 중심 종목 시그널 + 패턴별 종목 신호). ② <b>🔥 섹터·종목</b> — 섹터 순환매(RRG 4사분면 · 바통 터치 타임라인) · 주도주(가로 막대 보드 · 신호 배지 · 상승·하락 Top 10) · 종목 검색 · 종목 비교 · 리스크-수익률 산점도. ③ <b>🌍 거시경제</b> — 📋 전체 지표 요약(첫 화면 · 핵심 지표 카드 → 거시경제 4사분면 국면 지도 → 전체 지표 요약 표) · 📈 금리·변동성(VIX/MOVE)·빚투 · 🛢️ 원자재·환율·종합위험 추이. ④ <b>📑 리서치</b> — 산업·기업 리포트 · 전체 뉴스·아카이브 · 13F 대가 포트폴리오. ⑤ <b>📅 캘린더</b> — 주간 보드 · 월간 달력 · 전체 일정 목록 · 2027 금리 결정 일정표. ⑥ <b>💼 포트폴리오</b> — 백테스트 · 관심종목. 각 메뉴 안에서는 서브탭·드롭다운·📌 전체 메뉴로 하위 뷰를 바로 오갈 수 있습니다." },
    { t: "🔄 데이터는 어떻게 최신으로 유지되나요?",
      b: "이 페이지는 빌드 없는 정적 사이트(GitHub Pages)라서 서버가 따로 없습니다. 대신 GitHub Actions 워크플로우가 <b>평일 장중 30분~1시간 간격</b>으로 <code>scripts/update_market.py</code> 를 실행해 공개 시세·지수·뉴스·환율 등을 모으고, 결과를 <code>data/market_data.json</code> 에 커밋·푸시합니다. 페이지는 그 JSON 한 파일을 읽어 화면을 그립니다." },
    { t: "⚡ 실시간 연동이 동작하는 원리",
      b: "브라우저가 열려 있는 동안 ① <b>3분마다</b> <code>data/market_data.json</code> 을 자동으로 다시 확인해 새 커밋이 있으면 화면을 조용히 갱신하고, ② BTC·ETH 는 CORS 가 열린 무료 공개 API(<code>api.coingecko.com</code>, 실패 시 예비 <code>api.coinpaprika.com</code>)를 <b>3초 타임아웃</b>으로 2분마다 조회해 상단 <span class=\"live-badge\">LIVE</span> 배지로 보여주고, USD/KRW 환율(<code>open.er-api.com</code>)은 하루 한 번(매일 09시경) 고시되는 일간 기준환율이라 <b>LIVE 가 아닌 ‘일간’ 배지</b>로 표시합니다. ③ 실시간 피드가 실패하거나 오프라인이면 오류 없이 조용히 <code>market_data.json</code> 의 저장값(배지 “저장값”)을 그대로 유지합니다." },
    { t: "🕒 '몇 분 전 갱신' 배지와 데이터 새로고침 버튼",
      b: "상단의 <b>↻ 데이터 새로고침</b>을 누르면 <code>./data/market_data.json?t=현재시각</code> 처럼 캐시를 피하는 주소로 즉시 다시 불러옵니다. 상태 줄의 <b>⏱ 몇 분 전 갱신</b> 배지는 마지막 데이터 갱신 시각으로부터 지난 시간을 15초마다 다시 계산해 보여줍니다." },
    { t: "📊 종목별 재무분석 · 📑 리서치 · 📅 캘린더",
      b: "종목 상세 모달의 <b>📊 재무분석</b> 에서 최근 연간·분기 매출·영업이익·순이익과 영업이익률·순이익률·PER·PBR·ROE·부채비율·배당수익률을 보고, 차트 헤더의 버튼으로 <b>50일·200일 이동평균선</b> 표시를 켜고 끌 수 있습니다. 무료 공개 데이터(Yahoo Finance)에서 수집하지 못한 항목은 추정하지 않고 <b>—</b> 로 둡니다. <b>📑 리서치</b> 탭에는 섹터별 <b>산업·기업 리포트</b>, 전체 뉴스·아카이브와 구루 동향, <b>13F 대가 포트폴리오</b>가, <b>📅 캘린더</b> 탭에는 전체 <b>경제·실적 캘린더</b>(주간 보드·월간 달력·전체 일정 목록·2027 금리 결정 일정표)가 모여 있습니다." },
    { t: "⚙️ 자동 갱신(Actions)을 켜는 법",
      b: "배포 주소는 <code>https://orbit814.github.io/stockmarket/</code> 이고 GitHub Pages 는 켜져 있습니다. 평일 자동 갱신은 저장소 <code>orbit814/stockmarket</code> 의 GitHub Actions 워크플로우 <code>.github/workflows/update-market.yml</code> 이 평일 30분~1시간 간격으로 <code>scripts/update_market.py</code> 를 실행해 <code>data/market_data.json</code> 을 자동 커밋합니다. Actions 탭의 <b>Update market data → Run workflow</b> 로 직접 실행할 수도 있습니다. 워크플로우가 없거나 꺼져 있으면 위의 ‘기준 시각’이 오래된 채로 남으며, 페이지 상단에 기준시각 경고 배너가 표시됩니다." },
  ];
  root.innerHTML = '<div class="modal-backdrop" data-action="close-modal">' +
    '<div class="detail-dialog help-dialog" role="dialog" aria-modal="true" aria-label="사용 안내" data-dialog="1">' +
    '<div class="modal-head"><div><h2 class="modal-title">❓ 마켓 펄스 사용 안내</h2>' +
    '<div class="modal-sub"><span>데이터 갱신 · 준실시간 연동이 동작하는 원리 · 자동 갱신 켜는 법</span></div></div>' +
    '<button type="button" class="modal-close" data-action="close-modal" aria-label="닫기">✕</button></div>' +
    help.map(x => '<section class="help-section"><h3>' + x.t + "</h3><p>" + x.b + "</p></section>").join("") +
    '<section class="help-section help-notice" aria-label="투자 유의사항"><h3>⚠️ 투자 유의사항 · 오픈베타 안내</h3>' +
    '<p><b>마켓 펄스는 오픈베타(정식 출시 전) 정보 제공 서비스입니다.</b> 모든 수치는 공개 데이터를 자동 수집·가공한 <b>참고용 정보</b>이며 투자 자문·매수·매도 권유가 아닙니다. 시세는 실시간이 아니거나 지연·누락·오류가 있을 수 있고, 각 지표의 출처와 기준시각은 카드와 상단 상태 줄에 표시됩니다. 투자 판단과 그 결과에 대한 책임은 이용자 본인에게 있습니다.</p></section>' +
    '<section class="help-section help-fox"><h3>🦊 펄스 폭스(Pulse Fox) 마스코트와 시즌 코스튬</h3>' +
    '<p>마켓 펄스의 시그니처 캐릭터 <b>펄스 폭스</b>가 위험도에 따라 표정이 바뀌고, 달마다 코스튬을 갈아입습니다: <b>12월 산타 모자 · 1~2월 복주머니 방한모 · 3~5월 벚꽃 핀 · 6~8월 선글라스 · 9~11월 가을 스카프</b>. 차트 배경 워터마크와 고점(😵 어지럼)·저점(😊 반달 눈) 마커로도 등장해요. 코스튬은 오늘 날짜에 맞춰 자동으로 정해집니다.</p>' +
    '<div class="fox-mood-row">' + ["normal", "dizzy", "happy", "cool"].map(m => '<span class="fox-mood-item">' + foxSvg(m, undefined, 42) + '<em>' + FOX_MOOD_NAME[m] + '</em></span>').join("") + '</div>' +
    '</section>' +
    '<p class="note mt-12">마켓 펄스 오픈베타 · 모든 수치는 참고용 정보이며 매수·매도 권유가 아닙니다. · 이 안내는 헤더의 <b>?</b> 버튼으로 언제든 다시 열 수 있습니다.</p>' +
    "</div></div>";
  document.body.style.overflow = "hidden";
}

/* ==========================================================================
   렌더링 · 이벤트
   ========================================================================== */
function renderStatus() {
  if (!DATA) return;
  const sl = $("#status-line"), ul = $("#updated-line"), fl = $("#footer-line"), ab = $("#as-of-badge");
  const staleNow = dataStaleInfo(DATA.updated_at);
  if (sl) sl.textContent = staleNow ? ("마지막 갱신 " + kstFull(DATA.updated_at) + " · 갱신 지연") : ((DATA.market_status || "시장 지표") + " · 마지막 갱신 " + kstFull(DATA.updated_at));
  if (ul) ul.textContent = "미국 마감·한국 장중 시세 혼재 · 항목별 기준시각·지연 여부 표시 · 시세는 지연될 수 있음";
  if (ab) ab.textContent = "기준 " + kst(DATA.updated_at);
  if (fl) fl.textContent = "마켓 펄스 오픈베타 · 마지막 갱신 " + (DATA.updated_at_kst || kstFull(DATA.updated_at)) + " · 데이터 기준시각과 출처는 각 섹션에 표시 · 매수·매도 권유가 아닌 참고용 정보이며 시세는 지연될 수 있습니다.";
  // 15차: FRED·Yahoo 등 수집 실패 시 뜨던 긴 "대체 출처" 안내 배너를 없앴다.
  // 실패한 소스는 각 지표 카드·표의 기준일로만 조용히 드러내고, 화면에는 기술적인 문구를 띄우지 않는다.
  updateLiveAgo();
  renderLiveStrip();
}

function renderAll() {
  if (!DATA) return;
  buildUniverse();
  syncFoxBrand();
  renderStatus();
  renderBriefing();
  renderSector();
  renderMacro();
  renderResearch();
  renderCalendarTab();
  renderPortfolio();
  showTab(state.tab, { silent: true });
}

function loadUniverse(force) {
  if (UNIVERSE_LOAD_STATE === "loading") return Promise.resolve(false);
  UNIVERSE_LOAD_STATE = "loading";
  const url = UNIVERSE_URL + (force ? "?t=" + Date.now() : "");
  return fetch(url, { cache: "no-store" }).then(r => {
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }).then(payload => {
    if (!applyUniverseData(payload)) throw new Error("invalid universe payload");
    if (DATA) { renderAll(); updateLiveAgo(); }
    return true;
  }).catch(() => {
    // 실패해도 기존 market_data.json 90종목으로 그대로 동작한다.
    UNIVERSE_LOAD_STATE = "failed";
    if (DATA) renderAll();
    return false;
  });
}
function loadData(force) {
  const url = DATA_URL + (force ? "?t=" + Date.now() : "");
  return fetch(url, { cache: "no-store" }).then(r => {
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }).then(d => {
    DATA = d;
    watchlist = loadWatch();
    portfolio = loadPortfolio();
    window.__MARKET_DATA__ = d;
    renderAll();
    loadUniverse(!!force); // 23차: 첫 화면은 90종목으로 즉시 렌더링 후 전체 종목을 비동기로 합침
    updateLiveAgo();
    renderLiveStrip();
    if (force) toast("최신 데이터를 다시 불러왔어요");
    loadLiveFeeds();
  }).catch(err => {
    const home = $("#tab-briefing");
    if (home && !DATA) {
      home.innerHTML = '<div class="error-box"><b>데이터를 불러오지 못했습니다.</b> (' + esc(err.message) + ")<br>" +
        "이 페이지는 GitHub Pages 같은 웹 서버에서 열어야 <code>data/market_data.json</code> 을 읽을 수 있습니다. 로컬에서 열었다면 <code>python3 -m http.server</code> 로 확인해 보세요.</div>";
    }
    const sl = $("#status-line");
    if (sl) sl.textContent = "데이터 불러오기 실패 (" + err.message + ")";
    if (force) toast("데이터를 불러오지 못했어요");
  });
}

/* ------------------------------ 이벤트 위임 ------------------------------ */
document.addEventListener("click", function (ev) {
  const t = ev.target;
  if (!(t instanceof Element)) return;

  // 9차 내비게이션: 📌 전체 메뉴 토글 · 하위 메뉴 이동 · 호버/클릭 드롭다운 · 모바일 하단 탭
  if (t.closest("#all-menu-btn")) { toggleAllMenu(); return; }
  const subEl = t.closest("[data-nav-tab][data-nav-sub], [data-go-tab][data-go-sub]");
  if (subEl) {
    ev.preventDefault();
    // 항목을 누르면 호버 중이어도 드롭다운을 닫고 새 뷰로 전환한다(마우스가 메뉴를 벗어나면 다시 열림).
    const menuEl = subEl.closest(".nav-menu");
    if (menuEl) menuEl.classList.add("dismissed");
    const tab = subEl.getAttribute("data-nav-tab") || subEl.getAttribute("data-go-tab");
    const sub = subEl.getAttribute("data-nav-sub") || subEl.getAttribute("data-go-sub");
    goSub(tab, sub);
    return;
  }
  const trigEl = t.closest("[data-menu-trigger]");
  if (trigEl) {
    ev.preventDefault();
    toggleDropdown(trigEl.closest(".nav-menu"));
    return;
  }
  const tabLink = t.closest(".bottom-tab, .brand");
  if (tabLink && tabLink.getAttribute("data-tab")) {
    ev.preventDefault();
    const tab = tabLink.getAttribute("data-tab");
    if (state.tab === tab) window.scrollTo({ top: 0, behavior: "auto" });
    else goSub(tab, state.sub[tab] || SUB_DEFAULT[tab]);
    closeAllMenu();
    return;
  }
  // 열린 드롭다운·전체 메뉴 바깥을 누르면 닫기
  if (!t.closest(".nav-menu")) closeDropdowns();
  if (!t.closest("#all-menu-panel")) closeAllMenu();

  const el = t.closest("[data-action]");
  // 모달 바깥(배경) 클릭으로 닫기: 내부 클릭은 무시
  if (el && el.getAttribute("data-action") === "close-modal") {
    if (el.classList.contains("modal-backdrop") && t.closest("[data-dialog]")) return;
    closeDetail();
    return;
  }
  if (!el) {
    // 열려 있는 검색 제안 닫기
    if (!t.closest(".compare-picker")) {
      const cs = $("#compare-suggest"); if (cs) cs.hidden = true;
      const ps = $("#pf-suggest"); if (ps) ps.hidden = true;
    }
    return;
  }
  const action = el.getAttribute("data-action");
  if (action === "toggle-all-menu") { toggleAllMenu(); return; }
  if (action === "close-all-menu") { closeAllMenu(); return; }
  if (action === "go-sub") {
    ev.preventDefault();
    goSub(el.getAttribute("data-go-tab"), el.getAttribute("data-go-sub"));
    return;
  }
  if (action === "open-detail") {
    const tip = $("#scatter-tip"); if (tip) tip.hidden = true;
    const sym = el.getAttribute("data-sym");
    if (sym && BY_SYMBOL[sym]) { if (state.detail.symbol !== sym) openDetail(sym); }
    return;
  }
  if (action === "radar-tab") {
    state.radar.tab = el.getAttribute("data-val") || "nearHigh";
    state.radar.expanded = false;
    renderRadar();
    return;
  }
  if (action === "radar-more") {
    state.radar.expanded = !state.radar.expanded;
    renderRadar();
    return;
  }
  if (action === "signal-more") {
    state.signalMore = !state.signalMore;
    renderSignalNews();
    return;
  }
  if (action === "rsi-filter") {
    const v = el.getAttribute("data-val") || "all";
    if (["all", "halt", "extreme", "oversold"].indexOf(v) >= 0) {
      state.rsiSignal.filter = v;
      state.rsiSignal.expanded = false;
      renderRsiSignals();
    }
    return;
  }
  if (action === "rsi-sort") {
    state.rsiSignal.sort = el.getAttribute("data-val") === "asc" ? "asc" : "desc";
    renderRsiSignals();
    return;
  }
  if (action === "rsi-more") {
    state.rsiSignal.expanded = !state.rsiSignal.expanded;
    renderRsiSignals();
    return;
  }
  if (action === "scatter-market") {
    state.scatterMarket = el.getAttribute("data-val") || "all";
    renderScatter();
    return;
  }
  if (action === "open-help") { openHelpModal(); return; }
  if (action === "toggle-watch") {
    ev.stopPropagation();
    const sym = el.getAttribute("data-sym");
    if (sym) toggleWatch(sym);
    return;
  }
  if (action === "quad-period") {
    const v = el.getAttribute("data-val") || "1y";
    if (!QUAD_PERIODS.some(p => p.key === v)) return;
    state.quadPeriod = v;
    if (DATA) renderMacro(); // 27차: 4사분면 카드가 거시경제 ▸ 전체 지표 요약으로 이동
    return;
  }
  if (action === "overlay-index") {
    const v = el.getAttribute("data-val") || "spx";
    if (!OV_INDICES.some(x => x.id === v)) return;
    state.overlay.index = v;
    if (DATA) renderBriefing();
    return;
  }
  if (action === "overlay-ind") {
    const v = el.getAttribute("data-val") || "vix";
    if (!OV_INDICATORS.some(x => x.id === v)) return;
    state.overlay.indicator = v;
    if (DATA) renderBriefing();
    return;
  }
  if (action === "overlay-period") {
    const v = el.getAttribute("data-val") || "10y";
    if (!OV_PERIODS.some(x => x.key === v)) return;
    state.overlay.period = v;
    state.overlay.range = null; // 19차: 프리셋을 누르면 사용자 지정 확대 구간 해제(브러시도 즉시 동기화)
    if (DATA) renderBriefing();
    return;
  }
  // 19차: 확대·축소 · 이전/다음 · 전체 초기화
  if (action === "overlay-zoom-in") { ovZoomBy(0.5); return; }
  if (action === "overlay-zoom-out") { ovZoomBy(2); return; }
  if (action === "overlay-pan") { ovPanBy(Number(el.getAttribute("data-val")) < 0 ? -1 : 1); return; }
  if (action === "overlay-reset") {
    state.overlay.period = "all";
    state.overlay.range = null;
    if (DATA) renderBriefing();
    return;
  }
  if (action === "rot-market") {
    const v = el.getAttribute("data-val") === "KR" ? "KR" : "US";
    if (state.rotMarket !== v) { state.rotMarket = v; state.rotFocus = null; refreshRotation(); }
    return;
  }
  if (action === "rot-tail") {
    const v = el.getAttribute("data-val");
    if (ROT_TAILS.some(t => t.key === v) && state.rotTail !== v) { state.rotTail = v; refreshRotation(); }
    return;
  }
  if (action === "rot-snap") {
    // 17차: 과거 시점 스냅샷 전환 (지금 / 4주 전 / 8주 전 / 12주 전)
    const v = el.getAttribute("data-val");
    if (ROT_SNAPS.some(s => s.key === v) && state.rotSnap !== v) { state.rotSnap = v; refreshRotation(); }
    return;
  }
  if (action === "rot-focus") {
    const k = el.getAttribute("data-key") || "";
    if (!k) return;
    const wasPinned = rotTipPinned; // 터치로 점을 탭해 고정해 둔 툴팁
    state.rotFocus = state.rotFocus === k ? null : k;
    // 17차: 꼬리 '없음'에서도 선택한 섹터 1개의 궤적을 그리려면 지도를 다시 그린다(선택 해제 시 궤적 제거)
    refreshRotation();
    // 21차(P2-6): 터치 탭으로 강조한 경우에도 툴팁을 새 점 위치에 다시 고정한다
    if (wasPinned && state.rotFocus === k) rotPinTipFor(k);
    return;
  }
  if (action === "rot-focus-clear") {
    state.rotFocus = null;
    refreshRotation();
    return;
  }
  if (action === "rot-tl-period") {
    const v = el.getAttribute("data-val") === "6m" ? "6m" : "1y";
    if (state.rotTimeline !== v) { state.rotTimeline = v; refreshRotation(); }
    return;
  }
  if (action === "set-period") {
    const set = el.getAttribute("data-set"), val = el.getAttribute("data-val");
    if (set && val) {
      state[set] = val;
      if (set === "moversPeriod" || set === "moversUniverse") renderSector();
      else if (set === "heatPeriod") renderSector();
      else if (set === "macroPeriod") renderMacro();
    }
    return;
  }
  // 25차: 주도주 가로 막대 — 지표(기간 수익률 / 고점 대비 하락률) · 보드 · 기간 · 신호 필터 · 막대 클릭(상세)
  if (action === "lead-metric") {
    const v = el.getAttribute("data-val") === "dd" ? "dd" : "ret";
    if (state.leadMetric !== v) { state.leadMetric = v; renderSector(); }
    return;
  }
  if (action === "lead-period") {
    const v = el.getAttribute("data-val");
    if (RET_KEYS.indexOf(v) >= 0 && state.leadPeriod !== v) { state.leadPeriod = v; renderSector(); }
    return;
  }
  if (action === "lead-board") {
    const v = el.getAttribute("data-val") || "";
    if (v && leadBoards().some(b => b.key === v) && state.leadBoard !== v) {
      state.leadBoard = v;
      state.heatDrill = null;
      renderSector();
    }
    return;
  }
  if (action === "lead-signal") {
    const v = el.getAttribute("data-val") || "all";
    state.leadSignal = LEAD_SIGNALS.some(s => s.key === v) ? v : "all";
    renderSector();
    return;
  }
  if (action === "lead-row") {
    // 모바일 첫 탭은 툴팁만 보여 주고(pointerdown에서 고정), 같은 막대를 두 번째 탭하면 상세를 연다
    if (leadTouchConsume && leadTouchPrev && Date.now() - leadTouchPrev.ts < 1500) { leadTouchConsume = false; return; }
    const rw = LEAD_REG[el.getAttribute("data-lead-id") || ""];
    if (!rw) return;
    if (typeof floatTipHideAll === "function") floatTipHideAll();
    if (rw.kind === "stock" || rw.kind === "etf") {
      const sym = rw.sym || rw.key;
      if (sym && BY_SYMBOL[sym]) openDetail(sym);
      return;
    }
    // 섹터 막대: 기존 섹터 상세(드릴다운 카드)를 주도주 탭 안에서 바로 열고 닫는다
    if (state.heatDrill && state.heatDrill.groupKey === rw.groupKey && state.heatDrill.tileKey === rw.key) {
      state.heatDrill = null;
    } else {
      state.heatDrill = { groupKey: rw.groupKey, tileKey: rw.key };
    }
    if (rw.metric === "ret") state.heatPeriod = rw.period; // 드릴다운 통계 칩·표 강조를 보고 있는 기간과 맞춤
    renderSector();
    const card = $("#heatmap-drill-card");
    if (card) card.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  if (action === "close-drill") {
    state.heatDrill = null; renderHeatmap(); return;
  }
  if (action === "set-view") {
    state.screener.view = el.getAttribute("data-val") || "table";
    renderScreener(); return;
  }
  if (action === "filter-quick") {
    const v = el.getAttribute("data-val") || "all";
    const s = state.screener;
    if (v === "ETF") { s.market = "all"; s.kind = "etf"; }
    else if (v === "KR" || v === "US") { s.market = v; s.kind = "all"; }
    else { s.market = "all"; s.kind = "all"; }
    renderScreener();
    return;
  }
  if (action === "filter") {
    const f = el.getAttribute("data-filter"), val = el.getAttribute("data-val");
    if (f && val != null) { state.screener[f] = val; renderScreener(); }
    return;
  }
  if (action === "sort") {
    const key = el.getAttribute("data-key");
    if (!key) return;
    const s = state.screener;
    if (s.sortKey === key) s.sortDir = s.sortDir === "desc" ? "asc" : "desc";
    else { s.sortKey = key; s.sortDir = (key === "rsi14" || key === "vol1y" || key === "name") ? "asc" : "desc"; }
    renderScreener(); return;
  }
  if (action === "toggle-sortdir") {
    state.screener.sortDir = state.screener.sortDir === "desc" ? "asc" : "desc";
    renderScreener(); return;
  }
  if (action === "csv-download") { downloadCsv(); return; }
  if (action === "compare-add") { addCompare(el.getAttribute("data-sym")); return; }
  if (action === "compare-remove") {
    const sym = el.getAttribute("data-sym");
    state.compare.symbols = state.compare.symbols.filter(s => s !== sym);
    renderCompare(); return;
  }
  if (action === "compare-period") {
    state.compare.period = el.getAttribute("data-val") || "1y";
    renderCompare(); return;
  }
  if (action === "detail-range") {
    state.detail.range = el.getAttribute("data-val") || "2y";
    updateDetailChart(); return;
  }
  if (action === "flow-basis") {
    state.detail.flowBasis = el.getAttribute("data-val") === "quarterly" ? "quarterly" : "annual";
    state.detail.flowDate = null;
    updateDetailFin(); return;
  }
  if (action === "flow-period") {
    state.detail.flowDate = el.getAttribute("data-val") || null;
    updateDetailFin(); return;
  }
  if (action === "fin-metric") {
    state.detail.finMetric = finMetricNorm(el.getAttribute("data-val") || "income");
    updateDetailFin(); return;
  }
  if (action === "detail-ma-toggle") {
    state.detail.showMA = state.detail.showMA === false;
    updateDetailChart(); return;
  }
  if (action === "report-sector") {
    state.research.reportSector = el.getAttribute("data-val") || "전체";
    const body = $("#research-reports-body");
    if (body) body.innerHTML = reportsBodyHtml();
    return;
  }
  if (action === "research-jump") {
    ev.preventDefault();
    const val = el.getAttribute("data-val") || "";
    // 26차: 캘린더는 별도 메뉴로 분리 — 옛 research-calendar 점프 링크는 캘린더 탭 월간 달력으로 이어진다.
    if (val === "research-calendar") { state.research.calView = "month"; goSub("calendar", "month"); return; }
    const sub = RESEARCH_SUBS[val] || "reports";
    goSub("research", sub);
    return;
  }
  if (action === "news-mode") {
    state.research.newsMode = el.getAttribute("data-val") || "latest";
    renderResearchNewsParts(); return;
  }
  if (action === "news-cat") {
    state.research.newsCat = el.getAttribute("data-val") || "전체";
    renderNewsChips(); renderNewsList(); return;
  }
  if (action === "news-clear") {
    state.research.newsQuery = "";
    const inp = $("#news-search"); if (inp) inp.value = "";
    renderArchiveControls(); renderNewsChips(); renderNewsList(); return;
  }
  if (action === "archive-move") {
    moveArchiveMonth(Number(el.getAttribute("data-val")) || 0); return;
  }
  // 25차: 캘린더 보강 — 보기 전환(주간 보드 · 월간 달력 · 목록 · 2027 금리 결정) · 카테고리 필터 · 주/월 이동 · 오늘
  if (action === "cal-view") {
    const v = el.getAttribute("data-val") || "month";
    if (CAL_VIEWS.some(x => x.key === v)) {
      // 26차: 캘린더 메뉴의 하위 뷰(주간·월간·목록·금리 결정)로 전환 — 해시·탭 상태도 함께 맞춘다.
      state.research.calView = v;
      if (v === "month") state.research.calMonth = calMonthKey();
      if (state.tab === "calendar") goSub("calendar", v, { keepScroll: true });
      else renderCalendar();
    }
    return;
  }
  if (action === "cal-cat") {
    const v = el.getAttribute("data-val") || "all";
    state.research.calCat = CAL_CATS.some(c => c.key === v) ? v : "all";
    state.research.calSelected = "";
    renderCalendar(); return;
  }
  if (action === "cal-day") {
    const key = el.getAttribute("data-key") || "";
    state.research.calSelected = state.research.calSelected === key ? "" : key;
    renderCalBody(); return;
  }
  if (action === "cal-move") {
    moveCalMonth(Number(el.getAttribute("data-val")) || 0);
    renderCalendar(); return;
  }
  if (action === "cal-week-move") {
    state.research.calWeek = calAddDays(calWeekStart(), (Number(el.getAttribute("data-val")) || 0) * 7);
    renderCalendar(); return;
  }
  if (action === "cal-today") {
    const todayKey = kstKey(Date.now());
    state.research.calWeek = calWeekStartOf(todayKey);
    state.research.calMonth = todayKey.slice(0, 7);
    state.research.calSelected = "";
    renderCalendar(); return;
  }
  if (action === "cal-open-day") {
    const key = el.getAttribute("data-key") || "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return;
    state.research.calView = "month";
    state.research.calMonth = key.slice(0, 7);
    state.research.calSelected = key;
    if (state.tab === "calendar" && state.sub.calendar === "month") renderCalendar();
    else goSub("calendar", "month", { keepScroll: true });
    const card = $("#cal-day-detail, .cal-day-panel");
    if (card && card.scrollIntoView) card.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  if (action === "cal-open-month") {
    const key = el.getAttribute("data-key") || "";
    if (!/^\d{4}-\d{2}$/.test(key)) return;
    state.research.calView = "month";
    state.research.calMonth = key;
    state.research.calSelected = "";
    if (state.tab === "calendar" && state.sub.calendar === "month") renderCalendar();
    else goSub("calendar", "month", { keepScroll: true });
    return;
  }
  if (action === "cal-country") {
    state.research.calCountry = el.getAttribute("data-val") || "전체";
    state.research.calSelected = "";
    renderCalendar(); return;
  }
  if (action === "cal-major") {
    state.research.calMajor = !state.research.calMajor;
    state.research.calSelected = "";
    renderCalendar(); return;
  }
  if (action === "add-compare") {
    const sym = el.getAttribute("data-sym");
    closeDetail();
    state.tab = "sector";
    state.sub.sector = "compare";
    addCompare(sym);
    goSub("sector", "compare");
    return;
  }
  if (action === "pf-add") { addPortfolio(el.getAttribute("data-sym")); return; }
  if (action === "pf-remove") {
    const sym = el.getAttribute("data-sym");
    portfolio = portfolio.filter(r => r.symbol !== sym);
    savePortfolio(); renderPortfolio(); return;
  }
  if (action === "pf-equal") {
    if (!portfolio.length) { toast("먼저 종목을 추가해 주세요"); return; }
    const w = Math.floor((100 / portfolio.length) * 10) / 10;
    portfolio.forEach((r, i) => { r.weight = i === portfolio.length - 1 ? Math.round((100 - w * (portfolio.length - 1)) * 10) / 10 : w; });
    savePortfolio(); renderPortfolio(); return;
  }
  if (action === "pf-clear") {
    portfolio = []; savePortfolio(); renderPortfolio(); return;
  }
  if (action === "pf-period") {
    state.portfolio.period = el.getAttribute("data-val") || "1y";
    renderPortfolio(); return;
  }
  if (action === "watch-to-pf") {
    const syms = watchlist.symbols.filter(s => BY_SYMBOL[s]);
    if (!syms.length) { toast("관심종목이 없어요"); return; }
    const add = syms.filter(s => !portfolio.some(r => r.symbol === s));
    if (!add.length) { toast("관심종목이 이미 모두 담겨 있어요"); return; }
    add.forEach(s => { if (portfolio.length < 8) portfolio.push({ symbol: s, weight: 10 }); });
    savePortfolio();
    goSub("portfolio", "backtest");
    toast("관심종목을 포트폴리오로 불러왔어요"); return;
  }
  if (action === "open-detail-ind") {
    // 21차(P1-3): 거시 탭 미니 카드는 같은 화면의 요약 표 해당 행으로 부드럽게 스크롤 + 잠깐 강조.
    // 다른 탭에서 눌렀으면 거시 ▸ 전체 지표 요약으로 이동한 뒤 같은 행을 강조한다.
    const indId = el.getAttribute("data-ind") || "";
    const sameView = state.tab === "macro" && ensureSub("macro") === "table";
    if (!sameView) goSub("macro", "table", { keepScroll: true });
    if (!indId || !focusIndicatorRow(indId)) { if (!sameView) window.scrollTo({ top: 0, behavior: "auto" }); }
    return;
  }
});

document.addEventListener("input", function (ev) {
  const t = ev.target;
  if (!(t instanceof Element)) return;
  if (t.id === "screener-search") {
    state.screener.query = t.value || "";
    renderScreenerResults();
    return;
  }
  if (t.id === "compare-search") {
    state.compare.query = t.value || "";
    renderCompareSuggest();
    return;
  }
  if (t.id === "pf-search") {
    state.portfolio.query = t.value || "";
    renderPfSuggest();
    return;
  }
  if (t.id === "news-search") {
    state.research.newsQuery = t.value || "";
    renderArchiveControls();
    renderNewsChips();
    renderNewsList();
    return;
  }
  if (t.id === "calendar-search") {
    state.research.calQuery = t.value || "";
    state.research.calSelected = "";
    if (calViewKey() === "rates") renderCalendar(); // 금리 결정 일정표는 검색 필터를 쓰지 않는다
    else renderCalBody();
    return;
  }
  if (t.hasAttribute && t.hasAttribute("data-pf-weight")) {
    const sym = t.getAttribute("data-pf-weight");
    const row = portfolio.filter(r => r.symbol === sym)[0];
    if (row) {
      const v = Math.max(0, Math.min(100, Number(t.value) || 0));
      row.weight = v;
      savePortfolio();
      renderPortfolioResultOnly();
    }
  }
});

document.addEventListener("change", function (ev) {
  const t = ev.target;
  if (!(t instanceof Element)) return;
  // 19차: 겹쳐보기 시작일·종료일 직접 입력
  if (t.id === "ov-date-from" || t.id === "ov-date-to") {
    ovApplyDateInput(t.id === "ov-date-from", t.value);
    return;
  }
  if (t.id === "filter-nearhigh") {
    state.screener.nearHigh = !!t.checked;
    renderScreener();
    return;
  }
  if (t.id === "screener-sort") {
    state.screener.sortKey = t.value;
    renderScreener();
    return;
  }
  if (t.id === "archive-month-select") {
    state.research.archiveMonth = t.value || state.research.archiveMonth;
    renderNewsChips();
    renderNewsList();
    return;
  }
  if (t.id === "cal-month-select") {
    state.research.calMonth = t.value || state.research.calMonth;
    state.research.calSelected = "";
    renderCalendar();
    return;
  }
  if (t.hasAttribute && t.hasAttribute("data-pf-weight")) {
    // 숫자 입력 확정 시 값 보정
    const sym = t.getAttribute("data-pf-weight");
    const row = portfolio.filter(r => r.symbol === sym)[0];
    if (row) { t.value = String(row.weight); }
  }
});

document.addEventListener("focusin", function (ev) {
  const t = ev.target;
  if (!(t instanceof Element)) return;
  if (t.id === "compare-search") renderCompareSuggest();
  if (t.id === "pf-search") renderPfSuggest();
});

document.addEventListener("mousemove", function (ev) {
  const tip = $("#scatter-tip");
  if (!tip) return;
  const t = ev.target;
  const dot = t instanceof Element && t.closest ? t.closest(".scatter-dot") : null;
  const wrap = dot ? dot.closest(".scatter-wrap") : null;
  if (!dot || !wrap) { if (!tip.hidden) tip.hidden = true; return; }
  const sym = dot.getAttribute("data-sym");
  const it = BY_SYMBOL[sym];
  if (!it) { tip.hidden = true; return; }
  const hl = dot.classList.contains("hl");
  tip.innerHTML = '<div class="st-name">' + esc(stockName(it)) + ' <span class="st-sym">' + esc(displaySym(sym)) + "</span></div>" +
    '<div class="st-row">1년 수익률 <b class="num ' + pctCls(it.ret ? it.ret.y1 : null) + '">' + fmtPct(it.ret ? it.ret.y1 : null) + "</b></div>" +
    '<div class="st-row">연환산 변동성 <b class="num">' + (isNum(it.vol1y) ? it.vol1y.toFixed(1) + "%" : "—") + "</b></div>" +
    '<div class="st-row">RSI(14) <b class="num">' + (isNum(it.rsi14) ? it.rsi14.toFixed(1) : "—") + " · 52주 위치 " + (isNum(it.pos52) ? it.pos52.toFixed(0) + "%" : "—") + "</b></div>" +
    '<div class="st-row">' + (it.market === "US" ? "미국" : "국내") + " " + (it.kind === "etf" ? "ETF" : "주식") + (hl ? " · 🟢 우량 영역" : "") + "</div>";
  tip.hidden = false;
  const wr = wrap.getBoundingClientRect();
  let x = ev.clientX - wr.left + 14;
  let y = ev.clientY - wr.top - 12;
  const tw = tip.offsetWidth || 190, th = tip.offsetHeight || 96;
  if (x + tw > wr.width - 4) x = Math.max(4, ev.clientX - wr.left - tw - 12);
  if (y < 4) y = 4;
  if (y + th > wr.height - 4) y = Math.max(4, wr.height - th - 4);
  tip.style.left = x + "px";
  tip.style.top = y + "px";
});

document.addEventListener("keydown", function (ev) {
  if (ev.key === "Escape") {
    closeDropdowns();
    closeAllMenu();
    const mr = $("#modal-root");
    if (state.detail.symbol || (mr && mr.firstChild)) closeDetail();
    const cs = $("#compare-suggest"); if (cs) cs.hidden = true;
    const ps = $("#pf-suggest"); if (ps) ps.hidden = true;
  }
  if (ev.key === "Enter" && ev.target instanceof Element && ev.target.classList.contains("stock-card")) {
    const sym = ev.target.getAttribute("data-sym");
    if (sym) openDetail(sym);
  }
  if (ev.key === "Enter" && ev.target instanceof Element && ev.target.classList.contains("stat-clickable")) {
    ev.target.click();
  }
});

window.addEventListener("hashchange", function () {
  const loc = normalizeLocation();
  if (!loc) return;
  const boardChanged = !!(loc.leadBoard && loc.leadBoard !== state.leadBoard);
  if (loc.leadBoard) state.leadBoard = loc.leadBoard;
  if (loc.tab !== state.tab || loc.sub !== state.sub[loc.tab] || boardChanged) {
    goSub(loc.tab, loc.sub, { fromHash: true });
  } else window.scrollTo({ top: 0, behavior: "auto" });
});

/* ------------------------------ 20차: 오픈베타 공유 패키지 (피드백 링크 · 선택형 GA4) ------------------------------ */
// 헤더·푸터의 💬 의견·지표 요청 링크 — GitHub 이슈 작성창(제목·본문 미리 채움, URL 인코딩).
const FEEDBACK_TITLE = "[피드백] ";
const FEEDBACK_BODY = "어떤 지표나 기능이 필요하신가요?";
const FEEDBACK_URL = "https://github.com/orbit814/stockmarket/issues/new?title=" + encodeURIComponent(FEEDBACK_TITLE) + "&body=" + encodeURIComponent(FEEDBACK_BODY);
function syncFeedbackLinks() {
  $$("[data-feedback-link]").forEach(function (a) {
    a.setAttribute("href", FEEDBACK_URL);
    a.setAttribute("target", "_blank");
    a.setAttribute("rel", "noopener noreferrer");
  });
}

// [선택] 무료 방문자 통계(GA4) — index.html 의 <meta name="market-pulse-ga4-id" content="G-XXXXXXXXXX"> 에
// 본인 측정 ID 를 넣을 때만 켜진다. 비어 있거나 형식이 틀리면 스크립트를 부르지 않아 아무 요청도 나가지 않는다.
const GA4_ID_RE = /^G-[A-Z0-9]{6,}$/;
const GA4_META_NAME = "market-pulse-ga4-id";
function initAnalytics() {
  const meta = document.querySelector('meta[name="' + GA4_META_NAME + '"]');
  const id = meta ? (meta.getAttribute("content") || "").trim() : "";
  if (!GA4_ID_RE.test(id)) return false;
  const s = document.createElement("script");
  s.async = true;
  s.src = "https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(id);
  document.head.appendChild(s);
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { window.dataLayer.push(arguments); };
  window.gtag("js", new Date());
  window.gtag("config", id);
  return true;
}

/* ------------------------------ 22차: 수익화 자리 (후원 · 광고/제휴 문의 · 선택형 AdSense) ------------------------------ */
// 푸터의 🤝 광고·제휴 문의 링크 — GitHub 이슈 작성창(제목·본문 미리 채움, URL 인코딩). 가짜 주소 없이 항상 실제로 동작한다.
const INQUIRY_TITLE = "[제휴·광고문의] ";
const INQUIRY_BODY = "어떤 광고·제휴를 원하시나요? (예: 스폰서 배너, 콘텐츠 제휴, 뉴스레터)\n\n사이트·회사명:\n문의 내용:";
const INQUIRY_URL = "https://github.com/orbit814/stockmarket/issues/new?title=" + encodeURIComponent(INQUIRY_TITLE) + "&body=" + encodeURIComponent(INQUIRY_BODY);
function syncInquiryLinks() {
  $$("[data-inquiry-link]").forEach(function (a) {
    a.setAttribute("href", INQUIRY_URL);
    a.setAttribute("target", "_blank");
    a.setAttribute("rel", "noopener noreferrer");
  });
}

// [선택] 커피 후원 — index.html 의 <meta name="market-pulse-support-url" content="https://buymeacoffee.com/본인아이디"> 에
// 올바른 주소를 넣을 때만 푸터에 "☕ 커피 한 잔 응원하기" 버튼이 나타난다. 비어 있으면 숨김(가짜 링크 없음).
const SUPPORT_URL_RE = /^https:\/\/(www\.)?buymeacoffee\.com\/[A-Za-z0-9._-]+\/?$/;
const SUPPORT_META_NAME = "market-pulse-support-url";
function initSupportLink() {
  const meta = document.querySelector('meta[name="' + SUPPORT_META_NAME + '"]');
  const url = meta ? (meta.getAttribute("content") || "").trim() : "";
  const link = document.querySelector("[data-support-link]");
  if (!link) return false;
  if (!SUPPORT_URL_RE.test(url)) { link.hidden = true; link.removeAttribute("href"); return false; }
  link.setAttribute("href", url);
  link.hidden = false;
  return true;
}

// [선택] Google AdSense — index.html 의 <meta name="market-pulse-adsense-id" content="ca-pub-..."> 에
// 본인 게시자 ID 를 넣을 때만 adsbygoogle.js 를 붙인다. 비어 있거나 형식이 틀리면 스크립트를 부르지 않아 광고 요청이 0건이다.
const ADSENSE_ID_RE = /^ca-pub-\d{10,20}$/;
const ADSENSE_META_NAME = "market-pulse-adsense-id";
function initAdsense() {
  const meta = document.querySelector('meta[name="' + ADSENSE_META_NAME + '"]');
  const id = meta ? (meta.getAttribute("content") || "").trim() : "";
  if (!ADSENSE_ID_RE.test(id)) return false;
  const s = document.createElement("script");
  s.async = true;
  s.setAttribute("crossorigin", "anonymous");
  s.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + encodeURIComponent(id);
  document.head.appendChild(s);
  return true;
}

/* ------------------------------ 시작 ------------------------------ */
const refreshBtn = $("#refresh-btn");
if (refreshBtn) refreshBtn.addEventListener("click", function () { loadData(true); });

(function init() {
  syncFoxBrand();
  syncFeedbackLinks();
  syncInquiryLinks();
  initAnalytics();
  initSupportLink();
  initAdsense();
  buildAllMenuPanel();
  bindTopNav();
  const initial = normalizeLocation();
  if (initial) { state.tab = initial.tab; state.sub[initial.tab] = initial.sub; if (initial.leadBoard) state.leadBoard = initial.leadBoard; }
  showTab(state.tab, { sub: state.sub[state.tab], silent: true });
  loadData(false);
  startLiveTimers();
})();

})();
