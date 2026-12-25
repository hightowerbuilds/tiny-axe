#!/bin/sh
# Installs Tiny Axe on a Linux computer or a Mac, for you alone and without sudo:
#
#   curl -fsSL https://raw.githubusercontent.com/hightowerbuilds/tiny-axe/main/install.sh | sh
#
# Then run `tiny-axe-tui`. Run this again to update. It puts everything in ~/.local/share/tiny-axe,
# with a link in ~/.local/bin. Erlang, Elixir and Node come along only where this computer has none
# that are recent enough; every download is checked against the publisher's own checksum.
set -eu

OTP=28.5.0.11
ELIXIR=1.19.7
NODE=26.15.1
base="$HOME/.local/share/tiny-axe"
runtime="$base/runtime"
repo=${TINY_AXE_REPO:-https://github.com/hightowerbuilds/tiny-axe.git}

say() { printf '%s\n' "$*"; }
fail() { printf '%s\n' "$*" >&2; exit 1; }
has() { command -v "$1" >/dev/null 2>&1; }

# Runs only once the whole script has arrived.
main() {
  [ "$(id -u)" != 0 ] || [ -n "${TINY_AXE_ROOT:-}" ] || fail "Run this as yourself, not with sudo: agents work as the user who installs it."
  need=
  for tool in git curl tar; do has "$tool" || need="$need $tool"; done
  has ps || need="$need procps"
  [ -z "$need" ] || fail "First install:$need
  Ubuntu, Debian, Mint:  sudo apt install$need
  Fedora:                sudo dnf install$need
  Arch:                  sudo pacman -S$need"

  # In a copy of the repository, that copy is used as it is.
  here=$(cd "$(dirname "$0")" 2>/dev/null && pwd -P || true)
  if [ -f "$here/install.sh" ] && [ -d "$here/bridge_ex" ]; then
    app=$here
  else
    app="$base/app"
    mkdir -p "$base"
    if [ -d "$app/.git" ]; then
      say "Updating Tiny Axe…"
      git -C "$app" pull -q --ff-only || fail "Couldn’t update $app. If you changed something there, undo that first."
    else
      say "Downloading Tiny Axe…"
      git clone -q --depth 1 "$repo" "$app"
    fi
  fi

  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  PATH="$runtime/otp/bin:$runtime/elixir/bin:$PATH:$runtime/node/bin"
  export PATH
  elixir_ready || install_elixir
  node_ready || install_node

  say "Building the bridge…"
  export LANG="${LANG:-C.UTF-8}"
  (cd "$app/bridge_ex" && mix local.hex --force --if-missing && mix local.rebar --force --if-missing &&
    mix deps.get && mix compile) > "$tmp/build.log" 2>&1 || { tail -40 "$tmp/build.log" >&2; fail "Couldn’t build the bridge."; }

  "$app/bin/install"
  firewall
  say ""
  case ":$PATH:" in *":$HOME/.local/bin:"*) run=tiny-axe-tui ;; *) run="$HOME/.local/bin/tiny-axe-tui" ;; esac
  say "Next: run $run, press 2 for its phone screen, then in the phone app open"
  say "settings and scan that code. This computer then shows up beside your others."
}

elixir_ready() {
  has mix && has erl && elixir -e '
    otp = String.to_integer(System.otp_release())
    # Some systems leave parts of Erlang out.
    whole = Enum.all?([:ssl, :public_key, :inets, :crypto, :xmerl], &(:code.lib_dir(&1) != {:error, :bad_name}))
    System.halt(if whole and Version.match?(System.version(), "~> 1.19") and otp >= 27, do: 0, else: 1)' >/dev/null 2>&1
}

node_ready() { has node && node -e 'process.exit(parseInt(process.versions.node) >= 20 ? 0 : 1)' 2>/dev/null; }

chip() {
  case $(uname -m) in
    x86_64|amd64) echo "$1" ;;
    aarch64|arm64) echo "$2" ;;
    *) fail "Tiny Axe has no ready-made Elixir for this processor ($(uname -m)). Install Elixir 1.19 or later, then run this again." ;;
  esac
}

# download URL FILE SHA256
download() {
  curl -fsSL --retry 3 -o "$2" "$1" || fail "Couldn’t download $1"
  if has sha256sum; then sum=$(sha256sum "$2"); else sum=$(shasum -a 256 "$2"); fi
  [ "${sum%% *}" = "$3" ] || fail "The download from $1 was damaged or changed, so it wasn’t used."
}

# Puts a finished folder in place of an old one.
place() { mkdir -p "$runtime"; rm -rf "$runtime/$2"; mv "$1" "$runtime/$2"; }

