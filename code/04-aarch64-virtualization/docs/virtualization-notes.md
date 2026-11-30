# AArch64 虚拟化 —— 概念、实现与结果印证

本文档按《AArch64 虚拟化指南（中文精读版）》章节组织，把**文段内容**、**代码实现**、**执行结果**、**因果解释**串在一起。虚拟化是 EL2/EL3 特权级内容，借助 QEMU 9.2（`-machine virt,secure=on,virtualization=on -cpu max`），在裸机环境真实验证了导读 §5 三大核心机制，以及 §9、§10、§11、§12：

| 章节 | 机制 | 状态 |
|---|---|---|
| §6 | 第二阶段（stage 2）翻译 + HPFAR_EL2 | ✅ 已验证 |
| §7 | 陷阱与模拟（WFI） | ✅ 已验证 |
| §7.1 | 陷阱 ID 寄存器（TID3）+ 模拟 | ✅ 已验证 |
| §7.2 | 虚拟寄存器值（VPIDR/VMPIDR） | ✅ 已验证 |
| §8 | 虚拟异常（vIRQ/vFIQ/vSError） | ✅ 已验证 |
| §9 | 定时器虚拟化（CNTVOFF_EL2） | ✅ 已验证 |
| §10 | VHE（E2H 寄存器重定向） | ✅ 已验证 |
| §11 | 嵌套虚拟化（HCR_EL2.NV） | ✅ 已验证 |
| §12 | 安全虚拟化（SCR_EL3.EEL2 / FEAT_SEL2） | ✅ 已验证 |
| §6.6 | SMMU/IOMMU | 概念（SoC 级） |

代码位置：`src/bare-metal/`（EL3 启动：安全 EL2 → NS.EL2 hypervisor → guest）。

运行方式：

```bash
make -C src/bare-metal run
# QEMU: -machine virt,secure=on,virtualization=on -cpu max -kernel kernel.elf
```

关键点：`secure=on,virtualization=on` 使 PE 从 **EL3** 启动（演示 §12 安全 EL2 后降到 NS.EL2）；`-cpu max`（QEMU 9.2）支持 VHE/FEAT_SEL2/FEAT_NV2 等特性（`cortex-a53` 仅 Armv8.0 不支持，需 QEMU ≥9.0 + `-cpu max`）。

---

## 一、虚拟化基础（§1–§4）—— 概念

- **§1 为什么重要**：隔离、高可用、负载均衡、沙箱。
- **§2 两类 hypervisor**：Type 1（独立式，如 Xen，直接跑硬件）、Type 2（托管式，如 KVM，跑在 Host OS 上）。本示例对应 Type 1（hypervisor 直接运行在 EL2）。
- **§3 全/半虚拟化**：全虚拟化模拟真实机器；半虚拟化让 Guest 感知虚拟化（Virtio）。
- **§4 VM vs vCPU**：一个 VM 含多个 vCPU；虚拟中断面向特定 vCPU。

---

## 二、虚拟化三抓手（§5）—— 概念 + 全覆盖

运行在 EL2 或更高层的软件，有三类虚拟化控制，本示例**全部验证**：

1. **第二阶段（stage 2）翻译**（§6）；
2. **对 EL1/0 指令和寄存器访问的捕获（trap）**（§7）；
3. **虚拟异常生成**（§8）。

---

## 三、第二阶段翻译（§6）—— 已验证

### 文段

Stage 2 翻译让 hypervisor 控制 VM 的内存视图：VM 的访问先经 **stage 1 翻译**（OS 控制，VA→IPA），再由 **stage 2 翻译**（hypervisor 控制，IPA→PA）。stage 2 表里未映射的 IPA 会触发 stage 2 故障，用 `HPFAR_EL2` 记录故障地址（IPA）。

### 代码

**hypervisor 建 stage 2 表**（`main.c` 的 `el2_stage2_setup`，boot.S 在 ERET 前调用）：

```c
stage2_l1[0] = 0x0UL          | (3<<6) | (15<<2) | (1<<10) | 0x1;  // IPA 0x0（外设）
stage2_l1[1] = 0x40000000UL   | (3<<6) | (15<<2) | (1<<10) | 0x1;  // IPA 0x40000000（代码）
/* 故意不映射 0x80000000，用于演示 fault */
msr vtcr_el2, 25 | (1<<6) | (3<<8) | (1<<10) | (1<<12);  // T0SZ=25(L1 块), SL0=1
msr vttbr_el2, stage2_l1;      // stage 2 表基址 + VMID=0
// HCR_EL2.VM=1 使能 stage 2
```

**guest 建 stage 1 表 + 开 MMU**（`main.c` 的 `el1_enable_stage1`）：

```c
stage1_l1[0] = 0x0UL | (1<<10) | 0x1;         // 外设区
stage1_l1[1] = 0x40000000UL | (1<<10) | 0x1;  // 代码/栈
stage1_l1[2] = 0x80000000UL | (1<<10) | 0x1;  // stage1 有映射、stage2 无
msr mair_el1, 0xFF;
msr tcr_el1, 25 | (0<<14) | (3<<12) | (1<<10) | (1<<8);
msr ttbr0_el1, stage1_l1;
// SCTLR_EL1.M=1 开 stage 1 MMU
```

guest 访问 `0x80000000`（stage1 有映射、stage2 无映射）触发 stage 2 fault，hypervisor 读 `HPFAR_EL2` 得到 IPA：

```c
} else if (ec == 0x24) {   // Data Abort
    unsigned long hpfar; mrs hpfar, hpfar_el2;
    // 打印 HPFAR_EL2（IPA）
}
```

### 结果

```text
[STEP 6/6] stage 2 翻译（IPA 隔离与 fault）
[EL1]   已建 stage1 页表(identity)并开 MMU
[EL1]   guest 访问 IPA 0x80000000（stage1 有映射、stage2 未映射）...
[EL2]   捕获 stage2 fault：EC=0x24 (Data abort)，HPFAR_EL2(IPA)=0x0000000000800000
[REG]   HPFAR_EL2 = 0x0000000000800000
```

### 为什么

