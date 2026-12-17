# Build: bundle the web frontend, publish the .NET host, output to dist\
#   -Portable: include the .NET runtime as well (nothing to install on the target PC),
#              output to portable\MdLite\ and zip it to portable\MdLite-<version>-portable-win-x64.zip
param([switch]$Portable)

$root = $PSScriptRoot
$dist = if ($Portable) { Join-Path $root 'portable\MdLite' } else { Join-Path $root 'dist' }

Push-Location (Join-Path $root 'web')
try {
    # npm ci installs exactly what package-lock.json says
    if (-not (Test-Path node_modules)) { cmd /c "npm ci --no-audit --no-fund" }
    cmd /c "npm run typecheck"
    if ($LASTEXITCODE -ne 0) { throw 'web type check failed' }
    cmd /c "npm run build"
    if ($LASTEXITCODE -ne 0) { throw 'web build failed' }
} finally { Pop-Location }

$out = Split-Path $dist -Parent
if ($Portable -and (Test-Path $out)) { Remove-Item $out -Recurse -Force }
elseif (Test-Path $dist) { Remove-Item $dist -Recurse -Force }
$selfContained = if ($Portable) { 'true' } else { 'false' }
dotnet publish (Join-Path $root 'host\MdLite.csproj') -c Release -o $dist -p:SelfContained=$selfContained --nologo
if ($LASTEXITCODE -ne 0) { throw 'dotnet publish failed' }

Copy-Item (Join-Path $root 'web\dist') (Join-Path $dist 'web') -Recurse
Remove-Item (Join-Path $dist 'web\sample.md') -ErrorAction SilentlyContinue # local debugging file, not shipped

if ($Portable) {
    Copy-Item (Join-Path $root 'tools\portable\*') $dist # usage notes shipped next to MdLite.exe
    $version = (Select-Xml -Path (Join-Path $root 'host\MdLite.csproj') -XPath '//Version').Node.InnerText
    $zip = Join-Path $out "MdLite-$version-portable-win-x64.zip"
    # Everything goes under a MdLite/ folder in the zip, so unpacking never scatters files.
    # Entries are added one by one: ZipFile.CreateFromDirectory in Windows PowerShell 5.1 writes
    # backslashes into entry names, which other unzip tools mishandle.
    Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
    $stream = [IO.File]::Open($zip, [IO.FileMode]::Create)
    $archive = New-Object IO.Compression.ZipArchive($stream, [IO.Compression.ZipArchiveMode]::Create, $false, [Text.Encoding]::UTF8)
    try {
        foreach ($file in Get-ChildItem $dist -Recurse -File) {
            $name = 'MdLite/' + $file.FullName.Substring($dist.Length + 1).Replace('\', '/')
            [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file.FullName, $name, [IO.Compression.CompressionLevel]::Optimal)
        }
    } finally {
        $archive.Dispose()
        $stream.Dispose()
    }
    Write-Host "Done: $zip"
} else {
    Write-Host "Done: $dist\MdLite.exe"
}
