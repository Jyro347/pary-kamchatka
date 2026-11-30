@echo off
setlocal
cd /d "%~dp0"
if not exist "backend\.venv\Scripts\python.exe" (
  echo Install Python dependencies from backend\requirements.txt in backend\.venv.
  exit /b 1
)
if not exist "node_modules\next" (
  echo Run npm ci in this directory first.
  exit /b 1
)
if not exist ".env.local" copy ".env.example" ".env.local" >nul
if not exist "backend\.env" copy "backend\.env.example" "backend\.env" >nul
start "Pary FastAPI" cmd /k "backend\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000"
start "Pary Next.js" cmd /k "node node_modules\next\dist\bin\next dev --hostname 127.0.0.1 --port 3000"
echo App: http://localhost:3000
echo Swagger: http://localhost:8000/docs
