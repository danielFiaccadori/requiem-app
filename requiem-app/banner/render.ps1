# Gera o PDF de impressão (90x120 cm) e uma prévia PNG do banner
$ErrorActionPreference = "Continue"
$root   = Split-Path $PSScriptRoot -Parent
$html   = Join-Path $PSScriptRoot "banner_requiem.html"
$pdf    = Join-Path $root "Banner_Requiem_90x120.pdf"
$png    = Join-Path $PSScriptRoot "preview.png"
$chrome = "C:\Program Files\Google\Chrome\Application\chrome.exe"
$url    = "file:///" + ($html -replace '\\','/')

& $chrome --headless=new --disable-gpu --no-pdf-header-footer --run-all-compositor-stages-before-draw --virtual-time-budget=15000 "--print-to-pdf=$pdf" $url 2>$null | Out-Null
& $chrome --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=0.4 --window-size=3402,4536 --virtual-time-budget=15000 "--screenshot=$png" $url 2>$null | Out-Null
Get-Item $pdf, $png | Select-Object Name, Length
