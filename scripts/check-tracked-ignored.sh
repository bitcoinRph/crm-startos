#!/usr/bin/env sh

set -eu

tracked_ignored=$(git ls-files -ci --exclude-standard)

if [ -n "$tracked_ignored" ]; then
	echo "These files are tracked but match .gitignore, so no review or lint rule covers them:" >&2
	echo "$tracked_ignored" | sed 's/^/  /' >&2
	echo "" >&2
	echo "Fix: run \`git rm --cached <file>\` to stop tracking a file that should stay local, or delete it." >&2
	echo "If the file belongs in the repo, remove its pattern from .gitignore." >&2
	exit 1
fi

sh "$(dirname "$0")/check-startos-version.sh"
