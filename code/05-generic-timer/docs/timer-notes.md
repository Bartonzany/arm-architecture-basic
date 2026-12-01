# Arm 通用定时器 —— 概念、实现与结果印证

本文档按《Arm 通用定时器（中文精读版）》章节组织，把**文段内容**、**代码实现**、**执行结果**、**因果解释**串在一起。代码参考 ARM 官方 generic_timer 示例（`src/generic_timer.zip`），全程在 EL3（Secure 世界）运行，覆盖以下机制：

| 章节 | 机制 | 状态 |
|---|---|---|
| §1 | 系统计数器 + 每核比较器定时器 | ✅ 已验证 |
| §2 | 定时器存在性（按实现的 EL 判断） | ✅ 已验证 |
| §2.1 | `CNTPCT_EL0` / `CNTFRQ_EL0` 计数与频率 | ✅ 已验证 |
| §2.2/§2.3 | 定时器寄存器、`SCR_EL3.ST` 访问控制 | ✅ 配置并访问（EL0 访问为概念） |
| §2.4 | CVAL vs TVAL（TVAL 内部填 CVAL） | ✅ 已验证 |
| §2.5 | 定时器中断 + 电平敏感清除 | ✅ 已验证 |
| §2.6 | 定时器虚拟化（`CNTVOFF_EL2` + `CNTV`） | ✅ 已验证 |
| §2.7 | 事件流（`CNTKCTL_EL1` + WFE） | ✅ 已验证 |
| §2.8 | 各类定时器汇总表 | 概念（表格对照） |
| §3.1 | 有效频率 / 计数器分辨率 | ✅ 读 `CNTFRQ_EL0` / 概念 |
| §3.2/§3.3 | 计数缩放 / 系统计数器 MMIO | 概念（`virt` 不暴露系统计数器控制帧） |
| §4 | 外部内存映射定时器（SBSA GWDT） | ✅ 已验证 |
| §5 | 官方 CVAL/TVAL 动手示例 | ✅ 已验证 |

代码位置：`src/bare-metal/`（EL3 裸机，QEMU `virt`）。

运行方式：

```bash
make -C src/bare-metal run
# QEMU: -machine virt,secure=on,virtualization=on,gic-version=2 -cpu cortex-a53 -device sbsa-gwdt -kernel kernel.elf
```

关键点：

- `secure=on` 使 PE 从 **EL3** 启动，全程在安全世界跑；
- `virtualization=on` 使 EL2 被实现，**才能从 EL3 访问 `CNTVOFF_EL2`**；

---

## 一、通用定时器组成（§1）—— 概念 + 代码印证

### 文段

通用定时器 = 一个**系统计数器（System Counter）** + **每个核各自的比较器定时器**。系统计数器常开、按固定频率递增，并把计数广播给所有核；每个核的定时器拿自己的设定值与广播计数比较，到期产生中断或事件。

### 代码

本示例读取系统计数器（`CNTPCT_EL0` / `CNTVCT_EL0`），配置三个 CPU 内部定时器（`CNTPS` 安全物理、`CNTP` 非安全 EL1 物理、`CNTV` EL1 虚拟）和一个外部 MMIO 定时器（SBSA GWDT）。它们都拿各自对应的计数/超时值与比较器比较，印证「一个计数器 + 多个比较器」的模型。定时器是否存在，由实现的异常级别决定，代码读 `ID_AA64PFR0_EL1` 判断（`main.c:360`）：

```c
__asm__ volatile("mrs %0, id_aa64pfr0_el1" : "=r"(pfr0));
log_reg("ID_AA64PFR0_EL1", pfr0);
uart_puts("EL3="); uart_putdec((pfr0 >> 12) & 0xF, 0);
uart_puts(" EL2="); uart_putdec((pfr0 >> 8) & 0xF, 0);
```

### 结果

```text
[REG]   ID_AA64PFR0_EL1 = 0x0000000000002222
[INFO]  EL3=2 EL2=2 EL1=2 EL0=2（字段非0即已实现：EL3!=0 -> CNTPS；EL2!=0 -> CNTVOFF_EL2 可写）
```

### 为什么

`ID_AA64PFR0_EL1` 的 `EL3/EL2/EL1/EL0` 各占 4 bit，值 **0 表示该 EL 未实现**，非 0 表示已实现（`2` = 仅 AArch64，`1` = AArch32/AArch64 都支持）。这里四个字段都是 `2`，说明 EL0~EL3 都存在：因此 §2 表格里依赖 EL2/EL3 的定时器都可用——`CNTPS`（EL3 物理定时器）存在，`CNTVOFF_EL2` 也能从 EL3 写入。

---

## 二、计数与频率（§2.1）—— 已验证

### 文段

`CNTPCT_EL0` 报告当前系统计数值；`CNTFRQ_EL0` 报告系统计数频率——它**不是硬件自动填**的，由固件在最高 EL（EL3）写入，所有 EL 可读。对 `CNTPCT_EL0` 的读取是**推测性**的，顺序敏感时应插入 `ISB`。

### 代码

`boot.S` 在 EL3 写入频率，`main.c` 读回；读计数时在读指令前插 `ISB`（`main.c:205`）：

```asm
ldr x2, =62500000        // QEMU virt 默认 62.5MHz
msr cntfrq_el0, x2       // boot.S：固件在 EL3 填频率
```

```c
static unsigned long read_cntpct(void) {
    unsigned long v;
    __asm__ volatile("isb\n\tmrs %0, cntpct_el0" : "=r"(v) : : "memory");
    return v;
}
```

