# AArch64 内存管理（MMU）—— 概念、实现与结果印证

本文档按《AArch64 内存管理（中文精读版）》章节组织，把**文段内容**、**代码实现**、**执行结果**、**因果解释**串在一起。全部代码是一个 EL1 裸机示例：复位进入 EL3 后 `ERET` 到非安全 EL1，在 EL1 建页表、开 MMU，并验证 stage 1 翻译的主要机制。

| 章节 | 机制 | 状态 |
|---|---|---|
| §1/§2 | 虚拟地址 → 物理地址、隔离/非恒等映射 | ✅ 已验证 |
| §3 | MMU、表遍历、表项、多级查找 | ✅ 已验证 |
| §4.1 | Stage 1 / Stage 2 | ✅ Stage 1；Stage 2 见 04 示例 |
| §4.2 | 物理地址空间与安全状态 | 概念（本例运行在 NS.EL1） |
| §4.3 | VA/PA/IPA 地址大小、`TnSZ` | ✅ 已验证（读 ID + TCR） |
| §4.4 | ASID | ✅ 寄存器设置（本例 nG=0，ASID 不参与匹配） |
| §4.5 | VMID | ✅ 设置/读取（stage 2 关闭，仅 TLB 标记） |
| §4.6 | CnP | ✅ 读 ID + 置 TTBR 位 |
| §5 | 翻译表项格式（table/block/page/invalid） | ✅ 已验证 |
| §6 | 4KB 颗粒、起始级别 L0、控制寄存器 | ✅ 已验证 |
| §6.3 | MMU 禁用时平坦映射 | ✅ 开 MMU 前运行；概念说明 |
| §7.1 | TLB 更新规则、BBM | ✅ 已验证 |
| §7.2 | BBMx（免 BBM 改变大小） | 概念（未实现） |
| §7.3 | TLBI 指令格式（VA 操作数/ASID） | ✅ 已验证（VAAE1IS） |
| §7.4 | TLBI 域（FEAT_TLBID） | 概念（未实现） |
| §8.1 | Contiguous 位 | 概念（未实现） |
| §8.2 | FEAT_CCONT | 概念（未实现） |
| §9 | AT 地址翻译指令 / `PAR_EL1` | ✅ 已验证 |
| §10 | 知识自测 | 见精读版原文 |

代码位置：`src/bare-metal/`（EL1 裸机，QEMU `virt`）。

运行方式：

```bash
make -C src/bare-metal run
# QEMU: -machine virt,secure=on,virtualization=on -cpu max -kernel kernel.elf
```

要点：

- `secure=on,virtualization=on`：实现 EL3/EL2，复位进 EL3；
- `boot.S` 设 `SCR_EL3.NS=1/RW=1`、`HCR_EL2.RW=1` 后 `ERET` 到 NS.EL1；
- 只做 **stage 1**（`HCR_EL2.VM=0`）；`VTTBR_EL2` 只设 VMID；
- `SCTLR_EL1` 只开 `M`，不开 C/I，避免裸机 cache 维护。

---

## 一、虚拟地址、物理地址与 MMU（§1–§3）

### 文段

软件只使用**虚拟地址（VA）**，MMU 把它翻译成**物理地址（PA）**。翻译关系放在内存里的**翻译表（页表）**中；MMU 先查 **TLB**（翻译缓存），miss 时由**表遍历单元**按 TTBR 基址和 VA 各级索引自动走表。每一级表项要么指向下一级表，要么直接给出块/页的物理地址；VA 的低位是块内偏移，翻译时原样保留。

### 代码

`main.c` 的 `build_tables()`（`main.c:172`）建立 4KB 颗粒、L0→L3 的四级表：

```c
l0[0] = (unsigned long)l1 | DESC_TABLE;
l1[0] = (unsigned long)l2_0 | DESC_TABLE;   /* 0x0000_0000 - 0x3FFF_FFFF */
l1[1] = (unsigned long)l2_1 | DESC_TABLE;   /* 0x4000_0000 - 0x7FFF_FFFF */
l1[2] = (unsigned long)l2_2 | DESC_TABLE;   /* 0x8000_0000 - 0xBFFF_FFFF */
l2_0[0x48] = block_device(UART_BASE);       /* UART 2MB block */
l2_1[0]    = block_normal(RAM_BASE);        /* RAM 2MB block */
l2_2[0x00] = (unsigned long)l3_test | DESC_TABLE;
l2_2[0x80] = (unsigned long)l3_ro | DESC_TABLE;
l3_test[0] = page_rw((unsigned long)test_page_a);
l3_ro[0]   = page_ro((unsigned long)ro_page);
```

