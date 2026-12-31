# 💰 마켓 펄스 수익화 가이드 — 도메인 · 후원 · 제휴 · 애드센스

> **현재 상태 (오픈베타)**: 광고·후원·외부 추적 스크립트가 **하나도 켜져 있지 않습니다.** 요청 0건.
> `index.html` 의 설정값 세 개를 비워 두었기 때문이며, 나중에 **한 줄만 채우면** 켜지도록 자리만 만들어 두었습니다.
>
> | 자리 | 위치 | 지금 값 | 채우면 켜지는 것 |
> |---|---|---|---|
> | Google AdSense 게시자 ID | `index.html` `<meta name="market-pulse-adsense-id">` | 비어 있음 | `adsbygoogle.js` 자동 연결 |
> | 커피 후원 링크 | `index.html` `<meta name="market-pulse-support-url">` | 비어 있음 | 푸터 `☕ 커피 한 잔 응원하기` 버튼 표시 |
> | GA4 방문 통계 (20차) | `index.html` `<meta name="market-pulse-ga4-id">` | 비어 있음 | `gtag.js` 자동 연결 |
>
> ⛔ **원칙**: 가짜 `ca-pub-...` ID, 가짜 후원 URL, 빈 광고 박스, 깨진 요청은 넣지 않습니다.
> 형식이 맞지 않는 값은 `assets/app.js` 가 무시하고 스크립트를 부르지 않습니다.

---

## ① 무료 도메인(`orbit814.github.io/stockmarket`)으로 바로 할 수 있는 것

커스텀 도메인 없이도 **후원 · 제휴 · 콘텐츠 스폰서 · 뉴스레터**는 지금 주소 그대로 시작할 수 있습니다.

### 1. 커피 후원 (Buymeacoffee 등)

1. <https://www.buymeacoffee.com> 에서 무료 계정을 만들고 페이지 주소(`https://buymeacoffee.com/아이디`)를 확인합니다.
2. `index.html` 의 아래 줄을 찾아 `content` 에 주소를 넣습니다.
   ```html
   <meta name="market-pulse-support-url" content="https://buymeacoffee.com/아이디">
   ```
3. 커밋·푸시하면 푸터에 **`☕ 커피 한 잔 응원하기`** 버튼이 자동으로 나타납니다. (비워 두면 숨김 — 가짜 링크 없음)
4. 수수료·정산 조건은 서비스 요금 페이지를 확인하세요. 국내 후원(토스·계좌)을 쓰고 싶다면 별도 링크를 같은 자리에 넣도록 `SUPPORT_URL_RE` 를 확장하면 됩니다 (지금은 `buymeacoffee.com` 주소만 허용).

### 2. 제휴(어필리에이트) 링크

- 증권사 계좌개설·데이터 도구·유료 리서치 등의 제휴 링크를 소개 글/카드에 넣고, 링크에 `rel="sponsored nofollow"` 를 붙입니다.
- **표시광고법**: 대가를 받는 링크에는 “이 링크는 제휴로 수수료를 받을 수 있음” 같은 **경제적 이해관계 문구**를 링크 옆에 표시해야 합니다.
- 제휴 링크는 **콘텐츠 영역**(예: 도움말 모달, 리서치 탭 안내)에만 넣고, 툴바·버튼처럼 오클릭을 유도하는 자리에는 넣지 않습니다.

### 3. 콘텐츠 스폰서 · 광고 문의 받기

- 푸터의 **`🤝 광고·제휴 문의`** 링크는 지금도 실제로 동작합니다 — GitHub 저장소 `orbit814/stockmarket` 의 새 이슈 작성창이 제목 `[제휴·광고문의] ` 와 본문 양식(사이트·회사명 / 문의 내용)이 미리 채워진 채로 열립니다.
  - 주소: `https://github.com/orbit814/stockmarket/issues/new?title=%5B%EC%A0%9C%ED%9C%B4%C2%B7%EA%B4%91%EA%B3%A0%EB%AC%B8%EC%9D%98%5D%20&body=...`
  - `assets/app.js` 의 `INQUIRY_TITLE` · `INQUIRY_BODY` · `INQUIRY_URL` · `syncInquiryLinks()` 가 `[data-inquiry-link]` 링크에 적용합니다.
- 문의가 오면 “푸터 스폰서 한 줄” 또는 “리서치 탭 스폰서 카드” 같은 **실제 지면**을 정해 안내합니다. (아직 광고 지면이 없으니 광고 박스를 비워 두지 않습니다.)

### 4. 뉴스레터 · 커뮤니티

- 무료 뉴스레터(스티비·Substack·메일리 등)로 “오늘의 마켓 펄스 요약”을 보내고, 유료 구독·후원으로 연결할 수 있습니다. 도메인 없이도 가능합니다.

### 5. 무료 도메인에서 애드센스가 어려운 이유