> **为什么 `MRS` 前要插 `ISB`？** `ISB` 是指令同步屏障，不是 `DMB/DSB` 那种内存屏障。架构允许 `CNTPCT_EL0` 的读取被**推测执行**：如果代码需要“先观察到某个内存事件、再读时间戳”，没有 `ISB` 时计数器可能在事件被看到之前就被读走，时间戳会偏早。本例里它同时保证两次相邻读不会被硬件重排/合并，第二次读数必然更大。`volatile` 和 `"memory"` clobber 只约束**编译器**，约束不了 CPU 的乱序/推测；`ISB` 才是对硬件的顺序保证。Armv8.6+ 可用自同步的 `CNTPCTSS_EL0` 省掉这一步。

### 结果

```text
[REG]   CNTFRQ_EL0 = 0x0000000003b9aca0
[REG]   CNTPCT_EL0 = 0x000000000003442b
[REG]   CNTVCT_EL0 = 0x00000000000345ae
[REG]   差值(p1-p0) = 0x0000000000000197
```

### 为什么

`0x3b9aca0 = 62,500,000`，正是 QEMU virt 的系统计数频率 62.5MHz。两次相邻 `CNTPCT_EL0` 读数差 `0x197 = 407`，说明计数在递增。

频率就是“计数 → 时间”的换算系数：每 tick = 1 / 62.5MHz = 16ns，所以 407 tick 对应 407 × 16ns ≈ 6.5µs，即两条读指令之间实际流逝的虚拟时间；反过来 1µs = 62.5 tick。注意频率由 `CNTFRQ_EL0` 给出，不能只凭两次读数的差反推频率——差值是“两次读之间走了多久”的结果。打印的 `CNTVCT_EL0 = 0x345ae` 比打印的 `CNTPCT_EL0 = 0x3442b`（第二次物理读）大 `0x183 = 387` tick ≈ 6.2µs——这只是因为 `CNTVCT` 在那之后才读；`CNTVOFF_EL2=0` 时同一时刻两者相等，**并不是虚拟计数天然更大**（§六会看到真正加了偏移后的差异）。

---

## 三、定时器寄存器与访问（§2.2/§2.3）—— 已验证（部分）

### 文段

每个定时器三个寄存器：`<timer>_CTL` / `_CVAL` / `_TVAL`。前缀标识定时器：`CNTP`（EL1 物理）、`CNTV`（EL1 虚拟）、`CNTPS`（EL3 物理）等。安全物理定时器 `CNTPS` 从 S.EL1 的访问由 `SCR_EL3.ST` 控制；本示例全程 EL3，可直接访问 `CNTPS_CVAL_EL1` / `CNTPS_CTL_EL1`。

### 代码

`boot.S:36` 配 `SCR_EL3`，其中 `ST=1` 允许 S.EL1 访问 `CNTPS`，同时把 FIQ/IRQ/SError 路由到 EL3：

```asm
mov x2, #((1<<11)|(1<<10)|(1<<3)|(1<<2)|(1<<1))   ; ST|RW|EA|FIQ|IRQ
msr scr_el3, x2
```

`main.c` 直接用 `<timer>_CTL/_CVAL/_TVAL` 访问三个 CPU 定时器（封装见 `main.c:224` 起的 `cntps_arm_cval` / `cntp_arm_tval` / `cntv_arm_cval` 等）。

### 为什么

`SCR_EL3.ST=1` 是 §2.3「EL3 物理定时器可被 `SCR_EL3.ST` 捕获」的配置面；本例没有真的降到 S.EL1 去触发捕获，所以只验证了「配置 + 在 EL3 直接访问」。另外，**「全程 EL3」指的是代码执行级别**：`CNTP`/`CNTV` 是 EL1 的定时器通道，本例只是由 EL3 代为编程（高 EL 可访问低 EL 的系统寄存器），并不意味着这两个定时器属于 EL3。至于 `CNTKCTL_EL1` 控制 EL0 访问 EL1 定时器，本例没有 EL0 代码，属概念。

---

## 四、CVAL vs TVAL（§2.4）—— 已验证

### 文段

配置同一个定时器有两种方式：**TVAL**（32 位）写「X tick 后触发」，处理器内部读当前计数 + 写入值填入 CVAL；**CVAL**（64 位）写绝对比较值。读回 TVAL 会递减（有符号）。

### 代码

`step3_cval_tval`（`main.c:397`）：

```c
p0 = read_cntpct();
__asm__ volatile("msr cntp_tval_el0, %0" : : "r"(100000UL));
__asm__ volatile("mrs %0, cntp_cval_el0" : "=r"(cval));
__asm__ volatile("mrs %0, cntp_tval_el0" : "=r"(tval));
log_reg("CNTPCT_EL0(写前计数)", p0);
log_reg("CVAL-CNTPCT_EL0", cval - p0);
```

### 结果

```text
[INFO]  写 CNTP_TVAL_EL0 = 100000
[REG]   CNTPCT_EL0(写前计数) = 0x000000000003fd0e
[REG]   CNTP_CVAL_EL0 = 0x000000000005854d
[REG]   CNTP_TVAL_EL0 = 0x0000000000018487
[REG]   CVAL-CNTPCT_EL0 = 0x000000000001883f
```

### 为什么

`CVAL - CNTPCT_EL0 = 0x1883f = 100,415`，略大于写入的 100000，多出的 415 是「写 TVAL → 读 CVAL」之间计数又走了几 tick，印证 §2.4「CVAL 大约等于系统计数 + 写值，之所以是大约，是因为指令执行期间时间仍在流逝」。

