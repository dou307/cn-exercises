param(
    [int]$Port = 8766,
    [switch]$NoBuild,
    [string]$NotesDir = ""
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root

$python = $null
foreach ($candidate in @('python', 'py')) {
    $cmd = Get-Command $candidate -ErrorAction SilentlyContinue
    if ($cmd) { $python = $cmd.Source; break }
}
if (-not $python) {
    throw '未找到 Python，请先安装 Python 3 并加入 PATH。'
}

if ((-not $NoBuild) -or (-not (Test-Path (Join-Path $root 'dist\app\index.html')))) {
    Write-Host '正在构建 dist/ ...'
    & $python -X utf8 'scripts/build_pages.py'
    if ($LASTEXITCODE -ne 0) { throw '构建失败，请查看上方输出。' }
}

Write-Host "CN 练习站：http://127.0.0.1:$Port/app/"
Write-Host "本机 AI 代理：http://127.0.0.1:$Port/api/ai/chat/completions（默认模型 auto/gpt-6-luna）"
Write-Host "本地 Obsidian 笔记接口：http://127.0.0.1:$Port/api/notes/health"

$serveScript = (Resolve-Path -LiteralPath (Join-Path $root 'scripts\serve.py')).Path
$serveArgs = @('-X', 'utf8', $serveScript, '--port', "$Port", '--bind', '127.0.0.1', '--directory', 'dist')
if ($NotesDir) {
    $serveArgs += @('--notes-dir', $NotesDir)
}
& $python @serveArgs
