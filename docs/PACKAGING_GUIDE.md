# 서재 — E-Book 리더 데스크톱 패키징 가이드

이 문서는 **서재 — E-Book 리더**를 Windows용 **Electron 데스크톱 앱(NSIS 설치형 `.exe` 및 포터블 `.exe`)**으로 개발·빌드·검증·배포하는 절차를 안내합니다.

---

## 1. 패키징 아키텍처 요약

데스크톱 앱은 프론트엔드(`dist/`)를 다시 작성하지 않고, 기존 무의존성 로컬 HTTP 서버를 Electron 메인 프로세스에 내장해 실행합니다.

| 파일 | 역할 |
| --- | --- |
| `electron/main.mjs` | Electron 메인 프로세스. 단일 인스턴스 잠금, `127.0.0.1:4173` 내장 서버 기동, 창 크기/위치 복원, 한국어 네이티브 메뉴, 외부 링크 보안 가드, `--smoke-test` 지원 |
| `electron/paths.mjs` | 실행 모드(`development` / `installed` / `portable`)별 `library-data/`, `.env`, `window-state.json` 경로 계산 및 창 상태 원자적 저장 |
| `electron/preload.cjs` | 샌드박스 환경에서 `window.seojaeDesktop` 플래그(`isElectron`, `platform`)만 노출하는 최소 프리로드 스크립트 |
| `local-http-server.mjs` | `run-local.mjs`와 `electron/main.mjs`가 공유하는 무의존성 HTTP 서버 (`dist/` 정적 서빙, `/api/local-storage/*`, `/api/ocr/*`, `/api/tts/*`) |
| `local-tts-api.mjs` | `.env`의 `GEMINI_API_KEY` 기반 Gemini AI TTS 합성 및 PCM→WAV 변환 엔드포인트 |
| `electron-builder.yml` | Windows x64 `nsis` + `portable` 타깃 및 초경량 `app.asar` 화이트리스트 번들 설정 |
| `scripts/generate-icon.mjs` | `build/icon.svg`, `build/icon.png` (512x512), `build/icon.ico` (16~256 멀티사이즈) 생성기 |

---

## 2. 사전 요구 사항 및 초기 설치

- **Node.js** LTS (권장 v20 이상)
- **Windows 10 / 11 (x64)** (현재 `electron-builder.yml` 기본 타깃은 Windows `x64`)

최초 1회 의존성을 설치합니다. (`vite@8`의 선택적 `esbuild` peer dependency 충돌을 피하기 위해 `--legacy-peer-deps` 사용을 권장합니다.)

```bash
npm install --legacy-peer-deps
```

---

## 3. 실행 및 패키징 명령어

| 명령어 | 설명 | 결과물 |
| --- | --- | --- |
| `npm run electron:dev` | Vite 프로덕션 빌드 후 Electron 데스크톱 창으로 즉시 실행 | - |
| `npm run icon:generate` | SVG/PNG/ICO 앱 아이콘 재생성 | `build/icon.svg`, `build/icon.png`, `build/icon.ico` |
| `npm run pack:win` | 설치 프로그램 없이 Windows 실행 디렉터리만 생성(빠른 검증용) | `release/win-unpacked/SeoJae.exe` |
| `npm run dist:win` | Vite 빌드 + Windows NSIS 설치형 & 포터블 일괄 패키징 | `release/SeoJae-1.0.0-x64-Setup.exe`<br>`release/SeoJae-1.0.0-x64-Portable.exe` |
| `npm run dist:win:nsis` | Windows NSIS 설치형(`.exe`)만 빌드 | `release/SeoJae-1.0.0-x64-Setup.exe` |
| `npm run dist:win:portable` | Windows 포터블(`.exe`)만 빌드 | `release/SeoJae-1.0.0-x64-Portable.exe` |
| `npm run clean` | 빌드 및 패키징 산출물 일괄 삭제 | `dist/`, `dist-standalone/`, `release/` 제거 |

---

## 4. 서재 데이터(`library-data`) 및 `.env` 경로 정책

패키징된 앱에서는 설치 폴더 쓰기 권한 문제(예: `Program Files`)를 피하기 위해 실행 형태별로 데이터와 `.env` 경로를 자동 분기합니다.

| 실행 모드 | 판별 조건 | `library-data/` 저장 위치 | `.env` 탐색 폴더 (`envDir`) | `window-state.json` |
| --- | --- | --- | --- | --- |
| **포터블 (`.exe`)** | `PORTABLE_EXECUTABLE_DIR` 환경 변수 존재 | `<포터블.exe 폴더>\library-data` | `<포터블.exe 폴더>` | `<포터블.exe 폴더>\window-state.json` |
| **설치형 (NSIS)** | `app.isPackaged === true` (비포터블) | `%APPDATA%\seojae-ebook-reader\library-data` | `%APPDATA%\seojae-ebook-reader` | `%APPDATA%\seojae-ebook-reader\window-state.json` |
| **개발 / 로컬 서버** | 비패키징(`electron:dev`, `npm run local`) | `<프로젝트 루트>\library-data` | `<프로젝트 루트>` | `<프로젝트 루트>\window-state.json` |
| **사용자 지정** | `SEOJAE_DATA_DIR` 환경 변수 설정 시 | `SEOJAE_DATA_DIR` 절대 경로 | 위 실행 모드 기준 유지 | 위 실행 모드 기준 유지 |

