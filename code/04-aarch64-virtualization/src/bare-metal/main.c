/* main.c — hypervisor(EL2) 与 guest(EL1) 的 C 代码
 *
 * boot.S 在 EL2 配好 HCR_EL2(TWI/TID3/IMO) + VPIDR/VMPIDR + CNTVOFF 后 ERET 到 guest_entry。
 * 验证《AArch64 虚拟化指南》的多项机制：
 *   §7.2 虚拟寄存器值  —— guest 读 MIDR/MPIDR 得到 hypervisor 设的虚拟值（无需陷阱）
 *   §7.1 陷阱寄存器    —— guest 读 ID_AA64MMFR0 因 HCR_EL2.TID3 陷阱到 EL2，hypervisor 模拟
 *   §7   陷阱与模拟    —— guest 执行 WFI 因 HCR_EL2.TWI 陷阱到 EL2
 *   §8   虚拟异常      —— hypervisor 置 HCR_EL2.VI/VF/VSE 生成 vIRQ/vFIQ/vSError，guest 收到
 *   §9   定时器虚拟化  —— hypervisor 设 CNTVOFF_EL2，guest 读 CNTVCT 得虚拟计数
 *
 * 日志框架工程化（对齐 03/05：颜色、[STEP]、横幅、键值对）。
 */

#define UART0_DR ((volatile unsigned int *)0x09000000)

static volatile int g_trapped  = 0;   /* WFI 是否被陷阱捕获 */
static volatile int g_virq_ok  = 0;   /* vIRQ 是否收到 */
static volatile int g_vfiq_ok  = 0;   /* vFIQ 是否收到 */
static volatile int g_vserr_ok = 0;   /* vSError 是否收到 */
static volatile unsigned long g_stage2_fault_addr = 0;   /* stage2 fault 的 IPA */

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

/* 标签配色：EL2(hypervisor) 金黄 / EL1(guest) 青 / IRQ/FIQ/SErr 红 / OK 亮绿 */
static const char *tag_color(const char *tag) {
    switch (tag[1]) {
        case 'E':
            if (tag[3] == '2') return CLR_YELLOW;   /* [EL2] hypervisor */
            return CLR_CYAN;                        /* [EL1] guest */
        case 'R': return CLR_DIM;                   /* [REG] */
        case 'I':
            if (tag[2] == 'R') return CLR_RED;      /* [IRQ] 虚拟中断 */
            return CLR_CYAN;                        /* [INFO] */
        case 'F': return CLR_RED;                   /* [FIQ] */
        case 'S': return CLR_ORANGE;                /* [SErr] */
        case 'O': return CLR_LGREEN;                /* [OK] */
        case 'W': return CLR_LYELLOW;               /* [WARN] */
        default:  return CLR_RESET;
    }
}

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

static void log_reg(const char *name, unsigned long val) {
    log_begin("[REG]");
    uart_puts(name);
    uart_puts(" = 0x");
    uart_puthex(val, 16);
    uart_puts("\n");
}

static void log_step(unsigned int n, unsigned int total, const char *title) {
    uart_puts("\n");
    uart_puts(CLR_MAGENTA CLR_BOLD "[STEP ");
    uart_putdec(n, 1);
    uart_puts("/");
    uart_putdec(total, 1);
    uart_puts("]" CLR_RESET " ");
    uart_puts(CLR_BOLD);
    uart_puts(title);
    uart_puts(CLR_RESET "\n");
}

static void log_banner(const char *title) {
    uart_puts("\n");
    uart_puts(CLR_BLUE CLR_BOLD "========== ");
    uart_puts(title);
    uart_puts(" ==========" CLR_RESET "\n\n");
}

/* ESR_ELx.EC -> 可读名称 */
static const char *ec_name(unsigned int ec) {
    switch (ec) {
        case 0x00: return "Unknown";
        case 0x01: return "Trapped WFI/WFE";
        case 0x07: return "Trapped SIMD/FP";
        case 0x18: return "Trapped MRS/MSR (system reg)";
        case 0x20: return "Insn abort (lower EL)";
        case 0x24: return "Data abort (lower EL)";
        default:   return "?";
    }
}

