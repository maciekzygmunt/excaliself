<# Stops the local Excaliself stack while retaining the named Postgres volume. #>
[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$dockerBin = Join-Path $env:ProgramFiles "Docker\Docker\resources\bin"

if (-not (Get-Command docker -ErrorAction SilentlyContinue) -and (Test-Path $dockerBin)) {
    $env:Path = "$dockerBin;$env:Path"
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw "Docker Desktop is required to stop Excaliself."
}

Push-Location $PSScriptRoot
try {
    docker compose -f docker-compose.yaml -f docker-compose.windows.yaml down
} finally {
    Pop-Location
}
