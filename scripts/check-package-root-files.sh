#!/usr/bin/env sh

set -eu

stray=$(git ls-files 'apps/*/*' 'packages/*/*' | grep -E '^(apps|packages)/[^/]+/[^/]+\.(ts|tsx|mts|js|mjs|cjs)$' | grep -vE '/[^/]+\.config\.(ts|mts|js|mjs|cjs)$|/next-env\.d\.ts$|^apps/app/proxy\.ts$' || true)

if [ -n "$stray" ]; then
	echo "These source files sit at a package root, outside src/, scripts/ and test/:" >&2
	echo "$stray" | sed 's/^/  /' >&2
	echo "" >&2
	echo "Fix: delete a one-off debug script, or move it to the package's scripts/ folder and give it a package.json script." >&2
	exit 1
fi
