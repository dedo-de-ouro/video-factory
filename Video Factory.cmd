@echo off
rem Opens the factory with two clicks. Closing this window closes the factory.
setlocal
title Video Factory
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js wasn't found. To install it, open PowerShell and run:
  echo   winget install OpenJS.NodeJS.LTS
  goto stop
)
node -e "const [a, b] = process.versions.node.split('.').map(Number); process.exit(a > 22 || (a === 22 && b >= 19) ? 0 : 1)"
if errorlevel 1 (
  echo Your Node.js is too old: the factory needs 22.19 or newer. To update it, open PowerShell and run:
  echo   winget upgrade OpenJS.NodeJS.LTS
  goto stop
)
if not exist "node_modules\hyperframes\bin\hyperframes.mjs" (
  echo Downloading the factory files. This happens only the first time...
  call npm ci --ignore-scripts
  if errorlevel 1 goto stop
)
node factory.ts open
if errorlevel 1 goto stop
exit /b 0

:stop
echo.
echo After solving it, open Video Factory again.
pause
exit /b 1