读回的 `TVAL = 0x18487 = 99,463`，比 100000 小，说明 TVAL 报告的是 `CVAL − 当前计数`、随计数递增而递减；触发后它会继续减到负数，故是**有符号**的，软件据此判断「定时器在多久之前触发的」。

---

## 五、生成中断（§2.5）—— 已验证

### 文段

定时器触发（`CVAL <= System Count`）时向 GIC 断言中断。中断**电平敏感**：清除须置 `IMASK`、清 `ENABLE`、或更新 TVAL/CVAL，否则反复触发。参考示例里安全物理定时器用 CVAL、非安全 EL1 物理定时器用 TVAL，中断都配成 Group 0（FIQ）。

### 代码

`step4_physical_timers`（`main.c:415`）：

```c
cntps_arm_cval(read_cntpct() + CNTPS_TICKS);   // CVAL 绝对时间，INTID 29
cntp_arm_tval(CNTP_TICKS);                     // TVAL 相对 tick，INTID 30
__asm__ volatile("msr daifclr, #7");           // 解除屏蔽
wait_irq_count(2);
```

FIQ 处理器（`main.c:313`）读 IAR 拿 INTID，按 ID 禁用对应定时器，再写 EOIR：

```c
case INTID_SECURE_PHYS:
    uart_puts(" (Secure Physical Timer)\n");
    cntps_disarm();          /* CTL=0：清 ENABLE，清掉电平中断 */
    g_wd_hits++;
    break;
...
*GICC_EOIR = iar;
```

> GIC 关键点：`GICC_CTLR.FIQEn(bit3)` 须置 1，否则 Group 0 中断会被当 IRQ 而非
> FIQ 发信号（默认 FIQEn=0）。

### 结果

```text
[INFO]  安全物理定时器 CNTPS 已使能（CVAL，INTID 29）
[INFO]  非安全物理定时器 CNTP 已使能（TVAL，INTID 30）
[FIQ]   Received INTID 29 (Secure Physical Timer)
[FIQ]   Received INTID 30 (Non-secure EL1 Physical Timer)
[OK]    两个物理定时器中断均验证完成（INTID 29 + 30）
```

### 为什么

`INTID 29/30` 正是 SBSA 定义的安全/非安全物理定时器 PPI；读 IAR/写 EOIR 是 GIC 的中断确认/结束流程；handler 里把 `CTL` 清 0 就是 §2.5 说的「清 ENABLE 清除电平敏感中断」，否则定时器条件一直满足、中断会反复触发。

`wait_irq_count(2)` 本身**不会**调用 `fiq_handler`，它只是 `while (g_flag < 2)` 自旋。真正的跳转是硬件 FIQ 异常，路径是：

```text
CNTPS/CNTP 到期
  → GIC 断言 Group0 中断（FIQEn=1）
  → SCR_EL3.FIQ=1 把 FIQ 路由到 EL3
  → CPU 硬件：SPSR_EL3/ELR_EL3 保存现场，屏蔽 DAIF
  → PC = VBAR_EL3 + 0x300（当前 EL+SP_ELx 的 FIQ 槽）
  → vector_table.S +0x300: b fiq_handler
  → fiq_handler: save_all; bl fiq_handler_c; restore_all; eret
  → fiq_handler_c: 读 IAR、禁用定时器、写 EOIR、g_flag++
  → eret 用 ELR_EL3 回到被打断的 while 循环
```

`fiq_handler_c` 里 `g_flag++`，`eret` 回到被打断的 `while` 循环后再次判断，第二次中断处理完就退出。前提是前面的 `daifclr #7` 已把 PSTATE.F 打开，否则 FIQ 只会挂起、不会送达。

具体到本构建的地址（`aarch64-linux-gnu-objdump -d kernel.elf`）：

```text
VBAR_EL3 = 0x40000800                         // boot.S: ldr x19,=vector_table; msr vbar_el3,x19
+0x000/0x080/0x100/0x180                       // 当前 EL + SP_EL0：同步/IRQ/FIQ/SError
+0x200/0x280/0x300/0x380                       // 当前 EL + SP_ELx：同步/IRQ/FIQ/SError
0x40000B00: b 40001000 <fiq_handler>           // +0x300 槽（ventry fiq_handler 展开）
0x4000102C: bl 400014C0 <fiq_handler_c>        // fiq_handler 里调用 C 处理函数
```

`ventry` 宏就是 `b \label; .balign 0x80`，所以 +0x300 槽里是一条 `b fiq_handler`。EL3 使用 SP_EL3（SPSel=1），FIQ 属于“当前 EL + SP_ELx”组（+0x200）里的第三项（FIQ=+0x100），合计 +0x300——这个偏移由硬件按“异常类型 + SP 选择”加到 `VBAR_EL3` 上；C 代码里看不到，但向量表里那条 `b fiq_handler` 就是实际的跳转指令。

---

## 六、定时器虚拟化（§2.6）—— 已验证

### 文段

物理定时器与**物理计数**（`CNTPCT_EL0`）比较；虚拟定时器与**虚拟计数**比较：

```text
Virtual Count = Physical Count - CNTVOFF_EL2
```

`CNTVOFF_EL2` 只能 EL2/EL3 访问。hypervisor 用偏移隐藏「VM 未被调度的时间」，让虚拟计数表示 VM 真正经历的时间。

### 代码

`step5_virtualization`（`main.c:433`）：先读设置前的物理/虚拟计数，再写 `CNTVOFF_EL2`，最后用虚拟计数驱动 `CNTV` 虚拟定时器（INTID 27）：

