/* main.c — AArch64 内存属性与特性裸机验证（EL1 stage 1）
 *
 * 覆盖《09 - AArch64 内存属性与特性》的主要机制：
 *   STEP 1 §2.2/§3/§4/§5/§6  默认属性 + MAIR/Device 四档 + 建表 + 开 MMU
 *   STEP 2 §7   权限 AP：写只读页 -> 权限故障
 *   STEP 3 §7.2 执行权限 PXN：跳非执行页 -> 指令中止
 *   STEP 4 §10  对齐 SCTLR.A：普通内存非对齐访问的开关
 *   STEP 5 §9   访问标志 AF（软件/硬件更新）+ 脏状态 DBM
 *   STEP 6 §7.1 PAN + LDTR/STTR：特权禁止访问非特权数据
 *   STEP 7 §2.1 层次化属性 PXNTable：上层表一票否决
 *   STEP 8 §11  内存别名：同一物理地址多虚拟别名
 *
 * 运行在 QEMU virt 的非安全 EL1（boot.S 从 EL3 ERET 下来）。
 * 同步异常经 vector_table.S 的 sync_handler 进入 sync_handler_c，
 * 由它按"当前测试"修复 ELR_EL1 后 ERET 回主流程。
 */

/* PL011 UART（QEMU virt 默认串口） */
#define UART0_DR ((volatile unsigned int *)0x09000000)

/* ================= 转换表描述符位（4KB 粒度，stage1，EL1&0）================= */
#define S1_BLOCK      0x1UL           /* block 描述符（L1/L2） */
#define S1_PAGE       0x3UL           /* page 描述符（L3） */
#define S1_TABLE      0x3UL           /* table 描述符 */
#define S1_AF         (1UL << 10)     /* 访问标志 */
#define S1_AP_RW_EL1  (0x0UL << 6)    /* AP[2:1]=00：EL1 读写，EL0 无 */
#define S1_AP_RW_ALL  (0x1UL << 6)    /* AP[2:1]=01：EL1/EL0 都读写 */
#define S1_AP_RO_EL1  (0x2UL << 6)    /* AP[2:1]=10：EL1 只读，EL0 无 */
#define S1_PXN        (1UL << 53)     /* 特权不可执行 */
#define S1_UXN        (1UL << 54)     /* 用户不可执行 */
#define S1_DBM        (1UL << 51)     /* 脏位修饰符（Armv8.1，复用 AP[2]） */
#define S1_PXNTABLE   (1UL << 59)     /* table 描述符：一票否决下层执行权限（§2.1） */

#define ATTRINDX(i)   ((unsigned long)(i) << 2)  /* 描述符里 3 位 AttrIndx */

/* MAIR_ELx 属性槽（每槽 8 位）：0=nGnRnE, 1=Normal WB/WA, 2=Normal NC, 3=Device-GRE */
#define ATTR_DEV_nGnRnE  0x00UL
#define ATTR_NORMAL_WB   0xFFUL
#define ATTR_NORMAL_NC   0x44UL
#define ATTR_DEV_GRE     0x0CUL
#define MAIR_VAL \
    ((ATTR_DEV_GRE << 24) | (ATTR_NORMAL_NC << 16) | (ATTR_NORMAL_WB << 8) | ATTR_DEV_nGnRnE)

/* TCR_EL1：T0SZ=25(39-bit VA) + 4KB + Inner/Outer WB/WA + Inner Shareable */
#define TCR_VAL \
    (25UL | (0UL << 14) | (3UL << 12) | (1UL << 10) | (1UL << 8))
#define TCR_HA   (1UL << 39)   /* 硬件更新 AF（§9.2） */

/* SCTLR_EL1 位 */
#define SCTLR_M  (1UL << 0)
#define SCTLR_A  (1UL << 1)
#define SCTLR_C  (1UL << 2)
#define SCTLR_I  (1UL << 12)

