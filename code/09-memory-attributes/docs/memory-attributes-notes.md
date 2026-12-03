# AArch64 内存属性与特性 —— 概念、实现与结果印证

本文档按《AArch64 内存属性与特性（中文精读版）》章节组织，把**文段内容**、
**代码实现**、**执行结果**、**因果解释**串在一起。该文档是特权级/MMU 内容，
用 **EL1 裸机（QEMU virt）** 示例真实验证。无法在 QEMU 建模的部分（Device 非对齐
故障、DBM 硬件更新、权限间接/覆盖、数据端序）标注为"说明/未覆盖"。

| 章节 | 机制 | 状态 |
|---|---|---|
| §2 | 转换表与描述符字段 | ✅ 代码详解 11.3.1 |
| §2.1 | 层次化属性（PXNTable 一票否决） | ✅ 已验证 |
| §2.2 | MMU 关闭时的默认属性（Device-nGnRnE） | ✅ 已验证 |
| §3 | 两种内存类型（Normal / Device） | ✅ 已验证 |
| §4 | Device 四档子类型 | ✅ 说明 |
| §5 | MAIR 间接寄存器 | ✅ 已验证 |
| §6 | 可缓存性与可共享性 | ✅ 说明 |
| §7 | 权限 AP | ✅ 已验证 |
| §7.1 | PAN + LDTR/STTR | ✅ 已验证 |
| §7.2 | 执行权限 UXN / PXN | ✅ 已验证 |
| §8 | 权限间接 / 覆盖（PIR/POR） | ❌ QEMU 不支持 Armv8.9 |
| §9.1/9.2 | 访问标志 AF（软件/硬件更新） | ✅ 已验证 |
| §9.3 | 脏状态 DBM | 说明（QEMU HAFDBS=1 无 DBM） |
| §10.1 | 对齐 SCTLR.A | ✅ 已验证 |
| §10.2 | 端序 | ❌ QEMU 不支持数据大端 |
| §11 | 内存别名与不匹配类型 | ✅ 已验证 |

代码位置：`src/bare-metal/`（boot.S + vector_table.S + main.c + linker.ld + Makefile）。

运行方式：

```bash
make -C src/bare-metal run
# QEMU: -machine virt,secure=on,virtualization=on -cpu max -kernel kernel.elf
```

---

## 一、MMU 关闭时的默认属性（§2.2）—— 已验证

### 文段

MMU 一关就没有表可查，架构为"MMU 关闭"规定了一套默认属性：所有数据访问按
**Device-nGnRnE** 处理（无法区分 RAM 和外设，一刀切按最严格设备内存）；取指按
`SCTLR_ELx.I` 决定可缓存性；权限默认全开。

### 结果

```text
[REG]   SCTLR_EL1 = 0x0000000000c50838
[MMU]   SCTLR.M=0：MMU 关，所有数据访问按 Device-nGnRnE 处理
```

### 为什么

复位后 `SCTLR_EL1.M=0`，此刻写 UART 这类 MMIO 之所以能安全，是因为默认属性就
是"绝不聚合/重排/缓存的 Device"；代价是访存/取指全直通、没缓存，性能极差——
所以启动流程的标准任务就是尽早建表、开 MMU，把自己从默认值里"解救"出来。

---

## 二、内存类型 + MAIR 间接寄存器（§3/§5/§6）—— 已验证

### 文段

两种内存类型：**Normal**（RAM/ROM，可缓存可乱序可合并）与 **Device**（外设 MMIO，
有副作用，严格按程序序）。内存类型不直接写进转换表条目，而是用 3 位 **AttrIndx**
去 **MAIR_ELx** 里选一个 8 位属性值。

### 代码

```c
#define ATTR_DEV_nGnRnE  0x00UL
#define ATTR_NORMAL_WB   0xFFUL
#define ATTR_NORMAL_NC   0x44UL
#define ATTR_DEV_GRE     0x0CUL
#define MAIR_VAL ((ATTR_DEV_GRE<<24)|(ATTR_NORMAL_NC<<16)|(ATTR_NORMAL_WB<<8)|ATTR_DEV_nGnRnE)
// = 0x0C44FF00：Attr0=nGnRnE, Attr1=Normal WB/WA, Attr2=Normal NC, Attr3=Device-GRE
```

页表把地址空间分两类：

