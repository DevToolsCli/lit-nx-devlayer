#!/usr/bin/env bash
# Auto-instalador y actualizador de "lit-nx" para Linux / WSL (sin permisos de administrador).
# Apunta siempre a la ultima release en https://github.com/DevToolsCli/lit-nx-devlayer/releases/latest
#
# Uso:
#   curl -fsSL https://devtoolscli.github.io/lit-nx-devlayer/install.sh | bash
#   curl -fsSL https://devtoolscli.github.io/lit-nx-devlayer/install.sh | bash -s -- --force
#   curl -fsSL https://devtoolscli.github.io/lit-nx-devlayer/install.sh | bash -s -- --profile "mi-perfil"
#   curl -fsSL https://devtoolscli.github.io/lit-nx-devlayer/install.sh | bash -s -- --uninstall

set -euo pipefail

REPO_SLUG="DevToolsCli/lit-nx-devlayer"
ASSET_NAME="lit-nx"
INSTALL_DIR="${LIT_NX_INSTALL_DIR:-$HOME/.local/bin}"
FORCE="${LIT_NX_FORCE:-0}"
PROFILE_NAME="${LIT_NX_VSCODE_PROFILE:-${VSCODE_PROFILE:-}}"
ADD_PATH=1
UNINSTALL=0

usage() {
  cat <<'EOF'
Instalador y actualizador oficial de lit-nx (Linux / WSL)

Opciones:
  -f, --force             Reinstalar incluso si ya tienes la ultima version
  -d, --dir <path>        Directorio de instalacion (por defecto: ~/.local/bin)
      --profile <nombre>  Perfil de VS Code destino para sincronizar la extension
      --no-path           No modifica ~/.bashrc ni ~/.zshrc para agregar el PATH
      --uninstall         Elimina el binario instalado de lit-nx
  -h, --help              Muestra esta ayuda
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -f|--force) FORCE=1; shift ;;
    -d|--dir)
      [[ $# -ge 2 ]] || { echo "Error: --dir requiere una ruta." >&2; exit 2; }
      INSTALL_DIR="$2"; shift 2 ;;
    --profile)
      [[ $# -ge 2 ]] || { echo "Error: --profile requiere el nombre del perfil." >&2; exit 2; }
      PROFILE_NAME="$2"; shift 2 ;;
    --profile=*)
      PROFILE_NAME="${1#*=}"
      [[ -n "$PROFILE_NAME" ]] || { echo "Error: --profile= requiere el nombre del perfil." >&2; exit 2; }
      shift ;;
    --no-path) ADD_PATH=0; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Opcion desconocida: $1" >&2; usage; exit 2 ;;
  esac
done

BIN_DEST="$INSTALL_DIR/lit-nx"

if [[ "$UNINSTALL" -eq 1 ]]; then
  if [[ -e "$BIN_DEST" || -L "$BIN_DEST" ]]; then
    rm -f "$BIN_DEST"
    echo "✓ lit-nx desinstalado de $BIN_DEST"
  else
    echo "ℹ lit-nx no estaba instalado en $BIN_DEST"
  fi
  exit 0
fi

if ! command -v curl >/dev/null 2>&1; then
  echo "Error: se requiere 'curl' para descargar lit-nx." >&2
  exit 1
fi

OS_NAME="$(uname -s)"
ARCH_NAME="$(uname -m)"
if [[ "$OS_NAME" != "Linux" ]]; then
  echo "Error: este script es para Linux/WSL (sistema detectado: $OS_NAME)." >&2
  exit 1
fi
if [[ "$ARCH_NAME" != "x86_64" && "$ARCH_NAME" != "amd64" ]]; then
  echo "Error: arquitectura no soportada actualmente ($ARCH_NAME). Se requiere x86_64." >&2
  exit 1
fi

normalize_ver() {
  local v="${1:-}"
  v="${v#v}"
  v="${v#V}"
  printf '%s' "${v%%[[:space:]]*}"
}

resolve_latest_tag() {
  # 1. Resolver mediante redireccion HTTP (evita rate limit de la API de GitHub)
  local effective_url tag=""
  effective_url="$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/${REPO_SLUG}/releases/latest" 2>/dev/null || true)"
  if [[ "$effective_url" == *"/releases/tag/"* ]]; then
    tag="${effective_url##*/releases/tag/}"
    tag="${tag%%\?*}"
    tag="${tag%%#*}"
  fi
  # 2. Fallback a la API de GitHub si el redirect no devolvio tag
  if [[ -z "$tag" ]]; then
    tag="$(curl -fsSL "https://api.github.com/repos/${REPO_SLUG}/releases/latest" 2>/dev/null \
      | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1 || true)"
  fi
  printf '%s' "$tag"
}