### 结果

```text
[PTE] 低两位：00=invalid，01=block，11=table(L0–L2)/page(L3)
[PTE] 属性：AttrIndx 0=Normal WB / 1=Device nGnRnE；AF=1 已访问；AP 0=RW / 2=RO
[PTE] L0[0]                               = 0x000000004000d003  table   PA=0x4000d000
[PTE] L1[1] (0x4000_0000)                 = 0x000000004000b003  table   PA=0x4000b000
[PTE] L2_0[0x48] (UART 2MB)               = 0x0040000009000405  block   PA=0x09000000  Device nGnRnE AP=RW   AF=1
[PTE] L2_1[0] (RAM 2MB)                   = 0x0000000040000701  block   PA=0x40000000  Normal WB     AP=RW   AF=1
[PTE] L2_2[0x00] -> L3_test               = 0x0000000040009003  table   PA=0x40009000
[PTE] L2_2[0x80] -> L3_ro                 = 0x0000000040008003  table   PA=0x40008000
[PTE] L3_test[0] (0x8000_0000 page)       = 0x0000000040007703  page    PA=0x40007000  Normal WB     AP=RW   AF=1
[PTE] L3_ro[0] (0x9000_0000 RO page)      = 0x0000000040005783  page    PA=0x40005000  Normal WB     AP=RO   AF=1
[PTE] L2_2[0x100] (0xA000_0000 unmapped)  = 0x0000000000000000  invalid  (访问会触发 translation fault)
[MMU] VA 0x4000_0000 (RAM) 在 L1[1]，用 2MB Normal block 恒等映射
[MMU] VA 0x8000_0000 遍历：L0[0] → L1[2] → L2[0] → L3[0] → 4KB page PA=0x40007000
[MMU] VA 0x0900_0000 遍历：L0[0] → L1[0] → L2[0x48] → 2MB block PA=0x09000000 (L2 结束)
```

### 为什么

- 4KB 颗粒下，VA 的 `[47:39]/[38:30]/[29:21]/[20:12]` 分别索引 L0/L1/L2/L3，`[11:0]` 是页内偏移。
- UART 落在 L1[0]（0x0–0x3FFF_FFFF）→ L2_0[0x48]（`0x0900_0000 / 2MB = 0x48`），是一个 **2MB block**，遍历到 L2 就结束，不再走 L3。
- `0x8000_0000` 落在 L1[2] → L2_2[0] → L3_test[0]，是 **4KB page**，走满四级。
- `0xA000_0000` 对应 L2_2[0x100]，表项为 0（invalid），所以访问它必然触发 translation fault。
- 描述符低两位：`0b11` 在 L0–L2 是 table、在 L3 是 page；`0b01` 是 block；`0b00` 是 invalid。

---

## 二、地址空间与地址大小（§4）

### 文段

AArch64 有多个翻译机制（NS.EL0/EL1、NS.EL2、EL3 等）；EL0/EL1 的 stage 1 把 VA 翻成 IPA，stage 2 再把 IPA 翻成 PA。VA 大小由 `TCR_ELx.TnSZ` 控制：`地址位数 = 64 − TnSZ`；PA 大小由实现决定，由 `ID_AA64MMFR0_EL1.PARange` 报告。ASID/VMID 用来给 TLB 项打标签，CnP 允许跨 PE 共享 TLB 项。

### 代码

`main.c step1` 读 ID 和设置 VMID（`boot.S` 设置 `VTTBR_EL2`）：

```c
mrs x0, id_aa64mmfr0_el1      // PARange
mrs x0, id_aa64mmfr2_el1      // CnP
msr vttbr_el2, x1             // boot.S：VMID=0x55
```

`TCR_EL1` 设 `T0SZ=16`、4KB 颗粒；`TTBR0_EL1` 设 ASID=0x12，并在支持时置 CnP。

### 结果

```text
[REG] ID_AA64MMFR0_EL1                    = 0x2100032310201126
[VAL] PARange                             = 6
[VAL] 物理地址位数                        = 52
[VAL] ID_AA64MMFR2.CnP                    = 1
[REG] VTTBR_EL2 (VMID=0x55)               = 0x0055000000000000
[MMU] TCR_EL1.T0SZ=16 → 48 位 VA，4KB 颗粒，起始级别 L0
[REG] TCR_EL1                             = 0x0000000000003510
[MMU] TCR_EL1.IPS=32 位(PS=0)，本例所有地址均 < 4GB
[REG] TTBR0_EL1 (ASID/CnP)                = 0x001200004000e001
[MMU] TTBR0: ASID=0x12；CnP 由 FEAT_CnP 决定(见上面的 ID_AA64MMFR2.CnP)
```

