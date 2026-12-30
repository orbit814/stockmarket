(function () {
"use strict";

/* ==========================================================================
   마켓 펄스 (MARKET PULSE) — 5차 업그레이드 프론트엔드
   오르빗(ORBIT) 스타일 · 6개 탭: 브리핑 / 히트맵 / 스크리너 / 비교 / 거시 / 포트폴리오
   데이터: data/market_data.json (정적 JSON · GitHub Pages 호스팅)
   5차: 시그널 레이더 · 리스크-수익률 산점도 · 준실시간(자동 폴링·경과 시간·LIVE 보조 배지)
   ========================================================================== */

const WATCH_KEY = "market-dashboard:watch:v1";
const PORTFOLIO_KEY = "market-dashboard:portfolio:v1";
const LEGACY_WATCH_KEY_OLD = "market-dashboard:watch";
const COLORS = ["#4f46e5", "#e11d48", "#059669", "#d97706"];
const RET_KEYS = ["d1", "w1", "m1", "m3", "m6", "y1"];
const PERIOD_LABEL = { d1: "1일", w1: "1주", m1: "1개월", m3: "3개월", m6: "6개월", y1: "1년" };
const HEAT_SCALE = { d1: 3, w1: 7, m1: 12, m3: 22, m6: 35, y1: 60 };
const DAY_COUNT = { m1: 21, m3: 63, m6: 126, "1y": 252, "2y": 504 };
const TAB_KEYS = ["briefing", "heatmap", "screener", "compare", "macro", "portfolio"];
// 준실시간 보강: 정적 GitHub Pages 에서 가능한 최선의 UX
const DATA_URL = "./data/market_data.json";
const LIVE_FX_URL = "https://open.er-api.com/v6/latest/USD";
const LIVE_CRYPTO_URL = "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum&vs_currencies=usd&include_24hr_change=true";
const LIVE_TIMEOUT_MS = 3000;
const LIVE_REFRESH_MS = 60000;    // 환율·암호화폐 보조 피드 1분마다
const DATA_POLL_MS = 180000;      // market_data.json 자동 폴링 3분마다
const AGO_TICK_MS = 15000;        // '몇 분 전 갱신' 카운터 갱신
const RADAR_VISIBLE_LIMIT = 8;
const LEGACY_TABS = {
  home: "briefing", indicators: "macro", leaders: "heatmap", stock: "screener",
  research: "briefing", calendar: "briefing", watch: "portfolio",
};

let DATA = null;
let UNIVERSE = [];
let BY_SYMBOL = {};
let HIST = {};
let IND_BY_ID = {};

const state = {
  tab: "briefing",
  moversPeriod: "d1",
  moversUniverse: "stock",
  heatPeriod: "d1",
  heatDrill: null, // {groupKey, tileKey}
  screener: { market: "all", kind: "all", rsi: "all", nearHigh: false, sortKey: "d1", sortDir: "desc", view: "table", query: "" },
  compare: { period: "1y", symbols: [], query: "", autoFilled: false },
  macroPeriod: "1y",
  detail: { symbol: null, range: "2y" },
  portfolio: { period: "1y", query: "" },
  radar: { tab: "nearHigh", expanded: false },
  scatterMarket: "all",
};

// 준실시간 보조 피드 상태 (실패 시 null 로 두고 market_data.json 값 폴백)
const live = { fx: null, fxAt: null, btc: null, eth: null, cryptoAt: null, loadedAt: null };
let goldenCache = null;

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
  UNIVERSE = out;
  BY_SYMBOL = {};
  out.forEach(it => { BY_SYMBOL[it.symbol] = it; });
  HIST = (DATA && DATA.history) || {};
  IND_BY_ID = {};
  ((DATA && DATA.indicators) || []).forEach(i => { IND_BY_ID[i.id] = i; });
  goldenCache = null;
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
  if (min === max) { min -= 1; max += 1; }
  const range = max - min;
  min -= range * 0.07; max += range * 0.09;
  // 가격·지수처럼 모두 양수인 시리즈는 아래 여백이 음수로 내려가지 않게 0에서 멈춘다.
  if (!opts.zeroLine && rawMin >= 0 && min < 0) min = 0;
  const xOf = (i, n) => padL + (n <= 1 ? 0 : (i / (n - 1)) * (W - padL - padR));
  const yOf = v => padT + (1 - (v - min) / (max - min)) * (H - padT - padB);
  const fmtY = opts.fmtY || (v => (Math.abs(v) >= 1000 ? fmtNum(v, 0) : Number(v).toFixed(1)));
  let s = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + esc(opts.label || "차트") + '">';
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
  const ref = active.reduce((a, b) => (b.pts.length > a.pts.length ? b : a));
  const nRef = ref.pts.length;
  const idxs = nRef >= 3 ? [0, Math.floor((nRef - 1) / 2), nRef - 1] : [0, nRef - 1];
  idxs.forEach((idx, k) => {
    const p = ref.pts[idx];
    const xx = xOf(idx, nRef).toFixed(1);
    const anchor = idx === 0 ? "start" : (idx === nRef - 1 ? "end" : "middle");
    if (k === 1 && nRef >= 3 && idx === 0) return;
    s += '<text x="' + xx + '" y="' + (H - 7) + '" text-anchor="' + anchor + '" font-size="10.5" fill="#94a3b8">' + esc(opts.fmtX ? opts.fmtX(p.d) : shortDate(p.d)) + "</text>";
  });
  active.forEach(l => {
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
    s += '<circle cx="' + xOf(n - 1, n).toFixed(1) + '" cy="' + yOf(last.v).toFixed(1) + '" r="3.2" fill="#fff" stroke="' + l.color + '" stroke-width="2"/>';
  });
  s += "</svg>";
  return s;
}

function ringSvg(score) {
  const r = 44, c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, Number(score) || 0));
  const color = pct >= 70 ? "#dc2626" : pct >= 50 ? "#ea580c" : pct >= 30 ? "#d97706" : "#059669";
  const off = c * (1 - pct / 100);
  return '<svg viewBox="0 0 108 108" aria-hidden="true">' +
    '<circle cx="54" cy="54" r="' + r + '" fill="none" stroke="#e2e8f0" stroke-width="9"/>' +
    '<circle cx="54" cy="54" r="' + r + '" fill="none" stroke="' + color + '" stroke-width="9" stroke-linecap="round" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + off.toFixed(1) + '"/>' +
    "</svg>";
}

