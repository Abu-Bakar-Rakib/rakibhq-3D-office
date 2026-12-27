@echo off
title RakibHQ - Virtual AI Office
cd /d "%~dp0"
echo Starting RakibHQ Virtual AI Office at http://localhost:8000 ...
start "" /b cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:8000"

py --version >nul 2>&1
if %errorlevel%==0 (
    py app.py
) else (
    python app.py
)

if %errorlevel% neq 0 (
    echo.
    echo [ERROR] RakibHQ stopped with exit code %errorlevel%.
    echo Check that Python 3 is installed and port 8000 is free.
    pause
)
