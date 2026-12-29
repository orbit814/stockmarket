# 📈 시장 지표 대시보드 (GitHub Pages + Actions 자동 갱신)

시장 위험 지표·주도주 ETF·뉴스·경제 캘린더를 한 화면에서 보는 개인용 대시보드입니다.
빌드 도구 없이 **루트 `index.html`** 을 GitHub Pages 에 그대로 올리면 열리고, **GitHub Actions** 가 평일 주기적으로
`data/market_data.json` 을 갱신해 자동 커밋·푸시합니다.

- 저장소: <https://github.com/yunho417/stockmarket>
- 배포 주소(GitHub Pages): **<https://yunho417.github.io/stockmarket/>**

---

## 1. GitHub Pages 켜는 법

1. 저장소 <https://github.com/yunho417/stockmarket> → **Settings** 탭
2. 왼쪽 메뉴 **Pages**
3. **Build and deployment** → Source: **Deploy from a branch**
4. Branch: **`main`** / 폴더: **`/ (root)`** → **Save**
5. 1~2분 뒤 <https://yunho417.github.io/stockmarket/> 에서 확인

> ⚠️ **저장소 공개 범위 안내**: GitHub Pages 는 **public** 저장소에서 무료입니다. private 저장소에서 Pages 를 쓰려면
> GitHub Pro 이상(유료)이 필요합니다. 현재 저장소가 private 으로 보이면 Settings → General → Danger Zone →
> **Change visibility → Public** 로 바꾸거나 유료 플랜을 사용해야 배포 주소가 열립니다.
> (저장소에는 원본 비공개 스냅샷 HTML 은 들어가지 않았고, 대시보드가 표시하는 데이터 JSON 만 있습니다.)

## 2. 프로젝트 구조

```
market-dashboard/
├── index.html                     # 앱 셸(7개 탭: 홈·지표·주도주·종목·뉴스·캘린더·관심)
├── assets/
│   ├── style.css                  # 원본 스냅샷의 디자인(라이트/다크 테마 포함) + 추가 스타일
│   └── app.js                     # data/market_data.json 을 읽어 전체 화면을 렌더링하는 SPA
├── data/
│   └── market_data.json           # 자동 생성·갱신되는 전체 데이터(지표·시계열·위험도·ETF·뉴스·캘린더 등)
├── scripts/
│   ├── update_market.py           # 공개 소스 수집 → JSON 갱신 (실패 시 기존 값 폴백)
│   └── build_seed.py              # 스냅샷 HTML → 최초 market_data.json 변환기(1회성, 참고용)
├── tests/
│   └── test_update_market.py      # pytest 단위·통합 테스트(네트워크 모킹)
├── .github/workflows/
│   └── update-market.yml          # 평일 6회 cron + 수동 실행, 자동 커밋·푸시
├── requirements.txt
└── README.md
```

## 3. 자동 갱신되는 데이터

`scripts/update_market.py` 가 실행될 때마다 아래를 새로 수집합니다. 실패한 소스는 **기존 값 유지 + `stale` 표시** 로 폴백합니다.

| 영역 | 소스 | 비고 |
|---|---|---|
| 미국 10년물·VIX·MOVE·WTI·달러인덱스·원/달러·S&P 500·나스닥100·나스닥 종합·코스피·코스닥 | Yahoo Finance chart API | 일간 종가 3년 시계열, 최신 시세·기준시각 |
| 미국 2년물 | CNBC US2Y + FRED DGS2 | 최신값은 CNBC, 차트는 FRED 일간 종가 |
| 10년-2년 금리차 | 파생 | 10년물 − 2년물 |
| 하이일드/투자등급 신용스프레드 (HY·IG OAS) | FRED CSV (BAMLH0A0HYM2, BAMLC0A0CM) | 일간 공표 · 보통 1영업일 지연 |
| CNN 공포·탐욕지수 | CNN dataviz JSON | 등급(중립 등)과 1년 히스토리 |
| 주도주 ETF 42개 (시장·섹터·테마·원자재·채권·국가) | Yahoo Finance chart API | 일간/주간/월간/연간 수익률, YTD, 고점 대비 |
| 시총 상위 32개 빅테크·주식 | Yahoo Finance chart API | 가격·수익률·고점 대비 갱신(시가총액은 마지막 확보값 유지) |
| 섹터·테마 ETF YTD 순위 (상위·하위 10) | 위 ETF 시세에서 매번 재계산 | |
| 최신 뉴스 | Google News RSS (한국어, 8개 검색어) | 카테고리·투자 대가 자동 분류, 최대 24건 |
| 종합위험도·경보·신호·홈 칩 | 지표 값·시계열에서 규칙 기반으로 매번 계산 | 아래 5절 참고 |

