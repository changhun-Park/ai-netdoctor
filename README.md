# AI 넷닥터: 학교 유무선망 장애 해결 지원 센터

팀 프로젝트 "AI 기반 학교 네트워크 장애 해결 지원 SaaS"의 웹 서비스입니다.
교사나 전산 담당자가 증상을 적으면 AI가 원인과 해결 순서를 알려 주고, 원격으로 고칠 수 있는 장애는 자동 복구하며, 현장 점검이 꼭 필요할 때만 기술자 출동을 요청합니다.

- 배포 주소: https://ai-netdoctor.onrender.com
- 개발: 박창훈, 송은호

## 기술 스택
| 구분 | 사용 기술 |
|---|---|
| 화면 | HTML, CSS, JavaScript (프레임워크 없음) |
| 서버 | Python FastAPI, Render에 배포 (화면과 API를 함께 제공) |
| AI 분석 | Google Gemini API (기본 모델 `gemini-3.1-flash-lite`) |
| 데이터베이스 | Supabase (PostgreSQL) |
| 대체 엔진 | 서버가 응답하지 않을 때 브라우저 안의 지식 기반 엔진(`js/engine.js`)이 대신 분석 |

## 데모 계정
| 구분 | 아이디 | 비밀번호 | 로그인 후 화면 |
|---|---|---|---|
| 교직원 | teacher | 1234 | 홈 |
| 유지보수 관리자 | admin | admin1234 | 홈 (관리자 대시보드 메뉴 표시) |

로그인 화면의 "자동 입력" 버튼으로 바로 채울 수 있습니다. 데모 계정은 화면(`js/app.js`)에서만 확인하는 시연용 로그인입니다.

로그인하지 않으면 홈 화면만 볼 수 있고, 학교망 노선도는 잠금 안내로 바뀝니다. 장애 진단, 로그 분석, 해결 가이드, 장애 이력은 로그인해야 들어갈 수 있습니다. 로그인하면 홈 화면으로 이동하고, 메뉴를 눌러 로그인 화면으로 온 경우에는 그 메뉴 화면으로 돌아갑니다. 관리자 대시보드 메뉴는 유지보수 관리자로 로그인했을 때만 보이고, 주소로 직접 들어와도 관리자가 아니면 홈으로 돌아갑니다.

## 화면과 기능
| 메뉴 | 기능 |
|---|---|
| 홈 | (로그인 후) 학교를 고르면 그 학교에 등록된 PoE 스위치와 무선 AP로 학교망 노선도를 자동으로 그립니다. 출동 요청 중인 장비는 빨강(장애), 처리 중인 장비는 노랑(주의)으로 표시되고, 누르면 진단 화면으로 넘어갑니다. 로그인 입구, 공지사항, 상담 안내도 있습니다 |
| 장애 진단 | 학교와 구역을 고르고 증상 버튼, 오류 메시지, 로그 파일을 입력하면 Gemini가 원인, 확신도, 단계별 해결 방법을 알려 줍니다. 원격 자동 복구를 실행하거나 기술자 출동을 요청할 수 있습니다 |
| 로그 분석 | 장비 로그를 붙여 넣거나 파일로 올리면 오류·경고 건수, 10분 단위 그래프, 원인 후보를 보여 줍니다. 키워드에 없는 로그도 PoE 전원 끊김, err-disable, 링크 다운, 반복 메시지 같은 이상 징후로 잡아냅니다. 결과를 그대로 AI 진단으로 넘길 수 있습니다 |
| 해결 가이드 | 장애 유형 12가지의 원인과 해결 방법을 검색하고 분류별로 봅니다 |
| 장애 이력 | 모든 진단 결과가 데이터베이스에 저장됩니다. 검색, 상태·유형 필터, 상세 보기, 완료 처리, 삭제, CSV 복사를 지원합니다 |
| 관리자 대시보드 | 관리자만 볼 수 있습니다. 학교 추가, PoE 스위치·무선 AP·교실 등록과 이름 변경, 선택 삭제를 하고, 실제 접수 이력으로 계산한 핵심 지표, 장애 유형 TOP 6, 학교별 상태, 최근 접수를 봅니다 |

## 동작 구조
```
웹 화면 ──▶ FastAPI 서버 (Render) ──▶ Gemini API      장애 유형 분류, 원인, 해결 단계
                     │
                     └──────────────▶ Supabase DB     장애 이력, 학교, 교실·장비
```
- 진단 요청은 먼저 서버의 `/api/analyze`로 가서 Gemini가 분석합니다. 결과 아래에 "분석 엔진: Gemini API (서버)"가 표시됩니다.
- 서버나 Gemini가 응답하지 않으면 브라우저 안의 지식 기반 엔진이 대신 분석합니다. 이때는 "분석 엔진: 내장 지식 엔진"이 표시됩니다.
- 서버나 데이터베이스에 연결되지 않으면 이력은 브라우저 저장소(localStorage)에 먼저 기록됩니다.

