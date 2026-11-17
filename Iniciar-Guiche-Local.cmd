@echo off
setlocal
cd /d "%~dp0" || exit /b 1

set "GUICHE_NODE="
for /f "delims=" %%I in ('where.exe node.exe 2^>nul') do call :tryNode "%%I"
call :tryNode "%ProgramFiles%\nodejs\node.exe"
call :tryNode "%LOCALAPPDATA%\Programs\nodejs\node.exe"
call :tryNode "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if defined GUICHE_NODE goto :checkDependencies
for /f "delims=" %%I in ('powershell.exe -NoProfile -Command "Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' -ErrorAction SilentlyContinue | Sort-Object Version -Descending | ForEach-Object { Join-Path $_.InstallLocation 'dependencies\node\bin\node.exe' }"') do call :tryNode "%%I"
if defined GUICHE_NODE goto :checkDependencies
echo Instale o Node.js 24 ou superior e abra o iniciador novamente.
goto :failed

:checkDependencies
if exist "node_modules\next\dist\bin\next" goto :run
echo Dependencias ausentes. Rode npm ci na pasta do Guiche antes de iniciar.
goto :failed

:run
if /i "%~1"=="build" goto :buildOnly
set "GUICHE_BUILD_DIR=%GUICHE_DIST_DIR%"
if not defined GUICHE_BUILD_DIR set "GUICHE_BUILD_DIR=.next-local"
if not exist "%GUICHE_BUILD_DIR%\BUILD_ID" (
    echo Preparando a primeira compilacao do Guiche...
    "%GUICHE_NODE%" scripts\run-local.mjs build
    if errorlevel 1 goto :failed
)
"%GUICHE_NODE%" scripts\run-local.mjs start
if errorlevel 1 goto :failed
goto :done

:buildOnly
"%GUICHE_NODE%" scripts\run-local.mjs build
if errorlevel 1 goto :failed

:done
pause
exit /b 0

:failed
echo O Guiche encerrou com erro. Confira a mensagem acima.
pause
exit /b 1

:tryNode
if defined GUICHE_NODE exit /b 0
if not exist "%~1" exit /b 0
"%~1" -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)" >nul 2>&1
if not errorlevel 1 set "GUICHE_NODE=%~1"
exit /b 0
