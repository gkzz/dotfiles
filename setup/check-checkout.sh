#!/usr/bin/env bash
set -eu

link="${HOME:?}/.dotfiles"
case "${1:-}" in
    install)
        # Only the initial install can proceed without a checkout link.
        if [[ ! -L "$link" && ! -e "$link" ]]; then
            exit 0
        fi
        ;;
    uninstall) ;;
    *) printf 'Usage: %s install|uninstall\n' "$0" >&2; exit 2 ;;
esac

if [[ ! -L "$link" || ! "$link" -ef "${DOTFILES:?}" ]]; then
    printf 'Refusing to run %s-apply: %s must be a symlink to %s. Check the active checkout first.\n' "$1" "$link" "$DOTFILES" >&2
    exit 1
fi
