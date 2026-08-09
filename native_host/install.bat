@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion

echo ============================================================
echo    DeutschMeister - Native TTS Host INSTALLER
echo ============================================================
echo.

:: Get script directory
set "SCRIPT_DIR=%~dp0"
set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"

:: Host script paths
set "TTS_HOST_SCRIPT=%SCRIPT_DIR%\tts_host.py"

echo [INFO] Script directory: %SCRIPT_DIR%
echo.

:: Check if Python scripts exist
if not exist "%TTS_HOST_SCRIPT%" (
    echo [ERROR] tts_host.py not found!
    pause
    exit /b 1
)

echo [OK] Found tts_host.py
echo.

:: Ask for Extension ID
echo ============================================================
echo    IMPORTANT: You need your Chrome Extension ID
echo ============================================================
echo.
echo To find your Extension ID:
echo   1. Open Chrome and go to: chrome://extensions
echo   2. Enable "Developer mode" (top right)
echo   3. Find "DeutschMeister" and copy the ID
echo.
echo Example ID: knldjmfmopnpolahpmmgbagdohdnhkik
echo.
set /p EXTENSION_ID="Enter your Extension ID: "

if "%EXTENSION_ID%"=="" (
    echo [ERROR] Extension ID is required!
    pause
    exit /b 1
)

echo.
echo [INFO] Extension ID: %EXTENSION_ID%
echo.

:: Find Python
echo [INFO] Looking for Python...
where python >nul 2>&1
if %errorLevel% equ 0 (
    for /f "delims=" %%i in ('where python') do (
        set "PYTHON_PATH=%%i"
        goto :python_found
    )
)

:: Check common Python locations
if exist "C:\Python312\python.exe" set "PYTHON_PATH=C:\Python312\python.exe" && goto :python_found
if exist "C:\Python311\python.exe" set "PYTHON_PATH=C:\Python311\python.exe" && goto :python_found
if exist "C:\Python310\python.exe" set "PYTHON_PATH=C:\Python310\python.exe" && goto :python_found
if exist "C:\Python39\python.exe" set "PYTHON_PATH=C:\Python39\python.exe" && goto :python_found
if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" set "PYTHON_PATH=%LOCALAPPDATA%\Programs\Python\Python312\python.exe" && goto :python_found
if exist "%LOCALAPPDATA%\Programs\Python\Python311\python.exe" set "PYTHON_PATH=%LOCALAPPDATA%\Programs\Python\Python311\python.exe" && goto :python_found

echo [ERROR] Python not found! Please install Python first.
pause
exit /b 1

:python_found
echo [OK] Found Python: %PYTHON_PATH%
echo.

:: Install edge-tts dependency
echo [INFO] Installing required Python library (edge-tts)...
"%PYTHON_PATH%" -m pip install edge-tts
if %errorLevel% equ 0 (
    echo [OK] Installed edge-tts successfully.
) else (
    echo [WARNING] Failed to install edge-tts via standard pip. Retrying with --user...
    "%PYTHON_PATH%" -m pip install --user edge-tts
)
echo.

:: Create Wrapper Batch File
set "TTS_WRAPPER=%SCRIPT_DIR%\tts_host_wrapper.bat"
echo @echo off > "%TTS_WRAPPER%"
echo "%PYTHON_PATH%" "%TTS_HOST_SCRIPT%" %%* >> "%TTS_WRAPPER%"
echo [OK] Created wrapper batch: %TTS_WRAPPER%

:: Escape backslashes for JSON path
set "TTS_WRAPPER_JSON=%TTS_WRAPPER:\=\\%"

:: Create installed manifest
set "TTS_MANIFEST=%SCRIPT_DIR%\manifest_installed.json"
echo { > "%TTS_MANIFEST%"
echo   "name": "com.deutschmeister.tts_host", >> "%TTS_MANIFEST%"
echo   "description": "DeutschMeister Native Edge TTS Provider", >> "%TTS_MANIFEST%"
echo   "path": "%TTS_WRAPPER_JSON%", >> "%TTS_MANIFEST%"
echo   "type": "stdio", >> "%TTS_MANIFEST%"
echo   "allowed_origins": [ >> "%TTS_MANIFEST%"
echo     "chrome-extension://%EXTENSION_ID%/" >> "%TTS_MANIFEST%"
echo   ] >> "%TTS_MANIFEST%"
echo } >> "%TTS_MANIFEST%"
echo [OK] Created host manifest: %TTS_MANIFEST%
echo.

:: Register Native Messaging Host (Chrome)
echo [INFO] Registering with Google Chrome...
set "REG_KEY=HKCU\Software\Google\Chrome\NativeMessagingHosts\com.deutschmeister.tts_host"
reg add "%REG_KEY%" /ve /t REG_SZ /d "%TTS_MANIFEST%" /f >nul 2>&1
if %errorLevel% equ 0 (
    echo [OK] Registered with Google Chrome.
) else (
    echo [ERROR] Failed to write Registry for Google Chrome!
    pause
    exit /b 1
)

:: Register Native Messaging Host (Edge)
echo [INFO] Registering with Microsoft Edge...
set "EDGE_REG_KEY=HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.deutschmeister.tts_host"
reg add "%EDGE_REG_KEY%" /ve /t REG_SZ /d "%TTS_MANIFEST%" /f >nul 2>&1
echo [OK] Registered with Microsoft Edge.
echo.

echo ============================================================
echo    NATIVE HOST INSTALLATION COMPLETE!
echo ============================================================
echo.
echo Vui l??ng t???i l???i (Reload) Extension trong chrome://extensions
echo.
pause