### 为什么

- `PARange=6` 表示物理地址最大 52 位；但本例所有 PA（页表、RAM、UART、测试页）都 < 4GB，所以 `TCR_EL1.IPS` 取 32 位即可，输出地址不会越界。
- `TTBR0_EL1 = 0x001200004000e001`：高 16 位是 ASID=0x12，低 bit0=1 是 CnP，`BADDR` 指向 L0 表。
- `VTTBR_EL2` 只有 VMID（0x55），`BADDR=0`；`HCR_EL2.VM=0`，stage 2 关闭。按 §4.5，即使不开 stage 2，EL0/EL1 翻译仍会用 VMID 标记 TLB。
- 本例页表项都是全局映射（`nG=0`），所以 ASID 只是“设了值”，不参与 TLB 匹配；要验证 ASID 的隔离效果需要两套页表/两个 ASID，本例未做。

---

## 三、翻译表格式、颗粒与起始级别（§5/§6）

### 文段

每个表项 64 位，底部两位决定类型；block/page 描述符带输出地址、AF、SH、AP、AttrIndx 等。AArch64 支持 4KB/16KB/64KB 三种颗粒；颗粒与 VA 大小共同决定起始级别：从高往低找第一个“索引位不全为 0”的级别。`TCR_EL1` 控制 TnSZ/TGn/IPS/SH/IRGN/ORGN，`MAIR_EL1` 定义 AttrIndx 对应的内存类型。

### 代码

`main.c` 用 `MAIR_EL1=0x00FF`（Attr0=Normal WB，Attr1=Device-nGnRnE）、`TCR_EL1=0x3510`（T0SZ=16、TG0=4KB、IRGN0/ORGN0=WB、SH0=inner shareable）：

```c
tcr  = 0x3510UL;
mair = 0x00FFUL;
```

### 结果

```text
[PTE] L3_test[0] (0x8000_0000 page)       = 0x0000000040007703  page    PA=0x40007000  Normal WB     AP=RW   AF=1
[PTE] L3_ro[0] (0x9000_0000 RO page)      = 0x0000000040005783  page    PA=0x40005000  Normal WB     AP=RO   AF=1
[REG] MAIR_EL1                            = 0x00000000000000ff
[REG] TCR_EL1                             = 0x0000000000003510
```

### 为什么

- `T0SZ=16` → 48 位 VA；4KB 颗粒下 L0 索引位 `[47:39]`，因此从 **L0** 开始。
- `AttrIndx=0` 指向 MAIR Attr0（Normal WB），用于 RAM/测试页；`AttrIndx=1` 指向 Attr1（Device-nGnRnE），用于 UART。
- `AP=0` 表示 EL1 可读写；`AP=2`（`AP[2]=1`）表示 EL1 只读。
- `AF=1`：访问标志预先置 1，避免第一次访问触发 Access Flag fault。
- UART 的 Device block 还置了 `UXN`（不可执行），防止从设备空间取指。

---

## 四、打开 MMU：平坦映射与恒等映射（§6.2/§6.3）

### 文段

`SCTLR_ELx.M=0` 时 MMU 关闭，所有地址平坦映射（输入=输出，没有权限/属性检查）。启动早期先在这个状态下建表、配 TTBR/TCR/MAIR，再打开 M。打开 M 后，取指地址必须仍然有效——通常先建好**恒等映射**，让开 M 前后的 PC 无缝衔接。

### 代码

`main.c step3` 配好寄存器后只置 `SCTLR_EL1.M`：

```c
msr mair_el1, mair;
msr tcr_el1, tcr;
msr ttbr0_el1, ttbr0;
dsb ish; isb;
mrs sctlr; sctlr |= 1; msr sctlr_el1, sctlr; isb;   /* M=1 */
```

### 结果

```text
[REG] SCTLR_EL1 (before)                  = 0x0000000000c50838
[REG] SCTLR_EL1 (after)                   = 0x0000000000c50839
[MMU] MMU 已打开：UART 通过 Device 2MB block 继续可用
[REG] 恒等映射读 g_probe                  = 0x1122334455667788
```

### 为什么

- `0x...38 → 0x...39` 只变了 bit0（M）；C/I 未开，避免裸机下 cache 维护。
- 开 M 后程序仍在 `0x4000_xxxx` 取指/访问数据，因为 L2_1[0] 把 0x4000_0000 开始的 2MB 恒等映射成 Normal RAM；UART 也在表里映射为 Device，所以打印不中断。
- 这正是 §6.3 的“先平坦跑 → 建含恒等映射的表 → 开 M”的启动流程。

---

