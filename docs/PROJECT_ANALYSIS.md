# 서재 — E-Book 리더 프로젝트 기술 분석 보고서

이 문서는 **서재 — E-Book 리더(`seojae-ebook-reader`)**의 전체 아키텍처, 계층별 모듈 구조, 핵심 데이터 흐름, 의존성 풋프린트, 테스트 현황 및 Windows 데스크톱(Electron) 패키징 설계 결정을 정리한 기술 분석 문서입니다.

---

## 1. 프로젝트 개요 및 정량 현황

- **프로젝트명**: `seojae-ebook-reader` (표시명: `서재 — E-Book 리더`)
- **목적**: 외부 서버 의존 없이 로컬 PC에서 전자책(PDF · EPUB · TXT · Markdown)을 읽고, 하이라이트·밑줄·중요 표시, 도서별 리치 텍스트 메모장, PDF 워터마크 제거, 스캔 PDF OCR 및 AI 목차 추출, `.seojae.zip` 전체 백업까지 완결형으로 제공하는 로컬 우선 전자책 리더
- **지원 실행 모드 (4종)**:
  1. **Electron 데스크톱 앱 (`electron/main.mjs`)**: Windows 설치형(`NSIS`) 및 포터블(`.exe`) 독립 실행 창
  2. **로컬 단독 HTTP 서버 (`run-local.mjs`)**: 무의존성 Node.js 로컬 서버(`127.0.0.1:4173`) + 기본 브라우저 자동 실행
  3. **개발/Express 서버 (`server.ts`)**: `Vite` 미들웨어 기반 개발 모드(`PORT=3000`) 및 프로덕션 서버
  4. **단일 오프라인 HTML (`dist-standalone/ebook-reader.html`)**: `vite.config.standalone.ts`로 JS·CSS·표지·PDF 워커를 단일 HTML에 인라인 번들링

### 코드베이스 구성 규모 (검증 시점 기준)

| 계층 | 주요 위치 | 구성 파일 수 | 핵심 역할 |
| --- | --- | --- | --- |
| **UI 컴포넌트** | `src/App.tsx`, `src/components/` | 14개 | 서재, 리더, PDF 캔버스, TTS 플레이어, 팝오버/드로어/모달, 플로팅 메모장 |
| **도메인·유틸리티 엔진** | `src/utils/` | 18개 구현 + 14개 테스트 | 파싱, 레이아웃, 워터마크 필터, OCR/TTS 조율, 저장소/백업 |
| **데이터·타입 정의** | `src/types/`, `src/data/` | 3개 | 핵심 모델(`ebook.ts`), 샘플 도서 5종, 정적 표지 매핑 |
| **로컬 런타임·데스크톱 셸** | 루트 `.mjs`/`.ts`, `electron/` | 9개 구현 + 3개 테스트 | HTTP 서버, 디스크 저장소, OCR/TTS API, Electron 메인/프리로드/경로 |
| **빌드·패키징 스크립트** | `vite.config*.ts`, `electron-builder.yml`, `scripts/` | 5개 | Vite 번들링, 아이콘 생성, 테스트 러너, Windows 패키징 설정 |

---

## 2. 전체 아키텍처 및 데이터 흐름

프로젝트는 **UI 레이어**, **순수 도메인/엔진 레이어**, **로컬 HTTP/Electron 런타임 레이어**, **영구 저장소·AI 엔진 레이어**의 4단 구조로 분리되어 있습니다.

