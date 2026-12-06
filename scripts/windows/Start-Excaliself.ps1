<# Starts the local Excaliself Docker Compose stack and opens it in a browser. #>
[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$dockerDesktop = Join-Path $env:ProgramFiles "Docker\Docker\Docker Desktop.exe"
$dockerBin = Join-Path $env:ProgramFiles "Docker\Docker\resources\bin"

if (-not (Get-Command docker -ErrorAction SilentlyContinue) -and (Test-Path $dockerBin)) {
    $env:Path = "$dockerBin;$env:Path"
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw "Docker Desktop is required. Install it from https://www.docker.com/products/docker-desktop/ and run this shortcut again."
}

try {
    docker version --format '{{.Server.Version}}' | Out-Null
} catch {
    if (-not (Test-Path $dockerDesktop)) {
        throw "Docker Desktop is required. Install it from https://www.docker.com/products/docker-desktop/ and run this shortcut again."
    }

    Start-Process -FilePath $dockerDesktop
    $ready = $false
    for ($attempt = 1; $attempt -le 60; $attempt++) {
        Start-Sleep -Seconds 2
        try {
            docker version --format '{{.Server.Version}}' | Out-Null
            $ready = $true
            break
        } catch {
            # Docker Desktop is still starting.
        }
    }
    if (-not $ready) {
        throw "Docker Desktop did not become ready within two minutes."
    }
}

Push-Location $PSScriptRoot
try {
    docker compose -f docker-compose.yaml -f docker-compose.windows.yaml up -d
    for ($attempt = 1; $attempt -le 30; $attempt++) {
        try {
            Invoke-WebRequest -UseBasicParsing "http://localhost:3000/api/health" -TimeoutSec 2 | Out-Null
            Start-Process "http://localhost:3000"
            exit 0
        } catch {
            Start-Sleep -Seconds 2
        }
    }
    throw "Excaliself did not become ready within one minute."
} finally {
    Pop-Location
}