- **L1[0]**：1GB Device 块（`0x0~0x3FFF_FFFF`，UART/GIC），AttrIndx=0 → Device-nGnRnE；
- **L1[1]→L2**：2MB Normal 块（RAM），AttrIndx=1 → Normal WB/WA。

### 结果

```text
[REG]   MAIR_EL1 = 0x000000000c44ff00
```

### 为什么

`MAIR_EL1=0x0C44FF00`：四个槽各 8 位。描述符里只放 3 位 AttrIndx（`[4:2]`），
间接复用这 8 位的类型值——省下每一条转换表条目的空间（§5）。

可共享性（§6）由描述符的 **SH** 位（`[9:8]`）控制：`0b11`=Inner Shareable、
`0b10`=Outer Shareable、`0b00`=Non-shareable（Device 忽略此位，恒按 Outer 处理）。
本示例未显式设 SH（默认 Non-shareable），TCR 的 `SH0=3` 仅是"描述符未指定"时的兜底。
单核下 shareability 无可观察差异，故 §6 仅作说明，不单独开 STEP。

---

## 三、Device 内存与子类型（§3/§4/§10）—— 说明

### 文段

Device 按限制松紧分四档：GRE（都可）> nGRE > nGnRE > nGnRnE（都禁）——分别对应
聚合 G、重排序 R、提前写确认 E 三种属性的组合。nGnRnE 允许的 GRE 全允许，处理器
往更严格方向靠就是合规。

### 结果

```text
[DEV]   MAIR 里 Attr0=nGnRnE(0x00)、Attr3=Device-GRE(0x0C)，对比编码
```

### 为什么

本示例 MAIR 同时放了 nGnRnE（Attr0）和 GRE（Attr3）两个槽，展示同一 Device 类型
的不同子类型编码。但 QEMU TCG 不区分 Device 子类型的行为差异（聚合/重排/提前写），
故仅作编码对照；§10"Device 不允许非对齐访问"同理，TCG 未按内存类型建模对齐故障。

---

## 四、权限 AP（§7）—— 已验证

### 文段

`AP` 字段决定谁读/写：`AP[2:1]=0b10` 表示"EL1 只读"。违反权限（写只读区）触发
**权限故障**。

### 代码

```c
l3[0] = (unsigned long)read_only_page | S1_AF | ATTRINDX(1) | S1_AP_RO_EL1 | S1_PAGE;
g_test = T_PERM;
str 0xDEADBEEF, [read_only_page];   // 预期：数据中止
```

### 结果

```text
[REG]   读只读页 = 0x0000000000000000
[EXC]   EC=0x25 FSC=0x0f (WnR=1)      ← 权限故障（level 3）
[REG]   故障后页内容 = 0x0000000000000000
```

### 为什么

`FSC=0x0F` = "权限故障 level 3"（只读页在 L3），`WnR=1` 表示写操作；故障后重读
页内容仍为 0，说明 `str` 没落地——权限真正拦住了写。

### 4.1 PAN + LDTR/STTR（§7.1）

**文段**：特权高的实体默认能看特权低的一切，但这不总是好事——恶意应用可能骗
OS 替它读不该看的数据。`PSTATE.PAN` 置位后，EL1 对"EL0 可访问"页的**数据访问**
会被禁止（按 EL0 权限检查、实际是无权限）；但 `LDTR/STTR` 是**显式非特权访问**，
即使 EL1 执行也按 EL0 权限走，所以不被 PAN 拦。

**代码**（用户页 AP=01 表示"EL0/EL1 都可读写"）：

```c
l3[5] = user_page | S1_AF | ATTRINDX(1) | S1_AP_RW_ALL | S1_PAGE;

msr pan, #1;                                  // 设 PAN=1
ldr v, [user_page];                           // 普通加载 -> 权限故障
ldtr v, [user_page];                          // 非特权加载 -> 正常
```

**结果**：

```text
[OK]    PAN=0：EL1 普通 ldr 访问 EL0 可写页正常
[EXC]   EC=0x25 FSC=0x0f (WnR=0)              ← PAN=1 后普通 ldr 被拦
[OK]    PAN=1：LDTR 非特权加载不受 PAN 拦
```

