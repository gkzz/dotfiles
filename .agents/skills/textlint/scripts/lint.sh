#!/bin/bash -p
set -eu
export PATH=/usr/bin:/bin
lang=${1:-}
case "$lang" in
  ja) rules=(preset-ja-technical-writing) ;;
  en) rules=(en-max-word-count write-good) ;;
  *) echo "Usage: bash lint.sh {ja|en} [--ignore-path FILE] PATH..." >&2; exit 2 ;;
esac
shift

if [[ ${1:-} == --ignore-path ]]; then
  if (( $# < 3 )) || [[ ! -f $2 || ! -r $2 ]]; then
    echo "Expected a readable ignore file and at least one target after --ignore-path" >&2
    exit 2
  fi
  ignore=$2
  shift 2
  set -- "--ignore-path=$ignore" -- "$@"
elif (( $# == 0 )); then
  echo "Usage: bash lint-$lang.sh [--ignore-path FILE] PATH..." >&2
  exit 2
else
  set -- -- "$@"
fi

# Keep the project's working directory so textlint reads its .textlintignore.
root=$(cd -P "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd -P)
cli="$root/node_modules/textlint/bin/textlint.js"
for rule in "${rules[@]}"; do
  if [[ ! -r "$cli" || ! -d "$root/node_modules/textlint-rule-$rule" ]]; then
    echo "Missing textlint dependencies in $root" >&2
    echo "Run there: mise exec -- pnpm install --frozen-lockfile --ignore-scripts" >&2
    exit 2
  fi
done

# Resolve mise only from the trusted installation paths, never the caller's PATH.
export PATH="$HOME/.local/bin:$root/.mise-ci/mise-bin:/home/linuxbrew/.linuxbrew/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
if ! node=$(cd "$root" && unset MISE_NODE_VERSION && MISE_CONFIG_FILE="$root/mise.toml" mise which node); then
  echo "Cannot resolve Node.js. Check mise and run mise install node in $root." >&2
  exit 2
fi
# Only expose the runtime environment needed for linting.
exec /usr/bin/env -i PATH=/usr/bin:/bin "$node" "$cli" \
  --rules-base-directory "$root/node_modules" \
  --config "$root/.config/textlint/.textlintrc.$lang.json" --format json "$@"
