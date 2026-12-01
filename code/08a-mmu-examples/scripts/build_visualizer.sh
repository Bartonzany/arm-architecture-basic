#!/usr/bin/env bash
# build_visualizer.sh — 把 docs/visualizer-src/ 拼装成单文件可视化页面并自检
set -euo pipefail
cd "$(dirname "$0")/.."

out=docs/mmu-visualizer.html
src=docs/visualizer-src

cat "$src/01-layout.html" \
    "$src/02-steps.js" \
    "$src/03-engine.js" \
    "$src/04-tail.html" > "$out"

tmp=$(mktemp --suffix=.js)
sed -n '/<script>/,/<\/script>/p' "$out" | sed '1d;$d' > "$tmp"
node --check "$tmp" && rm -f "$tmp"

node scripts/test_visualizer.js
echo "OK: $out 已重新生成并通过自检"
