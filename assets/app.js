(function(){
"use strict";

/* ------------------------------------------------------------------ *
 *  시장 지표 대시보드 — data/market_data.json 기반 렌더러
 *  (원본 스냅샷의 디자인·탭 구성·상호작용을 그대로 유지)
 * ------------------------------------------------------------------ */

var DATA = null;
var state = {
  indPeriod: "1y",
  leaderPeriod: "d1",
  treemapCount: 30,
  treemapExpanded: false,
  insightOpen: false,
  ytdUniverse: "sp500",
  ytdSide: "top",
  newsMode: "latest",
  newsCat: "전체",
  newsQuery: "",
  archiveMonth: null,
  calQuery: "",
  calCountry: "전체",
  calMajor: false,
  calSelected: null,
  calMonth: null,
  stockQuery: "",
  detailSymbol: null,
  detailRange: "2y",
  watchPeriod: "ytd",
  watchIndPeriod: "6m",
  leaderMarket: "all",
  stockMarket: "all"
};
var WATCH_KEY = "market-dashboard:watch:v1";
var SETTINGS_KEY = "market-dashboard:settings:v1";
var ALERTS_KEY = "market-dashboard:alerts:v1";
var watchlist = { indicators: [], symbols: [] };
var settings = { refreshMin: 0 };
var alertRules = [];
var refreshTimer = null;
var newsTimer = null;
var calTimer = null;

/* ---------------------------- 공통 유틸 ---------------------------- */
function $(s, r){ return (r || document).querySelector(s); }
function $$(s, r){ return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
function esc(s){ return String(s == null ? "" : s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }
function kst(iso){
  if(!iso) return "—";
  try{
    return new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false}).format(new Date(iso)) + " KST";
  }catch(e){ return iso; }
}
function kstDate(iso){
  if(!iso) return "—";
  try{
    return new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",year:"numeric",month:"numeric",day:"numeric"}).format(new Date(iso));
  }catch(e){ return iso; }
}
function norm(s){ return String(s || "").toLowerCase().replace(/[\s\-_·.,'’"()[\]·:：!?]+/g,""); }
function pctTxt(v){ return (v == null || !isFinite(v)) ? "—" : ((v > 0 ? "+" : "") + Number(v).toFixed(1) + "%"); }
function priceTxt(v, currency){
  if(v == null || !isFinite(v)) return "가격 —";
  if(currency === "KRW") return Number(v).toLocaleString("ko-KR",{maximumFractionDigits:0}) + "원";
  return "$" + Number(v).toLocaleString("ko-KR",{minimumFractionDigits:2,maximumFractionDigits:2});
}
function kstKey(ms){ var d = new Date(ms + 9 * 3600000); return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0"); }
function parseKstDate(iso){ try{ return new Date(iso).getTime(); }catch(e){ return NaN; } }
function retClass(v){ return (v == null || v === 0) ? "dim" : (v > 0 ? "up" : "down"); }

/* ---------------------------- 로컬 저장 ---------------------------- */
function loadWatch(){
  try{
    var w = JSON.parse(localStorage.getItem(WATCH_KEY) || "{}");
    return { indicators: Array.isArray(w.indicators) ? w.indicators : [], symbols: Array.isArray(w.symbols) ? w.symbols : [] };
  }catch(e){ return { indicators: [], symbols: [] }; }
}
function saveWatch(){ try{ localStorage.setItem(WATCH_KEY, JSON.stringify(watchlist)); }catch(e){} }
function loadSettings(){
  try{
    var s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    return { refreshMin: Number(s.refreshMin) || 0 };
  }catch(e){ return { refreshMin: 0 }; }
}
function saveSettings(){ try{ localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); }catch(e){} }
function loadAlerts(){
  try{
    var arr = JSON.parse(localStorage.getItem(ALERTS_KEY) || "[]");
    if(!Array.isArray(arr)) return [];
    return arr.filter(function(r){ return r && typeof r.metric === "string" && isFinite(Number(r.value)); })
      .map(function(r){ return { id: String(r.id || ("r" + Math.random().toString(36).slice(2, 8))), metric: r.metric,
        op: r.op === "<=" ? "<=" : ">=", value: Number(r.value), enabled: r.enabled !== false }; });
  }catch(e){ return []; }
}
function saveAlerts(){ try{ localStorage.setItem(ALERTS_KEY, JSON.stringify(alertRules)); }catch(e){} }
function toggleWatchIndicator(id){
  var i = watchlist.indicators.indexOf(id);
  if(i >= 0) watchlist.indicators.splice(i, 1); else watchlist.indicators.push(id);
  saveWatch();
}
function toggleWatchSymbol(sym){
  var i = watchlist.symbols.indexOf(sym);
  if(i >= 0) watchlist.symbols.splice(i, 1); else watchlist.symbols.push(sym);
  saveWatch();
}
function findStock(sym){
  var L = (DATA && DATA.leaders) || {};
  return (L.mega || []).filter(function(m){ return m.symbol === sym; })[0]
      || (L.etfs || []).filter(function(e){ return e.symbol === sym; })[0]
      || (L.kr || []).filter(function(k){ return k.symbol === sym; })[0] || null;
}
function stockName(item){ return item.name || item.theme || item.symbol; }
function itemMarket(it){ return (it && it.market) || "US"; }
function displaySymbol(sym){ return String(sym || "").replace(/\.(KS|KQ)$/i, ""); }
function marketSymbolText(it){ return itemMarket(it) === "KR" ? displaySymbol(it.symbol) : it.symbol; }
function usStocks(){ return ((DATA && DATA.leaders) || {}).mega || []; }
function usEtfs(){ return ((DATA && DATA.leaders) || {}).etfs || []; }
function krItems(){ return ((DATA && DATA.leaders) || {}).kr || []; }
function krStocks(){ return krItems().filter(function(k){ return k.kind !== "etf"; }); }
function krEtfs(){ return krItems().filter(function(k){ return k.kind === "etf"; }); }
function allStocks(){ return usStocks().concat(krStocks()); }
function allEtfs(){ return usEtfs().concat(krEtfs()); }
function marketFilteredEtfs(filter){
  if(filter === "kr") return krEtfs();
  if(filter === "us") return usEtfs();
  return usEtfs().concat(krEtfs());
}

/* ---------------------------- 데이터 로드 ---------------------------- */
function loadData(force){
  var url = "data/market_data.json" + (force ? ("?t=" + Date.now()) : "");
  return fetch(url, {cache: "no-store"}).then(function(r){
    if(!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }).then(function(d){
    DATA = d;
    watchlist = loadWatch();
    settings = loadSettings();
    alertRules = loadAlerts();
    window.__MARKET_DATA__ = d;
    renderAll();
    scheduleRefresh();
  }).catch(function(err){
    var home = document.getElementById("tab-home");
    if(home && !DATA){
      home.innerHTML = '<div class="error-box"><b>데이터를 불러오지 못했습니다.</b> (' + esc(err.message) + ')<br>'
        + '이 페이지는 GitHub Pages 같은 웹 서버에서 열어야 <code>data/market_data.json</code> 을 읽을 수 있습니다. '
        + '로컬에서 열었다면 <code>python3 -m http.server</code> 로 확인해 보세요.</div>';
    }
    var sl = document.getElementById("status-line");
    if(sl) sl.textContent = "데이터 불러오기 실패 (" + err.message + ")";
  });
}
function scheduleRefresh(){
  if(refreshTimer){ clearInterval(refreshTimer); refreshTimer = null; }
  if(settings.refreshMin > 0){
    refreshTimer = setInterval(function(){ loadData(true); }, settings.refreshMin * 60 * 1000);
  }
}

/* ---------------------------- 상단 상태 ---------------------------- */
function renderStatus(){
  var sl = document.getElementById("status-line");
  var ul = document.getElementById("updated-line");
  if(sl) sl.textContent = (DATA.market_status || "시장 지표") + " · 데이터 갱신 " + kst(DATA.updated_at);
  if(ul) ul.textContent = "마지막 갱신 " + (DATA.updated_at_kst || kst(DATA.updated_at)) + " · 출처·지연 여부는 항목마다 표시";
  var fl = document.getElementById("footer-line");
  if(fl) fl.textContent = "마지막 갱신 " + (DATA.updated_at_kst || kst(DATA.updated_at)) + " · 데이터 기준시각과 출처는 각 섹션에 표시했습니다. · 매수·매도 권유가 아닌 참고용 정보입니다.";
}

/* ---------------------------- 탭 이동 ---------------------------- */
function showTab(key, silent){
  $$(".tab-section").forEach(function(el){ el.classList.toggle("active", el.id === "tab-" + key); });
  $$("[data-tab]").forEach(function(el){ el.classList.toggle("active", el.getAttribute("data-tab") === key); });
  if(silent) return;
  window.scrollTo(0, 0);
  try{ history.replaceState(null, "", "#tab-" + key); }catch(e){}
}

/* ================================================================== *
 *  홈
 * ================================================================== */
function chipHtml(c){
  return '<span class="chip num"><b>' + esc(c.text) + '</b> '
    + (c.basis ? '<span class="chip-basis">' + esc(c.basis) + '</span> ' : '')
    + '<span class="chip-date' + (c.delayed ? ' delayed' : '') + '">' + esc(c.date) + '</span></span>';
}
function briefingHtml(){
  var r = DATA.risk || {};
  var b = r.briefing;
  if(!b || !b.checkpoints || !b.checkpoints.length) return "";
  var toneLabel = { warn: "주의", watch: "관찰", good: "양호" };
  return '<section class="panel briefing-card" id="home-briefing" aria-label="오늘의 시장 요약 브리핑">'
    + '<div class="briefing-head"><h2>오늘의 시장 요약 브리핑</h2>'
    + '<span class="meta num">' + esc(b.asOfLabel || r.as_of_label || "") + ' · 규칙 기반 자동 생성</span></div>'
    + '<p class="briefing-headline">' + esc(b.headline || "") + '</p>'
    + '<p class="briefing-summary num">' + esc(b.summary || "") + '</p>'
    + '<h3 class="briefing-cp-title">체크포인트 ' + b.checkpoints.length + '가지</h3>'
    + '<ol class="briefing-checkpoints">'
    + b.checkpoints.map(function(cp, i){
        return '<li class="briefing-checkpoint tone-' + esc(cp.tone || "watch") + '" data-cp="' + esc(cp.key || "") + '">'
          + '<span class="briefing-cp-num num">' + (i + 1) + '</span>'
          + '<div class="briefing-cp-body"><div class="briefing-cp-label">' + esc(cp.label || "")
          + ' <span class="briefing-tone">' + esc(toneLabel[cp.tone] || "") + '</span></div>'
          + '<p class="briefing-cp-text num">' + esc(cp.text || "") + '</p></div></li>';
      }).join("")
    + '</ol>'
    + '<p class="meta">' + esc(b.disclaimer || "지표 값에서 규칙 기반으로 자동 생성한 참고용 요약이며 매수·매도 권유가 아닙니다.") + '</p>'
    + '</section>';
}

function relationHtml(){
  var r = DATA.risk || {};
  var rel = r.relation || {};
  var spx = (DATA.series || {}).spx || [];
  var ndx = (DATA.series || {}).ndx || [];
  if(spx.length < 2 || ndx.length < 2) return "";
  var n = Math.min(251, spx.length, ndx.length);
  var spxPts = spx.slice(-n), ndxPts = ndx.slice(-n);
  function normSeries(arr){ var base = arr[0].v; return arr.map(function(p){ return {d: p.d, v: p.v / base * 100}; }); }
  var spxN = normSeries(spxPts), ndxN = normSeries(ndxPts);
  var riskPts = (rel.risk || []).slice(-n).map(function(p, i){ return {d: (spxPts[i] || p).d, v: p.v}; });
  var crisis = rel.crisis || [];
  var all = spxN.concat(ndxN, riskPts, crisis).map(function(p){ return p.v; });
  if(riskPts.length === 0) return "";
  var minV = Math.min.apply(null, all), maxV = Math.max.apply(null, all);
  var yMin = Math.floor(minV / 10) * 10, yMax = Math.ceil(maxV / 10) * 10;
  if(yMax - yMin < 30){ yMax = yMin + 30; }
  var W = 720, H = 300, L = 44, R = 710, T = 18, B = 258;
  function y(v){ return B - (v - yMin) / (yMax - yMin) * (B - T); }
  function x(i){ return L + 1.8 + (i / Math.max(1, n - 1)) * (R - L - 1.8); }
  function poly(arr, xfn){
    return arr.map(function(p, i){ return xfn(i).toFixed(1) + "," + y(p.v).toFixed(1); }).join(" ");
  }
  var grid = "";
  [yMin, 100, yMax].forEach(function(tick){
    if(tick < yMin || tick > yMax) return;
    grid += '<line x1="44" y1="' + y(tick).toFixed(1) + '" x2="710" y2="' + y(tick).toFixed(1) + '" stroke="var(--border)" stroke-width="1"></line>'
      + '<text x="38" y="' + (y(tick) + 4).toFixed(1) + '" text-anchor="end" font-size="12" fill="var(--dim)">' + tick + "</text>";
  });
  var crisisX = function(j){ return L + 1.8 + (j / Math.max(1, crisis.length - 1)) * (R - L - 1.8); };
  var crisisPts = poly(crisis, crisisX);
  var spxPlain = poly(spxN, x), ndxPlain = poly(ndxN, x), riskPlain = poly(riskPts, x);
  var legendCrisis = (rel.legend && rel.legend.crisis) || "—";
  var spxInd = (DATA.indicators || []).filter(function(i){ return i.id === "spx"; })[0];
  var ndxInd = (DATA.indicators || []).filter(function(i){ return i.id === "ndx"; })[0];
  var firstDate = spxPts[0].d, lastDate = spxPts[spxPts.length - 1].d;
  return '<section><h2>종합위험도와 증시 관계 (최근 1년, 시작=100)</h2>'
    + '<p class="sub">위험 점수가 오를 때 주가가 어떻게 움직였는지 같은 기간에 겹쳐 봅니다. 과거 위기 비교 점수 (2000년~)(주황)와 현재 종합위험도(빨간 실선)는 재료가 달라 한 선으로 이어 붙이지 않았어요.</p>'
    + '<div class="legend-row">'
    + '<span class="legend"><span class="swatch" style="background:#92400e"></span>과거 위기 비교 점수 (2000년~) <b>' + esc(legendCrisis) + '</b></span>'
    + '<span class="legend"><span class="swatch" style="background:#b91c1c"></span>현재 종합위험도 <b>' + esc(r.score) + '점 (' + esc(r.zone) + ')</b></span>'
    + '<span class="legend"><span class="swatch" style="background:#2563eb"></span>S&amp;P 500 <b>' + esc(spxInd ? spxInd.display : "") + '</b></span>'
    + '<span class="legend"><span class="swatch" style="background:#0b6e63"></span>나스닥100 <b>' + esc(ndxInd ? ndxInd.display : "") + '</b></span>'
    + '</div>'
    + '<svg viewBox="0 0 720 300" width="100%" role="img" aria-label="종합위험도와 S&amp;P 500, 나스닥100 관계 그래프, ' + firstDate + '부터 ' + lastDate + '까지">'
    + grid
    + '<polyline points="' + crisisPts + '" fill="none" stroke="#92400e" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></polyline>'
    + '<polyline points="' + riskPlain + '" fill="none" stroke="#b91c1c" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></polyline>'
    + '<polyline points="' + spxPlain + '" fill="none" stroke="#2563eb" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></polyline>'
    + '<polyline points="' + ndxPlain + '" fill="none" stroke="#0b6e63" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></polyline>'
    + '<text x="44" y="292" font-size="12" fill="var(--dim)">' + firstDate + '</text>'
    + '<text x="710" y="292" text-anchor="end" font-size="12" fill="var(--dim)">' + lastDate + '</text>'
    + '</svg></section>';
}

function alertTable(conds){
  return '<div class="table-wrap"><table><thead><tr><th>상태</th><th>조건</th><th>현재</th><th>거리</th></tr></thead><tbody>'
    + conds.map(function(c){
      return '<tr><td>' + (c.met ? "✓ 충족" : "— 미충족") + '</td><td>' + esc(c.condition) + '</td><td class="num"><b>' + esc(c.current) + '</b></td><td>' + esc(c.distance) + '</td></tr>';
    }).join("")
    + '</tbody></table></div>';
}

function alertHtml(){
  var r = DATA.risk || {};
  var b = r.breadth || {};
  var bBreak = "";
  if(b.breakdown){
    var bs = b.breakdown.stocks || {}, be = b.breakdown.etfs || {};
    if(bs.total != null && be.total != null)
      bBreak = ' · 주식 ' + bs.above + '/' + bs.total + ' · ETF ' + be.above + '/' + be.total;
  }
  var bMeta = (b.pct != null)
    ? '<p class="meta">시장 폭 ' + Number(b.pct).toFixed(1) + '%' + (b.above != null && b.total != null ? ' (' + b.above + '/' + b.total + '개, 기준 ' + esc(b.date) + ')' : '') + bBreak + ' · 계산 기준: ' + esc(b.source || "") + '</p>'
    : '';
  var nextPrefix = "";
  var nextRest = r.next_line || "";
  if(nextRest.indexOf(":") >= 0 && nextRest.indexOf("다음 단계") === 0){
    nextPrefix = nextRest.slice(0, nextRest.indexOf(":") + 1);
    nextRest = nextRest.slice(nextRest.indexOf(":") + 1).trim();
  }
  return '<section>'
    + '<h2>매도·비중축소 경보 — 현재 단계: ' + esc(r.stage) + ' <span class="meta">(' + esc(r.stage_since) + '부터)</span></h2>'
    + '<p>' + esc(r.status_line || "") + '</p>'
    + '<p><b>' + esc(nextPrefix) + '</b> ' + esc(nextRest) + '</p>'
    + '<p class="num">' + esc(r.trend_line || "") + '</p>'
    + (r.stages || []).map(function(st){
        return '<h3>' + esc(st.title) + ' <span class="meta">(' + esc(st.rule) + ' · ' + st.met_count + '/' + st.total + ' 충족)</span></h3>' + alertTable(st.conditions || []);
      }).join("")
    + (r.recovery ? '<h3>' + esc(r.recovery.title) + '</h3>' + alertTable(r.recovery.conditions || []) : "")
    + bMeta
    + '<p class="meta">위험 관리 단계 표시이며 매수·매도 권유가 아닙니다.</p>'
    + '</section>';
}

function renderHome(){
  var r = DATA.risk || {};
  var sigs = r.signals || [];
  var sigColor = sigs.length ? sigs[0].color : "#166534";
  var sigLine = sigs.length ? ("켜진 신호: " + sigs.map(function(s){ return s.short || s.title; }).join(" · ")) : "지금 켜진 신호가 없습니다";
  var html = ''
    + '<div class="panel hero" style="border-top-color:' + r.regime_color + '">'
    + '<div class="hero-top"><div><p class="hero-label">지금은</p><p class="hero-zone" style="color:' + r.regime_color + '">' + esc(r.regime) + '</p></div>'
    + '<div class="hero-score"><div class="dim" style="font-size:12px;font-weight:600">종합 위험도</div>'
    + '<div class="num-big num">' + r.score + '<span class="dim" style="font-size:16px"> / 100</span></div>'
    + '<div style="font-weight:700">' + esc(r.zone) + '</div>'
    + '<div class="dim num" style="font-size:12px;font-weight:600">' + esc(r.as_of_label || "") + '</div></div></div>'
    + '<p style="margin:6px 0 0;font-size:14px"><span class="dim" style="font-weight:600">매도·비중축소 경보:</span> <b>' + esc(r.stage) + '</b>'
    + (r.stage_since ? '<span class="num dim"> ' + esc(r.stage_since) + '부터</span>' : '') + '</p>'
    + '<div class="score-bar" aria-hidden="true">'
    + (r.cap ? '<div class="score-cap" style="left:' + r.cap + '%"></div>' : '')
    + '<div class="score-mark" style="left:' + r.score + '%"></div></div>'
    + '<div class="score-labels num"><span>안정 0</span><span>주의 35</span>'
    + '<span' + (r.cap ? ' style="color:var(--danger);font-weight:700"' : '') + '>경계 55' + (r.cap ? ' · 상한' : '') + '</span>'
    + '<span>위험 70</span><span>100</span></div>'
    + (r.cap_note ? '<p class="cap-line num">' + esc(r.cap_note) + '</p>' : '')
    + '<div style="margin-top:8px">' + (r.chips || []).map(chipHtml).join("") + '</div>'
    + '<a class="signal-line" href="#home-signals" aria-label="' + esc(sigLine) + ' — 지금 켜진 신호 섹션으로 이동"><span class="signal-dot" style="background:' + sigColor + '" aria-hidden="true"></span><span class="num">' + esc(sigLine) + '</span></a>'
    + '<details' + (state.insightOpen ? ' open' : '') + '><summary>? 왜 이 구간인가요</summary>'
    + '<p class="hero-line">' + esc(r.headline || "") + '</p>'
    + '<p class="summary">' + esc(r.summary || "") + '</p>'
    + '<div>' + (r.groups || []).map(function(g){ return '<span class="chip">' + esc(g.label) + ' <b>' + g.score + ' ' + esc(g.level) + '</b></span>'; }).join("") + '</div>'
    + '<p class="meta">금리 그룹의 장단기 금리차는 10년물·2년물 양쪽 최신값의 차이를 씁니다. 두 값의 기준시각(미국 동부 날짜)이 다르면 혼합 기준값이 될 수 있고, 그때 지표 카드에 \'기준시각 다름\'과 두 기준시각을 표시합니다. 같은 날짜 종가 기준 금리차는 참고값으로만 보여주며 점수·신호·경보·알림 계산에는 쓰지 않습니다.</p>'
    + '</details>'
    + '<p class="meta">출처 Yahoo Finance(시세)·CNBC(2년물)·CNN(공포·탐욕)·FRED(신용스프레드, 일간 공표라 지연) · 매수·매도 권유가 아닙니다.</p>'
    + '</div>'
    + briefingHtml()
    + '<section class="panel" id="home-signals"><h2>지금 켜진 신호 ' + sigs.length + '개</h2>'
    + (sigs.length
        ? '<ul class="signals">' + sigs.map(function(s){
            return '<li><span class="sev" style="background:' + s.color + '">' + esc(s.severity) + '</span> <b>' + esc(s.title) + '</b> — ' + esc(s.desc) + ' <span class="meta">(' + esc(s.since) + '부터)</span></li>';
          }).join("") + '</ul>'
        : '<p class="dim">지금 켜진 위험 신호가 없습니다.</p>')
    + '</section>'
    + relationHtml()
    + alertHtml()
    + '<div style="margin-top:16px;display:flex;flex-wrap:wrap;gap:8px"><a class="pill-btn" href="data/market_data.json" download>데이터 JSON 내려받기</a></div>'
    + '<p class="back-row"><a class="back-link" href="#snapshot-top">↑ 맨 위 섹션 목록으로</a></p>';
  document.getElementById("tab-home").innerHTML = html;
}

/* ================================================================== *
 *  지표
 * ================================================================== */
function sparkSvg(points, opts){
  opts = opts || {};
  if(!points || points.length < 2) return "";
  var pts = points;
  if(pts.length > 160){
    var step = (pts.length - 1) / 159, out = [];
    for(var k = 0; k < 160; k++) out.push(pts[Math.round(k * step)]);
    pts = out;
  }
  var w = 260, h = 48, pad = 3, vals = pts.map(function(p){ return p.v; });
  var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals), span = (max - min) || 1;
  var coords = pts.map(function(p, i){
    var x = pad + (i / (pts.length - 1)) * (w - pad * 2);
    var y = h - pad - ((p.v - min) / span) * (h - pad * 2);
    return x.toFixed(1) + "," + y.toFixed(1);
  }).join(" ");
  var extra = "";
  if(opts.cnn && 10 > min){
    var y10 = h - pad - ((10 - min) / span) * (h - pad * 2);
    if(y10 >= pad && y10 <= h - pad){
      var top = y10.toFixed(1);
      extra = '<rect x="0" y="' + top + '" width="' + w + '" height="' + (h - y10).toFixed(1) + '" fill="#b91c1c" opacity="0.09"></rect>'
        + '<line x1="0" x2="' + w + '" y1="' + top + '" y2="' + top + '" stroke="#b91c1c" stroke-width="1.2" stroke-dasharray="4 3"></line>'
        + '<text x="256" y="' + (y10 - 3).toFixed(1) + '" text-anchor="end" font-size="12" fill="#b91c1c">10 미만 주목</text>';
    }
  }
  var aria = 'aria-label="최근 ' + esc(opts.label || "1년") + ' 흐름 ' + pts[0].d + '부터 ' + pts[pts.length - 1].d + '까지' + (opts.cnn ? ", 붉은 음영은 CNN 10 미만 주목 구간" : "") + '"';
  return '<svg viewBox="0 0 ' + w + ' ' + h + '" width="100%" height="' + h + '" role="img" ' + aria + '>' + extra
    + '<polyline points="' + coords + '" fill="none" stroke="#0b6e63" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"></polyline></svg>';
}
function periodLabel(period){ return ({ "3m":"3개월", "6m":"6개월", "1y":"1년", "3y":"3년", "all":"전체" })[period] || "1년"; }
function filterSeries(series, period){
  if(!series || !series.length) return [];
  var months = { "3m":3, "6m":6, "1y":12, "3y":36 }[period];
  if(!months) return series;
  var last = new Date(series[series.length - 1].d + "T00:00:00Z");
  last.setUTCMonth(last.getUTCMonth() - months);
  var cutoff = last.toISOString().slice(0, 10);
  return series.filter(function(p){ return p.d >= cutoff; });
}
function sparkBlock(ind){
  var series = filterSeries((DATA.series || {})[ind.id] || [], state.indPeriod);
  var label = periodLabel(state.indPeriod);
  var svg = sparkSvg(series, {cnn: ind.id === "cnn", label: label});
  var meta = series.length
    ? '<div class="spark-meta"><span>' + esc(series[0].d) + '</span><span>최근 ' + label + '</span><span>' + esc(series[series.length - 1].d) + '</span></div>'
    : '<div class="spark-meta"><span>데이터 없음</span></div>';
  return svg + meta;
}
function indCard(ind){
  var watched = watchlist.indicators.indexOf(ind.id) >= 0;
  var chg = ind.changes || {};
  var line = (chg.d1 && chg.w1 && chg.m1) ? ("전일 " + chg.d1.text + " · 1주 " + chg.w1.text + " · 1개월 " + chg.m1.text) : "";
  return '<article class="card" data-ind-card="' + ind.id + '">'
    + '<div class="card-head"><h3>' + esc(ind.name) + '</h3><span class="badge">' + esc(ind.badge) + '</span></div>'
    + '<p class="meaning">' + esc(ind.meaning) + '</p>'
    + '<p class="value">' + esc(ind.display) + '</p>'
    + '<p class="changes">' + esc(line) + '</p>'
    + (ind.extra_line ? '<p class="extreme-line">' + esc(ind.extra_line) + '</p>' : '')
    + '<div class="spark" data-spark="' + ind.id + '">' + sparkBlock(ind) + '</div>'
    + '<p class="meta">기준 ' + esc(ind.as_of_label) + ' · 출처 ' + esc(ind.source) + (ind.stale ? ' · <span class="delayed">일시 수집 실패로 이전 값 유지</span>' : '') + '</p>'
    + '<div class="card-actions"><button type="button" class="chip-btn star-btn" data-watch-ind="' + ind.id + '" aria-pressed="' + watched + '">' + (watched ? "★ 관심 지표" : "☆ 관심 지표") + '</button></div>'
    + '</article>';
}
function renderIndicators(){
  var inds = DATA.indicators || [];
  var byId = {}; inds.forEach(function(i){ byId[i.id] = i; });
  var elevated = [];
  var map = { wti_jump: "wti", krw_jump: "usdkrw", spx_below_200: "spx", vix_jump: "vix" };
  ((DATA.risk || {}).signals || []).forEach(function(s){
    var id = map[s.key];
    if(id && byId[id] && !byId[id].core && elevated.indexOf(id) < 0) elevated.push(id);
  });
  var core = elevated.map(function(id){ return byId[id]; }).concat(inds.filter(function(i){ return i.core; }));
  var periods = [["3m","3개월"],["6m","6개월"],["1y","1년"],["3y","3년"],["all","전체"]];
  var html = ''
    + '<div class="panel panel-compact"><h2>전체 지표</h2><p class="panel-sub">핵심 지표 먼저, 신호 켜지면 보조 지표도 위로</p>'
    + '<details class="help-details"><summary aria-label="지표 탭 설명 보기/숨기기">?</summary><p class="help-body">기간(3개월·6개월·1년·3년·전체)을 바꾸면 아래 지표 카드 차트가 함께 바뀝니다. 핵심 지표가 먼저 오고, 보조 지표에 중요한 신호가 켜지면 위로 올려 보여줍니다. 별(☆)로 관심 지표를 저장하면 관심 탭에서 모아 볼 수 있습니다. 각 카드의 차트는 최근 종가 흐름이며 실시간 호가와 약간 다를 수 있습니다.</p></details>'
    + '<div class="chip-row" role="group" aria-label="지표 차트 기간">'
    + periods.map(function(p){ return '<button type="button" class="chip-btn' + (state.indPeriod === p[0] ? " active" : "") + '" data-ind-period="' + p[0] + '">' + p[1] + '</button>'; }).join("")
    + '</div></div>'
    + '<h2 style="font-size:18px;margin:16px 0 8px">핵심 지표</h2>'
    + '<div class="cards">' + core.map(indCard).join("") + '</div>'
    + '<h2 style="font-size:18px;margin:16px 0 8px">전체 지표 카드</h2>'
    + '<div class="cards">' + inds.map(indCard).join("") + '</div>'
    + '<section class="panel"><h2>전체 지표 표</h2><div class="table-wrap"><table class="plain-table">'
    + '<thead><tr><th>지표</th><th>최신값</th><th>전일</th><th>1주</th><th>1개월</th><th>기준시각</th><th>출처</th></tr></thead><tbody>'
    + inds.map(function(ind){
        var c = ind.changes || {};
        return '<tr><td><b>' + esc(ind.name) + '</b><div class="meaning-sm">' + esc(ind.meaning) + '</div></td>'
          + '<td class="num"><b>' + esc(ind.display) + '</b></td>'
          + '<td class="num">' + esc(c.d1 ? c.d1.text : "—") + '</td>'
          + '<td class="num">' + esc(c.w1 ? c.w1.text : "—") + '</td>'
          + '<td class="num">' + esc(c.m1 ? c.m1.text : "—") + '</td>'
          + '<td>' + esc(ind.as_of_label) + '</td><td>' + esc(ind.source) + '</td></tr>';
      }).join("")
    + '</tbody></table></div></section>'
    + '<p class="back-row"><a class="back-link" href="#snapshot-top">↑ 맨 위 섹션 목록으로</a></p>';
  document.getElementById("tab-indicators").innerHTML = html;
}
function updateSparks(){
  var inds = DATA.indicators || [];
  var byId = {}; inds.forEach(function(i){ byId[i.id] = i; });
  $$("[data-spark]").forEach(function(el){
    var id = el.getAttribute("data-spark");
    if(byId[id]) el.innerHTML = sparkBlock(byId[id]);
  });
}

/* ================================================================== *
 *  주도주·ETF
 * ================================================================== */
var periodShort = {d1:"일간", w1:"주간", m1:"월간", y1:"연간"};
var periodBasis = {d1:"1거래일 전 종가", w1:"5거래일 전 종가", m1:"21거래일 전 종가", y1:"252거래일 전 종가"};

function heatColor(v, scale){
  if(v == null || !isFinite(v)) return "var(--surface2)";
  var t = Math.min(1, Math.abs(v) / Math.max(1, scale));
  var alpha = Math.round(18 + t * 62);
  return v >= 0 ? "color-mix(in srgb, #15803d " + alpha + "%, var(--surface))"
                : "color-mix(in srgb, #b91c1c " + alpha + "%, var(--surface))";
}
function heatTextColor(v, scale){
  if(v == null) return "var(--dim)";
  return Math.abs(v) / Math.max(1, scale) > 0.45 ? "#ffffff" : "var(--text)";
}
function squarify(items, rect){
  var total = items.reduce(function(s, i){ return s + i.weight; }, 0);
  if(total <= 0 || !items.length) return [];
  var scaled = items.map(function(item){ return {item: item, area: (item.weight / total) * rect.w * rect.h}; });
  var out = [], rest = scaled.slice();
  var x = rect.x, y = rect.y, w = rect.w, h = rect.h;
  function worst(row, side){
    var sum = row.reduce(function(s, r){ return s + r.area; }, 0);
    if(sum <= 0 || side <= 0) return Infinity;
    var max = Math.max.apply(null, row.map(function(r){ return r.area; }));
    var min = Math.min.apply(null, row.map(function(r){ return r.area; }));
    return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
  }
  while(rest.length > 0){
    var side = Math.min(w, h), row = [];
    for(var i = 0; i < rest.length; i++){
      if(row.length === 0 || worst(row.concat([rest[i]]), side) <= worst(row, side)) row.push(rest[i]);
      else break;
    }
    var rowArea = row.reduce(function(s, r){ return s + r.area; }, 0);
    if(w >= h){
      var rowW = rowArea / h, cy = y;
      row.forEach(function(r){
        var rh = r.area / rowW;
        out.push({item: r.item, rect: {x: x, y: cy, w: rowW, h: rh}});
        cy += rh;
      });
      x += rowW; w -= rowW;
    }else{
      var rowH = rowArea / w, cx = x;
      row.forEach(function(r){
        var rw = r.area / rowH;
        out.push({item: r.item, rect: {x: cx, y: y, w: rw, h: rowH}});
        cx += rw;
      });
      y += rowH; h -= rowH;
    }
    rest = rest.slice(row.length);
    if(w <= 0.01 || h <= 0.01) break;
  }
  return out;
}
function renderTreemap(){
  var box = document.getElementById("treemap");
  if(!box) return;
  var mega = ((DATA.leaders || {}).mega || []).filter(function(m){ return m.marketCap != null && m.marketCap > 0; })
    .sort(function(a, b){ return b.marketCap - a.marketCap; }).slice(0, state.treemapCount);
  var bySector = {}, order = [];
  mega.forEach(function(m){
    if(!bySector[m.sector]){ bySector[m.sector] = []; order.push(m.sector); }
    bySector[m.sector].push(m);
  });
  var sectors = order.map(function(sector){
    return {sector: sector, members: bySector[sector],
      weight: bySector[sector].reduce(function(s, m){ return s + (m.marketCap || 0); }, 0)};
  }).sort(function(a, b){ return b.weight - a.weight; });
  var scale = state.leaderPeriod === "d1" ? 4 : state.leaderPeriod === "w1" ? 8 : state.leaderPeriod === "m1" ? 15 : 60;
  var label = periodShort[state.leaderPeriod];
  var html = "";
  squarify(sectors, {x: 0, y: 0, w: 100, h: 100}).forEach(function(secRect){
    var sec = secRect.item, rect = secRect.rect;
    if(rect.w >= 17 && rect.h >= 13){
      html += '<span aria-hidden="true" class="treemap-sector" style="left:' + rect.x + '%;top:' + rect.y + '%">' + esc(sec.sector) + '</span>';
    }
    squarify(sec.members.map(function(m){ return {m: m, weight: m.marketCap || 0}; }), rect).forEach(function(tile){
      var m = tile.item.m, r = tile.rect, v = (m.ret || {})[state.leaderPeriod];
      var showTicker = r.w >= 7 && r.h >= 5.5, showReturn = r.w >= 13 && r.h >= 9;
      html += '<div class="treemap-tile clickable" role="button" tabindex="0" data-open-detail="' + esc(m.symbol) + '" aria-label="' + esc(m.name) + ' (' + esc(m.symbol) + ', ' + esc(m.sector) + ') ' + label + ' ' + pctTxt(v) + ' — 상세 차트 열기'
        + '" title="' + esc(m.name) + ' (' + esc(m.symbol) + ') ' + label + ' ' + pctTxt(v)
        + '" style="left:calc(' + r.x + '% + 1px);top:calc(' + r.y + '% + 1px);width:calc(' + r.w + '% - 2px);height:calc(' + r.h + '% - 2px);background:' + heatColor(v, scale) + ';color:' + heatTextColor(v, scale) + '">'
        + (showTicker ? '<span class="num treemap-ticker">' + esc(m.symbol) + '</span>' : '')
        + (showReturn ? '<span class="num treemap-ret">' + pctTxt(v) + '</span>' : '')
        + '</div>';
    });
  });
  box.innerHTML = html;
  box.setAttribute("aria-label", "섹터별 시가총액 트리맵, " + label + " 등락");
  var title = document.getElementById("treemap-title");
  if(title) title.textContent = "시총 상위 " + mega.length + "종목 맵 · " + label;
  var legend = document.getElementById("treemap-legend");
  if(legend) legend.innerHTML = "타일 크기는 시가총액, 색은 " + label + ' 등락입니다. 이 맵에서만 <b style="color:#15803d">초록이 상승</b>, <b style="color:#b91c1c">빨강이 하락</b>이에요.';
  var note = document.getElementById("treemap-note");
  if(note) note.textContent = "대상은 시가총액을 확인한 주요 상위 " + mega.length + "종목만입니다. 전체 시장 지도가 아니며, 작은 타일은 글자를 줄였으니 크게 보기로 확인하세요.";
}

function renderLeaderInsights(key){
  var box = document.getElementById("leaders-insight");
  if(!box) return;
  var etfs = marketFilteredEtfs(state.leaderMarket);
  var themes = etfs.filter(function(e){ return e.group === "테마" || e.group === "섹터"; });
  function rankMap(get){
    var sorted = themes.filter(function(e){ return get(e) != null; }).sort(function(a, b){ return get(b) - get(a); });
    var map = {}; sorted.forEach(function(e, i){ map[e.symbol] = i + 1; }); return map;
  }
  var top = themes.filter(function(e){ return (e.ret || {})[key] != null; })
    .sort(function(a, b){ return b.ret[key] - a.ret[key]; }).slice(0, 3);
  var wRank = rankMap(function(e){ return (e.ret || {}).w1; });
  var mRank = rankMap(function(e){ return (e.ret || {}).m1; });
  var n = themes.length;
  var quarter = Math.max(1, Math.ceil(n / 4));
  var rising = themes.filter(function(e){
    var w = wRank[e.symbol], m = mRank[e.symbol];
    return w != null && m != null && w <= quarter && m > n / 2;
  }).sort(function(a, b){ return wRank[a.symbol] - wRank[b.symbol]; }).slice(0, 3);
  var fading = themes.filter(function(e){
    var w = wRank[e.symbol], m = mRank[e.symbol];
    return w != null && m != null && m <= quarter && w > n / 2;
  }).sort(function(a, b){ return mRank[a.symbol] - mRank[b.symbol]; }).slice(0, 3);
  var semi = etfs.filter(function(e){ return e.symbol === "SMH"; })[0];
  var secEtfs = etfs.filter(function(e){ return e.symbol === "BUG" || e.symbol === "CIBR"; });
  function secAvg(k){
    var vals = secEtfs.map(function(e){ return (e.ret || {})[k]; }).filter(function(v){ return v != null && isFinite(v); });
    return vals.length ? vals.reduce(function(sum, v){ return sum + v; }, 0) / vals.length : null;
  }
  var semiW = semi ? semi.ret.w1 : null, secW = secAvg("w1");
  var semiM = semi ? semi.ret.m1 : null, secM = secAvg("m1");
  var core = top.length
    ? top.map(function(e){ return esc(e.theme) + "(" + esc(e.symbol) + ") " + pctTxt(e.ret[key]); }).join(", ") + " 순으로 강합니다."
    : "자료 준비 중";
  var html = "<p><b>지금 각광받는 쪽 (" + periodShort[key] + " 기준)</b> · " + core + "</p>";
  html += '<details class="insight-details" id="leaders-insight-details"' + (state.insightOpen ? " open" : "") + ">"
    + '<summary aria-label="조짐·로테이션 자세히 펼치기/접기"><span>조짐·로테이션 자세히</span><span aria-hidden="true">⌄</span></summary>';
  if(rising.length){
    html += "<p><b>새로 강해지는 조짐</b> · " + rising.map(function(e){
      return esc(e.theme) + "(" + esc(e.symbol) + ", 주간 " + pctTxt(e.ret.w1) + "·월간 " + pctTxt(e.ret.m1) + ")";
    }).join(", ") + " — 한 달 기준으로는 아직 뒤쪽인데 최근 1주 순위가 앞쪽으로 올라왔습니다.</p>";
  }
  if(fading.length){
    html += '<p class="insight-gap"><b>힘이 빠지는 조짐</b> · ' + fading.map(function(e){
      return esc(e.theme) + "(" + esc(e.symbol) + ", 월간 " + pctTxt(e.ret.m1) + "·주간 " + pctTxt(e.ret.w1) + ")";
    }).join(", ") + " — 한 달 기준 앞쪽이었지만 최근 1주 순위가 뒤로 밀렸습니다.</p>";
  }
  if(semiW != null && secW != null){
    html += '<p class="insight-gap"><b>반도체 vs 보안</b> · 반도체(SMH) 주간 ' + pctTxt(semiW) + "·월간 " + pctTxt(semiM)
      + ", 사이버보안(BUG·CIBR 평균) 주간 " + pctTxt(secW) + "·월간 " + pctTxt(secM) + "."
      + (secW > semiW && secM != null && semiM != null && secM <= semiM
        ? " 최근 1주만 보면 보안 쪽이 반도체보다 강해, 주도 테마가 옮겨가는지 지켜볼 구간입니다."
        : secW > semiW ? " 최근 1주 보안 쪽이 더 강합니다." : " 아직 반도체 쪽이 더 강합니다.")
      + "</p>";
  }
  html += '<p class="insight-basis"><b>? 조짐 판단 기준</b> · 섹터·테마 ETF ' + n + "개를 주간·월간 수익률 순위로 비교합니다. 월간 순위 하위 절반인데 주간 순위가 상위 1/4 안이면 '새로 강해지는 조짐', 반대면 '힘이 빠지는 조짐'으로 표시합니다. 과거 수익률 순위 변화일 뿐, 앞으로의 주도주를 보장하지 않으며 매수 권유가 아닙니다.</p>";
  html += "</details>";
  box.innerHTML = html;
}

function etfRankItems(rows, key){
  if(!rows.length) return '<li class="leader-row dim">자료 없음</li>';
  return rows.map(function(e, i){
    var v = (e.ret || {})[key];
    return '<li class="leader-row clickable" role="button" tabindex="0" data-open-detail="' + esc(e.symbol) + '" aria-label="' + esc(e.theme) + ' (' + esc(e.symbol) + ') 상세 차트 보기"><span class="num leader-rank">' + (i + 1) + '</span>'
      + '<span class="num leader-symbol">' + esc(marketSymbolText(e)) + "</span>"
      + '<span class="leader-main dim">' + esc(e.theme) + "</span>"
      + '<span class="leader-side"><span class="num leader-ret ' + retClass(v) + '">' + pctTxt(v) + "</span>"
      + '<span class="num leader-sub">' + priceTxt(e.price, e.currency) + "</span>"
      + '<span class="num leader-sub">기준 ' + esc(kst(e.asOf)) + "</span></span></li>";
  }).join("");
}
function renderEtfRanks(key){
  var wrap = document.getElementById("etf-ranks");
  if(!wrap) return;
  var pool = marketFilteredEtfs(state.leaderMarket).filter(function(e){ return e.group !== "시장" && (e.ret || {})[key] != null; });
  var sorted = pool.slice().sort(function(a, b){ return b.ret[key] - a.ret[key]; });
  var gainers = [], losers = [];
  if(sorted.length === 1) gainers = sorted.slice(0, 1);
  else if(sorted.length > 1){
    var perSide = Math.min(10, Math.floor(sorted.length / 2));
    gainers = sorted.slice(0, perSide);
    losers = sorted.slice(sorted.length - perSide).reverse();
  }
  var label = periodShort[key];
  wrap.innerHTML = '<div class="etf-rank-grid">'
    + '<div class="etf-rank"><h4>많이 오른 ETF ' + gainers.length + " · " + label + '</h4><ol class="leader-list" id="etf-gainers">' + etfRankItems(gainers, key) + "</ol></div>"
    + '<div class="etf-rank"><h4>많이 빠진 ETF ' + losers.length + " · " + label + '</h4><ol class="leader-list" id="etf-losers">' + etfRankItems(losers, key) + "</ol></div>"
    + "</div>";
  var basis = document.getElementById("etf-rank-basis");
  var marketLabel = state.leaderMarket === "kr" ? "국내" : (state.leaderMarket === "us" ? "미국" : "미국+국내");
  if(basis) basis.textContent = marketLabel + " 후보 " + pool.length + "개 중 · 시장 ETF(SPY·QQQ·DIA·IWM·MAGS·KODEX 200) 제외, 섹터·테마·원자재·채권·국가 포함 · " + label + "은 " + periodBasis[key] + "와 비교. '많이 빠진' 쪽은 하락만이 아니라 상대적으로 낮은 순이라 오른 ETF가 포함될 수 있습니다.";
}

function megaRow(m, i){
  var v = (m.ret || {})[state.leaderPeriod];
  var mcap = m.marketCap != null ? ("$" + (m.marketCap / 1e12).toFixed(2) + "조") : "";
  var isKr = itemMarket(m) === "KR";
  var metaBits = [esc(marketSymbolText(m))];
  if(mcap) metaBits.push(mcap);
  else if(isKr && m.sector) metaBits.push(esc(m.sector));
  return '<li class="leader-row clickable" role="button" tabindex="0" data-open-detail="' + esc(m.symbol) + '" aria-label="' + esc(m.name) + ' (' + esc(m.symbol) + ') 상세 차트 보기"><span class="num leader-rank">' + (i + 1) + '</span>'
    + '<span class="leader-main"><b>' + esc(m.name) + '</b> <span class="num dim">' + metaBits.join(" · ") + "</span>"
    + '<span class="num leader-sub">' + priceTxt(m.price, m.currency) + " · 기준 " + esc(kst(m.asOf)) + "</span></span>"
    + '<span class="num leader-ret ret-cell ' + retClass(v) + '" data-ret=\'' + JSON.stringify(m.ret || {}) + '\'>' + pctTxt(v) + "</span></li>";
}

function ytdViewHtml(v){
  var rows = v.top || [], bottom = v.bottom || [];
  return ""; // placeholder (views rendered below)
}
function ytdUniverses(ytd){
  var all = [["sp500", "S&P 500 대표주"], ["nasdaq100", "나스닥100 대표주"], ["etf", "섹터·테마 ETF"], ["etf_all", "전체 ETF"], ["kr_stock", "국내 대표주"], ["kr_etf", "국내 ETF"]];
  var krKeys = { kr_stock: 1, kr_etf: 1 };
  var out = all.filter(function(u){ return ytd && ytd[u[0]] && ((ytd[u[0]].top || []).length || (ytd[u[0]].bottom || []).length); });
  if(!out.length) out = all.slice(0, 4);
  if(state.leaderMarket === "kr") out = out.filter(function(u){ return krKeys[u[0]]; });
  else if(state.leaderMarket === "us") out = out.filter(function(u){ return !krKeys[u[0]]; });
  return out.length ? out : all.slice(0, 3);
}
function ytdViewsHtml(ytd){
  var universes = ytdUniverses(ytd);
  var html = "";
  universes.forEach(function(u){
    ["top", "bottom"].forEach(function(side){
      var data = ytd[u[0]];
      if(!data) return;
      var rows = side === "top" ? (data.top || []) : (data.bottom || []);
      var label = side === "top" ? "많이 오른 상위 5" : "많이 내린 상위 5";
      var uname = u[1];
      var active = (state.ytdUniverse === u[0] && state.ytdSide === side);
      var bars = rows.slice(0, 5);
      var maxAbs = Math.max.apply(null, bars.map(function(r){ return Math.abs(r.ytd || 0); }).concat([1]));
      html += '<div class="ytd-view' + (active ? " active" : "") + '" data-ytd-view="' + u[0] + "-" + side + '">'
        + '<h4>' + esc(uname) + " " + label + ' <span class="meta">(' + (data.count != null ? data.count : rows.length) + '개 중)</span></h4>'
        + '<div class="rank-bars" role="img" aria-label="' + esc(bars.map(function(r){ return r.symbol + " " + pctTxt(r.ytd); }).join(", ")) + '">'
        + bars.map(function(r){
            var color = (r.ytd != null && r.ytd < 0) ? "#b91c1c" : "#15803d";
            var w = Math.max(2, Math.abs(r.ytd || 0) / maxAbs * 100);
            return '<div class="rank-bar-row"><span class="num rank-bar-symbol">' + esc(r.symbol) + '</span>'
              + '<span class="rank-bar-track"><span class="rank-bar-fill" style="width:' + w.toFixed(1) + '%;background:' + color + '"></span></span>'
              + '<span class="num rank-bar-value" style="color:' + color + '">' + pctTxt(r.ytd) + "</span></div>";
          }).join("")
        + "</div>"
        + '<ol class="rank-list">'
        + '<li class="rank-row rank-head" aria-hidden="true"><span>순위</span><span>티커</span><span>종목 · 특징</span><span class="rank-side">올해 수익률</span></li>'
        + rows.map(function(r){
            var color = (r.ytd != null && r.ytd < 0) ? "#b91c1c" : "#15803d";
            return '<li class="rank-row clickable" role="button" tabindex="0" data-open-detail="' + esc(r.symbol) + '" aria-label="' + esc(r.name) + ' 상세 차트 보기"><span class="num rank-num">' + r.rank + '</span>'
              + '<span class="num rank-symbol">' + esc(r.symbol) + '</span>'
              + '<span class="rank-main"><b>' + esc(r.name) + '</b><span class="rank-sector">' + esc(r.sector) + "</span></span>"
              + '<span class="rank-side"><span class="num rank-ytd" style="color:' + color + '">' + pctTxt(r.ytd) + "</span>"
              + '<span class="num rank-draw">고점 대비 ' + (r.drawdown == null ? "—" : Number(r.drawdown).toFixed(1) + "%") + "</span></span></li>";
          }).join("")
        + "</ol>"
        + (data.note ? '<p class="meta num">' + esc(data.note) + "</p>" : "")
        + "</div>";
    });
  });
  return html;
}

function vbarBlock(title, items, opts){
  // items: [{symbol, name, value, note}]
  var valid = items.filter(function(x){ return x.value != null && isFinite(x.value); });
  if(!valid.length) return '<div class="vbar-block"><h5>' + esc(title) + '</h5><p class="dim">자료 없음</p></div>';
  var maxPos = Math.max.apply(null, valid.map(function(x){ return Math.max(0, x.value); }).concat([0]));
  var minNeg = Math.min.apply(null, valid.map(function(x){ return Math.min(0, x.value); }).concat([0]));
  var span = (maxPos - minNeg) || 1;
  var total = maxPos + Math.abs(minNeg) || 1;
  var zeroPct = (maxPos / total) * 100;
  var aria = title + ": " + valid.map(function(x){ return x.symbol + " " + pctTxt(x.value); }).join(", ");
  return '<div class="vbar-block"><h5>' + esc(title) + '</h5>'
    + '<div class="vbars" role="img" aria-label="' + esc(aria) + '">'
    + valid.map(function(x){
        var v = x.value;
        var color = v >= 0 ? "#15803d" : "#b91c1c";
        var heightPct, topPct;
        if(v >= 0){
          heightPct = (v / total) * 100;
          topPct = zeroPct - heightPct;
        }else{
          heightPct = (Math.abs(v) / total) * 100;
          topPct = zeroPct;
        }
        if(opts && opts.drawdown){
          // 고점 대비: 0%가 위, 하락폭만큼 아래로
          var maxAbs = Math.max.apply(null, valid.map(function(y){ return Math.abs(y.value); }).concat([1]));
          topPct = 0; heightPct = Math.abs(v) / maxAbs * 100;
          zeroPct = 0;
        }
        return '<div class="vbar-col"><span class="vbar-track">'
          + '<span class="vbar-zero" style="top:' + zeroPct.toFixed(1) + '%"></span>'
          + '<span class="vbar-fill" style="top:' + topPct.toFixed(1) + '%;height:' + Math.max(1, heightPct).toFixed(1) + '%;background:' + color + '"></span>'
          + '</span><span class="num vbar-value" style="color:' + color + '">' + pctTxt(v) + '</span>'
          + '<span class="vbar-label">' + esc(x.symbol) + '</span>'
          + '<span class="num vbar-sub">' + esc(x.name) + '</span>'
          + (x.note ? '<span class="vbar-note">' + esc(x.note) + '</span>' : '')
          + '</div>';
      }).join("")
    + "</div>"
    + (opts && opts.footnote ? '<p class="meta">' + esc(opts.footnote) + "</p>" : "")
    + "</div>";
}

function bigTechPanelHtml(){
  var L = DATA.leaders || {};
  var mega = L.mega || [], etfs = L.etfs || [];
  var megaBy = {}; mega.forEach(function(m){ megaBy[m.symbol] = m; });
  var etfBy = {}; etfs.forEach(function(e){ etfBy[e.symbol] = e; });
  var btSyms = L.big_tech_symbols || ["ANT","AAPL","AMZN","META","SPCX","MSFT","GOOGL","TSLA","NVDA"];
  var idxSyms = L.index_etf_symbols || ["SOXX","QQQ","SPY","DIA","MAGS"];
  var year = (L.asOf ? new Date(L.asOf).getUTCFullYear() : new Date().getFullYear());
  var bt = btSyms.map(function(s){ return megaBy[s]; }).filter(Boolean);
  var idx = idxSyms.map(function(s){ return etfBy[s]; }).filter(Boolean);
  function ytdItem(m){
    var isMega = !!m.name;
    return { symbol: m.symbol, name: isMega ? m.name : (m.theme || m.symbol),
      value: (m.ytd != null ? m.ytd : m.sinceListed), note: (m.ytd == null && m.sinceListed != null) ? "상장 후*" : "" };
  }
  function ddItem(m){
    var isMega = !!m.name;
    return { symbol: m.symbol, name: isMega ? m.name : (m.theme || m.symbol), value: m.drawdown, note: "" };
  }
  function sortByDesc(arr){ return arr.slice().sort(function(a, b){ return (b.value == null ? -1e9 : b.value) - (a.value == null ? -1e9 : a.value); }); }
  var btYtd = sortByDesc(bt.map(ytdItem));
  var btDd = bt.map(ddItem).sort(function(a, b){ return (b.value || -999) - (a.value || -999); });
  var idxYtd = sortByDesc(idx.map(ytdItem));
  var idxDd = idx.map(ddItem).sort(function(a, b){ return (b.value || -999) - (a.value || -999); });
  var html = '<section class="panel panel-compact">'
    + '<h2>빅테크·지수 ETF 올해 수익률과 고점 대비</h2>'
    + '<p class="panel-sub">막대 하나가 종목 하나입니다.</p>'
    + '<details class="help-details"><summary aria-label="빅테크·지수 ETF 막대그래프 설명 보기/숨기기">?</summary><p class="help-body">올해 수익률은 최신가와 전년 마지막 거래일 종가를 비교한 가격 수익률입니다. 올해 상장해 연초 종가가 없는 종목은 첫 종가 대비 \'상장 후\' 수익률로 따로 표시합니다. 고점 대비는 최근 1년 최고 종가와 비교한 값입니다.</p></details>'
    + '<div class="vbar-grid">'
    + vbarBlock("주요 빅테크 " + year + "년 수익률", btYtd, {footnote: "최신가 vs 전년 마지막 거래일 종가. *상장 후는 올해 상장 종목의 첫 종가 대비라 연초 기준과 다릅니다."})
    + vbarBlock("주요 빅테크 고점 대비 하락률", btDd, {drawdown: true, footnote: "최신가 vs 최근 1년 최고 종가. 0%에 가까울수록 고점 근처입니다."})
    + vbarBlock("주요 지수 ETF " + year + "년 수익률", idxYtd, {footnote: "DIA·SPY·QQQ·MAGS·SOXX의 최신가 vs 전년 마지막 거래일 종가."})
    + vbarBlock("주요 지수 ETF 고점 대비 하락률", idxDd, {drawdown: true, footnote: "최신가 vs 최근 1년 최고 종가."})
    + "</div>"
    + '<p class="meta num">출처 Yahoo Finance 일간 종가 · 종목별 최신 시세 중 가장 최근 ' + esc(kst(L.asOf)) + ' · 배당 재투자를 반영하지 않은 가격 수익률입니다. 시세가 확인되지 않은 기업은 추정하지 않고 \'시세 없음\'으로 표시합니다. 과거 수익률이며 매수 권유가 아닙니다.</p>'
    + "</section>";
  return html;
}

function renderLeaders(){
  var L = DATA.leaders || {};
  var ytd = L.ytd || {};
  var uni = ytdUniverses(ytd);
  var uniKeys = uni.map(function(u){ return u[0]; });
  if(uniKeys.indexOf(state.ytdUniverse) < 0) state.ytdUniverse = uniKeys[0];
  var year = (ytd.sp500 && ytd.sp500.asOf) ? new Date(ytd.sp500.asOf).getUTCFullYear() : ((L.asOf ? new Date(L.asOf).getUTCFullYear() : new Date().getFullYear()));
  var mega = L.mega || [];
  var kStocks = krStocks();
  var mFilter = state.leaderMarket;
  var showUs = mFilter !== "kr", showKr = mFilter !== "us";
  var periods = [["d1","일간"],["w1","주간"],["m1","월간"],["y1","연간"]];
  var markets = [["all","전체"],["us","미국"],["kr","국내"]];
  var first15 = mega.slice(0, 15), rest = mega.slice(15);
  var treemapHtml = showUs
    ? ('<div class="treemap-block"><div class="treemap-head"><h4 id="treemap-title">시총 상위 ' + state.treemapCount + '종목 맵 · ' + periodShort[state.leaderPeriod] + '</h4>'
      + '<div class="treemap-controls" role="group" aria-label="맵 타일 수와 크기">'
      + '<button type="button" class="chip-btn' + (state.treemapCount === 15 ? " active" : "") + '" data-treemap-count="15" aria-pressed="' + (state.treemapCount === 15) + '" aria-label="맵 상위 15종목 보기">상위 15</button>'
      + '<button type="button" class="chip-btn' + (state.treemapCount === 30 ? " active" : "") + '" data-treemap-count="30" aria-pressed="' + (state.treemapCount === 30) + '" aria-label="맵 상위 30종목 보기">상위 30</button>'
      + '<button type="button" class="chip-btn" id="treemap-expand" aria-pressed="' + state.treemapExpanded + '" aria-label="' + (state.treemapExpanded ? "맵 작게 보기" : "맵 크게 보기") + '">' + (state.treemapExpanded ? "작게 보기" : "크게 보기") + '</button>'
      + '</div></div>'
      + '<p class="meta" id="treemap-legend"></p>'
      + '<div class="treemap' + (state.treemapExpanded ? " expanded" : "") + '" id="treemap" role="group" aria-label="섹터별 시가총액 트리맵"></div>'
      + '<p class="meta" id="treemap-note"></p>'
      + '</div>')
    : '<div class="treemap-block" id="treemap-kr-note"><p class="meta">국내 종목은 Yahoo chart API 가 시가총액을 제공하지 않아 시총 맵 대신 아래 국내 대표주 목록·수익률과 ETF 순위로 보여줍니다.</p></div>';
  var megaHtml = "";
  if(showUs){
    megaHtml += '<h4 class="mt" id="mega-title" style="font-size:15px;margin:16px 0 0">' + (showKr ? "미국 시총 상위주 현황" : "주요 시총 상위주 현황") + ' · ' + periodShort[state.leaderPeriod] + '</h4>'
      + '<ol class="leader-list" id="mega-list">' + first15.map(megaRow).join("") + '</ol>'
      + (rest.length ? '<details class="mega-more"><summary aria-label="시총 상위주 전체 ' + mega.length + '개 보기/접기">전체 ' + mega.length + '개 보기</summary><ol class="leader-list">' + rest.map(function(m, i){ return megaRow(m, i + 15); }).join("") + '</ol></details>' : '');
  }
  if(showKr){
    megaHtml += '<h4 class="mt" id="kr-stock-title" style="font-size:15px;margin:16px 0 0">국내 대표주 현황 · ' + periodShort[state.leaderPeriod] + ' <span class="meta" style="font-weight:600">(' + kStocks.length + '종목 · 원화)</span></h4>'
      + (kStocks.length
          ? '<ol class="leader-list" id="kr-stock-list">' + kStocks.map(megaRow).join("") + '</ol>'
          : '<p class="dim">국내 대표주 데이터가 아직 없습니다. 다음 데이터 갱신 후 표시됩니다.</p>');
  }
  var html = ''
    + '<section class="panel panel-compact" id="leaders-panel">'
    + '<h2>주도주·ETF 현황</h2><p class="panel-sub">기간별 수익률로 주도 테마를 봅니다.</p>'
    + '<details class="help-details"><summary aria-label="주도주·ETF 현황 설명 보기/숨기기">?</summary><p class="help-body">어느 산업이 각광받고 주도주가 바뀌려는지, 기간별 수익률로 한눈에 봅니다. 기간 칩으로 일간·주간·월간·연간을 바꾸고, 시장 칩(전체·미국·국내)으로 미국과 국내 대표주·ETF를 구분해 봅니다. 국내 종목은 원화(KRW) 기준이며, \'조짐·로테이션 자세히\'를 펼치면 새로 강해지는 조짐·힘이 빠지는 조짐·반도체 vs 보안과 판단 기준을 볼 수 있습니다.</p></details>'
    + '<div class="chip-row" role="group" aria-label="수익률 기간">'
    + periods.map(function(p){ return '<button type="button" class="chip-btn' + (state.leaderPeriod === p[0] ? " active" : "") + '" data-leader-period="' + p[0] + '" aria-pressed="' + (state.leaderPeriod === p[0]) + '">' + p[1] + '</button>'; }).join("")
    + '</div>'
    + '<div class="chip-row market-filter-row" role="group" aria-label="시장 구분 필터"><span class="dim market-filter-label">시장</span>'
    + markets.map(function(m){ return '<button type="button" class="chip-btn' + (state.leaderMarket === m[0] ? " active" : "") + '" data-leader-market="' + m[0] + '" aria-pressed="' + (state.leaderMarket === m[0]) + '">' + m[1] + '</button>'; }).join("")
    + '</div>'
    + '<div class="insight-box" id="leaders-insight"></div>'
    + treemapHtml
    + megaHtml
    + '<p class="meta" id="etf-rank-basis"></p>'
    + '<details class="rank-basis-details"><summary>? 오른/빠진 목록 기준</summary><p class="meta">후보는 시장 ETF(SPY·QQQ·DIA·IWM·KODEX 200)를 뺀 미국·국내 섹터·테마·원자재·채권·국가 ETF 중 선택한 기간의 수익률이 확인된 것만 셉니다(시장 필터에 따라 미국·국내 구분). 그래서 기간을 바꾸면 후보 개수가 달라질 수 있습니다. 수익률은 최신가와 일간 1거래일·주간 5거래일·월간 21거래일·연간 252거래일 전 종가를 비교한 값입니다. 후보가 20개 이상이면 오른 쪽과 빠진 쪽을 10개씩, 20개 미만이면 각 목록을 후보의 절반 이하로 줄여 같은 ETF가 양쪽에 함께 나오지 않게 합니다(후보 1개면 오른 쪽에만 1개). \'많이 빠진\' 쪽은 실제로 하락한 것만이 아니라 후보 안에서 상대적으로 낮은 순이라, 전체가 오른 날에는 오른 ETF가 포함될 수 있습니다. 과거 수익률 순위이며 매수 권유가 아닙니다.</p></details>'
    + '<div id="etf-ranks"></div>'
    + '<div class="leader-foot"><p>시세 기준: Yahoo Finance · 종목별 최신 시세 중 가장 최근 ' + esc(kst(L.asOf)) + ' · 조회 ' + esc(kst(L.queriedAt)) + ' (출처 지연 가능). 행마다 가격과 종목별 기준시각(KST)을 표시하며, 장 마감·휴장 시 마지막 체결가일 수 있습니다. 수익률은 최신가와 1·5·21·252거래일 전 종가 비교입니다. 국내 종목은 원화(KRW) 기준입니다.</p>'
    + '<p>시가총액: Yahoo Finance quote 조회 시점 값 · 조회 ' + esc(kst(L.queriedAt)) + ' — 미국 시총 상위주에만 표시하며, 국내 종목은 시가총액을 제공하지 않아 목록·수익률로만 보여줍니다. 시총을 확보하지 못한 미국 종목은 순위 뒤로 보냅니다. 과거 수익률이며 매수 권유가 아닙니다.</p></div>'
    + '</section>'
    + '<section class="panel panel-compact" id="ytd-ranking-panel">'
    + '<h2>' + year + '년 올해 수익률 순위</h2><p class="panel-sub">달리는 말과 많이 내린 종목을 같은 기준으로 봅니다.</p>'
    + '<details class="help-details"><summary aria-label="올해 수익률 순위 설명 보기/숨기기">?</summary><p class="help-body">올해 수익률은 최신가와 전년 마지막 거래일 종가를 비교한 가격 수익률입니다. 많이 내렸다는 이유만으로 저평가라고 보지 않으며, 고점 대비 하락률을 함께 표시합니다. 시장 필터(전체·미국·국내)에 따라 대상 칩이 미국 대표주·ETF 또는 국내 대표주·ETF로 바뀝니다.</p></details>'
    + '<div class="chip-row" role="group" aria-label="올해 수익률 대상">'
    + uni.map(function(u){ return '<button type="button" class="chip-btn' + (state.ytdUniverse === u[0] ? " active" : "") + '" data-ytd-universe="' + u[0] + '" aria-pressed="' + (state.ytdUniverse === u[0]) + '">' + esc(u[1]) + '</button>'; }).join("")
    + '</div>'
    + '<div class="mode-row" role="group" aria-label="많이 오른 쪽과 많이 내린 쪽">'
    + '<button type="button" class="mode-btn' + (state.ytdSide === "top" ? " active" : "") + '" data-ytd-side="top" aria-pressed="' + (state.ytdSide === "top") + '">달리는 말 Top10</button>'
    + '<button type="button" class="mode-btn' + (state.ytdSide === "bottom" ? " active" : "") + '" data-ytd-side="bottom" aria-pressed="' + (state.ytdSide === "bottom") + '">많이 내린 Bottom10</button>'
    + '</div>'
    + '<p class="meta">올해 수익률 순위는 이 대시보드가 추적 중인 미국 주식 ' + ((L.mega || []).length) + '개·ETF ' + ((L.etfs || []).length) + '개와 국내 대표주 ' + krStocks().length + '개·ETF ' + krEtfs().length + '개의 실제 일간 종가로 매 갱신마다 다시 계산합니다. S&amp;P 500·나스닥100 순위는 전체 구성종목이 아니라 추적 중인 대표주 기준이며 각 표 아래에 대상·기준을 적었습니다. 위·아래 목록이 10개 미만인 대상은 서로 겹치지 않게 절반씩만 보여줍니다.</p>'
    + ytdViewsHtml(ytd)
    + '</section>'
    + bigTechPanelHtml()
    + '<p class="back-row"><a class="back-link" href="#snapshot-top">↑ 맨 위 섹션 목록으로</a></p>';
  document.getElementById("tab-leaders").innerHTML = html;
  renderLeaderInsights(state.leaderPeriod);
  renderTreemap();
  renderEtfRanks(state.leaderPeriod);
}

/* ================================================================== *
 *  종목 (추적 중인 종목 로컬 검색 + 13F)
 * ================================================================== */
function stockCardHtml(it){
  var d1 = (it.ret || {}).d1, ytd = it.ytd;
  var lastRet = ytd != null ? ytd : it.sinceListed;
  return '<button type="button" class="stock-card" data-open-detail="' + esc(it.symbol) + '" aria-label="' + esc(stockName(it)) + ' (' + esc(it.symbol) + ') 상세 차트 열기">'
    + '<span class="stock-card-sym num">' + esc(marketSymbolText(it)) + '</span>'
    + '<span class="stock-card-name">' + esc(stockName(it)) + '</span>'
    + '<span class="stock-card-ret num ' + retClass(d1) + '">' + pctTxt(d1) + '</span>'
    + '<span class="stock-card-ret num ' + retClass(lastRet) + '">' + pctTxt(lastRet) + '</span>'
    + '</button>';
}
function renderStockResults(){
  var box = document.getElementById("stock-result");
  if(!box) return;
  var q = state.stockQuery.trim().toLowerCase();
  var megaList = usStocks(), etfList = usEtfs(), kStockList = krStocks(), kEtfList = krEtfs();
  var filter = state.stockMarket;
  var stocks = filter === "kr" ? kStockList : (filter === "us" ? megaList : megaList.concat(kStockList));
  var etfs = filter === "kr" ? kEtfList : (filter === "us" ? etfList : etfList.concat(kEtfList));
  var pool = stocks.map(function(m){ return {item: m, kind: "주식"}; })
    .concat(etfs.map(function(e){ return {item: e, kind: "ETF"}; }));
  if(!q){
    function block(title, arr, note){
      if(!arr.length) return "";
      return '<h4 class="mt">' + esc(title) + ' ' + arr.length + ' <span class="dim" style="font-weight:600;font-size:12px">· ' + note + '</span></h4>'
        + '<div class="stock-grid">' + arr.map(stockCardHtml).join("") + '</div>';
    }
    var lead = filter === "kr"
      ? "추적 중인 국내 대표주 " + kStockList.length + "개와 주요 ETF " + kEtfList.length + "개입니다."
      : filter === "us"
        ? "추적 중인 미국 시총 상위 주식 " + megaList.length + "개와 주요 ETF " + etfList.length + "개입니다."
        : "추적 중인 미국 주식 " + megaList.length + "개·ETF " + etfList.length + "개와 국내 대표주 " + kStockList.length + "개·ETF " + kEtfList.length + "개입니다.";
    box.innerHTML = '<p class="meta">' + esc(lead) + ' 항목을 누르면 최근 2년 차트·50/200일선·낙폭·관련 뉴스가 열립니다. 검색으로 좁힐 수도 있습니다. 예: AAPL, 삼성전자, 반도체, SMH</p>'
      + (filter !== "kr" ? block("미국 주식", megaList, "전일 · 올해") : "")
      + (filter !== "us" ? block("국내 주식", kStockList, "전일 · 올해 · 원화") : "")
      + (filter !== "kr" ? block("미국 ETF", etfList, "전일 · 올해") : "")
      + (filter !== "us" ? block("국내 ETF", kEtfList, "전일 · 올해 · 원화") : "");
    return;
  }
  var hits = pool.filter(function(x){
    var it = x.item;
    return (it.symbol || "").toLowerCase().indexOf(q) >= 0
      || (it.name || "").toLowerCase().indexOf(q) >= 0
      || (it.theme || "").toLowerCase().indexOf(q) >= 0
      || (it.sector || "").toLowerCase().indexOf(q) >= 0;
  }).slice(0, 12);
  if(!hits.length){
    box.innerHTML = '<p class="dim" style="padding:16px 0">‘' + esc(state.stockQuery.trim()) + '’에 맞는 추적 종목이 없습니다. 이 대시보드는 미국 시총 상위 주식·주요 ETF와 국내 대표주·ETF를 추적합니다.</p>';
    return;
  }
  box.innerHTML = hits.map(function(x){
    var it = x.item, watched = watchlist.symbols.indexOf(it.symbol) >= 0;
    var d1 = (it.ret || {}).d1, ytd = it.ytd;
    return '<div class="stock-result-row"><button type="button" class="sr-main stock-open" data-open-detail="' + esc(it.symbol) + '" aria-label="' + esc(stockName(it)) + ' (' + esc(it.symbol) + ') 상세 차트 열기"><b>' + esc(marketSymbolText(it)) + '</b> · ' + esc(stockName(it))
      + '<span class="num dim" style="display:block;font-size:12px">' + priceTxt(it.price, it.currency) + ' · 전일 <span class="' + retClass(d1) + '">' + pctTxt(d1) + '</span>'
      + (ytd != null ? ' · 올해 <span class="' + retClass(ytd) + '">' + pctTxt(ytd) + '</span>' : (it.sinceListed != null ? ' · 상장 후 ' + pctTxt(it.sinceListed) : ''))
      + (itemMarket(it) === "KR" ? ' · 국내' : '') + ' · 기준 ' + esc(kst(it.asOf)) + '</span></button>'
      + '<button type="button" class="pill-btn" data-watch-sym="' + esc(it.symbol) + '">' + (watched ? "★ 관심" : "☆ 관심") + '</button></div>';
  }).join("");
}
function renderStock(){
  var gurus = DATA.gurus || [];
  var stockMarkets = [["all","전체"],["us","미국"],["kr","국내"]];
  var html = ''
    + '<div class="panel panel-compact"><h2>종목분석</h2><p class="panel-sub">시세·차트와 공식 공시 재무를 쉽게 풀어 보여줘요.</p>'
    + '<details class="help-details"><summary aria-label="종목분석 설명 보기/숨기기">?</summary><p class="help-body">이 대시보드는 외부 서버 없이 GitHub Pages에서 동작하므로, 미국 시총 상위 주식·주요 ETF와 국내 대표주·ETF의 최신 시세·기간 수익률을 검색해 볼 수 있습니다. 시장 칩(전체·미국·국내)으로 구분해 보고, 항목을 누르면 2년 차트 모달이 열립니다. 미국 재무는 SEC EDGAR 공시가 출처입니다. 아래 대가 포트폴리오(13F)에는 각 대가의 상위 보유 종목이 정리되어 있습니다.</p></details>'
    + '<div class="chip-row market-filter-row" role="group" aria-label="종목 시장 구분 필터"><span class="dim market-filter-label">시장</span>'
    + stockMarkets.map(function(m){ return '<button type="button" class="chip-btn' + (state.stockMarket === m[0] ? " active" : "") + '" data-stock-market="' + m[0] + '" aria-pressed="' + (state.stockMarket === m[0]) + '">' + m[1] + '</button>'; }).join("")
    + '</div>'
    + '<div class="search-box"><label class="sr-only" for="stock-search">종목 검색</label><input id="stock-search" type="search" placeholder="종목 검색 (예: AAPL, 삼성전자, 반도체, SMH)" aria-label="추적 중인 종목 검색" value="' + esc(state.stockQuery) + '"></div>'
    + '<div id="stock-result"></div>'
    + '<p class="meta">미국 종목 재무는 SEC EDGAR 공시가 출처입니다. 국내 종목은 Yahoo Finance 일간 시세·차트만 표시하며 추정·비공식 수치는 표시하지 않습니다.</p></div>'
    + '<section class="panel"><h2>대가들은 뭘 들고 있나 (13F)</h2><p class="sub">대가 포트폴리오 · SEC EDGAR 공식 공시 기준입니다. 분기 종료 후 최대 45일 지연 자료라 지금 보유와 다를 수 있습니다.</p>'
    + '<div class="guru-grid">'
    + gurus.map(function(g){
        return '<article class="guru-card"><h3>' + esc(g.name) + ' <span class="dim">· ' + esc(g.firm) + '</span></h3>'
          + '<p class="meta">기준 ' + esc(g.asOf) + ' · 공시 ' + esc(g.filed) + ' · 총 ' + esc(g.total) + ' · ' + g.count + '종목</p>'
          + '<div class="table-wrap"><table class="plain-table"><thead><tr><th>상위 보유</th><th>비중</th><th>변화</th></tr></thead><tbody>'
          + (g.holdings || []).map(function(h){
              return '<tr><td><b>' + esc(h.ticker) + '</b> <span class="dim">' + esc(h.name) + '</span></td><td class="num">' + esc(h.weight) + '</td><td>' + esc(h.change) + '</td></tr>';
            }).join("")
          + '</tbody></table></div>'
          + (g.sold ? '<p class="meta">전량 매도: ' + esc(g.sold) + '</p>' : '')
          + (g.url ? '<p class="meta"><a href="' + esc(g.url) + '" rel="noreferrer">SEC EDGAR 원문 ↗</a></p>' : '')
          + '</article>';
      }).join("")
    + '</div>'
    + '<p class="meta">' + esc(DATA.gurus_queried_at || "") + '</p>'
    + '</section>'
    + '<p class="back-row"><a class="back-link" href="#snapshot-top">↑ 맨 위 섹션 목록으로</a></p>';
  document.getElementById("tab-stock").innerHTML = html;
  renderStockResults();
}

/* ================================================================== *
 *  종목·ETF 상세 모달 (2년 차트 · 50/200일 이동평균선 · 낙폭 · 관련 뉴스)
 * ================================================================== */
var DETAIL_NEWS_KEYWORDS = {
  AAPL: ["애플", "apple", "아이폰"],
  GOOGL: ["알파벳", "구글", "google", "유튜브", "제미나이"],
  MSFT: ["마이크로소프트", "microsoft", "애저", "코파일럿"],
  NVDA: ["엔비디아", "nvidia", "gpu"],
  AMZN: ["아마존", "amazon", "aws"],
  SPCX: ["스페이스x", "spacex", "스타링크"],
  ANT: ["앤트로픽", "anthropic", "클로드"],
  AVGO: ["브로드컴", "broadcom"],
  META: ["메타", "meta", "인스타그램", "왓츠앱"],
  TSM: ["tsmc", "대만반도체"],
  TSLA: ["테슬라", "tesla"],
  "BRK-B": ["버크셔", "버핏"],
  LLY: ["일라이릴리", "릴리", "비만치료제", "glp-1"],
  WMT: ["월마트", "walmart"],
  MU: ["마이크론", "micron", "메모리"],
  V: ["비자", "visa"],
  JPM: ["jp모건", "jpmorgan", "제이피모건"],
  AMD: ["amd", "에이엠디"],
  XOM: ["엑손모빌", "exxon"],
  JNJ: ["존슨앤드존슨", "johnson"],
  MA: ["마스터카드", "mastercard"],
  ABBV: ["애브비", "abbvie"],
  PLTR: ["팔란티어", "palantir"],
  COST: ["코스트코", "costco"],
  KO: ["코카콜라", "coca-cola"],
  PG: ["p&g", "프록터"],
  ORCL: ["오라클", "oracle"],
  HD: ["홈디포", "home depot"],
  BAC: ["뱅크오브아메리카", "bank of america"],
  UNH: ["유나이티드헬스", "unitedhealth"],
  NFLX: ["넷플릭스", "netflix"],
  CRM: ["세일즈포스", "salesforce"],
  SPY: ["s&p 500", "스탠더드앤푸어스", "미국 증시"],
  QQQ: ["나스닥100", "나스닥 100", "기술주"],
  DIA: ["다우존스", "다우지수"],
  IWM: ["러셀2000", "소형주"],
  MAGS: ["매그니피센트", "빅테크 7"],
  XLK: ["기술주", "기술 섹터", "it주"],
  XLC: ["커뮤니케이션", "미디어"],
  XLY: ["경기소비재"],
  XLF: ["금융주", "은행주", "금융 섹터"],
  XLV: ["헬스케어", "제약", "바이오"],
  XLE: ["에너지", "정유", "원유"],
  XLI: ["산업재"],
  XLP: ["필수소비재"],
  XLB: ["소재", "화학"],
  XLU: ["유틸리티", "전력"],
  XLRE: ["부동산", "리츠"],
  SMH: ["반도체", "hbm", "메모리"],
  SOXX: ["반도체"],
  BUG: ["사이버보안", "보안"],
  CIBR: ["사이버보안", "보안"],
  SKYY: ["클라우드"],
  IGV: ["소프트웨어", "saas"],
  NCLD: ["클라우드", "네오클라우드"],
  NASA: ["우주", "항공우주"],
  ARKQ: ["로봇", "자율주행"],
  ARKK: ["혁신 기술", "캐시 우드"],
  SHLD: ["방산", "국방"],
  GRID: ["전력망", "전력 인프라"],
  URA: ["우라늄", "원자력"],
  XBI: ["바이오테크", "바이오"],
  BLOK: ["블록체인", "비트코인", "암호화폐"],
  XME: ["광업", "금속", "원자재"],
  OIH: ["오일서비스", "유전"],
  GLD: ["금값", "금 시세", "국제 금"],
  SLV: ["은값", "은 시세", "귀금속"],
  USO: ["원유", "wti", "유가"],
  TLT: ["장기국채", "국채", "금리"],
  HYG: ["하이일드", "회사채"],
  EWY: ["한국 증시", "코스피", "원화"],
  EWT: ["대만 증시"],
  VWO: ["신흥국"],
  KWEB: ["중국 인터넷", "중국 기술주"],
  "005930.KS": ["삼성전자", "반도체"],
  "000660.KS": ["sk하이닉스", "하이닉스", "hbm", "메모리"],
  "373220.KS": ["lg에너지솔루션", "2차전지", "배터리"],
  "207940.KS": ["삼성바이오로직스", "바이오"],
  "005380.KS": ["현대차", "현대자동차"],
  "012450.KS": ["한화에어로스페이스", "방산"],
  "267260.KS": ["hd현대일렉트릭", "전력기기", "변압기"],
  "035420.KS": ["naver", "네이버"],
  "105560.KS": ["kb금융", "kb금융지주"],
  "005490.KS": ["posco", "포스코", "철강"],
  "069500.KS": ["코스피", "코스피200", "kodex 200"],
  "360750.KS": ["s&p 500", "미국 증시"],
  "133690.KS": ["나스닥100", "나스닥 100", "기술주"],
  "396500.KS": ["반도체", "hbm"],
  "091160.KS": ["반도체"],
  "305720.KS": ["2차전지", "배터리"]
};
var DETAIL_SECTOR_KEYWORDS = {
  "기술": ["기술주", "반도체", "인공지능", "소프트웨어", "빅테크"],
  "커뮤니케이션": ["커뮤니케이션", "광고", "스트리밍"],
  "경기소비재": ["소비재", "소매"],
  "필수소비재": ["필수소비재", "식음료"],
  "금융": ["금융", "은행", "대출"],
  "헬스케어": ["헬스케어", "제약", "의료"],
  "에너지": ["에너지", "원유", "유가"],
  "산업재": ["산업재", "제조"],
  "소재": ["소재", "화학"],
  "유틸리티": ["유틸리티", "전력"],
  "부동산": ["부동산", "리츠"],
  "반도체": ["반도체", "hbm", "메모리"],
  "2차전지": ["2차전지", "배터리", "전기차"],
  "바이오": ["바이오", "제약"],
  "자동차": ["자동차", "전기차"],
  "방산": ["방산", "국방"],
  "전력기기": ["전력기기", "변압기", "전력망"],
  "인터넷": ["인터넷", "플랫폼"],
  "철강·소재": ["철강", "소재"]
};
var DETAIL_GROUP_KEYWORDS = {
  "시장": ["미국 증시", "증시", "지수"],
  "섹터": ["섹터", "업종"],
  "테마": ["테마", "성장주"],
  "원자재": ["원자재", "원유", "금값"],
  "채권": ["채권", "금리", "국채"],
  "국가": ["해외 증시", "신흥국"]
};
function detailKeywords(item){
  var sym = item.symbol || "";
  var primary = [], secondary = [];
  (DETAIL_NEWS_KEYWORDS[sym] || []).forEach(function(k){ primary.push(k); });
  if(item.name) primary.push(item.name);
  if(item.theme) primary.push(item.theme);
  if(sym.length >= 4) primary.push(sym);
  (DETAIL_SECTOR_KEYWORDS[item.sector || ""] || []).forEach(function(k){ secondary.push(k); });
  (DETAIL_GROUP_KEYWORDS[item.group || ""] || []).forEach(function(k){ secondary.push(k); });
  function clean(arr){
    var seen = {}, out = [];
    arr.forEach(function(k){
      var n = norm(k);
      if(!n || n.length < 2 || seen[n]) return;
      seen[n] = 1; out.push(n);
    });
    return out;
  }
  return { primary: clean(primary), secondary: clean(secondary) };
}
function detailNewsPool(){
  var out = [];
  (DATA.news || []).forEach(function(n){
    out.push({ title: n.titleKo || n.title, url: n.url, source: n.sourceLabel || n.source, publishedAt: n.publishedAt,
      text: [n.titleKo, n.title, n.comment || "", n.category || ""].join(" ") });
  });
  var months = ((DATA.archive || {}).months || []);
  months.slice(-4).forEach(function(m){
    (m.items || []).forEach(function(n){
      out.push({ title: n.titleKo || n.title, url: n.url, source: n.sourceLabel || n.source, publishedAt: n.publishedAt,
        text: [n.titleKo, n.title, n.comment || "", n.category || ""].join(" ") });
    });
  });
  out.sort(function(a, b){ return a.publishedAt < b.publishedAt ? 1 : a.publishedAt > b.publishedAt ? -1 : 0; });
  return out;
}
function detailRelatedNews(item){
  var kw = detailKeywords(item);
  var pool = detailNewsPool();
  var seen = {}, hits = [], more = [];
  function matches(text, kws){
    var hay = norm(text);
    for(var i = 0; i < kws.length; i++){ if(hay.indexOf(kws[i]) >= 0) return true; }
    return false;
  }
  pool.forEach(function(n){
    if(seen[n.url]) return;
    if(matches(n.text, kw.primary)){ seen[n.url] = 1; hits.push(n); }
  });
  if(hits.length < 4){
    pool.forEach(function(n){
      if(seen[n.url]) return;
      if(matches(n.text, kw.secondary)){ seen[n.url] = 1; more.push(n); }
    });
  }
  return hits.concat(more).slice(0, 6);
}
function axisNum(v){
  var a = Math.abs(v);
  if(a >= 1000) return Math.round(v).toLocaleString("en-US");
  if(a >= 100) return Number(v).toFixed(0);
  if(a >= 10) return Number(v).toFixed(1);
  return Number(v).toFixed(2);
}
function detailChartSvg(sym, rangeKey){
  var hist = (DATA.history || {})[sym];
  if(!hist || !hist.d || hist.d.length < 2) return '<p class="dim detail-nochart">2년 주간 차트 데이터가 아직 없습니다. 다음 데이터 갱신 후 표시됩니다.</p>';
  var chartItem = findStock(sym) || {};
  var n0 = hist.d.length, startIdx = 0;
  if(rangeKey === "1y"){
    var lastD = new Date(hist.d[n0 - 1] + "T00:00:00Z");
    lastD.setUTCFullYear(lastD.getUTCFullYear() - 1);
    var cut = lastD.toISOString().slice(0, 10);
    for(var i = 0; i < n0; i++){ if(hist.d[i] >= cut){ startIdx = i; break; } }
    if(startIdx >= n0 - 2) startIdx = 0;
  }
  var d = hist.d.slice(startIdx), c = hist.c.slice(startIdx);
  var ma50 = (hist.ma50 || []).slice(startIdx), ma200 = (hist.ma200 || []).slice(startIdx);
  var n = d.length;
  var W = 720, H = 340, L = 54, R = 706, T = 16, B = 286;
  var vals = c.slice();
  [ma50, ma200].forEach(function(arr){ arr.forEach(function(v){ if(v != null && isFinite(v)) vals.push(v); }); });
  var minV = Math.min.apply(null, vals), maxV = Math.max.apply(null, vals);
  var pad = (maxV - minV) * 0.06 || Math.max(1, maxV * 0.02);
  minV -= pad; maxV += pad;
  function x(i){ return L + (n <= 1 ? 0 : (i / (n - 1)) * (R - L)); }
  function y(v){ return B - ((v - minV) / (maxV - minV)) * (B - T); }
  var parts = [];
  for(var t = 0; t <= 4; t++){
    var val = minV + (maxV - minV) * (t / 4);
    var yy = y(val);
    parts.push('<line x1="' + L + '" y1="' + yy.toFixed(1) + '" x2="' + R + '" y2="' + yy.toFixed(1) + '" stroke="var(--border)" stroke-width="1"></line>');
    parts.push('<text x="' + (L - 6) + '" y="' + (yy + 4).toFixed(1) + '" text-anchor="end" font-size="11" fill="var(--dim)">' + esc(axisNum(val)) + '</text>');
  }
  var xTicks = [0, Math.round((n - 1) / 3), Math.round((n - 1) * 2 / 3), n - 1];
  xTicks.forEach(function(i, idx){
    var anchor = idx === 0 ? "start" : (idx === xTicks.length - 1 ? "end" : "middle");
    parts.push('<text x="' + x(i).toFixed(1) + '" y="' + (B + 20) + '" text-anchor="' + anchor + '" font-size="11" fill="var(--dim)">' + esc(d[i]) + '</text>');
  });
  function line(arr, color, width){
    var segs = [], cur = [];
    arr.forEach(function(v, i){
      if(v == null || !isFinite(v)){ if(cur.length > 1) segs.push(cur.join(" ")); cur = []; return; }
      cur.push(x(i).toFixed(1) + "," + y(v).toFixed(1));
    });
    if(cur.length > 1) segs.push(cur.join(" "));
    return segs.map(function(pts){ return '<polyline points="' + pts + '" fill="none" stroke="' + color + '" stroke-width="' + width + '" stroke-linejoin="round" stroke-linecap="round"></polyline>'; }).join("");
  }
  parts.push(line(ma200, "#6d28d9", 1.6));
  parts.push(line(ma50, "#b45309", 1.6));
  parts.push(line(c, "#2563eb", 2.2));
  var lastC = c[n - 1];
  if(lastC != null){
    parts.push('<circle cx="' + x(n - 1).toFixed(1) + '" cy="' + y(lastC).toFixed(1) + '" r="3.5" fill="#2563eb"></circle>');
    parts.push('<text x="' + (x(n - 1) - 10).toFixed(1) + '" y="' + (y(lastC) + 4).toFixed(1) + '" text-anchor="end" font-size="12" font-weight="700" fill="#2563eb">' + esc(priceTxt(lastC, chartItem.currency)) + '</text>');
  }
  var aria = sym + " 최근 " + (rangeKey === "1y" ? "1년" : "2년") + " 주간 종가와 50일·200일 이동평균선, " + d[0] + "부터 " + d[n - 1] + "까지";
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="' + esc(aria) + '">' + parts.join("") + '</svg>';
}
function detailStat(label, valueHtml, cls, sub){
  return '<div class="detail-stat"><div class="detail-stat-label">' + esc(label) + '</div>'
    + '<div class="detail-stat-value num ' + (cls || "") + '">' + valueHtml + '</div>'
    + (sub ? '<div class="detail-stat-sub num">' + esc(sub) + '</div>' : '') + '</div>';
}
function detailStatsHtml(item, hist){
  var ret = item.ret || {};
  var st = (hist && hist.stats) || {};
  var lastC = hist && hist.c && hist.c.length ? hist.c[hist.c.length - 1] : item.price;
  var lastMa = hist && hist.ma200 && hist.ma200.length ? hist.ma200[hist.ma200.length - 1] : null;
  var maPct = (lastMa != null && lastC != null) ? ((lastC / lastMa - 1) * 100) : null;
  var ytd = item.ytd != null ? item.ytd : item.sinceListed;
  var html = "";
  html += detailStat(item.ytd != null ? "올해(YTD)" : "상장 후", pctTxt(ytd), retClass(ytd));
  html += detailStat("1개월", pctTxt(ret.m1), retClass(ret.m1));
  html += detailStat("3개월", pctTxt(ret.m3), retClass(ret.m3));
  html += detailStat("1년", pctTxt(ret.y1), retClass(ret.y1));
  html += detailStat("전고점 대비 (2년)", pctTxt(st.fromPeak != null ? st.fromPeak : item.drawdown), retClass(st.fromPeak != null ? st.fromPeak : item.drawdown), st.peakDate ? ("최고 " + priceTxt(st.peak, item.currency) + " · " + st.peakDate) : "");
  html += detailStat("2년 최대 낙폭(MDD)", pctTxt(st.mdd), retClass(st.mdd), st.mddPeakDate ? (st.mddPeakDate + " → " + st.mddTroughDate) : "");
  html += detailStat("200일선 대비", pctTxt(maPct), retClass(maPct), lastMa != null ? ("200일선 " + priceTxt(lastMa, item.currency) + (maPct >= 0 ? " · 위" : " · 아래")) : "200일 자료 없음");
  html += detailStat("전일", pctTxt(ret.d1), retClass(ret.d1), "1주 " + pctTxt(ret.w1));
  return html;
}
function detailNewsHtml(item){
  var hits = detailRelatedNews(item);
  if(!hits.length) return '<p class="dim">이 종목·섹터와 맞는 최신 뉴스가 지금 목록에 없습니다. <a href="#tab-research" data-tab="research">뉴스 탭에서 더 보기</a></p>';
  return '<ul class="detail-news">' + hits.map(function(n){
    return '<li><a href="' + esc(n.url) + '" rel="noreferrer">' + esc(n.title || "") + '</a>'
      + '<span class="detail-news-meta">' + esc(n.source || "") + ' · <span class="num">' + esc(kst(n.publishedAt)) + '</span></span></li>';
  }).join("") + '</ul>'
    + '<p class="meta">제목·요약의 키워드로 자동 매칭한 결과라 관련성이 낮은 기사가 섞일 수 있습니다. 최신 뉴스 + 최근 4개월 아카이브에서 찾습니다.</p>';
}
var lastDetailFocus = null;
function renderDetailModal(){
  var root = document.getElementById("detail-modal-root");
  if(!root) return;
  var sym = state.detailSymbol;
  if(!sym){
    root.innerHTML = "";
    root.classList.remove("open");
    document.body.classList.remove("modal-open");
    return;
  }
  var item = findStock(sym);
  if(!item){ state.detailSymbol = null; renderDetailModal(); return; }
  var oldDlg = root.querySelector(".detail-dialog");
  var prevScroll = oldDlg ? oldDlg.scrollTop : 0;
  var hist = (DATA.history || {})[sym] || null;
  var isEtf = item.kind === "etf" || (!item.name && !!item.theme);
  var subParts = [isEtf ? "ETF" : "주식", itemMarket(item) === "KR" ? "국내" : "미국"];
  if(item.sector) subParts.push(item.sector);
  if(item.group) subParts.push(item.group + (item.theme && item.theme !== item.name ? " · " + item.theme : ""));
  else if(item.theme) subParts.push(item.theme);
  var watched = watchlist.symbols.indexOf(sym) >= 0;
  var range = state.detailRange === "1y" ? "1y" : "2y";
  var ret = item.ret || {};
  var ytdVal = item.ytd != null ? item.ytd : item.sinceListed;
  var html = ''
    + '<div class="detail-backdrop" data-detail-close="1"></div>'
    + '<div class="detail-dialog" role="dialog" aria-modal="true" aria-labelledby="detail-title">'
    + '<div class="detail-head"><div><h2 id="detail-title" class="num">' + esc(sym) + ' <span class="detail-name">' + esc(stockName(item)) + '</span></h2>'
    + '<p class="meta">' + esc(subParts.join(" · ")) + ' · 기준 ' + esc(kst(item.asOf)) + (item.stale ? ' · <span class="delayed">이전 값 유지</span>' : '') + '</p></div>'
    + '<div class="detail-actions"><button type="button" class="pill-btn" data-watch-sym="' + esc(sym) + '">' + (watched ? "★ 관심" : "☆ 관심") + '</button>'
    + '<button type="button" class="detail-close" data-detail-close="1" aria-label="상세 닫기">✕</button></div></div>'
    + '<div class="detail-price-row"><span class="detail-price num">' + priceTxt(item.price, item.currency) + '</span>'
    + '<span class="num ' + retClass(ytdVal) + '" style="font-weight:800">' + (item.ytd != null ? "올해 " : "상장 후 ") + pctTxt(ytdVal) + '</span>'
    + '<span class="num ' + retClass(ret.d1) + '">전일 ' + pctTxt(ret.d1) + '</span></div>'
    + '<div class="detail-stats">' + detailStatsHtml(item, hist) + '</div>'
    + '<div class="detail-chart-head"><h3>주가 추이와 50일·200일 이동평균선</h3>'
    + '<div class="chip-row" role="group" aria-label="차트 기간"><button type="button" class="chip-btn' + (range === "1y" ? " active" : "") + '" data-detail-range="1y" aria-pressed="' + (range === "1y") + '">1년</button>'
    + '<button type="button" class="chip-btn' + (range === "2y" ? " active" : "") + '" data-detail-range="2y" aria-pressed="' + (range === "2y") + '">2년</button></div></div>'
    + '<div class="detail-legend"><span class="legend"><span class="swatch" style="background:#2563eb"></span>종가</span>'
    + '<span class="legend"><span class="swatch" style="background:#b45309"></span>50일선</span>'
    + '<span class="legend"><span class="swatch" style="background:#6d28d9"></span>200일선</span>'
    + '<span class="meta">주간 종가 · 이동평균선은 일간 종가로 계산</span></div>'
    + '<div class="detail-chart" id="detail-chart">' + detailChartSvg(sym, range) + '</div>'
    + '<p class="meta">이동평균선은 일간 종가 기준 50일·200일 단순이동평균을 주간 시점마다 계산했습니다. 2년 최대 낙폭(MDD)은 최근 2년 일간 종가의 고점 대비 최대 하락률이고, 전고점 대비는 2년 최고 종가 대비 현재가 낙폭입니다. 최신 일간 종가 기준이며 배당 재투자를 반영하지 않습니다.</p>'
    + '<h3 class="detail-news-title">관련 최신 뉴스</h3>'
    + detailNewsHtml(item)
    + '<p class="detail-foot meta">자료: Yahoo Finance 일간 종가(가격·수익률·차트) · 뉴스 원문 매체 · 매수·매도 권유가 아닌 참고용 정보입니다.</p>'
    + '</div>';
  root.innerHTML = html;
  root.classList.add("open");
  document.body.classList.add("modal-open");
  var dlg = root.querySelector(".detail-dialog");
  if(dlg) dlg.scrollTop = prevScroll;
}
function openDetailModal(sym){
  if(!sym || !DATA) return;
  lastDetailFocus = document.activeElement;
  state.detailSymbol = sym;
  state.detailRange = "2y";
  renderDetailModal();
  var closeBtn = document.querySelector("#detail-modal-root .detail-close");
  if(closeBtn && closeBtn.focus) closeBtn.focus();
}
function closeDetailModal(){
  state.detailSymbol = null;
  renderDetailModal();
  if(lastDetailFocus && lastDetailFocus.focus){ try{ lastDetailFocus.focus(); }catch(e){} }
  lastDetailFocus = null;
}

/* ================================================================== *
 *  뉴스
 * ================================================================== */
var NEWS_CATS = ["전체","투자 대가","연준·금리","트럼프·정책","빅테크·AI","해외 중앙은행","물가·고용","에너지·원자재","규제·보안","실적","테슬라·전기차","지정학·시장","생활·소비"];
var ALIASES = {"빌 애크먼":"bill ackman pershing square","워런 버핏":"warren buffett berkshire","스탠리 드러켄밀러":"stanley druckenmiller","레이 달리오":"ray dalio bridgewater","하워드 막스":"howard marks oaktree","마이클 버리":"michael burry scion","칼 아이칸":"carl icahn","데이비드 테퍼":"david tepper appaloosa","댄 로브":"dan loeb third point","캐시 우드":"cathie wood ark","조지 소로스":"george soros","피터 린치":"peter lynch"};
var archiveMonths = [];

function catMatch(item){
  if(state.newsCat === "전체") return true;
  if(state.newsCat === "투자 대가") return (item.gurus || []).length > 0;
  return item.category === state.newsCat;
}
function queryMatch(item){
  var tokens = state.newsQuery.trim().split(/\s+/).map(norm).filter(Boolean);
  if(!tokens.length) return true;
  var hay = norm([item.title, item.titleKo, item.comment || "", item.source, item.sourceLabel || "", item.category,
    (item.gurus || []).join(" "), (item.gurus || []).map(function(g){ return ALIASES[g] || ""; }).join(" ")].join(" "));
  return tokens.every(function(t){ return hay.indexOf(t) >= 0; });
}
function newsCard(item){
  var img = item.imageDataUri || item.imageRemoteUrl || null;
  var summary = esc(item.comment || "");
  (item.highlights || []).forEach(function(h){ if(h && summary.indexOf(esc(h)) >= 0) summary = summary.replace(esc(h), '<b class="hl">' + esc(h) + "</b>"); });
  var guru = (item.gurus || []).length ? '<span class="guru-badge">투자 대가 · ' + esc(item.gurus.join(" · ")) + "</span> · " : "";
  var cat = item.category !== "투자 대가" ? '<span class="cat-label">' + esc(item.category) + "</span> · " : "";
  var fig = img ? '<figure class="news-fig"><img src="' + esc(img) + '" alt="' + esc(item.imageAlt || "") + '" loading="lazy" onerror="this.parentNode.style.display=\'none\'">' + (item.imageCredit ? "<figcaption>사진: " + esc(item.imageCredit) + "</figcaption>" : "") + "</figure>" : "";
  var body = item.comment
    ? '<p class="news-summary">' + summary + "</p>"
    : '<p class="news-summary dim">' + esc(item.summaryError || "원문 설명이 부족해 핵심요약을 만들지 못했습니다. 원문을 확인해 주세요.") + "</p>";
  return '<article class="news-card"><p class="news-meta">' + cat + guru + "<span>" + esc(item.sourceLabel || item.source) + '</span> · <span class="num">' + esc(kst(item.publishedAt)) + "</span></p>"
    + '<a class="news-card-link" href="' + esc(item.url) + '" rel="noreferrer" aria-label="' + esc(item.titleKo) + " 원문 보기 (" + esc(item.sourceLabel || item.source) + ')">'
    + "<h4>" + esc(item.titleKo) + "</h4>" + body + fig + "</a>"
    + '<p class="news-links"><a href="' + esc(item.url) + '" rel="noreferrer">원문 보기 ↗</a>'
    + (item.titleKo !== item.title ? '<span class="dim orig-title">' + esc(item.title) + "</span>" : "") + "</p></article>";
}
function archiveRow(item){
  var guru = (item.gurus || []).length ? '<span class="guru-badge">투자 대가 · ' + esc(item.gurus.join(" · ")) + "</span> · " : "";
  var cat = item.category !== "투자 대가" ? '<span class="cat-label">' + esc(item.category) + "</span> · " : "";
  return '<article class="archive-row"><p class="news-meta"><span class="num"><b>' + esc(kstDate(item.publishedAt)) + "</b></span> · " + cat + guru + "<span>" + esc(item.sourceLabel || item.source) + "</span></p>"
    + '<a class="news-card-link" href="' + esc(item.url) + '" rel="noreferrer" aria-label="' + esc(item.titleKo) + " 원문 보기 (" + esc(item.sourceLabel || item.source) + ')">'
    + "<h4>" + esc(item.titleKo) + "</h4>"
    + (item.titleKo !== item.title ? '<p class="dim orig-title">' + esc(item.title) + "</p>" : "") + "</a>"
    + '<p class="news-links"><a href="' + esc(item.url) + '" rel="noreferrer">원문 보기 ↗</a></p></article>';
}
function newsCatCount(c, items){
  return items.filter(function(i){
    if(c === "전체") return true;
    if(c === "투자 대가") return (i.gurus || []).length > 0;
    return i.category === c;
  }).length;
}
function updateNewsCatFades(){
  var wrap = document.getElementById("news-cats");
  var left = document.getElementById("news-cats-fade-left");
  var right = document.getElementById("news-cats-fade-right");
  if(!wrap) return;
  var max = wrap.scrollWidth - wrap.clientWidth;
  if(left) left.hidden = !(wrap.scrollLeft > 4);
  if(right) right.hidden = !(wrap.scrollLeft < max - 4);
}
function newsSourceItems(){
  return ((DATA.news) || []).slice();
}
function renderNewsCats(){
  var wrap = document.getElementById("news-cats");
  if(!wrap) return;
  var prevScroll = wrap.scrollLeft;
  var searching = state.newsQuery.trim().length > 0;
  var chipItems = null;
  if(!searching){
    if(state.newsMode === "archive"){
      var month = archiveMonths.filter(function(m){ return m.month === state.archiveMonth; })[0];
      chipItems = month ? month.items : [];
    }else{
      chipItems = DATA.news || [];
    }
  }
  if(chipItems && state.newsCat !== "전체" && newsCatCount(state.newsCat, chipItems) === 0) state.newsCat = "전체";
  var visibleCats = NEWS_CATS.filter(function(c){ return !chipItems || c === "전체" || newsCatCount(c, chipItems) > 0; });
  wrap.innerHTML = visibleCats.map(function(c){
    var label = chipItems ? c + " " + newsCatCount(c, chipItems) : c;
    return '<button type="button" class="chip-btn' + (c === state.newsCat ? " active" : "") + '" data-news-cat="' + esc(c) + '" aria-pressed="' + (c === state.newsCat) + '">' + esc(label) + "</button>";
  }).join("");
  wrap.scrollLeft = prevScroll;
  var active = wrap.querySelector('[data-news-cat="' + state.newsCat + '"]');
  if(active){
    var left = active.offsetLeft, right = left + active.offsetWidth;
    if(left < wrap.scrollLeft + 8) wrap.scrollLeft = Math.max(0, left - 8);
    else if(right > wrap.scrollLeft + wrap.clientWidth - 40) wrap.scrollLeft = right - wrap.clientWidth + 48;
  }
  updateNewsCatFades();
}
function renderArchiveControls(){
  var controls = document.getElementById("news-archive-controls");
  var select = document.getElementById("archive-month-select");
  if(!controls || !select) return;
  controls.hidden = !(state.newsMode === "archive" && !state.newsQuery.trim());
  select.innerHTML = archiveMonths.map(function(m){
    var parts = m.month.split("-");
    return '<option value="' + esc(m.month) + '"' + (m.month === state.archiveMonth ? " selected" : "") + ">" + parts[0] + "년 " + Number(parts[1]) + "월 · " + m.items.length + "건</option>";
  }).join("");
}
function renderNews(){
  var list = document.getElementById("news-list");
  var line = document.getElementById("news-result-line");
  if(!list) return;
  renderArchiveControls();
  var searching = state.newsQuery.trim().length > 0;
  var archiveNote = document.getElementById("news-archive-note");
  if(archiveNote) archiveNote.hidden = !(searching || state.newsMode === "archive");
  if(line) line.hidden = !(searching || state.newsMode === "archive");
  if(searching){
    var latest = (DATA.news || []).filter(function(i){ return catMatch(i) && queryMatch(i); })
      .sort(function(a, b){ var ta = (a.displayTier == null ? 12 : a.displayTier), tb = (b.displayTier == null ? 12 : b.displayTier); if(ta !== tb) return ta - tb; return a.publishedAt < b.publishedAt ? 1 : a.publishedAt > b.publishedAt ? -1 : 0; });
    var arch = [];
    archiveMonths.forEach(function(m){ m.items.forEach(function(i){ if(catMatch(i) && queryMatch(i)) arch.push(i); }); });
    arch.sort(function(a, b){ return a.publishedAt < b.publishedAt ? 1 : -1; });
    line.textContent = "‘" + state.newsQuery.trim() + "’ 검색 결과 · 최신 " + latest.length + "건 · 아카이브 " + arch.length + "건" + (state.newsCat !== "전체" ? " · " + state.newsCat + " 안에서" : "");
    var html = "";
    if(latest.length) html += '<h3 class="mt">최신 뉴스</h3>' + latest.map(newsCard).join("");
    if(arch.length) html += '<h3 class="mt">아카이브 (2024년 1월~)</h3>' + arch.slice(0, 60).map(archiveRow).join("");
    if(!latest.length && !arch.length) html = '<div style="padding:32px 0;text-align:center"><p class="dim">‘' + esc(state.newsQuery.trim()) + "’에 맞는 뉴스가 없습니다.</p><button type=\"button\" class=\"pill-btn\" id=\"news-reset\">검색 초기화</button></div>";
    list.innerHTML = html;
    return;
  }
  if(state.newsMode === "archive"){
    var month = archiveMonths.filter(function(m){ return m.month === state.archiveMonth; })[0];
    var items = month ? month.items.filter(catMatch) : [];
    var parts = (state.archiveMonth || "").split("-");
    line.textContent = state.archiveMonth ? (parts[0] + "년 " + Number(parts[1]) + "월 아카이브 · " + items.length + "건 표시") : "아카이브가 비어 있습니다";
    list.innerHTML = items.length ? items.map(archiveRow).join("")
      : '<div style="padding:32px 0;text-align:center"><p class="dim">이 달 아카이브에 맞는 기사가 없습니다.</p></div>';
    return;
  }
  var latestItems = (DATA.news || []).filter(catMatch)
    .sort(function(a, b){ var ta = (a.displayTier == null ? 12 : a.displayTier), tb = (b.displayTier == null ? 12 : b.displayTier); if(ta !== tb) return ta - tb; return a.publishedAt < b.publishedAt ? 1 : a.publishedAt > b.publishedAt ? -1 : 0; });
  line.textContent = "최신 뉴스 " + latestItems.length + "건" + (state.newsCat !== "전체" ? " · " + state.newsCat : "");
  list.innerHTML = latestItems.length ? latestItems.map(newsCard).join("")
    : '<div style="padding:32px 0;text-align:center"><p class="dim">최신 뉴스에 맞는 기사가 없습니다. 과거 발언은 아카이브에서 볼 수 있어요.</p></div>';
}

function renderResearch(){
  archiveMonths = ((DATA.archive || {}).months || []).slice().sort(function(a, b){ return a.month < b.month ? -1 : 1; });
  if(!state.archiveMonth) state.archiveMonth = archiveMonths.length ? archiveMonths[archiveMonths.length - 1].month : "";
  var cov = (DATA.archive || {}).coverage || {};
  var covText = "아카이브 " + (cov.rangeStart || "2024-01") + "~" + (cov.rangeEnd || "") + " 전체 " + (cov.totalMonths || archiveMonths.length) + "개월 중 " + (cov.filledMonths || archiveMonths.length) + "개월 수록 · 총 " + (cov.totalItems || 0) + "건 (투자 대가 " + (cov.totalGuruItems || 0) + "건)";
  var metas = DATA.news_meta || {};
  var notice = "";
  if(metas.notice && metas.failedSummaries > 0 && state.newsMode === "latest"){
    // 스냅샷 시점 안내 (자동 수집 헤드라인은 아래에서 개별 표시)
  }
  var html = ''
    + '<div class="panel panel-compact"><h2>주요 뉴스 — 핵심요약</h2><p class="panel-sub">핵심요약으로 바로 봅니다.</p>'
    + '<details class="help-details"><summary aria-label="주요 뉴스 설명 보기/숨기기">?</summary><p class="help-body">최신 뉴스는 핵심요약으로, 2024년 1월부터의 아카이브는 월별 선별 목록으로 봅니다. 검색은 제목·핵심요약·출처·대가 이름(예: 버핏, 관세, CNBC)으로 최신 뉴스와 아카이브를 함께 찾습니다. 카테고리 칩은 옆으로 밀어 볼 수 있고, 지금 목록에 기사가 있는 카테고리만 건수와 함께 보여주며, \'투자 대가\'는 유명 투자자 이름이 언급된 기사만 모읍니다. 최신 헤드라인은 Google News RSS에서 자동 수집되며, 상세 요약은 원문에서 확인하세요.</p></details>'
    + '<div class="search-box"><label class="sr-only" for="news-search">뉴스 검색</label><input id="news-search" type="search" placeholder="제목·핵심요약·출처·대가 이름 검색" aria-label="뉴스 검색: 제목, 핵심요약, 출처, 투자 대가 이름" value="' + esc(state.newsQuery) + '"><button type="button" class="search-clear" id="news-search-clear" aria-label="뉴스 검색어 지우기" ' + (state.newsQuery ? "" : "hidden") + '>×</button></div>'
    + '<div class="mode-row" role="group" aria-label="뉴스 보기 방식"><button type="button" class="mode-btn' + (state.newsMode === "latest" ? " active" : "") + '" data-news-mode="latest">최신 뉴스</button><button type="button" class="mode-btn' + (state.newsMode === "archive" ? " active" : "") + '" data-news-mode="archive">아카이브 2024.01~</button></div>'
    + '<div class="chip-scroll-wrap"><div class="chip-row chip-scroll" id="news-cats" role="group" aria-label="뉴스 카테고리 (옆으로 밀어 더 보기)"></div>'
    + '<span class="chip-fade chip-fade-left" id="news-cats-fade-left" aria-hidden="true" hidden>‹</span>'
    + '<span class="chip-fade chip-fade-right" id="news-cats-fade-right" aria-hidden="true">›</span></div>'
    + '<p class="meta" id="news-archive-note" hidden>' + esc(DATA.archive ? DATA.archive.note : covText) + '</p>'
    + '<div id="news-archive-controls" hidden><div class="cal-head"><button type="button" class="cal-nav" data-archive-move="-1" aria-label="이전 달 아카이브 보기">‹</button><label class="sr-only" for="archive-month-select">아카이브 월 선택</label><select id="archive-month-select" class="cal-month-select"></select><button type="button" class="cal-nav" data-archive-move="1" aria-label="다음 달 아카이브 보기">›</button></div></div>'
    + '<p class="num" id="news-result-line" aria-live="polite" style="font-weight:700" hidden></p>'
    + '<div id="news-list"></div>'
    + '<p class="meta">뉴스 수집: ' + esc(kst(metas.fetchedAt || DATA.updated_at)) + ' · 최신 헤드라인은 Google News RSS, 아카이브는 스냅샷 수집분입니다. 기사 요약·사진은 라이선스 위험을 줄이기 위해 원문 링크 중심으로 표시합니다.</p>'
    + '</div>'
    + '<p class="back-row"><a class="back-link" href="#snapshot-top">↑ 맨 위 섹션 목록으로</a></p>';
  document.getElementById("tab-research").innerHTML = html;
  renderNewsCats();
  renderNews();
}

/* ================================================================== *
 *  경제 캘린더
 * ================================================================== */
var calEvents = [];
var calMonths = [];
var todayKey = kstKey(Date.now());

function shortLabel(ev){
  if(ev.title.indexOf("FOMC 금리") >= 0) return "FOMC";
  if(ev.title.indexOf("의사록") >= 0) return "의사록";
  if(ev.title.indexOf("소비자물가(CPI)") >= 0) return "CPI";
  if(ev.title.indexOf("고용보고서") >= 0) return "고용";
  if(ev.title.indexOf("JOLTS") >= 0) return "구인";
  if(ev.title.indexOf("PCE") >= 0) return "PCE";
  if(ev.title.indexOf("GDP") >= 0) return "GDP";
  if(ev.title.indexOf("기준금리") >= 0) return "금통위";
  if(ev.title.indexOf("생산자물가") >= 0) return "생산자";
  if(ev.title.indexOf("소비자물가동향") >= 0) return "물가";
  if(ev.title.indexOf("소비자동향") >= 0) return "심리";
  if(ev.title.indexOf("기업경기") >= 0) return "기업";
  if(ev.title.indexOf("산업활동") >= 0) return "산업";
  return ev.title;
}
var CAL_ALIASES = {"금통위":["기준금리","금융통화위원회"],"cpi":["소비자물가"],"소비자물가":["cpi","소비자물가동향"],"물가":["소비자물가","생산자물가","pce","cpi"],"fomc":["금리결정","의사록"],"연준":["fomc"],"pce":["개인소비지출"],"gdp":["국내총생산"],"고용":["고용보고서","실업률","구인"],"구인":["jolts"]};
function calMatch(ev){
  if(state.calCountry !== "전체" && ev.country !== state.calCountry) return false;
  if(state.calMajor && !ev.major) return false;
  var tokens = state.calQuery.trim().split(/\s+/).map(norm).filter(Boolean);
  if(!tokens.length) return true;
  var hay = norm([ev.title, ev.agency, ev.country, ev.sourceName, ev.note, shortLabel(ev), ev.major ? "주요" : "참고", kstKey(new Date(ev.at).getTime())].join(" "));
  return tokens.every(function(t){
    if(hay.indexOf(t) >= 0) return true;
    return (CAL_ALIASES[t] || []).some(function(a){ return hay.indexOf(norm(a)) >= 0; });
  });
}
function calMove(ev){
  var move = ev.marketMove;
  if(!move) return "";
  var items = (move.items || []).map(function(item){
    return '<span class="dim">' + esc(item.label) + '</span> <b class="num ' + (item.tone === "up" ? "up" : item.tone === "down" ? "down" : "dim") + '">' + esc(item.text) + "</b>";
  }).join(" · ");
  return '<div class="cal-move"><p class="cal-move-items"><b class="cal-move-title">발표 전후 시장 움직임</b> ' + items + '</p><p class="meta">' + esc(move.basis) + " · 같은 날 다른 요인으로도 움직일 수 있어요</p></div>";
}
function calRow(ev, showForecast, showMove){
  var when = ev.dateOnly ? kstDate(ev.at) : kst(ev.at);
  return '<li class="cal-row"><p class="news-meta"><span class="num"><b>' + esc(when) + "</b></span> · <span>" + esc(ev.country) + "</span> · <span>" + esc(ev.agency) + '</span> · <span class="' + (ev.major ? "cat-label" : "dim") + '">' + (ev.major ? "주요" : "참고") + '</span> · <a class="cal-src" href="' + esc(ev.sourceUrl) + '" rel="noreferrer" aria-label="' + esc(ev.title) + " 일정 공식 출처 열기: " + esc(ev.sourceName) + '">일정 출처 ↗</a></p>'
    + '<p class="cal-title">' + esc(ev.title) + (ev.note ? ' <span class="dim" style="font-weight:400;font-size:13px">' + esc(ev.note) + "</span>" : "") + "</p>"
    + (ev.actualText ? '<p class="cal-actual">실제값 <b>' + esc(ev.actualText) + "</b>" + (ev.prevText ? " · 이전값 " + esc(ev.prevText) : "") + (ev.actualSource ? ' · <span class="dim">출처 ' + esc(ev.actualSource) + '</span>' : "") + "</p>" : "")
    + (showForecast ? '<p class="dim cal-note">예상치 미제공 — 라이선스가 확인된 컨센서스 출처가 아직 연결되지 않아 추정으로 채우지 않습니다</p>' : "")
    + ((showForecast || showMove) ? calMove(ev) : "")
    + "</li>";
}
function renderCalendar(){
  var grid = document.getElementById("cal-grid");
  var select = document.getElementById("cal-month-select");
  var countEl = document.getElementById("cal-month-count");
  var list = document.getElementById("cal-list");
  var line = document.getElementById("cal-result-line");
  if(!grid || !list) return;
  if(select){
    select.innerHTML = calMonths.map(function(m){
      var p = m.split("-");
      return '<option value="' + esc(m) + '"' + (m === state.calMonth ? " selected" : "") + ">" + p[0] + "년 " + Number(p[1]) + "월</option>";
    }).join("");
  }
  var filtered = calEvents.filter(calMatch);
  var parts = state.calMonth.split("-"), year = Number(parts[0]), month = Number(parts[1]);
  var first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  var days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  var byDay = {};
  filtered.forEach(function(ev){
    var key = kstKey(new Date(ev.at).getTime());
    if(key.slice(0, 7) !== state.calMonth) return;
    (byDay[key] = byDay[key] || []).push(ev);
  });
  var cells = "", count = 0;
  for(var i = 0; i < first; i++) cells += "<span></span>";
  for(var d = 1; d <= days; d++){
    var key = state.calMonth + "-" + String(d).padStart(2, "0");
    var evs = byDay[key] || []; count += evs.length;
    var chips = evs.slice(0, 2).map(function(ev){
      return '<span class="cal-chip' + (ev.major ? " major" : "") + (ev.country === "한국" ? " kr" : "") + '">' + esc(shortLabel(ev)) + "</span>";
    }).join("");
    cells += '<button type="button" class="cal-day' + (key === todayKey ? " today" : "") + (key === state.calSelected ? " selected" : "") + '" data-cal-day="' + key + '" aria-label="' + month + "월 " + d + "일 일정 " + evs.length + '건"><span class="cal-dnum">' + d + "</span>" + chips + (evs.length > 2 ? '<span class="cal-more">+' + (evs.length - 2) + "건</span>" : "") + "</button>";
  }
  grid.innerHTML = cells;
  if(countEl) countEl.textContent = "이 달 " + count + "건";
  var detail = document.getElementById("cal-day-detail");
  if(detail){
    if(state.calSelected){
      var dayEvents = filtered.filter(function(ev){ return kstKey(new Date(ev.at).getTime()) === state.calSelected; });
      var dp = state.calSelected.split("-");
      detail.innerHTML = '<div style="background:var(--surface2);border-radius:10px;padding:8px 0;margin-top:8px"><p style="font-weight:800;padding:0 16px;margin:4px 0" class="num">' + Number(dp[1]) + "월 " + Number(dp[2]) + "일" + (state.calSelected === todayKey ? " (오늘)" : "") + ' <span class="dim" style="font-weight:600">일정 ' + dayEvents.length + "건</span></p>"
        + (dayEvents.length ? '<ul class="cal-list" style="padding:0 16px">' + dayEvents.map(function(ev){ return calRow(ev, true); }).join("") + "</ul>" : '<p class="dim" style="padding:0 16px">이 날은 표시할 일정이 없습니다.</p>') + "</div>";
    }else detail.innerHTML = "";
  }
  var searching = state.calQuery.trim().length > 0;
  if(line) line.textContent = searching ? ("검색 결과 " + filtered.length + "건") : "";
  if(searching){
    var results = filtered.slice().reverse();
    list.innerHTML = results.length
      ? '<section class="panel"><h3>검색 결과</h3><p class="sub num">' + results.length + '건 · 최신 날짜 먼저</p><ul class="cal-list">' + results.slice(0, 60).map(function(ev){ return calRow(ev); }).join("") + "</ul></section>"
      : '<div style="padding:40px 0;text-align:center"><p class="dim">‘' + esc(state.calQuery.trim()) + '’에 맞는 일정이 없습니다.</p><button type="button" class="pill-btn" id="cal-reset">검색 초기화</button></div>';
    return;
  }
  var now = Date.now();
  var recent = filtered.filter(function(ev){ var t = new Date(ev.at).getTime(); return ev.major && t <= now && t >= now - 72 * 3600000; }).reverse();
  var upcoming = filtered.filter(function(ev){ var t = new Date(ev.at).getTime(); return t > now - 2 * 3600000 && recent.indexOf(ev) < 0; }).slice(0, 24);
  list.innerHTML = (recent.length ? '<section class="panel"><h3>최근 발표 결과</h3><ul class="cal-list">' + recent.map(function(ev){ return calRow(ev, false, true); }).join("") + "</ul></section>" : "")
    + (upcoming.length ? '<section class="panel"><h3>예정 일정</h3><ul class="cal-list">' + upcoming.map(function(ev){ return calRow(ev); }).join("") + "</ul></section>" : "")
    + (!recent.length && !upcoming.length ? '<p class="dim" style="padding:24px 0;text-align:center">표시할 일정이 없습니다. 검색어·필터를 바꿔 보세요.</p>' : "");
}

function nextEventLine(){
  var now = Date.now();
  var next = null;
  for(var i = 0; i < calEvents.length; i++){
    var t = new Date(calEvents[i].at).getTime();
    if(t > now){
      if(!next || t < new Date(next.at).getTime()) next = calEvents[i];
    }
  }
  if(!next) return "";
  var daysLeft = Math.ceil((new Date(next.at).getTime() - now) / 86400000);
  var label = daysLeft <= 0 ? "오늘" : ("D-" + daysLeft);
  return '<span class="num" style="font-weight:800;color:var(--accent)">다음 주요 발표까지 ' + label + '</span> · <span class="num">' + esc(kst(next.at)) + ' (한국시간)</span> · <b>' + esc(next.title) + '</b>' + (next.note ? ' <span class="dim">' + esc(next.note) + '</span>' : '') + ' <span class="dim">· ' + esc(next.country) + '</span>';
}
function renderCalendarShell(){
  calEvents = (DATA.calendar || []).slice().sort(function(a, b){ return new Date(a.at) - new Date(b.at); });
  calMonths = [];
  calEvents.forEach(function(ev){ var m = kstKey(new Date(ev.at).getTime()).slice(0, 7); if(calMonths.indexOf(m) < 0) calMonths.push(m); });
  calMonths.sort();
  var nowMonth = todayKey.slice(0, 7);
  if(!state.calMonth) state.calMonth = (calMonths.indexOf(nowMonth) >= 0) ? nowMonth : (calMonths.length ? calMonths[calMonths.length - 1] : nowMonth);
  var meta = DATA.calendar_meta || {};
  var guideTitle = meta.guideTitle || ("수록 " + (meta.rangeStart || "2024.01").replace("-", ".") + "~" + (meta.rangeEnd || "2028.01").replace("-", ".") + " · 예상치 미제공");
  var guideBody = meta.guideBody || "";
  var html = ''
    + '<h2 style="font-size:18px;margin:0">경제 캘린더</h2>'
    + '<div class="panel" style="margin-top:10px"><div class="cal-head">'
    + '<button type="button" class="cal-nav" data-cal-move="-1" aria-label="이전 달 보기">‹</button>'
    + '<label class="sr-only" for="cal-month-select">달력 월 선택</label>'
    + '<select id="cal-month-select" class="cal-month-select"></select>'
    + '<button type="button" class="cal-nav" data-cal-move="1" aria-label="다음 달 보기">›</button>'
    + '<span class="num dim" id="cal-month-count"></span></div>'
    + '<div class="cal-week" aria-hidden="true"><span class="sun">일</span><span>월</span><span>화</span><span>수</span><span>목</span><span>금</span><span class="sat">토</span></div>'
    + '<div class="cal-grid" id="cal-grid"></div>'
    + '<div id="cal-day-detail"></div></div>'
    + '<div class="cal-next"><p style="margin:0">' + nextEventLine() + '</p></div>'
    + '<div class="search-box"><label class="sr-only" for="calendar-search">캘린더 일정 검색</label><input id="calendar-search" type="search" placeholder="일정 검색 (예: FOMC, CPI, 금통위, 소비자물가, 한국은행)" aria-label="캘린더 일정 검색: 제목, 기관, 국가"><button type="button" class="search-clear" id="calendar-search-clear" aria-label="캘린더 검색어 지우기" hidden>×</button></div>'
    + '<div class="chip-row" role="group" aria-label="일정 필터" style="margin-top:10px">'
    + '<button type="button" class="chip-btn' + (state.calCountry === "전체" ? " active" : "") + '" data-cal-country="전체">전체</button>'
    + '<button type="button" class="chip-btn' + (state.calCountry === "미국" ? " active" : "") + '" data-cal-country="미국">미국</button>'
    + '<button type="button" class="chip-btn' + (state.calCountry === "한국" ? " active" : "") + '" data-cal-country="한국">한국</button>'
    + '<button type="button" class="chip-btn' + (state.calMajor ? " active" : "") + '" id="cal-major-only" aria-pressed="' + state.calMajor + '">주요만 보기</button>'
    + '<span class="num dim" id="cal-result-line" aria-live="polite" style="font-size:12px;font-weight:600"></span></div>'
    + '<details class="cal-guide"><summary><span class="num">' + esc(guideTitle) + '</span> <span style="color:var(--accent)">? 자세히</span></summary><p>' + esc(guideBody) + '</p></details>'
    + '<div class="cal-list" id="cal-list"></div>'
    + '<p class="meta">연준·BLS·BEA·한국은행·국가데이터처 공식 일정만 한국시간으로 바꿔 표시합니다. 일정은 기관 사정에 따라 바뀔 수 있습니다.</p>'
    + '<p class="back-row"><a class="back-link" href="#snapshot-top">↑ 맨 위 섹션 목록으로</a></p>';
  document.getElementById("tab-calendar").innerHTML = html;
  renderCalendar();
}

/* ================================================================== *
 *  관심·설정
 * ================================================================== */
var WATCH_PERIODS = [["d1", "1일"], ["w1", "1주"], ["m1", "1개월"], ["m3", "3개월"], ["ytd", "올해"], ["y1", "1년"]];
var ALERT_PRESETS = [
  { metric: "ind:vix", op: ">=", value: 25, label: "VIX 25 이상" },
  { metric: "ind:usdkrw", op: ">=", value: 1450, label: "원/달러 1,450원 이상" },
  { metric: "risk_score", op: ">=", value: 60, label: "종합위험도 60 이상" }
];
function stockRet(item, key){
  if(key === "ytd") return item.ytd != null ? item.ytd : item.sinceListed;
  return (item.ret || {})[key];
}
function alertMetricList(){
  var out = [];
  var r = DATA.risk || {};
  out.push({ key: "risk_score", label: "종합위험도", value: (r.score != null ? Number(r.score) : null), digits: 0, prefix: "", suffix: "점" });
  var b = r.breadth || {};
  if(b.pct != null) out.push({ key: "breadth", label: "시장 폭 (200일선 위 비율)", value: Number(b.pct), digits: 1, prefix: "", suffix: "%" });
  (DATA.indicators || []).forEach(function(ind){
    if(ind.value == null || !isFinite(ind.value)) return;
    out.push({ key: "ind:" + ind.id, label: ind.name, value: Number(ind.value), digits: Number(ind.decimals || 2),
      prefix: ind.prefix || "", suffix: ind.suffix || "" });
  });
  return out;
}
function alertMetricByKey(key){
  var list = alertMetricList();
  for(var i = 0; i < list.length; i++){ if(list[i].key === key) return list[i]; }
  return null;
}
function alertMetricValueText(metric, value){
  if(metric == null || value == null || !isFinite(value)) return "—";
  var d = metric.digits != null ? metric.digits : 2;
  return (metric.prefix || "") + Number(value).toLocaleString("ko-KR", { minimumFractionDigits: d, maximumFractionDigits: d }) + (metric.suffix || "");
}
function alertRuleText(rule, metric){
  var name = metric ? metric.label : rule.metric;
  var opTxt = rule.op === "<=" ? "이하" : "이상";
  var threshold = metric ? alertMetricValueText(metric, rule.value) : String(rule.value);
  return name + " " + threshold + " " + opTxt;
}
function evaluateAlerts(){
  var metrics = alertMetricList();
  var byKey = {}; metrics.forEach(function(m){ byKey[m.key] = m; });
  return alertRules.map(function(rule){
    var m = byKey[rule.metric] || null;
    var cur = m ? m.value : null;
    var met = false;
    if(m && cur != null && isFinite(cur)){
      met = rule.op === "<=" ? cur <= rule.value : cur >= rule.value;
    }
    return { rule: rule, metric: m, current: cur, met: met,
      text: alertRuleText(rule, m), currentText: m ? alertMetricValueText(m, cur) : "—" };
  });
}
function renderAlertBanner(){
  var el = document.getElementById("alert-banner");
  if(!el) return;
  var evals = evaluateAlerts().filter(function(x){ return x.rule.enabled && x.met; });
  if(!evals.length){ el.hidden = true; el.innerHTML = ""; return; }
  el.hidden = false;
  el.innerHTML = '<span class="alert-banner-title">⚠ 알림 기준선 충족</span>'
    + evals.map(function(x){
        return '<span class="alert-banner-item">' + esc(x.metric ? x.metric.label : x.rule.metric)
          + ' <b class="num">' + esc(x.currentText) + '</b> <span class="dim">(' + esc(x.text) + ')</span></span>';
      }).join("")
    + '<a href="#tab-watch" data-tab="watch">기준선 설정 →</a>';
}
function addAlertRule(metric, op, value, enabled){
  var v = Number(value);
  if(!metric || !isFinite(v)) return false;
  var opNorm = op === "<=" ? "<=" : ">=";
  var exists = alertRules.some(function(r){ return r.metric === metric && r.op === opNorm && Number(r.value) === v; });
  if(exists) return false;
  alertRules.push({ id: "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    metric: metric, op: opNorm, value: v, enabled: enabled !== false });
  saveAlerts();
  return true;
}
function watchCompareHtml(symRows){
  if(!symRows.length){
    return '<p class="dim" style="font-size:14px">관심 종목을 추가하면 기간별 수익률을 표와 막대로 비교해 보여줍니다. 아래 “관심 종목”에서 추가하거나 종목 탭에서 ☆ 관심을 눌러 보세요.</p>';
  }
  var key = state.watchPeriod;
  var rows = symRows.map(function(it){ return { it: it, v: stockRet(it, key) }; })
    .filter(function(x){ return x.v != null && isFinite(x.v); })
    .sort(function(a, b){ return b.v - a.v; });
  var maxAbs = Math.max.apply(null, rows.map(function(x){ return Math.abs(x.v); }).concat([1]));
  var bars = rows.map(function(x){
    var color = x.v < 0 ? "#b91c1c" : "#15803d";
    var w = Math.max(2, Math.abs(x.v) / maxAbs * 100);
    return '<div class="rank-bar-row"><span class="num rank-bar-symbol">' + esc(marketSymbolText(x.it)) + '</span>'
      + '<span class="rank-bar-track"><span class="rank-bar-fill" style="width:' + w.toFixed(1) + '%;background:' + color + '"></span></span>'
      + '<span class="num rank-bar-value" style="color:' + color + '">' + pctTxt(x.v) + '</span></div>';
  }).join("");
  var hasM3 = symRows.some(function(it){ return (it.ret || {}).m3 != null; });
  var cols = [["d1", "1일"], ["w1", "1주"], ["m1", "1개월"]].concat(hasM3 ? [["m3", "3개월"]] : []).concat([["ytd", "올해"], ["y1", "1년"]]);
  var periodName = (WATCH_PERIODS.filter(function(p){ return p[0] === key; })[0] || ["", ""])[1];
  var table = '<div class="table-wrap"><table class="plain-table watch-compare-table"><thead><tr><th>종목</th><th>가격</th>'
    + cols.map(function(c){ return '<th class="num">' + c[1] + '</th>'; }).join("")
    + '<th class="num">고점 대비</th></tr></thead><tbody>'
    + symRows.map(function(it){
        return '<tr><td><button type="button" class="link-btn num" data-open-detail="' + esc(it.symbol) + '"><b>' + esc(marketSymbolText(it)) + '</b></button> <span class="dim">' + esc(stockName(it)) + (itemMarket(it) === "KR" ? ' · 국내' : '') + '</span></td>'
          + '<td class="num">' + priceTxt(it.price, it.currency) + '</td>'
          + cols.map(function(c){ var v = stockRet(it, c[0]); return '<td class="num ' + retClass(v) + '">' + pctTxt(v) + '</td>'; }).join("")
          + '<td class="num ' + retClass(it.drawdown) + '">' + (it.drawdown == null ? "—" : Number(it.drawdown).toFixed(1) + "%") + '</td></tr>';
      }).join("")
    + '</tbody></table></div>';
  return '<div class="chip-row" role="group" aria-label="비교 기간">'
    + WATCH_PERIODS.map(function(p){ return '<button type="button" class="chip-btn' + (state.watchPeriod === p[0] ? " active" : "") + '" data-watch-period="' + p[0] + '" aria-pressed="' + (state.watchPeriod === p[0]) + '">' + p[1] + '</button>'; }).join("")
    + '</div>'
    + '<div class="rank-bars" role="img" aria-label="' + esc('관심 종목 ' + periodName + ' 수익률 비교: ' + rows.map(function(x){ return x.it.symbol + " " + pctTxt(x.v); }).join(", ")) + '">' + (bars || '<p class="dim">선택한 기간의 수익률 자료가 없습니다.</p>') + '</div>'
    + '<p class="meta">막대와 표는 선택한 기간 수익률입니다. “올해”는 최신가 vs 전년 마지막 거래일 종가(올해 상장 종목은 상장 후), 고점 대비는 최근 1년 최고 종가 대비입니다. 배당 재투자 미반영 가격 수익률이며 과거 수익률은 미래를 보장하지 않습니다.</p>'
    + table;
}
function watchIndicatorCompareHtml(indRows){
  if(indRows.length < 2) return "";
  var period = state.watchIndPeriod || "6m";
  var labels = { "3m": "3개월", "6m": "6개월", "1y": "1년", "3y": "3년" };
  var colors = ["#2563eb", "#b91c1c", "#15803d", "#6d28d9", "#b45309", "#0b6e63", "#be185d", "#475569", "#0e7490", "#7c2d12"];
  var lines = [];
  indRows.forEach(function(ind, idx){
    var s = filterSeries((DATA.series || {})[ind.id] || [], period);
    if(s.length < 2) return;
    var base = s[0].v || 1;
    lines.push({ ind: ind, pts: s.map(function(p){ return { d: p.d, v: p.v / base * 100 }; }), color: colors[idx % colors.length] });
  });
  if(lines.length < 2) return "";
  var W = 720, H = 240, L = 46, R = 706, T = 14, B = 194;
  var vals = [];
  lines.forEach(function(l){ l.pts.forEach(function(p){ vals.push(p.v); }); });
  var minV = Math.min.apply(null, vals), maxV = Math.max.apply(null, vals);
  var pad = (maxV - minV) * 0.08 || 1;
  minV -= pad; maxV += pad;
  function yy(v){ return B - ((v - minV) / (maxV - minV)) * (B - T); }
  var parts = [];
  for(var t = 0; t <= 3; t++){
    var val = minV + (maxV - minV) * (t / 3);
    parts.push('<line x1="' + L + '" y1="' + yy(val).toFixed(1) + '" x2="' + R + '" y2="' + yy(val).toFixed(1) + '" stroke="var(--border)" stroke-width="1"></line>');
    parts.push('<text x="' + (L - 6) + '" y="' + (yy(val) + 4).toFixed(1) + '" text-anchor="end" font-size="11" fill="var(--dim)">' + esc(Math.round(val)) + '</text>');
  }
  lines.forEach(function(l){
    var n = l.pts.length;
    var pts = l.pts.map(function(p, i){ return (L + (i / (n - 1)) * (R - L)).toFixed(1) + "," + yy(p.v).toFixed(1); }).join(" ");
    parts.push('<polyline points="' + pts + '" fill="none" stroke="' + l.color + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></polyline>');
  });
  var firstD = lines[0].pts[0].d, lastD = lines[0].pts[lines[0].pts.length - 1].d;
  parts.push('<text x="' + L + '" y="' + (B + 18) + '" font-size="11" fill="var(--dim)">' + esc(firstD) + '</text>');
  parts.push('<text x="' + R + '" y="' + (B + 18) + '" text-anchor="end" font-size="11" fill="var(--dim)">' + esc(lastD) + '</text>');
  var legend = lines.map(function(l){
    return '<span class="legend"><span class="swatch" style="background:' + l.color + '"></span>' + esc(l.ind.name) + ' <b class="num">' + l.pts[l.pts.length - 1].v.toFixed(0) + '</b></span>';
  }).join("");
  return '<details class="watch-ind-compare" open><summary>관심 지표 추이 비교 (최근 ' + (labels[period] || period) + ', 시작=100)</summary>'
    + '<div class="chip-row" role="group" aria-label="지표 비교 기간">'
    + Object.keys(labels).map(function(k){ return '<button type="button" class="chip-btn' + (period === k ? " active" : "") + '" data-watch-ind-period="' + k + '">' + labels[k] + '</button>'; }).join("")
    + '</div><div class="legend-row">' + legend + '</div>'
    + '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="관심 지표 정규화 추이 비교, ' + esc(firstD) + '부터 ' + esc(lastD) + '까지">' + parts.join("") + '</svg>'
    + '<p class="meta">각 지표의 기간 첫 값=100으로 정규화해 같은 축에서 변화 방향·폭을 비교합니다. 단위가 다른 지표(금리 %·VIX·유가 $ 등)를 나란히 보기 위한 참고용입니다.</p></details>';
}
function watchAlertsHtml(){
  var metrics = alertMetricList();
  var byKey = {}; metrics.forEach(function(m){ byKey[m.key] = m; });
  var evals = evaluateAlerts();
  var options = metrics.map(function(m){ return '<option value="' + esc(m.key) + '">' + esc(m.label) + '</option>'; }).join("");
  var rows = evals.map(function(x){
    var m = x.metric;
    return '<li class="alert-rule' + (x.rule.enabled && x.met ? " met" : "") + '">'
      + '<span class="alert-rule-text"><b>' + esc(x.text) + '</b>'
      + '<span class="num dim" style="display:block;font-size:12px">현재 ' + esc(x.currentText) + (m ? '' : ' · 지표를 찾을 수 없음') + '</span></span>'
      + '<span class="alert-badge' + (x.rule.enabled && x.met ? " met" : "") + '">' + (!x.rule.enabled ? "꺼짐" : (x.met ? "충족" : "미충족")) + '</span>'
      + '<button type="button" class="pill-btn" data-alert-toggle="' + esc(x.rule.id) + '">' + (x.rule.enabled ? "끄기" : "켜기") + '</button>'
      + '<button type="button" class="pill-btn" data-alert-del="' + esc(x.rule.id) + '">삭제</button></li>';
  }).join("");
  var presets = ALERT_PRESETS.map(function(p, i){
    var m = byKey[p.metric];
    return '<button type="button" class="chip-btn" data-alert-preset="' + i + '" aria-label="예시 기준선 추가: ' + esc(p.label) + '">+ ' + esc(p.label) + (m ? '' : ' (지표 없음)') + '</button>';
  }).join("");
  return '<p class="sub">지표·위험도가 내가 정한 기준선을 넘으면 페이지 맨 위에 경고 배너를 띄웁니다. 기준선은 이 브라우저(localStorage)에만 저장됩니다.</p>'
    + (rows ? '<ul class="alert-rules">' + rows + '</ul>' : '<p class="dim" style="font-size:14px">아직 설정한 기준선이 없습니다. 아래 예시를 누르거나 직접 추가해 보세요.</p>')
    + '<div class="preset-row" role="group" aria-label="예시 기준선 추가">' + presets + '</div>'
    + '<div class="alert-form"><label class="sr-only" for="alert-metric">기준선 지표</label><select id="alert-metric">' + options + '</select>'
    + '<label class="sr-only" for="alert-op">비교 방향</label><select id="alert-op"><option value=">=">이상 (≥)</option><option value="<=">이하 (≤)</option></select>'
    + '<label class="sr-only" for="alert-value">기준값</label><input id="alert-value" type="number" step="any" inputmode="decimal" placeholder="기준값">'
    + '<button type="button" class="pill-btn primary" id="alert-add-btn">기준선 추가</button></div>'
    + '<p class="meta">알림은 이 페이지를 열어 데이터를 불러왔을 때 조건을 확인해 상단 배너로 강조합니다(푸시 알림·문자 발송은 없습니다). 매수·매도 신호가 아닌 기준선 알림입니다.</p>';
}
function csvEscape(v){
  var s = (v == null ? "" : String(v));
  if(/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}
function buildCsv(){
  var rows = [];
  var stamp = (DATA && (DATA.updated_at_kst || DATA.updated_at)) || "";
  rows.push(["[시장 지표 대시보드] CSV 내보내기", stamp]);
  rows.push([]);
  rows.push(["구분", "ID", "이름", "최신값", "표시값", "단위", "전일", "1주", "1개월", "기준시각", "출처", "지연"]);
  (DATA.indicators || []).forEach(function(ind){
    var c = ind.changes || {};
    rows.push(["지표", ind.id, ind.name, ind.value == null ? "" : ind.value, ind.display || "",
      (ind.prefix || "") + (ind.suffix || ""), c.d1 ? c.d1.text : "", c.w1 ? c.w1.text : "", c.m1 ? c.m1.text : "",
      ind.as_of_label || "", ind.source || "", ind.delayed ? "지연" : ""]);
  });
  rows.push([]);
  rows.push(["시장", "종류", "심볼", "이름", "섹터/그룹", "통화", "가격", "전일(%)", "1주(%)", "1개월(%)", "3개월(%)", "올해(%)", "상장 후(%)", "1년(%)", "고점 대비(%)", "200일선 위", "기준시각", "비고"]);
  var tracked = allStocks().map(function(it){ return {it: it, kind: "주식"}; })
    .concat(allEtfs().map(function(it){ return {it: it, kind: "ETF"}; }));
  tracked.forEach(function(x){
    var it = x.it, r = it.ret || {};
    function num(v){ return (v == null || !isFinite(v)) ? "" : Number(v).toFixed(2); }
    rows.push([
      itemMarket(it) === "KR" ? "국내" : "미국", x.kind, it.symbol, stockName(it),
      it.sector || it.group || "", it.currency || (itemMarket(it) === "KR" ? "KRW" : "USD"),
      it.price == null ? "" : it.price,
      num(r.d1), num(r.w1), num(r.m1), num(r.m3), num(it.ytd), num(it.sinceListed), num(r.y1),
      num(it.drawdown),
      it.above200 === true ? "Y" : (it.above200 === false ? "N" : ""),
      it.asOf || "", it.stale ? "이전 값 유지" : ""
    ]);
  });
  return rows.map(function(r){ return r.map(csvEscape).join(","); }).join("\r\n") + "\r\n";
}
function downloadCsv(){
  var csv = buildCsv();
  var blob = new Blob(["\uFEFF" + csv], {type: "text/csv;charset=utf-8"});
  var url = URL.createObjectURL(blob);
  var now = new Date();
  var fn = "market_dashboard_" + now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0") + ".csv";
  var a = document.createElement("a");
  a.href = url;
  a.download = fn;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function(){ try{ URL.revokeObjectURL(url); }catch(e){} }, 1500);
  return {filename: fn, bytes: blob.size, rows: csv.split("\r\n").length - 1};
}
function renderWatch(){
  var inds = DATA.indicators || [];
  var byId = {}; inds.forEach(function(i){ byId[i.id] = i; });
  var indRows = watchlist.indicators.map(function(id){ return byId[id]; }).filter(Boolean);
  var symRows = watchlist.symbols.map(findStock).filter(Boolean);
  var L = DATA.leaders || {};
  var options = (L.mega || []).map(function(m){ return '<option value="' + esc(m.symbol) + '">' + esc(m.symbol) + " · " + esc(m.name) + "</option>"; })
    .concat((L.etfs || []).map(function(e){ return '<option value="' + esc(e.symbol) + '">' + esc(e.symbol) + " · " + esc(e.theme) + " (ETF)</option>"; }))
    .concat(krItems().map(function(k){ return '<option value="' + esc(k.symbol) + '">' + esc(k.symbol) + " · " + esc(stockName(k)) + (k.kind === "etf" ? " (ETF)" : " · 국내") + "</option>"; })).join("");
  var trackedTotal = allStocks().length + allEtfs().length;
  var html = ''
    + '<div class="panel panel-compact"><h2>관심·설정</h2><p class="panel-sub">관심 종목·지표의 현재값과 기준시각을 모아 봐요.</p>'
    + '<details class="help-details"><summary aria-label="관심·설정 설명 보기/숨기기">?</summary><p class="help-body">지표 카드의 별(☆)을 누르면 관심 지표로, 종목 검색·전체 목록 또는 아래 선택창에서 관심 종목으로 추가할 수 있습니다. 관심 목록과 알림 기준선은 이 브라우저(localStorage)에만 저장되며 서버로 전송되지 않습니다. 관심 종목 수익률 비교표와 알림 기준선(예: VIX 25 이상, 원/달러 1,450원 이상, 종합위험도 60 이상)은 모두 이 화면에서 설정합니다. 종목 시세는 Yahoo Finance에서 조회하며 실시간이 보장되지 않고 장 마감·휴장 시 마지막 체결가일 수 있습니다.</p></details>'
    + '</div>'
    + '<section class="panel" id="watch-compare-panel"><h2>관심 종목 수익률 비교</h2>' + watchCompareHtml(symRows) + '</section>'
    + '<section class="panel" id="watch-indicators-panel"><h2>관심 지표</h2>'
    + (indRows.length
        ? '<ul class="watch-list">' + indRows.map(function(ind){
            var c = ind.changes || {};
            return '<li class="watch-row"><span class="watch-main"><b>' + esc(ind.name) + '</b> <span class="num">' + esc(ind.display) + '</span>'
              + '<span class="num dim" style="display:block;font-size:12px">전일 ' + esc(c.d1 ? c.d1.text : "—") + ' · 기준 ' + esc(ind.as_of_label) + (ind.delayed ? ' · 지연' : '') + '</span></span>'
              + '<button type="button" class="pill-btn" data-watch-ind="' + ind.id + '" data-watch-remove="1">삭제</button></li>';
          }).join("") + '</ul>'
        : '<p class="dim" style="font-size:14px">아직 저장한 관심 지표가 없습니다. <a href="#tab-indicators" data-tab="indicators">지표 탭</a>에서 카드의 ☆ 관심 지표를 눌러 보세요.</p>')
    + watchIndicatorCompareHtml(indRows)
    + '</section>'
    + '<section class="panel" id="watch-symbols-panel"><h2>관심 종목</h2>'
    + (symRows.length
        ? '<ul class="watch-list">' + symRows.map(function(it){
            var d1 = (it.ret || {}).d1, ytd = it.ytd;
            return '<li class="watch-row"><span class="watch-main clickable" role="button" tabindex="0" data-open-detail="' + esc(it.symbol) + '" aria-label="' + esc(stockName(it)) + ' 상세 차트 보기"><b>' + esc(marketSymbolText(it)) + '</b> · ' + esc(stockName(it)) + (itemMarket(it) === "KR" ? ' · 국내' : '')
              + '<span class="num dim" style="display:block;font-size:12px">' + priceTxt(it.price, it.currency) + ' · 전일 <span class="' + retClass(d1) + '">' + pctTxt(d1) + '</span>'
              + (ytd != null ? ' · 올해 ' + pctTxt(ytd) : (it.sinceListed != null ? ' · 상장 후 ' + pctTxt(it.sinceListed) : ''))
              + ' · 기준 ' + esc(kst(it.asOf)) + '</span></span>'
              + '<button type="button" class="pill-btn" data-watch-sym="' + esc(it.symbol) + '" data-watch-remove="1">삭제</button></li>';
          }).join("") + '</ul>'
        : '<p class="dim" style="font-size:14px">아직 저장한 관심 종목이 없습니다. <a href="#tab-stock" data-tab="stock">종목 탭</a>에서 검색하거나 아래에서 추가해 보세요.</p>')
    + '<div class="watch-picker"><label class="sr-only" for="watch-add-symbol">관심 종목 추가</label><select id="watch-add-symbol">' + options + '</select><button type="button" class="pill-btn primary" id="watch-add-btn">관심 종목 추가</button></div></section>'
    + '<section class="panel" id="watch-alert-panel"><h2>내 알림 기준선</h2>' + watchAlertsHtml() + '</section>'
    + '<section class="panel" id="watch-csv-panel"><h2>CSV 내보내기</h2>'
    + '<p class="sub">서버 없이 브라우저에서 바로 파일을 만들어 내려받습니다. GitHub Pages 같은 정적 환경에서도 동작합니다.</p>'
    + '<div class="settings-row"><button type="button" class="pill-btn primary" id="csv-download-btn">전체 지표·추적 종목 수익률 CSV 다운로드</button><span class="meta num" id="csv-preview-meta"></span></div>'
    + '<p class="meta">포함: 지표 ' + inds.length + '개(최신값·전일·1주·1개월 변화) + 추적 종목·ETF ' + trackedTotal + '개(시장·종류·심볼·이름·통화·가격·전일·1주·1개월·3개월·올해·1년·고점 대비·200일선 위치). UTF-8(BOM) CSV라 엑셀에서 한글이 깨지지 않습니다.</p></section>'
    + '<section class="panel"><h2>설정</h2>'
    + '<div class="settings-row"><label for="refresh-min">자동 새로고침</label><select id="refresh-min">'
    + '<option value="0"' + (settings.refreshMin === 0 ? " selected" : "") + '>끔</option>'
    + '<option value="15"' + (settings.refreshMin === 15 ? " selected" : "") + '>15분마다</option>'
    + '<option value="30"' + (settings.refreshMin === 30 ? " selected" : "") + '>30분마다</option>'
    + '<option value="60"' + (settings.refreshMin === 60 ? " selected" : "") + '>60분마다</option>'
    + '</select><button type="button" class="pill-btn" id="watch-refresh-now">지금 새로고침</button><button type="button" class="pill-btn" id="watch-clear">관심 목록 비우기</button></div>'
    + '<p class="meta">데이터 마지막 갱신: ' + esc(DATA.updated_at_kst || kst(DATA.updated_at)) + ' · 자동 갱신은 GitHub Actions가 평일 주기로 실행합니다.</p>'
    + '<h3 class="mt">서비스 정보</h3>'
    + '<p class="sub">GitHub Pages에서 24시간 무료로 운영되는 개인용 시장지표 대시보드입니다. 뉴스는 제목·요약·원문 링크 중심으로 표시하고 출처와 기준시각을 함께 적습니다.<br>종합 위험도와 과거 위기 비교 점수는 규칙 기반 참고값이며 매수·매도 권유가 아닙니다.<br>출처: Yahoo Finance, CNBC, US Treasury(2년물 대체), CNN Fear &amp; Greed Index, FRED, SEC EDGAR, Google News, BLS, 연준, 각 기사 원문 매체.</p>'
    + '</section>'
    + '<p class="back-row"><a class="back-link" href="#snapshot-top">↑ 맨 위 섹션 목록으로</a></p>';
  document.getElementById("tab-watch").innerHTML = html;
}

/* ================================================================== *
 *  전체 렌더·이벤트
 * ================================================================== */
function refreshWatchButtons(){
  $$("[data-watch-ind]").forEach(function(btn){
    var id = btn.getAttribute("data-watch-ind");
    var on = watchlist.indicators.indexOf(id) >= 0;
    if(btn.classList.contains("star-btn")){
      btn.setAttribute("aria-pressed", String(on));
      btn.textContent = on ? "★ 관심 지표" : "☆ 관심 지표";
    }
  });
  $$("[data-watch-sym]").forEach(function(btn){
    var sym = btn.getAttribute("data-watch-sym");
    if(btn.hasAttribute("data-watch-remove")) return;
    var on = watchlist.symbols.indexOf(sym) >= 0;
    btn.textContent = on ? "★ 관심" : "☆ 관심";
  });
}

function renderAll(){
  renderStatus();
  renderHome();
  renderIndicators();
  renderLeaders();
  renderStock();
  renderResearch();
  renderCalendarShell();
  renderWatch();
  refreshWatchButtons();
  renderAlertBanner();
  if(state.detailSymbol) renderDetailModal();
  var initial = (location.hash || "").replace("#", "").replace(/^tab-/, "");
  if(["home","indicators","leaders","stock","research","calendar","watch"].indexOf(initial) >= 0) showTab(initial, true);
  else showTab("home", true);
}

document.addEventListener("click", function(ev){
  var t = ev.target;
  function closest(sel){ return t.closest ? t.closest(sel) : null; }
  var el;

  if((el = closest("[data-tab]"))){
    ev.preventDefault();
    showTab(el.getAttribute("data-tab"));
    return;
  }
  if((el = closest("#refresh-btn, #refresh-btn-mobile, #watch-refresh-now"))){
    loadData(true);
    return;
  }
  if((el = closest("[data-ind-period]"))){
    state.indPeriod = el.getAttribute("data-ind-period");
    $$("[data-ind-period]").forEach(function(b){ b.classList.toggle("active", b === el); });
    updateSparks();
    return;
  }
  if((el = closest("[data-leader-period]"))){
    state.leaderPeriod = el.getAttribute("data-leader-period");
    renderLeaders();
    return;
  }
  if((el = closest("[data-leader-market]"))){
    state.leaderMarket = el.getAttribute("data-leader-market");
    var uni2 = ytdUniverses((DATA.leaders || {}).ytd || {});
    var ukeys = uni2.map(function(u){ return u[0]; });
    if(ukeys.indexOf(state.ytdUniverse) < 0) state.ytdUniverse = ukeys[0] || "sp500";
    renderLeaders();
    return;
  }
  if((el = closest("[data-stock-market]"))){
    state.stockMarket = el.getAttribute("data-stock-market");
    renderStock();
    return;
  }
  if((el = closest("#csv-download-btn"))){
    try{
      var csvRes = downloadCsv();
      var csvMeta = document.getElementById("csv-preview-meta");
      if(csvMeta) csvMeta.textContent = csvRes.filename + " · " + Math.max(1, Math.round(csvRes.bytes / 1024)) + "KB · " + csvRes.rows + "행";
    }catch(e){
      var csvMeta2 = document.getElementById("csv-preview-meta");
      if(csvMeta2) csvMeta2.textContent = "CSV 생성 실패: " + e.message;
    }
    return;
  }
  if((el = closest("[data-treemap-count]"))){
    state.treemapCount = Number(el.getAttribute("data-treemap-count")) || 30;
    renderLeaders();
    return;
  }
  if((el = closest("#treemap-expand"))){
    state.treemapExpanded = !state.treemapExpanded;
    renderLeaders();
    return;
  }
  if((el = closest("#leaders-insight-details summary"))){
    state.insightOpen = !state.insightOpen;
    return;
  }
  if((el = closest("[data-ytd-universe]"))){
    state.ytdUniverse = el.getAttribute("data-ytd-universe");
    $$("[data-ytd-universe]").forEach(function(b){ b.classList.toggle("active", b === el); b.setAttribute("aria-pressed", String(b === el)); });
    $$(".ytd-view").forEach(function(v){ v.classList.toggle("active", v.getAttribute("data-ytd-view") === state.ytdUniverse + "-" + state.ytdSide); });
    return;
  }
  if((el = closest("[data-ytd-side]"))){
    state.ytdSide = el.getAttribute("data-ytd-side");
    $$("[data-ytd-side]").forEach(function(b){ b.classList.toggle("active", b === el); b.setAttribute("aria-pressed", String(b === el)); });
    $$(".ytd-view").forEach(function(v){ v.classList.toggle("active", v.getAttribute("data-ytd-view") === state.ytdUniverse + "-" + state.ytdSide); });
    return;
  }
  if((el = closest("[data-news-mode]"))){
    state.newsMode = el.getAttribute("data-news-mode");
    $$("[data-news-mode]").forEach(function(b){ b.classList.toggle("active", b === el); });
    renderNewsCats(); renderNews();
    return;
  }
  if((el = closest("[data-news-cat]"))){
    state.newsCat = el.getAttribute("data-news-cat");
    renderNewsCats(); renderNews();
    return;
  }
  if((el = closest("#news-reset"))){
    state.newsQuery = ""; state.newsCat = "전체";
    var ni = document.getElementById("news-search"); if(ni) ni.value = "";
    var nc = document.getElementById("news-search-clear"); if(nc) nc.hidden = true;
    renderNewsCats(); renderNews();
    return;
  }
  if((el = closest("[data-archive-move]"))){
    var idx = archiveMonths.map(function(m){ return m.month; }).indexOf(state.archiveMonth);
    var next = archiveMonths[idx + Number(el.getAttribute("data-archive-move"))];
    if(next){ state.archiveMonth = next.month; renderNewsCats(); renderNews(); }
    return;
  }
  if((el = closest("#news-search-clear"))){
    state.newsQuery = "";
    var ni2 = document.getElementById("news-search"); if(ni2) ni2.value = "";
    el.hidden = true;
    renderNewsCats(); renderNews();
    return;
  }
  if((el = closest("[data-cal-move]"))){
    var ci = calMonths.indexOf(state.calMonth);
    var cn = calMonths[ci + Number(el.getAttribute("data-cal-move"))];
    if(cn){ state.calMonth = cn; state.calSelected = null; renderCalendar(); }
    return;
  }
  if((el = closest("[data-cal-country]"))){
    state.calCountry = el.getAttribute("data-cal-country"); state.calSelected = null;
    $$("[data-cal-country]").forEach(function(b){ b.classList.toggle("active", b === el); });
    renderCalendar();
    return;
  }
  if((el = closest("#cal-major-only"))){
    state.calMajor = !state.calMajor; state.calSelected = null;
    el.classList.toggle("active", state.calMajor);
    el.setAttribute("aria-pressed", String(state.calMajor));
    renderCalendar();
    return;
  }
  if((el = closest("[data-cal-day]"))){
    var key = el.getAttribute("data-cal-day");
    state.calSelected = (state.calSelected === key) ? null : key;
    renderCalendar();
    if(state.calSelected){ var det = document.getElementById("cal-day-detail"); if(det) det.scrollIntoView({behavior:"smooth", block:"start"}); }
    return;
  }
  if((el = closest("#cal-reset"))){
    state.calQuery = ""; state.calCountry = "전체"; state.calMajor = false; state.calSelected = null;
    var cipt = document.getElementById("calendar-search"); if(cipt) cipt.value = "";
    $$("[data-cal-country]").forEach(function(b){ b.classList.toggle("active", b.getAttribute("data-cal-country") === "전체"); });
    var mb = document.getElementById("cal-major-only"); if(mb){ mb.classList.remove("active"); mb.setAttribute("aria-pressed", "false"); }
    renderCalendar();
    return;
  }
  if((el = closest("#calendar-search-clear"))){
    state.calQuery = ""; state.calSelected = null;
    var ci2 = document.getElementById("calendar-search"); if(ci2) ci2.value = "";
    el.hidden = true;
    renderCalendar();
    return;
  }
  if((el = closest("[data-watch-ind]"))){
    var id = el.getAttribute("data-watch-ind");
    toggleWatchIndicator(id);
    refreshWatchButtons();
    if(document.getElementById("tab-watch").classList.contains("active")) renderWatch();
    refreshWatchButtons();
    return;
  }
  if((el = closest("[data-watch-sym]"))){
    var sym = el.getAttribute("data-watch-sym");
    toggleWatchSymbol(sym);
    if(document.getElementById("tab-watch").classList.contains("active")) renderWatch();
    refreshWatchButtons();
    renderStockResults();
    if(state.detailSymbol) renderDetailModal();
    return;
  }
  if((el = closest("#watch-add-btn"))){
    var sel = document.getElementById("watch-add-symbol");
    if(sel && sel.value){ toggleWatchSymbol(sel.value); renderWatch(); refreshWatchButtons(); }
    return;
  }
  if((el = closest("#watch-clear"))){
    watchlist = {indicators: [], symbols: []};
    saveWatch();
    renderWatch(); refreshWatchButtons(); renderStockResults();
    return;
  }
  if((el = closest("[data-watch-period]"))){
    state.watchPeriod = el.getAttribute("data-watch-period");
    renderWatch();
    return;
  }
  if((el = closest("[data-watch-ind-period]"))){
    state.watchIndPeriod = el.getAttribute("data-watch-ind-period");
    renderWatch();
    return;
  }
  if((el = closest("[data-alert-preset]"))){
    var pi = Number(el.getAttribute("data-alert-preset"));
    var preset = ALERT_PRESETS[pi];
    if(preset){ addAlertRule(preset.metric, preset.op, preset.value, true); renderWatch(); renderAlertBanner(); }
    return;
  }
  if((el = closest("#alert-add-btn"))){
    var am = document.getElementById("alert-metric");
    var ao = document.getElementById("alert-op");
    var av = document.getElementById("alert-value");
    var valNum = av ? Number(av.value) : NaN;
    if(am && am.value && isFinite(valNum) && String(av.value).trim() !== ""){
      addAlertRule(am.value, ao ? ao.value : ">=", valNum, true);
      if(av) av.value = "";
      renderWatch(); renderAlertBanner();
    }else if(av){
      av.focus();
    }
    return;
  }
  if((el = closest("[data-alert-toggle]"))){
    var tid = el.getAttribute("data-alert-toggle");
    alertRules.forEach(function(r){ if(r.id === tid) r.enabled = !r.enabled; });
    saveAlerts(); renderWatch(); renderAlertBanner();
    return;
  }
  if((el = closest("[data-alert-del]"))){
    var did = el.getAttribute("data-alert-del");
    alertRules = alertRules.filter(function(r){ return r.id !== did; });
    saveAlerts(); renderWatch(); renderAlertBanner();
    return;
  }
  if((el = closest("[data-detail-close]"))){
    closeDetailModal();
    return;
  }
  if((el = closest("[data-detail-range]"))){
    state.detailRange = el.getAttribute("data-detail-range");
    renderDetailModal();
    return;
  }
  if((el = closest("[data-open-detail]"))){
    ev.preventDefault();
    openDetailModal(el.getAttribute("data-open-detail"));
    return;
  }
});

document.addEventListener("keydown", function(ev){
  var t = ev.target;
  if(ev.key === "Escape" && state.detailSymbol){ closeDetailModal(); return; }
  if((ev.key === "Enter" || ev.key === " ") && t && t.closest){
    var el = t.closest("[data-open-detail]");
    if(el && t.tagName !== "BUTTON" && t.tagName !== "A"){
      ev.preventDefault();
      openDetailModal(el.getAttribute("data-open-detail"));
    }
  }
});

document.addEventListener("input", function(ev){
  var t = ev.target;
  if(t.id === "news-search"){
    var clear = document.getElementById("news-search-clear");
    if(clear) clear.hidden = !t.value;
    clearTimeout(newsTimer);
    newsTimer = setTimeout(function(){ state.newsQuery = t.value; renderNewsCats(); renderNews(); }, 200);
  }else if(t.id === "calendar-search"){
    var cc = document.getElementById("calendar-search-clear");
    if(cc) cc.hidden = !t.value;
    clearTimeout(calTimer);
    calTimer = setTimeout(function(){
      state.calQuery = t.value; state.calSelected = null;
      if(state.calQuery.trim()){
        var all = calEvents.filter(calMatch);
        var nearest = null;
        for(var i = 0; i < all.length; i++){
          if(kstKey(new Date(all[i].at).getTime()) >= todayKey){ nearest = all[i]; break; }
        }
        if(!nearest && all.length) nearest = all[all.length - 1];
        if(nearest) state.calMonth = kstKey(new Date(nearest.at).getTime()).slice(0, 7);
      }
      renderCalendar();
    }, 200);
  }else if(t.id === "stock-search"){
    state.stockQuery = t.value;
    renderStockResults();
  }
});

document.addEventListener("change", function(ev){
  var t = ev.target;
  if(t.id === "archive-month-select"){ state.archiveMonth = t.value; renderNewsCats(); renderNews(); }
  else if(t.id === "cal-month-select"){ state.calMonth = t.value; state.calSelected = null; renderCalendar(); }
  else if(t.id === "refresh-min"){ settings.refreshMin = Number(t.value) || 0; saveSettings(); scheduleRefresh(); }
});

var newsCatsWrap = document.getElementById("news-cats");
document.addEventListener("scroll", function(ev){
  if(ev.target && ev.target.id === "news-cats") updateNewsCatFades();
}, true);
window.addEventListener("resize", updateNewsCatFades);

/* 시작 */
if(typeof window !== "undefined"){
  window.__MARKET_DASHBOARD__ = {
    state: state, renderAll: renderAll, renderHome: renderHome, renderIndicators: renderIndicators,
    renderLeaders: renderLeaders, renderStock: renderStock, renderResearch: renderResearch,
    renderCalendarShell: renderCalendarShell, renderCalendar: renderCalendar, renderWatch: renderWatch,
    renderNews: renderNews, renderNewsCats: renderNewsCats, updateSparks: updateSparks,
    showTab: showTab, loadData: loadData, toggleWatchIndicator: toggleWatchIndicator, toggleWatchSymbol: toggleWatchSymbol,
    openDetailModal: openDetailModal, renderDetailModal: renderDetailModal, closeDetailModal: closeDetailModal,
    renderAlertBanner: renderAlertBanner, addAlertRule: addAlertRule, evaluateAlerts: evaluateAlerts,
    saveAlerts: saveAlerts, loadAlerts: loadAlerts,
    buildCsv: buildCsv, downloadCsv: downloadCsv, priceTxt: priceTxt, findStock: findStock
  };
}
loadData(false);
})();