/* 链接脚本导出的测试页符号 */
extern unsigned char tt_l1_base[], tt_l2_base[], tt_l3_base[];
extern unsigned char read_only_page[], exec_never_page[], af_page[],
                     normal_rw_page[], dbm_page[], user_page[],
                     hier_page[], alias_page[];

#define STEP_TOTAL 8
#define LOG_FIELD_WIDTH 36   /* 日志左栏宽度（显示列） */

/* ================= ANSI 颜色（NO_COLOR 可关闭） ================= */
#ifdef NO_COLOR
#define CLR_RESET   ""
#define CLR_BOLD    ""
#define CLR_DIM     ""
#define CLR_RED     ""
#define CLR_GREEN   ""
#define CLR_YELLOW  ""
#define CLR_BLUE    ""
#define CLR_MAGENTA ""
#define CLR_CYAN    ""
#define CLR_ORANGE  ""
#define CLR_LRED    ""
#define CLR_LGREEN  ""
#else
#define CLR_RESET   "\033[0m"
#define CLR_BOLD    "\033[1m"
#define CLR_DIM     "\033[2m"
#define CLR_RED     "\033[38;2;255;70;70m"
#define CLR_GREEN   "\033[38;2;40;230;60m"
#define CLR_YELLOW  "\033[38;2;255;205;0m"
#define CLR_BLUE    "\033[38;2;70;150;255m"
#define CLR_MAGENTA "\033[38;2;255;90;255m"
#define CLR_CYAN    "\033[38;2;0;210;255m"
#define CLR_ORANGE  "\033[38;2;255;150;0m"
#define CLR_LRED    "\033[1;38;2;255;50;50m"
#define CLR_LGREEN  "\033[1;38;2;50;255;50m"
#endif

/* ================= UART / 日志 ================= */

static void uart_putc(char c) { *UART0_DR = (unsigned int)c; }

static void uart_puts(const char *s) {
    while (*s != '\0')
        uart_putc(*s++);
}

static void uart_puthex(unsigned long v, int digits) {
    static const char hex[] = "0123456789abcdef";
    for (int i = digits - 1; i >= 0; --i)
        uart_putc(hex[(v >> (i * 4)) & 0xF]);
}

static void uart_putdec(unsigned long v) {
    char buf[20];
    int i = 0;
    do { buf[i++] = (char)('0' + (v % 10)); v /= 10; } while (v > 0);
    while (i > 0) uart_putc(buf[--i]);
}

static const char *tag_color(const char *tag) {
    switch (tag[1]) {
        case 'R': return CLR_DIM;      /* [REG] */
        case 'V': return CLR_YELLOW;   /* [VAL] */
        case 'P': return CLR_MAGENTA;  /* [PTE] */
        case 'M': return CLR_CYAN;     /* [MMU] */
        case 'D': return CLR_ORANGE;   /* [DEV] */
        case 'E': return CLR_LRED;     /* [EXC] */
        case 'I': return CLR_CYAN;     /* [INFO] */
        case 'O': return CLR_LGREEN;   /* [OK] */
        case 'W': return CLR_YELLOW;   /* [WARN] */
        default:  return CLR_RESET;
    }
}

static void log_begin(const char *tag) {
    int n = 0;
    uart_puts(tag_color(tag));
    while (tag[n] != '\0') {
        uart_putc(tag[n]);
        n++;
    }
    uart_puts(CLR_RESET);
    while (n < 6) {          /* 标签统一占 6 列（[REG] 5 + 1） */
        uart_putc(' ');
        n++;
    }
}

/* 估算显示宽度：ASCII 算 1 列，CJK（3/4 字节 UTF-8）算 2 列 */
static int log_width(const char *s) {
    int w = 0;
    const unsigned char *p = (const unsigned char *)s;
    while (*p) {
        if (*p < 0x80) {
            w += 1; p += 1;
        } else if ((*p & 0xE0) == 0xC0) {
            w += 1; p += 2;
        } else if ((*p & 0xF0) == 0xE0) {
            w += 2; p += 3;
        } else {
            w += 2; p += 4;
        }
    }
    return w;
}

