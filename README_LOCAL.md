# 서재 — E-Book 리더 로컬 실행 안내

이 앱은 **외부 서버에 접속하지 않고** 내 컴퓨터(Windows / macOS / Linux)에서 단독으로 동작하도록 구성되어 있습니다.
불러온 PDF·EPUB·TXT·MD 도서와 하이라이트, 메모, 북마크, 보기 설정은 모두 내 컴퓨터의 브라우저 저장소에만 보관됩니다.

---

## 방법 1. 내 컴퓨터에서 바로 실행하기 (권장)

가장 간편하며 PDF 렌더링, 대용량 도서 저장(IndexedDB), 하이라이트 영구 저장이 모두 완벽하게 동작합니다.

- **Windows**: `start-windows.bat` 파일을 더블클릭하세요.
- **macOS / Linux**: `start-mac-linux.command` 파일을 실행하세요.
- **터미널에서 실행**:
  ```bash
  npm run local
  ```

처음 실행 시 필요한 패키지와 빌드 파일을 자동으로 준비한 뒤, 내 컴퓨터 전용 주소(`http://127.0.0.1:4173`)로 기본 브라우저가 자동으로 열립니다.

---

## 방법 2. 단일 HTML 파일로 바로 열기 (서버 없이 실행)

Node.js 서버를 켜지 않고 HTML 파일 하나만 브라우저로 바로 열고 싶을 때 사용할 수 있습니다.

1. 터미널에서 아래 명령어를 한 번 실행합니다.
   ```bash
   npm run build:standalone
   ```
2. 생성된 `dist-standalone/ebook-reader.html` 파일을 더블클릭하여 Chrome 또는 Edge에서 바로 열면 됩니다.
   *(외부 네트워크 연결 없이 모든 화면, 표지 이미지, PDF·EPUB 리더 기능이 파일 하나에 포함되어 실행됩니다.)*

---

## AI 고정밀 스캔 PDF OCR / 목차 AI 추출 (선택 사용)

`start-windows.bat` 또는 `start-mac-linux.command`로 실행한 뒤, 리더 상단 OCR 바에서 원하는 엔진을 **직접 선택**해 사용할 수 있습니다.

1. **Gemini API 사용 시**
   - `start-windows.bat`가 있는 폴더에 `.env` 파일을 만들고 아래 한 줄을 입력합니다. *(Windows 메모장에서 `.env.txt`로 저장되지 않도록 주의하세요.)*
     ```env
     GEMINI_API_KEY=발급받은_Gemini_API_키
     ```
2. **Antigravity CLI (`agy`) 사용 시**
   - PC에 Antigravity CLI(`agy` 최신 버전)가 설치·로그인되어 있으면 별도 API 키 없이 `Antigravity CLI` 버튼을 직접 선택해 사용할 수 있습니다.
   - `agy`가 시스템 PATH에 없는 경우 `.env`에 아래처럼 실행 파일 경로(및 선택 모델)를 지정할 수 있습니다.
     ```env
     ANTIGRAVITY_CLI_PATH=C:\경로\agy.cmd
     # ANTIGRAVITY_MODEL=gemini-3.1-pro
     ```
3. **로컬 OCR (Tesseract)**
   - API 키나 CLI 없이도 언제든 **로컬** 버튼을 선택해 오프라인으로 인식할 수 있습니다.


