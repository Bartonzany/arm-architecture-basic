# AArch64 内存管理（MMU）—— 知识点验证代码

本目录针对《08a - AArch64 内存管理（中文精读版）》整理，用一个 **EL1 裸机示例**
在 QEMU `virt` 上验证 AArch64 stage 1 地址翻译的核心机制。代码从 EL3 启动后
`ERET` 到非安全 EL1，在 EL1 建立并打开 MMU。

验证内容：

- **多级页表**：4KB 颗粒，`T0SZ=16`（48 位 VA），L0 → L1 → L2 → L3 完整遍历；
- **block 与 page 描述符**：RAM/UART 用 2MB block，测试页用 4KB page；
- **属性与权限**：`MAIR_EL1` 区分 Normal / Device，`AP[2]` 区分 RW / RO；
- **地址大小**：读 `ID_AA64MMFR0_EL1.PARange`，`TCR_EL1.IPS` 选 32 位；
- **ASID / VMID / CnP**：`TTBR0_EL1.ASID`、`VTTBR_EL2.VMID`、`TTBR0_EL1.CnP`；
- **非恒等映射**：`VA 0x8000_0000 → test_page_a`，通过 VA 写、用符号读回验证；
- **异常**：写只读页（permission fault）与访问未映射页（translation fault），
  读 `ESR_EL1 / FAR_EL1 / ELR_EL1` 后 `ELR+4` 跳过并继续；
- **AT 地址翻译指令**：`AT S1E1R/S1E1W` + `PAR_EL1`，验证成功翻译与失败故障码；
- **TLB 与 TLBI / BBM**：改 PTE 后不 TLBI 仍读到旧值，`TLBI VAAE1IS` 后读到新值；
  再按“先失效 → TLBI → 建立新映射（不需要再次 TLBI）”验证 BBM。

本示例同时提供单步可视化页面：[`docs/mmu-visualizer.html`](docs/mmu-visualizer.html)，与 03/04/05 使用同一套骨架：左栏「阶段 + 执行轨迹（PC · 指令）」；中栏「EL 阶梯 + EL1 向量表 + 地址翻译表（VA→L0→L1→L2→L3→PA）+ 位域视图 + 当前步骤」；右栏「核心状态（PC/EL/MMU）+ SP / X 寄存器 + 系统寄存器 + 事件」；底部固定控制台。支持单步、自动播放、点选 VA、点系统寄存器看位域。

## 目录结构

```
08a-mmu-examples/
├── README.md                # 本文件（入口 + 导航）
├── docs/mmu-notes.md        # ★ 概念 + 文段/代码/结果/为什么 + 逐文件详解
├── docs/mmu-visualizer.html # 单步可视化页面（由 visualizer-src 生成）
├── docs/visualizer-src/     # 可视化源码：01-layout / 02-steps / 03-engine / 04-tail
├── src/bare-metal/          # EL1 stage-1 MMU 裸机示例
│   ├── boot.S               #   EL3 → NS.EL1（SCR/HCR/SPSR/ELR + VMID）
│   ├── vector_table.S       #   EL1 向量表 + 同步异常处理器
│   ├── main.c               #   页表/属性/权限/AT/TLBI/故障处理
│   ├── linker.ld / Makefile
├── scripts/build_all.sh        # 编译 + 反汇编（可选运行）
├── scripts/build_visualizer.sh # 拼装 + 自检可视化页面
├── scripts/test_visualizer.js  # 可视化无浏览器冒烟自检
└── build/                   # 产物（gitignore）
```

重新生成可视化页面（改了 `visualizer-src/` 后）：

```bash
./scripts/build_visualizer.sh   # 拼装 docs/mmu-visualizer.html 并自检
```

## 构建与运行

```bash
make -C src/bare-metal build    # 编译（产物进 build/bare-metal/）
make -C src/bare-metal run      # qemu 运行（程序末尾死循环，按 Ctrl-C 退出）
./scripts/build_all.sh          # 一键构建 + 反汇编
./scripts/build_all.sh --run    # 构建后再运行
```

日志默认带 ANSI 颜色；需要纯文本时用 `NO_COLOR=1 make -C src/bare-metal build`。

依赖：`aarch64-linux-gnu-gcc`、`qemu-system-aarch64`
（`apt install gcc-aarch64-linux-gnu qemu-system-arm`）。

运行要点：

- `-machine virt,secure=on,virtualization=on` 使 CPU 实现 EL3/EL2，复位进入 EL3；
- `boot.S` 设 `SCR_EL3.NS=1/RW=1` 和 `HCR_EL2.RW=1`，然后 `ERET` 到非安全 EL1
  （EL2 存在时 `HCR_EL2.RW=1` 是 EL1 使用 AArch64 的必要条件）；
- 本示例只做 **stage 1**（`HCR_EL2.VM=0`，stage 2 关闭）；`VTTBR_EL2` 只设置 VMID；
- `SCTLR_EL1` 只打开 `M` 位，不开 C/I，避免裸机下的 cache 维护复杂度。

## 文档导航

| 想了解 | 看这里 |
|--------|--------|
| 单步可视化（页表遍历/描述符/AT/TLB） | [`docs/mmu-visualizer.html`](docs/mmu-visualizer.html) |
| 概念 + 文段/代码/结果/为什么 | [`docs/mmu-notes.md`](docs/mmu-notes.md) |
| 逐文件、逐函数代码导读 | `docs/mmu-notes.md` 的「代码详解」 |
| 源码 | [`src/bare-metal/`](src/bare-metal/) |