static void log_pad(const char *s, int width) {
    int w = log_width(s);
    uart_puts(s);
    while (w < width) {
        uart_putc(' ');
        w++;
    }
}

static void log_line(const char *tag, const char *msg) {
    log_begin(tag);
    uart_puts(msg);
    uart_putc('\n');
}

static void log_kv(const char *key, const char *val) {
    uart_puts(CLR_BOLD);
    log_pad(key, LOG_FIELD_WIDTH);
    uart_puts(CLR_RESET ": ");
    uart_puts(val);
    uart_putc('\n');
}

static void log_reg(const char *name, unsigned long val) {
    log_begin("[REG]");
    log_pad(name, LOG_FIELD_WIDTH);
    uart_puts("= 0x");
    uart_puthex(val, 16);
    uart_putc('\n');
}

static void log_dec(const char *name, unsigned long val) {
    log_begin("[VAL]");
    log_pad(name, LOG_FIELD_WIDTH);
    uart_puts("= ");
    uart_putdec(val);
    uart_putc('\n');
}

static void log_step(unsigned int n, unsigned int total, const char *title) {
    uart_putc('\n');
    uart_puts(CLR_MAGENTA CLR_BOLD "[STEP ");
    uart_putdec(n);
    uart_puts("/");
    uart_putdec(total);
    uart_puts("]" CLR_RESET " ");
    uart_puts(CLR_BOLD);
    uart_puts(title);
    uart_puts(CLR_RESET "\n");
}

static void log_banner(const char *title) {
    uart_putc('\n');
    uart_puts(CLR_BLUE CLR_BOLD "========== ");
    uart_puts(title);
    uart_puts(" ==========" CLR_RESET "\n\n");
}

/* ================= 页表 / 描述符 ================= */

static void zero_table(void *p, unsigned long bytes) {
    volatile unsigned long *q = (volatile unsigned long *)p;
    for (unsigned long i = 0; i < bytes / 8; i++) q[i] = 0;
}

/* ================= 描述符构造辅助 ================= */

/* 2MB block：Device-nGnRnE（外设 MMIO），不可执行 */
static unsigned long block_device(unsigned long pa) {
    return pa | S1_AF | ATTRINDX(0) | S1_AP_RW_EL1 | S1_PXN | S1_UXN | S1_BLOCK;
}

/* 2MB block：Normal WB/WA（RAM），RW */
static unsigned long block_normal(unsigned long pa) {
    return pa | S1_AF | ATTRINDX(1) | S1_AP_RW_EL1 | S1_BLOCK;
}

/* 4KB page：Normal，AP 只读（EL1 只读） */
static unsigned long page_ro(unsigned long pa) {
    return pa | S1_AF | ATTRINDX(1) | S1_AP_RO_EL1 | S1_PAGE;
}

/* 4KB page：Normal，PXN=1（EL1 禁执行） */
static unsigned long page_pxn(unsigned long pa) {
    return pa | S1_AF | ATTRINDX(1) | S1_AP_RW_EL1 | S1_PXN | S1_PAGE;
}

/* 4KB page：Normal，AF=0（未访问） */
static unsigned long page_af0(unsigned long pa) {
    return pa | ATTRINDX(1) | S1_AP_RW_EL1 | S1_PAGE;
}

/* 4KB page：Normal，RW */
static unsigned long page_rw(unsigned long pa) {
    return pa | S1_AF | ATTRINDX(1) | S1_AP_RW_EL1 | S1_PAGE;
}

/* 4KB page：Normal，DBM=1（初始干净，AP[2]=0） */
static unsigned long page_dbm(unsigned long pa) {
    return pa | S1_AF | ATTRINDX(1) | S1_DBM | S1_PAGE;
}

