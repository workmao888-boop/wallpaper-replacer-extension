@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
echo ==================================================
echo   網頁背景一鍵替換工具 — 自動更新程式 (Windows)
echo ==================================================
echo 正在連線下載最新版本壓縮包，請稍候...

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference = 'Stop'; ^
   $target = (Get-Location).Path; ^
   $oldVer = '未知'; ^
   if (Test-Path 'manifest.json') { $oldVer = (Get-Content 'manifest.json' -Raw | ConvertFrom-Json).version }; ^
   Write-Host ('目前本機版本：v' + $oldVer); ^
   $tmpZip = Join-Path $env:TEMP ('wp_ext_' + [guid]::NewGuid().ToString() + '.zip'); ^
   $tmpDir = Join-Path $env:TEMP ('wp_ext_dir_' + [guid]::NewGuid().ToString()); ^
   try { ^
     [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; ^
     Invoke-WebRequest -Uri 'https://github.com/workmao888-boop/wallpaper-replacer-extension/archive/refs/heads/main.zip' -OutFile $tmpZip -UseBasicParsing; ^
     Expand-Archive -Path $tmpZip -DestinationPath $tmpDir -Force; ^
     $srcFolder = Get-ChildItem -Path $tmpDir -Directory | Select-Object -First 1; ^
     if (-not $srcFolder) { throw '解壓縮失敗' }; ^
     Get-ChildItem -Path $srcFolder.FullName -Force | Where-Object { $_.Name -ne '.git' } | ForEach-Object { ^
       Copy-Item -Path $_.FullName -Destination $target -Recurse -Force ^
     }; ^
     $newVer = (Get-Content 'manifest.json' -Raw | ConvertFrom-Json).version; ^
     Write-Host ''; ^
     Write-Host ('更新完成！版本：v' + $oldVer + ' -> v' + $newVer) -ForegroundColor Green; ^
     Write-Host '（您原本儲存在 Chrome 內的候選圖片與網站設定皆完整保留）'; ^
     Write-Host '正在自動開啟 Google Chrome 跳轉至擴充功能管理頁並自動重載套用...' -ForegroundColor Cyan; ^
     $reloadUrl = 'https://github.com/workmao888-boop/wallpaper-replacer-extension?wp_updated=1'; ^
     try { Start-Process 'chrome.exe' $reloadUrl } catch { Start-Process $reloadUrl }; ^
   } finally { ^
     if (Test-Path $tmpZip) { Remove-Item $tmpZip -Force -ErrorAction SilentlyContinue }; ^
     if (Test-Path $tmpDir) { Remove-Item $tmpDir -Recurse -Force -ErrorAction SilentlyContinue }; ^
   }"

echo ==================================================
pause
