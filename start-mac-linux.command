#!/bin/bash
cd "$(dirname "$0")"

if command -v node >/dev/null 2>&1; then
  node ./run-local.mjs
  exit $?
fi

if [ -f "./dist-standalone/ebook-reader.html" ]; then
  if command -v open >/dev/null 2>&1; then
    open "./dist-standalone/ebook-reader.html"
    exit 0
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "./dist-standalone/ebook-reader.html"
    exit 0
  fi
fi

echo ""
echo "[안내] Node.js가 설치되어 있지 않습니다."
echo "https://nodejs.org 에서 LTS 버전을 설치한 뒤 다시 실행해 주세요."
echo ""
exit 1