/* 4KB page：Normal，EL0/EL1 都可读写（AP=01） */
static unsigned long page_user(unsigned long pa) {
    return pa | S1_AF | ATTRINDX(1) | S1_AP_RW_ALL | S1_PAGE;
}

/* 建立恒等映射（VA=PA）：
 *   L1[0] = 1GB Device block（0x0000_0000..0x3FFF_FFFF，UART/GIC 等 MMIO）
 *   L1[1] = table -> L2（0x4000_0000..0x7FFF_FFFF，RAM）
 *   L2[8] = table -> L3（0x4100_0000..0x411F_FFFF，测试页）
 */
static void build_page_tables(void) {
    unsigned long *l1 = (unsigned long *)tt_l1_base;
    unsigned long *l2 = (unsigned long *)tt_l2_base;
    unsigned long *l3 = (unsigned long *)tt_l3_base;

    zero_table(l1, 0x1000);
    zero_table(l2, 0x1000);
    zero_table(l3, 0x1000);

    l1[0] = block_device(0x00000000UL);              /* 1GB 设备内存，不可执行 */
    l1[1] = (unsigned long)tt_l2_base | S1_TABLE;    /* 指向 L2 表 */

    /* L2：2MB Normal(WB/WA) block × 512，覆盖 0x4000_0000..0x7FFF_FFFF */
    for (int i = 0; i < 512; i++) {
        unsigned long pa = 0x40000000UL + (unsigned long)i * 0x200000UL;
        l2[i] = block_normal(pa);
    }
    /* L2[8]：0x4100_0000 区域改走 L3（4KB 页，逐页设属性） */
    l2[8] = (unsigned long)tt_l3_base | S1_TABLE;

    /* L3：8 个测试页，每页演示一种属性 */
    l3[0] = page_ro((unsigned long)read_only_page);   /* AP 只读   (§7)   */
    l3[1] = page_pxn((unsigned long)exec_never_page); /* PXN       (§7.2) */
    l3[2] = page_af0((unsigned long)af_page);         /* AF=0      (§9.2) */
    l3[3] = page_rw((unsigned long)normal_rw_page);   /* 正常 RW           */
    l3[4] = page_dbm((unsigned long)dbm_page);        /* DBM       (§9.3) */
    l3[5] = page_user((unsigned long)user_page);      /* EL0/EL1 RW(§7.1) */
    /* AP=00(EL0 无权限)：EL0 可写的页在 EL1 永远不可执行（§7.2 硬规则），故用 AP=00 */
    l3[6] = page_rw((unsigned long)hier_page);        /* 本身可执行 (§2.1) */
    /* 别名：alias_page 虚拟地址映射到 normal_rw_page 的物理地址（同一物理页两个 VA） */
    l3[7] = page_rw((unsigned long)normal_rw_page);   /* 别名 -> 同 PA (§11)  */
}

static unsigned long read_sctlr(void) {
    unsigned long v;
    __asm__ volatile("mrs %0, sctlr_el1" : "=r"(v));
    return v;
}

static void write_sctlr(unsigned long v) {
    __asm__ volatile("msr sctlr_el1, %0" : : "r"(v));
    __asm__ volatile("isb");
}

static void enable_mmu(void) {
    __asm__ volatile("msr mair_el1, %0" : : "r"(MAIR_VAL));
    __asm__ volatile("msr tcr_el1, %0"  : : "r"(TCR_VAL));
    __asm__ volatile("msr ttbr0_el1, %0" : : "r"((unsigned long)tt_l1_base));
    __asm__ volatile("isb");
    __asm__ volatile("tlbi vmalle1");
    __asm__ volatile("dsb sy");
    __asm__ volatile("isb");
    write_sctlr(read_sctlr() | SCTLR_M | SCTLR_C | SCTLR_I);
}

/* ================= 同步异常处理器 ================= */

