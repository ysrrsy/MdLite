# Asks a running MdLite to exit (used by install.ps1 / uninstall.ps1).
# 0.2.0 and later understand "MdLite.exe --exit": windows with unsaved changes still ask whether to save.
# Older versions don't, so for them the user has to exit from the tray icon.
function Stop-MdLite([string]$exe) {
    if (-not (Get-Process MdLite -ErrorAction SilentlyContinue)) { return }
    $version = if (Test-Path $exe) { [version](Get-Item $exe).VersionInfo.FileVersion } else { [version]'0.0' }
    if ($version -ge [version]'0.2.0') {
        Write-Host 'Asking MdLite to exit (answer any "save changes?" prompts)...'
        & $exe --exit
        $deadline = (Get-Date).AddSeconds(60)
        while ((Get-Process MdLite -ErrorAction SilentlyContinue) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 200 }
    }
    if (Get-Process MdLite -ErrorAction SilentlyContinue) {
        throw 'MdLite is still running. Exit it from the tray icon (right-click > exit) and run this again.'
    }
}