```mermaid
flowchart TD
    subgraph UI["UI 레이어 (React 19 + Tailwind CSS 4)"]
        App["src/App.tsx<br/>전역 상태 및 저장소 동기화"]
        Lib["LibraryView.tsx<br/>폴더·필터·정렬·드래그/마키 이동"]
        Reader["ReaderView.tsx<br/>정제 본문/원본 PDF·OCR 바·검색"]
        PdfCanvas["PdfPageCanvas.tsx<br/>캔버스 렌더링·워터마크 억제·주석"]
        Notepad["ReaderNotepadPopup.tsx<br/>도서별 플로팅 리치 텍스트 메모장"]
        Modals["ImportBookModal / BackupRestoreModal / Drawers"]
    end

    subgraph Domain["도메인 · 유틸리티 엔진 레이어 (src/utils/)"]
        Parsers["ebookParser.ts / pdfParser.ts<br/>pdfTextLayout.ts / pdfWatermark.ts"]
        Engine["readerEngine.ts / pdfLayout.ts<br/>pdfAnnotations.ts / bookNotepad.ts<br/>bookTextExport.ts / libraryOrganization.ts"]
        OcrFlow["pdfOcr.ts / geminiOcrHelper.ts"]
        Sync["storage.ts / localFolderSync.ts<br/>localSyncHelpers.ts / libraryBackup.ts"]
    end

    subgraph Runtime["로컬 런타임 레이어"]
        Electron["electron/main.mjs + paths.mjs<br/>단일 인스턴스·창 상태·메뉴"]
        HttpSrv["local-http-server.mjs<br/>127.0.0.1 정적 서빙 + API 라우팅"]
        CliRun["run-local.mjs / server.ts"]
        DiskStore["local-storage-store.mjs<br/>원자적 파일 저장"]
        OcrApi["local-ocr-api.mjs<br/>.env 파싱 + 프로바이더 호출"]
    end

    subgraph PersistenceAndAI["영구 저장소 & OCR 엔진"]
        Disk[("library-data/<br/>books/ pdfs/ notes/ state.json")]
        BrowserDB[("IndexedDB (seojae_library_db)<br/>+ localStorage / File System Access")]
        AI["Gemini API (gemini-3.5-flash-lite)<br/>Antigravity CLI (agy)<br/>Tesseract.js (브라우저 로컬)"]
    end

    App --> Lib
    App --> Reader
    App --> Modals
    Reader --> PdfCanvas
    Reader --> Notepad

    UI --> Parsers
    UI --> Engine
    UI --> OcrFlow
    App --> Sync

    Sync -->|"local-server 모드 (/api/local-storage/*)"| HttpSrv
    Sync -->|"fs-access / browser-only 모드"| BrowserDB
    OcrFlow -->|"gemini / antigravity (/api/ocr/*)"| HttpSrv
    OcrFlow -->|"local 모드 (브라우저 WASM)"| AI

    Electron --> HttpSrv
    CliRun --> HttpSrv
    HttpSrv --> DiskStore --> Disk
    HttpSrv --> OcrApi --> AI
```

---

## 3. 계층별 핵심 모듈 분석

### 3.1 UI 레이어 (`src/App.tsx`, `src/components/`)

- **전역 상태 조율 (`src/App.tsx`, 1,222줄)**:
  - 도서 목록(`importedBooks` + `SAMPLE_BOOKS`), PDF 바이너리(`pdfBufferMap`), 읽기 설정(`settings`), 진행률(`progressMap`), 하이라이트(`highlights`), 북마크(`bookmarks`), 즐겨찾기, 폴더 매핑, 도서 제목/목차 오버라이드, 도서별 메모(`bookNotes`)를 총괄합니다.
  - 앱 초기화 시 `probeLocalServerStorage()`로 `/api/local-storage/status`를 탐지해 로컬 서버 모드가 활성화되면 디스크 데이터와 브라우저 저장소 데이터를 병합(`mergeBookCollections`, `mergeBookNotes`)합니다.
- **대형 핵심 화면 컴포넌트**:
  - `LibraryView.tsx` (2,107줄): 서재 메인 화면. 상태 필터(`all`, `favorites`, `reading`, `completed`, `highlights`), 정렬(`recent`, `title`, `progress`), 폴더 CRUD, 드래그 앤 드롭 및 마키(영역 드래그) 다중 선택 이동, 하이라이트·메모 통합 뷰, 로컬 저장 관리를 처리합니다.
  - `ReaderView.tsx` (1,989줄): 정제 본문(스크롤/페이지 넘김)과 원본 PDF 뷰어 간 전환, 상단 OCR 제어 바(엔진 선택·진행률·중단/재개), 목차·검색·외형 설정·텍스트 내보내기·플로팅 메모장을 통합합니다.
  - `ReaderNotepadPopup.tsx` (1,353줄): 드래그 이동 및 8방향 리사이즈가 가능한 도서별 리치 텍스트 메모장(HTML 정제, 서식, 글자색, 체크리스트, 인용구, Markdown/TXT 복사·내보내기).
  - `PdfPageCanvas.tsx` (1,189줄): `pdfjs-dist` 기반 원본 PDF 캔버스 렌더링, 폭 맞춤 줌(`0.5x ~ 2.6x`), 워터마크 제거 필터 적용, 텍스트 스팬 기반 드래그 주석 및 검색어 사각형 오버레이를 담당합니다.
