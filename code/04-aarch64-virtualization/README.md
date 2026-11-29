# AArch64 虚拟化 —— 知识点验证代码与概念说明

本目录针对《04 - AArch64 虚拟化指南（中文精读版）》整理。该指南全部是
EL2/EL3 特权级内容，用户态无法验证；借助 QEMU 9.2
（`-machine virt,secure=on,virtualization=on -cpu max`），在裸机环境真实验证以下机制：

- **第二阶段翻译（§6）**：stage 2 页表 + VMID + `HPFAR_EL2`（IPA 隔离与 fault）
- **捕获与模拟（§7）**：WFI 陷阱（TWI）、ID 寄存器陷阱（TID3）、虚拟值（VPIDR/VMPIDR）
- **虚拟异常（§8）**：vIRQ/vFIQ/vSError（HCR_EL2.VI/VF/VSE）
- **定时器虚拟化（§9）**：`CNTVOFF_EL2` 虚拟计数偏移
- **VHE（§10）**：`HCR_EL2.E2H` 寄存器重定向
- **嵌套虚拟化（§11）**：`HCR_EL2.NV`（Guest Hypervisor 访问 _EL2 寄存器被陷阱）
- **安全虚拟化（§12）**：`SCR_EL3.EEL2` 启用安全 EL2（FEAT_SEL2）

未实现：仅 SMMU（§6.6，SoC 级设备，QEMU 的 CPU 裸机示例无法验证）。

## 目录结构

```
04-aarch64-virtualization/
├── README.md                    # 本文件（入口 + 导航）
├── docs/virtualization-notes.md # ★ 概念 + 文段/代码/结果/为什么
├── docs/virtualization-visualizer.html  # ★ 单步可视化（构建产物，浏览器打开）
├── docs/visualizer-src/         #   可视化源码（布局 CSS / 步骤数据 / 引擎）
├── src/bare-metal/              # EL2 裸机示例（hypervisor + guest）
│   ├── boot.S                   # EL3 启动：设 EEL2 进安全 EL2(§12)，再降到 NS.EL2 配 HCR_EL2
│   ├── vector_table.S           # EL3(SMC)/EL2(陷阱)/EL1(虚拟中断) 三张向量表
│   ├── main.c                   # hypervisor 与 guest 代码 + 陷阱/中断处理器
│   ├── linker.ld / Makefile
├── Makefile / scripts/build_all.sh
├── scripts/build_visualizer.sh  # 拼装 visualizer-src/ -> 可视化 HTML + 自检
├── scripts/test_visualizer.js   # 无浏览器 headless 自检（node 运行）
└── build/                       # 产物（gitignore）
```

## 构建与运行

```bash
make -C src/bare-metal build    # 编译（产物进 build/bare-metal/）
make -C src/bare-metal run      # qemu 运行（程序末尾死循环，按 Ctrl-C 退出）
./scripts/build_all.sh          # 一键构建 + 反汇编
./scripts/build_visualizer.sh   # 重新生成单步可视化页面（源码在 docs/visualizer-src/）
```

依赖：`aarch64-linux-gnu-gcc`、`qemu-system-aarch64`
（`apt install gcc-aarch64-linux-gnu qemu-system-arm`）；可视化构建额外需要 `node`
（仅语法/行为自检用，页面本身无依赖）。

运行要点：`-machine virt,secure=on,virtualization=on` 使 PE 从 EL3 启动（先演示 §12
安全 EL2 再降到 NS.EL2）；`-cpu max`（QEMU 9.2）支持 VHE/FEAT_SEL2/FEAT_NV2
（`cortex-a53` 仅 Armv8.0 不支持，需 QEMU ≥9.0 + `-cpu max`）。

## 文档导航

| 想了解 | 看这里 |
|--------|--------|
| 概念 + 文段/代码/结果/为什么 | [`docs/virtualization-notes.md`](docs/virtualization-notes.md) |
| 单步可视化（寄存器 / 三张向量表 / stage2 翻译 / HCR 位域 / 串口输出） | [`docs/virtualization-visualizer.html`](docs/virtualization-visualizer.html)（浏览器直接打开） |
| 源码 | [`src/bare-metal/`](src/bare-metal/) |