**为什么**：QEMU 的权限检查里，`PAN=1 且 EL0 有数据权限（user_rw≠0）` 时，把 EL1
的 `prot_rw` 强制清 0——于是 EL1 普通 `ldr` 撞上权限故障；而 `ldtr` 走 `is_user`
分支（按 EL0 权限），`user_page` 的 EL0 权限是 RW，故正常通过。这正是 §7.1 说的
"LDTR 带 T（translation），显式按非特权访问"。

---

## 五、执行权限 PXN（§7.2）—— 已验证

### 文段

`PXN` 禁止 EL1（特权）在此取指；`UXN` 禁止 EL0 取指。分开设位是因为应用代码要
在 EL0 可执行、却绝不该在内核权限下执行（防 ret2usr）。

### 代码

```c
l3[1] = (unsigned long)exec_never_page | S1_AF | ATTRINDX(1) | S1_AP_RW_EL1 | S1_PXN | S1_PAGE;
void (*fn)(void) = (void (*)(void))exec_never_page;
g_test = T_PXN;
fn();   // 预期：取指非执行页 → 指令中止
```

### 结果

```text
[EXC]   EC=0x21 FSC=0x0f              ← 指令中止
[REG]   ELR_EL1 = 0x0000000041001000  ← exec_never_page
```

### 为什么

`EC=0x21` = "当前 EL 指令中止"，`ELR=0x4100_1000` 正是 `exec_never_page`：取指
本身就被 PXN 挡住。处理器把 ELR 指到 `pxn_resume` 恢复主流程（指令中止的 ELR
指向非执行页，+4 跳不出该页，须整体改道）。

### 5.1 层次化属性 PXNTable（§2.1）

**文段**：权限/执行权限也能写在上层**表描述符**里，叫层次化属性——上层位**置 1**
覆盖下层、**清零**沿用下层。`PXNTable` 就是表描述符里的"执行权限一票否决"位：它
一置 1，整张下一级表覆盖的区域都不可执行。

**代码**（hier_page 本身 `PXN=0` 可执行，只在 L2[8] 表描述符上动 PXNTable）：

```c
l3[6] = hier_page | S1_AF | ATTRINDX(1) | S1_AP_RW_EL1 | S1_PAGE;  // 本身可执行
l2[8] = tt_l3_base | S1_TABLE;                                     // 默认 PXNTable=0

*(unsigned long*)hier_page = 0xd65f03c0UL;   // 写一条 ret 当代码
fn();                                         // PXNTable=0：正常返回
l2[8] |= S1_PXNTABLE;  tlbi vmalle1;          // 设 PXNTable=1（bit59）
fn();                                         // PXNTable=1：指令中止
```

**结果**：

```text
[OK]    PXNTable=0：hier_page（本身 PXN=0）可执行，ret 正常返回
[EXC]   EC=0x21 FSC=0x0f                       ← PXNTable=1 后跳同页被拦
[OK]    PXNTable=1：hier_page 不可执行 -> 指令中止（一票否决）
```

**为什么**：`hier_page` 这条 4KB 页描述符本身没有设 PXN（bit53=0），但它的上层
L2[8] 表描述符设了 `PXNTable=1`，层次化属性把"禁止执行"强加给整张 L3 表——即使
页描述符里 PXN=0 也照样被一票否决。这正是 §2.1 说的"上层置 1 覆盖下层"。

> 顺带印证 §7.2 的硬规则：`hier_page` 若设成 AP=01（EL0 可写），会在 EL1 取指时
> 直接触发"隐式 PXN"权限故障——"有 EL0 写权限的位置在 EL1 永远不可执行"。所以
> 这里特意用 AP=00（EL0 无权限）才能让它在 EL1 可执行。

---

## 六、对齐 SCTLR.A（§10）—— 已验证

### 文段

非对齐访问对**普通内存允许**，对设备区域不允许（对齐故障）；想让普通内存的非
对齐也报错，置 `SCTLR_ELx.A`。

### 代码

```c
write_sctlr(read_sctlr() | SCTLR_A);        // A=1
ldr v, [normal_rw_page + 1];                // 预期：对齐故障
write_sctlr(read_sctlr() & ~SCTLR_A);       // A=0
ldr v, [normal_rw_page + 1];                // 预期：正常完成
```

### 结果

```text
[EXC]   EC=0x25 FSC=0x21                  ← 对齐故障
[OK]    A=0：普通内存非对齐访问正常完成
```

### 为什么

`FSC=0x21` = 对齐故障，`FAR=0x4100_3001` 指向未对齐地址（+1）。A=0 时同样一条
`ldr` 顺利读完，印证"普通内存默认允许非对齐、A 位才是开关"。

