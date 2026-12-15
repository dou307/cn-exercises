# 配置 CN 练习站本机服务为 Windows 登录静默自启，并立即在后台启动。
# 启动后无需再手动运行脚本，打开 http://127.0.0.1:8766/app/ 或线上 GitHub Pages 均可直连本地 Obsidian CN 笔记与 AI 助手。

param(
    [int]$Port = 8766,
    [switch]$NoBuild
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Split-Path -Parent $PSScriptRoot)).Path
Set-Location -LiteralPath $root

$python = $null
foreach ($candidate in @('python', 'py')) {
    $cmd = Get-Command $candidate -ErrorAction SilentlyContinue
    if ($cmd) { $python = $cmd.Source; break }
}
if (-not $python) {
    throw '未找到 Python，请先安装 Python 3 并加入 PATH。'
}

$pythonwCmd = Get-Command 'pythonw.exe' -ErrorAction SilentlyContinue
$pythonw = if ($pythonwCmd) { $pythonwCmd.Source } else { $python }

if ((-not $NoBuild) -or (-not (Test-Path (Join-Path $root 'dist\app\index.html')))) {
    Write-Host '正在构建 dist/ ...'
    & $python -X utf8 'scripts/build_pages.py'
    if ($LASTEXITCODE -ne 0) { throw '构建失败，请查看上方输出。' }
}

. (Join-Path $PSScriptRoot 'serve-process.ps1')
$serveScript = (Resolve-Path -LiteralPath (Join-Path $root 'scripts\serve.py')).Path

# 通过解析 Python 命令行参数精确匹配本仓库 serve.py 与目标端口实例，无法确认归属时绝不误停。
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    Test-IsOwnServeProcess -ProcessName $_.Name -CommandLine $_.CommandLine -ExpectedScriptPath $serveScript -ExpectedPort $Port
} | ForEach-Object {
    Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    Wait-Process -Id $_.ProcessId -Timeout 3 -ErrorAction SilentlyContinue
}

# 若端口仍被其他未知进程占用，保留该进程并报告冲突。
$existingListeners = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($existingListeners) {
    $ownerPids = ($existingListeners | Select-Object -ExpandProperty OwningProcess -Unique) -join ', '
    throw "端口 $Port 已被其他进程占用（PID: $ownerPids），为避免误停其他服务未强行终止；请释放端口或使用 -Port 指定其他端口。"
}

$startupDir = [Environment]::GetFolderPath('Startup')
if (-not (Test-Path $startupDir)) {
    New-Item -ItemType Directory -Path $startupDir -Force | Out-Null
}
$shortcutPath = Join-Path $startupDir 'CN-Exercises-Server.lnk'
$serveArgs = "-X utf8 `"$serveScript`" --port $Port --bind 127.0.0.1 --directory dist --quiet"

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $pythonw
$shortcut.Arguments = $serveArgs
$shortcut.WorkingDirectory = $root
$shortcut.WindowStyle = 7
$shortcut.Description = 'CN 练习站本机后台服务（Obsidian 笔记只读 + AI 讲解代理）'
$shortcut.Save()

Start-Process -FilePath $pythonw -ArgumentList $serveArgs -WorkingDirectory $root -WindowStyle Hidden

$healthUrl = "http://127.0.0.1:$Port/api/ai/health"
$ready = $false
$deadline = (Get-Date).AddSeconds(8)
while ((Get-Date) -lt $deadline) {
    try {
        $resp = Invoke-RestMethod -Uri $healthUrl -Method Get -TimeoutSec 2
        if ($resp.ok -eq $true) {
            $ready = $true
            break
        }
    } catch {}
    Start-Sleep -Milliseconds 300
}

if (-not $ready) {
    throw "后台服务启动超时，未检测到 $healthUrl 就绪。"
}

Write-Host "已配置开机静默自启并启动后台服务："
Write-Host "  本地直达：http://127.0.0.1:$Port/app/"
Write-Host "  启动项：$shortcutPath"
Write-Host "  取消自启：.\scripts\uninstall-autostart.ps1"
