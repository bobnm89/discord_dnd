@echo off
setlocal EnableDelayedExpansion
rem ============================================================
rem  Claude Code via LiteLLM -> TokenMe (DeepSeek v4.1 Flash)
rem  Double-click, or run:  claude-deepseek.bat [claude args]
rem  Starts the proxy if needed, launches Claude Code, and
rem  stops the proxy on exit if this script started it.
rem ============================================================

set "PORT=4000"
set "PROXY_URL=http://127.0.0.1:%PORT%"
set "MASTER_KEY=sk-litellm-local"
set "MODEL=deepseek-v4.1-flash"
set "STARTED_PROXY=0"

rem --- API key: fall back to the saved user variable if this window doesn't have it yet
if not defined TOKENME_API_KEY (
  for /f "tokens=2,*" %%A in ('reg query HKCU\Environment /v TOKENME_API_KEY 2^>nul ^| findstr /i TOKENME_API_KEY') do set "TOKENME_API_KEY=%%B"
)
if not defined TOKENME_API_KEY (
  echo [error] TOKENME_API_KEY is not set. Run:  setx TOKENME_API_KEY "your-key"
  pause & exit /b 1
)

rem --- Start the proxy unless it's already running
call :proxy_up
if !UP!==1 (
  echo [ok] LiteLLM proxy already running on %PROXY_URL%
) else (
  echo [..] Starting LiteLLM proxy...
  start "LiteLLM proxy" /min cmd /c "set PYTHONUTF8=1&& litellm --config "%~dp0config.yaml" --host 127.0.0.1 --port %PORT%"
  set "STARTED_PROXY=1"
  for /l %%i in (1,1,60) do (
    call :proxy_up
    if !UP!==1 goto :ready
    ping -n 3 127.0.0.1 >nul
  )
  echo [error] Proxy did not start within 2 minutes. Check the "LiteLLM proxy" window.
  pause & exit /b 1
)
:ready
echo [ok] Proxy ready.

rem --- Point Claude Code at the proxy (this window only)
set "ANTHROPIC_API_KEY="
set "ANTHROPIC_BASE_URL=%PROXY_URL%"
set "ANTHROPIC_AUTH_TOKEN=%MASTER_KEY%"
set "ANTHROPIC_MODEL=%MODEL%"
set "ANTHROPIC_DEFAULT_OPUS_MODEL=%MODEL%"
set "ANTHROPIC_DEFAULT_SONNET_MODEL=%MODEL%"
set "ANTHROPIC_DEFAULT_HAIKU_MODEL=%MODEL%"
set "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1"
set "CLAUDE_CODE_MAX_CONTEXT_TOKENS=1048576"

call claude %*
set "RC=%ERRORLEVEL%"

rem --- Stop the proxy if we started it
if "%STARTED_PROXY%"=="1" (
  echo [..] Stopping LiteLLM proxy...
  for /f "tokens=5" %%P in ('netstat -ano ^| findstr /r /c:"127.0.0.1:%PORT% .*LISTENING"') do taskkill /pid %%P /t /f >nul 2>&1
)
exit /b %RC%

:proxy_up
set "UP=0"
for /f %%C in ('curl.exe -s -o nul -w "%%{http_code}" -H "Authorization: Bearer %MASTER_KEY%" %PROXY_URL%/v1/models 2^>nul') do if "%%C"=="200" set "UP=1"
exit /b 0