---

## 七、访问标志 AF：软件 vs 硬件更新（§9/§9.2）—— 已验证

### 文段

`AF` 跟踪页面是否被访问（AF=0 未访问、AF=1 已访问）。更新两种方式：**软件更新**
（访问触发访问标志故障，处理程序手动置位）和**硬件更新**（`TCR_ELx.HA`）。

### 代码

```c
/* HA=0：软件更新 */
write_tcr(read_tcr() & ~TCR_HA);
g_test = T_AF;
ldr v, [af_page];                    // 触发访问标志故障，处理器手动置 AF=1

/* HA=1：硬件更新 */
write_tcr(read_tcr() | TCR_HA);
ldr v, [af_page];                    // 硬件自动置 AF=1，不故障
```

### 结果

```text
[EXC]   EC=0x25 FSC=0x0b              ← 访问标志故障（level 3）
[OK]    HA=0：首次访问触发访问标志故障（FSC=0x0B），软件置 AF=1
[OK]    HA=1：硬件自动置 AF=1，不产生异常
[REG]   读回 L3[2] = 0x0000000041002407  ← AF 位已置 1
```

### 为什么

`FSC=0x0B` = 访问标志故障 level 3。HA=0 时第一次访问 AF=0 页，硬件停下让软件置
AF=1 再返回（软件更新）；HA=1 时硬件自动置 AF，不产生异常（硬件更新）。两种都
演示了，`读回 L3[2]` 的 bit10（AF）=1 印证。

---

## 八、脏状态 DBM（§9.3）—— 说明

### 文段

DBM=1 使 `AP[2]` 复用为脏位：初始 AP[2]=0（干净，只读），写时硬件自动置 AP[2]=1
（脏，RW），不触发权限故障——记录"这页被写过"，供换出时判断要不要回写。

### 为什么本示例只作说明

`ID_AA64MMFR1_EL1.HAFDBS` 字段决定支持程度（0=无、1=HA、2=HA+DBM）。实测：

```text
[VAL]   HAFDBS = 1        ← 只支持硬件管理 AF（HA），不支持 DBM
```

QEMU 9.2 的 `-cpu max` 只实现到 HA（§9.2），未实现 DBM 硬件更新，故 §9.3 的
"写自动改 RW"无法在此验证，仅作概念说明。

---

## 九、内存别名与不匹配的内存类型（§11）—— 已验证

### 文段

物理地址空间的同一位置有多个虚拟地址，叫**别名（aliasing）**。属性跟着**虚拟地址**
走（来自转换表），所以同一个物理位置的所有别名，属性必须**兼容**（同内存类型、同
子类型、同可缓存性/可共享性），否则访存行为与一致性都不保证。

### 代码

`alias_page`（虚拟 `0x4100_7000`）映射到 `normal_rw_page` 的**物理地址**，即同一物理
页有两个虚拟地址：

```c
l3[3] = normal_rw_page | S1_AF | ATTRINDX(1) | S1_AP_RW_EL1 | S1_PAGE;  // VA 0x4100_3000
l3[7] = normal_rw_page | S1_AF | ATTRINDX(1) | S1_AP_RW_EL1 | S1_PAGE;  // VA 0x4100_7000（别名）

*(unsigned long*)normal_rw_page = 0x12345678DEADBEEFUL;
ldr v, [alias_page];                 // 经别名读回同一物理页
```

### 结果

```text
[REG]   alias_page 读回 = 0x12345678deadbeef
[OK]    别名指向同一物理页：写 normal_rw_page，经 alias_page 读回同值
```

### 为什么

写 `normal_rw_page`（VA1）后经 `alias_page`（VA2）读回同一值，证明两个虚拟地址确实
映射到同一物理页——属性是每张表项各自给定的，跟虚拟地址走。若两个别名的属性不兼容
（比如一个 Normal WB、一个 Device），架构明确说"不保证行为"；QEMU 在单核下对不匹配
类型通常不报错（T4800012），故这里只验证别名同址，不兼容后果仅作说明。

---

## 十、未覆盖（需更高版本 / 更复杂环境）

- **权限间接/覆盖**（§8）：Armv8.9-A 的 `PIRE*/PIR*/POR*` 寄存器，QEMU 尚不支持该
  架构版本，无法验证。