```c
p0 = read_cntpct(); v0 = read_cntvct();
write_cntvoff(CNTVOFF_DEMO);          // 0x10000，内部含 isb
p1 = read_cntpct(); v1 = read_cntvct();
// 打印 CNTPCT/CNTVCT 以及 p1 - v1

// 模拟“vCPU 被切走”：忙等让物理计数前进 CNTV_GAP_TICKS，再把这段补进 CNTVOFF
while (read_cntpct() - p0g < CNTV_GAP_TICKS) { }
write_cntvoff(CNTVOFF_DEMO + (p1g - p0g));

varm = read_cntvct();
cntv_arm_cval(varm + CNTV_TICKS);            // CNTV_CVAL_EL0 = CNTVCT + 200000
// 回读并打印 CNTV_CVAL_EL0 / CNTV_CTL_EL0 / (CVAL − varm = 200000 tick)
wait_irq_count(3);
```

### 结果

```text
[REG]   设置前 CNTPCT = 0x0000000000060f95
[REG]   设置前 CNTVCT = 0x0000000000061113
[REG]   设置前差值 = 0xfffffffffffffe82
[REG]   CNTVOFF_EL2 = 0x0000000000010000
[REG]   设置后 CNTPCT = 0x0000000000065d07
[REG]   设置后 CNTVCT = 0x0000000000055e6a
[REG]   设置后差值 = 0x000000000000fe9d
[INFO]  虚拟计数 = 物理计数 - CNTVOFF_EL2（差值回到 offset）
[REG]   空档:物理前进 = 0x0000000000010000
[REG]   空档:虚拟前进 = 0x0000000000000012
[REG]   CNTVOFF_EL2(追加后) = 0x0000000000020000
[INFO]  空档里物理计数走了 0x10000 tick，但 CNTVOFF 同步追加，虚拟计数几乎不动——只算运行时间
[INFO]  虚拟定时器 CNTV 已使能（CVAL=CNTVCT+200000，INTID 27）
[REG]   CNTV_CVAL_EL0 = 0x0000000000086bbc
[REG]   CNTV_CTL_EL0 = 0x0000000000000001
[REG]   CVAL-设时CNTVCT(tick) = 0x0000000000030d40
[INFO]  CVAL = 设值时 CNTVCT + 200000；距触发约 200000 tick ≈ 3.2ms（CNTFRQ=62.5MHz）
[FIQ]   Received INTID 27 (EL1 Virtual Timer)
[OK]    虚拟定时器中断验证完成（INTID 27）
```

### 为什么

- **设置前**：`CNTVOFF_EL2=0`，虚拟计数=物理计数，`差值 = p0 − v0` 是一个很小的负数（`0xffff...fe82 = −382`）——因为 `v0` 比 `p0` 晚读，计数又走了几百 tick。
- **设置后**：`差值 = p1 − v1 = 0xfe9d ≈ 0x10000`，正好扣掉了偏移。它比 0x10000 略小，是因为 `p1` 先读、`v1` 后读，`v1` 里又多走了几百 tick；两次读不可能原子。
- **虚拟定时器**：`CNTV_CVAL_EL0` 用 `CNTVCT + 200000`（≈3.2ms）设置，`CVAL − 设值时 CNTVCT` 恰好等于 200000 tick，到期后触发 `INTID 27`。这与物理定时器用物理计数完全对称——印证 §2.6「虚拟定时器比较的是虚拟计数」。

**调度时间线怎么对上**：真实 hypervisor 会在每次 vCPU 切换时改 `CNTVOFF_EL2`——A 被切走时记下物理时间，切回时把这段"没跑"的时间累加进 A 的偏移，于是 A 的虚拟计数在空档里不前进：

```text
墙钟(ms):   0       10      20      30
VM A:      [运行A]         [运行A]        ← 10~20 被切走，A 没运行
VM B:              [运行B]

A 的 CNTVCT：只在 [0,10] 与 [20,30] 前进；10~20 靠 CNTVOFF 累加而“冻结”。
```

本示例用"忙等 `CNTV_GAP_TICKS`(0x10000) + 把这段加进 CNTVOFF"模拟了 10~20 这一跳：物理计数前进了约 0x10000 tick（墙钟在走），虚拟计数只前进几个 tick（几乎冻结），所以 CNTV 定时器按"A 真正运行的时间"而非墙钟计时。

---

## 七、事件流（§2.7）—— 已验证

### 文段

事件流是「WFE 的低功耗等待」的兜底闹钟：`WFE` 本身无限期等待事件，若一直没人 `SEV`，核会一直睡。通用定时器可按固定间隔自动产生事件，保证 WFE 的最大睡眠时间有界。控制项：`EVNTEN`（使能）、`EVNTI`（选计数哪一位变化时出事件）、`EVNTDIR`（该位 0→1 还是 1→0 时出事件）。`CNTKCTL_EL1` 控制来自 `CNTVCT` 的事件流。

### 代码

`step7_event_stream`（`main.c:479`）做**对照实验**：先关事件流、用 CNTPS 看门狗兜底，再开事件流，看 WFE 是被谁唤醒的。核心是 `wfe_with_watchdog`（`main.c:265`）：

```c
static unsigned long wfe_with_watchdog(void) {
    unsigned long t0 = read_cntpct();
    cntps_arm_cval(t0 + WATCHDOG_TICKS);   // 2,000,000 tick 看门狗
    __asm__ volatile("isb");
    __asm__ volatile("wfe" : : : "memory");
    unsigned long t1 = read_cntpct();
    cntps_disarm();
    return t1 - t0;
}
```