/* ------------------------------ 내비게이션 ------------------------------ */
function normalizeTabFromHash() {
  const h = String(location.hash || "").replace(/^#/, "");
  let key = "";
  if (h.indexOf("tab-") === 0) key = h.slice(4);
  else if (h.indexOf("/") === 0) key = h.slice(1).split(/[/?]/)[0];
  else key = h;
  if (LEGACY_TABS[key]) key = LEGACY_TABS[key];
  return TAB_KEYS.indexOf(key) >= 0 ? key : null;
}
function showTab(key, opts) {
  if (TAB_KEYS.indexOf(key) < 0) key = "briefing";
  state.tab = key;
  $$(".tab-section").forEach(el => el.classList.toggle("active", el.id === "tab-" + key));
  $$("[data-tab]").forEach(el => el.classList.toggle("active", el.getAttribute("data-tab") === key));
  if (!opts || !opts.silent) {
    // 탭에 들어올 때마다 관심종목·비교함·포트폴리오 최신 상태를 다시 그린다
    if (DATA) {
      if (key === "portfolio") renderPortfolio();
      else if (key === "compare") renderCompare();
    }
    window.scrollTo({ top: 0, behavior: "auto" });
    try { history.replaceState(null, "", "#tab-" + key); } catch (e) {}
  }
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

function radarCardHtml() {
  return '<section class="card card-pad radar-card" aria-label="오늘의 시그널 레이더" id="radar-card">' +
    '<div class="card-head" style="margin-bottom:10px"><div><h2 class="card-title">⚡ 오늘의 시그널 레이더</h2>' +
    '<p class="card-sub">추적 ' + UNIVERSE.length + "개 종목에서 자동으로 포착한 투자 참고 시그널 — 탭을 눌러 분류별로 보고, 카드 클릭 시 상세 모달이 열립니다.</p></div>" +
    '<span class="badge badge-indigo">자동 스캔</span></div>' +
    '<div id="radar-box">' + radarInnerHtml() + "</div></section>";
}

function renderRadar() {
  const box = $("#radar-box");
  if (box) box.innerHTML = radarInnerHtml();
}

function renderBriefing() {
  const el = $("#tab-briefing");
  if (!DATA) return;
  const r = DATA.risk || {};
  const b = r.briefing || {};
  const kpiIds = ["spx", "ndx", "kospi", "usdkrw", "us10y", "vix", "ixic", "kosdaq"];
  const kpis = kpiIds.map(id => kpiCardHtml(IND(id))).join("");

  const cps = (b.checkpoints || []).map(cp => {
    const toneLabel = { warn: "주의", watch: "관찰", good: "양호" }[cp.tone] || "관찰";
    const badge = cp.tone === "warn" ? "badge-bad" : cp.tone === "watch" ? "badge-warn" : "badge-good";
    return '<div class="briefing-checkpoint tone-' + esc(cp.tone || "watch") + '">' +
      '<div class="cp-head"><span class="badge ' + badge + '">' + toneLabel + '</span>' + esc(cp.label) + "</div>" +
      '<div class="cp-text">' + esc(cp.text) + "</div></div>";
  }).join("");

  const lines = [r.status_line, r.next_line, r.trend_line].filter(Boolean).map(t => "<li>" + esc(t) + "</li>").join("");

  const breadth = r.breadth || {};
  const bpct = isNum(breadth.pct) ? breadth.pct : null;
  const bd = breadth.breakdown || {};
  const breadthHtml = '<div class="card card-pad breadth-card">' +
    '<div class="card-head" style="margin-bottom:2px"><div><h3 class="card-title">📊 시장 폭 (Breadth)</h3><p class="card-sub">200일 이동평균선 위에 있는 추적 종목 비율</p></div>' +
    '<span class="badge ' + (bpct == null ? "badge-slate" : bpct >= 50 ? "badge-up" : "badge-down") + '">' + (bpct == null ? "—" : (bpct >= 50 ? "50% 이상" : "50% 미만")) + "</span></div>" +
    '<div class="breadth-top"><div class="breadth-pct num">' + (bpct == null ? "—" : bpct.toFixed(1) + "%") + "</div>" +
    '<div class="note num">' + (breadth.above != null ? breadth.above + " / " + breadth.total + " 종목" : "") + (breadth.date ? " · " + esc(breadth.date) + " 기준" : "") + "</div></div>" +
    '<div class="breadth-track" role="img" aria-label="시장 폭 ' + (bpct == null ? "—" : bpct + "%") + '"><i style="width:' + (bpct == null ? 0 : Math.max(0, Math.min(100, bpct))) + '%"></i><span class="mid"></span></div>' +
    '<div class="breadth-scale"><span>0% (위험)</span><span>50% 중립선</span><span>100% (강세)</span></div>' +
    '<div class="breadth-breakdown">' +
    (bd.stocks ? '<span class="chip">주식 ' + bd.stocks.above + "/" + bd.stocks.total + " · " + bd.stocks.pct + '%</span>' : "") +
    (bd.etfs ? '<span class="chip">ETF ' + bd.etfs.above + "/" + bd.etfs.total + " · " + bd.etfs.pct + '%</span>' : "") +
    "</div>" +
    '<p class="breadth-note">' + esc(breadth.source || "") + "</p></div>";

  // 상승/하락 주도주 Top 5
  const mvUniverse = UNIVERSE.filter(it => {
    if (state.moversUniverse === "all") return true;
    return it.kind === state.moversUniverse;
  }).filter(it => it.ret && isNum(it.ret[state.moversPeriod]));
  const sorted = mvUniverse.slice().sort((a, b2) => (b2.ret[state.moversPeriod] || 0) - (a.ret[state.moversPeriod] || 0));
  const top5 = sorted.slice(0, 5), bottom5 = sorted.slice(-5).reverse();
  function moverRow(it, idx, up) {
    const v = it.ret[state.moversPeriod];
    return '<button type="button" class="mover-row ' + (up ? "up" : "down") + '" data-action="open-detail" data-sym="' + esc(it.symbol) + '">' +
      '<span class="rank-badge num">' + (idx + 1) + "</span>" +
      '<span class="mover-main"><span class="mover-name">' + esc(stockName(it)) + '</span><span class="mover-sub">' + esc(displaySym(it.symbol)) + " · " + priceTxt(it.price, it.currency) + "</span></span>" +
      '<span class="mover-ret ' + (up ? "up" : "down") + '">' + fmtPct(v, 1) + "</span></button>";
  }
  const moversHead = '<div class="card-head"><div><h3 class="card-title">🚀 상승 · 하락 주도주 Top 5</h3><p class="card-sub">' +
    (state.moversUniverse === "stock" ? "미국 대형주 + 국내 대표주 " : state.moversUniverse === "etf" ? "추적 ETF " : "전체 추적 종목 ") +
    mvUniverse.length + "개 중 " + PERIOD_LABEL[state.moversPeriod] + " 수익률 순</p></div>" +
    '<div class="seg seg-sm" role="tablist" aria-label="주도주 기간">' +
    RET_KEYS.slice(0, 5).map(k => '<button type="button" class="' + (state.moversPeriod === k ? "active" : "") + '" data-action="set-period" data-set="moversPeriod" data-val="' + k + '">' + PERIOD_LABEL[k] + "</button>").join("") +
    "</div></div>" +
    '<div class="seg seg-sm" style="margin-bottom:10px" role="tablist" aria-label="주도주 대상">' +
    [["stock", "주식"], ["etf", "ETF"], ["all", "전체"]].map(x => '<button type="button" class="' + (state.moversUniverse === x[0] ? "active" : "") + '" data-action="set-period" data-set="moversUniverse" data-val="' + x[0] + '">' + x[1] + "</button>").join("") +
    "</div>";
  const moversHtml = '<div class="grid-2">' +
    '<div class="card card-pad"><h4 class="card-title" style="margin-bottom:6px"><span class="badge badge-up">▲ 상승</span> 상위 5</h4><div class="mover-list">' + top5.map((it, i) => moverRow(it, i, true)).join("") + "</div></div>" +
    '<div class="card card-pad"><h4 class="card-title" style="margin-bottom:6px"><span class="badge badge-down">▼ 하락</span> 하위 5</h4><div class="mover-list">' + bottom5.map((it, i) => moverRow(it, i, false)).join("") + "</div></div>" +
    "</div>";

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

  el.innerHTML =
    '<div class="page-head"><div><h1 class="page-title">📰 오늘의 브리핑</h1>' +
    '<p class="page-sub">' + esc(DATA.market_status || "시장 요약") + " · " + esc(r.as_of_label || "") + " · 규칙 기반 자동 요약</p></div>" +
    '<div class="page-head-right"><span class="badge badge-indigo">종합위험도 ' + esc(String(r.score != null ? r.score : "—")) + "점 · " + esc(r.zone || "") + "</span></div></div>" +
    '<div class="stack">' +
    '<section class="brief-hero" aria-label="시장 핵심 요약">' +
    '<div class="brief-hero-grid">' +
    '<div class="ring-wrap"><div class="ring">' + ringSvg(r.score) + '<div class="ring-center"><span class="ring-score num">' + esc(String(r.score != null ? r.score : "—")) + '</span><span class="ring-unit">/ 100</span></div></div>' +
    '<div class="ring-meta"><span class="ring-zone">종합위험도 · ' + esc(r.zone || "—") + '</span><span class="ring-regime">' + esc(r.regime || "—") + "</span>" +
    '<span class="note">' + (r.stage ? "경보 단계: " + esc(r.stage) : "") + (r.stage_since ? " (" + esc(r.stage_since) + "~)" : "") + "</span></div></div>" +
    "<div><h2 class=\"brief-headline\">" + esc(b.headline || r.headline || "시장 요약을 준비 중입니다") + "</h2>" +
    '<p class="brief-summary num">' + esc(b.summary || r.summary || "") + "</p>" +
    (lines ? '<ul class="brief-lines">' + lines + "</ul>" : "") +
    '<p class="brief-meta num">' + esc(b.asOfLabel || r.as_of_label || "") + " · " + esc(b.disclaimer || r.disclaimer || "참고용 정보이며 매수·매도 권유가 아닙니다.") + "</p></div>" +
    "</div>" +
    (cps ? '<div class="brief-cps">' + cps + "</div>" : "") +
    "</section>" +

    '<section aria-label="핵심 지표"><h2 class="section-title">핵심 지표 한눈에</h2><p class="section-sub">미국·한국 대표 지수, 환율, 금리, 변동성 — 값 옆 변화는 전일 대비입니다.</p>' +
    '<div class="grid-kpi" style="margin-top:10px">' + kpis + "</div></section>" +

    radarCardHtml() +

    '<section class="card card-pad" aria-label="주도주">' + moversHead + moversHtml + "</section>" +

    '<section aria-label="시장 폭">' + breadthHtml + "</section>" +

    '<section class="card card-pad" aria-label="주요 뉴스"><div class="card-head"><div><h2 class="card-title">🗞️ 주요 뉴스</h2><p class="card-sub">' + esc((DATA.news_meta || {}).source || "Google News RSS") + " · " + esc((DATA.news_meta || {}).fetchedAtLabel || "") + '</p></div></div><div class="news-grid">' + (news || '<div class="empty-state">표시할 뉴스가 없습니다.</div>') + "</div></section>" +

    '<section class="card card-pad" aria-label="다가오는 경제 일정"><div class="card-head"><div><h2 class="card-title">🗓️ 다가오는 경제 일정</h2><p class="card-sub">한국 시간(KST) 기준 · 공식 발표 일정 위주</p></div></div><div class="cal-list">' + calHtml + "</div></section>" +
    "</div>";
}

/* ==========================================================================
   ② 시장 · 섹터 히트맵
   ========================================================================== */
function heatColor(v, period) {
  if (!isNum(v)) return { bg: "#f1f5f9", fg: "#64748b" };
  const scale = HEAT_SCALE[period] || 10;
  const t = Math.min(1, Math.abs(v) / scale);
  if (Math.abs(v) < 0.0001) return { bg: "#f8fafc", fg: "#475569" };
  if (v > 0) return { bg: "hsl(2 76% " + (96 - t * 46).toFixed(0) + "%)", fg: t > 0.55 ? "#ffffff" : "#7f1d1d" };
  return { bg: "hsl(221 76% " + (96 - t * 45).toFixed(0) + "%)", fg: t > 0.55 ? "#ffffff" : "#1e3a8a" };
}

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

function renderHeatmap() {
  const el = $("#tab-heatmap");
  if (!DATA) return;
  const hm = setupHeatmapData();
  const p = state.heatPeriod;
  const pLabel = PERIOD_LABEL[p];

  const groupsHtml = (hm.groups || []).map(g => {
    const tiles = (g.tiles || []).map(t => {
      const v = t.ret ? t.ret[p] : null;
      const col = heatColor(v, p);
      const active = state.heatDrill && state.heatDrill.groupKey === g.key && state.heatDrill.tileKey === t.key;
      const kindLabel = t.kind === "stock" ? "종목" : t.kind === "etf" ? "ETF" : (t.market === "KR" ? "업종" : "섹터");
      return '<button type="button" class="heatmap-tile' + (active ? " active" : "") + '" data-action="heat-tile" data-group="' + esc(g.key) + '" data-key="' + esc(t.key) + '" data-kind="' + esc(t.kind) + '" data-symbol="' + esc(t.symbol || "") + '" ' +
        'style="background:' + col.bg + ';color:' + col.fg + '" aria-label="' + esc(t.label + " " + pLabel + " " + fmtPct(v)) + '">' +
        '<span class="ht-label">' + esc(t.label) + '</span>' +
        '<span><span class="ht-ret">' + fmtPct(v) + '</span> ' +
        '<span class="ht-sub" style="display:block">' + esc(kindLabel) + (t.count ? " · " + t.count + "종목" : "") + " · " + esc(t.sub || "") + "</span></span></button>";
    }).join("");
    return '<section class="card card-pad heatmap-group" aria-label="' + esc(g.title) + '">' +
      '<div class="card-head"><div><h2 class="card-title">' + esc(g.title) + "</h2>" +
      '<p class="card-sub">' + esc(g.subtitle || "") + "</p></div>" +
      '<span class="badge badge-slate num">' + pLabel + " 기준</span></div>" +
      '<div class="tiles">' + tiles + "</div></section>";
  }).join("");

  el.innerHTML =
    '<div class="page-head"><div><h1 class="page-title">🧭 시장 · 섹터 히트맵</h1>' +
    '<p class="page-sub">타일 색은 선택한 기간의 등락률 — 빨강은 상승, 파랑은 하락(한국식). 타일을 누르면 해당 섹터·종목을 자세히 봅니다.</p></div>' +
    '<div class="page-head-right"><div class="seg" role="tablist" aria-label="히트맵 기간">' +
    RET_KEYS.map(k => '<button type="button" class="' + (p === k ? "active" : "") + '" data-action="set-period" data-set="heatPeriod" data-val="' + k + '">' + PERIOD_LABEL[k] + "</button>").join("") +
    "</div></div></div>" +
    '<div class="stack">' +
    '<div class="heatmap-legend"><span>하락</span><span class="heat-legend-bar" aria-hidden="true"></span><span>상승</span>' +
    '<span class="note">· 색 농도는 절대 등락폭에 비례 (0% 근처는 옅은 회색)</span>' +
    '<span class="note">· 기준 ' + esc(kst(hm.asOf || ((DATA.leaders || {}).asOf))) + " KST</span></div>" +
    '<div id="heatmap-drill">' + heatDrillHtml() + "</div>" +
    groupsHtml +
    "</div>";

  const drillEl = $("#heatmap-drill");
  if (drillEl && drillEl.firstChild) {
    // 드릴다운이 열리면 화면 안으로 부드럽게 안내
  }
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
    memberTable = '<div class="drill-subhead">' + (t.kind === "sector" ? "이 섹터의 추적 종목 " + members.length + "개" : "구성 종목") + "</div>" +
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
    const h = HIST[sym];
    if (h && h.d && h.c) {
      etfChart = '<div class="drill-subhead">' + esc(stockName(BY_SYMBOL[sym])) + ' 최근 1년 추이</div><div class="chart-box">' +
        lineChartSvg([{ name: "가격", color: "#4f46e5", values: h.d.map((d, i) => ({ d: d, v: h.c[i] })).slice(-52), area: true }], { height: 150, label: stockName(BY_SYMBOL[sym]) + " 최근 1년" }) + "</div>";
    }
  }

  return '<div class="card card-pad drilldown" id="heatmap-drill-card">' +
    '<div class="drill-head"><div class="drill-title">' + esc(t.label) +
    '<span class="badge badge-indigo">' + (t.kind === "sector" ? "섹터" : t.kind === "etf" ? "ETF" : "종목") + "</span>" +
    (t.symbol ? '<span class="badge badge-slate num">' + esc(t.sub || t.symbol) + "</span>" : "") + "</div>" +
    '<div class="page-head-right"><button type="button" class="btn btn-sm" data-action="open-detail" data-sym="' + esc(t.symbol || (members[0] ? members[0].symbol : "")) + '"' + (t.symbol || members.length ? "" : " disabled") + '>상세 보기</button>' +
    '<button type="button" class="btn btn-sm" data-action="close-drill" aria-label="드릴다운 닫기">✕ 닫기</button></div></div>' +
    '<div class="drill-stats">' + stats + "</div>" + etfChart + memberTable + relatedHtml + "</div>";
}

/* ==========================================================================
   ③ 종목 스크리너 · 랭킹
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
  const cls = v <= 30 ? "down" : v >= 70 ? "up" : "";
  const tag = v <= 30 ? "과매도" : v >= 70 ? "과매수" : "";
  return '<span class="num ' + cls + '" style="font-weight:700">' + v.toFixed(1) + "</span>" + (tag ? ' <span class="badge badge-' + (v <= 30 ? "down" : "up") + '">' + tag + "</span>" : "");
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

function renderScreener() {
  const el = $("#tab-screener");
  if (!DATA) return;
  const s = state.screener;
  el.innerHTML =
    '<div class="page-head"><div><h1 class="page-title">🔍 종목 스크리너 · 랭킹</h1>' +
    '<p class="page-sub">미국 대형주·ETF와 국내 대표주·ETF ' + UNIVERSE.length + "개를 기간 수익률·RSI·52주 신고가 근접 조건으로 골라보세요.</p></div>" +
    '<div class="page-head-right"><div class="seg seg-sm" role="tablist" aria-label="보기 방식">' +
    '<button type="button" class="' + (s.view === "table" ? "active" : "") + '" data-action="set-view" data-val="table">▤ 테이블</button>' +
    '<button type="button" class="' + (s.view === "cards" ? "active" : "") + '" data-action="set-view" data-val="cards">▦ 카드</button>' +
    "</div></div></div>" +
    '<div class="card card-pad filter-card">' +
    '<div class="filter-row">' +
    '<div class="search-wrap"><input type="search" id="screener-search" class="input" placeholder="종목명 · 티커 · 섹터 검색 (예: 엔비디아, NVDA, 반도체)" value="' + esc(s.query) + '" aria-label="종목 검색"></div>' +
    '<div class="seg seg-sm" role="tablist" aria-label="시장 필터">' +
    [["all", "전체"], ["US", "미국"], ["KR", "국내"]].map(x => '<button type="button" class="' + (s.market === x[0] ? "active" : "") + '" data-action="filter" data-filter="market" data-val="' + x[0] + '">' + x[1] + "</button>").join("") +
    "</div>" +
    '<div class="seg seg-sm" role="tablist" aria-label="종류 필터">' +
    [["all", "전체"], ["stock", "주식"], ["etf", "ETF"]].map(x => '<button type="button" class="' + (s.kind === x[0] ? "active" : "") + '" data-action="filter" data-filter="kind" data-val="' + x[0] + '">' + x[1] + "</button>").join("") +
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
    scatterCardHtml() +
    '<div id="screener-results"></div>';
  renderScreenerResults();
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
        '<div class="sc-foot"><span>RSI ' + (rsi == null ? "—" : rsi.toFixed(1)) + "</span>" + posCellHtml(it) + "</div></div>";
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
    toast("스크리너 결과 CSV를 내려받았어요");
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

function renderCompare() {
  const el = $("#tab-compare");
  if (!DATA) return;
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

  el.innerHTML =
    '<div class="page-head"><div><h1 class="page-title">⚖️ 종목 비교</h1>' +
    '<p class="page-sub">2~4개 종목을 골라 시작값을 100으로 맞춘 정규화 수익률을 겹쳐 보고, 핵심 지표를 나란히 비교합니다.</p></div></div>' +
    '<div class="stack">' +
    '<div class="card card-pad">' +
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
    "</div>";
}

function compareChartHtml() {
  const c = state.compare;
  if (!c.symbols.length) return '<div class="empty-state"><b>비교할 종목을 2개 이상 선택해 주세요</b>검색창에서 종목을 추가하거나 빠른 선택 칩을 눌러 보세요.</div>';
  const lines = [];
  const legend = [];
  c.symbols.forEach((sym, i) => {
    const it = BY_SYMBOL[sym];
    const pts = normalizedSeries(sym, c.period);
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
    }) + "</div>" +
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
   ⑤ 거시 · 금리 · 환율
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
    }) + "</div></div>";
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

  const us10 = IND("us10y"), us2 = IND("us2y"), spread = IND("spread"), vix = IND("vix"), cnn = IND("cnn"),
    dxy = IND("dxy"), fx = IND("usdkrw"), wti = IND("wti");
  const gold = macroSeriesValue("gold"), copper = macroSeriesValue("copper"), btc = macroSeriesValue("btc");
  function indOpts(ind) {
    if (!ind) return null;
    return { value: ind.display, changes: ind.changes, series: seriesById(ind.id) };
  }
  const charts = [];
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
  if (vix) charts.push(macroChartCard(Object.assign({ title: "VIX (주식 변동성)", subtitle: "20 아래 안정 · 30 위 경계 · 단위 포인트", color: "#0ea5e9", fmtY: v => v.toFixed(0) }, indOpts(vix))));
  if (cnn) charts.push(macroChartCard(Object.assign({ title: "CNN 공포·탐욕지수", subtitle: "0~100 · 10 미만 극단 공포 주목", color: "#8b5cf6", fmtY: v => v.toFixed(0) }, indOpts(cnn))));
  if (dxy) charts.push(macroChartCard(Object.assign({ title: "달러인덱스 (DXY)", subtitle: "달러의 힘 — 높을수록 신흥국·원화 부담", color: "#059669", fmtY: v => v.toFixed(0) }, indOpts(dxy))));
  if (fx) charts.push(macroChartCard(Object.assign({ title: "원/달러 환율", subtitle: "KRW · 높을수록 원화 약세", color: "#d97706", fmtY: v => fmtNum(v, 0) + "원" }, indOpts(fx))));
  if (gold && seriesById("gold").length) charts.push(macroChartCard({ title: "금 (Gold 선물)", subtitle: "COMEX 금 선물 · 단위 $", color: "#ca8a04", value: gold.display, changes: gold.changes, series: seriesById("gold"), fmtY: v => "$" + fmtNum(v, 0) }));
  if (wti) charts.push(macroChartCard(Object.assign({ title: "WTI 유가", subtitle: "NYMEX WTI 선물 · 단위 $", color: "#dc2626", fmtY: v => "$" + v.toFixed(0) }, indOpts(wti))));
  if (copper && seriesById("copper").length) charts.push(macroChartCard({ title: "구리 (Copper 선물)", subtitle: "COMEX 구리 선물 · 단위 $", color: "#b45309", value: copper.display, changes: copper.changes, series: seriesById("copper"), fmtY: v => "$" + v.toFixed(2) }));
  if (btc && seriesById("btc").length) charts.push(macroChartCard({ title: "비트코인 (BTC)", subtitle: "BTC-USD · 단위 $", color: "#f97316", value: btc.display, changes: btc.changes, series: seriesById("btc"), fmtY: v => "$" + (v >= 1000 ? fmtNum(v, 0) : v.toFixed(0)) }));

  const mr = macroReads();
  const toneBadge = { good: "badge-good", neutral: "badge-slate", watch: "badge-warn", warn: "badge-bad" };
  const readsHtml = mr.reads.map(x => '<div class="read-row"><span class="read-area">' + esc(x.area) + '</span><span class="badge ' + toneBadge[x.tone] + '">' + esc(mr.toneWord[x.tone]) + '</span><span class="read-text">' + esc(x.text) + "</span></div>").join("");
  const vs = [["3m", "3개월"], ["6m", "6개월"], ["1y", "1년"], ["2y", "2년"], ["3y", "3년"]].map(x => '<button type="button" class="' + (state.macroPeriod === x[0] ? "active" : "") + '" data-action="set-period" data-set="macroPeriod" data-val="' + x[0] + '">' + x[1] + "</button>").join("");
  const groupsHtml = (r.groups || []).map(g => {
    const score = Math.max(0, Math.min(100, Number(g.score) || 0));
    return '<div class="group-bar"><div class="gb-top"><span>' + esc(g.label) + '</span><span class="gb-score">' + score + " · " + esc(g.level || "") + '</span></div><div class="meter"><span style="width:' + score + '%"></span></div></div>';
  }).join("");

  el.innerHTML =
    '<div class="page-head"><div><h1 class="page-title">🌐 거시 · 금리 · 환율</h1>' +
    '<p class="page-sub">금리·달러·환율·변동성·신용·원자재를 한 화면에서 보고 시장 국면을 해석합니다.</p></div>' +
    '<div class="page-head-right"><div class="seg seg-sm" role="tablist" aria-label="차트 기간">' + vs + "</div></div></div>" +
    '<div class="stack">' +
    '<section aria-label="핵심 지표 16개"><h2 class="section-title">핵심 지표</h2><p class="section-sub">각 카드는 1년 미니 차트 · 변화는 전일 / 1주 / 1개월 기준입니다.</p><div class="ind-grid" style="margin-top:10px">' + inds + "</div></section>" +

    '<section class="card card-pad" aria-label="시장 국면 해석"><div class="card-head"><div><h2 class="card-title">🧠 시장 국면 해석</h2>' +
    '<p class="card-sub">' + esc(r.regime || "") + " · " + esc(r.as_of_label || "") + " · 규칙 기반 자동 해석(참고용)</p></div>" +
    '<span class="badge ' + (r.score >= 50 ? "badge-warn" : "badge-good") + '">종합위험도 ' + esc(String(r.score != null ? r.score : "—")) + "점 · " + esc(r.zone || "") + "</span></div>" +
    '<p style="margin:0 0 8px;font-size:13.5px;font-weight:700;color:var(--ink)">' + esc(r.headline || "") + "</p>" +
    '<p class="note" style="margin:0 0 12px">' + esc(r.summary || "") + "</p>" +
    '<div class="group-bars" style="margin-bottom:14px">' + groupsHtml + "</div>" +
    '<div class="read-list">' + readsHtml + "</div>" +
    (r.next_line ? '<p class="note" style="margin:12px 0 0;padding-top:10px;border-top:1px solid var(--line-soft)">' + esc(r.next_line) + (r.trend_line ? " · " + esc(r.trend_line) : "") + "</p>" : "") +
    "</section>" +

    '<section aria-label="거시 차트"><h2 class="section-title">금리 · 달러 · 변동성 · 원자재 차트</h2><p class="section-sub">' + esc({ "3m": "3개월", "6m": "6개월", "1y": "1년", "2y": "2년", "3y": "3년" }[state.macroPeriod] || "1년") + ' 일간 추이 · 출처 Yahoo Finance · FRED · CNN</p>' +
    '<div class="grid-2" style="margin-top:10px">' + charts.join("") + "</div></section>" +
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
      '<div class="wc-head"><div style="min-width:0"><div class="wc-name">' + esc(stockName(it)) + '</div><div class="sc-sym">' + esc(displaySym(sym)) + " · " + (it.market === "US" ? "미국" : "국내") + " " + (it.kind === "etf" ? "ETF" : "주식") + " · RSI " + rsi + "</div></div>" +
      '<button type="button" class="star-btn on" data-action="toggle-watch" data-sym="' + esc(sym) + '" data-watch-label="star" aria-label="관심종목에서 빼기" aria-pressed="true">★</button></div>' +
      '<div class="wc-price num">' + priceTxt(it.price, it.currency) + "</div>" +
      '<div class="wc-rets">' + ["d1", "m1", "y1"].map(k => '<span class="delta-chip ' + pctCls(it.ret ? it.ret[k] : null) + '">' + PERIOD_LABEL[k] + " " + fmtPct(it.ret ? it.ret[k] : null) + "</span>").join("") + "</div>" +
      '<div class="wc-spark">' + spark + "</div></div>";
  }).join("") + "</div>" : '<div class="empty-state"><b>아직 관심종목이 없어요</b>스크리너에서 ☆ 아이콘을 누르거나 종목 상세 창에서 "☆ 관심 추가"를 누르면 여기에 모입니다.</div>';

  // 포트폴리오 편집기 행
  const pfRows = portfolio.length ? portfolio.map(row => {
    const it = BY_SYMBOL[row.symbol];
    return '<div class="pf-row"><div class="pf-main"><div class="pf-name">' + esc(it ? stockName(it) : row.symbol) + '</div><div class="pf-sym">' + esc(displaySym(row.symbol)) + (it ? " · " + (it.market === "US" ? "미국" : "국내") + " " + (it.kind === "etf" ? "ETF" : "주식") : "") + "</div></div>" +
      '<span class="pf-weight-wrap"><input type="number" class="input pf-weight num" data-pf-weight="' + esc(row.symbol) + '" min="0" max="100" step="1" value="' + esc(String(row.weight)) + '" aria-label="' + esc(it ? stockName(it) : row.symbol) + ' 비중 %"><span class="pf-unit">%</span></span>' +
      '<button type="button" class="star-btn" data-action="pf-remove" data-sym="' + esc(row.symbol) + '" aria-label="포트폴리오에서 빼기" title="빼기">✕</button></div>';
  }).join("") : '<div class="pf-empty">아직 담은 종목이 없습니다. 아래에서 종목을 검색해 추가하거나 관심종목에서 불러오세요.</div>';

  el.innerHTML =
    '<div class="page-head"><div><h1 class="page-title">💼 관심종목 · 포트폴리오</h1>' +
    '<p class="page-sub">관심종목은 이 브라우저에 저장되고, 포트폴리오 비중을 넣으면 과거 1~2년 합산 수익률을 백테스트합니다.</p></div></div>' +
    '<div class="stack">' +
    '<section class="card card-pad" aria-label="관심종목"><div class="card-head"><div><h2 class="card-title">⭐ 관심종목 <span class="badge badge-slate num">' + watchSymbols.length + '개</span></h2>' +
    '<p class="card-sub">스크리너·히트맵·종목 상세의 ☆ 버튼으로 추가 · 브라우저(localStorage)에 저장</p></div>' +
    '<div class="page-head-right">' + (watchSymbols.length ? '<button type="button" class="btn btn-sm btn-soft" data-action="watch-to-pf">관심종목을 포트폴리오로 불러오기</button>' : "") + "</div></div>" + watchHtml + "</section>" +

    '<section aria-label="포트폴리오 백테스트"><div class="portfolio-layout">' +
    '<div class="card card-pad"><div class="card-head"><div><h2 class="card-title">🧮 포트폴리오 구성</h2><p class="card-sub">종목별 비중(%)을 입력하세요. 합계가 100%가 아니면 자동 정규화합니다.</p></div></div>' +
    '<div class="compare-picker"><div class="search-wrap"><input type="search" id="pf-search" class="input" placeholder="종목 추가 검색 (예: AAPL, 삼성전자, QQQ)" value="' + esc(pf.query) + '" aria-label="포트폴리오 종목 검색" autocomplete="off"></div><div id="pf-suggest" class="suggest-list" hidden></div></div>' +
    '<div id="pf-rows" class="mt-8">' + pfRows + "</div>" +
    '<div class="pf-actions"><button type="button" class="btn btn-sm" data-action="pf-equal">⚖️ 동일비중으로 맞추기</button>' +
    '<button type="button" class="btn btn-sm btn-danger" data-action="pf-clear">비우기</button></div></div>' +
    '<div class="card card-pad"><div class="card-head"><div><h2 class="card-title">📈 합산 수익률 백테스트</h2><p class="card-sub">시작값 100 · 배당 재투자 미반영 가격 수익률 · 일간 종가 기준</p></div>' +
    '<div class="seg seg-sm" role="tablist" aria-label="백테스트 기간"><button type="button" class="' + (pf.period === "1y" ? "active" : "") + '" data-action="pf-period" data-val="1y">1년</button><button type="button" class="' + (pf.period === "2y" ? "active" : "") + '" data-action="pf-period" data-val="2y">2년</button></div></div>' +
    '<div id="pf-result">' + portfolioResultHtml() + "</div></div>" +
    "</div></section></div>";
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
    '<div class="chart-box" id="portfolio-chart">' + lineChartSvg(lines, { height: 280, label: "포트폴리오 백테스트", fmtY: v => v.toFixed(0), fmtX: d => shortDate(d) }) + "</div>" +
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

function detailChartHtml(sym, range) {
  const it = BY_SYMBOL[sym];
  const h = HIST[sym];
  if (h && h.d && h.c && h.c.length >= 2) {
    const n = range === "1y" ? Math.min(52, h.d.length) : h.d.length;
    const d = h.d.slice(-n);
    const vals = arr => (arr || []).slice(-n);
    const lines = [
      { name: "가격", color: "#4f46e5", values: d.map((x, i) => ({ d: x, v: vals(h.c)[i] })).filter(p => isNum(p.v)), width: 2.2 },
    ];
    if (h.ma50) lines.push({ name: "50일선", color: "#f59e0b", values: d.map((x, i) => ({ d: x, v: vals(h.ma50)[i] })).filter(p => isNum(p.v)), width: 1.5 });
    if (h.ma200) lines.push({ name: "200일선", color: "#94a3b8", values: d.map((x, i) => ({ d: x, v: vals(h.ma200)[i] })).filter(p => isNum(p.v)), width: 1.5 });
    const fmtY = it && it.currency === "KRW" ? (v => fmtNum(v, 0)) : (v => (Math.abs(v) >= 100 ? fmtNum(v, 0) : fmtNum(v, 2)));
    return '<div class="chart-legend"><span class="lg"><span class="sw" style="background:#4f46e5"></span>종가</span><span class="lg"><span class="sw" style="background:#f59e0b"></span>50일선</span><span class="lg"><span class="sw" style="background:#94a3b8"></span>200일선</span></div>' +
      '<div class="chart-box">' + lineChartSvg(lines, { height: 230, label: stockName(it) + " 차트", fmtY: fmtY, fmtX: d2 => shortDate(d2) }) + "</div>";
  }
  // 히스토리가 없으면 일간 종가로 대체
  const daily = DATA.daily || {};
  const market = it && it.market === "KR" ? "KR" : "US";
  const dates = (daily.dates || {})[market] || [];
  const closes = (daily.closes || {})[sym] || [];
  const pts = dates.map((x, i) => ({ d: x, v: closes[i] })).filter(p => isNum(p.v));
  if (pts.length >= 2) {
    return '<div class="chart-legend"><span class="lg"><span class="sw" style="background:#4f46e5"></span>종가</span></div><div class="chart-box">' +
      lineChartSvg([{ name: "가격", color: "#4f46e5", values: pts.slice(-(range === "1y" ? 252 : 504)), area: true, width: 2.2 }], { height: 230, label: stockName(it) + " 차트" }) + "</div>";
  }
  return '<div class="chart-empty">차트 데이터가 부족합니다.</div>';
}

function detailStatsHtml(it) {
  const ret = it.ret || {};
  const md = it.maDev || {};
  const rsi = isNum(it.rsi14) ? it.rsi14 : null;
  const rsiTone = rsi == null ? "" : rsi <= 30 ? '<span class="badge badge-down">과매도</span>' : rsi >= 70 ? '<span class="badge badge-up">과매수</span>' : '<span class="badge badge-slate">중립</span>';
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
    '<div class="detail-chart-head"><div class="chart-legend" style="margin:0"><span class="note">주간 종가 기준 2년 차트 · 이동평균선 포함</span></div>' +
    '<div class="seg seg-sm" role="tablist" aria-label="차트 기간"><button type="button" class="' + (state.detail.range === "1y" ? "active" : "") + '" data-action="detail-range" data-val="1y">1년</button><button type="button" class="' + (state.detail.range === "2y" ? "active" : "") + '" data-action="detail-range" data-val="2y">2년</button></div></div>' +
    detailChartHtml(sym, state.detail.range) +
    detailStatsHtml(it) + newsHtml +
    '<p class="note mt-12">' + esc(it.source ? "출처: " + it.source + " · " : "") + "투자 판단의 참고용이며 매수·매도 권유가 아닙니다.</p>" +
    "</div></div>";
  document.body.style.overflow = "hidden";
}
function openDetail(sym) {
  if (!BY_SYMBOL[sym]) return;
  state.detail.symbol = sym;
  state.detail.range = "2y";
  renderDetailModal();
}
function closeDetail() {
  state.detail.symbol = null;
  const root = $("#modal-root");
  if (root) root.innerHTML = "";
  document.body.style.overflow = "";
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

function loadLiveFeeds() {
  // 오프라인(브라우저가 offline)이면 요청 자체를 하지 않아 콘솔 오류 없이 저장값을 유지한다.
  if (typeof navigator !== "undefined" && navigator.onLine === false) { renderLiveStrip(); return Promise.resolve(); }
  const fxJob = fetchJsonTimeout(LIVE_FX_URL, LIVE_TIMEOUT_MS).then(j => {
    const v = j && j.rates ? Number(j.rates.KRW) : NaN;
    if (isFinite(v) && v > 0) {
      live.fx = Math.round(v * 100) / 100;
      live.fxAt = new Date();
      live.loadedAt = new Date();
    }
  }).catch(() => {});
  const cgJob = fetchJsonTimeout(LIVE_CRYPTO_URL, LIVE_TIMEOUT_MS).then(j => {
    const b = j && j.bitcoin, e = j && j.ethereum;
    if (b && isFinite(Number(b.usd))) {
      live.btc = { usd: Number(b.usd), chg: isFinite(Number(b.usd_24h_change)) ? Number(b.usd_24h_change) : null };
    }
    if (e && isFinite(Number(e.usd))) {
      live.eth = { usd: Number(e.usd), chg: isFinite(Number(e.usd_24h_change)) ? Number(e.usd_24h_change) : null };
    }
    if (b || e) { live.cryptoAt = new Date(); live.loadedAt = new Date(); }
  }).catch(() => {});
  return Promise.all([fxJob, cgJob]).then(() => { renderLiveStrip(); });
}

function nowClockKst() {
  try {
    return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date());
  } catch (e) { return ""; }
}
function liveBadgeHtml(isLive) {
  return isLive ? '<span class="live-badge">LIVE</span>' : '<span class="live-badge static">저장값</span>';
}
function renderLiveStrip() {
  const box = $("#live-strip");
  if (!box || !DATA) return;
  const fxInd = IND("usdkrw");
  const btcStatic = macroSeriesValue("btc");
  const items = [];
  if (live.fx != null) {
    items.push('<span class="live-item" data-live="fx"><span class="live-label">USD/KRW</span><b class="num">' + fmtNum(live.fx, 1) + "원</b>" + liveBadgeHtml(true) + "</span>");
  } else if (fxInd && isNum(fxInd.value)) {
    items.push('<span class="live-item" data-live="fx"><span class="live-label">USD/KRW</span><b class="num">' + esc(fxInd.display || fmtNum(fxInd.value, 0) + "원") + "</b>" + liveBadgeHtml(false) + "</span>");
  }
  function cryptoItem(label, key, liveVal, staticVal, staticDisplay) {
    if (liveVal && isNum(liveVal.usd)) {
      const chg = isNum(liveVal.chg) ? ' <small class="num ' + pctCls(liveVal.chg) + '">' + fmtPct(liveVal.chg, 1) + "</small>" : "";
      return '<span class="live-item" data-live="' + key + '"><span class="live-label">' + label + '</span><b class="num">$' + fmtNum(liveVal.usd, liveVal.usd >= 1000 ? 0 : 1) + "</b>" + chg + liveBadgeHtml(true) + "</span>";
    }
    if (staticVal != null) {
      return '<span class="live-item" data-live="' + key + '"><span class="live-label">' + label + '</span><b class="num">' + esc(staticDisplay) + "</b>" + liveBadgeHtml(false) + "</span>";
    }
    return "";
  }
  items.push(cryptoItem("BTC", "btc", live.btc, btcStatic ? btcStatic.value : null, btcStatic ? btcStatic.display : ""));
  items.push(cryptoItem("ETH", "eth", live.eth, null, ""));
  const anyLive = live.fx != null || live.btc != null || live.eth != null;
  const note = anyLive
    ? '<span class="live-note">실시간 보조 피드 · ' + esc(nowClockKst()) + " 조회 · 1분마다 자동 재조회</span>"
    : '<span class="live-note">실시간 보조 피드 연결 대기 — 연결되면 LIVE 배지가 표시되고, 지금은 market_data.json 저장값입니다</span>';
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
    { t: "🔄 데이터는 어떻게 최신으로 유지되나요?",
      b: "이 페이지는 빌드 없는 정적 사이트(GitHub Pages)라서 서버가 따로 없습니다. 대신 GitHub Actions 워크플로우가 <b>평일 장중 30분~1시간 간격</b>으로 <code>scripts/update_market.py</code> 를 실행해 공개 시세·지수·뉴스·환율 등을 모으고, 결과를 <code>data/market_data.json</code> 에 커밋·푸시합니다. 페이지는 그 JSON 한 파일을 읽어 화면을 그립니다." },
    { t: "⚡ 실시간 연동이 동작하는 원리",
      b: "브라우저가 열려 있는 동안 ① <b>3분마다</b> <code>data/market_data.json</code> 을 자동으로 다시 확인해 새 커밋이 있으면 화면을 조용히 갱신하고, ② 환율(USD/KRW)과 BTC·ETH 는 CORS 가 열린 무료 공개 API(<code>open.er-api.com</code>, <code>api.coingecko.com</code>)를 <b>3초 타임아웃</b>으로 조회해 상단 <span class=\"live-badge\">LIVE</span> 배지로 보여줍니다. ③ 실시간 피드가 실패하거나 오프라인이면 오류 없이 조용히 <code>market_data.json</code> 의 저장값(배지 “저장값”)을 그대로 유지합니다." },
    { t: "🕒 '몇 분 전 갱신' 배지와 데이터 새로고침 버튼",
      b: "상단의 <b>↻ 데이터 새로고침</b>을 누르면 <code>./data/market_data.json?t=현재시각</code> 처럼 캐시를 피하는 주소로 즉시 다시 불러옵니다. 상태 줄의 <b>⏱ 몇 분 전 갱신</b> 배지는 마지막 데이터 갱신 시각으로부터 지난 시간을 15초마다 다시 계산해 보여줍니다." },
    { t: "⚙️ 자동 갱신(Actions)을 켜는 법",
      b: "저장소가 <b>Public</b> 이어야 GitHub Pages 무료 주소(<code>https://yunho417.github.io/stockmarket/</code>)가 열립니다. Settings → Pages → Branch <code>main</code> / <code>/ (root)</code> 로 켜고, 저장소의 <code>.github/update-market.yml.template</code> 내용을 GitHub 웹에서 <code>.github/workflows/update-market.yml</code> 로 만들어 커밋하면 평일 자동 갱신이 돌기 시작합니다. Actions 탭에서 <b>Run workflow</b> 로 직접 실행할 수도 있습니다." },
  ];
  root.innerHTML = '<div class="modal-backdrop" data-action="close-modal">' +
    '<div class="detail-dialog help-dialog" role="dialog" aria-modal="true" aria-label="사용 안내" data-dialog="1">' +
    '<div class="modal-head"><div><h2 class="modal-title">❓ 마켓 펄스 사용 안내</h2>' +
    '<div class="modal-sub"><span>데이터 갱신 · 준실시간 연동이 동작하는 원리 · 자동 갱신 켜는 법</span></div></div>' +
    '<button type="button" class="modal-close" data-action="close-modal" aria-label="닫기">✕</button></div>' +
    help.map(x => '<section class="help-section"><h3>' + x.t + "</h3><p>" + x.b + "</p></section>").join("") +
    '<p class="note mt-12">모든 수치는 참고용 정보이며 매수·매도 권유가 아닙니다. · 이 안내는 헤더의 <b>?</b> 버튼으로 언제든 다시 열 수 있습니다.</p>' +
    "</div></div>";
  document.body.style.overflow = "hidden";
}

/* ==========================================================================
   렌더링 · 이벤트
   ========================================================================== */
function renderStatus() {
  if (!DATA) return;
  const sl = $("#status-line"), ul = $("#updated-line"), fl = $("#footer-line"), ab = $("#as-of-badge");
  if (sl) sl.textContent = (DATA.market_status || "시장 지표") + " · 마지막 갱신 " + kstFull(DATA.updated_at);
  if (ul) ul.textContent = "미국 마감·한국 장중 시세 혼재 · 항목별 기준시각·지연 여부 표시";
  if (ab) ab.textContent = "기준 " + kst(DATA.updated_at);
  if (fl) fl.textContent = "마지막 갱신 " + (DATA.updated_at_kst || kstFull(DATA.updated_at)) + " · 데이터 기준시각과 출처는 각 섹션에 표시했습니다. · 매수·매도 권유가 아닌 참고용 정보입니다.";
  const upd = DATA.update_status || {};
  const failed = Object.keys(upd.sources || {}).filter(k => String(upd.sources[k]).indexOf("fallback") === 0);
  const FRIENDLY_SRC = {
    "fred:DGS2": "미국 2년물 금리(FRED)", "fred:BAMLH0A0HYM2": "하이일드 스프레드(FRED)",
    "fred:BAMLC0A0CM": "투자등급 스프레드(FRED)", "cnbc:US2Y": "미국 2년물 실시간(CNBC)",
    "yahoo:^TNX": "미국 10년물", "yahoo:^VIX": "VIX", "yahoo:^MOVE": "MOVE", "yahoo:^GSPC": "S&P 500",
    "yahoo:^NDX": "나스닥100", "yahoo:^IXIC": "나스닥 종합", "yahoo:^KS11": "코스피", "yahoo:^KQ11": "코스닥",
    "yahoo:CL=F": "WTI 유가", "yahoo:DX-Y.NYB": "달러인덱스", "yahoo:KRW=X": "원/달러 환율",
    "yahoo:GC=F": "금(GC=F)", "yahoo:HG=F": "구리(HG=F)", "yahoo:BTC-USD": "비트코인",
    "yahoo:leaders": "종목·ETF 시세", "yahoo:fundamentals": "분기 PER",
  };
  const banner = $("#alert-banner");
  if (banner) {
    if (failed.length) {
      banner.hidden = false;
      banner.textContent = "일부 데이터 소스가 일시적으로 응답하지 않아 직전 값을 유지했습니다: " + failed.map(k => FRIENDLY_SRC[k] || k).join(", ") + " (⤾ 새로고침으로 다시 시도할 수 있어요)";
    } else { banner.hidden = true; }
  }
  updateLiveAgo();
  renderLiveStrip();
}

function renderAll() {
  if (!DATA) return;
  buildUniverse();
  renderStatus();
  renderBriefing();
  renderHeatmap();
  renderScreener();
  renderCompare();
  renderMacro();
  renderPortfolio();
  showTab(state.tab, { silent: true });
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
  if (action === "set-period") {
    const set = el.getAttribute("data-set"), val = el.getAttribute("data-val");
    if (set && val) {
      state[set] = val;
      if (set === "moversPeriod" || set === "moversUniverse") renderBriefing();
      else if (set === "heatPeriod") renderHeatmap();
      else if (set === "macroPeriod") renderMacro();
    }
    return;
  }
  if (action === "heat-tile") {
    const groupKey = el.getAttribute("data-group"), tileKey = el.getAttribute("data-key");
    const kind = el.getAttribute("data-kind"), symbol = el.getAttribute("data-symbol");
    if (kind === "stock" || kind === "etf") {
      if (symbol && BY_SYMBOL[symbol]) openDetail(symbol);
      else if (tileKey && BY_SYMBOL[tileKey]) openDetail(tileKey);
      return;
    }
    if (state.heatDrill && state.heatDrill.groupKey === groupKey && state.heatDrill.tileKey === tileKey) {
      state.heatDrill = null;
    } else {
      state.heatDrill = { groupKey: groupKey, tileKey: tileKey };
    }
    renderHeatmap();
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
    renderDetailModal(); return;
  }
  if (action === "add-compare") {
    const sym = el.getAttribute("data-sym");
    closeDetail();
    state.tab = "compare";
    addCompare(sym);
    showTab("compare");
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
    savePortfolio(); renderPortfolio(); toast("관심종목을 포트폴리오에 불러왔어요"); return;
  }
  if (action === "open-detail-ind") {
    // 지표 카드는 클릭 시 거시 탭으로 안내
    showTab("macro");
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
    const mr = $("#modal-root");
    if (state.detail.symbol || (mr && mr.firstChild)) closeDetail();
    const cs = $("#compare-suggest"); if (cs) cs.hidden = true;
    const ps = $("#pf-suggest"); if (ps) ps.hidden = true;
  }
  if (ev.key === "Enter" && ev.target instanceof Element && ev.target.classList.contains("stock-card")) {
    const sym = ev.target.getAttribute("data-sym");
    if (sym) openDetail(sym);
  }
});

window.addEventListener("hashchange", function () {
  const key = normalizeTabFromHash();
  if (!key) return;
  if (key !== state.tab) showTab(key);
  else window.scrollTo({ top: 0, behavior: "auto" });
});

/* ------------------------------ 시작 ------------------------------ */
const refreshBtn = $("#refresh-btn");
if (refreshBtn) refreshBtn.addEventListener("click", function () { loadData(true); });

(function init() {
  const initial = normalizeTabFromHash();
  if (initial) state.tab = initial;
  showTab(state.tab, { silent: true });
  loadData(false);
  startLiveTimers();
})();

})();