guest 访问 `0x80000000` 时，stage 1 翻译（VA→IPA）成功（映射了 entry[2]），但 stage 2 翻译（IPA→PA）失败（stage 2 表没有 entry[2]），于是触发 Data Abort（EC=0x24），`HPFAR_EL2=0x80000000` 记录的正是**故障的 IPA**——印证 §6.5"stage 2 故障用 HPFAR_EL2 记录 IPA，hypervisor 据此模拟"。

两个实现细节（踩坑）：

- **块 entry 的 bit[1:0] 须为 0b01**（bit1=0 块、bit0=1 有效）；写 0b11 是 table entry，会被当成"指向下一级页表"。
- **T0SZ 与起始级别要一致**：用 L1 块（1GB）时 T0SZ=25、SL0=1；写 T0SZ=16 会让硬件按 L0（4 级翻译）解释，而表却是 L1 块表，导致 instruction abort。

---

## 四、捕获与模拟（§7）—— 已验证

本章有三个子机制，全部验证：陷阱 WFI（§7）、陷阱 ID 寄存器（§7.1）、虚拟寄存器值（§7.2，无陷阱）。

### 文段

- **陷阱 WFI（§7）**：设 `HCR_EL2.TWI=1` 后，EL0/1 执行 WFI 会陷阱到 EL2，hypervisor 可转而调度别的 vCPU。
- **陷阱 ID 寄存器（§7.1）**：hypervisor 用陷阱给 Guest 呈现"虚拟值"，如 `ID_AA64MMFR0_EL1`。设 `HCR_EL2.TID3=1` 后，EL1 读 ID group3 寄存器陷阱到 EL2，hypervisor 识别并模拟。
- **虚拟寄存器值（§7.2，无陷阱）**：频繁访问的寄存器（MIDR/MPIDR）用硬件虚拟值 `VPIDR_EL2`/`VMPIDR_EL2`，guest 读 `MIDR_EL1`/`MPIDR_EL1` 无需陷阱即得虚拟值。

### 代码

```c
// WFI 陷阱：hypervisor 置 TWI；guest 执行 wfi → 陷阱到 EL2
__asm__ volatile("hcr_el2 置 TWI");
// guest: wfi → 陷阱
// hypervisor: 读 ESR_EL2.EC=0x01，ELR+4 跳过 WFI

// ID 寄存器陷阱：hypervisor 置 TID3；guest 读 ID group3 寄存器 → 陷阱到 EL2
// EL2 处理器识别 EC=0x18 (MRS)，模拟后 ELR+4 跳过

// 虚拟寄存器值（无陷阱）：hypervisor 设硬件虚拟值
ldr x0, =0x411FD073; msr vpidr_el2,  x0   // guest 读 MIDR_EL1 时直接返回该值
ldr x0, =0xC0A80001; msr vmpidr_el2, x0   // guest 读 MPIDR_EL1 时直接返回该值
```

### 结果

```text
[EL2]   捕获 WFI 陷阱：EC=0x01 (Trapped WFI/WFE)
[EL2]   捕获 ID 寄存器陷阱：EC=0x18 (MRS)，目标 Rt=x0
[REG]   MIDR_EL1  = 0x00000000411fd073   ← VPIDR_EL2 设的虚拟值，非真实 0x410FD034
[REG]   MPIDR_EL1 = 0x00000000c0a80001   ← VMPIDR_EL2 设的虚拟值
```

### 为什么

- **WFI 与 ID 寄存器靠陷阱**：`TWI`/`TID3` 置位后，guest 执行 WFI 或读 ID group3 寄存器会被硬件陷入 EL2，hypervisor 读 `ESR_EL2.EC` 分辨类型、模拟后推进 ELR（这类陷阱的 ELR 指向触发指令本身，需 +4），每访问一次就陷阱一次。
- **MIDR/MPIDR 用"硬件替换"零陷阱**：它们访问频繁，每次陷阱代价大，于是用 `VPIDR_EL2`/`VMPIDR_EL2` 让硬件在 guest 读 `MIDR_EL1`/`MPIDR_EL1` 时直接返回虚拟值、全程不进 EL2——这正是 §7.1（陷阱模拟）与 §7.2（硬件替换）的区别。

---

## 五、异常虚拟化（§8）—— 已验证

### 文段

虚拟中断 vIRQ/vFIQ/vSError 只能在 EL0/EL1 发信号。生成方式之一（§8.2 机制 1）：置 `HCR_EL2.VI/VF/VSE` 位，效果相当于向 vCPU 断言中断。要启用 vIRQ 须先设 `HCR_EL2.IMO`（同理 vFIQ 需 FMO、vSError 需 AMO）。

### 代码

hypervisor 在 WFI 陷阱处理器里一次性生成三个虚拟中断：

```c
hcr |= (1<<7) | (1<<6) | (1<<8);   // VI | VF | VSE
```

guest 依次解除 I/F/A 屏蔽，分别收到 vIRQ/vFIQ/vSError。

### 结果

```text
[IRQ]   收到 vIRQ
[FIQ]   收到 vFIQ
[SErr]  收到 vSError
```

### 为什么

置 `HCR_EL2.VI` 后 CPU 回到 EL1 时 vIRQ 作为中断送入 guest，印证 §8.2 机制 1。实现细节：guest 处理器要置 `SPSR_EL1` 的对应位（而非 daifset）保持屏蔽，否则 `eret` 从 SPSR 恢复 PSTATE 会覆盖 daifset 的效果、导致虚拟中断反复触发。

---

## 六、定时器虚拟化（§9）—— 已验证

### 文段

EL1 虚拟定时器与**虚拟计数**比较：虚拟计数 = 物理计数 − `CNTVOFF_EL2` 偏移。hypervisor 用偏移隐藏"vCPU 未被调度的时间"。

### 代码

```asm
ldr x0, =0x10000
msr cntvoff_el2, x0    // hypervisor 设偏移
```

```c
mrs cntpct_el0, cntpct;  // guest 读物理计数
mrs cntvct_el0, cntvct;  // guest 读虚拟计数（= 物理 - 0x10000）
```

### 结果