### 한 번 수집된 시드로 유지되는 항목 (자동 갱신 범위 밖)

원본 스냅샷에서 옮겨 온 아래 항목은 외부 공개 API 만으로 가볍게 재현하기 어려워 **현재 값이 유지**됩니다.
(시간이 지나면 기준일이 오래되어 보일 수 있습니다.)

- **S&P 500 / 나스닥100 올해 수익률 순위** — 500·98개 종목 전체 계산 결과(화면에 “마지막 전체 계산” 안내 표시). 섹터·테마 ETF 순위는 매 갱신 재계산됩니다.
- **13F 대가 포트폴리오** — SEC EDGAR 공시 기반 6명(기준 2026-09-30).
- **경제 캘린더** — 공식 일정 249건(2024.01~2028.01). 날짜 선택·검색·국가 필터·주요만 보기는 동작합니다.
- **뉴스 아카이브** — 2024.01~2026.12, 36개월 576건 월별 목록(검색·월 이동 동작).
- **시장 폭(200일선 위 종목 비율)** — 마지막 계산값(58.2%, 291/500, 2026-12-28)을 유지합니다. 신호·경보 계산에 계속 사용됩니다.
- **과거 위기 비교 점수** — 홈 관계 그래프의 주황색 선(스냅샷에서 복원한 최근 1년 지수).

## 4. 원본 대비 변경점 (기능)

원본 스냅샷의 **디자인·7개 탭 구성·모든 상호작용**을 유지하면서, 정적 파일에서 막혀 있던 부분을 살렸습니다.

- **탭 이동** — 상단·하단 내비게이션(모바일 하단 고정 탭바 포함), URL 해시(`#tab-indicators` 등)
- **홈** — 종합 위험도 게이지·구간·상한, 매도/비중축소 경보 조건 표, 켜진 신호, 최근 1년 관계 그래프(S&P 500·나스닥100 정규화), 영역별(금리·변동성·신용·심리·유가·달러·주식 맥락) 점수
- **지표** — 기간 칩(3개월·6개월·1년·3년·전체)으로 16개 카드 차트 일괄 전환, 핵심/전체 카드, 전체 지표 표, CNN 극단 공포 음영
- **주도주** — 기간 칩(일간·주간·월간·연간)으로 조짐·로테이션 분석·트리맵(상위 15/30, 크게 보기)·시총 상위주 목록·ETF 상승/하락 순위 일괄 전환, 올해 수익률 순위(대상·Top/Bottom 칩), 빅테크·지수 ETF 막대그래프
- **종목** — 추적 중인 74개 주식·ETF **로컬 검색**(가격·전일·올해 수익률), 13F 대가 카드(상위 보유·변동률·SEC 원문 링크)
- **뉴스** — 최신/아카이브 전환, 카테고리 칩(건수 표시, 가로 스크롤), 검색(최신+아카이브 동시 검색), 월 선택·이전/다음 달
- **캘린더** — 월 이동·날짜 선택(그날 일정 상세), 국가 필터·주요만 보기, 검색, 다음 주요 발표 D-day, 최근 72시간 발표 결과·예정 일정
- **관심·설정** — 지표 카드의 ☆로 관심 지표 저장, 종목 검색/선택창으로 관심 종목 저장, 자동 새로고침 주기(끔/15/30/60분), 지금 새로고침, 관심 목록 비우기 (모두 브라우저 `localStorage` 에만 저장)
- **새로고침 버튼** — 페이지를 새로 열지 않고 `data/market_data.json` 을 다시 불러옵니다.

## 5. 종합위험도 산식 (규칙 기반 참고값)

원본 앱의 산식은 공개되어 있지 않아, 스냅샷에 표시된 6개 그룹 점수(금리 71·변동성 37·신용 28·심리 32·유가·달러 48·주식 맥락 32)와
경계값(안정 0 / 주의 35 / 경계 55 / 위험 70, 확인 그룹 1개일 때 상한 55)을 재현하도록 역설계한 **투명한 규칙 점수**입니다.

- **금리**: 10년물·2년물 수준, 10년-2년 금리차, 10년물 1개월 변화
- **변동성**: VIX·MOVE 수준과 전일 변화
- **신용**: HY·IG OAS 수준, HY 1주·1개월 변화
- **심리**: CNN 공포·탐욕지수(탐욕일수록 위험 점수↑)
- **유가·달러**: WTI·달러인덱스·원/달러 수준
- **주식 맥락**: 시장 폭, S&P 500·나스닥100의 200일선 대비 위치, S&P 500 1주 수익률
- 가중 평균(금리 20%·변동성 18%·신용 21%·심리 10%·유가·달러 13%·주식 맥락 18%) 후, 점수 50 이상인 “확인 그룹” 수에 따라 상한(0개 35 / 1개 55 / 2개 70 / 3개 이상 100)을 적용합니다.
- **경보 단계**는 스냅샷의 조건 표를 그대로 구현했습니다(주의 3개 중 2개, 비중 축소 검토 3개 모두, 강한 위험 3개 중 2개, 다시 담기 검토 조건 4개).
- 신호(경고/주의)와 홈 칩도 같은 값에서 매번 계산되며, 같은 신호가 유지되는 동안에는 “부터” 날짜를 보존합니다.

