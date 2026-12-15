#!/bin/bash -p
set -eu
export PATH="/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin:/home/linuxbrew/.linuxbrew/bin:$HOME/.docker/bin:$HOME/.local/bin"

if (( $# < 2 )) || [[ $1 != ja && $1 != en ]]; then
  echo "Usage: bash lint-docker.sh {ja|en} [--ignore-path FILE] FILE..." >&2
  exit 2
fi
lang=$1
shift
ignore=.textlintignore
if [[ $1 == --ignore-path ]]; then
  if (( $# < 3 )) || [[ -z ${2#./} ]]; then
    echo "Expected an ignore file and at least one target after --ignore-path" >&2
    exit 2
  fi
  ignore=${2#./}
  shift 2
elif [[ ! -e $ignore && ! -L $ignore ]]; then
  ignore=
fi

# Copy only regular files inside the project, never the checkout or its dependencies.
stage=$(mktemp -d /tmp/textlint.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/work"
stage_file() {
  local file=$1 part=$1 dest=${2:-$1}
  case "/$file/" in
    *//*|*/../*|*/./*) echo "Invalid relative path: $file" >&2; exit 2 ;;
  esac
  while [[ ! -L "$part" ]]; do
    if [[ $part != */* ]]; then
      if [[ -f $file ]]; then
        mkdir -p "$stage/work/$(dirname "./$dest")"
        cp -P "./$file" "$stage/work/$dest"
        chmod 644 "$stage/work/$dest"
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
if [[ -n $ignore ]]; then
  stage_file "$ignore" .textlintignore
fi
chmod -R a+rX "$stage/work"

image=dotfiles-textlint:local
if ! command -v docker >/dev/null; then
  echo "Docker CLI not found. Install Docker to run isolated linting." >&2
  exit 2
fi
if ! docker info >/dev/null; then
  echo "Cannot connect to the Docker daemon. Check the daemon and access permissions." >&2
  exit 2
fi
if ! image_id=$(docker image ls --quiet "$image"); then
  echo "Cannot list Docker images." >&2
  exit 2
fi
if [[ -z $image_id ]]; then
  echo "Missing Docker image: $image" >&2
  echo "From the trusted dotfiles root, run: docker build -f .config/textlint/Dockerfile -t $image ." >&2
  exit 2
fi

docker run --rm --pull=never --network none --read-only --user 1000:1000 \
  --cap-drop ALL --security-opt no-new-privileges \
  --memory 512m --cpus 1 --pids-limit 64 \
  --mount "type=bind,src=$stage/work,dst=/work,readonly" \
  "$image" --config "/opt/textlint/.textlintrc.$lang.json" -- "${files[@]}"
