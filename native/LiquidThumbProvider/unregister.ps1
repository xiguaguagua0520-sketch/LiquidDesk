$ErrorActionPreference = 'Stop'

$clsid = '{7F3A9C2E-6B41-4D8E-9A15-5E2C8B4D10A1}'
$thumbIid = '{e357fccd-a995-4576-b01f-234630154e96}'

foreach ($ext in @('.psd', '.psb', '.ai')) {
  $shellExKey = "HKCU:\Software\Classes\$ext\ShellEx\$thumbIid"
  if (Test-Path $shellExKey) { Remove-Item -Path $shellExKey -Recurse -Force -ErrorAction SilentlyContinue }

  $uc = (Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\$ext\UserChoice" -ErrorAction SilentlyContinue).ProgId
  $cr = (Get-ItemProperty "Registry::HKEY_CLASSES_ROOT\$ext" -ErrorAction SilentlyContinue).'(default)'
  foreach ($pidName in @($uc, $cr) | Where-Object { $_ } | Select-Object -Unique) {
    $progKey = "HKCU:\Software\Classes\$pidName\ShellEx\$thumbIid"
    if (Test-Path $progKey) { Remove-Item -Path $progKey -Recurse -Force -ErrorAction SilentlyContinue }
  }
}

$clsidKey = "HKCU:\Software\Classes\CLSID\$clsid"
if (Test-Path $clsidKey) { Remove-Item -Path $clsidKey -Recurse -Force -ErrorAction SilentlyContinue }

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class ShellNotify {
  [DllImport("shell32.dll")]
  public static extern void SHChangeNotify(int wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);
}
"@
[ShellNotify]::SHChangeNotify(0x08000000, 0x0000, [IntPtr]::Zero, [IntPtr]::Zero)

Write-Output "Unregistered LiquidThumbProvider."
