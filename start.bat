@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo   MingChu AI Inspection - starting...
echo   Open http://127.0.0.1:5000 in your browser
echo.
python app.py
pause
