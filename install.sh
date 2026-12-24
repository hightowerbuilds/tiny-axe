#!/bin/sh
# Install from a checkout with ./install.sh or from the public repo via stdin.
set -eu

install_tiny_axe() {
    if ! command -v python3 >/dev/null ||
        ! python3 -c 'import sys; sys.exit(sys.version_info < (3, 9))'; then
        echo "Tiny Axe needs Python 3.9 or newer. Install Python from python.org or run 'brew install python3', then retry." >&2
        exit 1
    fi

    bin="$HOME/.local/bin"
    target="$bin/tiny-axe"
    mkdir -p "$bin"
    if [ -e "$target" ] || [ -L "$target" ]; then
        if [ ! -f "$target" ] || [ -L "$target" ] ||
            ! grep -Fq -e 'A phone-sized Claude chat for Rex.' -e '# tiny-axe launcher, installed by' "$target"; then
            echo "Move the existing $target aside before installing Tiny Axe." >&2
            exit 1
        fi
    fi

    # Validate the new copy before replacing a working launcher.
    tmp=$(mktemp "$bin/.tiny-axe.XXXXXXXX")
    trap 'rm -f "$tmp"' EXIT
    trap 'exit 1' HUP INT TERM
    case "$0" in
        install.sh|*/install.sh) cp "$(dirname "$0")/tiny_axe.py" "$tmp" ;;
        *) curl -fsSL --retry 2 https://raw.githubusercontent.com/hightowerbuilds/tiny-axe/main/tiny_axe.py -o "$tmp" ;;
    esac
    grep -Fq 'A phone-sized Claude chat for Rex.' "$tmp" || {
        echo "The download did not contain Tiny Axe. Installation stopped." >&2
        exit 1
    }
    chmod 755 "$tmp"
    "$tmp" --help >/dev/null
    mv -f "$tmp" "$target"
    trap - EXIT HUP INT TERM

    echo "Installed $target"
    case ":$PATH:" in
        *":$bin:"*) echo "Try: tiny-axe --demo" ;;
        *) echo 'Try: ~/.local/bin/tiny-axe --demo'
           echo 'To run tiny-axe by name, add this line to your shell profile:'
           echo 'export PATH="$HOME/.local/bin:$PATH"' ;;
    esac
    if ! command -v claude >/dev/null && [ ! -x "$bin/claude" ]; then
        echo "For live chat, install Claude Code on this host: https://code.claude.com/docs/en/setup"
    fi
}

install_tiny_axe