```text
[REG]   CNTPCT_EL0 = 0x0000000000055fa7
[REG]   CNTVCT_EL0 = 0x0000000000046063   ← 少了约 0x10000
```

### 为什么

guest 读到的 `CNTVCT_EL0 = CNTPCT_EL0 − CNTVOFF_EL2`，差值正是 hypervisor 设的 0x10000。这样当 vCPU 被 hypervisor 切走、没被调度的那段时间，虚拟计数不会推进，guest 看到的就是"它实际被运行的时间"——印证 §9 用 `CNTVOFF_EL2` 作虚拟计数偏移来隐藏未调度时间的设计。

---

## 七、VHE 虚拟化宿主扩展（§10）—— 已验证

### 文段

设 `HCR_EL2.E2H=1` 后，在 EL2 访问 `_EL1` 寄存器（如 `TTBR0_EL1`）会被重定向到 `_EL2` 等价寄存器（`TTBR0_EL2`），让 Host OS 能直接在 EL2 跑同一份二进制。

### 代码

boot.S 在 EL2 阶段调用 `hyp_report`，其中做 VHE 演示：

```c
hcr |= (1<<34);                       // E2H = bit34
msr ttbr0_el1, 0x1234;                // 重定向到 TTBR0_EL2
mrs ttbr0_el2, tbr2;                  // 读到 0x1234
```

### 结果

```text
[EL2]   VHE 演示：E2H=1，写 TTBR0_EL1 重定向到 TTBR0_EL2
[REG]   TTBR0_EL2 = 0x0000000000001234
```

### 为什么

- **两个银行副本**：`TTBR0` 在 EL1、EL2 各有一份（`TTBR0_EL1` / `TTBR0_EL2`），物理上是两个寄存器。同样是 `msr ttbr0_el1, x` 在 EL2 执行：`E2H=0` 时写的是 EL1 那份（Guest 的），`E2H=1` 时被重定向、落到 `TTBR0_EL2`。所以 demo 写完 `TTBR0_EL1` 再读 `TTBR0_EL2` 得到 0x1234，就证明重定向生效。
- **为什么需要**：VHE 的目标是让按 EL1 写的 Host OS 内核（如 Linux/KVM）不改一行代码就搬到 EL2 跑；内核里大量 `msr xxx_el1` 若真去动 EL1 寄存器就全错了，`E2H=1` 让这些访问透明改道到 `_EL2`，内核"以为自己还在 EL1"。代价是 hypervisor 做上下文切换需要真正的 EL1 寄存器时够不到，于是有了 `_EL12`/`_EL02` 别名（如 `TTBR0_EL12`）绕过重定向。
- **和 §10.3 的对应**：本笔记"§七 VHE"对应源文档 §10，其中 §10.3「重定向寄存器访问」讲的就是"`E2H=1` 时 EL2 访问 `_EL1` 会重定向到 `_EL2` 等价寄存器"。这段代码（`E2H=1 → 写 TTBR0_EL1 → 读 TTBR0_EL2 = 0x1234`）正是对该论断的实测验证，注释里的 `(§10.3)` 就是标注这层对应关系。
- **两个实现细节**：改 `E2H` 后要 `isb`，保证后续寄存器访问已按新语义解释；演示完必须 `hcr2 &= ~(1<<34)` 清 E2H，否则后面给 guest 建 stage1 时 `msr ttbr0_el1, stage1_l1` 会被重定向写到 `TTBR0_EL2`，污染 guest 的页表基址。

---

## 八、嵌套虚拟化（§11）—— 已验证

### 文段

Guest Hypervisor 跑在 EL1，正常情况下 EL1 访问 `_EL2` 寄存器是 UNDEFINED；设 `HCR_EL2.NV=1`（bit42）后，这类访问改为陷阱到 EL2 的 Host Hypervisor，由它模拟。

### 代码

guest 先 HVC 请求 Host 设 NV，再访问 `_EL2` 寄存器 `VTTBR_EL2`：

```c
hvc #0;                     // guest 请求嵌套虚拟化 → Host 设 NV（EC=0x16，ELR 保持）
mrs x0, vttbr_el2;          // Guest Hypervisor 访问 _EL2 → NV 陷阱（EC=0x18, op1=4）
```

Host 陷阱处理器按 ESR.ISS 的 op1 区分（op1=4 表示 EL2 寄存器，即嵌套虚拟化陷阱）：

```c
if (op1 == 4) { 清 NV; 打印"捕获 Guest Hypervisor 访问 _EL2 寄存器"; }
else          { ID 寄存器陷阱; }
```

### 结果

```text
[EL2]   HVC：设 HCR_EL2.NV=1（ELR 保持指向下一条 mrs）
[EL2]   捕获 Guest Hypervisor 访问 _EL2 寄存器（嵌套虚拟化 NV），Rt=x0，清 NV
```

### 为什么

`HCR_EL2.NV=1` 后，EL1 访问 `VTTBR_EL2`（op1=4 编码的 EL2 寄存器）陷阱到 EL2，EC=0x18，ESR.ISS 的 op1=4 正好用于区分"ID 陷阱（op1=0）"与"EL2 寄存器陷阱"。一个容易踩的坑：**HVC/SVC/SMC 的 ELR 已指向下一条**（不像 WFI/MRS 陷阱指向自身），所以 HVC 处理器里不能 +4，否则会跳过 mrs 导致陷阱不触发。

---

## 九、安全虚拟化（§12）—— 已验证

### 文段

Armv8.4-A 把安全 EL2 作为可选特性加入：`SCR_EL3.EEL2=1` 启用安全 EL2，之后可进入安全状态的 EL2（S.EL2），为平台固件和受信任内核提供独立分区。

### 代码

涉及 boot.S + main.c。boot.S 复位进入 EL3 后设 EEL2，ERET 到安全 EL2：

```asm
ldr x1, =((1<<18)|(1<<10)|(0));   // SCR_EL3.EEL2=1 + RW=1（NS=0 先安全）
msr scr_el3, x1
mov x2, #0x3c9                    // SPSR_EL3 = EL2h
msr spsr_el3, x2
ldr x3, =secure_el2_entry
msr elr_el3, x3
eret                             // EL3 -> S.EL2
```

