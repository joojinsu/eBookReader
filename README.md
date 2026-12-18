# 서재 — E-Book 리더

외부 서버에 의존하지 않고 **로컬 PC(Windows / macOS / Linux)** 또는 **단일 오프라인 HTML 파일**로 실행되는 미니멀 전자책 리더 애플리케이션입니다.  
PDF · EPUB · TXT · Markdown 도서를 가져와 읽기 환경 맞춤 설정, 하이라이트·밑줄·중요 표시, 도서별 리치 텍스트 메모장, 스캔 PDF OCR, 목차 AI 추출, 텍스트 내보내기 및 `.seojae.zip` 전체 백업까지 한 곳에서 사용할 수 있습니다.

> - 로컬 단독 실행 및 오프라인 파일 실행 안내: [README_LOCAL.md](./README_LOCAL.md)
> - 프로젝트 기술 분석 보고서: [docs/PROJECT_ANALYSIS.md](./docs/PROJECT_ANALYSIS.md)
> - Windows 데스크톱(Electron) 패키징 가이드: [docs/PACKAGING_GUIDE.md](./docs/PACKAGING_GUIDE.md)

---

## 미리보기

### 서재 메인 화면
![서재 메인 화면 — 큐레이션 도서 및 폴더 관리](./docs/screenshots/01-library.png)

### 리더 · PDF 뷰어 · 메모장 · 테마 설정

| 종이 테마 본문 및 하이라이트·메모 | 원본 PDF 뷰어 · 워터마크 제거 · OCR 도구 |
| :---: | :---: |
| ![리더 본문 — 종이 테마 및 하이라이트](./docs/screenshots/02-reader-paper.png) | ![원본 PDF 뷰어 — 워터마크 제거 및 OCR 도구](./docs/screenshots/05-pdf-viewer.png) |

| 야간 테마 및 플로팅 독서 메모장 | 보기 및 글꼴 설정 (세피아 테마) |
| :---: | :---: |
| ![리더 야간 테마 및 플로팅 메모장](./docs/screenshots/03-reader-dark-notepad.png) | ![보기 및 글꼴 설정 팝오버 — 4가지 테마와 서체·여백 조절](./docs/screenshots/04-reader-appearance.png) |

---

## 주요 기능

### 1. 다양한 전자책 지원 및 가져오기
- **지원 포맷**: `PDF`, `EPUB`, `TXT`, `MD` (`Markdown`) 및 기본 제공 큐레이션 샘플 도서(`EDITION`)
- **일괄 가져오기**: 파일 다중 선택 및 폴더 단위 드래그 앤 드롭 가져오기(하위 폴더 기준 자동 폴더 생성 옵션 지원)
- **도서 정보 관리**: 도서 제목 변경 및 사용자 정의 목차(TOC) 편집·저장

### 2. 맞춤형 읽기 환경 (Reader)
- **4가지 읽기 테마**: `주간(light)` · `종이(paper)` · `세피아(sepia)` · `야간(dark)`
- **타이포그래피 & 레이아웃**:
  - 글꼴 3종: 바탕(명조) · 돋움(고딕) · 클래식 세리프
  - 글자 크기(`14px ~ 28px`), 줄간격(`1.6` / `1.85` / `2.1`), 본문 폭(`좁게` / `보통` / `넓게`), 정렬(`왼쪽` / `양쪽`)
  - 보기 방식 전환: 연속 스크롤(`scroll`) / 페이지 넘김(`paginated`)

### 3. PDF 전용 뷰어 & 워터마크 제거
- **원본 페이지 렌더링**: `pdfjs-dist` 기반 고해상도 캔버스 렌더링과 로컬 `cmaps` / `standard_fonts` 번들링으로 한국어·CJK PDF 텍스트를 안정적으로 디코딩
- **확대/축소 & 탐색**: 페이지 확대/축소, 화면 폭 맞춤, 페이지 점프 및 본문 내 검색어 하이라이트
- **워터마크 제거 필터**: `off` · `standard` · `strong` 단계로 대각선·반투명·키워드 기반 텍스트 및 래스터 워터마크 억제
- **PDF 텍스트 주석**: PDF 페이지 텍스트 드래그 선택으로 하이라이트·밑줄·중요 표시 및 메모 연결

### 4. 스캔 PDF OCR & 목차 AI 추출 (선택 사용)
리더 상단 OCR 바에서 원하는 엔진을 직접 선택해 실행할 수 있습니다.
- **Gemini API**: `gemini-3.5-flash-lite` 비전 모델을 활용한 한·영 고정밀 페이지 OCR (`/api/ocr/page`) 및 인쇄 목차 구조화 (`/api/ocr/toc`)
- **Antigravity CLI (`agy`)**: 로컬에 설치·로그인된 `agy` CLI를 통한 API 키 없는 AI OCR 및 목차 추출
- **로컬 OCR (`tesseract.js`)**: 네트워크나 API 키 없이 브라우저에서 오프라인으로 동작하는 `kor+eng` / `kor` / `eng` OCR