enum {
    T_NONE = 0,
    T_PERM,        /* 写只读页 -> 权限故障 */
    T_PXN,         /* 跳非执行页 -> 指令中止 */
    T_ALIGN,       /* SCTLR.A=1 非对齐访问 */
    T_AF,          /* 访问 AF=0 页 -> 访问标志故障 */
    T_PAN,         /* PAN=1 下 EL1 访问 EL0 可写页 -> 权限故障 */
    T_HIER,        /* PXNTable=1 下跳"本身可执行"页 -> 指令中止 */
};

static volatile int g_test = T_NONE;
static volatile int g_fault_ok = 0;
static volatile unsigned long g_obs_ec, g_obs_fsc, g_obs_far;

__attribute__((noinline)) static void pxn_resume(void) { }

__attribute__((noinline)) static void hier_resume(void) { }

__attribute__((noinline)) static void fault_hang(void) {
    for (;;) __asm__ volatile("wfe");
}

static unsigned long read_tcr(void) {
    unsigned long v;
    __asm__ volatile("mrs %0, tcr_el1" : "=r"(v));
    return v;
}

static void write_tcr(unsigned long v) {
    __asm__ volatile("msr tcr_el1, %0" : : "r"(v));
    __asm__ volatile("isb");
}

/* 软件更新 AF：把 l3[2] 置 AF=1 并失效该页的 TLB */
static void set_af_software(void) {
    unsigned long *l3 = (unsigned long *)tt_l3_base;
    l3[2] |= S1_AF;
    __asm__ volatile("dsb ishst");
    __asm__ volatile("tlbi vaae1, %0" : : "r"((unsigned long)af_page));
    __asm__ volatile("isb");
}

unsigned long sync_handler_c(unsigned long esr, unsigned long elr, unsigned long far) {
    unsigned long ec  = (esr >> 26) & 0x3F;
    unsigned long fsc = esr & 0x3F;
    unsigned long ret = elr + 4;          /* 默认：跳过故障指令 */

    g_obs_ec = ec; g_obs_fsc = fsc; g_obs_far = far;

    log_begin("[EXC]");
    uart_puts("EC=0x"); uart_puthex(ec, 2);
    uart_puts(" FSC=0x"); uart_puthex(fsc, 2);
    uart_puts(" (WnR="); uart_puthex((esr >> 6) & 1, 1);
    uart_puts(")\n");
    log_reg("ELR_EL1", elr);
    log_reg("FAR_EL1", far);

    switch (g_test) {
    case T_PERM:
        g_fault_ok = 1; g_test = T_NONE;
        break;
    case T_PXN:
        g_fault_ok = 1; g_test = T_NONE;
        ret = (unsigned long)pxn_resume;
        break;
    case T_ALIGN:
        g_fault_ok = 1; g_test = T_NONE;
        break;
    case T_PAN:
        g_fault_ok = 1; g_test = T_NONE;
        break;
    case T_HIER:
        g_fault_ok = 1; g_test = T_NONE;
        ret = (unsigned long)hier_resume;   /* 同 PXN：指令中止须整体改道 */
        break;
    case T_AF:
        set_af_software();                /* 软件管理 AF：手动置 AF=1 */
        g_fault_ok = 1; g_test = T_NONE;
        break;
    default:
        uart_puts("[EXC] 未预期的同步异常，挂起\n");
        ret = (unsigned long)fault_hang;
        break;
    }
    return ret;
}

void unexpected_handler_c(void) {
    log_line("[WARN]", "未预期的向量入口");
    for (;;) __asm__ volatile("wfe");
}

/* ================= 各验证步骤 ================= */