## 五、非恒等映射、属性与权限（§2/§6）

### 文段

虚拟地址可以映射到不同的物理位置；表项属性决定内存类型（Normal/Device）、可缓存性、共享性和访问权限。只读页（AP[2]=1）的写访问会被权限检查拦截。

### 代码

`VA_TEST=0x8000_0000` 在 L3 映射到 `test_page_a`（PA 在 0x4000_xxxx），不是恒等映射：

```c
*(volatile unsigned int *)VA_TEST = 0x12345678U;
v = *(volatile unsigned int *)test_page_a;   // 通过符号读同一个 PA
```

### 结果

```text
[REG] test_page_a 物理地址                = 0x0000000040007000
[REG] 通过 VA 0x8000_0000 写入            = 0x0000000012345678
[REG] 通过符号读 test_page_a              = 0x0000000012345678
```

### 为什么

`0x8000_0000` 不是 RAM 的物理地址，但 L3_test[0] 把它映射到 `test_page_a` 的 PA；写入后从符号地址读回同一个值，说明 VA→PA 翻译生效，且不是恒等映射。

---

## 六、翻译故障与权限故障（§4.3/§6）

### 文段

访问未映射地址会产生 translation fault；访问权限不满足会产生 permission fault。同步异常进入 EL1 向量表，`ESR_EL1` 给出 EC/ISS（含 DFSC），`FAR_EL1` 给出故障 VA，`ELR_EL1` 给出触发指令地址。数据中止的 `ELR` 指向触发指令本身，处理后通常 `+4` 跳过。

### 代码

`main.c` 的 `sync_handler_c`（`main.c:309`）打印并推进 ELR：

```c
ec   = (esr >> 26) & 0x3F;
dfsc = esr & 0x3F;
if (ec == 0x25 || ec == 0x24) {
    ...
    msr elr_el1, elr + 4;
}
```

### 结果

```text
[REG] ESR_EL1                             = 0x000000009600004f
[REG] FAR_EL1                             = 0x0000000090000000
[REG] ELR_EL1                             = 0x0000000040002154
[EXC] EC=0x25 DFSC=0x0f Permission fault, level 3
[EXC] ELR_EL1 += 4，跳过 fault 指令后继续
[VAL] 权限故障计数                        = 1

[REG] ESR_EL1                             = 0x0000000096000006
[REG] FAR_EL1                             = 0x00000000a0000000
[REG] ELR_EL1                             = 0x0000000040002190
[EXC] EC=0x25 DFSC=0x06 Translation fault, level 2
[EXC] ELR_EL1 += 4，跳过 fault 指令后继续
[VAL] 翻译故障计数                        = 1
```

### 为什么

- 写 `0x9000_0000`（RO 页）：EC=0x25（同 EL 数据中止），DFSC=0x0F（level 3 permission fault），FAR 正是 `0x9000_0000`。
- 读 `0xA000_0000`：L2_2[0x100] 无效，DFSC=0x06（level 2 translation fault），FAR 是 `0xA000_0000`。
- 处理器 `ELR+4` 后 `eret`，所以故障后程序继续往下执行，两个计数都为 1。

---

## 七、地址翻译指令 AT（§9）

### 文段

`AT` 让软件“试译”一个地址，结果写入 `PAR_EL1`：成功时给出输出地址和属性，失败时给出故障类型（FST），不触发异常。`AT S1E1R/W` 表示按 EL1 的 stage 1 机制、以读/写权限查询。

### 代码

```c
at s1e1r, %1; isb; mrs %0, par_el1   // 读查询
at s1e1w, %1; isb; mrs %0, par_el1   // 写查询
```

### 结果

```text
[AT] AT S1E1R 0x8000_0000                PAR_EL1=0xff00000040007b80  PA=0x0000000040007000
[AT] AT S1E1W 0x9000_0000 (RO)           PAR_EL1=0x000000000000081f  FAULT: Permission fault, level 3
[AT] AT S1E1R 0xA000_0000 (unmapped)     PAR_EL1=0x000000000000080d  FAULT: Translation fault, level 2
```

### 为什么

- 成功：`PAR_EL1.bit0=0`，PA 在 `[51:12]`，掩码后得到 `0x40007000`。
- 失败：`PAR_EL1.bit0=1`，FST 在 `[6:1]`：`0x81f → 0xF`（permission L3），`0x80d → 0x6`（translation L2）。
- 同一个 RO 页用 `S1E1R` 会成功、用 `S1E1W` 会失败——这正是 AT 的“按访问类型预检”。

---

## 八、TLB 与 TLBI / BBM（§7）

### 文段

