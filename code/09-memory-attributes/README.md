# AArch64 内存属性与特性 —— 知识点验证代码与概念说明

本目录针对《09 - AArch64 内存属性与特性（中文精读版）》整理。该文档几乎全是
特权级/MMU 内容，故用 **EL1 裸机（QEMU virt）** 真实验证核心机制：MMU 关闭时的
默认属性、内存类型（Normal vs Device 子类型）、MAIR 间接寄存器、权限（AP）、
PAN + LDTR/STTR、执行权限（PXN + 层次化 PXNTable）、对齐（SCTLR.A）、访问标志
（AF 软件/硬件更新）、内存别名。DBM 脏状态因 QEMU 的 HAFDBS 仅到 1（只支持 HA）、
权限间接/覆盖（Armv8.9）与数据端序因 QEMU 不支持，仅作概念说明。

## 目录结构

```
09-memory-attributes/
├── README.md                        # 本文件（入口 + 导航）
├── docs/memory-attributes-notes.md  # ★ 概念 + 文段/代码/结果/为什么
├── docs/memory-attributes-visualizer.html  # ★ 单步可视化（构建产物，浏览器打开）
├── docs/visualizer-src/             #   可视化源码（布局 CSS / 步骤数据 / 引擎）
├── src/bare-metal/                  # EL1 裸机源码
│   ├── boot.S                       # EL3 -> NS.EL1，设 SCR/HCR/SPSR/ELR
│   ├── vector_table.S               # 16 入口向量表 + 同步异常处理器
│   ├── main.c                       # 建页表 + 开 MMU + 各验证用例 + 异常处理
│   ├── linker.ld                    # 三级页表 + 8 个测试页（固定地址）
│   └── Makefile
├── Makefile / scripts/build_all.sh
├── scripts/build_visualizer.sh      # 拼装 visualizer-src/ -> 可视化 HTML + 自检
├── scripts/test_visualizer.js       # 无浏览器 headless 自检（node 运行）
└── build/                           # 产物（gitignore）
```

## 构建与运行

```bash
make -C src/bare-metal build    # 编译（产物进 build/bare-metal/）
make -C src/bare-metal run      # qemu 运行（程序末尾死循环，按 Ctrl-C 退出）
./scripts/build_all.sh          # 一键构建 + 反汇编
./scripts/build_visualizer.sh   # 重新生成单步可视化页面（源码在 docs/visualizer-src/）
NO_COLOR=1 make -C src/bare-metal build   # 关闭日志颜色
```

依赖：`aarch64-linux-gnu-gcc`、`qemu-system-aarch64`
（`apt install gcc-aarch64-linux-gnu qemu-system-arm`）；可视化构建额外需要 `node`
（仅语法/行为自检用，页面本身无依赖）。

运行要点：`-machine virt,secure=on,virtualization=on -cpu max`（boot.S 从 EL3 ERET
到 NS.EL1）；`-cpu max` 支持 AF 硬件更新（HA）等 Armv8.1+ 特性。

## 验证点对照

| 用例 | 验证的知识点 | 观察到的异常（ESR_EL1）|
|------|--------------|------------------------|
| STEP 1 | 引导：默认属性 + MAIR/Device 四档 + 建表开 MMU（§2.2/§3/§4/§5/§6）| — |
| STEP 2 | 权限 AP=只读 → 权限故障（§7）| EC=0x25 FSC=0x0F |
| STEP 3 | 执行权限 PXN → 指令中止（§7.2）| EC=0x21 FSC=0x0F |
| STEP 4 | 对齐 SCTLR.A 开关 + Device 非对齐说明（§10）| EC=0x25 FSC=0x21 |
| STEP 5 | 访问标志 AF + 脏状态 DBM（§9，QEMU 仅支持 HA）| EC=0x25 FSC=0x0B |
| STEP 6 | PAN + LDTR/STTR：特权禁令（§7.1）| EC=0x25 FSC=0x0F |
| STEP 7 | 层次化属性 PXNTable 一票否决（§2.1）| EC=0x21 FSC=0x0F |
| STEP 8 | 内存别名同址（§11）| — |

## 文档导航

| 想了解 | 看这里 |
|--------|--------|
| 概念 + 文段/代码/结果/为什么 | [`docs/memory-attributes-notes.md`](docs/memory-attributes-notes.md) |
| 单步可视化（页表走查 / 描述符位域 / MAIR 槽 / 串口输出） | [`docs/memory-attributes-visualizer.html`](docs/memory-attributes-visualizer.html)（浏览器直接打开） |
| 源码 | [`src/bare-metal/`](src/bare-metal/) |