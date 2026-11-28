#Requires -Version 5.1
[CmdletBinding()]
param(
    [string]$InstallDirectory = (Join-Path $env:LOCALAPPDATA 'SIWC Translate\host'),
    [string]$VivaldiPath,
    [switch]$BuildOnly
)

$ErrorActionPreference = 'Stop'
$hostName = 'com.siwc.translate'
$extensionId = 'hdfbpcihmklpmgffmjdahiabadmkagei'
$node = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$nodeVersion = [version]((& $node --version).TrimStart('v'))
if ($nodeVersion.Major -lt 22) { throw 'Node.js 22 or later is required.' }

if (-not $VivaldiPath) {
    $installed = Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Vivaldi' -ErrorAction SilentlyContinue
    $candidates = @(
        $(if ($installed.InstallLocation) { Join-Path $installed.InstallLocation 'vivaldi.exe' })
        (Join-Path $env:LOCALAPPDATA 'Vivaldi\Application\vivaldi.exe')
        (Join-Path $env:ProgramFiles 'Vivaldi\Application\vivaldi.exe')
        $(if ($env:ProgramFiles -and [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')) { Join-Path ([Environment]::GetEnvironmentVariable('ProgramFiles(x86)')) 'Vivaldi\Application\vivaldi.exe' })
    )
    $VivaldiPath = $candidates | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) } | Select-Object -First 1
}
if ($VivaldiPath) { $VivaldiPath = (Resolve-Path -LiteralPath $VivaldiPath).Path }

$compiler = @(
    (Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe')
    (Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe')
) | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (-not $compiler) { throw '.NET Framework 4.8 C# compiler was not found.' }

$installPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($InstallDirectory)
$sourcePath = Join-Path $PSScriptRoot 'host'
if ($installPath.TrimEnd('\') -ieq $sourcePath.TrimEnd('\')) { throw 'Choose an installation directory outside the host source directory.' }
[IO.Directory]::CreateDirectory($installPath) | Out-Null

$launcher = Join-Path $installPath 'SIWCTranslateHost.exe'
$stagedLauncher = Join-Path $installPath ('build-' + [guid]::NewGuid().ToString('N') + '.exe')
try {
    & $compiler /nologo /target:winexe /optimize+ /reference:System.Security.dll "/out:$stagedLauncher" (Join-Path $sourcePath 'Launcher.cs')
    if ($LASTEXITCODE -ne 0) { throw 'Failed to compile the native messaging launcher.' }
    Move-Item -LiteralPath $stagedLauncher -Destination $launcher -Force
} finally {
    if (Test-Path -LiteralPath $stagedLauncher) { Remove-Item -LiteralPath $stagedLauncher }
}

Get-ChildItem -LiteralPath $sourcePath -File -Filter '*.mjs' | Copy-Item -Destination $installPath -Force
$utf8 = [Text.UTF8Encoding]::new($false)
[IO.File]::WriteAllText((Join-Path $installPath 'node-path.txt'), $node, $utf8)
[IO.File]::WriteAllText((Join-Path $installPath 'vivaldi-path.txt'), [string]$VivaldiPath, $utf8)
$manifestPath = Join-Path $installPath "$hostName.json"
$manifest = [ordered]@{
    name = $hostName
    description = 'SIWC Translate local native messaging host'
    path = $launcher
    type = 'stdio'
    allowed_origins = @("chrome-extension://$extensionId/")
}
[IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json), $utf8)
if (-not $BuildOnly) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey("Software\Chromium\NativeMessagingHosts\$hostName")
    try {
        $key.SetValue('', $manifestPath, [Microsoft.Win32.RegistryValueKind]::String)
    } finally {
        $key.Dispose()
    }
}
Write-Output $manifestPath
