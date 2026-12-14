#!/bin/bash -p
set -eu
export PATH="/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin:/home/linuxbrew/.linuxbrew/bin:$HOME/.docker/bin:$HOME/.local/bin"

if (( $# < 2 )) || [[ $1 != ja && $1 != en ]]; then
  echo "Usage: bash lint-docker.sh {ja|en} FILE..." >&2
  exit 2
fi
lang=$1
shift

# Copy only regular files inside the project, never the checkout or its dependencies.
stage=$(mktemp -d /tmp/textlint.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/work"
stage_file() {
  local file=$1 part=$1
  case "/$file/" in
    *//*|*/../*|*/./*) echo "Invalid relative path: $file" >&2; exit 2 ;;
  esac
  while [[ ! -L "$part" ]]; do
    if [[ $part != */* ]]; then
      if [[ -f $file ]]; then
        mkdir -p "$stage/work/$(dirname "./$file")"
        cp -P "./$file" "$stage/work/$file"
        chmod 644 "$stage/work/$file"
        return
      fi
      break
    fi
    part=${part%/*}
  done
  echo "Expected a regular file without symlinks: $file" >&2
  exit 2
}

files=()
for path in "$@"; do
  file=${path#./}
  case "$file" in
    *.md|*.markdown|*.txt) ;;
    *) echo "Expected Markdown or text: $path" >&2; exit 2 ;;
  esac
  stage_file "$file"
  files+=("./$file")
done
if [[ -e .textlintignore || -L .textlintignore ]]; then
  stage_file .textlintignore
fi
chmod -R a+rX "$stage/work"

docker run --rm --pull=never --network none --read-only --user 1000:1000 \
  --cap-drop ALL --security-opt no-new-privileges \
  --memory 512m --cpus 1 --pids-limit 64 \
  --mount "type=bind,src=$stage/work,dst=/work,readonly" \
  dotfiles-textlint:local --config "/opt/textlint/.textlintrc.$lang.json" -- "${files[@]}"
