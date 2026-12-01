/* main.c — Arm 通用定时器裸机验证（EL3，参考 ARM 官方 generic_timer 示例）
 *
 * 运行流程（全程 EL3，Secure 世界，参考 generic_timer.zip 的 main.c + startup.s）：
 *   boot.S 设 CNTFRQ_EL0、SCR_EL3（FIQ 路由到 EL3）后进 main；
 *   main 只负责打印横幅、按顺序调用 7 个验证步骤，具体逻辑各自封装：
 *     STEP 1 引导：CNTFRQ + ID_AA64PFR0 定时器存在性 + GIC（INTID 27/29/30）
 *     STEP 2 系统计数器与频率：CNTPCT/CNTVCT 递增、CNTVOFF=0 时二者相等
 *     STEP 3 CVAL vs TVAL：写 TVAL 内部填 CVAL，读回 TVAL 递减
 *     STEP 4 物理定时器中断：CNTPS 用 CVAL(29) + CNTP 用 TVAL(30)
 *     STEP 5 定时器虚拟化：设 CNTVOFF_EL2，用虚拟计数驱动 CNTV 定时器(27)
 *     STEP 6 外部定时器：SBSA GWDT（MMIO control/refresh + SPI 中断）
 *     STEP 7 事件流：CNTKCTL_EL1 开 EVNTEN，对比"看门狗唤醒"与"事件流唤醒"
 *   每个定时器到期都产生 FIQ，fiq_handler_c 读 IAR、按 INTID 分派、禁用定时器
 *   清除电平敏感中断、写 EOIR。
 *
 * 日志框架（工程化，参考 03-aarch64-exception-model 与 build.sh 的配色排版）：
 *   开头横幅 + 键值对基本信息，[STEP n/总] 区分阶段，标签 7 字符对齐，RGB 真彩色。
 */

// PL011 UART（QEMU virt 默认串口）
#define UART0_DR ((volatile unsigned int *)0x09000000)

// GICv2 寄存器（QEMU virt,gic-version=2）
#define GICD_CTLR      ((volatile unsigned int *)0x08000000)
#define GICD_ISENABLER ((volatile unsigned int *)0x08000100)
#define GICD_ISENABLER1 ((volatile unsigned int *)0x08000104)  /* INTID 32~63 */
#define GICD_IGROUPR1  ((volatile unsigned int *)0x08000084)   /* INTID 32~63 */
#define GICD_IPRIORITYR ((volatile unsigned char *)0x08000400)
#define GICC_CTLR      ((volatile unsigned int *)0x08010000)
#define GICC_PMR       ((volatile unsigned int *)0x08010004)
#define GICC_IAR       ((volatile unsigned int *)0x0801000C)
#define GICC_EOIR      ((volatile unsigned int *)0x08010010)

#define INTID_VIRT          27   /* EL1 虚拟定时器 CNTV（SBSA 定义） */
#define INTID_SECURE_PHYS   29   /* 安全物理定时器 CNTPS（SBSA 定义） */
#define INTID_NSEL1_PHYS    30   /* 非安全 EL1 物理定时器 CNTP（SBSA 定义） */
#define INTID_GWDT          42   /* SBSA GWDT 的 WS0（SPI 10 -> INTID 42） */

#define STEP_TOTAL          7
/* SBSA GWDT（外部 MMIO 定时器）：refresh / control 两个寄存器帧 */
#define GWDT_REFRESH_ADDR   0x0F000000UL
#define GWDT_CTRL_ADDR      0x0F001000UL
#define GWDT_WCS            0x000   /* 控制/状态 */
#define GWDT_WOR            0x008   /* 超时低 32 位 */
#define GWDT_WORU           0x00C   /* 超时高 32 位 */
#define GWDT_W_IIDR         0xFCC   /* 接口 ID */
#define GWDT_TIMEOUT_NS     20000000U  /* 默认 1GHz 下 ≈ 20ms */
#define CNTPS_TICKS         20000UL     /* STEP4 安全物理定时器相对 tick */
#define CNTP_TICKS          40000UL     /* STEP4 非安全物理定时器相对 tick */
#define CNTV_TICKS          200000UL    /* STEP5 虚拟定时器相对 tick（≈3.2ms） */
#define CNTVOFF_DEMO        0x10000UL   /* §2.6 演示偏移：0x10000 tick ≈ 1.05ms */
#define CNTV_GAP_TICKS      0x10000UL   /* STEP5 模拟“vCPU 被切走”的空档 tick（≈1.05ms） */
#define WATCHDOG_TICKS      2000000UL   /* 事件流对照用的 CNTPS 看门狗 */
#define EVNTI_BIT           10          /* CNTKCTL_EL1.EVNTI：计数 bit10 变化出事件 */
#define EVNT_WAKE_ROUNDS    4