install_elixir() {
  [ "$(uname -s)" = Linux ] || fail "Tiny Axe needs Elixir 1.19 or later: brew install elixir"
  # The Erlang builds are named after the Ubuntu they were made on, and run wherever the system's
  # C library is at least as new.
  glibc=$(getconf GNU_LIBC_VERSION 2>/dev/null | sed 's/.* //' || true)
  minor=${glibc#2.}
  case $minor in ''|*[!0-9]*) minor=0 ;; esac
  if [ "$minor" -ge 39 ]; then
    system=24.04
    sum=$(chip 711a63b88b2d8732613e3cba3a679de798eec8c77f3fee09258bb5a7119f9d37 0f289b79ad5b73fb206107a0826b1447011412198ae663180625b7683380ec6d)
  elif [ "$minor" -ge 35 ]; then
    system=22.04
    sum=$(chip 52b4f164afb4b6d5e747259c3d9e133141e33ae81fd2c2ce3a8e3b9320023970 9f1218138cc54f936c81c81ca81971320f2da49d6c1816dc210a88f173e295a4)
  else
    fail "This Linux is too old for the ready-made Elixir. Install Elixir 1.19 or later yourself, then run this again."
  fi
  arch=$(chip amd64 arm64)
  say "Downloading Erlang and Elixir…"
  download "https://builds.hex.pm/builds/otp/$arch/ubuntu-$system/OTP-$OTP.tar.gz" "$tmp/otp.tgz" "$sum"
  mkdir "$tmp/otp" && tar xzf "$tmp/otp.tgz" --strip-components 1 -C "$tmp/otp"
  place "$tmp/otp" otp
  # Erlang's scripts hold the folder they are in.
  (cd "$runtime/otp" && ./Install -minimal "$PWD" >/dev/null)
  (cd "$tmp" && "$runtime/otp/bin/erl" -noshell -eval 'crypto:strong_rand_bytes(1), halt().') > "$tmp/erl.log" 2>&1 ||
    { rm -rf "$runtime/otp"; no_erlang; }

  download "https://github.com/elixir-lang/elixir/releases/download/v$ELIXIR/elixir-otp-28.zip" "$tmp/elixir.zip" 3e76be45d819bc65f238c308ad29bcc91e06effeb6508a92f57dd65f48371e5c
  # Erlang unpacks it, so unzip isn't needed.
  mkdir "$tmp/elixir"
  (cd "$tmp/elixir" && "$runtime/otp/bin/erl" -noshell -eval '{ok, _} = zip:extract("../elixir.zip"), halt().' >/dev/null)
  chmod +x "$tmp/elixir/bin/"*
  place "$tmp/elixir" elixir
  hash -r 2>/dev/null || true
  elixir_ready || fail "Elixir was installed but doesn’t run here."
}

no_erlang() {
  if grep -q 'libcrypto.so.3' "$tmp/erl.log" && has pacman; then
    fail "One more thing is needed, OpenSSL 3. Install it, then run this again:
  sudo pacman -S openssl-3"
  fi
  cat "$tmp/erl.log" >&2
  fail "
The ready-made Erlang doesn’t run on this Linux. Install Elixir 1.19 or later from your system, then run this again.
  Fedora:  sudo dnf install elixir erlang
  Others:  https://elixir-lang.org/install.html"
}

# Claude's tool that asks the phone before each edit runs in Node, and Codex installs with it.
install_node() {
  [ "$(uname -s)" = Linux ] || { say "Install Node.js too, for Claude in project folders: brew install node"; return 0; }
  say "Downloading Node.js…"
  name="node-v$NODE-linux-$(chip x64 arm64)"
  sum=$(curl -fsSL "https://nodejs.org/dist/v$NODE/SHASUMS256.txt" | awk -v f="$name.tar.gz" '$2 == f { print $1 }')
  download "https://nodejs.org/dist/v$NODE/$name.tar.gz" "$tmp/node.tgz" "$sum"
  mkdir "$tmp/node" && tar xzf "$tmp/node.tgz" --strip-components 1 -C "$tmp/node"
  place "$tmp/node" node
}

firewall() {
  if [ -r /etc/ufw/ufw.conf ] && grep -q '^ENABLED=yes' /etc/ufw/ufw.conf; then
    say ""
    say "This computer’s firewall is on. So the phone can reach it at home: sudo ufw allow 8787/tcp"
  elif has firewall-cmd && firewall-cmd --state >/dev/null 2>&1; then
    say ""
    say "This computer’s firewall is on. So the phone can reach it at home:"
    say "  sudo firewall-cmd --add-port=8787/tcp --permanent && sudo firewall-cmd --reload"
  fi
}

main "$@"