安全 EL2 执行 `smc` 回 EL3，EL3 的 SMC 处理器设 NS=1 后 ERET 到 NS.EL2 继续演示。

### 结果

```text
[REG]   ID_AA64PFR0.SEL2 = 0x0000000000000001
[EL2]   §12：SCR_EL3.EEL2=1 已使能安全 EL2（FEAT_SEL2），已从 S.EL2 返回 NS.EL2
```

### 为什么

`ID_AA64PFR0_EL1.SEL2=1` 表示该 CPU 实现 FEAT_SEL2（安全 EL2）；boot.S 设 `SCR_EL3.EEL2=1` 后成功 ERET 进入安全 EL2，印证 §12"从 EL3 用 EEL2 位启用安全 EL2"。安全 EL2 是安全状态，访问 NS 设备的 UART 无意义，故打印放在返回 NS.EL2 后。

补充：S.EL2 段只验证能力，不跑功能。

- `secure_el2_entry` 的函数体其实只有一条 `smc #0`（`main.c:177`）：进 S.EL2 后立刻回 EL3，不配 HCR、不建 stage2、不带 guest。它的意义是"真实切进安全 EL2、执行一条指令再退出"，用来证明 `SCR_EL3.EEL2=1` + FEAT_SEL2 配置有效，而不是在 S.EL2 里跑虚拟化功能。
- 真正的虚拟化功能全在后面的 NS.EL2（`hyp_entry` 配 HCR/stage2/陷阱）和 NS.EL1（guest）里执行。§12 的打印（`ID_AA64PFR0.SEL2` 等）也是在回到 NS.EL2 的 `hyp_report` 里做的——因为 UART(0x09000000) 属非安全设备，S.EL2（安全世界）访问不了。
- 这次 `smc` 还承担流程必需的一步：EL3 的 `smc_handler` 把 `SCR_EL3.NS=1`，再 ERET 到 NS.EL2。所以它既是"安全 EL2 能力"的演示，也是安全→非安全的世界切换入口，并不只是走过场。

---

## 十、未实现的概念（需 SoC 支持）

- **SMMU/IOMMU（§6.6）**：为 DMA 等主机提供 stage 2 翻译，是 SoC 级设备，QEMU 的 CPU 裸机示例无法验证。

---

## 十一、代码详解（逐文件导读）

前面各章"原文概念 → 代码"的对照；这一章反过来，**逐文件、逐段解释 `src/bare-metal/` 四个文件各自在做什么、每段代码是什么意思**。

### 11.1 boot.S —— EL3 启动：安全 EL2 演示 + 降到 NS.EL2

复位进入 EL3，整个启动分两段：先演示 §12（安全 EL2），再降到 NS.EL2 跑 hypervisor 演示。

```text
复位 → EL3（Secure）
  │  SCR_EL3：NS=0、EEL2=1、RW=1；SPSR_EL3=EL2h；ELR_EL3=secure_el2_entry；eret
  ▼
S.EL2  secure_el2_entry    第一段：只验证"安全 EL2 可进入"（§12 FEAT_SEL2），随即退出
  │  smc #0
  ▼
EL3    smc_handler         置 SCR_EL3.NS=1（切到非安全世界）+ 设好 SPSR/ELR
  │  eret
  ▼
NS.EL2 hyp_entry           第二段：真正的 Type-1 hypervisor（配 HCR / 建 stage2 / 陷阱）
  │  eret
  ▼
NS.EL1 guest               stage2 翻译、WFI/ID 陷阱、vIRQ/vFIQ/vSError 都在非安全世界跑
```

#### 11.1.1 `_start`（EL3，演示 §12）

```asm
ldr  x0, =_stack_top
mov  sp, x0                    // SP_EL3（EL3 恒用 SP_EL3）
ldr  x0, =vector_table_el3
msr  vbar_el3, x0              // EL3 向量表（处理安全 EL2 的 SMC 返回）
ldr  x1, =((1<<18)|(1<<10)|(1<<8))  // SCR_EL3：EEL2 + RW + HCE
msr  scr_el3, x1
mov  x2, #0x3c9                // SPSR_EL3 = EL2h
msr  spsr_el3, x2
ldr  x3, =secure_el2_entry     // ELR_EL3 = 安全 EL2 入口
msr  elr_el3, x3
eret                           // EL3 -> S.EL2
```

- `SCR_EL3.EEL2(bit18)=1` 是 §12 的核心：启用安全 EL2。配合 `NS=0`（先留在 Secure）、`RW=1`（EL2 用 AArch64）。
- `HCE(bit8)=1` 使能 HVC 指令本身——后面 §11 里 guest 用 `hvc` 请求 Host 设 NV，这条 `hvc` 需要 HCE 使能才合法（否则 UNDEFINED 进 EL1 同步异常）。注意区分：**HCE 只是"让 hvc 指令能用"**，嵌套虚拟化的核心陷阱位是 **HCR_EL2.NV(bit42)**（在 §11 的 Host 处理器里设置）。没有 EL3 时 HVC 默认使能，加了 `secure=on` 后有 EL3，必须显式开 HCE。
- `ldr x3, =secure_el2_entry; msr elr_el3, x3`：把 `secure_el2_entry` 的函数地址写进 ELR_EL3，作为 `eret` 的目标。这个 `0x40002EB4` 是**链接期常量**，不是运行时算的：`.text` 基址 `0x40000000` + boot.o `.text.boot` 0xF0 + 对齐填充到 0x800 的 0x710 + vector_table.o `.text.vector` 0x21A8 + 16 字节对齐 0x8 = `0x400029B0`（main.o `.text` 起始），再加上 `secure_el2_entry` 在 main.o `.text` 内的偏移 0x504，即 `0x400029B0 + 0x504 = 0x40002EB4`。它定义在 `main.c:177`，反汇编首条就是 `smc #0`、下一条 `ret`（在 `0x40002EB8`）。
- 和 03 异常模型一样：`eret` 用 SPSR_EL3（目标 EL2h）+ ELR_EL3（目标地址）完成降级。

#### 11.1.2 `hyp_entry`（NS.EL2，hypervisor 引导）

