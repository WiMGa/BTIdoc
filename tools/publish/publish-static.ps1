# publish-static.ps1 — выкладка статики репозитория на VDS по SSH со сверкой SHA256 (User №4614, №4619; образец — lmn_map_mvp/publish-bpmn.ps1).
# Общая часть для archisim_surfaces и btiapi-timeline: вызывается из publish.ps1 репозитория, там же — состав и свои проверки.
#
# Порядок: всё закоммичено → push → на VDS уходят только файлы, которых там нет или которые отличаются (index.html — последними) →
# сверка каждого файла состава с репозиторием: на диске VDS и в ответе nginx по http://127.0.0.1 → удаление на VDS файлов, удалённых
# в git после прошлой выкладки → соседние страницы отвечают → коммит записан в метку.
# Чужие файлы в папке сайта (страницы других репозиториев, видео, .bak) не трогаются: «лишнее» не ищется и не удаляется.
#
# -p_since <sha>  коммит прошлой выкладки — обязателен в первый раз, дальше берётся из метки
# -bCheckOnly     только показать, что уйдёт и что удалится; ничего не меняется
param(
    [Parameter(Mandatory)][string]$sRepo,
    [Parameter(Mandatory)][string]$sTarget,      # папка на VDS: C:/Mega/deck
    [Parameter(Mandatory)][string]$sUrl,         # она же в nginx: http://127.0.0.1/deck
    [Parameter(Mandatory)][string[]]$lPaths,     # состав: файлы и папки репозитория
    [Parameter(Mandatory)][string]$sStateFile,   # метка — коммит прошлой выкладки этого репозитория
    [string[]]$lNeighbors = @(),                 # адреса соседних страниц: после выкладки должны отвечать 200
    [string]$p_since = '',
    [switch]$bCheckOnly
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true   # ненулевой код git, ssh, scp останавливает скрипт
[Console]::OutputEncoding = [Text.UTF8Encoding]::new()   # русский вывод одинаков в консоли и при перехвате
$sBranch = 'master'

function Invoke-Git { git -C $sRepo -c core.quotepath=off @args }

# Для каждого файла — SHA256 на диске VDS и SHA256 ответа nginx; нет файла или ответ не 200 — «-»
function Get-Served([string[]]$lFiles) {
    $sList = ($lFiles | ForEach-Object { "'$_'" }) -join ','
    $sRemote = "`$eHttp = [Net.Http.HttpClient]::new(); foreach (`$sRel in $sList) { `$sDisk = '-'; `$sWeb = '-'; " +
        "if (Test-Path -LiteralPath ('$sTarget/' + `$sRel)) { `$sDisk = (Get-FileHash -LiteralPath ('$sTarget/' + `$sRel)).Hash }; " +
        "try { `$sWeb = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData(`$eHttp.GetByteArrayAsync('$sUrl/' + `$sRel).Result)) } catch { }; " +
        "'SHA ' + `$sDisk + ' ' + `$sWeb + ' ' + `$sRel }"
    $dcServed = @{}
    ssh vds $sRemote | Where-Object { $_ -match '^SHA (\S+) (\S+) (.+)$' } | ForEach-Object { $dcServed[$Matches[3]] = @{ sDisk = $Matches[1]; sWeb = $Matches[2] } }
    foreach ($sFile in $lFiles) { if (-not $dcServed.ContainsKey($sFile)) { throw "VDS не ответил о файле: $sFile" } }
    return $dcServed
}

# --- что выкладывается
if (Invoke-Git status --porcelain) { throw 'Есть незакоммиченные правки: выкладывается только то, что есть в git.' }
if ((Invoke-Git rev-parse --abbrev-ref HEAD) -ne $sBranch) { throw "Выкладывается только ветка $sBranch." }
$sHead = Invoke-Git rev-parse HEAD
$sSince = if ($p_since) { $p_since } elseif (Test-Path $sStateFile) { (Get-Content $sStateFile -Raw).Trim() } else { '' }
if (-not $sSince) { throw "Нет метки прошлой выкладки ($sStateFile): укажите -p_since <sha> — коммит, который сейчас на VDS." }
$sSince = Invoke-Git rev-parse --verify "$sSince^{commit}"
if ((Invoke-Git merge-base $sSince $sHead) -ne $sSince) { throw "Коммит прошлой выкладки $sSince не входит в историю $sBranch." }

$lFiles = @(Invoke-Git ls-files -- @lPaths)
$lDeleted = @(Invoke-Git diff --name-only --no-renames --diff-filter=D $sSince $sHead -- @lPaths)
if (-not $lFiles.Count) { throw "В репозитории нет файлов состава: $($lPaths -join ', ')" }
foreach ($sFile in $lFiles + $lDeleted) { if ($sFile -notmatch '^[\w.\-/ ]+$') { throw "Недопустимое имя файла: $sFile" } }

$dcLocal = @{}
foreach ($sFile in $lFiles) { $dcLocal[$sFile] = (Get-FileHash -LiteralPath (Join-Path $sRepo $sFile)).Hash }
$dcServed = Get-Served $lFiles
$lSend = @($lFiles | Where-Object { $dcServed[$_].sDisk -ne $dcLocal[$_] } | Sort-Object { $_ -match '(^|/)index\.html$' }, { $_ })
Write-Host "Выкладка $($sHead.Substring(0, 7)) (прошлая $($sSince.Substring(0, 7))): файлов $($lFiles.Count), отправить $($lSend.Count), удалить $($lDeleted.Count)"
$lSend | ForEach-Object { Write-Host "  отправить: $_" }
$lDeleted | ForEach-Object { Write-Host "  удалить:   $_" }
if ($bCheckOnly) { return }

# --- отправка
Invoke-Git push -q origin $sBranch
$lDirs = @($lSend | Where-Object { $_.Contains('/') } | ForEach-Object { "'$sTarget/" + $_.Substring(0, $_.LastIndexOf('/')) + "'" } | Select-Object -Unique)
if ($lDirs.Count) { ssh vds "New-Item -ItemType Directory -Force $($lDirs -join ',') | Out-Null" }
foreach ($sFile in $lSend) { scp -q (Join-Path $sRepo $sFile) "vds:$sTarget/$sFile" }

# --- сверка: диск VDS и ответ nginx
$dcServed = Get-Served $lFiles
$lBad = @($lFiles | Where-Object { $dcServed[$_].sDisk -ne $dcLocal[$_] -or $dcServed[$_].sWeb -ne $dcLocal[$_] })
if ($lBad.Count) { throw "На сайте не те файлы: $(($lBad | ForEach-Object { "$_ (диск $($dcServed[$_].sDisk -eq $dcLocal[$_]), nginx $($dcServed[$_].sWeb -eq $dcLocal[$_]))" }) -join '; ')" }

# --- удалённое в git — удалить и на VDS
if ($lDeleted.Count) {
    $sList = ($lDeleted | ForEach-Object { "'$sTarget/$_'" }) -join ','
    ssh vds "foreach (`$sPath in $sList) { if (Test-Path -LiteralPath `$sPath) { Remove-Item -LiteralPath `$sPath } }"
    $dcGone = Get-Served $lDeleted
    foreach ($sFile in $lDeleted) { if ($dcGone[$sFile].sDisk -ne '-') { throw "На VDS не удалён: $sFile" } }
}

if ($lNeighbors.Count) {
    $sList = ($lNeighbors | ForEach-Object { "'$_'" }) -join ','
    $lCodes = @(ssh vds "foreach (`$sPage in $sList) { 'PAGE ' + [int](Invoke-WebRequest -SkipHttpErrorCheck ('http://127.0.0.1' + `$sPage)).StatusCode + ' ' + `$sPage }" | Where-Object { $_ -match '^PAGE ' })
    $lBad = @($lCodes | Where-Object { $_ -notmatch '^PAGE 200 ' })
    if ($lBad.Count -or $lCodes.Count -ne $lNeighbors.Count) { throw "Соседние страницы не отвечают: $($lBad -join '; ') (ответов $($lCodes.Count) из $($lNeighbors.Count))" }
}
Set-Content $sStateFile $sHead
Write-Host "Готово: $($lFiles.Count) файлов на VDS совпали с git (SHA256, диск и nginx), страниц проверено $($lNeighbors.Count), коммит $($sHead.Substring(0, 7))"
