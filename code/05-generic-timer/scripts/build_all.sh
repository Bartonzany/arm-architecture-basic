#!/usr/bin/env bash
# build_all.sh — 一键交叉编译 EL3 裸机通用定时器示例 + 反汇编 + 运行
#
# 用法：
#   ./scripts/build_all.sh            # 编译 + 反汇编
#   ./scripts/build_all.sh --run      # 再用 qemu 运行
#   ./scripts/build_all.sh clean      # 清理

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BM="$ROOT/src/bare-metal"

if [[ "${1:-}" == "clean" ]]; then
    make -C "$BM" clean
    echo "已清理"
    exit 0
fi

echo "编译 EL3 裸机通用定时器示例..."
make -C "$BM" build disasm

echo
echo "产物："
echo "  裸机示例 : $ROOT/build/bare-metal/（kernel.elf + kernel.dis）"

if [[ "${1:-}" == "--run" ]]; then
    echo
    echo "===== 通用定时器（计数器 + CVAL/TVAL + 物理/虚拟定时器 + 外部定时器 + 事件流）====="
    make -C "$BM" run || true
fi
