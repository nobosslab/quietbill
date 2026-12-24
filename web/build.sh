#!/bin/sh
# Builds the page into dist/. web/receipt.json is the receipt of a real payment.
set -e
cd "$(dirname "$0")/.."
rm -rf dist && mkdir dist
npx esbuild web/app.ts --bundle --minify --format=esm --target=es2022 --outfile=dist/app.js --log-level=warning
cp -R web/index.html web/style.css web/fonts web/og.png dist/
[ -e web/receipt.json ] && cp web/receipt.json dist/ || echo "no web/receipt.json yet"