- **端序**（§10.2）：指令取指**永远小端**是架构强制的唯一端序，没有"开关"可演示
  切换；数据端序虽可按 EL 配置大小端，但 QEMU 对 AArch64 数据大端（BE）支持不完整，
  裸机下无法稳定演示运行时端序切换。故本项仅作说明。

---

## 十一、代码详解（逐文件导读）

前面九章是"原文概念 → 代码"的对照；这一章反过来，**逐文件、逐段解释
`src/bare-metal/` 五个文件各自在做什么、每段代码是什么意思**。

### 11.1 boot.S —— EL3 → NS.EL1

复位进入 EL3，全程 MMU 未开（正是 §2.2 的"默认 Device"状态），直接 `ERET` 到
非安全 EL1：

```asm
_start:
    ldr  x0, =_stack_top
    mov  sp, x0                    // SP_EL3（EL3 恒用 SP_EL3）
    ldr  x0, =vector_table
    msr  vbar_el1, x0              // EL1 向量表（进 EL1 后用）

    mov  x0, #((1<<10)|(1<<0))     // SCR_EL3：RW=1(AArch64) + NS=1(非安全)
    msr  scr_el3, x0
    mov  x0, #(1<<31)              // HCR_EL2.RW=1：EL1 用 AArch64（有 EL2 时必需）
    msr  hcr_el2, x0

    ldr  x0, =_stack_top
    msr  sp_el1, x0                // 预置 SP_EL1
    mov  x0, #0x3c5                // SPSR_EL3 = EL1h + DAIF 全屏蔽
    msr  spsr_el3, x0
    ldr  x0, =el1_entry            // ELR_EL3 = EL1 入口
    msr  elr_el3, x0
    eret                           // EL3 -> NS.EL1

el1_entry:
    msr  spsel, #1                 // SPSel=1 -> 用 SP_EL1
    ldr  x0, =_stack_top
    mov  sp, x0
    bl   main
```

关键点：

- `SCR_EL3.NS=1/RW=1` + `HCR_EL2.RW=1` 三者缺一不可：NS=1 进非安全、RW=1 让
  下一级 AArch64；有 EL2 时 `HCR_EL2.RW=1` 是"EL1 用 AArch64"的必要条件（和 08a 一致）。
- 复位后 SCTLR.M=0，这段代码取指/访存都按"默认 Device"走，所以跑得慢但绝对安全。

### 11.2 vector_table.S —— EL1 向量表 + 同步异常处理器

16 入口布局与 03/04/05 同款。本示例所有内存属性异常（权限/对齐/访问标志故障、
指令中止）都是**同步异常**，从 EL1 自身触发，走 `+0x200`（当前 EL + SP_ELx 同步）。
其中权限/对齐/访问标志是**数据中止**（`EC=0x25`），跳 PXN 页是**指令中止**（`EC=0x21`）。

`save_all/restore_all` 与 03 相同：保存 caller-saved（x0~x18）+ x29 + x30，`stp
[sp,#-16]!` 压栈、`ldp [sp],#16` 弹出。

同步异常处理器：

```asm
current_el_sync_handler:
    save_all
    mrs  x0, esr_el1     // 异常原因（EC + FSC）
    mrs  x1, elr_el1     // 触发地址
    mrs  x2, far_el1     // 故障地址（数据/指令中止用）
    bl   sync_handler_c  // C 返回修复后的 ELR
    msr  elr_el1, x0     // 写回 ELR
    restore_all
    eret
```

- 硬件进入异常时已把 PSTATE→SPSR_EL1、返回地址→ELR_EL1、原因→ESR_EL1、故障地址
  →FAR_EL1 填好，这里只是读出来交给 C 分派；
- C 函数 `sync_handler_c` 返回"修复后的 ELR"（跳过着故障指令、或改道恢复点），
  汇编写回 `ELR_EL1` 再 `eret`。

### 11.3 main.c —— 页表 + 属性验证（核心）

#### 11.3.1 描述符位与 MAIR（顶部宏）