Google AdSense 는 사이트 소유권 확인과 `ads.txt` 확인을 **도메인 루트**(`https://도메인/ads.txt`)에서 합니다.
`orbit814.github.io` 는 GitHub 소유 도메인이라 `https://orbit814.github.io/ads.txt` 를 우리가 만들 수 없고, `.../stockmarket/ads.txt` 는 애드센스가 읽지 않습니다.
그래서 **애드센스만은 커스텀 도메인 연결을 권장**합니다. (후원·제휴·뉴스레터는 지금 주소로 충분)

---

## ② 커스텀 도메인(연 1~2만원) 연결 → 애드센스 신청 4단계

도메인은 등록 대행사·프로모션에 따라 다르지만 `.com` 기준 **연 1~2만원대**면 충분합니다 (`.co.kr` 등 국가 도메인은 조금 더 비쌀 수 있음).

### 1단계 — 도메인 구입 + GitHub Pages 연결

1. 도메인 등록 대행사(Cloudflare Registrar, Namecheap, 가비아 등)에서 도메인을 삽니다. 예: `marketpulse.kr`, `marketpulse.app` 등.
2. 저장소 **Settings → Pages → Custom domain** 에 도메인을 입력하고 **Save**.
3. DNS 설정(등록 대행사 콘솔):
   - 루트 도메인(`example.com`): **A 레코드 4개** → `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
   - `www.example.com`: **CNAME** → `orbit814.github.io`
4. DNS 반영(수 분~수십 분) 후 Pages 설정에서 **Enforce HTTPS** 를 켭니다. (저장소에 `CNAME` 파일이 자동 커밋됨)
5. **주소 바꿔치기**: 사이트는 이제 `https://example.com/` 루트로 열립니다(예전 `/stockmarket/` 경로 아님). 아래 절대 주소를 새 도메인으로 바꿉니다.
   ```bash
   grep -rn "orbit814.github.io/stockmarket" index.html privacy.html robots.txt sitemap.xml
   ```
   - `index.html`: `canonical`, `og:url`, `og:image`, `twitter:image`
   - `privacy.html`: `canonical`
   - `robots.txt`: `Sitemap:` 줄
   - `sitemap.xml`: `<loc>` 두 곳
   - (문서) `README.md`, `MONETIZATION.md` 의 예시 주소는 그대로 두어도 됩니다.

### 2단계 — Google Search Console 등록

1. <https://search.google.com/search-console> → 속성 추가 → 도메인 또는 URL 접두어(`https://example.com/`).
2. 소유권 확인(DNS TXT 또는 HTML 태그).
3. **Sitemaps** 에 `sitemap.xml` 제출 → `robots.txt` 가 새 도메인을 가리키는지 확인.

### 3단계 — 애드센스 계정 만들기 · 사이트 추가 · 소유권 확인

1. <https://adsense.google.com> → **시작하기** → 사이트 URL(`https://example.com/`) 입력 → 국가·약관 확인.
2. 사이트 소유권 확인 방법(ads.txt / 메타 태그 / 애드센스 코드 스니펫) 중 하나를 고릅니다.
   - 가장 간단한 방법: 4단계에서 `market-pulse-adsense-id` 에 발급받은 `ca-pub-...` 를 넣어 커밋하면, 페이지가 Google AdSense 코드(`adsbygoogle.js?client=ca-pub-...`)를 자동으로 불러 소유권 확인 요건을 채웁니다.
3. 애드센스 화면에 나오는 **ads.txt 한 줄**을 복사해 둡니다. 형식은 아래와 같습니다(숫자는 본인 게시자 ID):
   ```
   google.com, pub-<본인 게시자 ID 숫자>, DIRECT, f08c47fec0942fa0
   ```

### 4단계 — 한 줄 켜고 심사 요청

1. `index.html` 에서 아래 줄의 `content` 를 채워 커밋·푸시합니다.
   ```html
   <meta name="market-pulse-adsense-id" content="ca-pub-1234567890123456">
   ```
2. 저장소 **루트**에 `ads.txt` 파일을 만들고 3단계에서 복사한 **실제 한 줄**을 그대로 저장해 커밋합니다.
   - `https://example.com/ads.txt` 가 200으로 열리는지 확인하세요. (`https://example.com/stockmarket/ads.txt` 가 아님)
3. 애드센스 **사이트 → 검토 요청** 을 누르고 승인 메일을 기다립니다(보통 며칠~2주).
4. 승인되면 애드센스 **Ads → By site → Auto ads** 를 켜거나, 광고를 넣고 싶은 자리에 광고 단위 코드를 추가합니다.

### 심사 체크리스트 (이미 준비된 것)

- ✅ `privacy.html` 개인정보처리방침 + 투자 면책 고지 — 푸터 **`개인정보처리방침 · 면책 고지`** 링크로 연결
- ✅ `robots.txt` (`Allow: /`, `Sitemap:`), `sitemap.xml` (`changefreq: daily`)
- ✅ 실제 콘텐츠(지표·차트·재무분석·리서치·포트폴리오)와 이동 가능한 내비게이션
- ✅ 방문자 통계(GA4) 자리 — 선택
- ⬜ 커스텀 도메인 + `ads.txt` 실제 한 줄 (승인 후!)
- ⬜ 애드센스 승인 후 광고 지면 배치 (지금은 빈 광고 박스 없음)

