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

cd "$root"
git init --quiet --template= --initial-branch=main repo
cd repo
git remote add origin https://github.com/gkzz/dotfiles.git
git fetch --quiet --depth=1 origin refs/pull/172/head
git checkout --quiet -B main FETCH_HEAD
head="$(git rev-parse HEAD)"
target="$PWD-issue-171"
git worktree add --quiet -b task/issue-171 "$target" HEAD

# No stored credentials or fallback token should be available to gh.
if env -u GH_TOKEN "$wt" cleanup . --apply >"$root/out" 2>"$root/err"; then
    echo 'Expected cleanup to fail without authentication' >&2
    exit 1
fi
grep -E 'gh auth login|GH_TOKEN' "$root/err"
[[ -d $target && ! -s $root/out ]]
echo 'Unauthenticated cleanup preserved the worktree'

preview="$("$wt" cleanup .)"
printf '%s\n' "$preview"
[[ $preview == "Would remove $target (task/issue-171)" && -d $target ]]
"$wt" cleanup . --apply
[[ ! -e $target && $(git rev-parse refs/heads/task/issue-171) == "$head" ]]
echo 'Authenticated cleanup removed only the temporary worktree and kept the branch'
