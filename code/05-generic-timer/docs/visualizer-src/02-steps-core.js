
S({ph:0, hw:true, code:"— RESET —", loc:"QEMU 复位", desc:"QEMU virt（secure=on, virtualization=on, gic-version=2, -cpu cortex-a53, -device sbsa-gwdt）上电：复位进入 EL3（Secure 世界）。之后全程在 EL3 跑，依次验证系统计数器、CVAL/TVAL、物理/虚拟定时器中断、外部 MMIO 定时器与事件流。", w:{el:3, mode:"EL3h", daif:15, secure:true, scr_el3:0, vbar_el3:null, cntfrq:null, cntpct:null, cntvct:null, cntvoff:0, cntps_ctl:0, cntps_cval:null, cntps_tval:null, cntp_ctl:0, cntp_cval:null, cntp_tval:null, cntv_ctl:0, cntv_cval:null, cntv_tval:null, cntkctl:0, gicc_ctlr:0, gicc_pmr:0, gic_en27:0, gic_en29:0, gic_en30:0, gic_en42:0, gwdt_wcs:0, gwdt_wor:0, gwdt_iidr:null, wd_hits:0, evt_wakes:0, wfe_mode:0, wfe_delta:0, irq_count:0, active:null, done:0}});
S({ph:0, code:"ldr x19, =vector_table; msr vbar_el3, x19", loc:"boot.S:17-18 _start", desc:"装 EL3 向量表：VBAR_EL3 = 0x40000800。本例所有 FIQ（Group0）都在 EL3 处理，命中当前 EL + SP_ELx 的 FIQ 槽 +0x300。", w:{x19:0x40000800, vbar_el3:0x40000800}});
S({ph:0, code:"ldr x2, =_stack_top; mov sp, x2", loc:"boot.S:21-22", desc:"设置 EL3 栈：SP_EL3 = _stack_top = 0x40012b00（链接脚本在镜像末尾 + 0x10000 的 64KB 栈顶）。EL3 恒用 SP_EL3，所以这里的 sp 就是 SP_EL3。", w:{x2:0x40012b00, sp:0x40012b00, spEl3:0x40012b00}});
S({ph:0, code:"ldr x2, =62500000; msr cntfrq_el0, x2", loc:"boot.S:24-27（§2.1）", desc:"CNTFRQ_EL0 不是硬件自动填的：固件在最高 EL（这里 EL3）写入系统计数频率。QEMU virt 默认 62.5MHz。", w:{x2:62500000, cntfrq:62500000}});
S({ph:0, code:"mov x2, #((1<<11)|(1<<10)|(1<<3)|(1<<2)|(1<<1)); msr scr_el3, x2", loc:"boot.S:29-36", desc:"SCR_EL3 = 0xC0E：ST(bit11)=1（S.EL1 可访问 CNTPS）、RW(bit10)=1（EL1 为 AArch64）、EA/FIQ/IRQ(bit3/2/1)=1（SError/FIQ/IRQ 路由到 EL3）。定时器 FIQ 能进 EL3 就靠这里的 FIQ=1。", w:{x2:0xC0E, scr_el3:0xC0E}});
S({ph:0, code:"bl main", loc:"boot.S:38", desc:"跳 C 入口 main。后续横幅、STEP 标题与寄存器打印都在 main 里。", logs:[
  L.blank(), L.banner("========== Arm 通用定时器验证 启动 =========="), L.blank(),
  L.kv("CPU:", "cortex-a53"),
  L.kv("Machine:", "virt (secure=on, virtualization=on, gic-version=2)"),
  L.kv("Timers:", "CNTPS(CVAL) + CNTP(TVAL) + CNTV(虚拟) + GWDT(外部)")
]});
S({ph:0, code:"bl log_step(1, 7)", loc:"main.c step1_boot", desc:"进入 STEP 1：引导阶段——设频率、读 ID 寄存器判断定时器是否存在、初始化 GIC。", logs:[L.blank(), L.step(1,7,"引导（EL3 设频率 + ID 检测 + GIC 初始化）")]});
S({ph:0, code:"mrs x0, cntfrq_el0", loc:"main.c step1_boot", desc:"读回 CNTFRQ_EL0 并打印，确认 boot.S 写入的 62.5MHz。", w:{x0:62500000}, logs:[L.ln("[REG]","CNTFRQ_EL0 = 0x0000000003b9aca0")]});
S({ph:0, code:"mrs x0, id_aa64pfr0_el1", loc:"main.c step1_boot", desc:"读 ID_AA64PFR0_EL1 判断实现了哪些异常级别：EL0~EL3 各占 4 bit，非 0 表示已实现（2=AArch64）。EL3 存在才有 CNTPS，EL2 存在才能写 CNTVOFF_EL2。", w:{x0:0x2222, pfr0:0x2222}, logs:[
  L.ln("[REG]","ID_AA64PFR0_EL1 = 0x0000000000002222"),
  L.ln("[INFO]","EL3=2 EL2=2 EL1=2 EL0=2（字段非0即已实现：EL3!=0 -> CNTPS；EL2!=0 -> CNTVOFF_EL2 可写）")
]});
S({ph:0, code:"gic_init()", loc:"main.c gic_init", desc:"初始化 GICv2：GICC_CTLR 置 EnableGrp0 + FIQEn(bit3)=1；使能 PPI 27/29/30 与 SPI 42（GWDT 用第二组 ISENABLER）；GICC_PMR=0xFF 放行所有优先级。", w:{gicc_ctlr:0x9, gicc_pmr:0xff, gic_en27:1, gic_en29:1, gic_en30:1, gic_en42:1}, logs:[L.ln("[INFO]","GIC 已配置（INTID 27/29/30/42 -> Group0/FIQ，路由到 EL3）")]});