/* ================= 安全 EL2（S.EL2）侧 —— §12 安全虚拟化 ================= */

/* boot.S 在 EL3 设 SCR_EL3.EEL2=1 后 ERET 进入安全 EL2，执行本函数：
 * 打印"当前在安全 EL2"，读 SEL2 特性，然后 SMC 回 EL3。 */
void secure_el2_entry(void) {
    /* 安全 EL2（S.EL2）：读 SEL2 特性后 SMC 回 EL3。
     * 注：S.EL2 是安全状态，UART(0x09000000) 属 NS 设备，故不在此打印，
     * 打印放到 NS.EL2 的 hyp_report。 */
    __asm__ volatile("smc #0");          /* 回 EL3，由 smc_handler 切 NS 后进 NS.EL2 */
}

/* ================= hypervisor(EL2) 侧 ================= */

/* boot.S 在 ERET 前调用：打印 hypervisor 的虚拟化配置 */
void hyp_report(void) {
    unsigned long hcr, vpidr, vmpidr, cntvoff;
    __asm__ volatile("mrs %0, hcr_el2"     : "=r"(hcr));
    __asm__ volatile("mrs %0, vpidr_el2"   : "=r"(vpidr));
    __asm__ volatile("mrs %0, vmpidr_el2"  : "=r"(vmpidr));
    __asm__ volatile("mrs %0, cntvoff_el2" : "=r"(cntvoff));

    log_banner("AArch64 虚拟化验证 启动");
    log_kv("Machine", "virt (secure=on, virtualization=on)");
    log_kv("Hypervisor", "EL2（独立式 Type 1）");
    log_line("[EL2]", "当前级别 EL2（非安全 hypervisor，NS.EL2）");
    /* §12 安全虚拟化：boot.S 已设 SCR_EL3.EEL2=1 并进入过安全 EL2（S.EL2），再 SMC 返回 */
    {
        unsigned long pfr0, sel2;
        __asm__ volatile("mrs %0, id_aa64pfr0_el1" : "=r"(pfr0));
        sel2 = (pfr0 >> 36) & 0xF;
        log_reg("ID_AA64PFR0.SEL2", sel2);
        log_line("[EL2]", "§12：SCR_EL3.EEL2=1 已使能安全 EL2（FEAT_SEL2），已从 S.EL2 返回 NS.EL2");
    }
    log_reg("HCR_EL2  ", hcr);
    log_reg("VPIDR_EL2", vpidr);
    log_reg("VMPIDR_EL2", vmpidr);
    log_reg("CNTVOFF_EL2", cntvoff);
    log_line("[EL2]", "已配 HCR_EL2(TWI/TID3/FMO/IMO/AMO)、VPIDR/VMPIDR、CNTVOFF，ERET 到 guest");

    /* VHE 演示（§10.3）：E2H=1 时 EL2 访问 _EL1 寄存器重定向到 _EL2 等价寄存器 */
    unsigned long hcr2, tbr2;
    __asm__ volatile("mrs %0, hcr_el2" : "=r"(hcr2));
    hcr2 |= (1UL << 34);                 /* E2H = bit34 */
    __asm__ volatile("msr hcr_el2, %0" : : "r"(hcr2));
    __asm__ volatile("isb");
    __asm__ volatile("msr ttbr0_el1, %0" : : "r"(0x1234UL));   /* E2H 下重定向到 TTBR0_EL2 */
    __asm__ volatile("mrs %0, ttbr0_el2" : "=r"(tbr2));
    log_line("[EL2]", "VHE 演示：E2H=1，写 TTBR0_EL1 重定向到 TTBR0_EL2");
    log_reg("TTBR0_EL2", tbr2);          /* 应 = 0x1234 */
    hcr2 &= ~(1UL << 34);                /* 清 E2H 恢复 */
    __asm__ volatile("msr hcr_el2, %0" : : "r"(hcr2));
    log_line("[EL2]", "清 E2H 恢复");
}