TLB 缓存的是“在给定配置下对表项的解释”。改表项或改控制字段后，必须让受影响的 TLB 项失效，否则可能继续用旧翻译。把有效翻译改成另一个有效翻译时，要按 **BBM（Break Before Make）**：先标记无效 → `DSB` → `TLBI` → `DSB` → 写入新映射 → `DSB`；把“无效”变“有效”时通常不需要再次 TLBI。

### 代码

`main.c step8` 先读 `VA_TEST` 建立 TLB，再改 L3 PTE 到 `test_page_b`：

```c
l3_test[0] = page_rw((unsigned long)test_page_b);
dsb ish;
v2 = *(volatile unsigned int *)VA_TEST;   // 未 TLBI：可能命中旧 TLB
tlbi_vaae1is(VA_TEST);                    // TLBI 的 VA 操作数 = VA>>12
v3 = *(volatile unsigned int *)VA_TEST;
```

### 结果

```text
[REG] 初始：VA→A                         = 0x000000000000aaaa
[PTE] L3_test[0] (after change)           = 0x0000000040006703  page    PA=0x40006000  Normal WB     AP=RW   AF=1
[REG] test_page_b PA                      = 0x0000000040006000
[AT] 改 PTE 后 AT S1E1R                  PAR_EL1=0xff00000040006b80  PA=0x0000000040006000
[REG] 改 PTE 后(未 TLBI)                  = 0x000000000000aaaa
[TLB] 仍读到旧值 0xAAAA → TLB 命中旧翻译
[AT] TLBI 后 AT S1E1R                    PAR_EL1=0xff00000040006b80  PA=0x0000000040006000
[REG] TLBI VAAE1IS 后                     = 0x000000000000bbbb
[REG] BBM 重建为 A(不再 TLBI)             = 0x000000000000aaaa
[TLB] invalid→valid 不需要再次 TLBI，符合 §7.1
```

### 为什么

- 改 PTE 后 `AT` 已经能看到新 PA（表遍历读到了新表项），但数据读仍返回旧值 `0xAAAA`，说明数据路径命中了旧 TLB 项。
- `TLBI VAAE1IS` 后读到 `0xBBBB`。注意 TLBI 的 VA 操作数格式：`Xt[43:0] = VA[55:12]`，`Xt[63:48] = ASID`；代码里是 `(va >> 12) & ((1<<44)-1)`。直接把完整 VA 传给 `TLBI VAE1IS` 不会匹配到页（这也是 QEMU 上实际踩到的点）。
- BBM 段：PTE 先清 0 → `DSB` → `TLBI` → 再写回 A 的 PTE → `DSB`，读回 A。因为 TLB 不允许缓存“导致 translation fault 的翻译”，invalid→valid 不需要第二次 TLBI。

---

## 九、连续映射、TLBI 域、FEAT_CCONT（概念）

以下机制本示例**未实现**，原因如下：

- **§8.1 Contiguous 位**：需要 16 个（4KB L3）相邻表项满足对齐、连续 OA、相同属性等一组约束；置位只是给 MMU 的提示，是否合并 TLB 项由实现决定，难以在 QEMU 上做稳定验证。
- **§8.2 FEAT_CCONT**：属于较新的可选特性，需要 `ID_AA64MMFR3_EL1.CCONT` 与 `TCR2_ELx.CC`；本示例未启用，也没有构造可配置连续区域。
- **§7.2 BBMx**：需要 `ID_AA64MMFR2_EL1.BBM` 等级与 nT 位；本例用传统 BBM 就足够演示。
- **§7.4 TLBI 域（FEAT_TLBID）**：属于 Armv9.7 的新特性，QEMU 当前不提供可验证的域配置。

这些章节在精读版里有概念解释；本示例把可稳定验证的 stage 1 翻译、AT、TLBI/BBM 做实测。

---

## 十、代码详解（逐文件导读）

### 10.1 boot.S —— EL3 → NS.EL1

```asm
ldr x0, =vector_table; msr vbar_el1, x0     // EL1 向量表
mov x0, #((1<<10)|(1<<0)); msr scr_el3, x0  // NS=1, RW=1
mov x0, #(1<<31); msr hcr_el2, x0           // EL1 使用 AArch64
mov x1, #0x55; lsl x1, x1, #48; msr vttbr_el2, x1  // VMID=0x55
ldr x0, =_stack_top; msr sp_el1, x0
mov x0, #0x3c5; msr spsr_el3, x0            // EL1h + DAIF
ldr x0, =el1_entry; msr elr_el3, x0
eret
```

