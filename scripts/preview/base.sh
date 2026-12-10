#!/bin/sh
# The functions every pull request's preview shares (docs/PREVIEWS.md): the ones pages call, as they are on
# main. Run by hand by someone who can deploy, when main's functions change. Without --deploy, only packs them.
set -e
cd "$(dirname "$0")/../.."
OUT=$(mktemp -d)
cp src/assets/js/card-model.js src/assets/js/search-rank.js functions/
[ -d functions/node_modules ] || (cd functions && npm ci --silent)
node scripts/preview/describe.cjs functions "$OUT/described.json"
node scripts/preview/pack.cjs base . "$OUT" "$OUT/described.json"
if [ "$1" != "--deploy" ]; then echo "Packed in $OUT (nothing deployed; --deploy deploys it)"; exit 0; fi
(cd "$OUT/functions" && npm ci --silent --ignore-scripts)
cd "$OUT"
exec npx --yes firebase-tools@15.34.2 deploy --non-interactive --project bold-d7ff2 --only functions:preview