> 심사는 Google 정책·콘텐츠·트래픽 품질에 따라 결정되며 **승인을 보장하지 않습니다.** “광고를 눌러 달라”, “광고와 콘텐츠를 구분하지 못하게 배치” 같은 행동은 정책 위반입니다.

---

## ③ `ads.txt` · `meta` 한 줄 켜는 법 (요약)

| 켤 것 | 파일 | 한 줄 |
|---|---|---|
| Google AdSense | `index.html` | `<meta name="market-pulse-adsense-id" content="ca-pub-1234567890123456">` |
| 애드센스 ads.txt | 저장소 루트 `ads.txt` | `google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0` (Google이 준 실제 값) |
| 커피 후원 | `index.html` | `<meta name="market-pulse-support-url" content="https://buymeacoffee.com/아이디">` |
| GA4 통계 | `index.html` | `<meta name="market-pulse-ga4-id" content="G-XXXXXXXXXX">` |

- **지금은 `ads.txt` 파일이 저장소에 없습니다.** 가짜 `pub-` ID나 빈 파일을 두면 애드센스가 “판매자 없음”으로 읽어 심사에 방해가 되므로, 승인 후 실제 한 줄이 생겼을 때 만듭니다.
- `assets/app.js` 의 검증 규칙:
  - AdSense: `ADSENSE_ID_RE = /^ca-pub-\d{10,20}$/` — 형식이 맞을 때만 `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=...` 를 `<head>` 에 붙임. 비어 있으면 **요청 0건**.
  - 후원: `SUPPORT_URL_RE = /^https:\/\/(www\.)?buymeacoffee\.com\/[A-Za-z0-9._-]+\/?$/` — 맞을 때만 푸터 버튼 표시. 비어 있으면 `hidden`.
- 끄려면 값을 다시 비우고 커밋하면 됩니다.

---

## ④ 데이터 약관 · 정책 주의 (수익화 전에 꼭 확인)

### 데이터 출처와 재배포

- **Yahoo Finance (`yfinance` 계열 스크래핑 포함)**: 공개·비공식 엔드포인트입니다. Yahoo 약관은 데이터의 상업적 재배포·재판매에 제한을 두고 있어, **광고·유료 구독으로 돈을 버는 시점**에는 출처 표시만으로 부족할 수 있습니다. 수익화를 본격화하면 거래소·증권사·데이터 벤더의 **공식 라이선스 데이터(유료/제휴 API)** 로 교체하는 것을 검토하세요.
- **FRED** (세인트루이스 연준): 무료 공개 데이터. FRED® 출처 표시 및 이용약관(재판매 금지 등)을 확인하세요.
- **OPEN DART** (금융감독원): 공공데이터. 출처 표시 및 OPEN DART 이용약관을 확인하세요.
- **한국은행 ECOS · IMF · OECD · FINRA · DefiLlama · Coin Metrics · CNN · CNBC · Google News RSS · Slickcharts**: 각 원 출처 약관을 따르며, 화면에 출처를 표시합니다. 뉴스는 헤드라인과 원문 링크만 보여 줍니다(전문 재배포 금지).
- 실시간·지연 시세의 지식재산권은 거래소와 원 제공자에게 있습니다. “실시간”·“무료” 같은 표현은 실제 지연 여부와 다르지 않게 표시합니다.

### 투자 권유 금지 (자본시장법 · 유사투자자문업)

- 마켓 펄스의 모든 화면은 **참고용 · 투자 권유 아님** 입니다. 푸터·면책 고지 문구를 지우지 마세요.
- **특정 종목 매수·매도 추천, 목표가 제시, 유료 리딩·종목 추천 구독**은 투자자문업/유사투자자문업 규제에 걸릴 수 있으므로 하지 않습니다.
- 유료 기능을 만들더라도 “데이터·도구 제공”이지 “투자 판단 대행”이 아니어야 합니다.

### 광고 정책

- 애드센스 승인 후에도 오클릭 유도 문구(“광고 클릭해 주세요”), 광고를 콘텐츠로 오인하게 하는 배치, 과도한 광고 밀도는 금지입니다.
- 후원·제휴 링크에는 대가 관계를 표시합니다(표시광고법).

### 개인정보

- GA4·AdSense 를 켜면 Google 쿠키가 사용됩니다. `privacy.html` 은 “향후 Google Analytics/AdSense 쿠키 사용 가능” 과 거부 방법을 이미 안내하고 있으며, 실제로 켠 뒤에는 시행일과 문구를 갱신하세요.
- 회원가입·로그인·서버 DB는 여전히 없습니다. 뉴스레터 같은 새 수집이 생기면 `privacy.html` 에 항목을 추가합니다.