- **보조 팝오버·드로어·모달**:
  - `AppearancePopover.tsx`, `HighlightPopover.tsx`, `ReaderDrawer.tsx`(수동 목차 편집 포함), `SearchDrawer.tsx`, `TextExportPopover.tsx`, `ImportBookModal.tsx`(단일·다중·폴더 드롭 가져오기), `BackupRestoreModal.tsx`(PC 폴더 연결 및 `.seojae.zip` 백업/복원), `BookCover.tsx`.

### 3.2 문서 파싱 · PDF 렌더링 · 워터마크 제거 파이프라인 (`src/utils/`)

1. **비PDF 전자책 파싱 (`ebookParser.ts`)**:
   - `JSZip`을 이용해 EPUB의 `container.xml`, OPF 메타데이터/spine, NCX 및 EPUB3 Nav 목차를 파싱합니다.
   - `extractParagraphsFromXhtml`은 `DOMParser`에 의존하지 않는 정규식 기반 추출기여서 Node.js 단위 테스트 환경에서도 동일하게 동작합니다.
   - TXT(한국어 장/절 패턴 자동 분할) 및 Markdown(`#` 제목, `##` 장, `###` 절, 인용구) 파서를 포함합니다.
2. **PDF 초기화 및 텍스트 재구성 (`pdfParser.ts`, `pdfTextLayout.ts`)**:
   - `pdfjs-dist`의 워커(`?url` 인라인/청크 대응)와 `cmaps`/`standard_fonts` 경로를 실행 환경(`http(s):` vs `file:`)에 맞춰 자동 설정합니다. (`file://` 실행 시 CORS 오류 방지를 위해 상대 fetch를 생략하고 시스템 폰트 폴백을 사용합니다.)
   - `pdfTextLayout.ts`는 텍스트 조각 좌표를 기반으로 2단 칼럼 읽기 순서 분리(`splitFragmentsIntoReadingColumns`), 줄 간격 기반 문단 병합, 한글 자간/음절 띄어쓰기 복원, 스캔 페이지 비율 판별, 인쇄 목차 파싱을 수행합니다.
3. **워터마크 제거 (`pdfWatermark.ts`)**:
   - `off` / `standard` / `strong` 3단계 지원.
   - **텍스트/벡터 계층**: 회전 행렬 각도 판정(`isDiagonalMatrix`, 8°~82° 대각선), 알파 투명도, 반복 ID/키워드(`WATERMARK_KEYWORD_REGEX`), 다중 페이지 반복 스탬프 패턴을 탐지해 텍스트 추출 및 캔버스 오퍼레이션(`shouldSuppressCanvasTextOp`, `shouldSuppressCanvasGraphicOp`)을 억제합니다.
   - **래스터 계층**: `cleanRasterWatermarkPixels`가 2D 잉크-헤일로(ink-halo) 보호 로직을 사용해 본문 안티에일리어싱 글자 외곽선과 얇은 회색 영문 텍스트를 보존하면서 배경에 구워진 연회색/파스텔 워터마크만 제거합니다.
4. **PDF 주석 및 레이아웃 (`pdfAnnotations.ts`, `pdfLayout.ts`)**:
   - 선택된 텍스트 스팬을 정규화 좌표(`0..1`)로 저장해 줌 배율 변화에도 정확히 히트 테스트 및 오버레이를 유지합니다.

### 3.3 3-엔진 OCR 및 AI 목차 추출 아키텍처

