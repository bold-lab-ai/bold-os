#!/bin/bash
# gather.sh <built site>: adds the previews' pages (publish.sh) to the live site's build, one folder each. The live
# site always wins: a preview never replaces anything of its own.
set -euo pipefail
SITE=$1; TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
git fetch -q --depth=1 origin refs/heads/previews 2>/dev/null || { echo "No previews"; exit 0; }
git archive FETCH_HEAD | tar -x -C "$TMP"
find "$TMP" -type l -delete
for d in "$TMP"/pr-*/; do
  [ -d "$d" ] || continue
  n=$(basename "$d")
  [[ "$n" =~ ^pr-[1-9][0-9]{0,5}$ ]] || continue
  if [ -e "$SITE/$n" ] || [ -e "$SITE/$n.html" ]; then echo "::warning::The live site has its own $n: that preview isn't put up."; continue; fi
  cp -R "$d" "$SITE/$n"; echo "Preview $n"
done
