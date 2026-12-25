#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo 'Usage: bash setup/docker.sh [--dry-run|--apply|--check]'
  echo 'Default: preview Ubuntu 24.04 installation. Run --check as your Git user.'
}

fail() {
  echo "docker setup: $*" >&2
  exit 1
}

check_local_endpoint() {
  command -v docker >/dev/null || fail 'Docker CLI not found. See docs/USAGE.md#docker'
  local endpoint
  endpoint=$(docker context inspect --format "{{.Endpoints.docker.Host}}") ||
    fail "Cannot inspect the active Docker context."
  [[ $endpoint == unix:///* ]] || fail "Select a local Docker Unix socket. See docs/USAGE.md#docker"
  if [[ ${1:-} == --apply ]]; then
    case "$endpoint" in
      unix:///var/run/docker.sock|unix:///run/docker.sock) ;;
      *) fail "Use --check for custom Docker sockets. --apply requires the system Docker socket." ;;
    esac
  fi
}

check_connection() {
  check_local_endpoint "$@"
  docker info >/dev/null || {
    local status=$?
    echo "Check the daemon, context and user permissions. See docs/USAGE.md#docker" >&2
    return "$status"
  }
  echo 'Docker daemon is accessible.'
}

install_engine() {
  "$@" sudo apt-get update
  "$@" sudo apt-get install docker.io
  "$@" sudo systemctl enable --now docker.service
}

apply_engine() {
  local root=$1
  [[ -r $root/etc/os-release ]] || fail 'Ubuntu 24.04 required.'
  # shellcheck disable=SC1091
  . "$root/etc/os-release"
  [[ ${ID:-} == ubuntu && ${VERSION_ID:-} == 24.04 ]] || fail 'Ubuntu 24.04 required.'
  [[ -d $root/run/systemd/system ]] || fail 'Enable systemd first.'
  [[ -z ${DOCKER_HOST:-} && -z ${DOCKER_CONTEXT:-} ]] || fail 'Check DOCKER_HOST and DOCKER_CONTEXT first.'
  [[ ! -L $root/run/docker.sock && ! -L $root/var/run/docker.sock ]] ||
    fail 'Docker socket is a symbolic link. Use --check first.'
  if command -v docker >/dev/null; then
    check_local_endpoint --apply
  fi
  if [[ $(dpkg-query -W -f='${Status}' docker.io 2>/dev/null) == 'install ok installed' ]]; then
    command -v docker >/dev/null || fail 'Installed docker.io but Docker CLI not found.'
    sudo systemctl enable --now docker.service
  else
    if command -v docker >/dev/null || command -v dockerd >/dev/null || [[ -S $root/var/run/docker.sock ]]; then
      fail 'Existing Docker installation detected. Use --check first.'
    fi
    install_engine
  fi
  echo 'Docker service started. Checking access without sudo.'
  check_connection --apply
}

if [[ ${BASH_SOURCE[0]} != "$0" ]]; then
  return 0
fi

if (( $# > 1 )); then
  usage >&2
  exit 2
fi

case "${1:---dry-run}" in
  --dry-run) install_engine echo ;;
  --check) check_connection ;;
  --help|-h) usage ;;
  --apply)
    (( EUID != 0 )) || fail 'Run as your Git user, without sudo.'
    apply_engine ""
    ;;
  *) usage >&2; exit 2 ;;
esac
