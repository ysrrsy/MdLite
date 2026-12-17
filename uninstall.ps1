# Removes MdLite installed by install.ps1 (program folder, registrations, autostart, settings).
. (Join-Path $PSScriptRoot 'tools\stop-mdlite.ps1')
Stop-MdLite (Join-Path $env:LOCALAPPDATA 'Programs\MdLite\MdLite.exe')
$classes = 'HKCU:\Software\Classes'
Remove-Item "$classes\MdLite.md" -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item "$classes\Applications\MdLite.exe" -Recurse -Force -ErrorAction SilentlyContinue
foreach ($ext in '.md', '.markdown') {
    Remove-ItemProperty "$classes\$ext\OpenWithProgids" 'MdLite.md' -ErrorAction SilentlyContinue
}
Remove-Item 'HKCU:\Software\MdLite' -Recurse -Force -ErrorAction SilentlyContinue
Remove-ItemProperty 'HKCU:\Software\RegisteredApplications' 'MdLite' -ErrorAction SilentlyContinue
Remove-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' 'MdLite' -ErrorAction SilentlyContinue
Remove-Item (Join-Path ([Environment]::GetFolderPath('Programs')) 'MdLite.lnk') -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $env:LOCALAPPDATA 'Programs\MdLite') -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $env:LOCALAPPDATA 'MdLite') -Recurse -Force -ErrorAction SilentlyContinue
Write-Host 'MdLite removed.'