- **`src/utils/pdfOcr.ts` & `src/utils/geminiOcrHelper.ts`**:
  - 스캔된 PDF 페이지를 전처리(`preprocessOcrImageData`: 워터마크·색지 백색화, 초록색 제목 대비 강화)한 뒤, 사용자가 상단 OCR 바에서 **명시적으로 선택한 엔진**으로 처리합니다. (한 엔진이 실패해도 다른 엔진으로 임의 폴백하지 않는 엄격한 선택 원칙 적용)
  - **Gemini API (`gemini`)**: 서버(`/api/ocr/page`, `/api/ocr/toc`)가 `gemini-3.5-flash-lite` 비전 모델과 JSON 스키마 강제 출력으로 본문 문단 및 계층형 목차(로마 숫자 서문/PART 헤더/아라비아 페이지 오프셋 자동 보정)를 추출합니다.
  - **Antigravity CLI (`antigravity`)**: 로컬에 설치된 `agy` CLI를 `-p=<prompt>` + 작업 임시 폴더 이미지 첨부 방식으로 호출합니다.
  - **로컬 오프라인 OCR (`local`)**: `tesseract.js`를 브라우저에서 직접 실행(`kor+eng` / `kor` / `eng`)하며, 단어 바운딩 박스 간 실제 픽셀 간격을 분석해 한글 띄어쓰기를 기하학적으로 보정(`buildOcrPageContentFromBlocks`)합니다.
- **서버 측 구현 (`local-ocr-api.mjs` vs `server.ts`)**:
  - `local-ocr-api.mjs`는 `@google/genai` SDK가 설치되어 있으면 SDK를 사용하고, 미설치 환경에서도 Node 내장 `fetch`로 Gemini REST API를 직접 호출할 수 있어 **무의존성 로컬 런타임**을 보장합니다.
  - `.env` 파싱 시 UTF-8 BOM, UTF-16LE BOM(Windows 메모장 저장 대응), 따옴표/`export` 접두사, 인라인 주석, `.env.txt` 오타 감지까지 처리합니다.

### 3.4 3-모드 영구 저장소 · 동기화 · 백업

| 저장 모드 | 활성화 조건 | 저장 위치 | 특징 |
| --- | --- | --- | --- |
| **`local-server`** | Electron 데스크톱 앱 또는 `run-local.mjs` 실행 시 (`/api/local-storage/status` 응답 확인) | `library-data/` (`books/`, `pdfs/`, `notes/`, `state.json`) | 원자적 임시파일+rename 쓰기(`writeFileAtomic`), 경로 탈출 차단(`sanitizeStorageId`, `resolveInside`), 미사용 PDF 자동 정리 |
| **`fs-access`** | Chrome/Edge에서 사용자가 PC 폴더 직접 연결 | 사용자가 선택한 로컬 디렉터리 | File System Access API 기반 실시간 디스크 동기화 |
| **`browser-only`** | 정적 호스팅 또는 `file://` 단일 HTML 단독 실행 | `localStorage`(`seojae_*_v1`) + `IndexedDB`(`seojae_library_db`) | 서버 없이 동작, `BackupRestoreModal`에서 `.seojae.zip` 내보내기/가져오기 지원 |

---

## 4. 의존성 및 런타임 풋프린트 분석

- **프론트엔드 빌드 시점 의존성 (`vite build` 시 `dist/`에 번들링됨)**:
  - `react`, `react-dom`, `lucide-react`, `motion`, `pdfjs-dist`, `jszip`, `tesseract.js`, `@tailwindcss/vite`, `@vitejs/plugin-react`
  - **중요**: 이 패키지들은 빌드 결과물 `dist/` 안에 번들링되므로, 패키징된 Electron 앱 런타임에 `node_modules/`로 포함될 필요가 없습니다.
- **개발 서버 전용 의존성 (`server.ts`)**:
  - `express`, `dotenv`, `tsx`, `@google/genai` (`npm run dev` / `npm start` 전용)
- **로컬 및 데스크톱 런타임 (`local-http-server.mjs`, `local-storage-store.mjs`, `local-ocr-api.mjs`, `local-tts-api.mjs`, `electron/main.mjs`)**:
  - **외부 npm 의존성 0개** (Node.js 표준 라이브러리 `node:fs`, `node:http`, `node:path`, `node:child_process`, `node:os` + `electron` 내장 모듈만 사용).
  - 이 구조 덕분에 `electron-builder` 패키징 시 `!node_modules/**/*` 제외 규칙을 안전하게 적용할 수 있으며, `app.asar` 크기를 **15MB 내외**로 초경량 유지할 수 있습니다. *(단, `package.json`의 `dependencies`에 빌드 도구들이 포함되어 있어, 제외 규칙 없이 패키징할 경우 수백 MB의 불필요한 모듈이 포함되므로 `electron-builder.yml`의 명시적 화이트리스트 구성이 필수적입니다.)*

