#!/usr/bin/env bash
set -eu

if (( $# == 0 )); then
  echo "Usage: bash lint-ja.sh PATH..." >&2
  exit 2
fi

# Keep the project's working directory so textlint reads its .textlintignore.
root=$(cd -P "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd -P)
cli="$root/node_modules/textlint/bin/textlint.js"
if [[ ! -r "$cli" || ! -d "$root/node_modules/textlint-rule-preset-ja-technical-writing" ]]; then
  echo "Missing textlint dependencies in $root" >&2
  echo "Run there: mise exec -- pnpm install --frozen-lockfile" >&2
  exit 2
fi

if ! node=$(cd "$root" && unset MISE_NODE_VERSION && MISE_CONFIG_FILE="$root/mise.toml" mise which node); then
  echo "Cannot resolve Node.js. Check mise and run mise install node in $root." >&2
  exit 2
fi
exec "$node" "$cli" --config "$root/.config/textlint/.textlintrc.ja.json" --format json -- "$@"