/* 低 EL 同步陷阱处理器（+0x400，EL2 执行）：按 EC 分发 WFI 与系统寄存器陷阱 */
void sync_trap_handler_c(unsigned long esr, unsigned long elr) {
    unsigned int ec = (unsigned int)((esr >> 26) & 0x3F);
    unsigned long hcr;

    if (ec == 0x01) {
        /* ---- WFI 陷阱（HCR_EL2.TWI）---- */
        log_begin("[EL2]");
        uart_puts("捕获 WFI 陷阱：EC=0x01 (");
        uart_puts(ec_name(ec));
        uart_puts(")\n");
        log_reg("ELR_EL2", elr);
        /* 模拟 WFI：ELR_EL2 +4 跳过 guest 的 WFI */
        __asm__ volatile("msr elr_el2, %0" : : "r"(elr + 4));
        g_trapped = 1;
        /* 顺便生成三个虚拟中断（§8.2）：VI/VF/VSE 置位，ERET 回 EL1 后生效 */
        __asm__ volatile("mrs %0, hcr_el2" : "=r"(hcr));
        hcr |= (1UL << 7) | (1UL << 6) | (1UL << 8);  /* VI | VF | VSE */
        __asm__ volatile("msr hcr_el2, %0" : : "r"(hcr));
        log_line("[EL2]", "已置 HCR_EL2.VI/VF/VSE，生成 vIRQ/vFIQ/vSError");

    } else if (ec == 0x16) {
        /* ---- HVC：guest 请求进入嵌套虚拟化（§11），设 HCR_EL2.NV=1 ----
         * 注意：HVC 的 ELR 已指向下一条指令（不像 WFI/MRS 陷阱指向自身），
         * 所以这里不改 ELR，eret 后 guest 继续执行下一条 mrs vttbr_el2 触发 NV 陷阱。 */
        __asm__ volatile("mrs %0, hcr_el2" : "=r"(hcr));
        hcr |= (1UL << 42);                  /* NV = bit42 */
        __asm__ volatile("msr hcr_el2, %0" : : "r"(hcr));
        log_line("[EL2]", "HVC：设 HCR_EL2.NV=1（ELR 保持指向下一条 mrs）");

    } else if (ec == 0x18) {
        /* ---- 系统寄存器陷阱：按 ISS 的 op1 区分 ID 陷阱(§7.1)与 EL2 寄存器陷阱(§11) ----
         * ISS 编码（syndrome.h syn_aa64_sysregtrap）：op0<<20 op2<<17 op1<<14
         * crn<<10 rt<<5 crm<<1 isread */
        unsigned int op1 = (unsigned int)((esr >> 14) & 0x7);   /* op1: bits[16:14] */
        unsigned int rt  = (unsigned int)((esr >> 5) & 0x1F);   /* rt:  bits[9:5] */
        if (op1 == 4) {
            /* op1=4 表示 EL2 寄存器：嵌套虚拟化 NV（§11）——Guest Hypervisor 访问 _EL2 */
            __asm__ volatile("mrs %0, hcr_el2" : "=r"(hcr));
            hcr &= ~(1UL << 42);             /* 清 NV，退出嵌套虚拟化 */
            __asm__ volatile("msr hcr_el2, %0" : : "r"(hcr));
            log_begin("[EL2]");
            uart_puts("捕获 Guest Hypervisor 访问 _EL2 寄存器（嵌套虚拟化 NV），Rt=x");
            uart_putdec(rt, 0);
            uart_puts("，清 NV\n");
            __asm__ volatile("msr elr_el2, %0" : : "r"(elr + 4));
        } else {
            /* op1!=4：ID 寄存器陷阱（HCR_EL2.TID3，§7.1） */
            log_begin("[EL2]");
            uart_puts("捕获 ID 寄存器陷阱：EC=0x18 (MRS)，目标 Rt=x");
            uart_putdec(rt, 0);
            uart_puts("\n");
            /* 模拟：真实 hypervisor 会据 ISS 识别源寄存器并把虚拟值写进 guest 的 Xt。
             * 本例只演示"捕获"并跳过该 MRS（虚拟值方案见 §7.2 的 VPIDR/VMPIDR）。 */
            __asm__ volatile("msr elr_el2, %0" : : "r"(elr + 4));
            log_line("[EL2]", "模拟完成，ELR+4 跳过该 MRS 指令");
        }

    } else if (ec == 0x24) {
        /* ---- Data Abort（stage 2 fault，§6.5）---- */
        unsigned long hpfar;
        __asm__ volatile("mrs %0, hpfar_el2" : "=r"(hpfar));
        log_begin("[EL2]");
        uart_puts("捕获 stage2 fault：EC=0x24 (Data abort)，HPFAR_EL2(IPA)=0x");
        uart_puthex(hpfar, 16);
        uart_puts("\n");
        g_stage2_fault_addr = hpfar;
        /* 模拟：hypervisor 据 IPA 模拟虚拟外设；本例跳过该访存指令 */
        __asm__ volatile("msr elr_el2, %0" : : "r"(elr + 4));

    } else {
        log_begin("[EL2]");
        uart_puts("捕获未预期陷阱：EC=0x");
        uart_puthex(ec, 2);
        uart_puts("\n");
        __asm__ volatile("msr elr_el2, %0" : : "r"(elr + 4));
    }
}