### 5. 하이브리드 음성 낭독 (TTS 읽어주기)
- **드래그 선택 읽기 & 여기서부터 읽기**: 본문(여러 문단 드래그 포함)이나 원본 PDF에서 텍스트를 드래그하면 팝오버에 **읽기**(및 정제 본문 **여기서부터**) 버튼이 제공됩니다.
- **전체 연속 읽기 & 자동 페이지 넘김**: 상단 **읽어주기** 버튼으로 현재 보고 있는 페이지·장부터 책 끝까지 연속 낭독하며(단일 페이지 모드 전환 가능), 정제 본문에서는 읽는 문단을 강조하고 자동으로 중앙 스크롤합니다.
- **하이브리드 엔진**: 오프라인·무료 **OS/브라우저 내장 음성(Web Speech API)** 을 기본으로 사용하며, `.env`에 `GEMINI_API_KEY`가 설정된 경우 **Gemini AI 음성(`gemini-2.5-flash-preview-tts`)** 으로 전환해 다음 구간 프리페칭으로 끊김 없이 감상할 수 있습니다. (배속 `0.75x ~ 2.0x` 및 목소리 설정 자동 저장)

### 6. 주석 · 북마크 · 플로팅 메모장 · 내보내기
- **하이라이트 & 스타일**: 4가지 색상(노랑 · 연두 · 하늘 · 분홍)과 3가지 표시 스타일(형광펜 `highlight` · 밑줄 `underline` · 중요 `important`), 구절별 메모 작성
- **북마크 & 전체 검색**: 챕터/페이지 북마크 저장 및 도서 본문 내 대소문자 구분 검색
- **도서별 플로팅 메모장**: 드래그 이동 및 크기 조절이 가능한 리치 텍스트 메모장(서식, 글자색, 체크리스트, 인용구, Markdown/TXT 복사 및 내보내기)
- **본문 텍스트 내보내기**: 현재 페이지(또는 챕터) 및 전체 도서를 깔끔한 `.txt` / `.md` 파일로 다운로드

### 7. 서재 정리 · 로컬 영구 저장 · 백업/복원
- **서재 정리**: 폴더 생성·이름 변경·삭제, 드래그 앤 드롭 및 마퀴(영역 선택) 일괄 폴더 이동, 즐겨찾기, 상태 필터(`전체` / `즐겨찾기` / `읽는 중` / `완독` / `하이라이트`), 정렬(`최근 읽은 순` / `제목순` / `진행률순`)
- **3가지 저장 모드**:
  - `local-server`: `npm run local`(`run-local.mjs`) 실행 시 프로젝트 내 `library-data/` 폴더에 도서(`books/`), 원본 PDF(`pdfs/`), 메모(`notes/`), 읽기 상태(`state.json`)를 자동 디스크 저장
  - `fs-access`: 브라우저 File System Access API를 통한 사용자 지정 PC 폴더 연결
  - `browser-only`: 브라우저 `localStorage` + `IndexedDB` 저장
- **백업 및 복원**: 전체 서재(도서, PDF 바이너리, 진행률, 하이라이트, 메모, 북마크, 폴더, 설정)를 `.seojae.zip` 단일 아카이브로 내보내고 병합 또는 덮어쓰기 모드로 복원

---

## 기술 스택

| 영역 | 사용 기술 |
| --- | --- |
| Frontend | React 19, TypeScript, Tailwind CSS 4, Vite 8 |
| UI & Animation | `lucide-react`, `motion` |
| Document & OCR | `pdfjs-dist`, `jszip`, `tesseract.js` |
| Local Server & API | Node.js (`run-local.mjs`, `local-http-server.mjs`, `local-storage-store.mjs`, `local-ocr-api.mjs`, `local-tts-api.mjs`), Express 4 (`server.ts`) |
| AI Integration | `@google/genai` (`gemini-3.5-flash-lite` OCR), Gemini TTS (`gemini-2.5-flash-preview-tts`), Google Antigravity CLI (`agy`) |
| Test | Node.js built-in test runner (`node:test`), `tsx` |

---

## 시작하기

### 사전 요구 사항
- **Node.js** (LTS 버전 권장)

### 방법 1. 로컬 단독 실행 (권장)
추가 설정 없이 내 컴퓨터(`http://127.0.0.1:4173`)에서 실행되며, `library-data/` 폴더에 도서·PDF·메모가 자동 저장됩니다.

- **Windows**: `start-windows.bat` 더블클릭
- **macOS / Linux**: `start-mac-linux.command` 실행
- **터미널 실행**:
  ```bash
  npm run local
  ```
