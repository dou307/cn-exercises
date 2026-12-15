# 移除 CN 练习站 Windows 登录静默自启快捷方式，并仅停止归属当前仓库的后台 serve.py 进程。

param([int]$Port = 8766)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'serve-process.ps1')
$root = (Resolve-Path -LiteralPath (Split-Path -Parent $PSScriptRoot)).Path
$serveScript = (Resolve-Path -LiteralPath (Join-Path $root 'scripts\serve.py')).Path
$startupDir = [Environment]::GetFolderPath('Startup')
$shortcutPath = Join-Path $startupDir 'CN-Exercises-Server.lnk'

if (Test-Path $shortcutPath) {
    Remove-Item -LiteralPath $shortcutPath -Force
    Write-Host "已移除启动项：$shortcutPath"
} else {
    Write-Host "未找到启动项：$shortcutPath"
}

$stopped = 0
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    Test-IsOwnServeProcess -ProcessName $_.Name -CommandLine $_.CommandLine -ExpectedScriptPath $serveScript -ExpectedPort $Port
} | ForEach-Object {
    Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    Wait-Process -Id $_.ProcessId -Timeout 3 -ErrorAction SilentlyContinue
    Write-Host "已停止本仓库后台进程 PID=$($_.ProcessId)"
    $stopped += 1
}

$remainingListeners = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($remainingListeners) {
    $ownerPids = ($remainingListeners | Select-Object -ExpandProperty OwningProcess -Unique) -join ', '
    Write-Warning "端口 $Port 仍有非本仓库进程监听（PID: $ownerPids），已保留未做终止。"
} elseif ($stopped -eq 0) {
    Write-Host "未检测到运行中的本仓库 serve.py 进程。"
}