/* STEP 1：引导：MMU 关闭默认属性 + MAIR + 建表 + 开 MMU + Device 四档（§2.2/§3/§4/§5/§6） */
static void step1_boot(void) {
    unsigned long mair, tcr;

    log_step(1, STEP_TOTAL, "引导：默认属性 + MAIR + 建表 + 开 MMU(§2.2/§3/§4/§5/§6)");

    /* MMU 关闭时的默认属性（§2.2） */
    log_reg("SCTLR_EL1", read_sctlr());
    log_line("[MMU]", "SCTLR.M=0：MMU 关，所有数据访问按 Device-nGnRnE 处理");
    log_line("[MMU]", "取指按 SCTLR.I 决定可缓存性；权限默认全开(无表可查)");

    /* 建表 + 开 MMU（§5/§6） */
    build_page_tables();
    enable_mmu();
    __asm__ volatile("mrs %0, mair_el1" : "=r"(mair));
    __asm__ volatile("mrs %0, tcr_el1"  : "=r"(tcr));
    log_reg("SCTLR_EL1", read_sctlr());
    log_reg("MAIR_EL1", mair);
    log_reg("TCR_EL1", tcr);
    log_line("[MMU]", "MMU 已打开：UART 经 L1[0] Device 块继续可用(0x09000000)");
    log_line("[MMU]", "MAIR 槽：0=Device-nGnRnE, 1=Normal WB/WA, 2=Normal NC, 3=Device-GRE(§5)");
    log_line("[MMU]", "Device 四档(§4)：GRE > nGRE > nGnRE > nGnRnE，nGnRnE 最严；QEMU 不区分行为");
}

/* STEP 2：权限 AP：写只读页 -> 权限故障（§7） */
static void step2_permission(void) {
    unsigned long rd, wr;
    log_step(2, STEP_TOTAL, "权限 AP：写只读页 -> 权限故障(§7)");

    __asm__ volatile("ldr %0, [%1]" : "=r"(rd) : "r"((unsigned long)read_only_page));
    log_reg("读只读页", rd);

    g_test = T_PERM; g_fault_ok = 0;
    __asm__ volatile("str %0, [%1]" : : "r"(0xDEADBEEFUL), "r"((unsigned long)read_only_page));

    if (g_fault_ok) {
        __asm__ volatile("ldr %0, [%1]" : "=r"(wr) : "r"((unsigned long)read_only_page));
        log_line("[OK]", "写只读页触发权限故障，数据未写入");
        log_reg("故障后页内容", wr);
    } else {
        log_line("[WARN]", "写只读页未触发权限故障");
    }
}

/* STEP 3：执行权限 PXN：跳非执行页 -> 指令中止（§7.2） */
static void step3_pxn(void) {
    void (*fn)(void) = (void (*)(void))(unsigned long)exec_never_page;
    log_step(3, STEP_TOTAL, "执行权限 PXN：跳非执行页 -> 指令中止(§7.2)");

    g_test = T_PXN; g_fault_ok = 0;
    fn();

    if (g_fault_ok)
        log_line("[OK]", "跳非执行页触发指令中止，已恢复到主流程");
    else
        log_line("[WARN]", "跳非执行页未触发指令中止");
}

/* STEP 4：对齐 SCTLR.A：普通内存非对齐访问（§10） */
static void step4_alignment(void) {
    unsigned long v;
    log_step(4, STEP_TOTAL, "对齐 SCTLR.A：普通内存非对齐访问(§10)");

    /* 默认 A=0：普通内存允许非对齐（复位后 SCTLR.A 即 0） */
    g_test = T_NONE; g_fault_ok = 0;
    __asm__ volatile("ldr %0, [%1]" : "=r"(v) : "r"((unsigned long)normal_rw_page + 1));
    if (!g_fault_ok) log_line("[OK]", "A=0：普通内存非对齐访问正常完成（默认允许）");
    else             log_line("[WARN]", "A=0：非对齐访问意外故障");

    /* A=1：使能对齐检查，普通内存的非对齐访问也报对齐故障 */
    write_sctlr(read_sctlr() | SCTLR_A);
    g_test = T_ALIGN; g_fault_ok = 0;
    __asm__ volatile("ldr %0, [%1]" : "=r"(v) : "r"((unsigned long)normal_rw_page + 1));
    if (g_fault_ok) log_line("[OK]", "A=1：普通内存非对齐访问触发对齐故障");
    else            log_line("[WARN]", "A=1：非对齐访问未触发故障");

    write_sctlr(read_sctlr() & ~SCTLR_A);  /* 恢复 A=0 */
    log_line("[MMU]", "Device 内存非对齐访问始终故障(§10)；QEMU TCG 未建模");
}