- **선택 CLI 옵션** (`node run-local.mjs [옵션]`):
  - `--port=4173`: 시작 포트 지정 (사용 중이면 순차적으로 다음 포트 탐색)
  - `--no-open`: 실행 후 기본 브라우저 자동 열기 비활성화
  - `--rebuild`: 기존 빌드(`dist/`)를 무시하고 패키지 설치 및 재빌드 수행

### 방법 2. 개발 서버 실행
Express 서버(`server.ts`)와 Vite 미들웨어 기반 개발 모드로 실행합니다(`http://localhost:3000`).

```bash
npm install
npm run dev
```

### 방법 3. 단일 오프라인 HTML 파일로 실행
Node.js 서버 없이 HTML 파일 하나만 브라우저에서 직접 열고 싶을 때 사용합니다.

```bash
npm install
npm run build:standalone
```

생성된 `dist-standalone/ebook-reader.html` 파일을 Chrome 또는 Edge에서 열면 외부 네트워크 없이 동작합니다.  
*(참고: `file://` 직접 실행 시 서버 기반 AI OCR 및 `library-data/` 디스크 자동 동기화는 제공되지 않으며 브라우저 저장소가 사용됩니다.)*

### 방법 4. 데스크톱 앱 실행 및 Windows 패키징 (Electron)
브라우저 창이 아닌 독립 데스크톱 앱으로 실행하거나 Windows 설치형(`Setup.exe`) / 포터블(`Portable.exe`) 파일로 패키징할 수 있습니다. 상세 안내는 [docs/PACKAGING_GUIDE.md](./docs/PACKAGING_GUIDE.md)를 참고하세요.

```bash
# 데스크톱 앱 개발 실행 (Vite 빌드 후 Electron 창 실행)
npm run electron:dev

# Windows 설치형 + 포터블 패키지 일괄 생성 (release/ 폴더 출력)
npm run dist:win
```

---

## 환경 변수 설정 (`.env`)

선택 사항으로 AI OCR/목차 추출 또는 저장 경로를 커스터마이징하려면 프로젝트 루트의 `.env.example`을 참고해 `.env` 파일을 생성하세요.  
*(Windows 메모장 사용 시 파일명이 `.env.txt`로 저장되지 않도록 주의하세요.)*

| 변수명 | 설명 | 기본값 / 예시 |
| --- | --- | --- |
| `GEMINI_API_KEY` | Gemini API 기반 페이지 OCR 및 목차 AI 추출 키 | `MY_GEMINI_API_KEY` |
| `ANTIGRAVITY_CLI_PATH` | `agy` 실행 파일이 PATH에 없을 때 직접 경로 지정 | `C:\...\agy.cmd` |
| `ANTIGRAVITY_MODEL` | Antigravity CLI OCR에 사용할 모델 지정(선택) | `gemini-3.1-pro` |
| `SEOJAE_DATA_DIR` | `run-local.mjs` 실행 시 로컬 저장 폴더 경로 재정의 | `./library-data` |
| `PORT` | `server.ts` 실행 포트 | `3000` |

---

## npm 스크립트 및 테스트

### 주요 스크립트
| 명령어 | 설명 |
| --- | --- |
| `npm run local` | `run-local.mjs` 로컬 단독 서버 실행 (필요 시 자동 빌드) |
| `npm run dev` | `tsx server.ts` 개발 서버 실행 (`PORT=3000`) |
| `npm run build` | `dist/` 디렉터리에 프로덕션 웹 번들 빌드 |
| `npm run build:standalone` | `dist-standalone/ebook-reader.html` 단일 오프라인 HTML 빌드 |
| `npm run electron:dev` | Vite 빌드 후 Electron 데스크톱 앱으로 실행 |
| `npm run pack:win` | Windows 비설치 실행 폴더(`release/win-unpacked/`) 생성 |
| `npm run dist:win` | Windows NSIS 설치형 + 포터블 `.exe` 패키지 생성 (`release/`) |
| `npm run icon:generate` | `build/icon.svg`, `build/icon.png`, `build/icon.ico` 생성 |
| `npm start` | 프로덕션 모드로 `server.ts` 실행 |
| `npm run preview` | Vite 빌드 결과 미리보기 |
| `npm run test` | `scripts/run-tests.mjs`를 통해 전체 Node/TypeScript 단위 테스트 실행 |
| `npm run lint` | `tsc --noEmit` 타입 체크 실행 |
| `npm run clean` | `dist/`, `dist-standalone/`, `release/` 삭제 |

### 테스트 실행
```bash
# 전체 단위 테스트 일괄 실행 (Node 런타임 + TypeScript 유틸리티)
npm test
```

---

## 프로젝트 구조 및 아키텍처 설명