### 패키징 앱에서 AI OCR(`.env`) 설정하기
1. 앱 상단 메뉴에서 **`파일 > .env 설정 폴더 열기`**를 클릭합니다.
2. 열린 폴더에 `.env` 파일을 만들고 필요한 키를 입력합니다.
   ```env
   GEMINI_API_KEY=발급받은_Gemini_API_키
   # GEMINI_TTS_MODEL=gemini-2.5-flash-preview-tts
   # ANTIGRAVITY_CLI_PATH=C:\Users\사용자\AppData\Local\Programs\Antigravity\bin\agy.cmd
   # ANTIGRAVITY_MODEL=gemini-3.1-pro
   ```
3. *(참고)* API 키를 저장할 때 파일명이 `.env.txt`가 되지 않도록 주의하세요. `.env` 파일을 저장하면 다음 OCR 요청부터 즉시 반영됩니다.
4. 현재 적용된 데이터/설정 경로와 OCR 엔진 인식 상태는 **`도움말 > 서재 정보`**에서 확인할 수 있습니다.

---

## 5. 빌드 검증 절차

패키징 전후로 아래 순서대로 검증합니다.

### 1) 정적 검사 & 전체 단위 테스트 & 빌드
```bash
npm run lint
npm test
npm run dist:win
```

### 2) 자동 스모크 테스트 (`--smoke-test`)
패키징된 실행 파일이 내장 HTTP 서버, `app.asar` 내부 `dist/` 번들, `/api/local-storage/status` 및 `/api/tts/status` 엔드포인트를 정상적으로 기동하는지 헤드리스 형태로 즉시 검증할 수 있습니다.

```powershell
.\release\win-unpacked\SeoJae.exe --smoke-test
```
정상 동작 시 `ELECTRON_SMOKE_OK { ... }` JSON 로그와 함께 종료 코드 `0`을 반환합니다.

### 3) 수동 기능 점검 체크리스트
- `SeoJae-1.0.0-x64-Portable.exe` 실행 시 옆 폴더에 `library-data/` 및 `window-state.json` 생성 확인
- PDF 도서 열기, 워터마크 제거 필터(`standard`), 텍스트 선택 하이라이트 정상 동작 확인
- 본문/PDF 텍스트 드래그 후 `읽기` 버튼 및 상단 `읽어주기` 연속 낭독(OS 음성 / Gemini AI 음성) 동작 확인
- `파일 > 서재 데이터 폴더 열기` 및 `파일 > .env 설정 폴더 열기` 동작 확인
- 창 크기/위치 변경 후 재실행 시 복원 확인

---

## 6. 커스터마이징 및 확장 가이드

### 앱 버전 및 메타데이터 변경
- `package.json`의 `version` 값을 수정하면 `electron-builder.yml`의 `SeoJae-${version}-${arch}-Setup.exe` / `Portable.exe` 파일명에 자동 반영됩니다.

### 앱 아이콘 교체
- `scripts/generate-icon.mjs`의 디자인을 수정하고 `npm run icon:generate`를 실행하거나, `build/icon.ico` (Windows) 및 `build/icon.png` (512x512 이상)를 직접 교체합니다.

### Windows 코드 서명 및 SmartScreen 안내
- 현재 기본 설정은 **미서명(unsigned) 배포** 기준입니다. 외부 배포 시 Windows Defender SmartScreen 경고가 표시될 수 있으므로, 사내/대외 배포 시 코드 서명 인증서(`.pfx`)와 `CSC_LINK`, `CSC_KEY_PASSWORD` 환경 변수를 연동해 서명 빌드를 구성하는 것을 권장합니다.

### macOS / Linux 타깃 확장
- `electron-builder.yml` 하단에 주석 처리된 `mac` (`dmg`, `zip`) 및 `linux` (`AppImage`, `deb`) 블록을 활성화한 뒤 해당 OS(또는 CI 러너)에서 `electron-builder --mac` / `--linux`를 실행하세요.

---

## 7. 트러블슈팅

| 증상 | 원인 | 해결 방법 |
| --- | --- | --- |
| `electron-builder` 빌드 중 `Cannot create symbolic link` (`winCodeSign`) 오류 | Windows 개발자 모드가 꺼져 있고 관리자 권한이 없을 때 macOS 심볼릭 링크 압축 해제 실패 | Windows **개발자 모드** 활성화, 관리자 권한 터미널에서 실행, 또는 `electron-builder.yml`의 `win` 아래에 `signAndEditExecutable: false` 임시 지정(아이콘 리소스 편집 생략) |
| `npm install` 시 `ERESOLVE` 피어 의존성 충돌 | `vite@8`의 `peerOptional esbuild` 버전 범위와 `package.json`의 `esbuild` 버전 차이 | `npm install --legacy-peer-deps`로 설치 |
| `4173` 포트가 이미 사용 중일 때 | `run-local.mjs` 등 다른 로컬 인스턴스가 `4173` 사용 중 | `listenOnLoopback`이 `4173`부터 최대 25개 포트를 자동 순차 탐색해 정상 기동함 |
| AI OCR이 "미설정"으로 표시될 때 | `.env` 파일이 잘못된 폴더에 있거나 `.env.txt`로 저장됨 | 앱 메뉴 **`파일 > .env 설정 폴더 열기`**로 정확한 폴더를 열고 파일명이 정확히 `.env`인지 확인 |
| 완전 오프라인 PC에서 로컬 OCR(Tesseract) 최초 실행 실패 | `tesseract.js` 언어팩(`kor`, `eng`)이 최초 1회 온라인 다운로드 후 IndexedDB에 캐시되는 구조 | 최초 1회 온라인 상태에서 로컬 OCR 실행해 캐시하거나, 추후 로컬 `langPath` 번들링 추가 |