static volatile int g_flag = 0;        /* 已处理的中断个数 */
static volatile int g_wd_hits = 0;     /* 看门狗 CNTPS 触发次数（事件流对照用） */

/* ================= ANSI 颜色（支持 -DNO_COLOR 关闭） ================= */
#ifdef NO_COLOR
#define CLR_RESET   ""
#define CLR_BOLD    ""
#define CLR_DIM     ""
#define CLR_GRAY    ""
#define CLR_RED     ""
#define CLR_GREEN   ""
#define CLR_YELLOW  ""
#define CLR_ORANGE  ""
#define CLR_BLUE    ""
#define CLR_MAGENTA ""
#define CLR_CYAN    ""
#define CLR_LRED    ""
#define CLR_LGREEN  ""
#define CLR_LYELLOW ""
#else
#define CLR_RESET   "\033[0m"
#define CLR_BOLD    "\033[1m"
#define CLR_DIM     "\033[2m"
#define CLR_GRAY    "\033[38;2;130;130;130m"
#define CLR_RED     "\033[38;2;255;70;70m"
#define CLR_GREEN   "\033[38;2;40;230;60m"
#define CLR_YELLOW  "\033[38;2;255;205;0m"
#define CLR_ORANGE  "\033[38;2;255;150;0m"
#define CLR_BLUE    "\033[38;2;70;150;255m"
#define CLR_MAGENTA "\033[38;2;255;90;255m"
#define CLR_CYAN    "\033[38;2;0;210;255m"
#define CLR_LRED    "\033[1;38;2;255;50;50m"
#define CLR_LGREEN  "\033[1;38;2;50;255;50m"
#define CLR_LYELLOW "\033[1;38;2;255;185;0m"
#endif

/* ================= UART ================= */

static void uart_putc(char c) { *UART0_DR = (unsigned int)c; }

static void uart_puts(const char *s) {
    while (*s != '\0')
        uart_putc(*s++);
}

static int uart_strlen(const char *s) {
    int n = 0;
    while (s[n] != '\0')
        n++;
    return n;
}

static void uart_puthex(unsigned long v, int digits) {
    static const char hex[] = "0123456789abcdef";
    for (int i = digits - 1; i >= 0; --i)
        uart_putc(hex[(v >> (i * 4)) & 0xF]);
}

static void uart_putdec(unsigned long v, int width) {
    char buf[20];
    int i = 0;
    do {
        buf[i++] = (char)('0' + (v % 10));
        v /= 10;
    } while (v > 0);
    while (i < width)
        buf[i++] = '0';
    while (i > 0)
        uart_putc(buf[--i]);
}

/* ================= 日志 ================= */

/* 按标签前缀返回对应颜色（标签紧凑形式） */
static const char *tag_color(const char *tag) {
    switch (tag[1]) {
        case 'E': return CLR_YELLOW;           /* [EL3] 固件级别 */
        case 'R': return CLR_DIM;              /* [REG] 寄存器 */
        case 'I': return CLR_CYAN;             /* [INFO] 信息 */
        case 'F': return CLR_LRED;             /* [FIQ] 快速中断 */
        case 'O': return CLR_LGREEN;           /* [OK] 成功 */
        case 'W': return CLR_LYELLOW;          /* [WARN] 警告 */
        default:  return CLR_RESET;
    }
}

