#!/usr/bin/env bash
set -eu

link="${HOME:?}/.dotfiles"
if [[ -L "$link" || -e "$link" ]]; then
    if [[ ! -L "$link" || ! "$link" -ef "${DOTFILES:?}" ]]; then
        printf 'Refusing to apply changes: %s is not a symlink to %s. Check the active checkout first.\n' "$link" "$DOTFILES" >&2
        exit 1
    fi
fi
