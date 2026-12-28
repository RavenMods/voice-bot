@echo off
title Voice Bot - Install Offline Microsoft Natural Voices
echo.
echo ================================================================
echo   Voice Bot - Offline Microsoft Natural Voices Installer
echo ================================================================
echo.
echo This will install the offline English Microsoft Natural Voices
echo (Ryan, Guy, Andrew HD, Sonia, Aria, Jenny, Prabhat, Neerja)
echo plus NaturalVoiceSAPIAdapter so Voice Bot can use them offline.
echo.
pause
set "PS1=%TEMP%\vb-install-voices.ps1"
more +18 "%~f0" > "%PS1%"
powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1%"
del /f /q "%PS1%" 2>nul
echo.
pause
exit /b
# --- PowerShell Script Starts Below ---
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:LOCALAPPDATA 'NaturalVoiceSAPIAdapter'
$vdir = Join-Path $dir 'Voices'
New-Item -ItemType Directory -Force -Path $vdir | Out-Null

if (-not (Test-Path (Join-Path $dir 'Installer.exe'))) {
  Write-Host 'Downloading NaturalVoiceSAPIAdapter...' -ForegroundColor Cyan
  $zip = Join-Path $dir 'adapter.zip'
  Invoke-WebRequest -Uri 'https://github.com/gexgd0419/NaturalVoiceSAPIAdapter/releases/download/v0.2.11/NaturalVoiceSAPIAdapter_v0.2.11_x86_x64.zip' -OutFile $zip -UseBasicParsing
  Expand-Archive -Path $zip -DestinationPath $dir -Force
  Remove-Item $zip -Force
}

$urls = [ordered]@{
  'Ryan.msix'    = 'https://dl.nvdacn.com/NVDA-Addons/TTS/NaturalVoices/MicrosoftWindows.Voice.en-GB.Ryan.1_1.0.3.0_x64__cw5n1h2txyewy.Msix'
  'Sonia.msix'   = 'https://dl.nvdacn.com/NVDA-Addons/TTS/NaturalVoices/MicrosoftWindows.Voice.en-GB.Sonia.1_1.0.3.0_x64__cw5n1h2txyewy.Msix'
  'Guy.msix'     = 'https://dl.nvdacn.com/NVDA-Addons/TTS/NaturalVoices/MicrosoftWindows.Voice.en-US.Guy.2_1.0.1.0_x64__cw5n1h2txyewy.Msix'
  'Aria.msix'    = 'https://dl.nvdacn.com/NVDA-Addons/TTS/NaturalVoices/MicrosoftWindows.Voice.en-US.Aria.2_1.0.1.0_x64__cw5n1h2txyewy.Msix'
  'Jenny.msix'   = 'https://dl.nvdacn.com/NVDA-Addons/TTS/NaturalVoices/MicrosoftWindows.Voice.en-US.Jenny.2_1.0.1.0_x64__cw5n1h2txyewy.Msix'
  'Prabhat.msix' = 'https://dl.nvdacn.com/NVDA-Addons/TTS/NaturalVoices/MicrosoftWindows.Voice.en-IN.Prabhat.1_1.0.2.0_x64__cw5n1h2txyewy.Msix'
  'Neerja.msix'  = 'https://dl.nvdacn.com/NVDA-Addons/TTS/NaturalVoices/MicrosoftWindows.Voice.en-IN.Neerja.1_1.0.5.0_x64__cw5n1h2txyewy.Msix'
}

foreach ($k in $urls.Keys) {
  $out = Join-Path $vdir $k
  Write-Host ("Downloading and installing " + $k + "...") -ForegroundColor Green
  Invoke-WebRequest -Uri $urls[$k] -OutFile $out -UseBasicParsing
  Add-AppxPackage -Path $out
}

Write-Host 'Installing Microsoft Andrew (HD) via winget...' -ForegroundColor Green
try {
  winget install --id 9NC8KRJL426K --source msstore --accept-package-agreements --accept-source-agreements --silent | Out-Null
} catch {
  Write-Host 'Note: Andrew (HD) can also be installed in Windows Settings -> Accessibility -> Narrator.' -ForegroundColor DarkYellow
}

Write-Host ''
Write-Host 'All voices installed! Opening NaturalVoiceSAPIAdapter Installer...' -ForegroundColor Yellow
Write-Host '  1. Click Install on the 64-bit version (accept UAC).' -ForegroundColor Yellow
Write-Host '  2. Uncheck "Enable Microsoft Edge online voices".' -ForegroundColor Yellow
Write-Host '  3. Close the installer and click Refresh voices in Voice Bot Settings.' -ForegroundColor Yellow
Start-Process (Join-Path $dir 'Installer.exe')