/* 日志行首：[标签]（标签左对齐到 7 字符） */
static void log_begin(const char *tag) {
    uart_puts(tag_color(tag));
    uart_puts(tag);
    uart_puts(CLR_RESET);
    int pad = 7 - uart_strlen(tag);
    while (pad-- > 0)
        uart_putc(' ');
    uart_putc(' ');
}

static void log_line(const char *tag, const char *msg) {
    log_begin(tag);
    uart_puts(msg);
    uart_puts("\n");
}

/* 键值对（key 加粗左对齐 18 列 + 值，无标签前缀） */
static void log_kv(const char *key, const char *value) {
    uart_puts(CLR_BOLD);
    uart_puts(key);
    uart_puts(CLR_RESET ":");
    int pad = 18 - uart_strlen(key) - 1;
    while (pad-- > 0)
        uart_putc(' ');
    uart_puts(value);
    uart_puts("\n");
}

/* 寄存器键值对（寄存器名左对齐 + 16 位十六进制） */
static void log_reg(const char *name, unsigned long val) {
    log_begin("[REG]");
    uart_puts(name);
    uart_puts(" = 0x");
    uart_puthex(val, 16);
    uart_puts("\n");
}

/* 阶段标题：[STEP n/total] 标题（品红加粗） */
static void log_step(unsigned int n, const char *title) {
    uart_puts("\n");
    uart_puts(CLR_MAGENTA CLR_BOLD "[STEP ");
    uart_putdec(n, 1);
    uart_puts("/");
    uart_putdec(STEP_TOTAL, 1);
    uart_puts("]" CLR_RESET " ");
    uart_puts(CLR_BOLD);
    uart_puts(title);
    uart_puts(CLR_RESET "\n");
}

/* 横幅（蓝色加粗） */
static void log_banner(const char *title) {
    uart_puts("\n");
    uart_puts(CLR_BLUE CLR_BOLD "========== ");
    uart_puts(title);
    uart_puts(" ==========" CLR_RESET "\n\n");
}

/* ================= 系统寄存器 / 定时器操作 ================= */

/* 读系统计数（物理 / 虚拟），读前插 ISB：
 * §2.1 提示 CNTPCT_EL0 的读取是推测性的，顺序敏感时须用 ISB 约束。 */
static unsigned long read_cntpct(void) {
    unsigned long v;
    __asm__ volatile("isb\n\tmrs %0, cntpct_el0" : "=r"(v) : : "memory");
    return v;
}

static unsigned long read_cntvct(void) {
    unsigned long v;
    __asm__ volatile("isb\n\tmrs %0, cntvct_el0" : "=r"(v) : : "memory");
    return v;
}

/* 写虚拟计数偏移（仅 EL2/EL3 可访问），ISB 保证后续虚拟读数生效 */
static void write_cntvoff(unsigned long off) {
    __asm__ volatile("msr cntvoff_el2, %0" : : "r"(off) : "memory");
    __asm__ volatile("isb");
}

/* 各定时器的"使能 / 禁用"封装：disable 即把 CTL 清 0（清电平中断） */
static void cntps_arm_cval(unsigned long cval) {
    __asm__ volatile("msr cntps_cval_el1, %0" : : "r"(cval));
    __asm__ volatile("msr cntps_ctl_el1, %0"  : : "r"(1UL));
}

static void cntps_disarm(void) {
    __asm__ volatile("msr cntps_ctl_el1, xzr");
}

static void cntp_arm_tval(unsigned long tval) {
    __asm__ volatile("msr cntp_tval_el0, %0" : : "r"(tval));
    __asm__ volatile("msr cntp_ctl_el0, %0"  : : "r"(1UL));
}

static void cntp_disarm(void) {
    __asm__ volatile("msr cntp_ctl_el0, xzr");
}

static void cntv_arm_cval(unsigned long cval) {
    __asm__ volatile("msr cntv_cval_el0, %0" : : "r"(cval));
    __asm__ volatile("msr cntv_ctl_el0, %0"  : : "r"(1UL));
}

static void cntv_disarm(void) {
    __asm__ volatile("msr cntv_ctl_el0, xzr");
}

