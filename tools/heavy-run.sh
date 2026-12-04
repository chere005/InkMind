#!/bin/sh
set -eu
. "$(dirname "$0")/heavy-lock.sh"
heavy_lock "ScriptMind $*"
"$@"