### 4.1 하이브리드 TTS(음성 낭독) 서브시스템

- **구현 모듈**: `src/utils/readerTts.ts` (순수 큐/청킹), `src/utils/useReaderTts.ts` (재생 훅), `src/components/ReaderTtsBar.tsx` (하단 미니 플레이어), `local-tts-api.mjs` (`/api/tts/status`, `/api/tts/synthesize`).
- **2-엔진 하이브리드 구조**:
  - **OS/브라우저 내장 음성 (`browser`)**: `window.speechSynthesis` 기반 무비용 오프라인 재생. 문장 경계 `<= 340`자 청킹 및 `sessionIdRef` 가드로 Chromium 장문 정지·취소 이벤트 레이스를 방지합니다.
  - **Gemini AI 음성 (`gemini`)**: `.env`에 `GEMINI_API_KEY`가 있을 때 선택 가능하며 `gemini-2.5-flash-preview-tts` REST 호출로 받은 16비트 PCM 응답을 44바이트 WAV로 변환(`pcm16LeToWavBuffer`)해 재생합니다. 다음 청크 1개를 사전 합성(prefetch)하고, 오류 시 임의 폴백 대신 명시적 안내와 `OS 음성으로 전환해 이어 듣기` 버튼을 제공합니다.
- **드래그 읽기 및 연속 낭독**: `ReaderView`에서 여러 문단에 걸친 드래그 선택까지 지원하도록 확장해 `HighlightPopover`에서 `선택 읽기` / `여기서부터`를 실행할 수 있고, 상단 `읽어주기` 버튼으로 현재 페이지·장부터 책 끝까지 자동 페이지/챕터 넘김과 문단 강조·스크롤을 수행합니다.

---

## 5. 테스트 현황 및 품질 점검

- **타입 체크 (`npm run lint`)**: `tsc --noEmit` 통과 (오류 0건)
- **단위 테스트 (`npm test` -> `scripts/run-tests.mjs`)**: 총 **17개 테스트 스위트 (83개 테스트 케이스)** 전수 통과
  - **Node 런타임 테스트 (3개 스위트, 12개 케이스)**:
    - `local-ocr-api.test.mjs`: `.env` 파싱, BOM/오타 감지, CLI 인자 조립, 명시적 프로바이더 선택 검증
    - `local-tts-api.test.mjs`: PCM→WAV 헤더 생성, 페이로드 검증, `/api/tts/status`·`/api/tts/synthesize` 검증
    - `electron/paths.test.mjs`: 개발/설치/포터블/`SEOJAE_DATA_DIR` 경로 분기 및 창 상태 저장·클램핑 검증
  - **TypeScript 유틸리티 테스트 (14개 스위트, 71개 케이스)**:
    - `bookNotepad.test.ts`, `bookTextExport.test.ts`, `ebookParser.test.ts`, `geminiOcrHelper.test.ts`, `libraryBackup.test.ts`, `libraryOrganization.test.ts`, `localStorageStore.test.ts`, `localSyncHelpers.test.ts`, `pdfAnnotations.test.ts`, `pdfLayout.test.ts`, `pdfTextLayout.test.ts`, `pdfWatermark.test.ts`, `readerEngine.test.ts`, `readerTts.test.ts`
- **Windows 환경 테스트 호환성 개선 사항**:
  - 기존 `local-ocr-api.test.mjs`는 shebang(`#!node`) 기반 `.mjs` 파일을 직접 실행해 Windows에서 `502` 오류가 발생했으나, Windows 실행 환경에서는 `.cmd` 래퍼를 생성해 호출하도록 보완해 크로스플랫폼 테스트 안정성을 확보했습니다.
  - 기존 `npm test`용 `src/utils/*.test.ts` 글롭은 PowerShell/cmd에서 확장되지 않는 문제가 있어 `scripts/run-tests.mjs`로 통합했습니다.

