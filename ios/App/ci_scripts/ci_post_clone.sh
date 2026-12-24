#!/bin/bash
set -euo pipefail

# Xcode Cloud runs this beside App.xcodeproj, before resolving Swift packages.
cd "${CI_PRIMARY_REPOSITORY_PATH:-$(cd "$(dirname "$0")/../../.." && pwd)}"

# Provision Node without depending on the runner's Homebrew installation.
version=22.24.0
case "$(uname -m)" in
  arm64) arch=arm64; sha=3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b ;;
  x86_64) arch=x64; sha=c31d8e8e0312aa534472f9bbc08745cc00df11ec32038a29a52c34a486478741 ;;
  *) echo "Unsupported Mac architecture" >&2; exit 1 ;;
esac
tools=$(mktemp -d)
archive=node-v$version-darwin-$arch.tar.gz
curl --fail --silent --show-error --location --retry 3 \
  "https://nodejs.org/dist/v$version/$archive" -o "$tools/$archive"
echo "$sha  $tools/$archive" | shasum -a 256 -c -
tar -xzf "$tools/$archive" -C "$tools" --strip-components=1
export PATH="$tools/bin:$PATH"
npm install --prefix "$tools" --no-audit --no-fund pnpm@10.34.3
export PATH="$tools/node_modules/.bin:$PATH"

# Some checkout configurations leave Git LFS pointers instead of app assets.
if grep -q '^version https://git-lfs.github.com/spec/v1' ios/App/App/intro.mp4; then
  if ! git lfs version >/dev/null 2>&1; then brew install git-lfs; fi
  git lfs pull
fi

pnpm install --frozen-lockfile --prod=false
pnpm build
pnpm exec cap sync ios

# Catch missing local Swift packages here, before the archive starts.
node <<'JS'
const fs = require('node:fs')
const path = require('node:path')
const root = 'ios/App/CapApp-SPM'
const manifest = fs.readFileSync(path.join(root, 'Package.swift'), 'utf8')
const plugins = [...manifest.matchAll(/path:\s*"([^"]+)"/g)]
if (!plugins.length) throw new Error('Missing Capacitor plugin dependencies')
for (const [, plugin] of plugins) {
  fs.accessSync(path.resolve(root, plugin, 'Package.swift'))
}
fs.accessSync('ios/App/App/public/index.html')
console.log('Verified web bundle and', plugins.length, 'local Swift packages')
JS
