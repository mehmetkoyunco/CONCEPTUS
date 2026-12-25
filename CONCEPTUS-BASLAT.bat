@echo off
chcp 65001 >nul
title CONCEPTUS - Yerel Coklu-Ajan Fikir Evrim Paneli
cd /d "%~dp0"

node --version >nul 2>&1
if errorlevel 1 goto missing_tools
call npm --version >nul 2>&1
if errorlevel 1 goto missing_tools

if not exist "node_modules" (
  echo [CONCEPTUS] Bagimliliklar kuruluyor...
  call npm install
  if errorlevel 1 goto install_failed
)

if not exist "dist\index.html" (
  echo [CONCEPTUS] Arayuz derleniyor...
  call npm run build
  if errorlevel 1 goto build_failed
)

echo [CONCEPTUS] Tarayicinda acmak icin asagida yazilan ozel baglantiyi kullan. Baglantiyi paylasma.
call npm start
if errorlevel 1 goto start_failed
pause
exit /b 0

:missing_tools
echo [CONCEPTUS] Node.js veya npm bulunamadi. https://nodejs.org adresinden Node.js 22.12.0 veya daha yeni bir surum kurup yeniden dene.
goto failed

:install_failed
echo [CONCEPTUS] Bagimlilik kurulumu basarisiz oldu. ^(npm install^)
goto failed

:build_failed
echo [CONCEPTUS] Arayuz derlenemedi. ^(npm run build^)
goto failed

:start_failed
echo [CONCEPTUS] Sunucu baslatilamadi veya hatayla kapandi. ^(npm start^)

:failed
pause
exit /b 1