由 EL3 的 `smc_handler` ERET 进入（此时 `SCR_EL3.NS` 已置 1）。配置 hypervisor：

```asm
msr  spsel, #1
mov  sp, x0                    // SP_EL2
ldr  x0, =vector_table_el2
msr  vbar_el2, x0              // EL2 向量表
ldr  x0, =0x80042038
msr  hcr_el2, x0               // RW+TID3+TWI+AMO+IMO+FMO
ldr  x0, =0x411FD073; msr vpidr_el2, x0    // §7.2 虚拟 MIDR
ldr  x0, =0xC0A80001; msr vmpidr_el2, x0   // §7.2 虚拟 MPIDR
ldr  x0, =0x10000;   msr cntvoff_el2, x0   // §9 虚拟计数偏移
... SP_EL1 / VBAR_EL1 / SPSR_EL2 / ELR_EL2 ...
bl   hyp_report                 // 打印配置 + VHE 演示（§10）
bl   el2_stage2_setup           // 建 stage 2 页表 + VM=1（§6）
eret                            // -> guest(EL1)
```

- `HCR_EL2=0x80042038` 一次配了 5 个陷阱/路由位：`RW`（AArch64）、`TID3`（陷阱 ID 寄存器）、`TWI`（陷阱 WFI）、`AMO/IMO/FMO`（使能 vSError/vIRQ/vFIQ）。
- 上面 `vpidr_el2/vmpidr_el2` 两行是 §7.2 的"虚拟值"机制：`vpidr_el2`（虚拟 MIDR）写 `0x411FD073`，之后 guest 读 `MIDR_EL1` 时硬件**直接返回这个假值**而不是真实硬件值 `0x410FD034`（Cortex-A53）——零陷阱的"硬件替换"。`MIDR_EL1` 编码：`[31:24]`=Implementer(0x41='A'/ARM)、`[15:4]`=PartNum(D07)，故意把真实 D03 改成 D07，用来验证 guest 读到的是 hypervisor 设的虚拟值。`vmpidr_el2`（虚拟 MPIDR）同理，guest 读 `MPIDR_EL1` 时返回假亲和性。对比 §7.1 的 ID 陷阱"每读一次陷阱模拟一次"，§7.2 是"硬件直接替换、零陷阱"，用于 MIDR/MPIDR 这类频繁访问的寄存器。
- 后面章节的每个机制，都靠 boot 里预先设好的这些位。

### 11.2 vector_table.S —— 三张向量表

共三张表：EL3（SMC 返回）、EL2（guest 陷阱）、EL1（虚拟中断），都用 `.balign 0x800` 对齐 + `ventry` 宏保证每个入口 0x80 字节。

> **为什么 EL2、EL1 不共用一张表？（而 03 异常模型是共用的）**
>
> 从架构正确性讲 **能共用**：两张表的活跃入口偏移互不重叠——EL2 用 `+0x400`（低 EL AArch64 同步，guest 的 WFI/HVC/ID 陷阱从更低 EL 进来），EL1 用 `+0x280/+0x300/+0x380`（当前 EL 的 IRQ/FIQ/SError，vIRQ/vFIQ/vSError 送给 EL1 自己）。把这几处各填各的 handler，`VBAR_EL1 = VBAR_EL2` 也完全正确。
>
> 本示例**分开写是工程可读性选择**，不是硬约束：
>
> - 03 里 EL1/EL2/EL3 逻辑"同构"——同一个 `dispatch_sync` 按 CurrentEL 读各自寄存器再分发，一张表 + 按级别判断最干净，所以共享。
> - 04 里 EL2、EL1 角色"异构"——EL2 是陷阱处理器（`sync_trap_handler`），EL1 是虚拟中断接收者（`guest_irq/fiq/serror_handler`），两者逻辑毫无交集；分开写让每张表语义单一，一眼看清"这个 EL 会收到什么、怎么处理"。

#### 11.2.1 EL3 表 + `smc_handler`

```asm
ventry smc_handler        // +0x400 低 EL AArch64 同步（安全 EL2 的 SMC）

smc_handler:
    mrs  x0, scr_el3
    orr  x0, x0, #1       // NS=1：切非安全
    msr  scr_el3, x0
    isb
    mov  x1, #0x3c9       // SPSR_EL3 = EL2h
    msr  spsr_el3, x1
    ldr  x2, =hyp_entry   // ELR_EL3 = NS.EL2 入口
    msr  elr_el3, x2
    eret                  // EL3 -> NS.EL2
```

安全 EL2 执行 `smc` 回 EL3（同步异常，低 EL → 高 EL，走 +0x400），`smc_handler` 把 `SCR_EL3.NS` 置 1 再 ERET 到 NS 的 EL2，完成"安全 EL2 → 非安全 EL2"切换。

EL3 表的其余 15 个入口都接 `el3_unexpected_handler`——它不是"不使能"，而是**"未预期异常"的兜底死循环**：

```asm
el3_unexpected_handler:
    wfe
    b       el3_unexpected_handler   // 死循环：走到这里 = 程序出 bug
```

向量表**每个入口必须是"一条指令"**（不能空着，否则会被当垃圾指令执行），所以没写专门 handler 的入口也要"占位"。本示例 EL3 只可能收到 SMC 这一种异常，其余 15 种理论走不到，统一接到兜底死循环。真走到就是异常路由配错——对比 03 的 `unexpected_handler` 会打印诊断信息（读 ESR/ELR），04 的 EL3 只是过渡阶段（进安全 EL2 就跳走），就没配诊断打印。

#### 11.2.2 EL2 表 + `sync_trap_handler`

guest（EL1）的 WFI/ID 寄存器访问等被陷阱到 EL2 的 +0x400：

```asm
sync_trap_handler:
    save_all
    mrs  x0, esr_el2     // 异常原因（EC 区分类型）
    mrs  x1, elr_el2     // guest 触发地址
    bl   sync_trap_handler_c   // C 按 EC 分发
    restore_all
    eret
```

汇编只做"保存现场 → 读 ESR/ELR 交给 C → 恢复现场 → eret"，具体分发在 C 里。

