#!/bin/bash
# Modified December 11, 2026 for Llaquetian Get Single File. Local Firefox test
# packages include the license and ship with the corresponding source archive.
set -euo pipefail

if [[ $# -gt 1 || ( $# -eq 1 && ${1:-} != --keyless ) ]]; then
    echo "Usage: ./build-extension.sh [--keyless]" >&2
    exit 2
fi
if ! command -v zip > /dev/null; then
    echo "zip is required, please install it" >&2
    exit 1
fi

cd "$(dirname "$0")"
npm ci
./build.sh
node --test test/removed-destinations.test.js

documentation=(LICENSE THIRD_PARTY_NOTICES.txt README.md README-BUILD.md privacy.md contributors.md AGENTS.md BETTER_AGENTS.md)
source_zip=singlefile-extension-source.zip
firefox_zip=singlefile-extension-firefox.zip
rm -f "$source_zip" "$firefox_zip"
zip -qr "$source_zip" "${documentation[@]}" manifest.json package.json package-lock.json \
    _locales src test rollup*.js eslint.config.mjs build-extension.sh build.sh node_modules/single-file-core node_modules/modern-screenshot \
    -x '*/__pycache__/*' '*.py[co]'

package_files=(manifest.json lib _locales src "${documentation[@]}")
store_key=
if [[ $# -eq 0 ]]; then
    store_key=${WOLEET_API_KEY:-}
    if [[ -z $store_key && -f .woleet-key ]]; then
        store_key=$(cat .woleet-key)
    fi
fi
if [[ -z $store_key ]]; then
    zip -qr "$firefox_zip" "${package_files[@]}"
    exit 0
fi

staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
cp -R "${package_files[@]}" "$staging"
for path in src/lib/woleet/woleet.js lib/single-file-extension-background.js; do
    sed -i.bak "s|WOLEET_API_KEY_PLACEHOLDER|$store_key|" "$staging/$path"
    rm -f "$staging/$path.bak"
    grep -Fq -- "$store_key" "$staging/$path"
done
output=$PWD/$firefox_zip
(cd "$staging" && zip -qr "$output" "${package_files[@]}")
