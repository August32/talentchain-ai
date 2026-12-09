$ErrorActionPreference = "Continue"
Write-Host "正在停止 TalentChain 本地前后端服务 (:8000 / :5173)..." -ForegroundColor Cyan

foreach ($port in @(8000, 5173)) {
    $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    if ($conns) {
        $pids = $conns | Select-Object -ExpandProperty OwningProcess -Unique
        foreach ($procId in $pids) {
            if ($procId -gt 0) {
                Write-Host "  -> 结束端口 $port 进程树 (PID: $procId)..." -ForegroundColor Yellow
                cmd /c "taskkill /PID $procId /T /F >nul 2>&1"
            }
        }
    } else {
        Write-Host "  -> 端口 $port 当前未运行。" -ForegroundColor DarkGray
    }
}

Write-Host "前后端开发窗口已清理完毕！（四库 Docker 容器保持后台待命，下次启动可秒开）" -ForegroundColor Green