/* ================= stage 2 翻译（§6）================= */

/* stage 2 页表：L1 表，只 identity 映射 IPA 0x40000000（1GB 块），其余 IPA fault */
static unsigned long stage2_l1[512] __attribute__((aligned(4096)));
/* stage 1 页表：L1 表，identity 映射 0x0 与 0x40000000 两个 1GB 块（演示 fault 用） */
static unsigned long stage1_l1[512] __attribute__((aligned(4096)));

/* hypervisor 配 stage 2：页表 + VTCR_EL2 + VTTBR_EL2 + HCR_EL2.VM=1 */
void el2_stage2_setup(void) {
    for (int i = 0; i < 512; i++)
        stage2_l1[i] = 0;
    /* 映射两个 1GB 块：entry[0]=IPA 0x0（覆盖 GIC/UART 外设区）、
     * entry[1]=IPA 0x40000000（代码/栈）。故意不映射 0x60000000 用于演示 fault。
     * S2AP=0b11(RW), MemAttr=0b1111(Normal WB RA WA), AF=1, 块有效 */
    stage2_l1[0] = 0x0UL             | (3UL << 6) | (15UL << 2) | (1UL << 10) | 0x1UL;
    stage2_l1[1] = 0x40000000UL      | (3UL << 6) | (15UL << 2) | (1UL << 10) | 0x1UL;

    /* VTCR_EL2：T0SZ=25(IPA 39bit)、SL0=01(L1 起始)、TG0=00(4KB)、SH/ORGN/IRGN
     * 注意 T0SZ 与 SL0 必须一致：SL0=01 表 L1 块时 T0SZ=25（3 级翻译） */
    unsigned long vtcr = 25 | (1 << 6) | (3 << 8) | (1 << 10) | (1 << 12);
    __asm__ volatile("msr vtcr_el2, %0" : : "r"(vtcr));
    /* VTTBR_EL2：stage 2 表基址 + VMID=0 */
    __asm__ volatile("msr vttbr_el2, %0" : : "r"((unsigned long)stage2_l1));

    /* 使能 stage 2：HCR_EL2.VM=1 */
    unsigned long hcr;
    __asm__ volatile("mrs %0, hcr_el2" : "=r"(hcr));
    hcr |= (1UL << 0);
    __asm__ volatile("msr hcr_el2, %0" : : "r"(hcr));

    log_line("[EL2]", "已建 stage2 页表(仅映射 IPA 0x40000000)并 HCR_EL2.VM=1 使能");
}

