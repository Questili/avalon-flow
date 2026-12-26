#!/usr/bin/env bash
# Stage this file as /root/install.sh from the checked release. No login or pairing tokens here.
set -euo pipefail
usage() {
  echo "Usage: install.sh [--dry-run] [--api-key-only] [--support-email <address>] <commit SHA>" >&2
  exit 2
}
dry=no
keys_only="${AVALON_API_KEY_ONLY:-false}"
shopt -s nocasematch
case "$keys_only" in
  1|true|yes|on) keys_only=true ;;
  0|false|no|off) keys_only=false ;;
  *) echo "AVALON_API_KEY_ONLY must be a boolean." >&2; exit 2 ;;
esac
shopt -u nocasematch
# What Settings → Help & guides → Support & diagnostics shows; AVALON_SUPPORT_EMAIL in root's environment works too.
support="${AVALON_SUPPORT_EMAIL:-support@avalonflow.com}"
while [ "$#" -gt 1 ]; do
  case "$1" in
    --dry-run) dry=yes ;;
    --api-key-only) keys_only=true ;;
    --support-email) support="$2"; shift ;;
    *) usage ;;
  esac
  shift
done
if [ "$#" -ne 1 ] || ! [[ "$1" =~ ^[0-9a-f]{7,40}$ ]]; then usage; fi
commit="$1"
# The server shows only a plain address (parseAvalonSupportContact), and this one goes into an env file.
if [ "${#support}" -gt 254 ] || ! [[ "$support" =~ ^[A-Za-z0-9_.+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$ ]]; then
  echo "The support address must be a plain email address, like support@avalonflow.com." >&2
  exit 2
fi
if id kin >/dev/null 2>&1 && ! id avalon >/dev/null 2>&1; then
  echo "This host was set up as Kin and has its data under the kin account. Don't install beside it:" >&2
  echo "follow \"A host from before the rename\" in ops/avalon/host/README.md." >&2
  exit 1
fi
repo=https://github.com/Questili/avalon-flow
root=/root/avalon-ops
host="$root/ops/avalon/host"
packages=(ca-certificates curl sudo git gh git-filter-repo gitleaks sqlite3 pkg-config libsecret-1-dev gcc)

# As in setup.sh, don't give avalon root's terminal, working directory or environment.
avalon() {
  # shellcheck disable=SC2016 # expand HOME and arguments only inside avalon's shell.
  setsid -w sudo -u avalon -H env -i HOME=/home/avalon USER=avalon LOGNAME=avalon \
    PATH=/home/avalon/.local/bin:/home/avalon/.local/share/mise/shims:/usr/local/bin:/usr/bin:/bin \
    bash -euo pipefail -c 'cd "$HOME"; exec "$@"' bash "$@" </dev/null
}

# Ubuntu's system Node may be too old for the runner. Never use a binary from avalon's home as root.
runner_node() (
  local arch archive url stage
  case "$(uname -m)" in
    x86_64) arch=x64 ;;
    aarch64) arch=arm64 ;;
    *) echo "Use an amd64 or arm64 Ubuntu host." >&2; exit 1 ;;
  esac
  archive="node-v$node-linux-$arch.tar.gz"
  url="https://nodejs.org/dist/v$node"
  stage="$(mktemp -d /root/avalon-node.XXXXXX)"
  trap 'rm -rf "$stage"' EXIT
  cd "$stage"
  curl -fsSLO "$url/$archive"
  curl -fsSL "$url/SHASUMS256.txt" | awk -v file="$archive" '$2 == file' | sha256sum -c -
  tar --no-same-owner -xzf "$archive"
  ln -sfnT "$stage/node-v$node-linux-$arch/bin/node" /root/avalon-runner-node
  trap - EXIT
  rm "$archive"
)

