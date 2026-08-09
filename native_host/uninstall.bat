@echo off
chcp 65001 >nul

echo ============================================================
echo    DeutschMeister - Native TTS Host UNINSTALLER
echo ============================================================
echo.

set "REG_KEY=HKCU\Software\Google\Chrome\NativeMessagingHosts\com.deutschmeister.tts_host"
set "EDGE_REG_KEY=HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.deutschmeister.tts_host"

echo [INFO] Removing Registry entries...
reg delete "%REG_KEY%" /f >nul 2>&1
reg delete "%EDGE_REG_KEY%" /f >nul 2>&1

:: Delete temporary manifest files
set "SCRIPT_DIR=%~dp0"
set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"
if exist "%SCRIPT_DIR%\manifest_installed.json" del "%SCRIPT_DIR%\manifest_installed.json"
if exist "%SCRIPT_DIR%\tts_host_wrapper.bat" del "%SCRIPT_DIR%\tts_host_wrapper.bat"
if exist "%SCRIPT_DIR%\tts_host.log" del "%SCRIPT_DIR%\tts_host.log"

echo [OK] Uninstalled Native TTS Host.
echo.
pause