echo "→ Consultando la ultima release de ${REPO_SLUG}..."
LATEST_TAG="$(resolve_latest_tag)"
LATEST_VER="$(normalize_ver "$LATEST_TAG")"

if [[ -n "$LATEST_TAG" ]]; then
  DOWNLOAD_URL="https://github.com/${REPO_SLUG}/releases/download/${LATEST_TAG}/${ASSET_NAME}"
else
  DOWNLOAD_URL="https://github.com/${REPO_SLUG}/releases/latest/download/${ASSET_NAME}"
fi

# Detectar instalacion previa (instalar vs actualizar)
INSTALLED_VER=""
MODE="install"
if [[ -x "$BIN_DEST" ]]; then
  MODE="update"
  INSTALLED_VER="$(normalize_ver "$("$BIN_DEST" --version 2>/dev/null || true)")"
fi

ensure_shell_setup() {
  local shell_rc="$HOME/.bashrc"
  if [[ "${SHELL:-}" == *zsh ]]; then
    shell_rc="$HOME/.zshrc"
  fi

  local path_line="export PATH=\"${INSTALL_DIR}:\$PATH\""
  if [[ ":$PATH:" != *":$INSTALL_DIR:"* ]]; then
    if [[ "$ADD_PATH" -eq 1 ]]; then
      touch "$shell_rc"
      if ! grep -Fq "$INSTALL_DIR" "$shell_rc" 2>/dev/null; then
        printf '\n# lit-nx CLI\n%s\n' "$path_line" >> "$shell_rc"
        echo "✓ PATH de usuario agregado en $shell_rc"
      fi
      echo "→ Ejecuta 'source $shell_rc' o abre una nueva terminal para usar 'lit-nx'."
    else
      echo "⚠ $INSTALL_DIR no esta en tu PATH. Agrega a tu perfil:"
      echo "    $path_line"
    fi
  fi
}

if [[ "$MODE" == "update" && "$FORCE" -eq 0 && -n "$INSTALLED_VER" && -n "$LATEST_VER" && "$INSTALLED_VER" == "$LATEST_VER" ]]; then
  echo "✓ lit-nx v${INSTALLED_VER} ya esta instalado y actualizado en ${BIN_DEST}."
  ensure_shell_setup
  exit 0
fi

mkdir -p "$INSTALL_DIR"
TMP_FILE="$(mktemp "${INSTALL_DIR}/.lit-nx.tmp.XXXXXX")"
cleanup() { rm -f "$TMP_FILE"; }
trap cleanup EXIT

if [[ "$MODE" == "update" ]]; then
  echo "↻ Actualizando lit-nx (${INSTALLED_VER:+v${INSTALLED_VER} → }${LATEST_TAG:-latest})..."
else
  echo "↓ Instalando lit-nx ${LATEST_TAG:-latest} en ${BIN_DEST}..."
fi

curl -fL --progress-bar "$DOWNLOAD_URL" -o "$TMP_FILE"

if [[ ! -s "$TMP_FILE" ]]; then
  echo "Error: el archivo descargado esta vacio." >&2
  exit 1
fi

# Verificar cabecera ELF para evitar guardar paginas HTML de error
if ! head -c 4 "$TMP_FILE" | grep -q $'\x7fELF'; then
  echo "Error: el archivo descargado no parece un binario Linux valido." >&2
  exit 1
fi

chmod 755 "$TMP_FILE"
mv -f "$TMP_FILE" "$BIN_DEST"
trap - EXIT

FINAL_VER="$(normalize_ver "$("$BIN_DEST" --version 2>/dev/null || echo "$LATEST_VER")")"

if [[ "$MODE" == "update" ]]; then
  echo "✓ lit-nx actualizado correctamente${INSTALLED_VER:+ (v${INSTALLED_VER} → v${FINAL_VER})} en ${BIN_DEST}"
else
  echo "✓ lit-nx v${FINAL_VER} instalado correctamente en ${BIN_DEST}"
fi

# Si hay VS Code/Cursor disponible, instalar o actualizar la extension automaticamente
VSCODE_ARGS=(vscode install)
if [[ -n "$PROFILE_NAME" ]]; then
  VSCODE_ARGS+=(--profile "$PROFILE_NAME")
fi
"$BIN_DEST" "${VSCODE_ARGS[@]}" >/dev/null 2>&1 && echo "✓ Extension de VS Code sincronizada${PROFILE_NAME:+ (perfil: $PROFILE_NAME)}." || true

ensure_shell_setup
echo "→ Listo. Prueba ejecutando: lit-nx"