- **`HCR_EL2.RW=1` 是关键**：EL2 实现时，EL1 的 AArch64/AArch32 由 HCR_EL2.RW 决定；不设它，EL3 直接 `ERET` 到 AArch64 EL1 会被判为非法返回（PSTATE.IL）。
- `SCR_EL3.NS=1` 切非安全；`SPSR_EL3=0x3c5` 选 EL1h；`SP_EL1` 预置。
- `VTTBR_EL2.VMID=0x55`：即使 stage 2 关闭，EL0/EL1 翻译仍用 VMID 标记 TLB。

### 10.2 vector_table.S —— EL1 向量表

16 个入口，每项 `0x80`；程序在 EL1h（SPSel=1），数据中止命中“当前 EL + SP_ELx”组的 `+0x200`，进入 `sync_handler`。`sync_handler`：

```asm
save_all
mrs x0, esr_el1
mrs x1, far_el1
mrs x2, elr_el1
bl  sync_handler_c       // C 里 ELR+4 跳过 fault 指令
restore_all
eret
```

### 10.3 main.c —— 页表与验证步骤

#### 10.3.1 常量、页表与测试页（`main.c:20` 起）

```c
#define VA_TEST     0x0000000080000000UL
#define VA_RO       0x0000000090000000UL
#define VA_UNMAPPED 0x00000000A0000000UL

static unsigned long l0[512] __attribute__((aligned(4096)));
...
static unsigned char test_page_a[4096] __attribute__((aligned(4096)));
static unsigned char test_page_b[4096] __attribute__((aligned(4096)));
static unsigned char ro_page[4096]     __attribute__((aligned(4096)));
```

页表与测试页都在 `.bss`，由恒等映射的 2MB RAM block 覆盖。

#### 10.3.2 描述符构造（`main.c:153` 起）

```c
block_normal(pa) = pa | AF | SH_INNER | AP_RW | ATTR_NORMAL | 0b01;
block_device(pa) = pa | AF | AP_RW | ATTR_DEVICE | UXN | 0b01;
page_rw(pa)      = pa | AF | SH_INNER | AP_RW | ATTR_NORMAL | 0b11;
page_ro(pa)      = pa | AF | SH_INNER | AP_RO  | ATTR_NORMAL | 0b11;
```

#### 10.3.3 `build_tables()`（`main.c:172`）

按 §一 的索引填 L0/L1/L2/L3；UART 用 2MB Device block，RAM 用 2MB Normal block，`0x8000_0000/0x9000_0000` 用 4KB page，`0xA000_0000` 留 invalid。

#### 10.3.4 MMU 配置（`main.c:413` 附近）

```c
tcr  = 0x3510;                 // T0SZ=16, TG0=4KB, WB, inner shareable
mair = 0x00FF;                 // Attr0 Normal WB, Attr1 Device nGnRnE
ttbr0 = (unsigned long)l0 | (0x12UL << 48);
if (cnp) ttbr0 |= 1;           // CnP
msr mair_el1/tcr_el1/ttbr0_el1 ...
sctlr |= 1; msr sctlr_el1; isb; // M=1
```

#### 10.3.5 AT / TLBI 辅助函数（`main.c:256` 起）

```c
at s1e1r/s1e1w -> isb -> mrs par_el1
tlbi_vaae1is(va):
    op = (va >> 12) & ((1UL<<44)-1);   // Xt[43:0]=VA[55:12]
    dsb ish; tlbi vaae1is, op; dsb ish; isb;
```

#### 10.3.6 异常处理器（`main.c:309`）

读 `ESR_EL1/FAR_EL1/ELR_EL1`，按 EC/DFSC 分类，`msr elr_el1, elr+4` 后返回。

#### 10.3.7 主流程 9 个 STEP（`main.c:372`）

| STEP | 做什么 |
|---|---|
| 1 | 读 ID_AA64MMFR0/2，打印 PARange/CnP/VMID/T0SZ |
| 2 | 建 L0–L3 页表，打印 table/block/page/invalid 与索引 |
| 3 | 配 TCR/TTBR/MAIR，打开 MMU，验证恒等映射 |
| 4 | 非恒等映射 `0x8000_0000 → test_page_a` |
| 5 | 写只读页 → permission fault |
| 6 | 读未映射页 → translation fault |
| 7 | AT S1E1R/S1E1W + PAR_EL1 |
| 8 | TLB 命中旧值 → TLBI → 新值；BBM |
| 9 | 汇总 |

每个 STEP 是一个独立函数（`step1_ids` … `step9_summary`，`main.c:372` 起）；`main()`（`main.c:535`）只做编排：`zero_state → print_banner → step1..step9 → 完成横幅 → wfe 死循环`。

### 10.4 linker.ld

