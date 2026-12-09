# #3796: проверка пульса защит после деплоя BTI_API. С Predator по SSH на VDS: http://127.0.0.1/api/lmn/health/guards —
# ответ 200 и свежий tm_checked (не старше $iFreshSec секунд). Код возврата: 0 — пульс жив, 1 — нет. Запуск: pwsh -File smoke_guards.ps1
param([string]$sHost = "vds", [int]$iFreshSec = 120)
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$sOut = ssh $sHost "curl.exe -s -m 15 -w `"\n%{http_code}`" http://127.0.0.1/api/lmn/health/guards" 2>$null
$lsLines = @($sOut -split "`n" | Where-Object { $_ -ne "" })
$sCode = if ($lsLines.Count) { $lsLines[-1].Trim() } else { "" }
$sBody = ($lsLines | Select-Object -SkipLast 1) -join "`n"
if ($sCode -ne "200") { Write-Output "ПУЛЬС ЗАЩИТ: HTTP '$sCode' $sBody"; exit 1 }
try { $oBody = $sBody | ConvertFrom-Json -DateKind String } catch { Write-Output "ПУЛЬС ЗАЩИТ: ответ не JSON: $sBody"; exit 1 }
$tmChecked = [DateTimeOffset]::Parse($oBody.tm_checked)
$iAgeSec = [int]([DateTimeOffset]::UtcNow - $tmChecked).TotalSeconds
if ([Math]::Abs($iAgeSec) -gt $iFreshSec) { Write-Output "ПУЛЬС ЗАЩИТ: tm_checked $($oBody.tm_checked) не свежий ($iAgeSec с)"; exit 1 }
Write-Output "ПУЛЬС ЗАЩИТ: 200, tm_checked $($oBody.tm_checked), пометок $(@($oBody.a_flags).Count), tm_last_check $($oBody.tm_last_check)"
exit 0
