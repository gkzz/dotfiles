#!/usr/bin/env bash
set -eu

check_link() {
    local operation=$1 link=$2 source=$3
    if [[ ! -L "$link" || ! "$link" -ef "$source" ]]; then
        printf 'Refusing to run %s-apply: %s must be a symlink to %s. Check the active checkout first.\n' "$operation" "$link" "$source" >&2
        exit 1
    fi
}

link="${HOME:?}/.dotfiles"
case "${1:-}" in
    install|uninstall) ;;
    *) printf 'Usage: %s install|uninstall\n' "$0" >&2; exit 2 ;;
esac

if [[ "$1" == uninstall || -L "$link" || -e "$link" ]]; then
    check_link "$1" "$link" "${DOTFILES:?}"
    exit 0
fi

# A missing ~/.dotfiles can also mean a partial install. Leave regular
# files to mise, but never redirect a surviving link from another checkout.
check_remaining_link() {
    local dest="$HOME/$1"
    if [[ -L "$dest" ]]; then
        check_link install "$dest" "${DOTFILES:?}/${2:-$1}"
    fi
}

check_remaining_link .local/bin/worktree bin/worktree
check_remaining_link .bashrc
check_remaining_link .bash_profile
check_remaining_link .gitconfig
check_remaining_link .config/mise/config.toml mise.toml
for skill in "${DOTFILES:?}"/.agents/skills/*; do
    [[ -d "$skill" ]] || continue
    check_remaining_link ".agents/skills/${skill##*/}"
done