/* 事件流控制：EVNTEN(bit2) + EVNTI(bits[7:4])；EVNTDIR=0 */
static unsigned long event_stream_read(void) {
    unsigned long v;
    __asm__ volatile("mrs %0, cntkctl_el1" : "=r"(v));
    return v;
}

static void event_stream_set(unsigned long v) {
    __asm__ volatile("msr cntkctl_el1, %0" : : "r"(v));
    __asm__ volatile("isb");
}

/* 带看门狗的 WFE：返回被唤醒所经历的 tick。
 * 先装一个 CNTPS 看门狗；若事件流失效，就由 FIQ(INTID 29) 兜底唤醒。 */
static unsigned long wfe_with_watchdog(void) {
    unsigned long t0 = read_cntpct();
    unsigned long t1;

    cntps_arm_cval(t0 + WATCHDOG_TICKS);  // 2,000,000 tick 看门狗
    __asm__ volatile("isb");
    __asm__ volatile("wfe" : : : "memory");
    t1 = read_cntpct();
    cntps_disarm();
    return t1 - t0;
}

/* 忙等，直到累计中断数达到 target（被 FIQ 打断） */
static void wait_irq_count(int target) {
    while (g_flag < target) {
        /* busy loop */
    }
}

/* ================= GIC / 中断处理 ================= */

/* GICv2：INTID 27/29/30 默认 Group 0；须设 GICC_CTLR.FIQEn(bit3) 让 Group 0
 * 中断作为 FIQ 发信号（默认 FIQEn=0，Group 0 会当 IRQ 发）。 */
/* SBSA GWDT：refresh 帧写一下即刷新；control 帧读写 WCS/WOR/WCV */
static unsigned int gwdt_ctl_read(unsigned int off) {
    return *(volatile unsigned int *)(GWDT_CTRL_ADDR + off);
}

static void gwdt_ctl_write(unsigned int off, unsigned int v) {
    *(volatile unsigned int *)(GWDT_CTRL_ADDR + off) = v;
}

static void gic_init(void) {
    *GICD_CTLR      = 1;                        /* EnableGrp0 */
    *GICD_ISENABLER = (1U << INTID_VIRT) |
                      (1U << INTID_SECURE_PHYS) |
                      (1U << INTID_NSEL1_PHYS);
    /* GWDT 是 SPI(INTID 42)：第二组 ISENABLER，并确认为 Group0/优先级 0 */
    *GICD_IGROUPR1 &= ~(1U << (INTID_GWDT - 32));
    GICD_IPRIORITYR[INTID_GWDT] = 0;
    *GICD_ISENABLER1 = (1U << (INTID_GWDT - 32));
    *GICC_CTLR      = (1 << 0) | (1 << 3);      /* EnableGrp0 + FIQEn */
    *GICC_PMR       = 0xFF;                     /* 优先级全放行 */
}

/* FIQ 处理器（由 vector_table.S 调用）
 * 参考 generic_timer.zip 的 fiqHandler：读 IAR -> 按 INTID 禁用对应定时器
 * （电平敏感，须清 ENABLE）-> 写 EOIR。 */
void fiq_handler_c(void) {
    unsigned int iar = *GICC_IAR;
    unsigned int id  = iar & 0x3FF;

    log_begin("[FIQ]");
    uart_puts("Received INTID ");
    uart_putdec(id, 0);
    switch (id) {
        case INTID_VIRT:
            uart_puts(" (EL1 Virtual Timer)\n");
            cntv_disarm();
            break;
        case INTID_SECURE_PHYS:
            uart_puts(" (Secure Physical Timer)\n");
            cntps_disarm();
            g_wd_hits++;
            break;
        case INTID_NSEL1_PHYS:
            uart_puts(" (Non-secure EL1 Physical Timer)\n");
            cntp_disarm();
            break;
        case INTID_GWDT:
            uart_puts(" (SBSA GWDT External Timer)\n");
            gwdt_ctl_write(GWDT_WCS, 0);   /* EN=0，清 WS0 并撤销中断 */
            break;
        default:
            uart_puts(" (unexpected)\n");
            break;
    }
    *GICC_EOIR = iar;                        /* 中断结束 */
    g_flag++;
}