### 1. 아키텍처 개요

이 프로젝트는 브라우저 단독 실행과 로컬 디스크 영구 저장을 모두 지원하도록 **3개 계층**으로 분리되어 있습니다.

```text
┌────────────────────────────────────────────────────────────────────┐
│  UI 레이어 (src/App.tsx, src/components/)                          │
│  서재(LibraryView) · 리더(ReaderView) · PDF 캔버스 · 메모장 · 모달 │
└───────────────────────────────┬────────────────────────────────────┘
                                │
┌───────────────────────────────▼────────────────────────────────────┐
│  도메인 · 유틸리티 엔진 레이어 (src/utils/, src/types/, src/data/)  │
│  EPUB/PDF 파싱 · 레이아웃 · 워터마크 필터 · OCR 조율 · 백업/동기화 │
└───────────────┬───────────────────────────────┬────────────────────┘
                │                               │
     ┌──────────▼──────────┐         ┌──────────▼──────────┐
     │ 브라우저 저장소     │         │ 로컬 Node 런타임    │
     │ IndexedDB +         │         │ run-local.mjs /     │
     │ localStorage /      │         │ server.ts           │
     │ File System Access  │         │ /api/local-storage  │
     └─────────────────────┘         │ /api/ocr            │
                                     └──────────┬──────────┘
                                                │
                                     ┌──────────▼──────────┐
                                     │ library-data/       │
                                     │ books/ pdfs/ notes/ │
                                     └─────────────────────┘
```

1. **UI 레이어 (`src/App.tsx`, `src/components/`)**: 서재 관리, 전자책 읽기, 원본 PDF 주석, 플로팅 메모장, 모달/드로어 인터랙션을 담당합니다.
2. **도메인 · 유틸리티 엔진 레이어 (`src/utils/`, `src/types/`, `src/data/`)**: 파싱, 텍스트 레이아웃, 워터마크 제거, 페이지네이션, 검색, 백업 직렬화 등 핵심 로직을 UI와 분리된 순수 함수 모듈로 작성해 `*.test.ts` 단위 테스트가 가능합니다.
3. **로컬 런타임 & 영구 저장소 레이어 (`run-local.mjs`, `local-storage-store.mjs`, `local-ocr-api.mjs`, `server.ts`)**: 실행 환경에 따라 `local-server` (`library-data/` 자동 동기화), `fs-access` (브라우저 PC 폴더 연결), `browser-only` (IndexedDB + `localStorage`) 3가지 저장 모드로 자동 전환되며, 로컬 전용 OCR API(`/api/ocr/*`)를 제공합니다.

---

### 2. 전체 디렉터리 트리

