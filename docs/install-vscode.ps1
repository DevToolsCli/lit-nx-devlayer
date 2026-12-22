# Instalador directo de la extension VS Code de lit-nx para Windows (PowerShell).
# Descarga lit-nx-vscode.vsix desde GitHub Pages e instala (o desinstala) en el editor y perfil indicados.
#
# Uso en PowerShell:
#   irm https://devtoolscli.github.io/lit-nx-devlayer/install-vscode.ps1 | iex
#   $env:LIT_NX_VSCODE_PROFILE="mi-perfil"; irm https://devtoolscli.github.io/lit-nx-devlayer/install-vscode.ps1 | iex
#   .\install-vscode.ps1 -Profile "mi-perfil" -Editor code
#   .\install-vscode.ps1 -Uninstall -Profile "mi-perfil"

param(
    [Alias('Profile')]
    [string]$EditorProfile = "",
    [string]$Editor = "",
    [switch]$Uninstall
)

$ErrorActionPreference = "Stop"

try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13
} catch {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
}

$VsixUrl = if (-not [string]::IsNullOrWhiteSpace($env:LIT_NX_VSIX_URL)) {
    $env:LIT_NX_VSIX_URL.Trim()
} else {
    "https://devtoolscli.github.io/lit-nx-devlayer/lit-nx-vscode.vsix"
}
$ExtensionId = "devtoolscli.lit-nx-devlayer"

if ([string]::IsNullOrWhiteSpace($EditorProfile)) {
    if (-not [string]::IsNullOrWhiteSpace($env:LIT_NX_VSCODE_PROFILE)) {
        $EditorProfile = $env:LIT_NX_VSCODE_PROFILE.Trim()
    } elseif (-not [string]::IsNullOrWhiteSpace($env:VSCODE_PROFILE)) {
        $EditorProfile = $env:VSCODE_PROFILE.Trim()
    }
}

if ([string]::IsNullOrWhiteSpace($Editor) -and -not [string]::IsNullOrWhiteSpace($env:LIT_NX_VSCODE_EDITOR)) {
    $Editor = $env:LIT_NX_VSCODE_EDITOR.Trim()
}

function Resolve-EditorCommand([string]$Requested) {
    if (-not [string]::IsNullOrWhiteSpace($Requested)) {
        $cmd = Get-Command $Requested -ErrorAction SilentlyContinue
        if ($cmd) { return $cmd.Source }
        throw "No se encontro el editor '$Requested' en PATH."
    }
    foreach ($candidate in @("code", "code-insiders", "cursor", "windsurf", "agy", "codium")) {
        $cmd = Get-Command $candidate -ErrorAction SilentlyContinue
        if ($cmd) { return $cmd.Source }
    }
    throw "No se encontro ningun editor compatible (code, code-insiders, cursor, windsurf, agy, codium) en PATH."
}

$EditorBin = Resolve-EditorCommand $Editor
$EditorArgs = @()
if (-not [string]::IsNullOrWhiteSpace($EditorProfile)) {
    $EditorArgs += @("--profile", $EditorProfile)
}
$ProfileLabel = if (-not [string]::IsNullOrWhiteSpace($EditorProfile)) { " (perfil: $EditorProfile)" } else { "" }

if ($Uninstall) {
    Write-Host "→ Desinstalando $ExtensionId en $EditorBin$ProfileLabel..." -ForegroundColor Cyan
    & $EditorBin @EditorArgs --uninstall-extension $ExtensionId
    if ($LASTEXITCODE -ne 0) { throw "No se pudo desinstalar $ExtensionId." }
    Write-Host "✓ Extension $ExtensionId desinstalada$ProfileLabel." -ForegroundColor Green
    return
}

$TmpVsix = Join-Path $env:TEMP "lit-nx-vscode.vsix"
try {
    Write-Host "↓ Descargando lit-nx-vscode.vsix en $TmpVsix..." -ForegroundColor Cyan
    if (Get-Command curl.exe -ErrorAction SilentlyContinue) {
        & curl.exe -fsSL $VsixUrl -o $TmpVsix
        if ($LASTEXITCODE -ne 0) { throw "curl.exe fallo al descargar $VsixUrl" }
    } else {
        Invoke-WebRequest -Uri $VsixUrl -OutFile $TmpVsix -UseBasicParsing
    }

    if (-not (Test-Path $TmpVsix) -or (Get-Item $TmpVsix).Length -lt 100) {
        throw "El archivo .vsix descargado esta vacio o incompleto."
    }

    Write-Host "→ Instalando en $EditorBin$ProfileLabel..." -ForegroundColor Cyan
    & $EditorBin @EditorArgs --install-extension $TmpVsix --force
    if ($LASTEXITCODE -ne 0) { throw "Fallo la instalacion de la extension con $EditorBin." }
    Write-Host "✓ Extension $ExtensionId instalada$ProfileLabel." -ForegroundColor Green
} finally {
    if (Test-Path $TmpVsix) { Remove-Item -Force $TmpVsix -ErrorAction SilentlyContinue }
}