事件流配置：`EVNTEN=bit2`、`EVNTDIR=bit3`、`EVNTI=bits[7:4]`（`main.c:258`）：

```c
kctl = (1UL << 2) | ((unsigned long)EVNTI_BIT << 4);  // EVNTEN + EVNTI=10
event_stream_set(kctl);
```

### 结果

```text
[FIQ]   Received INTID 29 (Secure Physical Timer)
[EVT]   事件流关闭：WFE 靠看门狗唤醒，间隔 = 2013226 tick，INTID29 次数 = 1
[REG]   CNTKCTL_EL1 = 0x00000000000000a4
[INFO]  EVNTEN=1，EVNTI=10：计数 bit10 变化时产生事件
[EVT]   事件流开启：WFE 唤醒 #1，间隔 = 2885 tick（事件流）
[EVT]   事件流开启：WFE 唤醒 #2，间隔 = 337 tick（事件流）
[EVT]   事件流开启：WFE 唤醒 #3，间隔 = 714 tick（事件流）
[EVT]   事件流开启：WFE 唤醒 #4，间隔 = 304 tick（事件流）
[OK]    事件流自行唤醒 4/4 次，均早于 2000000 tick 看门狗
```

### 为什么

- **关闭事件流**：WFE 没有事件可等，只能睡到 CNTPS 看门狗到期，FIQ 把它叫醒——所以间隔 ≈ 2,013,226 tick（略大于 2,000,000），且 `INTID 29` 次数 = 1。这复现了「没有事件流，WFE 可能一直睡」的场景。
- **2,000,000 从哪来**：它是 `main.c` 的 `#define WATCHDOG_TICKS 2000000UL`，62.5MHz 下约 **32ms**。取这么大是为了让它明显晚于事件流（EVNTI=10 理论 2048 tick ≈ 32.8µs），又能保证事件流失效时演示不会卡太久。实测 2,013,226 比 2,000,000 略大，是因为 `t1` 在读之前还经历了 FIQ 入口、handler 里的串口打印和 `eret` 返回。
- **打开事件流**：4 次 WFE 全部在远小于 2,000,000 tick 的时间内返回，且 `INTID 29` 未触发——说明唤醒源是**事件流**，不是看门狗。这就是 §2.7 的「保底闹钟」。
- **为什么实测间隔不等于理论值**：`EVNTI=10` 选中计数 bit10，`EVNTDIR=0` 只取 0→1 这一种跳变，所以同一方向的事件间隔是 2¹¹=2048 tick（若两种跳变都算，才是 2¹⁰=1024）；QEMU 的 TCG 用虚拟时钟近似调度事件流，实测唤醒间隔会在数百到数千 tick 之间波动。

---

## 八、系统计数器（§3）—— 概念

下面这些需要 **SoC 的系统计数器实现**；QEMU `virt` 的 A-profile 通用定时器计数直接来自 `QEMU_CLOCK_VIRTUAL`，没有暴露可编程的系统计数器控制帧，因此只做概念说明：

- **§3.1 有效频率与分辨率**：`CNTFRQ_EL0` 报告的是**有效频率**（每个单位代表的时间），本章已读到 62.5MHz。**分辨率**是计数器实际更新频率，允许变化，软件无法从 `CNTFRQ` 直接看出，本示例未涉及。
- **§3.2 计数器缩放（`CNTSCR`）**：缩放让每个 tick 递增 X（88 位定点：64 位整数 + 24 位小数），`CNTSCR` 位于系统计数器控制帧。QEMU 在 `hw/timer/sse-counter.c` 里实现了带 `CNTCR/CNTSCR` 的 88 位计数器，但它只用于 SSE-200/300（如 `musca-b1`、`mps2-an5xx`，Cortex-M），不驱动 A-profile 的 `CNTPCT`；`virt` 也不提供该控制帧。
- **§3.3 系统计数器基本编程（`CNTControlBase` / `CNTReadBase`）**：官方示例在 Arm Base Platform Model 上用 `0x2a430000` 访问，属于 FVP/SoC 内存映射；QEMU 的 `virt` 不提供该帧，代码里不实现。

---

## 九、外部定时器（§4）—— 已验证（SBSA GWDT）

### 文段

系统还可以包含额外的外部定时器：编程接口与内部定时器类似，但通过 **内存映射寄存器** 访问，寄存器位置由 SoC 实现者决定；外部定时器的中断通常由 GIC 以 **共享外设中断（SPI）** 投递。

### 代码

`step6_external_timer`（`main.c:461`）使用 QEMU `virt` 的 `-device sbsa-gwdt`：SBSA 通用看门狗，属外部 MMIO 定时器。它有两个寄存器帧：refresh `0x0f000000`、control `0x0f001000`：

```c
id = gwdt_ctl_read(GWDT_W_IIDR);              // 0x1043b，确认设备存在
gwdt_ctl_write(GWDT_WOR,  GWDT_TIMEOUT_NS);   // 超时值（默认 1GHz 下 ≈ 20ms）
gwdt_ctl_write(GWDT_WORU, 0);
gwdt_ctl_write(GWDT_WCS,  1);                 // EN=1 启动，到期断言 SPI 中断
wait_irq_count(4);
```

GIC 侧 INTID 42 是 SPI(10)，要用第二组使能寄存器；FIQ handler 里写 `WCS=0` 撤销电平中断：

```c
*GICD_ISENABLER1 = (1U << (INTID_GWDT - 32));  // SPI 42

case INTID_GWDT:
    uart_puts(" (SBSA GWDT External Timer)\n");
    gwdt_ctl_write(GWDT_WCS, 0);   // 清 WS0、撤销中断
    break;
```

