#!/bin/bash -p
set -eu
export PATH=/usr/bin:/bin
lang=${1:-}
case "$lang" in
  ja) rules=(preset-ja-technical-writing) ;;
  en) rules=(en-max-word-count write-good) ;;
  *) echo "Usage: bash lint.sh {ja|en} [--dotfiles] [--ignore-path FILE] PATH..." >&2; exit 2 ;;
esac
shift
force_dotfiles=false
if [[ ${1:-} == --dotfiles ]]; then
  force_dotfiles=true
  shift
fi

if [[ ${1:-} == --ignore-path ]]; then
  if (( $# < 3 )) || [[ ! -f $2 || ! -r $2 ]]; then
    echo "Expected a readable ignore file and at least one target after --ignore-path" >&2
    exit 2
  fi
  ignore=$2
  shift 2
  set -- "--ignore-path=$ignore" -- "$@"
elif (( $# == 0 )); then
  echo "Usage: bash lint-$lang.sh [--dotfiles] [--ignore-path FILE] PATH..." >&2
  exit 2
else
  set -- -- "$@"
fi

# Keep the project's working directory so textlint reads its .textlintignore.
root=$(cd -P "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd -P)
cli="$root/node_modules/textlint/bin/textlint.js"
missing_dependencies() {
  echo "Missing textlint dependencies in $root" >&2
  echo "Run there: mise exec -- pnpm install --frozen-lockfile --ignore-scripts" >&2
  exit 2
}
[[ -r $cli ]] || missing_dependencies

# Resolve mise only from the trusted installation paths, never the caller's PATH.
export PATH="$HOME/.local/bin:$root/.mise-ci/mise-bin:/home/linuxbrew/.linuxbrew/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
if ! node=$(cd "$root" && unset MISE_NODE_VERSION && MISE_CONFIG_FILE="$root/mise.toml" mise which node); then
  echo "Cannot resolve Node.js. Check mise and run mise install node in $root." >&2
  exit 2
fi

# Only inspect the trusted caller's root. Unrestricted discovery also searches parents.
runtime=(/usr/bin/env -i PATH=/usr/bin:/bin "$node")
project_cli=(
  "${runtime[@]}" --require "$root/.agents/skills/textlint/scripts/project-resolver.cjs"
  "$cli" --rules-base-directory "$(pwd -P)"
)
if [[ $force_dotfiles == false ]]; then
  for config in .textlintrc{.cjs,.js,.json,.yaml,.yml,}; do
    if [[ -e $config || -L $config ]]; then
      if [[ ! -f $config || ! -r $config ]]; then
        echo "Cannot read project config: $config" >&2
        exit 2
      fi
      # rc-config-loader appends extensions itself, in the order above.
      exec "${project_cli[@]}" --config "$PWD/.textlintrc" --format json "$@"
    fi
  done

  # Let textlint extract the field, since --config package.json loads the entire file.
  if [[ -f package.json ]]; then
    has_config=$("${runtime[@]}" -e '
      const pkg = JSON.parse(require("node:fs").readFileSync("package.json", "utf8"));
      if (Object.hasOwn(pkg, "textlint") && (!pkg.textlint || typeof pkg.textlint !== "object" || Array.isArray(pkg.textlint))) {
        throw new Error("Expected a textlint object in package.json");
      }
      console.log(Object.hasOwn(pkg, "textlint"));
    ') || exit 2
    if [[ $has_config == true ]]; then
      exec "${project_cli[@]}" --format json "$@"
    fi
  fi
fi

for rule in "${rules[@]}"; do
  [[ -d "$root/node_modules/textlint-rule-$rule" ]] || missing_dependencies
done
exec "${runtime[@]}" "$cli" --rules-base-directory "$root/node_modules" \
  --config "$root/.config/textlint/.textlintrc.$lang.json" --format json "$@"