S({ph:1, code:"bl log_step(2, 7)", loc:"main.c step2_system_counter", desc:"STEP 2：系统计数器与频率。", logs:[L.blank(), L.step(2,7,"系统计数器与频率（CNTPCT / CNTVCT）")]});
S({ph:1, code:"mrs x0, cntpct_el0", loc:"main.c read_cntpct", desc:"第一次读物理计数器（读前插 ISB 约束推测性读）。", w:{cntpct:0x3442b, x0:0x3442b}});
S({ph:1, code:"mrs x1, cntpct_el0", loc:"main.c read_cntpct", desc:"第二次读物理计数器：与第一次差 0x197=407 tick。频率是计数到时间的换算系数：1 tick = 1/62.5MHz = 16ns，所以 407 tick ≈ 6.5µs（两次读之间流逝的时间）。", w:{cntpct:0x345c2, x1:0x345c2}});
S({ph:1, code:"mrs x2, cntvct_el0", loc:"main.c read_cntvct", desc:"读虚拟计数器。此时 CNTVOFF_EL2=0，同一时刻虚拟计数与物理计数相等；它比刚读的 CNTPCT（0x3442b）大 0x183=387 tick ≈ 6.2µs，只是因为它读得更晚。", w:{cntvct:0x345ae, x2:0x345ae}});
S({ph:1, code:"bl log_reg/ log_line", loc:"main.c step2", desc:"打印计数与差值。虚拟计数比物理计数略大，是两条读指令先后执行、计数仍在走；两者无偏移。", logs:[
  L.ln("[REG]","CNTPCT_EL0 = 0x000000000003442b"),
  L.ln("[REG]","CNTVCT_EL0 = 0x00000000000345ae"),
  L.ln("[REG]","差值(p1-p0) = 0x0000000000000197"),
  L.ln("[INFO]","两次 CNTPCT 读数为非零差值（计数器在递增）"),
  L.ln("[INFO]","CNTVOFF_EL2=0 时 CNTVCT ≈ CNTPCT（虚拟计数=物理计数）")
]});

S({ph:2, code:"bl log_step(3, 7)", loc:"main.c step3_cval_tval", desc:"STEP 3：CVAL vs TVAL——同一个定时器的两种配置方式。", logs:[L.blank(), L.step(3,7,"CVAL vs TVAL（TVAL 写值内部填 CVAL）")]});
S({ph:2, code:"msr cntp_tval_el0, #100000", loc:"main.c step3", desc:"向 CNTP_TVAL_EL0 写 100000：表示“再过 100000 tick 触发”。硬件内部会读取当前计数并填充 CVAL。", w:{cntp_tval:100000, x0:100000}, logs:[L.ln("[INFO]","写 CNTP_TVAL_EL0 = 100000")]});
S({ph:2, code:"mrs x0, cntp_cval_el0", loc:"main.c step3", desc:"读回 CNTP_CVAL_EL0：硬件把它填成“写 TVAL 时的计数 + 100000”，比写前计数略大一点点（指令执行期间时间仍在流逝）。", w:{cntp_cval:0x5854d, x0:0x5854d}, logs:[L.ln("[REG]","CNTPCT_EL0(写前计数) = 0x000000000003fd0e"),L.ln("[REG]","CNTP_CVAL_EL0 = 0x000000000005854d")]});
S({ph:2, code:"mrs x1, cntp_tval_el0", loc:"main.c step3", desc:"读回 TVAL：它报告 CVAL − 当前计数，随计数递增而递减，所以读回值小于 100000。触发后它继续减到负数，是有符号的。", w:{cntp_tval:0x18487, x1:0x18487}, logs:[
  L.ln("[REG]","CNTP_TVAL_EL0 = 0x0000000000018487"),
  L.ln("[REG]","CVAL-CNTPCT_EL0 = 0x000000000001883f"),
  L.ln("[INFO]","CVAL≈计数+100000；读回 TVAL 递减（有符号，触发后转负）")
]});
S({ph:2, code:"msr cntp_ctl_el0, xzr", loc:"main.c step3", desc:"先关掉 CNTP，避免在 STEP 4 之前误触发。", w:{cntp_ctl:0}});