### 结果

```text
[STEP 6/7] 外部定时器（SBSA GWDT：MMIO + SPI）
[REG]   GWDT_W_IIDR = 0x000000000001043b
[INFO]  GWDT 已使能（control 0x0f001000 / refresh 0x0f000000，SPI 10 -> INTID 42）
[FIQ]   Received INTID 42 (SBSA GWDT External Timer)
[OK]    外部定时器中断验证完成（INTID 42）
```

### 为什么

- `GWDT_W_IIDR = 0x1043b` 是 SBSA GWDT 的接口 ID，说明外部 MMIO 定时器存在；它不在 CPU 内部，而是挂在 `virt` 的内存映射上。
- 控制帧 `WOR` 决定超时：GWDT 的 `clock-frequency` 默认 1GHz，`WOR=20,000,000` 约 20ms。到期先置 `WS0` 并拉高中断线；若一直不刷新，第二个周期后置 `WS1` 并触发看门狗动作。
- 写入 `WCS=0` 清 `EN` 并撤销 `WS0` 中断，避免电平敏感中断反复触发。
- 该中断是 SPI：INTID 42 不属于 PPI(27/29/30)，所以 GIC 使能要走 `GICD_ISENABLER1` 的第 10 位；handler 按 INTID 分派后写 EOIR，与 PPI 流程一致。
- **为什么只写 `WOR/WORU/WCS` 就能用？** GWDT 是自包含的外部 MMIO 计数器：`WOR/WORU` 装载超时值，`WCS.EN=1` 启动，它用自己的时钟递减，到期置 `WS0` 并拉中断；普通定时器则是把 `CVAL/TVAL` 与系统计数 `CNTPCT/CNTVCT` 比较。两者的本质区别是：普通定时器到期只产生中断/事件；**看门狗是“不刷新就复位”的两级超时**——`WS0` 是预警中断，若软件不在第二个周期内刷新（写 refresh 帧 `WRR`）或关闭，`WS1` 就会触发看门狗动作（复位/暂停等）。本例只在 `WS0` 后写 `WCS=0`，所以不会进入 `WS1`。

---

## 十、代码详解（逐文件导读）

前面各章是「原文概念 → 代码」的对照；这一章反过来，**逐文件、逐函数解释 `src/bare-metal/` 四个文件**在做什么。`main.c` 已按验证步骤拆成 7 个 `step*` 函数，`main()` 只负责编排。

### 10.1 boot.S —— EL3 引导

```asm
_start:
    ldr x19, =vector_table
    msr vbar_el3, x19          // EL3 向量表
    ldr x2, =_stack_top
    mov sp, x2                 // EL3 异常栈（SP_EL3）
    ldr x2, =62500000
    msr cntfrq_el0, x2         // §2.1：固件在 EL3 填 CNTFRQ
    mov x2, #((1<<11)|(1<<10)|(1<<3)|(1<<2)|(1<<1))
    msr scr_el3, x2            // ST|RW|EA|FIQ|IRQ
    bl  main
hang: wfe; b hang
```

- 复位进入 EL3；先装 EL3 向量表与栈，再写 `CNTFRQ_EL0`（62.5MHz）。
- `SCR_EL3` 置 `ST(11)=1`（S.EL1 可访问 CNTPS）、`RW(10)=1`（EL1 为 AArch64）、`EA/FIQ/IRQ(3/2/1)=1`（三类异常都路由到 EL3）。合成值 `0xC0E`。
- 最后 `bl main`；`main` 里的 7 个 STEP 全部在 EL3 执行。

### 10.2 vector_table.S —— EL3 向量表 + FIQ

```asm
.balign 0x800
vector_table:
    +0x000/0x080/0x180   -> unexpected_handler
    +0x100/0x300/0x500/0x700 -> fiq_handler
    ...
fiq_handler:
    save_all
    bl fiq_handler_c
    restore_all
    eret
```

- 16 个入口每个 `0x80` 对齐；本示例所有 FIQ（Group 0）都接到同一个 `fiq_handler`，因为它可能来自当前 EL+SP_ELx（`+0x300`）。
- FIQ 是异步的，`save_all`/`restore_all` 保存/恢复 caller-saved 寄存器与 `x29/x30`，再 `eret` 回到被打断处。
- 没写专门处理器的入口统一接 `unexpected_handler`（打印后死循环），向量表每个入口都必须是一条指令，不能留空。

### 10.3 main.c —— 7 个验证步骤

#### 10.3.1 常量与全局（`main.c:34`）

```c
#define INTID_VIRT        27   // CNTV
#define INTID_SECURE_PHYS 29   // CNTPS
#define INTID_NSEL1_PHYS  30   // CNTP
#define CNTVOFF_DEMO      0x10000UL
#define WATCHDOG_TICKS    2000000UL
#define EVNTI_BIT         10
static volatile int g_flag;      // 已处理中断数
static volatile int g_wd_hits;   // CNTPS 看门狗命中数（事件流对照）
```

#### 10.3.2 日志框架（`main.c:94` 起）

`uart_putc/puts/puthex/putdec` 输出串口；`tag_color` 按标签配色；`log_begin/ log_line/log_kv/log_reg/log_step/log_banner` 拼带颜色、对齐的日志。与定时器机制无关，只为输出工程化。

#### 10.3.3 系统寄存器 / 定时器封装（`main.c:205` 起）

