# Installs MdLite for the current user (no admin needed):
#   copies dist\ to %LOCALAPPDATA%\Programs\MdLite and registers it for .md / .markdown
#   so it shows up in "Open with" and Settings > Default apps.
# Windows does not let programs change the default app themselves; pick MdLite there once.

$src = Join-Path $PSScriptRoot 'dist'
$dest = Join-Path $env:LOCALAPPDATA 'Programs\MdLite'
$exe = Join-Path $dest 'MdLite.exe'

if (-not (Test-Path (Join-Path $src 'MdLite.exe'))) { throw 'dist\MdLite.exe not found, run build.ps1 first' }
. (Join-Path $PSScriptRoot 'tools\stop-mdlite.ps1')
Stop-MdLite $exe

robocopy $src $dest /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "copy failed ($LASTEXITCODE)" }

$classes = 'HKCU:\Software\Classes'

# Create a registry key only when it is missing. Never use "New-Item -Force" on a key that may
# already exist: it recreates the key and wipes values other apps put there (e.g. VS Code's
# entries under .md\OpenWithProgids, or other apps in RegisteredApplications).
function Ensure-Key([string]$path) {
    if (-not (Test-Path $path)) { New-Item $path -Force | Out-Null }
}
$open = "`"$exe`" `"%1`""

# ProgId
Ensure-Key "$classes\MdLite.md\shell\open\command"
Set-ItemProperty "$classes\MdLite.md" '(default)' 'Markdown'
Ensure-Key "$classes\MdLite.md\DefaultIcon"
Set-ItemProperty "$classes\MdLite.md\DefaultIcon" '(default)' "`"$exe`",0"
Set-ItemProperty "$classes\MdLite.md\shell\open\command" '(default)' $open

foreach ($ext in '.md', '.markdown') {
    Ensure-Key "$classes\$ext\OpenWithProgids"
    New-ItemProperty "$classes\$ext\OpenWithProgids" 'MdLite.md' -Value '' -PropertyType String -Force | Out-Null
}

# Applications entry (Open with list)
Ensure-Key "$classes\Applications\MdLite.exe\shell\open\command"
Set-ItemProperty "$classes\Applications\MdLite.exe" 'FriendlyAppName' 'MdLite'
Set-ItemProperty "$classes\Applications\MdLite.exe\shell\open\command" '(default)' $open
Ensure-Key "$classes\Applications\MdLite.exe\SupportedTypes"
foreach ($ext in '.md', '.markdown') {
    New-ItemProperty "$classes\Applications\MdLite.exe\SupportedTypes" $ext -Value '' -PropertyType String -Force | Out-Null
}

# Capabilities (Settings > Default apps)
$cap = 'HKCU:\Software\MdLite\Capabilities'
Ensure-Key "$cap\FileAssociations"
Set-ItemProperty $cap 'ApplicationName' 'MdLite'
Set-ItemProperty $cap 'ApplicationDescription' 'Lightweight Markdown viewer and editor'
foreach ($ext in '.md', '.markdown') { Set-ItemProperty "$cap\FileAssociations" $ext 'MdLite.md' }
Ensure-Key 'HKCU:\Software\RegisteredApplications'
Set-ItemProperty 'HKCU:\Software\RegisteredApplications' 'MdLite' 'Software\MdLite\Capabilities'

# Start menu shortcut (Settings > Default apps only lists apps it can find in the Start menu)
$lnk = Join-Path ([Environment]::GetFolderPath('Programs')) 'MdLite.lnk'
$shell = New-Object -ComObject WScript.Shell
$sc = $shell.CreateShortcut($lnk)
$sc.TargetPath = $exe
$sc.WorkingDirectory = $dest
$sc.Description = 'Lightweight Markdown viewer and editor'
$sc.Save()

Add-Type -Namespace Win32 -Name Shell -MemberDefinition '[DllImport("shell32.dll")] public static extern void SHChangeNotify(int e, int f, IntPtr a, IntPtr b);'
[Win32.Shell]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)

Write-Host "Installed to $dest"
$global:LASTEXITCODE = 0 # robocopy returns 1 for "files copied"