```c
#define S1_BLOCK  0x1UL          // L1/L2 块（bit1=0,bit0=1）
#define S1_PAGE   0x3UL          // L3 页（bit1=1,bit0=1）
#define S1_TABLE  0x3UL          // table
#define S1_AF     (1UL << 10)    // 访问标志
#define S1_AP_RO_EL1 (0x2UL << 6)  // AP[2:1]=10：EL1 只读
#define S1_PXN    (1UL << 53)    // 特权不可执行
#define S1_UXN    (1UL << 54)    // 用户不可执行
#define S1_DBM    (1UL << 51)    // 脏位修饰符（复用 AP[2]）
#define S1_PXNTABLE (1UL << 59)  // 表描述符：一票否决下层执行权限（§2.1）
#define ATTRINDX(i) ((unsigned long)(i) << 2)   // 描述符 [4:2] 的 3 位 AttrIndx
```

- 块（block）与页（page）描述符的低两位不同：`0b01` 是块、`0b11` 是页/表；
- `AP[2:1]` 在 bits[7:6]（`0b10`=EL1 只读）；`PXN/UXN` 在 bits[53/54]；
- `DBM` 在 bit 51，复用 `AP[2]` 作脏位（§9.3，QEMU 未实现）；
- `PXNTable/UXNTable/APTable` 在**表描述符**的 bits[59/60/62:61]，层次化覆盖下层（§2.1）。

MAIR 四个属性槽：

```c
#define ATTR_DEV_nGnRnE  0x00UL   // Attr0
#define ATTR_NORMAL_WB   0xFFUL   // Attr1
#define ATTR_NORMAL_NC   0x44UL   // Attr2
#define ATTR_DEV_GRE     0x0CUL   // Attr3
#define MAIR_VAL ((ATTR_DEV_GRE<<24)|(ATTR_NORMAL_NC<<16)|(ATTR_NORMAL_WB<<8)|ATTR_DEV_nGnRnE)
```

#### 11.3.2 描述符构造辅助 + `build_page_tables` —— 三级页表

先把每种属性组合封装成小函数，构建时一目了然（`block_*`=2MB 块、`page_*`=4KB 页）：

```c
static unsigned long block_device(unsigned long pa) { /* Device-nGnRnE + PXN/UXN */ }
static unsigned long block_normal(unsigned long pa) { /* Normal WB/WA + RW        */ }
static unsigned long page_ro(unsigned long pa)       { /* AP 只读  (§7)          */ }
static unsigned long page_pxn(unsigned long pa)      { /* PXN=1    (§7.2)        */ }
static unsigned long page_af0(unsigned long pa)      { /* AF=0     (§9.2)        */ }
static unsigned long page_rw(unsigned long pa)       { /* 正常 RW                 */ }
static unsigned long page_dbm(unsigned long pa)      { /* DBM=1    (§9.3)        */ }
static unsigned long page_user(unsigned long pa)     { /* EL0/EL1 都可写 (§7.1)   */ }
```

```c
l1[0] = block_device(0x00000000UL);                 // 1GB 设备内存，不可执行
l1[1] = (unsigned long)tt_l2_base | S1_TABLE;       // 0x4000_0000..0x7FFF_FFFF
for (i = 0; i < 512; i++)                           // L2：512 个 2MB Normal 块
    l2[i] = block_normal(0x40000000UL + i * 0x200000UL);
l2[8] = (unsigned long)tt_l3_base | S1_TABLE;       // 0x4100_0000 改走 L3
l3[0] = page_ro((unsigned long)read_only_page);     // 只读
l3[1] = page_pxn((unsigned long)exec_never_page);   // 不可执行
l3[2] = page_af0((unsigned long)af_page);           // AF=0
l3[3] = page_rw((unsigned long)normal_rw_page);     // 正常
l3[4] = page_dbm((unsigned long)dbm_page);          // DBM
l3[5] = page_user((unsigned long)user_page);        // EL0/EL1 都可写
l3[6] = page_rw((unsigned long)hier_page);          // 本身可执行
l3[7] = page_rw((unsigned long)normal_rw_page);     // 别名 -> 同 PA
```

- 地址空间切成两类：`0x0~0x3FFF_FFFF`（外设）是 1GB Device 块，`0x4000_0000` 起
  （RAM）是 2MB Normal 块；
- 测试页集中放在 `0x4100_0000`，用 L2[8] 的 L3 表逐页挂不同属性——每页演示一种
  属性（AP/PXN/AF/DBM/PAN/层次化/别名）；
- `l3[7]` 复用 `normal_rw_page` 的物理地址，制造"同一物理页两个虚拟别名"（§11）。

#### 11.3.3 `enable_mmu` —— 开 MMU

