# 供 install-autostart.ps1 与 uninstall-autostart.ps1 共用的本仓库 serve.py 进程识别函数。
# 采用 Windows CRT / CommandLineToArgvW 等价分词与严格大小写选项白名单，
# 仅接受不依赖工作目录的完整绝对路径，遇到未闭合引号或歧义参数时保守返回 $false 绝不误停。

function Split-CommandLineArgs {
    param([string]$CommandLine)
    if ([string]::IsNullOrWhiteSpace($CommandLine)) { return $null }
    $argsList = New-Object System.Collections.Generic.List[string]
    $current = New-Object System.Text.StringBuilder
    $inQuotes = $false
    $hasToken = $false
    $i = 0
    $len = $CommandLine.Length

    while ($i -lt $len) {
        $ch = $CommandLine[$i]

        if (-not $inQuotes -and ($ch -eq ' ' -or $ch -eq "`t")) {
            if ($hasToken) {
                $argsList.Add($current.ToString())
                [void]$current.Clear()
                $hasToken = $false
            }
            $i += 1
            continue
        }

        if ($ch -eq '\') {
            $bsCount = 0
            while ($i -lt $len -and $CommandLine[$i] -eq '\') {
                $bsCount += 1
                $i += 1
            }
            $hasToken = $true
            if ($i -lt $len -and $CommandLine[$i] -eq '"') {
                # Windows CRT 规则：2n 个反斜杠 + 引号 => n 个反斜杠并切换引号；2n+1 个反斜杠 + 引号 => n 个反斜杠 + 字面引号
                $literalBs = [int][Math]::Floor($bsCount / 2)
                if ($literalBs -gt 0) { [void]$current.Append('\', $literalBs) }
                if (($bsCount % 2) -eq 1) {
                    [void]$current.Append('"')
                    $i += 1
                } else {
                    if ($inQuotes -and ($i + 1) -lt $len -and $CommandLine[$i + 1] -eq '"') {
                        [void]$current.Append('"')
                        $i += 2
                    } else {
                        $inQuotes = -not $inQuotes
                        $i += 1
                    }
                }
            } else {
                [void]$current.Append('\', $bsCount)
            }
            continue
        }

        if ($ch -eq '"') {
            $hasToken = $true
            if ($inQuotes -and ($i + 1) -lt $len -and $CommandLine[$i + 1] -eq '"') {
                [void]$current.Append('"')
                $i += 2
            } else {
                $inQuotes = -not $inQuotes
                $i += 1
            }
            continue
        }

        [void]$current.Append($ch)
        $hasToken = $true
        $i += 1
    }

    # 存在未闭合引号时存在参数边界歧义，保守拒绝（返回 $null）
    if ($inQuotes) { return $null }
    if ($hasToken) { $argsList.Add($current.ToString()) }
    return ,$argsList.ToArray()
}

function Test-IsFullyQualifiedWindowsPath {
    param([string]$PathValue)
    if ([string]::IsNullOrWhiteSpace($PathValue)) { return $false }
    # 拒绝盘符相对路径（如 D:scripts\serve.py）和无盘符根路径（如 \desk\...\serve.py），仅接受独立完整绝对路径。
    return ($PathValue -match '^[A-Za-z]:[\\/]' -or $PathValue -match '^\\\\[^\\/]+[\\/][^\\/]+')
}

function Test-IsOwnServeProcess {
    param(
        [string]$ProcessName,
        [string]$CommandLine,
        [string]$ExpectedScriptPath,
        [int]$ExpectedPort = 8766
    )
    if (-not $ProcessName -or $ProcessName -notmatch '^(?:pythonw?|py)(?:\.exe)?$') { return $false }
    $argv = Split-CommandLineArgs -CommandLine $CommandLine
    if ($null -eq $argv -or $argv.Count -lt 2) { return $false }

    $isPyLauncher = $ProcessName -match '^py(?:\.exe)?$'
    $idx = 1

    # 仅允许 py.exe 在首位携带版本选择参数（如 -3、-3.12、-3.12-64）
    if ($isPyLauncher -and $idx -lt $argv.Count -and $argv[$idx] -cmatch '^-3(?:\.\d+)?(?:-(?:32|64|arm64))?$') {
        $idx += 1
    }

    # 严格区分大小写的 Python 解释器选项白名单（绝不放行 -c/-m/-x 及任何未知/紧凑带参开关）
    $scriptArg = $null
    while ($idx -lt $argv.Count) {
        $tok = $argv[$idx]
        if ($tok -ceq '-X' -or $tok -ceq '-W') {
            if (($idx + 1) -ge $argv.Count) { return $false }
            $idx += 2
            continue
        }
        if ($tok -cmatch '^-[XW].+') {
            $idx += 1
            continue
        }
        if ($tok -cmatch '^-[BbEdIiOPqSsuv]+$') {
            $idx += 1
            continue
        }
        if ($tok.StartsWith('-')) {
            return $false
        }
        $scriptArg = $tok
        $idx += 1
        break
    }

    if (-not (Test-IsFullyQualifiedWindowsPath -PathValue $scriptArg)) { return $false }
    if (-not (Test-IsFullyQualifiedWindowsPath -PathValue $ExpectedScriptPath)) { return $false }

    try {
        $normActual = [System.IO.Path]::GetFullPath($scriptArg)
        $normExpected = [System.IO.Path]::GetFullPath($ExpectedScriptPath)
    } catch {
        return $false
    }
    if (-not [string]::Equals($normActual, $normExpected, [System.StringComparison]::OrdinalIgnoreCase)) {
        return $false
    }

    # 与 serve.py (allow_abbrev=False) 严格一致的参数校验：仅接受完整选项名，遇到缩写、未知参数或值形如选项时保守拒绝。
    $knownValueOpts = @('--bind', '--directory', '--ai-upstream', '--notes-dir', '--allow-origin')
    $portVal = 8766
    for ($j = $idx; $j -lt $argv.Count; $j++) {
        $a = $argv[$j]
        if ($a -ceq '--port') {
            if (($j + 1) -ge $argv.Count) { return $false }
            $parsed = 0
            if ([int]::TryParse($argv[$j + 1], [ref]$parsed)) { $portVal = $parsed } else { return $false }
            $j += 1
            continue
        }
        if ($a -clike '--port=*') {
            $parsed = 0
            if ([int]::TryParse($a.Substring(7), [ref]$parsed)) { $portVal = $parsed } else { return $false }
            continue
        }
        if ($a -ceq '--quiet') {
            continue
        }
        if ($knownValueOpts -ccontains $a) {
            if (($j + 1) -ge $argv.Count) { return $false }
            if ($argv[$j + 1].StartsWith('-')) { return $false }
            $j += 1
            continue
        }
        $matchedEq = $false
        foreach ($opt in $knownValueOpts) {
            if ($a -clike ($opt + '=*')) {
                $matchedEq = $true
                break
            }
        }
        if ($matchedEq) { continue }
        return $false
    }

    return ($portVal -eq $ExpectedPort)
}