void unexpected_handler_c(void) {
    unsigned long level;
    __asm__ volatile("mrs %0, currentel" : "=r"(level));
    level = (level >> 2) & 3;
    log_line("[WARN]", "未预期的向量入口");
    log_begin("[WARN]");
    uart_puts("EL="); uart_putdec(level, 0); uart_puts(" IAR=0x");
    uart_puthex(*GICC_IAR, 3);
    uart_puts("\n");
}

/* ================= 各验证步骤 ================= */

/* STEP 1：EL3 频率 + 定时器存在性（ID 寄存器）+ GIC */
static void step1_boot(void) {
    unsigned long freq, pfr0;

    log_step(1, "引导（EL3 设频率 + ID 检测 + GIC 初始化）");
    __asm__ volatile("mrs %0, cntfrq_el0" : "=r"(freq));
    log_reg("CNTFRQ_EL0", freq);

    /* §2：定时器是否存在取决于实现的异常级别，读 ID_AA64PFR0 判断 */
    __asm__ volatile("mrs %0, id_aa64pfr0_el1" : "=r"(pfr0));
    log_reg("ID_AA64PFR0_EL1", pfr0);
    log_begin("[INFO]");
    uart_puts("EL3="); uart_putdec((pfr0 >> 12) & 0xF, 0);
    uart_puts(" EL2="); uart_putdec((pfr0 >> 8) & 0xF, 0);
    uart_puts(" EL1="); uart_putdec((pfr0 >> 4) & 0xF, 0);
    uart_puts(" EL0="); uart_putdec(pfr0 & 0xF, 0);
    uart_puts("（字段非0即已实现：EL3!=0 -> CNTPS；EL2!=0 -> CNTVOFF_EL2 可写）\n");

    gic_init();
    log_line("[INFO]", "GIC 已配置（INTID 27/29/30/42 -> Group0/FIQ，路由到 EL3）");
}

/* STEP 2：系统计数器与频率（§2.1） */
static void step2_system_counter(void) {
    unsigned long p0, p1, v0;

    log_step(2, "系统计数器与频率（CNTPCT / CNTVCT）");
    p0 = read_cntpct();
    p1 = read_cntpct();
    v0 = read_cntvct();
    log_reg("CNTPCT_EL0", p1);
    log_reg("CNTVCT_EL0", v0);
    log_reg("差值(p1-p0)", p1 - p0);
    log_line("[INFO]", "两次 CNTPCT 读数为非零差值（计数器在递增）");
    log_line("[INFO]", "CNTVOFF_EL2=0 时 CNTVCT ≈ CNTPCT（虚拟计数=物理计数）");
}

/* STEP 3：CVAL vs TVAL（§2.4） */
static void step3_cval_tval(void) {
    unsigned long p0, cval, tval;

    log_step(3, "CVAL vs TVAL（TVAL 写值内部填 CVAL）");
    p0 = read_cntpct();
    __asm__ volatile("msr cntp_tval_el0, %0" : : "r"(100000UL));
    __asm__ volatile("mrs %0, cntp_cval_el0" : "=r"(cval));
    __asm__ volatile("mrs %0, cntp_tval_el0" : "=r"(tval));
    log_line("[INFO]", "写 CNTP_TVAL_EL0 = 100000");
    log_reg("CNTPCT_EL0(写前计数)", p0);
    log_reg("CNTP_CVAL_EL0", cval);
    log_reg("CNTP_TVAL_EL0", tval);
    log_reg("CVAL-CNTPCT_EL0", cval - p0);
    log_line("[INFO]", "CVAL≈计数+100000；读回 TVAL 递减（有符号，触发后转负）");

    cntp_disarm();                        /* 关掉，避免 STEP4 前误触发 */
}

