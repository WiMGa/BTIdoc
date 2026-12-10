# #3834: поставить хук pre-push (UAnotation + длина и дубли, tools/uanotation/pre-push.mjs) в репозитории.
# Запуск: pwsh -File install-pre-push.ps1 [-lsRepos <каталог>...]; без параметров — репозитории AIon рядом с BTIdoc.
# Чужой хук (без метки #3834) не перезаписывается — сообщение и пропуск.
param([string[]]$lsRepos)

[string]$sReposRoot = Split-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) -Parent
if (-not $lsRepos) {
    $lsRepos = @('BTI_API', 'BTIdoc', 'ClaudeCodeLogger', 'archisim_surfaces', 'wv2AI_ChatGPT', 'lmn_map_mvp', 'ArchiLink', 'Dezh') |
        ForEach-Object { Join-Path $sReposRoot $_ }
}
[string]$sHookScript = (Join-Path $PSScriptRoot 'pre-push.mjs') -replace '\\', '/'
[string]$sMark = '# #3834 UAnotation pre-push'
[string]$sHook = "#!/bin/sh`n$sMark (BTIdoc/tools/uanotation/install-pre-push.ps1). Обход --no-verify — только решением User.`nexec node `"$sHookScript`"`n"

foreach ($sRepo in $lsRepos) {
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
}