```text
e-book-reader/
├── run-local.mjs                       # 로컬 단독 실행 CLI 런처
├── local-http-server.mjs               # run-local / Electron 공용 루프백 HTTP 서버
├── local-storage-store.mjs             # library-data/ 디스크 영구 저장소 & /api/local-storage/*
├── local-ocr-api.mjs                   # Gemini API / Antigravity CLI OCR & /api/ocr/* 핸들러
├── local-ocr-api.test.mjs              # 로컬 OCR API & .env 파싱 단위 테스트
├── local-tts-api.mjs                   # Gemini AI TTS (/api/tts/*) & PCM→WAV 변환 핸들러
├── local-tts-api.test.mjs              # 로컬 TTS API & WAV 변환 단위 테스트
├── server.ts                           # Express 개발/프로덕션 서버 & Vite 미들웨어
├── electron/
│   ├── main.mjs                        # Electron 데스크톱 메인 프로세스 (내장 서버·메뉴·창 상태)
│   ├── paths.mjs                       # 실행 모드별 데이터/.env 경로 분기 및 창 상태 저장
│   ├── paths.test.mjs                  # Electron 경로·창 상태 단위 테스트
│   └── preload.cjs                     # 최소 데스크톱 브리지 프리로드
├── electron-builder.yml                # Windows NSIS/Portable 패키징 설정
├── scripts/
│   ├── generate-icon.mjs               # SVG/PNG/ICO 앱 아이콘 생성기
│   └── run-tests.mjs                   # 크로스플랫폼 전체 단위 테스트 러너
├── build/                              # 생성된 앱 아이콘 리소스 (icon.svg, icon.png, icon.ico)
├── start-windows.bat                   # Windows 원클릭 실행 스크립트
├── start-mac-linux.command             # macOS/Linux 원클릭 실행 스크립트
├── vite.config.ts                      # 기본 Vite 빌드 설정 (CMap/표준 폰트/에셋 복사)
├── vite.config.standalone.ts           # 단일 오프라인 HTML(ebook-reader.html) 빌드 설정
├── index.html                          # 앱 엔트리 HTML
├── package.json                        # 의존성 및 npm 스크립트 정의
├── tsconfig.json                       # TypeScript 컴파일러 설정
├── metadata.json                       # 앱 이름·설명·권한 메타데이터
├── README_LOCAL.md                     # 사용자용 로컬 실행 가이드
├── .env.example                        # 환경 변수 예시
├── docs/
│   ├── PROJECT_ANALYSIS.md             # 프로젝트 아키텍처·모듈·패키징 기술 분석 보고서
│   ├── PACKAGING_GUIDE.md              # Windows Electron 패키징 및 배포 가이드
│   └── screenshots/                    # README 실행 미리보기 스크린샷 (5종)
└── src/
    ├── main.tsx                        # React 애플리케이션 마운트 엔트리
    ├── index.css                       # 전역 스타일 및 읽기 테마 CSS 변수 정의
    ├── App.tsx                         # 전역 상태 관리 및 저장소(로컬/브라우저) 동기화
    ├── types/
    │   └── ebook.ts                    # 도서·챕터·목차·주석·북마크·메모·설정 타입 정의
    ├── data/
    │   ├── sampleBooks.ts              # 기본 제공 큐레이션 도서 5종 및 초기 예시 데이터
    │   └── coverAssets.ts              # 오프라인/단일 HTML 번들용 정적 표지 이미지 매핑
    ├── assets/
    │   └── images/                     # 내장 표지 이미지 리소스 (5종)
    ├── components/
    │   ├── LibraryView.tsx             # 서재 메인 화면 (폴더·필터·정렬·드래그 이동·저장)
    │   ├── ReaderView.tsx              # 전자책 리더 (본문/원본 PDF 전환, OCR 바, 탐색)
    │   ├── PdfPageCanvas.tsx           # 원본 PDF 캔버스 렌더링, 확대/축소, 워터마크 필터, PDF 주석
    │   ├── AppearancePopover.tsx       # 테마·글꼴·크기·줄간격·폭·레이아웃 설정 팝오버
    │   ├── HighlightPopover.tsx        # 텍스트 선택 주석(형광펜/밑줄/중요·메모) 팝오버
    │   ├── ReaderDrawer.tsx            # 목차(편집 포함)·북마크·하이라이트 사이드 드로어
    │   ├── SearchDrawer.tsx            # 도서 본문 전체 검색 및 일치 구절 이동 드로어
    │   ├── ReaderNotepadPopup.tsx      # 드래그/리사이즈 가능한 도서별 리치 텍스트 메모장
    │   ├── ReaderTtsBar.tsx            # 하단 플로팅 하이브리드 TTS 미니 플레이어
    │   ├── TextExportPopover.tsx       # 현재 페이지/전체 도서 .txt/.md 내보내기 팝오버
    │   ├── ImportBookModal.tsx         # PDF/EPUB/TXT/MD 단일·일괄/폴더 가져오기 모달
    │   ├── BackupRestoreModal.tsx      # PC 폴더 연결 및 .seojae.zip 백업/복원 모달
    │   └── BookCover.tsx               # 표지 이미지 및 타이포그래피 폴백 카드
    └── utils/
        ├── ebookParser.ts              # EPUB(JSZip)·TXT·MD 파싱 및 도서 변환
        ├── pdfParser.ts                # pdfjs-dist 초기화, CMap/폰트 설정 및 PDF 텍스트 추출
        ├── pdfTextLayout.ts            # PDF 좌표 기반 문단 재구성, 스캔 감지, 인쇄 목차 파싱
        ├── pdfLayout.ts                # 원본 PDF 화면 폭 맞춤 줌 및 렌더 윈도우 계산
        ├── pdfWatermark.ts             # PDF 텍스트/래스터 워터마크 제거 필터
        ├── pdfAnnotations.ts           # PDF 텍스트 스팬 좌표 정규화, 주석 히트 테스트, 검색 매칭
        ├── pdfOcr.ts                   # PDF OCR 파이프라인 조율 (Gemini / CLI / Tesseract)
        ├── geminiOcrHelper.ts          # OCR 페이로드 검증, JSON 응답 파싱, 목차 페이지 보정
        ├── readerEngine.ts             # 목차 생성, 페이지네이션, 진행률 계산, 본문 검색/분할
        ├── readerTts.ts                # TTS 문장 청킹, 연속/선택 재생 큐 생성 및 음성 선택
        ├── useReaderTts.ts             # OS(Web Speech) + Gemini AI 하이브리드 TTS 재생 훅
        ├── bookNotepad.ts              # 플로팅 메모장 좌표·리사이즈 계산, HTML 정제 및 변환
        ├── bookTextExport.ts           # 페이지/전체 도서 .txt/.md 포맷팅 및 다운로드
        ├── libraryOrganization.ts      # 폴더 관리, 즐겨찾기, 드래그·마키 영역 선택 계산
        ├── storage.ts                  # localStorage + IndexedDB 영구 저장 및 폴더 동기화
        ├── localFolderSync.ts          # local-server / fs-access / browser-only 저장 추상화
        ├── localSyncHelpers.ts         # 디스크·브라우저 도서 병합 및 개별 아카이브 직렬화
        ├── libraryBackup.ts            # .seojae.zip 전체 서재 백업 생성·파싱·상태 병합
        └── *.test.ts                   # 위 핵심 유틸리티 모듈별 단위 테스트 스위트
```