```c
read_cntpct() / read_cntvct()      // 读前插 isb，约束推测性读
write_cntvoff(off)                 // msr cntvoff_el2 + isb
cntps_arm_cval() / cntps_disarm()  // CNTPS 使能/禁用
cntp_arm_tval()  / cntp_disarm()   // CNTP
cntv_arm_cval()  / cntv_disarm()   // CNTV
event_stream_read() / event_stream_set()
gwdt_ctl_read()  / gwdt_ctl_write() // SBSA GWDT 外部定时器寄存器
wfe_with_watchdog()                // 带 CNTPS 看门狗的 WFE
wait_irq_count(target)             // 忙等到指定中断数
```

把「寄存器名字」收在这些小函数里，`step*` 函数只表达业务语义，避免满屏裸 asm。

#### 10.3.4 GIC 与中断处理（`main.c:297`）

```c
static void gic_init(void) {
    *GICD_CTLR = 1;                                  // EnableGrp0
    *GICD_ISENABLER = (1<<27)|(1<<29)|(1<<30);       // PPI
    *GICD_ISENABLER1 = (1<<(42-32));                 // SPI: GWDT
    *GICC_CTLR = (1<<0)|(1<<3);                      // EnableGrp0 + FIQEn
    *GICC_PMR = 0xFF;
}
```

`fiq_handler_c`（`main.c:313`）读 IAR → 按 INTID 调 `cntv_disarm/cntps_disarm/cntp_disarm` 或写 `GWDT_WCS=0` 清电平中断 → 写 EOIR → `g_flag++`。

#### 10.3.5 七个 step 函数

| 函数 | 位置 | 做什么 |
|---|---|---|
| `step1_boot` | `main.c:360` | 读 `CNTFRQ`、`ID_AA64PFR0`，配 GIC（含 SPI 42） |
| `step2_system_counter` | `main.c:382` | 读 `CNTPCT/CNTVCT`、验证递增与 offset=0 |
| `step3_cval_tval` | `main.c:397` | 写 `CNTP_TVAL`，读 `CNTP_CVAL/TVAL` 看内部填充 |
| `step4_physical_timers` | `main.c:415` | CNTPS(CVAL,29) + CNTP(TVAL,30)，等 2 个 FIQ |
| `step5_virtualization` | `main.c:433` | 写 `CNTVOFF_EL2`，验证 `CNTVCT=CNTPCT-off`，驱动 CNTV(27) |
| `step6_external_timer` | `main.c:461` | 编程 SBSA GWDT，等外部 MMIO 定时器 SPI(42) |
| `step7_event_stream` | `main.c:479` | 关闭/打开事件流两组 WFE，对照看门狗与事件流 |

`main()`（`main.c:529`）只做三件事：打印横幅、顺序调用 7 个 `step*`、打印完成横幅并进入 `wfe` 死循环。

### 10.4 linker.ld

```ld
. = 0x40000000;               // QEMU virt RAM 起点 = 复位入口
.text : { *(.text.boot) *(.text.vector) *(.text*) }
.rodata : { *(.rodata*) }
.data   : { *(.data*) }
.bss    : { *(.bss*) }
. = ALIGN(16);
_stack_top = . + 0x10000;     // 64KB 栈
```

`.text.boot`（`_start`）放最前、`.text.vector`（向量表）紧随，保证复位入口在 `0x40000000`、向量表 `0x800` 对齐；EL3 全程共用这一个 64KB 栈。

---

## 十一、踩坑与实现细节

1. **`CNTVOFF_EL2` 需要 EL2 存在**：`-machine virt,secure=on` 只保证 EL3；必须再加 `virtualization=on`（或在支持 EL2 的配置下），否则从 EL3 访问 `CNTVOFF_EL2` 会 UNDEF。本例的 `ID_AA64PFR0.EL2=2` 已确认 EL2 存在。
2. **GIC 的 Group 0 默认不当 FIQ 发**：必须设 `GICC_CTLR.FIQEn(bit3)=1`，否则 Group 0 中断以 IRQ 形式发信号，EL3 的 FIQ 处理器收不到。
3. **电平敏感中断要清条件**：handler 里把定时器 `CTL` 清 0（`cntps_disarm` 等）就是清 `ENABLE`，否则 `CVAL <= Count` 一直成立，会反复进 FIQ。
4. **`CNTKCTL_EL1` 的事件流位布局**：`EVNTEN=bit2`、`EVNTDIR=bit3`、`EVNTI=bits[7:4]`（不是 bit0/bit1）。写成 `(1<<2)|(EVNTI<<4)`，读回应为 `0xa4`（EVNTI=10）。
5. **`CVAL ≈ 计数 + TVAL` 只是约等**：写 TVAL 与读 CVAL 之间计数仍在走，差值是「约」而不是精确值；读回 TVAL 会略小于写入值。
6. **事件流不是精确周期**：QEMU TCG 用虚拟时钟近似，实测唤醒间隔不稳定；验证点应放在「是否被事件流唤醒（无 INTID29）」而不是「间隔是否等于 2048」。
7. **SPI 走第二组 `ISENABLER`**：INTID ≥ 32 的 SPI（如 GWDT 的 42）用 `GICD_ISENABLER1`，不是 `GICD_ISENABLER`；同时确认它属于 Group 0。
8. **GWDT 的 `WOR` 单位**：默认 `clock-frequency=1GHz`，代码里按纳秒写；频率不同要换算 `超时 = WOR / freq` 秒。到期后要在 handler 里写 `WCS=0` 撤销 `WS0` 电平中断，否则会反复触发。

---

## 附：完整执行输出