---

## 6. 데스크톱 패키징 적합성 감사 및 설계 결정

### 6.1 패키징 방식 비교 및 선정 근거

| 방식 | 장점 | 단점 / 제약 | 결론 |
| --- | --- | --- | --- |
| **Electron + 내장 로컬 HTTP 서버** | 기존 `local-storage-store.mjs` / `local-ocr-api.mjs` 100% 재사용, PDF CMap·워커 완벽 호환, 설치형(`.exe`) + 포터블(`.exe`) 동시 지원 | Chromium 런타임 포함으로 배포 크기 약 80~110MB | **채택** |
| **Tauri (Rust + WebView2)** | 초경량 바이너리 | 기존 Node 기반 디스크 저장소·OCR API·`agy` CLI 래퍼를 Rust 또는 Node 사이드카로 이중 구현 필요 | 미채택 |
| **Node SEA / ZIP 번들** | 기존 브라우저 UX 유지 | 독립 앱 창·앱 메뉴·아이콘·설치 마법사 부재, 브라우저 환경 의존 | 보조 수단(`run-local.mjs`)으로 유지 |

### 6.2 패키징 과정의 주요 리스크 및 해결 설계

1. **Program Files 읽기 전용 경로 문제 (`installed` vs `portable`)**:
   - **원인**: Windows 설치형 앱이 기본 `Program Files` 등에 설치되면 앱 폴더에 `library-data/`나 `.env`를 쓸 수 없습니다.
   - **해결**: `electron/paths.mjs`의 `resolveElectronRuntimePaths`로 실행 형태를 자동 분기합니다.
     - 포터블(`PORTABLE_EXECUTABLE_DIR`): 실행 파일(`.exe`) 옆 폴더
     - 설치형(`app.isPackaged`): `%APPDATA%\seojae-ebook-reader` (`app.getPath('userData')`)
     - 개발 모드: 프로젝트 루트
     - 최우선 재정의: `SEOJAE_DATA_DIR` 환경 변수
2. **오리진(`localStorage`/`IndexedDB`) 일관성 유지**:
   - **원인**: 내장 HTTP 서버 포트가 매번 바뀌면 브라우저 저장소 오리진이 달라집니다.
   - **해결**: `listenOnLoopback`이 고정 선호 포트 `4173`을 우선 바인딩(충돌 시 순차 탐색)하며, 주 데이터는 오리진과 무관한 `library-data/` 디스크에 영구 저장됩니다.
3. **한글 경로/제품명과 Windows 빌드 도구 호환성**:
   - **해결**: 내부 `name`/`productName`/`userData` 폴더는 ASCII(`seojae-ebook-reader`, `SeoJae`)로 유지해 경로 인코딩 이슈를 예방하고, 창 제목·바로가기 이름(`서재`)·설치 제거 표시명(`서재 — E-Book 리더`)·네이티브 메뉴는 한국어로 제공합니다.
4. **Electron 보안 및 정적 파일 경로 탈출 방어**:
   - `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` 적용 및 `preload.cjs`에서 최소 플래그만 노출.
   - `will-navigate` 및 `setWindowOpenHandler`로 로컬 서버 외부 URL은 기본 브라우저로 안전하게 위임.
   - `local-http-server.mjs`에서 `path.sep` 경계 검사로 경로 탈출을 차단합니다.
5. **완전 오프라인 환경에서의 폰트·Tesseract 유의사항**:
   - **웹폰트(`index.html`)**: Google Fonts(`Gowun Batang`, `Gowun Dodum`, `Noto Serif KR` 등)는 온라인 시 로드되며 오프라인에서는 시스템 기본 폰트(`Malgun Gothic`, `Batang` 등)로 자연 폴백됩니다.
   - **로컬 OCR(`tesseract.js`)**: 기본 설정은 최초 OCR 실행 시 언어 데이터(`kor`, `eng`)를 원격에서 받아 IndexedDB에 캐시합니다. 완전 에어갭 PC에서 사용해야 한다면 추후 `langPath`를 로컬 번들 경로로 지정하는 확장을 추가할 수 있습니다.