```c
msr mair_el1, MAIR_VAL;
msr tcr_el1,  TCR_VAL;      // T0SZ=25（L1 起始，39 位 VA）+ 4KB
msr ttbr0_el1, tt_l1_base;
isb; tlbi vmalle1; dsb sy; isb;
write_sctlr(read_sctlr() | SCTLR_M | SCTLR_C | SCTLR_I);   // 开 M/C/I
```

先配 MAIR/TCR/TTBR0，`tlbi vmalle1` 清空 TLB，再一次性把 `M/C/I` 打开——把自己从
§2.2 的"默认 Device"里解救出来。

#### 11.3.4 `sync_handler_c` —— 故障状态机

按 `g_test` 决定怎么修复 ELR（返回给汇编写回 `ELR_EL1`）：

```c
case T_PERM:  g_fault_ok=1; ret = elr + 4; break;                 // 跳过写只读指令
case T_PXN:   g_fault_ok=1; ret = (unsigned long)pxn_resume; break;  // 改道恢复点
case T_ALIGN: g_fault_ok=1; ret = elr + 4; break;                 // 跳过非对齐指令
case T_PAN:   g_fault_ok=1; ret = elr + 4; break;                 // 跳过被 PAN 拦的 ldr
case T_HIER:  g_fault_ok=1; ret = (unsigned long)hier_resume; break; // 改道恢复点
case T_AF:    set_af_software(); ...; ret = elr + 4; break;        // 置 AF 后跳过
```

- 数据中止/对齐/访问标志/PAN 故障的 ELR 指向触发指令本身，`+4` 跳过即可；
- 指令中止（PXN、PXNTable）的 ELR 指向**非执行页内**，`+4` 还在该页，必须整体改道到
  `pxn_resume`/`hier_resume`（主流程里的恢复点）；
- AF 故障还要先 `tlbi vaae1` 失效该页 TLB，否则置位不生效。

#### 11.3.5 各 test 函数

- `step1` 引导：默认属性(§2.2) + MAIR/Device 四档(§3/§4/§5/§6) + 建表开 MMU；
- `step2~step4` 分别触发权限/PXN/对齐故障（§7/§7.2/§10）；
- `step5` 对比 AF 软件/硬件更新 + 说明 DBM（§9）；
- `step6~step8` 演示 PAN、层次化 PXNTable、内存别名（§7.1/§2.1/§11）。

### 11.4 linker.ld —— 三级页表 + 固定地址测试页

```ld
tt_l1_base = .; . += 0x1000;   // L1 表 4KB
tt_l2_base = .; . += 0x1000;   // L2 表 4KB
tt_l3_base = .; . += 0x1000;   // L3 表 4KB

. = 0x41000000;
read_only_page  = .; . += 0x1000;
exec_never_page = .; . += 0x1000;
af_page         = .; . += 0x1000;
normal_rw_page  = .; . += 0x1000;
dbm_page        = .; . += 0x1000;
user_page       = .; . += 0x1000;
hier_page       = .; . += 0x1000;
alias_page      = .; . += 0x1000;
```

三级页表各 4KB、4KB 对齐；测试页固定在 `0x4100_0000` 起（每页 4KB），这样 L2[8]
（覆盖 `0x4100_0000~0x411F_FFFF`）能用 L3 表逐页映射、给每页挂不同属性。测试页
地址固定也方便异常处理器里 `tlbi vaae1, af_page` 精确失效某一页。

---

## 附：完整执行输出

（去色纯文本）