로컬 실행 시 생성되는 `library-data/` 폴더 구조(Git 제외):
```text
library-data/
├── books/                              # 가져온 도서 메타데이터 및 파싱 본문 (*.json)
├── pdfs/                               # 원본 PDF 바이너리 (*.pdf)
├── notes/                              # 도서별 메모 (*.json)
└── state.json                          # 설정, 읽기 진행률, 하이라이트, 북마크, 폴더 상태
```

---

### 3. 모듈별 상세 설명

#### 서버 · 런처 · 빌드 설정
| 파일 | 역할 |
| --- | --- |
| `run-local.mjs` | CLI 옵션(`--port=`, `--no-open`, `--rebuild`)을 파싱해 `local-http-server.mjs`를 기동하고 기본 브라우저를 엽니다. |
| `local-http-server.mjs` | 무의존성 루프백 HTTP 서버(`127.0.0.1`)로 `dist/` 또는 `dist-standalone/` 정적 서빙과 `/api/local-storage/*`, `/api/ocr/*`, `/api/tts/*` 라우팅을 담당합니다. |
| `electron/main.mjs`, `paths.mjs`, `preload.cjs` | Electron 데스크톱 셸로 내장 HTTP 서버, 실행 형태별 데이터/`.env` 경로 분기, 창 크기/위치 복원, 한국어 네이티브 메뉴를 제공합니다. |
| `electron-builder.yml`, `scripts/generate-icon.mjs` | Windows NSIS 설치형 및 포터블 `.exe` 패키징 설정과 멀티사이즈 `.ico`/`.png`/`.svg` 아이콘 생성기입니다. |
| `local-storage-store.mjs` | `library-data/` 내부 `books/`, `pdfs/`, `notes/`, `state.json`의 원자적 읽기/쓰기 및 경로 검증을 수행하고 `/api/local-storage/*` REST API를 제공합니다. |
| `local-ocr-api.mjs` | `.env` 파싱, 이미지 페이로드 검증 후 사용자가 선택한 엔진(`gemini` 또는 `antigravity` CLI)으로 페이지 OCR 및 인쇄 목차 구조화를 실행합니다. |
| `local-tts-api.mjs` | `.env`의 `GEMINI_API_KEY`를 사용해 Gemini AI TTS 합성(`/api/tts/synthesize`)과 16비트 PCM→WAV 변환을 무의존성으로 처리합니다. |
| `server.ts` | Express 기반 개발(`Vite` 미들웨어) 및 프로덕션 서버로 `/api/ocr/status`, `/api/ocr/page`, `/api/ocr/toc` 엔드포인트를 제공합니다. |
| `start-windows.bat`, `start-mac-linux.command` | OS별 원클릭 실행 스크립트입니다. Node.js가 있으면 `run-local.mjs`를 실행하고, 없으면 `dist-standalone/ebook-reader.html` 오프라인 실행으로 폴백합니다. |
| `vite.config.ts`, `vite.config.standalone.ts` | 기본 번들 빌드 시 `pdfjs-dist`의 `cmaps`/`standard_fonts` 및 표지 에셋을 `dist/`에 복사하고, standalone 설정은 모든 자산을 단일 HTML 파일로 인라인 번들링합니다. |

