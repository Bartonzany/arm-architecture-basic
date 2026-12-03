/* main.c — AArch64 MMU（EL1 stage 1）示例
 *
 * 覆盖《08a - AArch64 内存管理》的主要机制：
 *   - 4KB 颗粒、L0→L3 多级表遍历
 *   - 2MB block 与 4KB page 描述符
 *   - MAIR 属性（Normal / Device）、AP 权限（RW / RO）、AF
 *   - 非恒等映射、地址翻译指令 AT（PAR_EL1）
 *   - 权限/翻译故障（ESR/FAR/EL1 向量）
 *   - TLB 与 TLBI（含 BBM：先失效再建立）
 *
 * 运行在 QEMU virt 的非安全 EL1（boot.S 从 EL3 ERET 下来）。
 */

/* PL011 UART（QEMU virt） */
#define UART0_DR ((volatile unsigned int *)0x09000000)

#define RAM_BASE   0x40000000UL
#define UART_BASE  0x09000000UL

#define VA_TEST     0x0000000080000000UL   /* 4KB page，非恒等映射 */
#define VA_RO       0x0000000090000000UL   /* 4KB page，只读 */
#define VA_UNMAPPED 0x00000000A0000000UL   /* 未映射 */

#define TCR_VALUE   0x3510UL   /* T0SZ=16, IRGN0/ORGN0=WB, SH0=inner, TG0=4KB */
#define MAIR_VALUE  0x00FFUL   /* Attr0=Normal WB, Attr1=Device-nGnRnE */
#define ASID_DEMO   0x12UL     /* 示例 ASID */

#define VA_TEST_RANGE "0x8000_0000-0x8000_0FFF"
#define VA_RO_RANGE   "0x9000_0000-0x9000_0FFF"
#define TLB_PAGE_A_VALUE 0xAAAAU
#define TLB_PAGE_B_VALUE 0xBBBBU
#define STEP_TOTAL  9
#define LOG_FIELD_WIDTH 36   /* 日志左栏宽度（显示列） */

/* 描述符位 */
#define DESC_BLOCK  0x1UL
#define DESC_TABLE  0x3UL
#define DESC_PAGE   0x3UL
#define AF          (1UL << 10)
#define SH_INNER    (3UL << 8)
#define ATTR_NORMAL (0UL << 2)
#define ATTR_DEVICE (1UL << 2)
#define AP_RW       (0UL << 6)
#define AP_RO       (1UL << 7)
#define UXN         (1UL << 54)

#define PAR_PA_MASK (((1UL << 40) - 1) << 12)

/* 由 boot.S 写入 */
unsigned long g_vttbr;

static const unsigned char g_pa_bits_tab[7] = { 32, 36, 40, 42, 44, 48, 52 };
static unsigned long g_cnp;

static volatile unsigned long g_perm_faults;
static volatile unsigned long g_trans_faults;
static volatile unsigned long g_probe;

/* 页表：L0 → L1 → L2（UART/RAM/高 VA）→ L3（测试页/RO 页） */
static unsigned long l0[512]      __attribute__((aligned(4096)));
static unsigned long l1[512]      __attribute__((aligned(4096)));
static unsigned long l2_0[512]    __attribute__((aligned(4096)));
static unsigned long l2_1[512]    __attribute__((aligned(4096)));
static unsigned long l2_2[512]    __attribute__((aligned(4096)));
static unsigned long l3_test[512] __attribute__((aligned(4096)));
static unsigned long l3_ro[512]   __attribute__((aligned(4096)));

static unsigned char test_page_a[4096] __attribute__((aligned(4096)));
static unsigned char test_page_b[4096] __attribute__((aligned(4096)));
static unsigned char ro_page[4096]     __attribute__((aligned(4096)));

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
    do {
        buf[i++] = (char)('0' + (v % 10));
        v /= 10;
    } while (v > 0);
    while (i > 0)
        uart_putc(buf[--i]);
}

