# #3834: поставить хук pre-push (UAnotation + длина и дубли, tools/uanotation/pre-push.mjs) в репозитории.
# Запуск: pwsh -File install-pre-push.ps1 [-lsRepos] <каталог> [<каталог>...]  (или через запятую);
# без параметров — репозитории AIon рядом с BTIdoc и на уровень глубже (repos\wv2AI\wv2AI_ChatGPT на Lenovo).
# Чужой хук (без метки #3834) не перезаписывается — сообщение и пропуск.
# #3856: при pwsh -File в -lsRepos попадал только первый путь — остальные теперь берёт $lsRest; core.hooksPath внутри
# рабочего дерева (BTI_API на VDS: tools/hooks) — путь хука в .git/info/exclude, чтобы git status оставался чистым.
param([string[]]$lsRepos, [Parameter(ValueFromRemainingArguments = $true)][string[]]$lsRest)

[string[]]$L_AION = @('BTI_API', 'BTIdoc', 'ClaudeCodeLogger', 'archisim_surfaces', 'wv2AI_ChatGPT', 'lmn_map_mvp', 'ArchiLink', 'Dezh')
[string]$sReposRoot = Split-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) -Parent

# Репозиторий AIon по имени: рядом с BTIdoc, иначе в папке на уровень глубже; не найден — путь рядом (будет «нет репозитория»).
function Find-AionRepo([string]$sName) {
    [string]$sNear = Join-Path $sReposRoot $sName
    if (Test-Path (Join-Path $sNear '.git')) { return $sNear }
    [object]$oNested = Get-ChildItem -Path $sReposRoot -Directory -ErrorAction SilentlyContinue |
        ForEach-Object { Join-Path $_.FullName $sName } | Where-Object { Test-Path (Join-Path $_ '.git') } | Select-Object -First 1
    if ($oNested) { return [string]$oNested }
    return $sNear
}

# Хук внутри рабочего дерева (core.hooksPath = tools/hooks и т.п.) — его путь в .git/info/exclude, если там ещё нет.
function Add-HookExclude([string]$sRepo, [string]$sFile) {
    [string]$sTop = ((& git -C $sRepo rev-parse --show-toplevel) -replace '/', '\').TrimEnd('\')
    [string]$sGitDir = ((& git -C $sRepo rev-parse --absolute-git-dir) -replace '/', '\').TrimEnd('\')
    [string]$sFull = [System.IO.Path]::GetFullPath($sFile)
    if ($sFull.StartsWith($sGitDir + '\', [System.StringComparison]::OrdinalIgnoreCase)) { return }   # обычный .git/hooks — git status его не видит
    if (-not $sFull.StartsWith($sTop + '\', [System.StringComparison]::OrdinalIgnoreCase)) { return }
    [string]$sRel = $sFull.Substring($sTop.Length + 1) -replace '\\', '/'
    [string]$sExclude = (& git -C $sRepo rev-parse --git-path info/exclude).Trim()
    if (-not [System.IO.Path]::IsPathRooted($sExclude)) { $sExclude = Join-Path $sRepo $sExclude }
    [string[]]$lsLines = if (Test-Path $sExclude) { @(Get-Content $sExclude) } else { @() }
    if ($lsLines -contains "/$sRel") { return }
    New-Item -ItemType Directory -Force (Split-Path $sExclude -Parent) | Out-Null
    Add-Content -Path $sExclude -Value "/$sRel" -Encoding utf8NoBOM
    Write-Output "в .git/info/exclude: /$sRel"
}

[string[]]$lsAll = @(@($lsRepos) + @($lsRest) | Where-Object { $_ } | ForEach-Object { $_ -split ',' } |
    ForEach-Object { $_.Trim() } | Where-Object { $_ })
if ($lsAll.Count -eq 0) { $lsAll = @($L_AION | ForEach-Object { Find-AionRepo $_ }) }
[string]$sHookScript = (Join-Path $PSScriptRoot 'pre-push.mjs') -replace '\\', '/'
[string]$sMark = '# #3834 UAnotation pre-push'
[string]$sHook = "#!/bin/sh`n$sMark (BTIdoc/tools/uanotation/install-pre-push.ps1). Обход --no-verify — только решением User.`nexec node `"$sHookScript`"`n"

foreach ($sRepo in $lsAll) {
    if (-not (Test-Path (Join-Path $sRepo '.git'))) { Write-Output "нет репозитория: $sRepo"; continue }
    [string]$sHooksDir = (& git -C $sRepo rev-parse --git-path hooks).Trim()
    if (-not [System.IO.Path]::IsPathRooted($sHooksDir)) { $sHooksDir = Join-Path $sRepo $sHooksDir }
    [string]$sFile = Join-Path $sHooksDir 'pre-push'
    if ((Test-Path $sFile) -and -not ((Get-Content $sFile -Raw) -match [regex]::Escape($sMark))) {
        Write-Output "пропуск (чужой хук pre-push): $sFile"
        continue
    }
    New-Item -ItemType Directory -Force $sHooksDir | Out-Null
    [System.IO.File]::WriteAllText($sFile, $sHook, [System.Text.UTF8Encoding]::new($false))
    Write-Output "поставлен: $sFile"
    Add-HookExclude $sRepo $sFile
}