```text
========== Arm 通用定时器验证 启动 ==========

CPU:              cortex-a53
Machine:          virt (secure=on, virtualization=on, gic-version=2)
Timers:           CNTPS(CVAL) + CNTP(TVAL) + CNTV(虚拟) + GWDT(外部)

[STEP 1/7] 引导（EL3 设频率 + ID 检测 + GIC 初始化）
[REG]   CNTFRQ_EL0 = 0x0000000003b9aca0
[REG]   ID_AA64PFR0_EL1 = 0x0000000000002222
[INFO]  EL3=2 EL2=2 EL1=2 EL0=2（字段非0即已实现：EL3!=0 -> CNTPS；EL2!=0 -> CNTVOFF_EL2 可写）
[INFO]  GIC 已配置（INTID 27/29/30/42 -> Group0/FIQ，路由到 EL3）

[STEP 2/7] 系统计数器与频率（CNTPCT / CNTVCT）
[REG]   CNTPCT_EL0 = 0x000000000003442b
[REG]   CNTVCT_EL0 = 0x00000000000345ae
[REG]   差值(p1-p0) = 0x0000000000000197
[INFO]  两次 CNTPCT 读数为非零差值（计数器在递增）
[INFO]  CNTVOFF_EL2=0 时 CNTVCT ≈ CNTPCT（虚拟计数=物理计数）

[STEP 3/7] CVAL vs TVAL（TVAL 写值内部填 CVAL）
[INFO]  写 CNTP_TVAL_EL0 = 100000
[REG]   CNTPCT_EL0(写前计数) = 0x000000000003fd0e
[REG]   CNTP_CVAL_EL0 = 0x000000000005854d
[REG]   CNTP_TVAL_EL0 = 0x0000000000018487
[REG]   CVAL-CNTPCT_EL0 = 0x000000000001883f
[INFO]  CVAL≈计数+100000；读回 TVAL 递减（有符号，触发后转负）

[STEP 4/7] 物理定时器中断（CNTPS 用 CVAL + CNTP 用 TVAL）
[INFO]  安全物理定时器 CNTPS 已使能（CVAL，INTID 29）
[INFO]  非安全物理定时器 CNTP 已使能（TVAL，INTID 30）
[FIQ]   Received INTID 29 (Secure Physical Timer)
[FIQ]   Received INTID 30 (Non-secure EL1 Physical Timer)
[OK]    两个物理定时器中断均验证完成（INTID 29 + 30）

[STEP 5/7] 定时器虚拟化（CNTVOFF_EL2 + 虚拟定时器 CNTV）
[REG]   设置前 CNTPCT = 0x0000000000060f95
[REG]   设置前 CNTVCT = 0x0000000000061113
[REG]   设置前差值 = 0xfffffffffffffe82
[REG]   CNTVOFF_EL2 = 0x0000000000010000
[REG]   设置后 CNTPCT = 0x0000000000065d07
[REG]   设置后 CNTVCT = 0x0000000000055e6a
[REG]   设置后差值 = 0x000000000000fe9d
[INFO]  虚拟计数 = 物理计数 - CNTVOFF_EL2（差值回到 offset）
[REG]   空档:物理前进 = 0x0000000000010000
[REG]   空档:虚拟前进 = 0x0000000000000012
[REG]   CNTVOFF_EL2(追加后) = 0x0000000000020000
[INFO]  空档里物理计数走了 0x10000 tick，但 CNTVOFF 同步追加，虚拟计数几乎不动——只算运行时间
[INFO]  虚拟定时器 CNTV 已使能（CVAL=CNTVCT+200000，INTID 27）
[REG]   CNTV_CVAL_EL0 = 0x0000000000086bbc
[REG]   CNTV_CTL_EL0 = 0x0000000000000001
[REG]   CVAL-设时CNTVCT(tick) = 0x0000000000030d40
[INFO]  CVAL = 设值时 CNTVCT + 200000；距触发约 200000 tick ≈ 3.2ms（CNTFRQ=62.5MHz）
[FIQ]   Received INTID 27 (EL1 Virtual Timer)
[OK]    虚拟定时器中断验证完成（INTID 27）

[STEP 6/7] 外部定时器（SBSA GWDT：MMIO + SPI）
[REG]   GWDT_W_IIDR = 0x000000000001043b
[INFO]  GWDT 已使能（control 0x0f001000 / refresh 0x0f000000，SPI 10 -> INTID 42）
[FIQ]   Received INTID 42 (SBSA GWDT External Timer)
[OK]    外部定时器中断验证完成（INTID 42）

[STEP 7/7] 事件流（CNTKCTL_EL1.EVNTEN + WFE 唤醒）
[FIQ]   Received INTID 29 (Secure Physical Timer)
[EVT]   事件流关闭：WFE 靠看门狗唤醒，间隔 = 2013226 tick，INTID29 次数 = 1
[REG]   CNTKCTL_EL1 = 0x00000000000000a4
[INFO]  EVNTEN=1，EVNTI=10：计数 bit10 变化时产生事件
[EVT]   事件流开启：WFE 唤醒 #1，间隔 = 2885 tick（事件流）
[EVT]   事件流开启：WFE 唤醒 #2，间隔 = 337 tick（事件流）
[EVT]   事件流开启：WFE 唤醒 #3，间隔 = 714 tick（事件流）
[EVT]   事件流开启：WFE 唤醒 #4，间隔 = 304 tick（事件流）
[OK]    事件流自行唤醒 4/4 次，均早于 2000000 tick 看门狗

========== 全部验证完成 (计数器 + CVAL/TVAL + 物理/虚拟定时器 + 外部定时器 + 事件流) ==========
```

（寄存器地址/计数值因运行时刻不同会浮动，属正常。日志支持 `NO_COLOR=1` 关闭颜色。）
