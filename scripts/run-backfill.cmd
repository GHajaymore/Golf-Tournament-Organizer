@echo off
REM ---------------------------------------------------------------------------
REM Run the org-owner backfill against a database whose URL lives in a file.
REM
REM Exists because passing a Postgres URL on a Windows command line is a
REM minefield: PowerShell blocks npx.ps1 under the default execution policy,
REM long lines wrap and break, and the URL's own punctuation gets interpreted
REM by the shell. Reading it from a file sidesteps all three.
REM
REM The URL file lives OUTSIDE the repository, so it cannot be committed —
REM this repo is public.
REM
REM   1. Put the connection string on one line in:  %USERPROFILE%\prod-url.txt
REM   2. Double-click this file, or run it from a terminal. With no argument it
REM      runs --dry-run: COUNTS ONLY, no names, no addresses.
REM   3. --report prints the named report (club names and the owners' email
REM      addresses: real people). Read it on this screen; never copy or paste it
REM      anywhere - not a chat, a PR, an issue, a doc or a log.
REM   4. --apply writes. Only on the owner's explicit word (QA gate on #1459).
REM ---------------------------------------------------------------------------
setlocal
cd /d "%~dp0.."

if not exist "%USERPROFILE%\prod-url.txt" (
  echo.
  echo   Could not find "%USERPROFILE%\prod-url.txt"
  echo   Create it in Notepad, paste the postgres:// URL on one line, save.
  echo.
  pause
  exit /b 1
)

set /p DBURL=<"%USERPROFILE%\prod-url.txt"

if "%DBURL%"=="" (
  echo   The file is empty. Paste the postgres:// URL into it and save.
  pause
  exit /b 1
)

set "PRISMA_DATABASE_URL=%DBURL%"
set "DATABASE_URL=%DBURL%"

REM No argument means --dry-run, so a double-click never prints a name or an address.
set "ARGS=%*"
if "%~1"=="" set "ARGS=--dry-run"

echo.
echo   Running the backfill with: %ARGS%
echo.

call npx.cmd tsx scripts/backfill-org-owners.ts %ARGS%

echo.
echo   Done. Do not copy or paste this output anywhere. A --report or --apply run
echo   prints real people's email addresses; only --dry-run's counts carry none.
echo.
pause
endlocal
