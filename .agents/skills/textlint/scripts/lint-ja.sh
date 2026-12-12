#!/usr/bin/env bash
set -eu

if (( $# == 0 )); then
  echo "Usage: bash lint-ja.sh PATH..." >&2
  exit 2
fi

# Keep the project's working directory so textlint reads its .textlintignore.
root=$(cd -P "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd -P)
exec "$root/node_modules/.bin/textlint" --config "$root/.config/textlint/.textlintrc.ja.json" -- "$@"