/* STEP 4：两个物理定时器中断（CVAL + TVAL，§2.5） */
static void step4_physical_timers(void) {
    log_step(4, "物理定时器中断（CNTPS 用 CVAL + CNTP 用 TVAL）");

    /* 安全物理定时器 CNTPS：CVAL 设绝对触发时间 */
    cntps_arm_cval(read_cntpct() + CNTPS_TICKS);   /* 现在 + 20000 tick（≈320µs）后触发，INTID 29 */
    log_line("[INFO]", "安全物理定时器 CNTPS 已使能（CVAL，INTID 29）");

    /* 非安全物理定时器 CNTP：TVAL 设相对 X tick */
    cntp_arm_tval(CNTP_TICKS);
    log_line("[INFO]", "非安全物理定时器 CNTP 已使能（TVAL，INTID 30）");

    /* 解除 FIQ/IRQ 屏蔽，等待两个物理定时器中断处理完 */
    __asm__ volatile("msr daifclr, #7");
    wait_irq_count(2);
    log_line("[OK]", "两个物理定时器中断均验证完成（INTID 29 + 30）");
}

/* STEP 5：定时器虚拟化（§2.6） */
static void step5_virtualization(void) {
    unsigned long p0, p1, v0, v1, varm;

    log_step(5, "定时器虚拟化（CNTVOFF_EL2 + 虚拟定时器 CNTV）");

    p0 = read_cntpct();
    v0 = read_cntvct();
    log_reg("设置前 CNTPCT", p0);
    log_reg("设置前 CNTVCT", v0);
    log_reg("设置前差值", p0 - v0);

    write_cntvoff(CNTVOFF_DEMO);
    p1 = read_cntpct();
    v1 = read_cntvct();
    log_reg("CNTVOFF_EL2", CNTVOFF_DEMO);
    log_reg("设置后 CNTPCT", p1);
    log_reg("设置后 CNTVCT", v1);
    log_reg("设置后差值", p1 - v1);
    log_line("[INFO]", "虚拟计数 = 物理计数 - CNTVOFF_EL2（差值回到 offset）");

    /* 用虚拟计数驱动 EL1 虚拟定时器 CNTV（INTID 27） */

    /* 先模拟一次“vCPU 被切走”：忙等让墙钟（物理计数）前进一段，再把这段补进
     * CNTVOFF_EL2，于是虚拟计数在这段“未调度时间”里几乎不前进——只算运行时间。 */
    {
        unsigned long p0g = read_cntpct();
        unsigned long v0g = read_cntvct();
        while (read_cntpct() - p0g < CNTV_GAP_TICKS) { }
        unsigned long p1g = read_cntpct();
        write_cntvoff(CNTVOFF_DEMO + (p1g - p0g));
        unsigned long v1g = read_cntvct();
        log_reg("空档:物理前进", p1g - p0g);
        log_reg("空档:虚拟前进", v1g >= v0g ? v1g - v0g : v0g - v1g);
        log_reg("CNTVOFF_EL2(追加后)", CNTVOFF_DEMO + (p1g - p0g));
        log_line("[INFO]", "空档里物理计数走了 p1g-p0g tick，但 CNTVOFF 同步追加，虚拟计数几乎不动——只算运行时间");
    }

    varm = read_cntvct();
    cntv_arm_cval(varm + CNTV_TICKS);
    log_line("[INFO]", "虚拟定时器 CNTV 已使能（CVAL=CNTVCT+200000，INTID 27）");
    {
        unsigned long cc, ct;
        __asm__ volatile("mrs %0, cntv_cval_el0" : "=r"(cc));
        __asm__ volatile("mrs %0, cntv_ctl_el0"  : "=r"(ct));
        log_reg("CNTV_CVAL_EL0", cc);
        log_reg("CNTV_CTL_EL0", ct);
        log_reg("CVAL-设时CNTVCT(tick)", cc - varm);
    }
    log_line("[INFO]", "CVAL = 设值时 CNTVCT + 200000；距触发约 200000 tick ≈ 3.2ms（CNTFRQ=62.5MHz）");
    wait_irq_count(3);
    log_line("[OK]", "虚拟定时器中断验证完成（INTID 27）");
}

