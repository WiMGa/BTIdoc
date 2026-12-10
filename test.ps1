# #3766: обычный прогон тестов BTIdoc — тест самой проверки UAnotation и UAnotation (БЗ fe76644f v5)
# для добавленных и изменённых строк против origin/master. Запуск: pwsh -File test.ps1
[string]$sDir = Join-Path $PSScriptRoot 'tools\uanotation'
& node --test (Join-Path $sDir 'uanotation-check.test.mjs') (Join-Path $sDir 'structure-check.test.mjs') (Join-Path $sDir 'install-pre-push.test.mjs')   # #3834: + длина и дубли; #3856: установщик
[int]$iSelf = $LASTEXITCODE
& node (Join-Path $sDir 'uanotation-check.mjs') --repo $PSScriptRoot
[int]$iDiff = $LASTEXITCODE
if ($iSelf -ne 0 -or $iDiff -ne 0) { exit 1 }
exit 0