## 폴더 구조
```
ai-netdoctor/
├─ index.html         모든 화면의 HTML (화면마다 <section data-view="..."> 하나)
├─ requirements.txt   서버에 필요한 파이썬 패키지
├─ css/style.css      디자인 (맨 위 :root 에서 색을 한 번에 바꿀 수 있습니다)
├─ js/data.js         설정(CONFIG), 장애 지식 DB(FAULTS), 증상 버튼, 기본 학교·공지사항, 샘플 로그
├─ js/engine.js       브라우저 내장 분석 엔진 (장애 진단, 로그 분석, 이상 징후 탐지)
├─ js/app.js          화면 이동, 로그인, 각 화면 기능, 서버·DB 연동
└─ backend/main.py    FastAPI 서버 (Gemini 분석, 이력 API, 사이트 화면 제공)
```

## 서버 API
| 방식 | 주소 | 하는 일 |
|---|---|---|
| GET | `/` | 사이트 화면(`index.html`) 제공 |
| GET | `/api/health` | 서버 상태와 Gemini 설정 여부 확인 |
| POST | `/api/analyze` | 증상·메시지·로그를 Gemini로 분석해 장애 유형, 확신도, 원인, 해결 단계 반환 |
| GET | `/api/records` | 장애 이력 목록 |
| POST | `/api/records` | 장애 이력 추가 |
| PATCH | `/api/records/{id}` | 처리 상태, 해결 시간 등 수정 |
| DELETE | `/api/records/{id}` | 장애 이력 삭제 |
| GET | `/api/bootstrap` | 장애 유형, 증상, 학교, 교실·장비, 공지사항을 한 번에 불러오기 |

## 데이터베이스 테이블 (Supabase)
| 테이블 | 내용 |
|---|---|
| `incident_records` | 장애 이력: 학교, 장소, 장애 유형, 처리 상태, 해결 시간, 확신도, 출동 접수 번호 |
| `schools` | 관리 대상 학교 목록 |
| `places` | 학교별 교실, PoE 스위치, 무선 AP |
| `faults` | 장애 유형 지식 DB (원인, 해결 단계) |
| `symptoms` | 증상 버튼과 연결된 장애 유형 |
| `notices` | 홈 화면 공지사항 |

## 실행 방법

### 1. 배포된 사이트 사용
https://ai-netdoctor.onrender.com 에 접속하면 바로 쓸 수 있습니다.
Render 서버가 한동안 요청이 없어서 잠들어 있었다면 첫 접속에 시간이 걸릴 수 있습니다. 발표나 시연 전에 미리 한 번 열어 두세요.

### 2. VS Code에서 화면만 수정하며 보기
1. VS Code에서 **파일 → 폴더 열기**로 이 폴더를 엽니다.
2. 확장 프로그램 **Live Server**를 설치하고 `index.html`을 우클릭해서 **Open with Live Server**를 누릅니다.
3. `js/data.js` 9번째 줄 `API_BASE`가 배포 서버 주소로 되어 있으므로, 분석과 이력 저장은 배포된 서버를 그대로 사용합니다.

### 3. 내 컴퓨터에서 서버까지 실행
1. 터미널에서 이 폴더로 이동한 뒤 패키지를 설치합니다.
   ```
   pip install -r requirements.txt
   ```
2. Gemini API 키를 환경 변수로 설정합니다.
   ```
   (윈도우 PowerShell)  $env:GEMINI_API_KEY="발급받은 키"
   (윈도우 명령 프롬프트) set GEMINI_API_KEY=발급받은 키
   (맥/리눅스)          export GEMINI_API_KEY=발급받은 키
   ```
3. 서버를 실행합니다.
   ```
   cd backend
   uvicorn main:app --reload --port 8000
   ```
4. 브라우저에서 http://localhost:8000 에 접속하면 서버가 제공하는 사이트가 열립니다.
5. 분석과 이력도 내 컴퓨터 서버로 보내려면 `js/data.js` 9번째 줄을 다음처럼 바꿉니다.
   ```
   (변경 전) API_BASE: "https://ai-netdoctor.onrender.com",
   (변경 후) API_BASE: "http://localhost:8000",
   ```
6. http://localhost:8000/api/health 에서 `"gemini": true`가 나오면 키가 제대로 설정된 것입니다.

### 서버 환경 변수
| 이름 | 필수 | 설명 |
|---|---|---|
| `GEMINI_API_KEY` | 예 | Google Gemini API 키. 없으면 서버 분석이 실패하고 화면은 내장 엔진으로 전환됩니다 |
| `GEMINI_MODEL` | 아니요 | 사용할 Gemini 모델 (기본값 `gemini-3.1-flash-lite`) |
| `SUPABASE_URL` | 아니요 | Supabase 프로젝트 주소 (기본값은 `backend/main.py` 19번째 줄) |
| `SUPABASE_KEY` | 아니요 | Supabase API 키 (기본값은 `backend/main.py` 20번째 줄) |

Render에 배포할 때는 위 환경 변수를 Render 대시보드의 **Environment**에 넣고, Build Command는 `pip install -r requirements.txt`로 설정합니다.

## 참고
- Supabase 키가 `js/data.js`와 `backend/main.py`에 들어 있습니다. 브라우저용 공개 키이지만, Supabase에서 테이블 접근 규칙(RLS)을 켜 두어야 다른 사람이 데이터를 함부로 바꾸지 못합니다.
- 자동 복구는 실제 장비를 제어하지 않는 시연용 동작입니다. 실제 장비 관리 API 연동은 향후 계획입니다.
- 상담 전화(1588-0000)는 시연용 예시 번호입니다.
