#!/bin/sh
# One-shot two-host run: rig up as root, tests as you, rig down.
# Usage: sh test/netns-run.sh [test file...] (default: test/netns.js)
set -e

[ "$(id -u)" -ne 0 ] || { echo "run as your normal user; the script sudoes for the rig only" >&2; exit 1; }

dir=$(CDPATH= cd "$(dirname "$0")" && pwd)
vars=$(sudo sh "$dir/netns.sh" up)
trap 'sudo sh "$dir/netns.sh" down' EXIT INT TERM

cd "$dir/.."
[ $# -gt 0 ] || set -- test/netns.js
env $vars npx brittle-bare "$@"