#### UI 컴포넌트 (`src/App.tsx`, `src/components/`)
| 파일 | 역할 |
| --- | --- |
| `App.tsx` | 도서 목록, PDF 버퍼, 읽기 설정, 진행률, 하이라이트, 북마크, 폴더, 메모 상태를 총괄하며 앱 시작 시 로컬 폴더·브라우저 저장소 데이터를 병합/마이그레이션합니다. |
| `LibraryView.tsx` | 서재 메인 화면으로 필터·정렬, 폴더 CRUD, 드래그 앤 드롭 및 마키(영역 선택) 일괄 이동, 도서별 하이라이트·메모 모아보기, 로컬 폴더 저장을 제공합니다. |
| `ReaderView.tsx` | 전자책 리더 화면으로 정제 본문/원본 PDF 보기 전환, 상단 OCR 제어 바, 챕터·페이지 탐색, 검색·주석·읽어주기(TTS)·메모장·내보내기 기능을 통합합니다. |
| `ReaderTtsBar.tsx` | 하단 플로팅 미니 플레이어로 재생/일시정지·이전/다음 문장·배속·연속/현재 페이지 범위·OS/Gemini 엔진 및 목소리 선택을 제공합니다. |
| `PdfPageCanvas.tsx` | `pdfjs-dist`로 원본 PDF 페이지를 캔버스에 렌더링하고, 확대/축소, 워터마크 제거 필터, PDF 텍스트 선택 주석 및 검색 하이라이트를 처리합니다. |
| `AppearancePopover.tsx` | 4가지 테마(주간·종이·세피아·야간), 글꼴 3종, 글자 크기, 줄간격, 본문 폭, 정렬, 스크롤/페이지 보기 전환을 제공하는 설정 팝오버입니다. |
| `HighlightPopover.tsx` | 본문 또는 PDF 텍스트 선택 시 나타나 4색 하이라이트, 스타일(형광펜/밑줄/중요), 구절 메모, 텍스트 복사 및 삭제를 처리합니다. |
| `ReaderDrawer.tsx` | 목차(사용자 수동 추가·수정·들여쓰기 조정 포함), 북마크 목록, 하이라이트 모아보기를 탭으로 전환하는 사이드 드로어입니다. |
| `SearchDrawer.tsx` | 현재 도서 전체 본문을 검색(대소문자 구분 옵션)하고 선택한 검색 결과 위치로 바로 이동합니다. |
| `ReaderNotepadPopup.tsx` | 드래그 이동 및 8방향 크기 조절이 가능한 도서별 플로팅 리치 텍스트 메모장으로 서식·글자색·체크리스트·인용구·Markdown/TXT 내보내기를 지원합니다. |
| `TextExportPopover.tsx` | 현재 보고 있는 페이지(또는 챕터)와 전체 도서를 `.txt` 또는 `.md` 형식으로 미리보고 다운로드하는 팝오버입니다. |
| `ImportBookModal.tsx` | PDF·EPUB·TXT·MD 파일 다중 선택 및 폴더 드래그 앤 드롭 일괄 가져오기를 지원하며 대상 폴더 지정 및 자동 폴더 생성 옵션을 제공합니다. |
| `BackupRestoreModal.tsx` | PC 로컬 폴더 연결, 브라우저 전용 도서 일괄 로컬 저장, `.seojae.zip` 전체 백업 내보내기 및 병합/덮어쓰기 복원 UI를 제공합니다. |
| `BookCover.tsx` | 도서 표지 이미지를 표시하고 이미지가 없거나 로드 실패 시 도서 포맷·제목·저자를 담은 그라데이션 타이포그래피 표지를 렌더링합니다. |

