<#
.SYNOPSIS
Installs a local, on-demand Excaliself setup for Docker Desktop on Windows.

.DESCRIPTION
Copies the Compose files and launchers into LocalAppData, generates unique local
secrets, and creates Start and Stop shortcuts on the Desktop. It never adds a
startup task: Excaliself runs only after the Start shortcut is opened.
#>
[CmdletBinding()]
param(
    [string]$InstallPath = (Join-Path $env:LOCALAPPDATA "Excaliself"),
    [switch]$NoDesktopShortcuts
)

$ErrorActionPreference = "Stop"

$sourceRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
if (-not (Test-Path (Join-Path $sourceRoot "docker-compose.yaml"))) {
    throw "Run this script from an Excaliself source checkout."
}

New-Item -ItemType Directory -Force -Path $InstallPath | Out-Null

foreach ($file in @(
    "docker-compose.yaml",
    "docker-compose.windows.yaml",
    "Start-Excaliself.ps1",
    "Stop-Excaliself.ps1"
)) {
    $source = if ($file -like "*.ps1") {
        Join-Path $PSScriptRoot $file
    } else {
        Join-Path $sourceRoot $file
    }
    Copy-Item -Force -LiteralPath $source -Destination (Join-Path $InstallPath $file)
}

$envFile = Join-Path $InstallPath ".env"
if (-not (Test-Path $envFile)) {
    $passwordBytes = New-Object byte[] 24
    $secretBytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($passwordBytes)
        $rng.GetBytes($secretBytes)
    } finally {
        $rng.Dispose()
    }

    @(
        "POSTGRES_PASSWORD=$(([BitConverter]::ToString($passwordBytes)).Replace('-', '').ToLowerInvariant())",
        "BETTER_AUTH_SECRET=$([Convert]::ToBase64String($secretBytes))",
        "BASE_URL=http://localhost:3000",
        "EXCALISELF_PORT=3000"
    ) | Set-Content -Encoding ascii -LiteralPath $envFile
}

if (-not $NoDesktopShortcuts) {
    $desktop = [Environment]::GetFolderPath("Desktop")
    $shell = New-Object -ComObject WScript.Shell
    $powershell = Join-Path $env:WINDIR "System32\WindowsPowerShell\v1.0\powershell.exe"

    foreach ($shortcutInfo in @(
        @{ Name = "Excaliself"; Script = "Start-Excaliself.ps1"; Description = "Start and open Excaliself" },
        @{ Name = "Stop Excaliself"; Script = "Stop-Excaliself.ps1"; Description = "Stop Excaliself" }
    )) {
        $shortcut = $shell.CreateShortcut((Join-Path $desktop "$($shortcutInfo.Name).lnk"))
        $shortcut.TargetPath = $powershell
        $shortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $InstallPath $shortcutInfo.Script)`""
        $shortcut.WorkingDirectory = $InstallPath
        $shortcut.IconLocation = "$env:WINDIR\System32\shell32.dll,219"
        $shortcut.Description = $shortcutInfo.Description
        $shortcut.Save()
    }
}

Write-Host "Excaliself is ready in $InstallPath"
Write-Host "Open the Excaliself shortcut on your Desktop to start it."