/* STEP 5：访问标志 AF + 脏状态 DBM（§9） */
static void step5_af(void) {
    unsigned long v;
    log_step(5, STEP_TOTAL, "访问标志 AF + 脏状态 DBM(§9)");

    /* 软件更新（HA=0）：AF=0 页访问 -> 访问标志故障，软件手动置 AF */
    write_tcr(read_tcr() & ~TCR_HA);
    g_test = T_AF; g_fault_ok = 0;
    __asm__ volatile("ldr %0, [%1]" : "=r"(v) : "r"((unsigned long)af_page));
    if (g_fault_ok) log_line("[OK]", "HA=0：首次访问触发访问标志故障，软件置 AF=1");
    else            log_line("[WARN]", "HA=0：未触发访问标志故障");

    /* 硬件更新（HA=1）：重置 AF=0，访问 -> 硬件自动置 AF，不故障 */
    {
        unsigned long *l3 = (unsigned long *)tt_l3_base;
        l3[2] &= ~S1_AF;
        __asm__ volatile("dsb ishst");
        __asm__ volatile("tlbi vaae1, %0" : : "r"((unsigned long)af_page));
        __asm__ volatile("isb");
    }
    write_tcr(read_tcr() | TCR_HA);
    g_test = T_NONE; g_fault_ok = 0;
    __asm__ volatile("ldr %0, [%1]" : "=r"(v) : "r"((unsigned long)af_page));
    if (!g_fault_ok) {
        unsigned long *l3 = (unsigned long *)tt_l3_base;
        log_line("[OK]", "HA=1：硬件自动置 AF=1，不产生异常");
        log_reg("读回 L3[2]", l3[2]);
    } else {
        log_line("[WARN]", "HA=1：仍触发故障");
    }

    /* DBM（§9.3）：本 QEMU 仅支持 HA，DBM 只作说明 */
    {
        unsigned long mmfr1, hafdbs;
        __asm__ volatile("mrs %0, id_aa64mmfr1_el1" : "=r"(mmfr1));
        hafdbs = (mmfr1 >> 28) & 0xF;
        log_reg("ID_AA64MMFR1_EL1", mmfr1);
        log_dec("HAFDBS", hafdbs);
        if (hafdbs >= 2) {
            log_line("[MMU]", "支持 DBM：写 DBM 页硬件自动置 AP[2]=1 记录已写");
        } else {
            log_line("[MMU]", "本 QEMU HAFDBS=1，只实现 HA(§9.2)，未实现 DBM(§9.3)");
            log_line("[MMU]", "DBM 概念：DBM=1 使 AP[2] 复用为脏位；写时硬件自动置 1，不触发权限故障");
        }
    }
}

/* STEP 6：PAN + LDTR/STTR：特权禁止访问非特权数据（§7.1） */
static void step6_pan(void) {
    unsigned long v;
    log_step(6, STEP_TOTAL, "PAN + LDTR/STTR：特权禁止访问非特权数据(§7.1)");

    /* PAN=0：EL1 普通 ldr 访问 EL0 可写页（AP=01）正常 */
    g_test = T_NONE; g_fault_ok = 0;
    __asm__ volatile("ldr %0, [%1]" : "=r"(v) : "r"((unsigned long)user_page));
    log_line("[OK]", "PAN=0：EL1 普通 ldr 访问 EL0 可写页正常");

    /* PAN=1：EL1 普通 ldr 访问 EL0 可写页 -> 权限故障 */
    __asm__ volatile("msr pan, #1");
    g_test = T_PAN; g_fault_ok = 0;
    __asm__ volatile("ldr %0, [%1]" : "=r"(v) : "r"((unsigned long)user_page));
    if (g_fault_ok) log_line("[OK]", "PAN=1：EL1 普通 ldr 访问 EL0 可写页 -> 权限故障");
    else            log_line("[WARN]", "PAN=1：未触发权限故障");

    /* LDTR 显式非特权加载：不受 PAN 拦 */
    g_test = T_NONE; g_fault_ok = 0;
    __asm__ volatile("ldtr %0, [%1]" : "=r"(v) : "r"((unsigned long)user_page));
    if (!g_fault_ok) log_line("[OK]", "PAN=1：LDTR 非特权加载不受 PAN 拦");
    else             log_line("[WARN]", "LDTR 意外故障");

    __asm__ volatile("msr pan, #0");
}

