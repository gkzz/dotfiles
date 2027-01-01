#!/usr/bin/env bash
set -euo pipefail

: "${GH_TOKEN:?Set GH_TOKEN to a read-only GitHub token}"
git --version
gh --version

# Use a separate repository, never a worktree of the checkout running this test.
wt="$PWD/bin/worktree"
root="$(mktemp -d)"
trap 'rm -rf -- "$root"' EXIT
export HOME="$root" GH_CONFIG_DIR="$root/gh" GH_PROMPT_DISABLED=1
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_CONFIG_COUNT GITHUB_TOKEN

check_unauthenticated_cleanup() {
    local target=$1
    if env -u GH_TOKEN "$wt" cleanup . --apply >"$root/out" 2>"$root/err"; then
        echo 'Expected cleanup to fail without authentication' >&2
        exit 1
    fi
    grep -E 'gh auth login|GH_TOKEN' "$root/err"
    [[ -d $target && ! -s $root/out ]]
    echo 'Unauthenticated cleanup preserved the worktree'
}

check_authenticated_cleanup() {
    local target=$1 branch=$2 pr_head=$3 preview
    preview="$("$wt" cleanup .)"
    printf '%s\n' "$preview"
    [[ $preview == "Would remove $target ($branch)" && -d $target ]]
    "$wt" cleanup . --apply
    [[ ! -e $target && $(git rev-parse "refs/heads/$branch") == "$pr_head" ]]
    echo 'Authenticated cleanup removed only the temporary worktree and kept the branch'
}

test_merged_pr_cleanup() {
    local pr_number=172 branch=task/issue-171 pr_head target
    cd "$root"
    git init --quiet --template= --initial-branch=main repo
    cd repo
    git remote add origin https://github.com/gkzz/dotfiles.git
    git fetch --quiet --depth=1 origin "refs/pull/$pr_number/head"
    pr_head="$(git rev-parse FETCH_HEAD)"
    git checkout --quiet -B main "$pr_head"

    # Cleanup requires the exact PR head SHA even after a squash merge.
    target="$PWD-${branch#*/}"
    git worktree add --quiet -b "$branch" "$target" "$pr_head"
    [[ $(git -C "$target" rev-parse HEAD) == "$pr_head" ]]

    check_unauthenticated_cleanup "$target"
    check_authenticated_cleanup "$target" "$branch" "$pr_head"
}

test_merged_pr_cleanup
