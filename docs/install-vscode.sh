#!/usr/bin/env bash
# Instalador directo de la extension VS Code de lit-nx (Linux / macOS / WSL).
# Descarga lit-nx-vscode.vsix desde GitHub Pages e instala (o desinstala) en el editor y perfil indicados.
#
# Uso:
#   curl -fsSL https://devtoolscli.github.io/lit-nx-devlayer/install-vscode.sh | bash
#   curl -fsSL https://devtoolscli.github.io/lit-nx-devlayer/install-vscode.sh | bash -s -- --profile "mi-perfil"
#   curl -fsSL https://devtoolscli.github.io/lit-nx-devlayer/install-vscode.sh | bash -s -- --editor cursor --profile "mi-perfil"
#   curl -fsSL https://devtoolscli.github.io/lit-nx-devlayer/install-vscode.sh | bash -s -- --uninstall --profile "mi-perfil"

set -euo pipefail

VSIX_URL="${LIT_NX_VSIX_URL:-https://devtoolscli.github.io/lit-nx-devlayer/lit-nx-vscode.vsix}"
EXTENSION_ID="devtoolscli.lit-nx-devlayer"
EDITOR_CMD="${LIT_NX_VSCODE_EDITOR:-}"
PROFILE_NAME="${LIT_NX_VSCODE_PROFILE:-${VSCODE_PROFILE:-}}"
UNINSTALL=0

usage() {
  cat <<'EOF'
Instalador directo de la extension VS Code de lit-nx (Linux / macOS / WSL)

Opciones:
      --profile <nombre>  Perfil de VS Code destino (ej. mi-perfil)
      --editor <cmd>      Editor CLI (code, code-insiders, cursor, windsurf, agy, codium)
      --uninstall         Desinstala la extension del editor (y perfil si se indica)
  -h, --help              Muestra esta ayuda

Variables de entorno:
  LIT_NX_VSCODE_PROFILE   Nombre del perfil de VS Code (alternativa: VSCODE_PROFILE)
  LIT_NX_VSCODE_EDITOR    Comando del editor por defecto
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --profile)
      [[ $# -ge 2 ]] || { echo "Error: --profile requiere el nombre del perfil." >&2; exit 2; }
      PROFILE_NAME="$2"; shift 2 ;;
    --profile=*)
      PROFILE_NAME="${1#*=}"
      [[ -n "$PROFILE_NAME" ]] || { echo "Error: --profile= requiere el nombre del perfil." >&2; exit 2; }
      shift ;;
    --editor)
      [[ $# -ge 2 ]] || { echo "Error: --editor requiere un comando." >&2; exit 2; }
      EDITOR_CMD="$2"; shift 2 ;;
    --editor=*)
      EDITOR_CMD="${1#*=}"
      [[ -n "$EDITOR_CMD" ]] || { echo "Error: --editor= requiere un comando." >&2; exit 2; }
      shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Opcion desconocida: $1" >&2; usage; exit 2 ;;
  esac
done

resolve_editor() {
  if [[ -n "$EDITOR_CMD" ]]; then
    printf '%s' "$EDITOR_CMD"
    return 0
  fi
  for candidate in code code-insiders cursor windsurf agy codium; do
    if command -v "$candidate" >/dev/null 2>&1; then
      printf '%s' "$candidate"
      return 0
    fi
  done
  return 1
}

EDITOR_BIN="$(resolve_editor || true)"
if [[ -z "$EDITOR_BIN" ]] || ! command -v "$EDITOR_BIN" >/dev/null 2>&1; then
  echo "Error: no se encontro el comando CLI del editor (${EDITOR_CMD:-code/code-insiders/cursor/windsurf/agy/codium}) en tu PATH." >&2
  exit 1
fi

EDITOR_ARGS=()
if [[ -n "$PROFILE_NAME" ]]; then
  EDITOR_ARGS+=(--profile "$PROFILE_NAME")
fi

if [[ "$UNINSTALL" -eq 1 ]]; then
  echo "→ Desinstalando ${EXTENSION_ID} en ${EDITOR_BIN}${PROFILE_NAME:+ (perfil: $PROFILE_NAME)}..."
  "$EDITOR_BIN" "${EDITOR_ARGS[@]}" --uninstall-extension "$EXTENSION_ID"
  echo "✓ Extension ${EXTENSION_ID} desinstalada de ${EDITOR_BIN}${PROFILE_NAME:+ (perfil: $PROFILE_NAME)}."
  exit 0
fi

if ! command -v curl >/dev/null 2>&1; then
  echo "Error: se requiere 'curl' para descargar el archivo .vsix." >&2
  exit 1
fi

TMP_VSIX="$(mktemp "/tmp/lit-nx-vscode.XXXXXX.vsix")"
cleanup() { rm -f "$TMP_VSIX"; }
trap cleanup EXIT

echo "↓ Descargando lit-nx-vscode.vsix..."
curl -fsSL "$VSIX_URL" -o "$TMP_VSIX"

if [[ ! -s "$TMP_VSIX" ]]; then
  echo "Error: el archivo .vsix descargado esta vacio." >&2
  exit 1
fi

echo "→ Instalando en ${EDITOR_BIN}${PROFILE_NAME:+ (perfil: $PROFILE_NAME)}..."
"$EDITOR_BIN" "${EDITOR_ARGS[@]}" --install-extension "$TMP_VSIX" --force
echo "✓ Extension ${EXTENSION_ID} instalada en ${EDITOR_BIN}${PROFILE_NAME:+ (perfil: $PROFILE_NAME)}."
