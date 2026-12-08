$ErrorActionPreference = 'Stop'

$clsid = '{7F3A9C2E-6B41-4D8E-9A15-5E2C8B4D10A1}'
$thumbIid = '{e357fccd-a995-4576-b01f-234630154e96}'
$srcDll = Join-Path $PSScriptRoot 'LiquidThumbProvider.dll'
$installDir = Join-Path $env:LOCALAPPDATA 'LiquidDesk'
$dstDll = Join-Path $installDir 'LiquidThumbProvider.dll'

if (-not (Test-Path -LiteralPath $srcDll)) {
  throw "DLL not found: $srcDll"
}

New-Item -ItemType Directory -Path $installDir -Force | Out-Null
Copy-Item -LiteralPath $srcDll -Destination $dstDll -Force

$codeBase = 'file:///' + ($dstDll -replace '\\', '/')

$clsidKey = "HKCU:\Software\Classes\CLSID\$clsid"
$inprocKey = "$clsidKey\InprocServer32"
$verKey = "$inprocKey\1.0.0.0"

New-Item -Path $clsidKey -Force | Out-Null
Set-ItemProperty -Path $clsidKey -Name '(Default)' -Value 'LiquidDesk Thumbnail Provider'
# 允许在 Explorer / 缩略图宿主中无阻塞加载
Set-ItemProperty -Path $clsidKey -Name 'DisableProcessIsolation' -Value 1 -Type DWord

New-Item -Path $inprocKey -Force | Out-Null
Set-ItemProperty -Path $inprocKey -Name '(Default)' -Value 'mscoree.dll'
Set-ItemProperty -Path $inprocKey -Name 'ThreadingModel' -Value 'Both'
Set-ItemProperty -Path $inprocKey -Name 'Class' -Value 'LiquidThumbProvider.ThumbnailHandler'
Set-ItemProperty -Path $inprocKey -Name 'Assembly' -Value 'LiquidThumbProvider, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null'
Set-ItemProperty -Path $inprocKey -Name 'RuntimeVersion' -Value 'v4.0.30319'
Set-ItemProperty -Path $inprocKey -Name 'CodeBase' -Value $codeBase

New-Item -Path $verKey -Force | Out-Null
Set-ItemProperty -Path $verKey -Name 'Class' -Value 'LiquidThumbProvider.ThumbnailHandler'
Set-ItemProperty -Path $verKey -Name 'Assembly' -Value 'LiquidThumbProvider, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null'
Set-ItemProperty -Path $verKey -Name 'RuntimeVersion' -Value 'v4.0.30319'
Set-ItemProperty -Path $verKey -Name 'CodeBase' -Value $codeBase

foreach ($ext in @('.psd', '.psb', '.ai')) {
  $shellExKey = "HKCU:\Software\Classes\$ext\ShellEx\$thumbIid"
  New-Item -Path $shellExKey -Force | Out-Null
  Set-ItemProperty -Path $shellExKey -Name '(Default)' -Value $clsid

  $sfaKey = "HKCU:\Software\Classes\SystemFileAssociations\$ext\ShellEx\$thumbIid"
  New-Item -Path $sfaKey -Force | Out-Null
  Set-ItemProperty -Path $sfaKey -Name '(Default)' -Value $clsid

  $progIds = @()
  $uc = (Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\$ext\UserChoice" -ErrorAction SilentlyContinue).ProgId
  if ($uc) { $progIds += $uc }
  $ucl = (Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\$ext\UserChoiceLatest\ProgId" -ErrorAction SilentlyContinue).ProgId
  if ($ucl -and ($progIds -notcontains $ucl)) { $progIds += $ucl }
  $cr = (Get-ItemProperty "Registry::HKEY_CLASSES_ROOT\$ext" -ErrorAction SilentlyContinue).'(default)'
  if ($cr -and ($progIds -notcontains $cr)) { $progIds += $cr }
  foreach ($pidName in $progIds) {
    $progKey = "HKCU:\Software\Classes\$pidName\ShellEx\$thumbIid"
    New-Item -Path $progKey -Force | Out-Null
    Set-ItemProperty -Path $progKey -Name '(Default)' -Value $clsid
  }
}

# 同时为本机已安装的 Photoshop / Illustrator / AfterEffects 相关 ProgId 注册缩略图扩展
$extraProgIds = Get-ChildItem "Registry::HKEY_CLASSES_ROOT" -ErrorAction SilentlyContinue |
  Where-Object { $_.PSChildName -match '^(Photoshop\.(Image|PSBFile)(\.\d+)?|Adobe\.Illustrator(\.\d+)?|Adobe\.AfterEffects\.psd(\.\d+)?)$' } |
  Select-Object -ExpandProperty PSChildName

foreach ($pidName in $extraProgIds) {
  $progKey = "HKCU:\Software\Classes\$pidName\ShellEx\$thumbIid"
  New-Item -Path $progKey -Force | Out-Null
  Set-ItemProperty -Path $progKey -Name '(Default)' -Value $clsid
}

# 通知 Windows 资源管理器刷新关联和缩略图缓存
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class ShellNotify {
  [DllImport("shell32.dll")]
  public static extern void SHChangeNotify(int wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);
}
"@
[ShellNotify]::SHChangeNotify(0x08000000, 0x0000, [IntPtr]::Zero, [IntPtr]::Zero)

Write-Output "Registered LiquidThumbProvider at $dstDll for .psd, .psb, .ai"