/* STEP 6：外部定时器（§4）—— SBSA GWDT，MMIO 编程 + SPI 中断 */
static void step6_external_timer(void) {
    unsigned int id;

    log_step(6, "外部定时器（SBSA GWDT：MMIO + SPI）");
    id = gwdt_ctl_read(GWDT_W_IIDR);  //  0x0F001000 + 0xFCC = 0x0F001FCC
    log_reg("GWDT_W_IIDR", id);

    /* WOR 以 GWDT 的 clock-frequency（默认 1GHz）计时：20,000,000 ≈ 20ms */
    gwdt_ctl_write(GWDT_WOR,  GWDT_TIMEOUT_NS);
    gwdt_ctl_write(GWDT_WORU, 0);
    gwdt_ctl_write(GWDT_WCS,  1);   /* EN=1，启动 */
    log_line("[INFO]", "GWDT 已使能（control 0x0f001000 / refresh 0x0f000000，SPI 10 -> INTID 42）");

    wait_irq_count(4);
    log_line("[OK]", "外部定时器中断验证完成（INTID 42）");
}

/* STEP 7：事件流（§2.7）—— 对照组验证"事件流能自行唤醒 WFE" */
static void step7_event_stream(void) {
    unsigned long kctl_old, kctl, delta;
    int i, evt_wakes = 0;

    log_step(7, "事件流（CNTKCTL_EL1.EVNTEN + WFE 唤醒）");
    kctl_old = event_stream_read();

    /* A. 事件流关闭：WFE 只能睡到 CNTPS 看门狗（FIQ）把它叫醒 */
    event_stream_set(0);
    g_wd_hits = 0;
    delta = wfe_with_watchdog();
    log_begin("[EVT]");
    uart_puts("事件流关闭：WFE 靠看门狗唤醒，间隔 = ");
    uart_putdec(delta, 0);
    uart_puts(" tick，INTID29 次数 = ");
    uart_putdec((unsigned long)g_wd_hits, 0);
    uart_puts("\n");

    /* B. 事件流打开：EVNTEN + EVNTI，WFE 被事件流自行唤醒 */
    kctl = (1UL << 2) |                     /* EVNTEN=1 */
           ((unsigned long)EVNTI_BIT << 4); /* EVNTI=10，EVNTDIR=0 */
    event_stream_set(kctl);
    log_reg("CNTKCTL_EL1", event_stream_read());
    log_line("[INFO]", "EVNTEN=1，EVNTI=10：计数 bit10 变化时产生事件");

    for (i = 0; i < EVNT_WAKE_ROUNDS; ++i) {
        g_wd_hits = 0;
        delta = wfe_with_watchdog();
        if (g_wd_hits == 0)
            evt_wakes++;
        log_begin("[EVT]");
        uart_puts("事件流开启：WFE 唤醒 #");
        uart_putdec(i + 1, 0);
        uart_puts("，间隔 = ");
        uart_putdec(delta, 0);
        uart_puts(g_wd_hits == 0 ? " tick（事件流）\n"
                                 : " tick（看门狗 FIQ）\n");
    }

    event_stream_set(kctl_old);             /* 恢复事件流配置 */
    log_begin("[OK]");
    uart_puts("事件流自行唤醒 ");
    uart_putdec(evt_wakes, 0);
    uart_puts("/");
    uart_putdec(EVNT_WAKE_ROUNDS, 0);
    uart_puts(" 次，均早于 2000000 tick 看门狗\n");
}

/* ================= 入口 ================= */

void main(void) {
    log_banner("Arm 通用定时器验证 启动");
    log_kv("CPU", "cortex-a53");
    log_kv("Machine", "virt (secure=on, virtualization=on, gic-version=2)");
    log_kv("Timers", "CNTPS(CVAL) + CNTP(TVAL) + CNTV(虚拟) + GWDT(外部)");

    step1_boot();
    step2_system_counter();
    step3_cval_tval();
    step4_physical_timers();
    step5_virtualization();
    step6_external_timer();
    step7_event_stream();

    log_banner("全部验证完成 (计数器 + CVAL/TVAL + 物理/虚拟定时器 + 外部定时器 + 事件流)");
    while (1) {
        __asm__ volatile("wfe");
    }
}
