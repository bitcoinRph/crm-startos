#!/usr/bin/env sh

set -eu

dir=deploy/startos/startos/versions
file=$dir/current.ts

workflow_version=$(sed -n "s/^[[:space:]]*version: '\\([^']*\\)'.*/\\1/p" "$file" | head -1)

current_version=$(awk '
	/^export const current = / { inside = 1 }
	inside && /^[[:space:]]*version: / {
		split($0, part, "\047")
		print part[2]
		exit
	}
' "$file")

versions=$(sed -n "s/^[[:space:]]*version: '\\([^']*\\)'.*/\\1/p" "$file" | wc -l | tr -d ' ')

status=0

if [ -z "$current_version" ]; then
	echo "$file does not declare export const current with a version." >&2
	status=1
elif [ "$workflow_version" != "$current_version" ]; then
	echo "The StartOS publish workflow names the release after the first version in $file, which is '$workflow_version', but the current package version is '$current_version'." >&2
	status=1
fi

if [ "$versions" != "1" ]; then
	echo "$file declares $versions versions; it must declare only the current one." >&2
	status=1
fi

if [ "$status" != "0" ]; then
	echo "" >&2
	echo "Fix: keep only export const current in $file, and move every earlier version to $dir/previous.ts and list it in other in $dir/index.ts." >&2
	exit 1
fi
