#!/bin/bash -p
exec /bin/bash -p "$(/usr/bin/dirname "${BASH_SOURCE[0]}")/lint.sh" en "$@"