#### 유틸리티 · 엔진 · 데이터 (`src/utils/`, `src/data/`, `src/types/`)
| 파일 | 역할 |
| --- | --- |
| `ebookParser.ts` | `JSZip`으로 EPUB OPF/NCX/XHTML을 파싱하고 TXT·Markdown 파일을 챕터·문단·목차 구조로 변환합니다. |
| `pdfParser.ts` | `pdfjs-dist` 워커·CMap·표준 폰트 경로를 환경(서버/`file://`)에 맞게 초기화하고 PDF 텍스트 및 목차를 추출합니다. |
| `pdfTextLayout.ts` | PDF 텍스트 조각의 좌표를 기반으로 줄/문단을 재구성하고 한글 띄어쓰기 보정, 스캔 페이지 판별, 인쇄 목차 파싱 및 수동 목차 편집을 수행합니다. |
| `pdfLayout.ts` | 원본 PDF 컨테이너 너비 기준 폭 맞춤 줌(`0.5x ~ 2.6x`)과 연속 스크롤 시 활성 캔버스 렌더 윈도우를 계산합니다. |
| `pdfWatermark.ts` | 대각선 회전 행렬·알파 투명도·키워드 패턴으로 PDF 텍스트 및 캔버스 래스터 워터마크 픽셀을 억제(`off`/`standard`/`strong`)합니다. |
| `pdfAnnotations.ts` | PDF 텍스트 스팬 정규화 좌표(`0..1`) 계산, 주석 클릭 히트 테스트, PDF 내 검색어 사각형 매칭 및 클립보드 복사를 담당합니다. |
| `pdfOcr.ts` | PDF 페이지를 전처리된 이미지로 렌더링해 선택한 엔진(`gemini` / `antigravity` / `local` Tesseract)으로 OCR 및 목차 추출을 실행합니다. |
| `geminiOcrHelper.ts` | OCR 이미지 Base64/MIME 검증, Gemini/CLI JSON 응답 파싱, 배치 OCR 대상 페이지 계산, 인쇄 목차와 PDF 페이지 오프셋 보정을 수행합니다. |
| `readerEngine.ts` | 챕터 기반 목차 생성, 뷰포트 기준 페이지네이션, 읽기 진행률·예상 독서 시간 계산, 본문 검색 및 하이라이트 구간 분할을 담당합니다. |
| `readerTts.ts`, `useReaderTts.ts` | TTS 문장 청킹, 연속/선택 재생 큐 생성, OS Web Speech API + Gemini AI TTS 프리페칭 재생 및 오류 복구를 담당합니다. |
| `bookNotepad.ts` | 플로팅 메모장 위치·크기 경계 계산, 허용 태그 기반 HTML 정제(sanitize), 글자/줄 수 통계 및 HTML→Markdown/텍스트 변환을 처리합니다. |
| `bookTextExport.ts` | 빈 페이지 플레이스홀더를 제외하고 현재 페이지 또는 전체 도서를 크로스플랫폼 안전 파일명의 `.txt`/`.md` 파일로 포맷·저장합니다. |
| `libraryOrganization.ts` | 폴더 생성·이름 변경·삭제, 도서 폴더 배정, 즐겨찾기 토글, 다중 드래그 ID 해석 및 마키 사각형 교차 판정을 수행합니다. |
| `storage.ts` | `localStorage`와 `IndexedDB`(`seojae_library_db`)에 설정·도서·PDF 블롭을 영구 저장하고 로컬 폴더 모드 활성 시 디스크 저장소와 동기화합니다. |
| `localFolderSync.ts` | `local-server`, `fs-access`(File System Access API), `browser-only` 3가지 저장소 모드를 추상화해 일관된 읽기/쓰기 인터페이스를 제공합니다. |
| `localSyncHelpers.ts` | 디스크와 브라우저 도서 컬렉션 병합, 브라우저 전용 도서 판별, 개별 도서 및 메모 JSON 아카이브 직렬화/파싱을 담당합니다. |
| `libraryBackup.ts` | `JSZip`을 이용해 전체 서재 데이터와 PDF 바이너리를 `.seojae.zip` 아카이브로 패킹하고 검증·병합 복원합니다. |
| `src/types/ebook.ts` | `Book`, `Chapter`, `TocEntry`, `Highlight`, `Bookmark`, `BookNote`, `ReaderSettings`, 테마/하이라이트 메타 상수 등 핵심 타입을 정의합니다. |
| `src/data/sampleBooks.ts`, `src/data/coverAssets.ts` | 기본 제공 큐레이션 도서 5종(윤동주, 김유정, 이효석, 생텍쥐페리, 건축 산문) 데이터와 정적 번들 표지 에셋을 매핑합니다. |

---

## 로컬 API 개요

`run-local.mjs` 실행 시 브라우저 프론트엔드와 통신하는 로컬 전용(`127.0.0.1`) 엔드포인트입니다. (`server.ts`는 `/api/ocr/*` 엔드포인트를 제공합니다.)

| 엔드포인트 | 메서드 | 설명 |
| --- | --- | --- |
| `/api/local-storage/status` | `GET` | 로컬 디스크 저장소 상태 및 도서·PDF·메모 개수 조회 |
| `/api/local-storage/state` | `GET`, `PUT` | 설정·진행률·하이라이트·북마크·폴더 상태 읽기/저장 |
| `/api/local-storage/books` | `GET` | 저장된 도서 목록 조회 |
| `/api/local-storage/books/:id` | `PUT`, `DELETE` | 개별 도서 저장/삭제 |
| `/api/local-storage/books/replace` | `POST` | 도서 목록 전체 동기화 및 미사용 PDF 정리 |
| `/api/local-storage/notes` | `GET` | 저장된 메모 목록 조회 |
| `/api/local-storage/notes/:id` | `PUT`, `DELETE` | 개별 메모 저장/삭제 |
| `/api/local-storage/notes/replace` | `POST` | 메모 목록 전체 동기화 |
| `/api/local-storage/pdfs` | `GET` | 저장된 PDF ID 목록 조회 |
| `/api/local-storage/pdfs/:id` | `GET`, `PUT` | 원본 PDF 바이너리 조회/저장 |
| `/api/ocr/status` | `GET` | Gemini API 및 Antigravity CLI 사용 가능 여부 확인 |
| `/api/ocr/page` | `POST` | 단일 페이지 이미지 OCR 실행 (`gemini` / `antigravity`) |
| `/api/ocr/toc` | `POST` | 인쇄 목차 이미지 구조화 추출 (`gemini` / `antigravity`) |
| `/api/tts/status` | `GET` | Gemini AI TTS 사용 가능 여부, 모델 및 목소리 목록 조회 |
| `/api/tts/synthesize` | `POST` | 선택 텍스트를 Gemini AI 음성(WAV)으로 합성 |