**매수·매도 권유가 아닌 참고용 정보입니다.**

## 6. 로컬에서 실행·확인

```bash
# 의존성
pip install -r requirements.txt

# 테스트
pytest -q

# 데이터 1회 갱신 (실제 네트워크 호출)
python scripts/update_market.py

# 미리보기 (fetch 로 JSON 을 읽으므로 file:// 이 아닌 로컬 서버로 열기)
python -m http.server 8000
# → http://localhost:8000/
```

`update_market.py` 옵션: `--data 경로`, `--skip-leaders`, `--skip-news`, `--sleep 0.2`, `--dry-run`

## 7. 자동화 (GitHub Actions)

워크플로우 파일은 `.github/workflows/update-market.yml` 이며, 저장소에는 같은 내용이 템플릿
`.github/update-market.yml.template` 으로 들어 있습니다.

> **처음 한 번만 해 주세요**: 이 저장소를 만든 GitHub App 토큰에 `workflows` 권한이 없어 워크플로우 파일을
> 자동 푸시하지 못했습니다. GitHub 웹에서 **Add file → Create new file** 로 경로
> `.github/workflows/update-market.yml` 을 만들고 템플릿 내용을 그대로 붙여 넣어 **Commit** 하거나,
> 로컬 클론에서 아래를 실행하면 됩니다.
>
> ```bash
> git mv .github/update-market.yml.template .github/workflows/update-market.yml
> git commit -m "ci: add market data update workflow" && git push
> ```
>

- **트리거**: 평일 6회 cron(UTC 기준, KST 환산) + `workflow_dispatch` 수동 실행
  - `0 0 * * 1-5` → 09:00 KST
  - `30 3 * * 1-5` → 12:30 KST
  - `0 7 * * 1-5` → 16:00 KST
  - `0 13 * * 1-5` → 22:00 KST
  - `30 16 * * 1-5` → 01:30 KST
  - `0 22 * * 1-5` → 07:00 KST
- **권한**: `permissions: contents: write` (GITHUB_TOKEN 으로 자동 커밋·푸시)
- **단계**: 체크아웃 → Python 3.12 → `pip install -r requirements.txt` → `pytest -q` → `python scripts/update_market.py` → `data/market_data.json` 변경 시 커밋 후 `git push origin HEAD:main`
- **동시 실행 방지**: `concurrency: update-market`
- **수동 실행**: 저장소 **Actions** 탭 → **Update market data** → **Run workflow**

> GitHub Actions 의 cron 은 정각 혼잡으로 수 분~수십 분 지연될 수 있습니다.
> `data/market_data.json` 은 사람이 직접 고치지 않아도 워크플로우가 매번 덮어씁니다.

## 8. 데이터 한계·주의

- Yahoo Finance·CNBC·CNN·FRED·Google News 는 모두 비공식/공개 엔드포인트로, 사전 예고 없이 형식이 바뀌거나 일시 차단될 수 있습니다.
  실패하면 기존 값이 유지되며 카드에 `일시 수집 실패로 이전 값 유지` 표시가 붙습니다.
- **FRED** 는 네트워크 환경에 따라 응답이 느리거나 차단될 수 있습니다. 이 경우 HY·IG 스프레드와 2년물 차트는 마지막 수집값을 유지합니다.
- **시가총액**은 Yahoo chart API 가 제공하지 않아 스냅샷 시점 값을 유지합니다(가격·수익률은 갱신).
- 뉴스 최신 헤드라인은 Google News RSS 자동 수집분이라 기사별 상세 요약이 없습니다(원문 링크 제공). 아카이브의 기존 요약은 스냅샷 수집분입니다.
- 금융 데이터의 지연·오류 가능성이 있으므로 투자 판단 전 원출처를 확인하세요.

## 9. 초기 시드 재생성 (선택)

`scripts/build_seed.py` 는 원본 스냅샷 HTML(저장소에 포함하지 않음)에서 `data/market_data.json` 초기본을 만듭니다.

```bash
python scripts/build_seed.py /path/to/스냅샷.html data/market_data.json
```