```text
make: 进入目录“/home/linxi/DevKit/Projects/github_learning/arm-architecture-basic/code/09-memory-attributes/src/bare-metal”

========== AArch64 内存属性与特性 验证 启动 ==========

Machine                             : virt (secure=on, virtualization=on)
Stage                               : Stage 1 only (HCR_EL2.VM=0)
Granule                             : 4KB

[STEP 1/8] 引导：默认属性 + MAIR + 建表 + 开 MMU(§2.2/§3/§4/§5/§6)
[REG] SCTLR_EL1                           = 0x0000000000c50838
[MMU] SCTLR.M=0：MMU 关，所有数据访问按 Device-nGnRnE 处理
[MMU] 取指按 SCTLR.I 决定可缓存性；权限默认全开(无表可查)
[REG] SCTLR_EL1                           = 0x0000000000c5183d
[REG] MAIR_EL1                            = 0x000000000c44ff00
[REG] TCR_EL1                             = 0x0000000000003519
[MMU] MMU 已打开：UART 经 L1[0] Device 块继续可用(0x09000000)
[MMU] MAIR 槽：0=Device-nGnRnE, 1=Normal WB/WA, 2=Normal NC, 3=Device-GRE(§5)
[MMU] Device 四档(§4)：GRE > nGRE > nGnRE > nGnRnE，nGnRnE 最严；QEMU 不区分行为

[STEP 2/8] 权限 AP：写只读页 -> 权限故障(§7)
[REG] 读只读页                            = 0x0000000000000000
[EXC] EC=0x25 FSC=0x0f (WnR=1)
[REG] ELR_EL1                             = 0x00000000400019e0
[REG] FAR_EL1                             = 0x0000000041000000
[OK]  写只读页触发权限故障，数据未写入
[REG] 故障后页内容                        = 0x0000000000000000

[STEP 3/8] 执行权限 PXN：跳非执行页 -> 指令中止(§7.2)
[EXC] EC=0x21 FSC=0x0f (WnR=0)
[REG] ELR_EL1                             = 0x0000000041001000
[REG] FAR_EL1                             = 0x0000000041001000
[OK]  跳非执行页触发指令中止，已恢复到主流程

[STEP 4/8] 对齐 SCTLR.A：普通内存非对齐访问(§10)
[OK]  A=0：普通内存非对齐访问正常完成（默认允许）
[EXC] EC=0x25 FSC=0x21 (WnR=0)
[REG] ELR_EL1                             = 0x0000000040001aac
[REG] FAR_EL1                             = 0x0000000041003001
[OK]  A=1：普通内存非对齐访问触发对齐故障
[MMU] Device 内存非对齐访问始终故障(§10)；QEMU TCG 未建模

[STEP 5/8] 访问标志 AF + 脏状态 DBM(§9)
[EXC] EC=0x25 FSC=0x0b (WnR=0)
[REG] ELR_EL1                             = 0x0000000040001b14
[REG] FAR_EL1                             = 0x0000000041002000
[OK]  HA=0：首次访问触发访问标志故障，软件置 AF=1
[OK]  HA=1：硬件自动置 AF=1，不产生异常
[REG] 读回 L3[2]                          = 0x0000000041002407
[REG] ID_AA64MMFR1_EL1                    = 0x0110012010312122
[VAL] HAFDBS                              = 1
[MMU] 本 QEMU HAFDBS=1，只实现 HA(§9.2)，未实现 DBM(§9.3)
[MMU] DBM 概念：DBM=1 使 AP[2] 复用为脏位；写时硬件自动置 1，不触发权限故障

[STEP 6/8] PAN + LDTR/STTR：特权禁止访问非特权数据(§7.1)
[OK]  PAN=0：EL1 普通 ldr 访问 EL0 可写页正常
[EXC] EC=0x25 FSC=0x0f (WnR=0)
[REG] ELR_EL1                             = 0x0000000040001c40
[REG] FAR_EL1                             = 0x0000000041005000
[OK]  PAN=1：EL1 普通 ldr 访问 EL0 可写页 -> 权限故障
[OK]  PAN=1：LDTR 非特权加载不受 PAN 拦

[STEP 7/8] 层次化属性 PXNTable：上层表一票否决(§2.1)
[OK]  PXNTable=0：hier_page(本身 PXN=0)可执行，ret 正常返回
[EXC] EC=0x21 FSC=0x0f (WnR=0)
[REG] ELR_EL1                             = 0x0000000041006000
[REG] FAR_EL1                             = 0x0000000041006000
[OK]  PXNTable=1：hier_page 不可执行 -> 指令中止(一票否决)

[STEP 8/8] 内存别名：同一物理地址多虚拟别名(§11)
[REG] alias_page 读回                     = 0x12345678deadbeef
[OK]  别名指向同一物理页：写 normal_rw_page，经 alias_page 读回同值
[MMU] 属性跟着 VA 走(来自转换表)；两别名属性不兼容时架构不保证行为

========== 全部验证完成 (默认属性 + MAIR/Device + AP/PXN + 对齐 + AF/DBM + PAN + 层次化 + 别名) ==========
```

（寄存器地址/计数值因运行时刻不同会浮动，属正常。日志支持 `NO_COLOR=1` 关闭颜色。）