```ld
. = 0x40000000;
.text : { *(.text.boot) *(.text.vector) *(.text*) }
.rodata / .data
. = ALIGN(4096);
.bss : { *(.bss*) *(COMMON) }
_stack_top = . + 0x10000;      // 64KB 栈
```

页表/测试页要求 4KB 对齐，链接脚本在 `.bss` 前 `ALIGN(4096)`；所有内容都在 2MB RAM block 内。

---

## 十一、踩坑与实现细节

1. **EL3→EL1 的 AArch64 目标**：EL2 实现时，`HCR_EL2.RW=1` 必须设置，否则 `ERET` 被判非法，CPU 停在 EL3 并置 `PSTATE.IL`，表现为“没有任何输出”。
2. **TLBI 的 VA 操作数不是完整 VA**：`Xt[43:0]=VA[55:12]`、`Xt[63:48]=ASID`；代码用 `(va>>12)`，并用 `VAAE1IS` 覆盖所有 ASID（对全局映射也生效）。
3. **改 PTE 后先 `DSB ISH`**：保证表遍历能看到新表项；再按需 `TLBI/DSB/ISB`。
4. **数据中止的 `ELR` 指向触发指令本身**：handler 里 `ELR+4` 跳过；HVC/SVC 的 ELR 已指向下一条，不能 +4（本示例不涉及）。
5. **页表必须清零**：不能假设 QEMU 一定清 `.bss`；`memzero` 逐张表清零，避免垃圾表项。
6. **地址对齐**：2MB block 的 PA 必须 2MB 对齐，4KB page 的 PA 必须 4KB 对齐；描述符低两位：block=0b01、table/page=0b11。
7. **IPS 要覆盖所有输出地址**：本例 IPS=32 位，所有 PA < 4GB；若映射到 >4GB，需提高 IPS。
8. **Device 属性**：UART 用 Device-nGnRnE + `UXN`；开 MMU 前就要把 UART 映射好，否则开 M 后第一条打印就会 fault。
9. **只开 M，不开 C/I**：裸机下没有做 cache 维护，避免 C/I 打开后的一致性复杂度；页面属性仍按 Normal/Device 配好。
10. **stage 2 未开**：`HCR_EL2.VM=0`；`VTTBR_EL2` 只设 VMID。Stage 2 的完整验证见 04 示例。

---

## 附：完整执行输出

