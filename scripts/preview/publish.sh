#!/bin/bash
# The previews' pages are kept in the branch `previews`, one folder each, always a single commit (so they don't
# pile up in the repository's history). pages.yml puts them up with the live site. Run by the workflows:
#   publish.sh put <pr> <folder>    publish.sh drop <pr>
set -euo pipefail
WHAT=$1; PR=$2
[[ "$PR" =~ ^[1-9][0-9]{0,5}$ ]] || { echo "Not a pull request's number: $PR"; exit 1; }
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
if [ "$WHAT" = put ]; then mkdir "$TMP/files"; rsync -a --no-links "$3/" "$TMP/files/pr-$PR/"; find "$TMP/files" -name .git -prune -exec rm -rf {} +; fi
export GIT_INDEX_FILE="$TMP/index" GIT_AUTHOR_NAME="BOLD.OS previews" GIT_AUTHOR_EMAIL=noreply@github.com GIT_COMMITTER_NAME="BOLD.OS previews" GIT_COMMITTER_EMAIL=noreply@github.com
for try in 1 2 3 4 5; do   # another preview may be going up at the same time
  rm -f "$GIT_INDEX_FILE"; OLD=""
  if git ls-remote --exit-code -q origin refs/heads/previews >/dev/null; then
    git fetch -q --depth=1 origin refs/heads/previews; OLD=$(git rev-parse FETCH_HEAD); git read-tree "$OLD"
  else [ "$WHAT" = put ] || exit 0; git read-tree --empty; fi
  BEFORE=$(git write-tree)
  git rm -rq --cached --ignore-unmatch -- "pr-$PR" >/dev/null
  if [ "$WHAT" = put ]; then git --work-tree="$TMP/files" add -Af -- "$TMP/files/pr-$PR"; fi
  TREE=$(git write-tree)
  [ -z "$OLD" ] || [ "$TREE" != "$BEFORE" ] || { echo "Nothing to change"; exit 0; }
  COMMIT=$(git commit-tree "$TREE" -m "The previews' pages")
  if git push -q --force-with-lease="refs/heads/previews:$OLD" origin "$COMMIT:refs/heads/previews"; then echo "$WHAT pr-$PR"; exit 0; fi
  sleep $((try * 3))
done
echo "The previews' pages couldn't be updated."; exit 1