#### 11.2.3 EL1 表 + guest 的 IRQ/FIQ/SError 处理器

guest（EL1）收 vIRQ/vFIQ/vSError 分别走 +0x280/+0x300/+0x380：

```asm
guest_irq_handler:     save_all; bl guest_irq_handler_c; restore_all; eret
guest_fiq_handler:     save_all; bl guest_fiq_handler_c; restore_all; eret
guest_serror_handler:  save_all; bl guest_serror_handler_c; restore_all; eret
```

#### 11.2.4 `save_all`/`restore_all`

与 03 异常模型一致：中断异步，保存全部 caller-saved（x0~x18）+ 帧指针 x29 +返回地址 x30，`stp [sp,#-16]!` 压栈 / `ldp [sp],#16` 弹出，一一对应。

### 11.3 main.c —— C 代码

#### 11.3.1 硬件基址与全局标志（顶部）

```c
#define UART0_DR ((volatile unsigned int *)0x09000000)  // PL011 串口
static volatile int g_trapped/g_virq_ok/g_vfiq_ok/g_vserr_ok;  // 各机制完成标志
```

5 个 volatile 全局标志在 guest（EL1）和 hypervisor（EL2）间共享，用来做"陷阱/中断是否已处理"的握手。

#### 11.3.2 日志框架（非核心逻辑）

`uart_putc/puts/puthex/putdec` 串口字节输出；`tag_color` 按标签给颜色；`log_begin/log_line/log_kv/log_reg/log_step/log_banner` 拼带颜色、对齐的日志。与异常/虚拟化机制无关，只为输出工程化，可跳过。

#### 11.3.3 `secure_el2_entry`（§12，运行在 S.EL2）

```c
void secure_el2_entry(void) {
    __asm__ volatile("smc #0");   // 立即回 EL3
}
```

安全 EL2 是**安全状态**，UART(0x09000000) 属 NS 设备，S.EL2 里打印无效，所以这里只 `smc` 回 EL3；§12 的说明打印放到返回 NS.EL2 后的 `hyp_report` 里。

#### 11.3.4 `hyp_report`（NS.EL2）

读并打印 HCR_EL2/VPIDR/VMPIDR/CNTVOFF，顺带两段演示：

- **§12 说明**：读 `ID_AA64PFR0_EL1.SEL2`（bits[39:36]）打印 =1，证明 FEAT_SEL2。
- **§10 VHE 演示**：

```c
hcr |= (1<<34);                 // E2H
msr ttbr0_el1, 0x1234;          // E2H 下重定向到 TTBR0_EL2
mrs ttbr0_el2, tbr2;            // 读到 0x1234
hcr &= ~(1<<34);                // 清 E2H 恢复
```

#### 11.3.5 `sync_trap_handler_c`（§7/§11 陷阱分发核心）

按 `ESR_EL2.EC` 分发四种情况，这是本示例最核心的分发逻辑：

| EC | 含义 | 处理 |
|---|---|---|
| 0x01 | WFI 陷阱（TWI） | ELR+4 跳过 WFI；置 VI/VF/VSE 生成三个虚拟中断 |
| 0x16 | HVC（嵌套虚拟化请求） | 设 NV=1，**不改 ELR**（HVC 的 ELR 已指向下一条） |
| 0x18 | 系统寄存器陷阱 | 按 ISS 的 op1 区分 ID 陷阱/EL2 寄存器陷阱 |
| 0x24 | Data abort（stage2 fault） | 读 HPFAR_EL2 打印 IPA，ELR+4 跳过 |

EC=0x18 的细分（解析 `ISS` 字段）：

```c
unsigned int op1 = (esr >> 14) & 0x7;   // op1: bits[16:14]
if (op1 == 4) { /* EL2 寄存器 = 嵌套虚拟化 NV，清 NV */ }
else          { /* ID 寄存器陷阱（TID3） */ }
```

- ISS 的字段布局（`syn_aa64_sysregtrap`）：`op0<<20 op2<<17 op1<<14 crn<<10 rt<<5 crm<<1`。**op1=4 是 EL2 寄存器**（如 VTTBR_EL2），op1=0 是 ID 寄存器（ID_AA64MMFR0_EL1）——靠 op1 区分两者。
- **关键坑**：HVC/SVC/SMC 的 ELR 指向下一条（不像 WFI/MRS 陷阱指向自身），所以 0x16 分支不能 +4，否则跳过 mrs 导致 NV 陷阱不触发；而 0x01/0x18/0x24 的 ELR 指向触发指令本身，须 +4 跳过。

#### 11.3.6 `el2_stage2_setup` / `el1_enable_stage1`（§6）

- **hypervisor 建 stage 2**：`stage2_l1[]` 是 L1 块表，entry[0]=IPA 0x0（外设）、entry[1]=IPA 0x40000000（代码），故意不映射 0x80000000 用于 fault。配 `VTCR_EL2`（T0SZ=25, SL0=1）→ `VTTBR_EL2`（表基址）→ `HCR_EL2.VM=1` 使能。
- **guest 建 stage 1**：`stage1_l1[]` 多映射 entry[2]=0x80000000（这样 stage 1 通过、stage 2 挡住），配 MAIR/TCR/TTBR0，`SCTLR_EL1.M=1` 开 MMU。
- **`VTTBR_EL2` 的 `BADDR` 与两张表的位置**：`BADDR` 本质就是 `stage2_l1` 的地址。本例 `stage2_l1` 链接在 0x40007000，故 `VTTBR_EL2 = 0x40007000`；而 `BADDR` 占寄存器的 `[47:1]` 位（bit0 留给 `CnP`），字段值 = 地址右移 1 位 = `0x40007000 >> 1 = 0x20003800`，还原时 `<< 1` 即得表基址。`stage1_l1`（0x40006000）与 `stage2_l1`（0x40007000）是两个独立的 4KB 数组、在 `.bss` 里相邻：前者由 `TTBR0_EL1` 指向、管 stage 1（VA→IPA），后者由 `VTTBR_EL2` 指向、管 stage 2（IPA→PA）——所以 `BADDR=0x20003800` 指向的是 stage2_l1，和 stage1_l1 无关（若看 `TTBR0_EL1` 的 BADDR，则是 `0x40006000 >> 1 = 0x20003000`）。
- **两个踩坑点**（已在 §四 解释）：
  - 1GB 块 entry 的 `bit[1:0]=0b01`（0b11 是 table 指向下一级）；
  - `T0SZ=25` 对应 L1 起始的 3 级翻译，写 16 会让硬件按 L0 解释。