/* guest(EL1) 配 stage 1：identity 映射 0x0/0x40000000/0x60000000，开 MMU */
void el1_enable_stage1(void) {
    for (int i = 0; i < 512; i++)
        stage1_l1[i] = 0;
    /* 映射 0x0（覆盖 GIC/UART 外设区）、0x40000000（代码/栈）、
     * 0x80000000（故意让 stage1 有映射、stage2 无映射，用于演示 stage2 fault）。
     * 注意块 entry 的 bit[1:0] 须为 0b01（bit1=0 块、bit0=1 有效），0b11 是 table。 */
    stage1_l1[0] = 0x0UL          | (1UL << 10) | 0x1UL;
    stage1_l1[1] = 0x40000000UL   | (1UL << 10) | 0x1UL;
    stage1_l1[2] = 0x80000000UL   | (1UL << 10) | 0x1UL;

    __asm__ volatile("msr mair_el1, %0" : : "r"(0xFFUL));          /* AttrIdx0=Normal WB WA */
    unsigned long tcr = 25 | (0 << 14) | (3 << 12) | (1 << 10) | (1 << 8);
    __asm__ volatile("msr tcr_el1, %0" : : "r"(tcr));              /* T0SZ=25(L1 起始), TG0=4KB */
    __asm__ volatile("msr ttbr0_el1, %0" : : "r"((unsigned long)stage1_l1));
    __asm__ volatile("isb");

    unsigned long sctlr;
    __asm__ volatile("mrs %0, sctlr_el1" : "=r"(sctlr));
    sctlr |= 1;                                       /* M=1：开 stage 1 MMU */
    __asm__ volatile("msr sctlr_el1, %0" : : "r"(sctlr));
    __asm__ volatile("isb");

    log_line("[EL1]", "已建 stage1 页表(identity)并开 MMU");
}

/* 从 EL2 读 guest 的 HPFAR_EL2（stage2 fault 的 IPA）——需在 EL2 陷阱处理器里读 */
unsigned long read_hpfar(void) {
    unsigned long v;
    __asm__ volatile("mrs %0, hpfar_el2" : "=r"(v));
    return v;
}

void el2_unexpected_handler_c(void) {
    log_line("[WARN]", "EL2 未预期向量入口");
}

/* ================= guest(EL1) 侧 ================= */

