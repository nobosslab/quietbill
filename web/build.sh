#!/bin/sh
# Builds the page into dist/. web/receipt.json and web/agent-receipt.json are receipts of real payments, film/take.json the recording of another one.
# FILM names the folder with quietbill.mp4, quietbill.vtt and poster.jpg. Without all three the page has no film section.
# COUNTER is the address of a live counter that is open to visitors, for example https://counter.example/live. Without it the page shows none.
set -e
cd "$(dirname "$0")/.."
film=${FILM:-film/cut/out}
rm -rf dist && mkdir dist
npx esbuild web/app.ts web/study.ts web/walk.ts --bundle --minify --format=esm --target=es2022 --outdir=dist --log-level=warning
cp -R web/style.css web/fonts web/og.png dist/
cp web/receipt.json web/agent-receipt.json web/walk.html dist/
node web/shopping.mjs study > dist/study.html
[ -e film/take.json ] && cp film/take.json dist/ || echo "no film/take.json"
if [ -s "$film/quietbill.mp4" ] && [ -s "$film/quietbill.vtt" ] && [ -s "$film/poster.jpg" ]; then
  cp "$film/quietbill.mp4" "$film/quietbill.vtt" dist/
  # The poster is loaded with the page, so it gets smaller where a tool for that is at hand.
  { command -v sips && sips -Z 1280 -s format jpeg -s formatOptions 70 "$film/poster.jpg" --out dist/poster.jpg; } >/dev/null 2>&1 || cp "$film/poster.jpg" dist/
  other='no film'
else
  other='film'
fi
node web/shopping.mjs > dist/page
sed -e "/<!--$other-->/,/<!--\/$other-->/d" -e '/<!--\/*\(no \)*film-->/d' -e "s|data-counter=\"\"|data-counter=\"${COUNTER:-}\"|" dist/page > dist/index.html
rm dist/page
