alias ll='ls -alF'
alias la='ls -A'
alias l='ls -CF'
alias npm='echo "npm is blocked. Use pnpm instead." >&2 && false'
alias npx='echo "npx is blocked. Use pnpm dlx instead." >&2 && false'

if command -v notify-send >/dev/null 2>&1; then
    alias alert='notify-send --urgency=low -i "$([ $? = 0 ] && echo terminal || echo error)" "$(history | tail -n1 | sed -e '\''s/^\s*[0-9]\+\s*//;s/[;&|]\s*alert$//'\'')"'
fi

peco-cd() {
    command -v ghq >/dev/null 2>&1 || return 1
    command -v peco >/dev/null 2>&1 || return 1

    local dir
    dir="$(ghq list --full-path "$@" | peco)" || return 1
    [ -n "$dir" ] && cd "$dir" || return 1
}

alias ghql='peco-cd'

worktree() {
    if [[ $# != 2 || $1 != create || -z $2 ]]; then
        echo 'Usage: worktree create <repo|owner/repo>' >&2
        return 2
    fi

    local repo target common base
    repo="$(ghq list --exact --full-path -- "$2")" || return 1
    if [[ -z $repo ]]; then
        echo "Repository not found: $2" >&2
        return 1
    elif [[ $repo == *$'\n'* ]]; then
        printf 'Multiple repositories found. Specify owner/repo:\n%s\n' "$repo" >&2
        return 1
    fi

    target="${repo}-dev"
    if [[ -e $target || -L $target ]]; then
        common="$(git -C "$repo" rev-parse --path-format=absolute --git-common-dir)" || return 1
        if [[ -L $target || ! -f $target/.git ||
              ! $target -ef "$(git -C "$target" rev-parse --show-toplevel)" ||
              ! $common -ef "$(git -C "$target" rev-parse --path-format=absolute --git-common-dir)" ]]; then
            echo "Not a worktree of $repo: $target" >&2
            return 1
        fi
    else
        git -C "$repo" fetch origin || return 1
        base="$(git -C "$repo" symbolic-ref -q refs/remotes/origin/HEAD)" || base=refs/remotes/origin/main
        git -C "$repo" worktree add --detach "$target" "$base" || return 1
    fi
    cd -- "$target" || return 1
}