echo "0. Root: check Ubuntu 24.04, apt packages (${packages[*]}), /root/avalon-ops on main at $commit and root Node/npm."
if [ "$dry" = no ]; then
  if [ "$EUID" != 0 ] || ! grep -qx 'ID=ubuntu' /etc/os-release || ! grep -qx 'VERSION_ID="24.04"' /etc/os-release; then
    echo "Run as root on Ubuntu 24.04." >&2
    exit 1
  fi
  cd /root
  for package in "${packages[@]}"; do
    if [ "$(dpkg-query -W -f='${Status}' "$package" 2>/dev/null)" != 'install ok installed' ]; then
      apt-get update
      DEBIAN_FRONTEND=noninteractive apt-get install -y "${packages[@]}"
      break
    fi
  done
  if [ ! -d "$root/.git" ]; then git init -b main "$root"; fi
  if ! git -C "$root" remote get-url origin >/dev/null 2>&1; then git -C "$root" remote add origin "$repo"; fi
  [ "$(git -C "$root" remote get-url origin)" = "$repo" ] && [ "$(git -C "$root" branch --show-current)" = main ] &&
    [ -z "$(git -C "$root" status --porcelain)" ] || { echo "Expected a clean Avalon Flow main clone in $root." >&2; exit 1; }
  git -C "$root" fetch origin main
  sha="$(git -C "$root" rev-parse --verify "$commit^{commit}")"
  git -C "$root" merge-base --is-ancestor "$sha" origin/main
  git -C "$root" merge --ff-only "$sha"
  [ "$(git -C "$root" rev-parse HEAD)" = "$sha" ] || { echo "Root clone is ahead; use the manual fallback." >&2; exit 1; }
  git -C "$root" branch -u origin/main main
  node="$(sed -n '/"engines"/,/}/s/.*"node": *"\([^"]*\)".*/\1/p' "$root/package.json")"
  [[ "$node" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
  if [ "$(/root/avalon-runner-node -v 2>/dev/null)" != "v$node" ] || [ ! -x "$(dirname "$(readlink -f /root/avalon-runner-node)")/npm" ]; then runner_node; fi
  cd /
fi

echo "1. Root: setup.sh --prepare checks users, sandbox, linger, sleep, units and policy; installs missing parts."
if [ "$dry" = no ]; then "$host/setup.sh" --prepare; fi

echo "2. avalon: check mise, global engines.node, vp, claude, codex, opencode and agy versions; install missing tools and refresh shims."
if [ "$dry" = no ]; then
  vp="$(sed -n 's/^  vite-plus: \([0-9.]*\)$/\1/p' "$root/pnpm-workspace.yaml")"
  [[ "$vp" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
  # shellcheck disable=SC2016 # the positional arguments belong to avalon's shell.
  avalon bash -euo pipefail -c '
    mise --version >/dev/null 2>&1 || curl -fsSL https://mise.run | sh
    [ "$(node -v 2>/dev/null)" = "v$1" ] || mise use -g "node@$1"
    mise reshim
    # The npm package alone cannot build: its vp finds no package manager and loads a second
    # copy of the test runner. Use the Vite+ installer, placed as .devcontainer/on-create.sh does.
    export VP_BIN_DIR="$HOME/.local/share/vite-plus/bin" VP_DATA_DIR="$HOME/.local/share/vite-plus"
    export VP_CACHE_DIR="$HOME/.cache/vite-plus"
    if [ ! -x "$VP_BIN_DIR/vp" ]; then
      installer="$(mktemp)"
      curl -fsSL https://vite.plus -o "$installer"
      VP_VERSION="$2" VP_NODE_MANAGER=no bash "$installer"
      rm -f "$installer"
    fi
    mkdir -p "$HOME/.local/bin"
    ln -sfn "$VP_BIN_DIR/vp" "$HOME/.local/bin/vp"
    vp --version >/dev/null
    claude --version >/dev/null 2>&1 || curl -fsSL https://claude.ai/install.sh | bash
    codex --version >/dev/null 2>&1 || curl -fsSL https://chatgpt.com/codex/install.sh | CODEX_NON_INTERACTIVE=1 sh
    export PATH="$PATH:$HOME/.opencode/bin"
    for binary in opencode agy; do
      "$binary" --version >/dev/null 2>&1 && continue
      if [ "$binary" = agy ]; then
        curl -fsSL https://antigravity.google/cli/install.sh | bash || true
      else
        curl -fsSL https://opencode.ai/install | bash -s -- --no-modify-path || true
      fi
      "$binary" --version >/dev/null 2>&1 ||
        echo "Warning: $binary unavailable on $(uname -sm). Try installing it later in AI accounts." >&2
    done
    mise reshim
  ' bash "$node" "$vp"
fi

if [ "$keys_only" = true ]; then echo "   Set AVALON_API_KEY_ONLY=true in ~/.t3/service.env."; fi
echo "3. avalon: clone main if ~/t3code is absent; copy .env.example only if .env is missing; add AVALON_SUPPORT_EMAIL=$support to ~/.t3/service.env only if it sets none; update.sh $commit checks avalon-current before building, testing and starting."
if [ "$dry" = no ]; then
  # An AVALON_SUPPORT_EMAIL line already there, even an empty one, is the operator's and stays.
  # shellcheck disable=SC2016 # the positional arguments belong to avalon's shell.
  avalon bash -eu -c '
    [ -d t3code/.git ] || git clone --branch main "$1" t3code
    env_file=.t3/service.env
    if ! grep -Eqs "^[[:space:]]*(export[[:space:]]+)?AVALON_SUPPORT_EMAIL[[:space:]]*=" "$env_file"; then
      mkdir -p -m 700 .t3
      (
        umask 077
        if [ -s "$env_file" ] && [ -n "$(tail -c1 "$env_file")" ]; then echo >>"$env_file"; fi
        echo "AVALON_SUPPORT_EMAIL=$3" >>"$env_file"
      )
      echo "Added AVALON_SUPPORT_EMAIL=$3 to ~/.t3/service.env; a server already running shows it after its next restart."
    fi
    if [ "$4" = true ]; then
      sed -i -E "/^[[:space:]]*(export[[:space:]]+)?AVALON_API_KEY_ONLY[[:space:]]*=/d" "$env_file"
      printf "\nAVALON_API_KEY_ONLY=true\n" >>"$env_file"
    fi
    cd t3code
    [ -f .env ] || cp .env.example .env
    exec ops/avalon/host/update.sh "$2"
  ' bash "$repo" "$sha" "$support" "$keys_only"
fi

echo "4. Root: rerun setup.sh at the same commit; reconcile and verify tools, build, services, backups and sandbox."
echo "   avalon: health.sh checks service, port, running commit, migrations, sandbox, backup age, disk and AI sign-in."
public="${AVALON_PUBLIC_URL:-}"
service_env="${AVALON_SERVICE_ENV:-/home/avalon/.t3/service.env}"
if [ -z "$public" ] && [ -r "$service_env" ]; then
  public="$(sed -nE "s/^[[:space:]]*(export[[:space:]]+)?AVALON_PUBLIC_URL[[:space:]]*=[[:space:]]*['\"]?([^'\"]*)['\"]?[[:space:]]*$/\\2/p" "$service_env" | tail -n1)"
fi
if [ "$dry" = yes ]; then
  if [ -n "$public" ] && [[ "$public" =~ ^https://[a-zA-Z0-9.-]+(:[0-9]+)?/?$ ]]; then
    echo 'Next steps (in order):'
    echo '  1. Configure nightly backups in ~/.config/avalon/backup.env as avalon before giving the owner access.'
    echo "  2. Create the first pairing link (as avalon): ~/.local/share/mise/shims/node ~/avalon-current/apps/server/dist/bin.mjs auth pairing create --base-url ${public%/} --ttl 30m --base-dir ~/.t3"
    echo '  3. Owner signs in under Settings → AI accounts.'
  else
    echo 'Next steps (in order):'
    echo '  1. Set a public HTTPS address (as root): sudo /root/avalon-ops/ops/avalon/host/public-address.sh <dns-name>'
    echo '  2. Configure nightly backups in ~/.config/avalon/backup.env as avalon before giving the owner access.'
    echo '  3. Create the first pairing link (as avalon): ~/.local/share/mise/shims/node ~/avalon-current/apps/server/dist/bin.mjs auth pairing create --base-url https://<dns-name> --ttl 30m --base-dir ~/.t3'
    echo '  4. Owner signs in under Settings → AI accounts.'
  fi
  exit 0
fi

# setup.sh treats an unset backup destination as a failed checklist item. Defer only that
# exact item during first pairing/sign-in. The doctor still checks configured backups.
result=0
checklist="$("$host/setup.sh")" || result=$?
printf '%s\n' "$checklist"
if [ "$result" = 1 ] &&
  [ "$(printf '%s\n' "$checklist" | grep '^  ✗ ')" = '  ✗ backup destination set (~/.config/avalon/backup.env)' ] &&
  [[ "$checklist" == *"  ✓ T3 policy installed ("* ]]; then
  echo 'Before team use, configure nightly backups in ~/.config/avalon/backup.env as avalon.'
  result=0
fi
avalon ./t3code/ops/avalon/host/health.sh --bootstrap || result=1
if [ "$result" != 0 ]; then
  echo "Host checks failed; follow the steps above and rerun health.sh."
  exit 1
fi