##### 11.3.6.1 `stage2_l1[]` 的块描述符怎么拼、存在哪

`stage2_l1[]` 是内存里的页表数组（基址 0x40007000，每项 8 字节）：`stage2_l1[0]` 写进 0x40007000、`stage2_l1[1]` 写进 0x40007008；`VTTBR_EL2` 只存表头地址 0x40007000（BADDR=0x20003800），**不存这些描述符的值**。MMU 先靠 VTTBR 找到表头，再用 `IPA[38:30]` 作索引到内存里取对应项。

`0x400004FD` 拆成"高位=映射到的物理地址，低位=固定属性"：

```text
0x400004FD = 0x40000000 | 0x4FD
  0x40000000   目标物理地址（1GB 对齐；这里做 IPA 0x40000000 → PA 0x40000000 的 identity 映射）
  0x4FD = 0b100_1111_1101
    bit10  = 1     AF=1
    bit9:8 = 00    SH=0
    bit7:6 = 11    S2AP=3     可读+可写
    bit5:2 = 1111  MemAttr=15 Normal、可缓存 WB
    bit1:0 = 01    块描述符（0b11 是"指向下一级表"）
```

所以它是"合法块描述符 = 1GB 对齐物理地址 | 0x4FD"。可以换成别的数，但含义随之改变：

| 想要的效果 | 描述符 |
| --- | --- |
| IPA 0x0 → PA 0x0，RW、Normal | `0x000004FD` |
| IPA 0x40000000 → PA 0x40000000，RW、Normal（本例） | `0x400004FD` |
| IPA 0x40000000 → PA 0x80000000，RW、Normal | `0x800004FD` |
| 同上但只读 | `0x4000047D` |
| 同上但用 Device 内存 | `0x400004C1` |

不能随便填：`bit[1:0]` 必须是 `0b01`（block），填 `0b11` 会被当成"表描述符"去读下一级页表；地址部分必须 1GB 对齐（`bit[29:0]` 为 0，否则会和属性位冲突），写成非法编码会触发 fault 或映射错地址。本示例要"代码在 PA=IPA=0x40000000 且可读写可缓存"，于是正好是 `0x40000000 | 0x4FD = 0x400004FD`；`entry[0]` 只是把基址换成 0x0，`entry[2]` 留 0（无效）用来触发 stage 2 fault。

#### 11.3.7 `guest_entry`（7 个 STEP，运行在 EL1）

依次验证 7 个机制，每个 STEP 一条异常指令/机制触发，走一遍"进入异常 → 处理 → ERET"后继续下一个：

```c
mrs midr_el1 / mpidr_el1      // STEP 1：§7.2 虚拟值（无需陷阱）
mrs id_aa64mmfr0_el1          // STEP 2：§7.1 ID 陷阱
wfi                           // STEP 3：§7 WFI 陷阱
daifclr #2/#1/#4 + 等标志      // STEP 4：§8 vIRQ/vFIQ/vSError
mrs cntpct/cntvct             // STEP 5：§9 CNTVOFF
el1_enable_stage1 + 访问 0x80000000  // STEP 6：§6 stage2 fault
hvc #0 + mrs vttbr_el2        // STEP 7：§11 嵌套虚拟化 NV
```

#### 11.3.8 `mask_spsr` 与 guest 中断处理器

```c
static void mask_spsr(unsigned int bit) {
    unsigned long spsr; mrs spsr, spsr_el1;
    spsr |= (1UL << bit);       // I=bit7 / F=bit6 / A=bit8
    msr spsr_el1, spsr;
}
```

guest 收到虚拟中断后，置 `SPSR_EL1` 对应屏蔽位（I/F/A），这样 `eret` 恢复 PSTATE 后中断保持屏蔽，避免 VI/VF/VSE 仍置位时虚拟中断反复触发——**不能只用 `daifset`**，因为 eret 会从 SPSR 恢复 PSTATE 把 daifset 覆盖掉。

### 11.4 linker.ld

```ld
. = 0x40000000;          // QEMU virt RAM 起点 = 复位入口
.text : { *(.text.boot) *(.text.vector) *(.text*) }
...
_stack_top = . + 0x10000;   // 64KB 栈
```

`.text.boot` 最前、`.text.vector` 其次，保证 `_start` 在 0x40000000、三张向量表在其后 0x800 对齐。EL3/EL2/EL1 共用一个 64KB 栈（三张表在同一映像，栈顶各用所需）。

#### 11.4.1 各段大小与 `_stack_top` 怎么算出来的

`ldr x0, =_stack_top` 是伪指令，取的是符号 `_stack_top` 的**链接地址**（不是读那块内存），所以 x0 的值完全由 `linker.ld` 的布局决定：`_stack_top = ALIGN16(镜像末尾) + 0x10000`。`linker.ld` 本身不"计算"大小，它把各 `.o` 的输入段按通配归并成输出段、按对齐补 padding；输出段大小 = 各输入段之和 + 对齐填充（用 `aarch64-linux-gnu-objdump -h build/bare-metal/*.o` 可看原始分量）。

当前构建的段布局（`build/bare-metal/kernel.elf`）：

| 输出段 | 起址 | 大小 | 结束 | 主要来源 |
| --- | --- | --- | --- | --- |
| `.text` | 0x40000000 | 0x38F4 | 0x400038F4 | boot.o `.text.boot` + vector_table.o `.text.vector`（三张向量表）+ main.o `.text`（含 guest 代码），加对齐填充 |
| `.rodata` | 0x40003900 | 0x0AF1 | 0x400043F1 | 字符串/常量（`.rodata*`） |
| `.eh_frame` | 0x400043F8 | 0x0238 | 0x40004630 | C 代码栈回溯表（脚本未声明，链接器当孤儿段排在其后） |
| `.bss` | 0x40005000 | 0x3000 | 0x40008000 | 全局变量 + `stage1_l1` / `stage2_l1` 两张 4KB 页表 |