/* STEP 7：层次化属性 PXNTable：上层表一票否决（§2.1） */
static void step7_hier(void) {
    typedef void (*fn_t)(void);
    unsigned long *l2 = (unsigned long *)tt_l2_base;
    log_step(7, STEP_TOTAL, "层次化属性 PXNTable：上层表一票否决(§2.1)");

    /* hier_page 本身 PXN=0、可执行；写入一条 ret 指令（0xd65f03c0）当代码跑 */
    *(volatile unsigned long *)hier_page = 0xd65f03c0UL;
    fn_t fn = (fn_t)(unsigned long)hier_page;

    g_test = T_NONE; g_fault_ok = 0;
    fn();
    log_line("[OK]", "PXNTable=0：hier_page(本身 PXN=0)可执行，ret 正常返回");

    /* 设 L2[8] table 描述符的 PXNTable=1（bit59），失效 TLB 后生效 */
    l2[8] |= S1_PXNTABLE;
    __asm__ volatile("tlbi vmalle1; dsb ish; isb");

    g_test = T_HIER; g_fault_ok = 0;
    fn();
    if (g_fault_ok) log_line("[OK]", "PXNTable=1：hier_page 不可执行 -> 指令中止(一票否决)");
    else            log_line("[WARN]", "PXNTable=1：未触发指令中止");

    l2[8] &= ~S1_PXNTABLE;
    __asm__ volatile("tlbi vmalle1; dsb ish; isb");
}

/* STEP 8：内存别名：同一物理地址多虚拟别名（§11） */
static void step8_alias(void) {
    unsigned long v;
    log_step(8, STEP_TOTAL, "内存别名：同一物理地址多虚拟别名(§11)");

    /* 写 normal_rw_page（VA 0x4100_3000），经别名 alias_page（VA 0x4100_7000）读回 */
    *(volatile unsigned long *)normal_rw_page = 0x12345678DEADBEEFUL;
    __asm__ volatile("ldr %0, [%1]" : "=r"(v) : "r"((unsigned long)alias_page));
    log_reg("alias_page 读回", v);
    if (v == 0x12345678DEADBEEFUL)
        log_line("[OK]", "别名指向同一物理页：写 normal_rw_page，经 alias_page 读回同值");
    else
        log_line("[WARN]", "别名未指向同一物理页");

    log_line("[MMU]", "属性跟着 VA 走(来自转换表)；两别名属性不兼容时架构不保证行为");
}

/* ================= 主流程 ================= */

void main(void) {
    log_banner("AArch64 内存属性与特性 验证 启动");
    log_kv("Machine", "virt (secure=on, virtualization=on)");
    log_kv("Stage", "Stage 1 only (HCR_EL2.VM=0)");
    log_kv("Granule", "4KB");

    step1_boot();
    step2_permission();
    step3_pxn();
    step4_alignment();
    step5_af();
    step6_pan();
    step7_hier();
    step8_alias();

    log_banner("全部验证完成 (默认属性 + MAIR/Device + AP/PXN + 对齐 + AF/DBM + PAN + 层次化 + 别名)");
    while (1) {
        __asm__ volatile("wfe");
    }
}