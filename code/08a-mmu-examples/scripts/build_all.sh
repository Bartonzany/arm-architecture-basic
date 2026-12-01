#!/usr/bin/env bash
# build_all.sh — 一键交叉编译 EL1 MMU 示例 + 反汇编 + 可选运行
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BM="$ROOT/src/bare-metal"

if [[ "${1:-}" == "clean" ]]; then
    make -C "$BM" clean
    echo "已清理"
    exit 0
fi

echo "编译 EL1 stage-1 MMU 示例..."
make -C "$BM" build disasm

echo
echo "产物：$ROOT/build/bare-metal/（kernel.elf + kernel.dis）"

if [[ "${1:-}" == "--run" ]]; then
    echo
    echo "===== AArch64 MMU（页表/属性/权限/AT/TLBI）====="
    make -C "$BM" run || true
fi
