@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto :no_node

node "%~dp0run-local.mjs"
if errorlevel 1 goto :run_failed
goto :eof

:no_node
if exist "%~dp0dist-standalone\ebook-reader.html" goto :open_standalone
echo.
echo [안내] Node.js가 설치되어 있지 않습니다.
echo https://nodejs.org 에서 LTS 버전을 설치한 뒤 다시 실행해 주세요.
echo.
pause
exit /b 1

:open_standalone
echo [서재] Node.js 없이 단일 오프라인 파일로 브라우저를 엽니다...
start "" "%~dp0dist-standalone\ebook-reader.html"
goto :eof

:run_failed
if exist "%~dp0dist-standalone\ebook-reader.html" goto :open_standalone
echo.
echo [오류] 실행 중 문제가 발생했습니다. 위 메시지를 확인해 주세요.
echo.
pause
exit /b 1