```text
========== AArch64 MMU 验证 启动 ==========

Exception level                     : EL1 (Non-secure)
Granule                             : 4KB
Stage                               : Stage 1 only (HCR_EL2.VM=0)

[STEP 1/9] ID 寄存器与地址大小(§4.3 / §6)
[REG] ID_AA64MMFR0_EL1                    = 0x2100032310201126
[VAL] PARange                             = 6
[VAL] 物理地址位数                        = 52
[VAL] ID_AA64MMFR2.CnP                    = 1
[REG] VTTBR_EL2 (VMID=0x55)               = 0x0055000000000000
[MMU] TCR_EL1.T0SZ=16 → 48 位 VA，4KB 颗粒，起始级别 L0

[STEP 2/9] 建立页表：L0→L3、block/page(§3 / §5 / §6)
[PTE] 低两位：00=invalid，01=block，11=table(L0–L2)/page(L3)
[PTE] 属性：AttrIndx 0=Normal WB / 1=Device nGnRnE；AF=1 已访问；AP 0=RW / 2=RO
[PTE] L0[0]                               = 0x000000004000d003  table   PA=0x4000d000
[PTE] L1[1] (0x4000_0000)                 = 0x000000004000b003  table   PA=0x4000b000
[PTE] L2_0[0x48] (UART 2MB)               = 0x0040000009000405  block   PA=0x09000000  Device nGnRnE AP=RW   AF=1
[PTE] L2_1[0] (RAM 2MB)                   = 0x0000000040000701  block   PA=0x40000000  Normal WB     AP=RW   AF=1
[PTE] L2_2[0x00] -> L3_test               = 0x0000000040009003  table   PA=0x40009000
[PTE] L2_2[0x80] -> L3_ro                 = 0x0000000040008003  table   PA=0x40008000
[PTE] L3_test[0] (0x8000_0000 page)       = 0x0000000040007703  page    PA=0x40007000  Normal WB     AP=RW   AF=1
[PTE] L3_ro[0] (0x9000_0000 RO page)      = 0x0000000040005783  page    PA=0x40005000  Normal WB     AP=RO   AF=1
[PTE] L2_2[0x100] (0xA000_0000 unmapped)  = 0x0000000000000000  invalid  (访问会触发 translation fault)
[MMU] VA 0x4000_0000 (RAM) 在 L1[1]，用 2MB Normal block 恒等映射
[MMU] VA 0x8000_0000 遍历：L0[0] → L1[2] → L2[0] → L3[0] → 4KB page PA=0x40007000
[MMU] VA 0x0900_0000 遍历：L0[0] → L1[0] → L2[0x48] → 2MB block PA=0x09000000 (L2 结束)

[STEP 3/9] 配置 TCR/TTBR/MAIR 并打开 MMU(§6.2 / §6.3)
[REG] MAIR_EL1                            = 0x00000000000000ff
[REG] TCR_EL1                             = 0x0000000000003510
[MMU] TCR_EL1.IPS=32 位(PS=0)，本例所有地址均 < 4GB
[REG] TTBR0_EL1 (ASID/CnP)                = 0x001200004000e001
[MMU] TTBR0: ASID=0x12；CnP 由 FEAT_CnP 决定(见上面的 ID_AA64MMFR2.CnP)
[REG] SCTLR_EL1 (before)                  = 0x0000000000c50838
[REG] SCTLR_EL1 (after)                   = 0x0000000000c50839
[MMU] MMU 已打开：UART 通过 Device 2MB block 继续可用
[REG] 恒等映射读 g_probe                  = 0x1122334455667788

[STEP 4/9] 非恒等映射：0x8000_0000 → test_page_a(§2 / §3)
[REG] test_page_a 物理地址                = 0x0000000040007000
[REG] 通过 VA 0x8000_0000 写入            = 0x0000000012345678
[REG] 通过符号读 test_page_a              = 0x0000000012345678

[STEP 5/9] 权限故障：写只读页 0x9000_0000(§6.2)
[EXC] synchronous exception (data abort)
[REG] ESR_EL1                             = 0x000000009600004f
[REG] FAR_EL1                             = 0x0000000090000000
[REG] ELR_EL1                             = 0x0000000040002154
[EXC] EC=0x25 DFSC=0x0f Permission fault, level 3
[EXC] ELR_EL1 += 4，跳过 fault 指令后继续
[VAL] 权限故障计数                        = 1
[MMU] 写只读页被拦截，处理器已 ELR+4 跳过并继续

[STEP 6/9] 翻译故障：访问未映射 0xA000_0000(§3 / §4.3)
[EXC] synchronous exception (data abort)
[REG] ESR_EL1                             = 0x0000000096000006
[REG] FAR_EL1                             = 0x00000000a0000000
[REG] ELR_EL1                             = 0x0000000040002190
[EXC] EC=0x25 DFSC=0x06 Translation fault, level 2
[EXC] ELR_EL1 += 4，跳过 fault 指令后继续
[VAL] 翻译故障计数                        = 1
[MMU] 未映射地址触发 translation fault，已继续

[STEP 7/9] 地址翻译指令 AT 与 PAR_EL1(§9)
[AT] AT S1E1R 0x8000_0000                PAR_EL1=0xff00000040007b80  PA=0x0000000040007000
[AT] AT S1E1W 0x9000_0000 (RO)           PAR_EL1=0x000000000000081f  FAULT: Permission fault, level 3
[AT] AT S1E1R 0xA000_0000 (unmapped)     PAR_EL1=0x000000000000080d  FAULT: Translation fault, level 2

[STEP 8/9] TLB 与 TLBI / BBM(§7)
[REG] 初始：VA→A                         = 0x000000000000aaaa
[PTE] L3_test[0] (after change)           = 0x0000000040006703  page    PA=0x40006000  Normal WB     AP=RW   AF=1
[REG] test_page_b PA                      = 0x0000000040006000
[AT] 改 PTE 后 AT S1E1R                  PAR_EL1=0xff00000040006b80  PA=0x0000000040006000
[REG] 改 PTE 后(未 TLBI)                  = 0x000000000000aaaa
[TLB] 仍读到旧值 0xAAAA → TLB 命中旧翻译
[AT] TLBI 后 AT S1E1R                    PAR_EL1=0xff00000040006b80  PA=0x0000000040006000
[REG] TLBI VAAE1IS 后                     = 0x000000000000bbbb
[REG] BBM 重建为 A(不再 TLBI)             = 0x000000000000aaaa
[TLB] invalid→valid 不需要再次 TLBI，符合 §7.1

[STEP 9/9] 汇总
[VAL] 权限故障累计                        = 1
[VAL] 翻译故障累计                        = 1
[MMU] block/page、属性/权限、AT、TLBI/BBM 验证完成

========== AArch64 MMU 验证 完成 ==========
```

（地址/计数因构建布局和运行时刻不同会浮动，属正常。）
