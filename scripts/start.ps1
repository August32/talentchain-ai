$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent $PSScriptRoot
Set-Location $RootDir

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  2026 AI 数字化人才平台 (TalentChain_AI_2026) 一键启动器" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

# 1. 检查 .env 配置文件
if (-not (Test-Path (Join-Path $RootDir ".env"))) {
    Copy-Item (Join-Path $RootDir ".env.example") (Join-Path $RootDir ".env")
    Write-Host "[提示] 未检测到 .env，已自动从 .env.example 复制生成。" -ForegroundColor Yellow
}

# 2. 检查并自动唤醒 Docker Desktop
function Test-DockerReady {
    $null = docker info 2>$null
    return ($LASTEXITCODE -eq 0)
}

Write-Host "`n[1/4] 检查 Docker 引擎状态..." -ForegroundColor Green
$ErrorActionPreference = "Continue"
$dockerReady = Test-DockerReady
if (-not $dockerReady) {
    $dockerExe = "C:\Program Files\Docker\Docker\Docker Desktop.exe"
    if (Test-Path $dockerExe) {
        Write-Host "  -> Docker Desktop 尚未运行，正在自动拉起 Docker Desktop，请稍候..." -ForegroundColor Yellow
        Start-Process -FilePath $dockerExe | Out-Null
    } else {
        Write-Host "  -> [错误] 未检测到正在运行的 Docker，请先手动打开 Docker Desktop！" -ForegroundColor Red
        exit 1
    }

    $maxWait = 40
    for ($i = 1; $i -le $maxWait; $i++) {
        Start-Sleep -Seconds 3
        if (Test-DockerReady) {
            $dockerReady = $true
            break
        }
        Write-Host "  -> 等待 Docker 引擎就绪 ($($i * 3)s)..." -ForegroundColor DarkGray
    }
    if (-not $dockerReady) {
        Write-Host "  -> [错误] 等待 Docker Desktop 启动超时，请确认 Docker Desktop 左下角变绿后重试。" -ForegroundColor Red
        exit 1
    }
}
Write-Host "  -> Docker 引擎已就绪！" -ForegroundColor Green

# 3. 启动四库容器底座 (MySQL / PostgreSQL / Redis / Milvus)
Write-Host "`n[2/4] 启动四库混合存储底座 (MySQL + PostgreSQL + Redis + Milvus)..." -ForegroundColor Green
docker compose up -d mysql postgres redis
if ($LASTEXITCODE -ne 0) {
    Write-Host "  -> [错误] 启动关系库/Redis 容器失败。" -ForegroundColor Red
    exit 1
}

$existingContainers = docker ps -a --format "{{.Names}}"
if ($existingContainers -contains "milvus-standalone") {
    Write-Host "  -> 检测到本机复用 Milvus 容器组，正在唤醒 milvus-etcd / milvus-minio / milvus-standalone..." -ForegroundColor DarkCyan
    docker start milvus-etcd milvus-minio milvus-standalone | Out-Null
} else {
    Write-Host "  -> 正在通过 docker compose 启动 Milvus 向量库容器组..." -ForegroundColor DarkCyan
    docker compose up -d etcd minio milvus
}

# 4. 启动后端 FastAPI 服务 (:8000)
Write-Host "`n[3/4] 检查并启动后端 FastAPI 服务 (http://127.0.0.1:8000)..." -ForegroundColor Green
$backendListening = Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue
if ($backendListening) {
    Write-Host "  -> 端口 8000 已在运行，跳过重复启动。" -ForegroundColor DarkCyan
} else {
    $backendDir = Join-Path $RootDir "backend"
    $backendCmd = "`$Host.UI.RawUI.WindowTitle = 'TalentChain Backend (:8000)'; `$env:PATH = `"`$env:USERPROFILE\.local\bin;`$env:PATH`"; Set-Location '$backendDir'; uv run uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload"
    Start-Process powershell.exe -ArgumentList "-NoExit", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", $backendCmd | Out-Null
    Write-Host "  -> 已在新窗口拉起后端服务。" -ForegroundColor Green
}

# 5. 启动前端 Vite 服务 (:5173)
Write-Host "`n[4/4] 检查并启动前端 Web 服务 (http://127.0.0.1:5173)..." -ForegroundColor Green
$frontendListening = Get-NetTCPConnection -LocalPort 5173 -State Listen -ErrorAction SilentlyContinue
if ($frontendListening) {
    Write-Host "  -> 端口 5173 已在运行，跳过重复启动。" -ForegroundColor DarkCyan
} else {
    $frontendDir = Join-Path $RootDir "frontend"
    $frontendCmd = "`$Host.UI.RawUI.WindowTitle = 'TalentChain Frontend (:5173)'; Set-Location '$frontendDir'; pnpm dev --host 127.0.0.1 --port 5173"
    Start-Process powershell.exe -ArgumentList "-NoExit", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", $frontendCmd | Out-Null
    Write-Host "  -> 已在新窗口拉起前端服务。" -ForegroundColor Green
}

# 6. 轮询健康检查并自动打开浏览器
Write-Host "`n正在等待前后端服务完全就绪..." -ForegroundColor Cyan
$backendOk = $false
$frontendOk = $false
for ($i = 1; $i -le 30; $i++) {
    if (-not $backendOk) {
        try {
            $resp = Invoke-WebRequest -Uri "http://127.0.0.1:8000/api/v1/health" -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
            if ($resp.StatusCode -eq 200) { $backendOk = $true }
        } catch {}
    }
    if (-not $frontendOk) {
        try {
            $resp2 = Invoke-WebRequest -Uri "http://127.0.0.1:5173" -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
            if ($resp2.StatusCode -eq 200) { $frontendOk = $true }
        } catch {}
    }
    if ($backendOk -and $frontendOk) { break }
    Start-Sleep -Seconds 1.5
}

Write-Host "`n==========================================================" -ForegroundColor Green
Write-Host "  启动完成！正在为您自动打开浏览器..." -ForegroundColor Green
Write-Host "  前端访问地址 : http://127.0.0.1:5173" -ForegroundColor White
Write-Host "  后端接口文档 : http://127.0.0.1:8000/docs" -ForegroundColor White
Write-Host "  快捷登录密码 : Talent@2026（或直接点击登录页下方 4 张角色卡）" -ForegroundColor White
Write-Host "  一键关闭脚本 : 双击根目录 stop.bat" -ForegroundColor DarkGray
Write-Host "==========================================================" -ForegroundColor Green

Start-Process "http://127.0.0.1:5173"
Start-Sleep -Seconds 2