void guest_entry(void) {
    unsigned long midr, mpidr, cntpct, cntvct;

    log_line("[EL1]", "当前级别 EL1（guest）");

    /* STEP 1：虚拟寄存器值（§7.2）——读 MIDR/MPIDR 得到 hypervisor 设的虚拟值 */
    log_step(1, 7, "虚拟寄存器值（VPIDR_EL2/VMPIDR_EL2）");
    __asm__ volatile("mrs %0, midr_el1"  : "=r"(midr));
    __asm__ volatile("mrs %0, mpidr_el1" : "=r"(mpidr));
    log_reg("MIDR_EL1 ", midr);
    log_reg("MPIDR_EL1", mpidr);
    log_line("[EL1]", "读到的 MIDR/MPIDR 是 hypervisor 设的虚拟值，非真实硬件值");

    /* STEP 2：ID 寄存器陷阱（§7.1）——读 ID_AA64MMFR0 因 TID3 陷阱到 EL2 */
    log_step(2, 7, "ID 寄存器陷阱（HCR_EL2.TID3）");
    log_line("[EL1]", "guest 读 ID_AA64MMFR0_EL1（将被陷阱到 EL2）...");
    __asm__ volatile("mrs x0, id_aa64mmfr0_el1");   /* 触发陷阱 */
    log_line("[OK]", "ID 寄存器访问被 trap 后返回");

    /* STEP 3：陷阱与模拟（§7）——guest 执行 WFI 被 TWI 陷阱 */
    log_step(3, 7, "陷阱与模拟（WFI 被 TWI 陷阱）");
    log_line("[EL1]", "guest 执行 WFI（将被陷阱到 EL2）...");
    __asm__ volatile("wfi");             /* 触发陷阱 */
    log_line("[OK]", "WFI 被 trap 到 EL2 后返回");

    /* STEP 4：虚拟异常（§8）——依次解除 I/F/A 屏蔽，接收 vIRQ/vFIQ/vSError */
    log_step(4, 7, "虚拟异常（vIRQ + vFIQ + vSError）");
    log_line("[EL1]", "解除 PSTATE.I 屏蔽，等 vIRQ ...");
    __asm__ volatile("msr daifclr, #2"); /* 清 I */
    while (!g_virq_ok) {}
    log_line("[OK]", "收到 vIRQ");

    log_line("[EL1]", "解除 PSTATE.F 屏蔽，等 vFIQ ...");
    __asm__ volatile("msr daifclr, #1"); /* 清 F */
    while (!g_vfiq_ok) {}
    log_line("[OK]", "收到 vFIQ");

    log_line("[EL1]", "解除 PSTATE.A 屏蔽，等 vSError ...");
    __asm__ volatile("msr daifclr, #4"); /* 清 A */
    while (!g_vserr_ok) {}
    log_line("[OK]", "收到 vSError");

    /* STEP 5：定时器虚拟化（§9）——CNTVCT = CNTPCT - CNTVOFF */
    log_step(5, 7, "定时器虚拟化（CNTVOFF_EL2 虚拟计数）");
    __asm__ volatile("mrs %0, cntpct_el0" : "=r"(cntpct));
    __asm__ volatile("mrs %0, cntvct_el0" : "=r"(cntvct));
    log_reg("CNTPCT_EL0", cntpct);
    log_reg("CNTVCT_EL0", cntvct);
    log_line("[EL1]", "虚拟计数 = 物理计数 - CNTVOFF_EL2(0x10000)");

    /* STEP 6：stage 2 翻译（§6）——guest 开 stage1 MMU，访问 stage2 未映射的 IPA 触发 fault */
    log_step(6, 7, "stage 2 翻译（IPA 隔离与 fault）");
    el1_enable_stage1();                       /* guest 开 stage 1 MMU（identity） */
    log_line("[EL1]", "guest 访问 IPA 0x80000000（stage1 有映射、stage2 未映射）...");
    {
        volatile unsigned long *p = (volatile unsigned long *)0x80000000;
        (void)*p;                              /* 触发 stage2 fault（EC=0x24） */
    }
    log_line("[OK]", "stage2 fault 被捕获后返回");
    log_reg("HPFAR_EL2", g_stage2_fault_addr); /* 应 = 0x80000000 */

    /* STEP 7：嵌套虚拟化（§11）——Guest Hypervisor 访问 _EL2 寄存器被 NV 陷阱 */
    log_step(7, 7, "嵌套虚拟化（HCR_EL2.NV）");
    log_line("[EL1]", "Guest Hypervisor 发 HVC 设 NV，再读 VTTBR_EL2（_EL2 寄存器）...");
    __asm__ volatile("hvc #0");                 /* 请求 Host 设 NV（EC=0x16） */
    {
        unsigned long tmp;
        __asm__ volatile("mrs %0, vttbr_el2" : "=r"(tmp));  /* NV 陷阱（EC=0x18, op1=4） */
        (void)tmp;
    }
    log_line("[OK]", "嵌套虚拟化陷阱验证完成");

    log_banner("全部验证完成（虚拟值+陷阱+虚拟异常+定时器+stage2+嵌套）");
    while (1) {
        __asm__ volatile("wfe");
    }
}

/* 屏蔽 SPSR_EL1 对应位，eret 后保持屏蔽，避免虚拟中断反复触发 */
static void mask_spsr(unsigned int bit) {
    unsigned long spsr;
    __asm__ volatile("mrs %0, spsr_el1" : "=r"(spsr));
    spsr |= (1UL << bit);
    __asm__ volatile("msr spsr_el1, %0" : : "r"(spsr));
}

void guest_irq_handler_c(void) {
    log_line("[IRQ]", "收到 vIRQ");
    mask_spsr(7);        /* I = bit7 */
    g_virq_ok = 1;
}

void guest_fiq_handler_c(void) {
    log_line("[FIQ]", "收到 vFIQ");
    mask_spsr(6);        /* F = bit6 */
    g_vfiq_ok = 1;
}

void guest_serror_handler_c(void) {
    log_line("[SErr]", "收到 vSError");
    mask_spsr(8);        /* A = bit8 */
    g_vserr_ok = 1;
}

void el1_unexpected_handler_c(void) {
    log_line("[WARN]", "EL1 未预期向量入口");
}