`_stack_top` 的推导：

```text
.bss 结束                 = 0x40008000
ALIGN(16)                 = 0x40008000（已是 16 字节对齐）
_stack_top = . + 0x10000  = 0x40018000
```

内存全景（`.bss` 从 0x40005000 起，是因为 `stage1_l1`/`stage2_l1` 要求 4KB 对齐，把 `.bss` 顶到 0x1000 边界）：

```text
0x40018000  _stack_top        ← 64KB 栈顶 [0x40008000, 0x40018000)，SP 初值
0x40008000  ALIGN(16) 后的镜像末尾（.bss 到此为止）
0x40007000  stage2_l1（0x1000，4KB 页表）
0x40006000  stage1_l1（0x1000，4KB 页表）
0x40005000  .bss 起始（g_trapped / g_virq_ok / g_vfiq_ok 等小全局变量）
0x400043f8  .eh_frame  0x238
0x40003900  .rodata    0xAF1
0x40000000  .text      0x38F4（.text.boot + 三张向量表 + guest/main 代码）
            （地址自上而下递减，最上面一行地址最高）
```

所以 `_stack_top = 0x40008000 + 0x10000 = 0x40018000`，其中 `0x10000` 是 64KB 栈，栈区间为 `[0x40008000, 0x40018000)`，`mov sp, x0` 后 SP 从 0x40018000 向下增长。这个值会随代码和全局变量大小平移——仓库里旧的预构建 `kernel.elf` 曾算得 0x400117a0，重新 `make` 后变为 0x40018000；但公式 `ALIGN16(镜像末尾) + 0x10000` 始终不变。

---

## 附：完整执行输出

```text
========== AArch64 虚拟化验证 启动 ==========

Machine:          virt (secure=on, virtualization=on)
Hypervisor:       EL2（独立式 Type 1）
[EL2]   当前级别 EL2（非安全 hypervisor，NS.EL2）
[REG]   ID_AA64PFR0.SEL2 = 0x0000000000000001
[EL2]   §12：SCR_EL3.EEL2=1 已使能安全 EL2（FEAT_SEL2），已从 S.EL2 返回 NS.EL2
[REG]   HCR_EL2   = 0x0000000080042038
[REG]   VPIDR_EL2 = 0x00000000411fd073
[REG]   VMPIDR_EL2 = 0x00000000c0a80001
[REG]   CNTVOFF_EL2 = 0x0000000000010000
[EL2]   已配 HCR_EL2(TWI/TID3/FMO/IMO/AMO)、VPIDR/VMPIDR、CNTVOFF，ERET 到 guest
[EL2]   VHE 演示：E2H=1，写 TTBR0_EL1 重定向到 TTBR0_EL2
[REG]   TTBR0_EL2 = 0x0000000000001234
[EL2]   清 E2H 恢复
[EL2]   已建 stage2 页表(仅映射 IPA 0x40000000)并 HCR_EL2.VM=1 使能
[EL1]   当前级别 EL1（guest）

[STEP 1/7] 虚拟寄存器值（VPIDR_EL2/VMPIDR_EL2）
[REG]   MIDR_EL1  = 0x00000000411fd073
[REG]   MPIDR_EL1 = 0x00000000c0a80001
[EL1]   读到的 MIDR/MPIDR 是 hypervisor 设的虚拟值，非真实硬件值

[STEP 2/7] ID 寄存器陷阱（HCR_EL2.TID3）
[EL1]   guest 读 ID_AA64MMFR0_EL1（将被陷阱到 EL2）...
[EL2]   捕获 ID 寄存器陷阱：EC=0x18 (MRS)，目标 Rt=x0
[EL2]   模拟完成，ELR+4 跳过该 MRS 指令
[OK]    ID 寄存器访问被 trap 后返回

[STEP 3/7] 陷阱与模拟（WFI 被 TWI 陷阱）
[EL1]   guest 执行 WFI（将被陷阱到 EL2）...
[EL2]   捕获 WFI 陷阱：EC=0x01 (Trapped WFI/WFE)
[EL2]   已置 HCR_EL2.VI/VF/VSE，生成 vIRQ/vFIQ/vSError
[OK]    WFI 被 trap 到 EL2 后返回

[STEP 4/7] 虚拟异常（vIRQ + vFIQ + vSError）
[IRQ]   收到 vIRQ
[FIQ]   收到 vFIQ
[SErr]  收到 vSError

[STEP 5/7] 定时器虚拟化（CNTVOFF_EL2 虚拟计数）
[REG]   CNTPCT_EL0 = 0x000000000063fd01
[REG]   CNTVCT_EL0 = 0x000000000063071a
[EL1]   虚拟计数 = 物理计数 - CNTVOFF_EL2(0x10000)

[STEP 6/7] stage 2 翻译（IPA 隔离与 fault）
[EL1]   已建 stage1 页表(identity)并开 MMU
[EL2]   捕获 stage2 fault：EC=0x24 (Data abort)，HPFAR_EL2(IPA)=0x0000000000800000
[OK]    stage2 fault 被捕获后返回
[REG]   HPFAR_EL2 = 0x0000000000800000

[STEP 7/7] 嵌套虚拟化（HCR_EL2.NV）
[EL1]   Guest Hypervisor 发 HVC 设 NV，再读 VTTBR_EL2（_EL2 寄存器）...
[EL2]   HVC：设 HCR_EL2.NV=1（ELR 保持指向下一条 mrs）
[EL2]   捕获 Guest Hypervisor 访问 _EL2 寄存器（嵌套虚拟化 NV），Rt=x0，清 NV
[OK]    嵌套虚拟化陷阱验证完成

========== 全部验证完成（虚拟值+陷阱+虚拟异常+定时器+stage2+嵌套） ==========
```

（寄存器地址/计数值因运行时刻不同会浮动，属正常。日志支持 `NO_COLOR=1` 关闭颜色。）