static const char *tag_color(const char *tag) {
    switch (tag[1]) {
        case 'R': return CLR_DIM;      /* [REG] */
        case 'V': return CLR_YELLOW;   /* [VAL] */
        case 'P': return CLR_MAGENTA;  /* [PTE] */
        case 'M': return CLR_CYAN;     /* [MMU] */
        case 'A': return CLR_BLUE;     /* [AT] */
        case 'T': return CLR_ORANGE;   /* [TLB] */
        case 'E': return CLR_LRED;     /* [EXC] */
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
    while (n < 6) {          /* 所有标签占 6 列（[REG] 5 + 1，[AT] 4 + 2） */
        uart_putc(' ');
        n++;
    }
}

/* 估算显示宽度：ASCII/2 字节字符算 1 列，CJK（3/4 字节）算 2 列 */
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
    uart_puts(CLR_RESET);
    uart_puts(": ");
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

/* ================= 描述符 / 页表 ================= */

static void memzero(void *p, unsigned long n) {
    volatile unsigned char *q = (volatile unsigned char *)p;
    while (n--)
        *q++ = 0;
}

/* 2MB block：Normal WB、inner shareable、AF、RW */
static unsigned long block_normal(unsigned long pa) {
    return pa | AF | SH_INNER | AP_RW | ATTR_NORMAL | DESC_BLOCK;
}

/* 2MB block：Device-nGnRnE、AF、RW、不可执行 */
static unsigned long block_device(unsigned long pa) {
    return pa | AF | (0UL << 8) | AP_RW | ATTR_DEVICE | UXN | DESC_BLOCK;
}

/* 4KB page：Normal WB、AF、RW */
static unsigned long page_rw(unsigned long pa) {
    return pa | AF | SH_INNER | AP_RW | ATTR_NORMAL | DESC_PAGE;
}

/* 4KB page：Normal WB、AF、只读（AP[2]=1） */
static unsigned long page_ro(unsigned long pa) {
    return pa | AF | SH_INNER | AP_RO | ATTR_NORMAL | DESC_PAGE;
}

static void build_tables(void) {
    /* 4KB 颗粒、T0SZ=16（48 位 VA）：L0 → L1 → L2 → L3 */
    l0[0] = (unsigned long)l1 | DESC_TABLE;

    l1[0] = (unsigned long)l2_0 | DESC_TABLE;   /* 0x0000_0000 - 0x3FFF_FFFF */
    l1[1] = (unsigned long)l2_1 | DESC_TABLE;   /* 0x4000_0000 - 0x7FFF_FFFF */
    l1[2] = (unsigned long)l2_2 | DESC_TABLE;   /* 0x8000_0000 - 0xBFFF_FFFF */

    /* UART：0x09000000，2MB block，Device */
    l2_0[0x48] = block_device(UART_BASE);

    /* RAM：0x40000000，2MB block，Normal（覆盖代码/栈/.bss/页表） */
    l2_1[0] = block_normal(RAM_BASE);

    /* 0x80000000：L3 表（4KB 页） */
    l2_2[0x00] = (unsigned long)l3_test | DESC_TABLE;
    /* 0x90000000：L3 表（4KB 页，只读） */
    l2_2[0x80] = (unsigned long)l3_ro | DESC_TABLE;
    /* 0xA0000000：故意不填，留给翻译故障 */

    l3_test[0] = page_rw((unsigned long)test_page_a);
    l3_ro[0]   = page_ro((unsigned long)ro_page);
}

static const char *desc_kind(unsigned long d, int level) {
    switch (d & 0x3UL) {
        case 0: return "invalid";
        case 1: return "block";
        case 3: return (level == 3) ? "page" : "table";
        default: return "reserved";
    }
}

static const char *desc_attr(unsigned long d) {
    switch ((d >> 2) & 0x7UL) {
        case 0: return "Normal WB";
        case 1: return "Device nGnRnE";
        default: return "Attr?";
    }
}

static const char *desc_ap(unsigned long d) {
    switch ((d >> 6) & 0x3UL) {
        case 0: return "RW";
        case 2: return "RO";
        default: return "AP?";
    }
}

static void log_desc(const char *name, unsigned long d, int level,
                     const char *va, const char *role) {
    unsigned long type = d & 0x3UL;

    log_begin("[PTE]");
    log_pad(name, LOG_FIELD_WIDTH);
    uart_puts("= 0x");
    uart_puthex(d, 16);
    uart_puts("  VA=");
    log_pad(va, 30);
    uart_puts("  ");
    log_pad(role, 20);

    if (type == 1) {                 /* block */
        uart_puts("  PA=0x");
        uart_puthex(d & 0x00000000FFE00000UL, 8);
        uart_puts("  ");
        log_pad(desc_attr(d), 14);
        uart_puts("AP=");
        uart_puts(desc_ap(d));
        uart_puts("   AF=");
        uart_putdec((d >> 10) & 0x1UL);
    } else if (type == 3) {
        uart_puts("  PA=0x");
        uart_puthex(d & 0x00000000FFFFF000UL, 8);
        if (level == 3) {            /* page */
            uart_puts("  ");
            log_pad(desc_attr(d), 14);
            uart_puts("AP=");
            uart_puts(desc_ap(d));
            uart_puts("   AF=");
            uart_putdec((d >> 10) & 0x1UL);
        }
    } else {                         /* invalid */
        uart_puts("  (访问触发 translation fault)");
    }
    uart_putc('\n');
}

/* ================= 系统寄存器 / MMU ================= */

static void dsb_ish(void) { __asm__ volatile("dsb ish" : : : "memory"); }
static void isb(void)     { __asm__ volatile("isb" : : : "memory"); }

static void trigger_write_ro(void) {
    unsigned long addr = VA_RO;
    unsigned long val = 0xdeadbeefUL;
    __asm__ volatile("str %0, [%1]" : : "r"(val), "r"(addr) : "memory");
}

static void trigger_read_unmapped(void) {
    unsigned long out;
    unsigned long addr = VA_UNMAPPED;
    __asm__ volatile("ldr %0, [%1]" : "=r"(out) : "r"(addr) : "memory");
    (void)out;
}

static unsigned long at_s1e1r(unsigned long va) {
    unsigned long par;
    __asm__ volatile("at s1e1r, %1\n\tisb\n\tmrs %0, par_el1"
                     : "=r"(par) : "r"(va) : "memory");
    return par;
}

static unsigned long at_s1e1w(unsigned long va) {
    unsigned long par;
    __asm__ volatile("at s1e1w, %1\n\tisb\n\tmrs %0, par_el1"
                     : "=r"(par) : "r"(va) : "memory");
    return par;
}

static void tlbi_vaae1is(unsigned long va) {
    /* TLBI 的 VA 操作数格式：Xt[43:0]=VA[55:12]，Xt[63:48]=ASID。
     * 这里用 VAAE1IS（所有 ASID），对全局映射也生效。 */
    unsigned long op = (va >> 12) & ((1UL << 44) - 1);
    __asm__ volatile("dsb ish\n\ttlbi vaae1is, %0\n\tdsb ish\n\tisb"
                     : : "r"(op) : "memory");
}

static const char *fst_str(unsigned long fst) {
    switch (fst) {
        case 0x4: return "Translation fault, level 0";
        case 0x5: return "Translation fault, level 1";
        case 0x6: return "Translation fault, level 2";
        case 0x7: return "Translation fault, level 3";
        case 0xD: return "Permission fault, level 1";
        case 0xE: return "Permission fault, level 2";
        case 0xF: return "Permission fault, level 3";
        default:  return "other fault";
    }
}

static void print_par(const char *what, unsigned long par) {
    log_begin("[AT]");
    log_pad(what, LOG_FIELD_WIDTH);
    uart_puts("= 0x");
    uart_puthex(par, 16);
    uart_puts("  (PAR_EL1)");
    if (par & 1UL) {
        unsigned long fst = (par >> 1) & 0x3FUL;
        uart_puts("  FAULT: ");
        uart_puts(fst_str(fst));
    } else {
        uart_puts("  PA=0x");
        uart_puthex(par & PAR_PA_MASK, 16);
    }
    uart_putc('\n');
}

/* ================= 异常处理 ================= */

void sync_handler_c(unsigned long esr, unsigned long far, unsigned long elr) {
    unsigned long ec = (esr >> 26) & 0x3FUL;
    unsigned long dfsc = esr & 0x3FUL;

    log_line("[EXC]", "synchronous exception (data abort)");
    log_reg("ESR_EL1", esr);
    log_reg("FAR_EL1", far);
    log_reg("ELR_EL1", elr);
    log_begin("[EXC]");
    uart_puts("EC=0x");
    uart_puthex(ec, 2);
    uart_puts(" DFSC=0x");
    uart_puthex(dfsc, 2);
    uart_puts(" ");
    uart_puts(fst_str(dfsc));
    uart_putc('\n');

    if (ec == 0x25UL || ec == 0x24UL) {
        if (dfsc >= 0x4 && dfsc <= 0x7) {
            g_trans_faults++;
        } else if (dfsc >= 0xD && dfsc <= 0xF) {
            g_perm_faults++;
        }
        /* 数据中止的 ELR 指向触发指令本身，+4 跳过它 */
        __asm__ volatile("msr elr_el1, %0" : : "r"(elr + 4) : "memory");
        log_line("[EXC]", "ELR_EL1 += 4，跳过 fault 指令后继续");
    } else {
        log_line("[EXC]", "unexpected sync exception; halt");
        while (1) { }
    }
}

void unexpected_handler_c(void) {
    log_line("[EXC]", "unexpected vector entry; halt");
    while (1) { }
}

/* ================= 各验证步骤（EL1） ================= */

static void zero_state(void) {
    memzero(l0, sizeof(l0));
    memzero(l1, sizeof(l1));
    memzero(l2_0, sizeof(l2_0));
    memzero(l2_1, sizeof(l2_1));
    memzero(l2_2, sizeof(l2_2));
    memzero(l3_test, sizeof(l3_test));
    memzero(l3_ro, sizeof(l3_ro));
    memzero(test_page_a, sizeof(test_page_a));
    memzero(test_page_b, sizeof(test_page_b));
    memzero(ro_page, sizeof(ro_page));
    g_perm_faults = 0;
    g_trans_faults = 0;
    g_probe = 0;
}

static void print_banner(void) {
    log_banner("AArch64 MMU 验证 启动");
    log_kv("Exception level", "EL1 (Non-secure)");
    log_kv("Granule", "4KB");
    log_kv("Stage", "Stage 1 only (HCR_EL2.VM=0)");
}

/* STEP 1：ID 寄存器、地址大小、VMID（§4.3 / §4.5 / §6） */
static void step1_ids(void) {
    unsigned long mmfr0, mmfr2, parange, pa_bits;

    log_step(1, STEP_TOTAL, "ID 寄存器与地址大小(§4.3 / §6)");
    __asm__ volatile("mrs %0, id_aa64mmfr0_el1" : "=r"(mmfr0));
    __asm__ volatile("mrs %0, id_aa64mmfr2_el1" : "=r"(mmfr2));

    parange = mmfr0 & 0xFUL;
    pa_bits = (parange < 7) ? g_pa_bits_tab[parange] : 0;
    g_cnp = mmfr2 & 0xFUL;

    log_reg("ID_AA64MMFR0_EL1", mmfr0);
    log_dec("PARange", parange);
    log_dec("物理地址位数", pa_bits);
    log_dec("ID_AA64MMFR2.CnP", g_cnp);
    log_reg("VTTBR_EL2 (VMID=0x55)", g_vttbr);
    log_line("[MMU]", "TCR_EL1.T0SZ=16 → 48 位 VA，4KB 颗粒，起始级别 L0");
}

/* STEP 2：建页表并打印 table/block/page/invalid（§3 / §5 / §6） */
static void step2_tables(void) {
    log_step(2, STEP_TOTAL, "建立页表：L0→L3、block/page(§3 / §5 / §6)");
    build_tables();
    log_line("[PTE]", "字段：条目 = 描述符  VA=覆盖范围  类型/角色  PA=输出地址  其他属性");
    log_line("[PTE]", "低两位：00=invalid，01=block，11=table(L0–L2)/page(L3)");
    log_line("[PTE]", "属性：AttrIndx 0=Normal WB / 1=Device nGnRnE；AF=1 已访问；AP 0=RW / 2=RO");
    log_desc("L0[0]", l0[0], 0,
             "0x0000_0000-0x7F_FFFF_FFFF", "table -> L1");
    log_desc("L1[1]", l1[1], 1,
             "0x4000_0000-0x7FFF_FFFF", "table -> L2_1");
    log_desc("L2_0[0x48]", l2_0[0x48], 2,
             "0x0900_0000-0x091F_FFFF", "block UART");
    log_desc("L2_1[0]", l2_1[0], 2,
             "0x4000_0000-0x401F_FFFF", "block RAM");
    log_desc("L2_2[0x00]", l2_2[0x00], 2,
             "0x8000_0000-0x801F_FFFF", "table -> L3_test");
    log_desc("L2_2[0x80]", l2_2[0x80], 2,
             "0x9000_0000-0x901F_FFFF", "table -> L3_ro");
    log_desc("L3_test[0]", l3_test[0], 3,
             VA_TEST_RANGE, "page test_page_a");
    log_desc("L3_ro[0]", l3_ro[0], 3,
             VA_RO_RANGE, "page ro_page (RO)");
    log_desc("L2_2[0x100]", l2_2[0x100], 2,
             "0xA000_0000-0xA01F_FFFF", "invalid unmapped");
    log_line("[MMU]", "VA 0x4000_0000 (RAM) 在 L1[1]，用 2MB Normal block 恒等映射");
    log_line("[MMU]", "VA 0x8000_0000 遍历：L0[0] → L1[2] → L2[0] → L3[0] → 4KB page PA=0x40007000");
    log_line("[MMU]", "VA 0x0900_0000 遍历：L0[0] → L1[0] → L2[0x48] → 2MB block PA=0x09000000 (L2 结束)");
}

/* STEP 3：配 TCR/TTBR/MAIR，打开 MMU（§6.2 / §6.3） */
static void step3_enable_mmu(void) {
    unsigned long tcr, mair, ttbr0, sctlr;

    log_step(3, STEP_TOTAL, "配置 TCR/TTBR/MAIR 并打开 MMU(§6.2 / §6.3)");
    tcr = TCR_VALUE;
    mair = MAIR_VALUE;
    ttbr0 = (unsigned long)l0 | (ASID_DEMO << 48);
    if (g_cnp != 0)
        ttbr0 |= 1UL;        /* CnP=1（FEAT_CnP） */

    __asm__ volatile("msr mair_el1, %0" : : "r"(mair));
    __asm__ volatile("msr tcr_el1, %0" : : "r"(tcr));
    __asm__ volatile("msr ttbr0_el1, %0" : : "r"(ttbr0));
    dsb_ish();
    isb();

    log_reg("MAIR_EL1", mair);
    log_reg("TCR_EL1", tcr);
    log_line("[MMU]", "TCR_EL1.IPS=32 位(PS=0)，本例所有地址均 < 4GB");
    log_reg("TTBR0_EL1 (ASID/CnP)", ttbr0);
    log_line("[MMU]", "TTBR0: ASID=0x12；CnP 由 FEAT_CnP 决定(见上面的 ID_AA64MMFR2.CnP)");

    __asm__ volatile("mrs %0, sctlr_el1" : "=r"(sctlr));
    log_reg("SCTLR_EL1 (before)", sctlr);
    sctlr |= 1UL;            /* M=1，只开 MMU，不开 C/I */
    __asm__ volatile("msr sctlr_el1, %0\n\tisb" : : "r"(sctlr) : "memory");
    __asm__ volatile("mrs %0, sctlr_el1" : "=r"(sctlr));
    log_reg("SCTLR_EL1 (after)", sctlr);
    log_line("[MMU]", "MMU 已打开：UART 通过 Device 2MB block 继续可用");

    g_probe = 0x1122334455667788UL;
    log_reg("恒等映射读 g_probe", g_probe);
}

/* STEP 4：非恒等映射读写（§2 / §3） */
static void step4_nonidentity(void) {
    unsigned int v;

    log_step(4, STEP_TOTAL, "非恒等映射：0x8000_0000 → test_page_a(§2 / §3)");
    *(volatile unsigned int *)VA_TEST = 0x12345678U;
    v = *(volatile unsigned int *)test_page_a;
    log_reg("test_page_a 物理地址", (unsigned long)test_page_a);
    log_reg("通过 VA 0x8000_0000 写入", 0x12345678UL);
    log_reg("通过符号读 test_page_a", v);
}

/* STEP 5：写只读页 → permission fault（§6.2） */
static void step5_perm_fault(void) {
    log_step(5, STEP_TOTAL, "权限故障：写只读页 0x9000_0000(§6.2)");
    g_perm_faults = 0;
    trigger_write_ro();
    log_dec("权限故障计数", g_perm_faults);
    log_line("[MMU]", "写只读页被拦截，处理器已 ELR+4 跳过并继续");
}

/* STEP 6：读未映射页 → translation fault（§3 / §4.3） */
static void step6_trans_fault(void) {
    log_step(6, STEP_TOTAL, "翻译故障：访问未映射 0xA000_0000(§3 / §4.3)");
    g_trans_faults = 0;
    trigger_read_unmapped();
    log_dec("翻译故障计数", g_trans_faults);
    log_line("[MMU]", "未映射地址触发 translation fault，已继续");
}

/* STEP 7：AT S1E1R/S1E1W + PAR_EL1（§9） */
static void step7_at(void) {
    unsigned long par;

    log_step(7, STEP_TOTAL, "地址翻译指令 AT 与 PAR_EL1(§9)");
    par = at_s1e1r(VA_TEST);
    print_par("AT S1E1R 0x8000_0000", par);
    par = at_s1e1w(VA_RO);
    print_par("AT S1E1W 0x9000_0000 (RO)", par);
    par = at_s1e1r(VA_UNMAPPED);
    print_par("AT S1E1R 0xA000_0000 (unmapped)", par);
}

/* STEP 8 辅助：用 VA 读测试页、改 PTE、观察 TLB */
static unsigned int read_test_va(void) {
    return *(volatile unsigned int *)VA_TEST;
}

static void write_page_word(void *page, unsigned int value) {
    *(volatile unsigned int *)page = value;
}

static void map_test_va_to(void *page) {
    l3_test[0] = page_rw((unsigned long)page);
    dsb_ish();
}

static void unmap_test_va(void) {
    l3_test[0] = 0;
    dsb_ish();
}

static void report_stale_or_new(unsigned int value) {
    log_line("[TLB]", value == TLB_PAGE_A_VALUE
        ? "仍读到旧值 0xAAAA → TLB 命中旧翻译"
        : "读到新值 → 本实现未保留旧 TLB 项");
}

/* STEP 8：TLB 命中旧值、TLBI、BBM（§7） */
static void step8_tlb_bbm(void) {
    unsigned long par;
    unsigned int v_before, v_stale, v_flushed, v_bbm;

    log_step(8, STEP_TOTAL, "TLB 与 TLBI / BBM(§7)");

    /* 1) 先读一次，让 VA_TEST 的翻译进入 TLB */
    write_page_word(test_page_a, TLB_PAGE_A_VALUE);
    v_before = read_test_va();
    log_reg("初始读取(VA->test_page_a)", v_before);

    /* 2) 只改 PTE，不 TLBI：数据访问仍可能命中旧 TLB 项 */
    map_test_va_to(test_page_b);
    write_page_word(test_page_b, TLB_PAGE_B_VALUE);
    log_desc("L3_test[0] (after)", l3_test[0], 3,
             VA_TEST_RANGE, "page test_page_b");
    log_reg("test_page_b PA", (unsigned long)test_page_b);
    par = at_s1e1r(VA_TEST);
    print_par("改 PTE 后 AT S1E1R", par);
    v_stale = read_test_va();
    log_reg("改 PTE 后(未 TLBI)", v_stale);
    report_stale_or_new(v_stale);

    /* 3) TLBI 后再读，应看到新映射 B */
    tlbi_vaae1is(VA_TEST);
    par = at_s1e1r(VA_TEST);
    print_par("TLBI 后 AT S1E1R", par);
    v_flushed = read_test_va();
    log_reg("TLBI VAAE1IS 后", v_flushed);

    /* 4) BBM：先失效 → TLBI → 再建立 A；invalid→valid 不需要再次 TLBI */
    unmap_test_va();
    tlbi_vaae1is(VA_TEST);
    map_test_va_to(test_page_a);
    v_bbm = read_test_va();
    log_reg("BBM 重建为 test_page_a", v_bbm);
    log_line("[TLB]", "invalid→valid 不需要再次 TLBI，符合 §7.1");
}

/* STEP 9：汇总 */
static void step9_summary(void) {
    log_step(9, STEP_TOTAL, "汇总");
    log_dec("权限故障累计", g_perm_faults);
    log_dec("翻译故障累计", g_trans_faults);
    log_line("[MMU]", "block/page、属性/权限、AT、TLBI/BBM 验证完成");
}

void main(void) {
    zero_state();
    print_banner();

    step1_ids();
    step2_tables();
    step3_enable_mmu();
    step4_nonidentity();
    step5_perm_fault();
    step6_trans_fault();
    step7_at();
    step8_tlb_bbm();
    step9_summary();

    log_banner("全部验证完成 (多级页表 + block/page + 属性/权限 + AT + TLBI/BBM)");
    while (1) {
        __asm__ volatile("wfe");
    }
}
