# Arm 通用定时器 —— 知识点验证代码

本目录针对《05 - Arm 通用定时器（中文精读版）》整理，代码参考 ARM 官方 generic_timer 示例（`src/generic_timer.zip`）。概念讲解与代码/结果对照见[`docs/timer-notes.md`](docs/timer-notes.md)。

在 **EL3 裸机**环境真实验证的机制：

- **系统计数器**：`CNTFRQ_EL0`（频率，EL3 填入）、`CNTPCT_EL0`（物理计数）、`CNTVCT_EL0`（虚拟计数），以及用 `ID_AA64PFR0_EL1` 判断 EL2/EL3 是否存在；
- **CVAL vs TVAL**：两种配置方式（写 TVAL 内部填充 `CVAL = 计数 + TVAL`）；
- **物理定时器中断**（参考官方示例）：
  - 安全物理定时器 `CNTPS`：CVAL 设绝对时间，INTID 29；
  - 非安全 EL1 物理定时器 `CNTP`：TVAL 设相对 X tick，INTID 30；
- **定时器虚拟化**：设 `CNTVOFF_EL2`，验证 `CNTVCT = CNTPCT - offset`，并用虚拟计数驱动 `CNTV` 虚拟定时器（INTID 27）；
- **外部定时器**：用 `-device sbsa-gwdt` 的 SBSA 通用看门狗做外部 MMIO 定时器，验证 control/refresh 寄存器帧与 GIC SPI 中断（INTID 42）；
- **事件流**：用 `CNTKCTL_EL1.EVNTEN/EVNTI` 配置事件流，对比"关闭时 WFE 靠 CNTPS 看门狗唤醒"与"开启时 WFE 被事件流自行唤醒"。

所有定时器中断（PPI 27/29/30 与 SPI 42）都配成 Group 0（FIQ），经 `SCR_EL3.FIQ=1` 重路由到 EL3，由 FIQ 处理器读 IAR / 按 INTID 分派 / 清中断 / 写 EOIR。

## 目录结构

```
05-generic-timer/
├── README.md                # 本文件（入口 + 导航）
├── docs/timer-notes.md      # ★ 概念 + 文段/代码/结果/为什么 + 逐文件详解
├── docs/timer-visualizer.html  # ★ 单步可视化（构建产物，浏览器打开）
├── docs/visualizer-src/     #   可视化源码（布局 CSS / 步骤数据 / 引擎）
├── src/
│   ├── bare-metal/          # EL3 裸机示例（源码 + Makefile）
│   │   ├── boot.S           #   EL3 设 CNTFRQ + SCR_EL3
│   │   ├── vector_table.S   #   EL3 向量表 + FIQ 处理器
│   │   ├── main.c           #   7 个 STEP：计数器/CVAL/TVAL/中断/虚拟化/外部定时器/事件流
│   │   ├── linker.ld / Makefile
│   └── generic_timer.zip    # ARM 官方参考示例（FVP 版）
├── Makefile / scripts/build_all.sh
├── scripts/build_visualizer.sh  # 拼装 visualizer-src/ -> 可视化 HTML + 自检
├── scripts/test_visualizer.js   # 无浏览器 headless 自检（node 运行）
└── build/                   # 产物（gitignore）
```

## 构建与运行

```bash
make -C src/bare-metal build    # 编译（产物进 build/bare-metal/）
make -C src/bare-metal run      # qemu 运行（程序末尾死循环，按 Ctrl-C 退出）
./scripts/build_all.sh          # 一键构建 + 反汇编
./scripts/build_visualizer.sh   # 重新生成单步可视化页面（源码在 docs/visualizer-src/）
```

依赖：`aarch64-linux-gnu-gcc`、`qemu-system-aarch64`（`apt install gcc-aarch64-linux-gnu qemu-system-arm`）；可视化构建额外需要 `node`（仅语法/行为自检用，页面本身无依赖）。

运行要点：

- `-machine virt,secure=on,virtualization=on` 使 CPU 复位进入 EL3（Secure 世界），同时实现 EL2，才能从 EL3 访问 `CNTVOFF_EL2`、演示定时器虚拟化；
- `gic-version=2` 让示例使用 GICD/GICC MMIO；中断配成 Group 0（FIQ）路由到 EL3；
- `-device sbsa-gwdt` 提供外部 MMIO 定时器（control `0x0f001000`、refresh `0x0f000000`，SPI 10 → INTID 42）。

## 文档导航

| 想了解 | 看这里 |
|--------|--------|
| 概念 + 文段/代码/结果/为什么 | [`docs/timer-notes.md`](docs/timer-notes.md) |
| 单步可视化（EL3 / 向量表 / 计数器 / 定时器比较 / GIC FIQ / GWDT / CNTKCTL 位域 / 串口输出） | [`docs/timer-visualizer.html`](docs/timer-visualizer.html)（浏览器直接打开） |
| 逐文件、逐函数代码导读 | `docs/timer-notes.md` 的「十、代码详解」 |
| 源码 | [`src/bare-metal/`](src/bare-metal/) |
