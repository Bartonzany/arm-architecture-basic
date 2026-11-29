
S({ph:3, pc:0x40003550, code:'bl log_line("[EL1]", "当前级别 EL1（guest）")', loc:"main.c:381 guest_entry", desc:"guest(EL1) 开始执行：现在所有内存访问都过 stage2，WFI/ID 寄存器访问都会陷阱回 EL2。", to:{pc:0x40003560}, w:{x30:0x40003560}, logs:[L.ln("[EL1]","当前级别 EL1（guest）")]});
S({ph:3, pc:0x40003560, code:'bl log_step(1, 7)', loc:"main.c:384", desc:"STEP 1：虚拟寄存器值（§7.2）。", to:{pc:0x40003564}, w:{x30:0x40003564}, logs:[L.blank(), L.step(1,7,"虚拟寄存器值（VPIDR_EL2/VMPIDR_EL2）")]});
S({ph:3, pc:A.midr, code:"mrs x1, midr_el1", loc:"main.c:385", desc:"读 MIDR_EL1——不触发任何陷阱！HCR_EL2.TID3 只陷阱 ID group3（ID_AA64*），MIDR/MPIDR 走 VPIDR/VMPIDR 虚拟值通道：硬件自动返回 hypervisor 预设的假身份，零开销（§7.2）。", w:{x1:0x411FD073, midr_el1:0x411FD073}});
S({ph:3, pc:A.mpidr, code:"mrs x7, mpidr_el1", loc:"main.c:386", desc:"读 MPIDR_EL1 同样无陷阱：返回 VMPIDR_EL2 的虚拟值 0xC0A80001。", w:{x7:0xC0A80001, mpidr_el1:0xC0A80001}});
S({ph:3, pc:0x40003574, code:"bl log_reg(MIDR) ; bl log_reg(MPIDR)", loc:"main.c:387-388", desc:"打印读到的两个“虚拟身份”。", to:{pc:0x40003594}, w:{x30:0x40003594}, logs:[
  L.ln("[REG]","MIDR_EL1  = 0x00000000411fd073"),
  L.ln("[REG]","MPIDR_EL1 = 0x00000000c0a80001")
]});
S({ph:3, pc:0x40003594, code:'bl log_line("读到的是虚拟值")', loc:"main.c:389", desc:"guest 看到的处理器身份完全由 hypervisor 编造——这就是“虚拟化透明性”。", to:{pc:0x400035A4}, w:{x30:0x400035A4}, logs:[L.ln("[EL1]","读到的 MIDR/MPIDR 是 hypervisor 设的虚拟值，非真实硬件值")]});

S({ph:4, pc:0x400035A4, code:'bl log_step(2, 7)', loc:"main.c:392", desc:"STEP 2：ID 寄存器陷阱（§7.1）。", to:{pc:0x400035B4}, w:{x30:0x400035B4}, logs:[L.blank(), L.step(2,7,"ID 寄存器陷阱（HCR_EL2.TID3）")]});
S({ph:4, pc:0x400035B4, code:'bl log_line("将被陷阱到 EL2")', loc:"main.c:393", desc:"预告：下一次读 ID 寄存器将被捕获。", to:{pc:0x400035B8}, w:{x30:0x400035B8}, logs:[L.ln("[EL1]","guest 读 ID_AA64MMFR0_EL1（将被陷阱到 EL2）...")]});
S({ph:4, pc:A.idmmfr0, code:"mrs x0, id_aa64mmfr0_el1", loc:"main.c:394", desc:"读 ID_AA64MMFR0_EL1。HCR_EL2.TID3=1：ID group3 寄存器（ID_AA64*）访问被陷阱到 EL2，hypervisor 可返回伪造值。", to:{pc:A.idmmfr0}, ev:{kind:"trigger", cause:"MRS id_aa64mmfr0_el1（TID3 陷阱）"}});
S({ph:4, pc:A.idmmfr0, hw:true, code:"【硬件】陷阱入口：EL1 → EL2", loc:"CPU 自动", desc:"硬件自动：PSTATE → SPSR_EL2（0x600003C5：EL1h、DAIF 全屏蔽、NZCV=0x6）；ELR_EL2 ← 0x400035B8——指向触发指令本身（MRS 陷阱不像 HVC 指向下一条）；ESR_EL2 ← 0x6230000F：EC=0x18（MRS/MSR 陷阱）、IL=1、ISS=0x300000F（Op0=3, Op1=0, CRn=0, CRm=7, Op2=0, Rt=X0, 读）；查 VBAR_EL2+0x400（低 EL、AArch64、同步）。", w:{spsr_el2:0x600003C5, elr_el2:0x400035B8, esr_el2:0x6230000F}, to:{pc:A.syncSlot, el:2, mode:"EL2h", daif:15, sp:0x40018000}, ev:{kind:"exc", from:1, to:2, level:2, vec:0x400, cause:"ID 寄存器陷阱（TID3）"}});
S({ph:4, pc:A.syncSlot, code:"b sync_trap_handler", loc:"vector_table.S:77 (+0x400)", desc:"EL2 向量表 +0x400 槽：所有从 guest 来的同步陷阱都进这里。", to:{pc:A.syncH}});
S({ph:4, pc:A.syncH, code:"save_all（12 × stp/str）", loc:"vector_table.S:148 save_all", desc:"保存 guest 的 x0–x30 到 EL2 栈：SP_EL2 0x40018000 → 0x40017F40（-192 字节）。", to:{sp:A.frame}});
S({ph:4, pc:0x4000282C, code:"mrs x0, esr_el2; mrs x1, elr_el2", loc:"vector_table.S:149-150", desc:"把异常原因与触发地址交给参数寄存器。", w:{x0:0x6230000F, x1:0x400035B8}});
S({ph:4, pc:0x40002834, code:"bl sync_trap_handler_c(esr, elr)", loc:"vector_table.S:151 → main.c:228", desc:"C 分发器按 EC 处理：EC=0x18（MRS 陷阱）。真实 hypervisor 会解析 ISS 识别源寄存器、把伪造值写进 guest 的 X0；本例演示“捕获”并 ELR+4 跳过该 MRS（虚拟值方案见 §7.2 的 VPIDR/VMPIDR）。", to:{pc:0x40002838}, w:{x30:0x40002838, elr_el2:0x400035BC}, logs:[
  L.ln("[EL2]","捕获 ID 寄存器陷阱：EC=0x18 (MRS)，目标 Rt=x0"),
  L.ln("[EL2]","模拟完成，ELR+4 跳过该 MRS 指令")
]});
S({ph:4, pc:0x40002838, code:"restore_all（11 × ldp/ldr）+ eret", loc:"vector_table.S:152-153", desc:"恢复 guest 现场，ERET 回 EL1：PC ← ELR_EL2=0x400035BC（跳过了 MRS）。", to:{pc:0x400035BC, el:1, mode:"EL1h", daif:15, sp:0x40018000}, ev:{kind:"eret", from:2, to:1, cause:"ERET（模拟完成返回 guest）"}});
S({ph:4, pc:0x400035D0, code:'bl log_line("[OK]", "trap 后返回")', loc:"main.c:395", desc:"guest 恢复执行——它并不知道中间去过一趟 EL2。", to:{pc:0x400035E0}, w:{x30:0x400035E0}, logs:[L.ln("[OK]","ID 寄存器访问被 trap 后返回")]});

S({ph:5, pc:0x400035E0, code:'bl log_step(3, 7)', loc:"main.c:398", desc:"STEP 3：陷阱与模拟（WFI）。", to:{pc:0x400035F0}, w:{x30:0x400035F0}, logs:[L.blank(), L.step(3,7,"陷阱与模拟（WFI 被 TWI 陷阱）")]});
S({ph:5, pc:0x400035F0, code:'bl log_line("将被陷阱到 EL2")', loc:"main.c:399", desc:"预告：WFI 将被捕获。", to:{pc:0x400035F4}, w:{x30:0x400035F4}, logs:[L.ln("[EL1]","guest 执行 WFI（将被陷阱到 EL2）...")]});
S({ph:5, pc:A.wfi, code:"wfi", loc:"main.c:400", desc:"WFI（等待中断，通常让核进入低功耗）。HCR_EL2.TWI=1：直接执行会关掉整个物理核，hypervisor 不允许——陷阱到 EL2 由软件模拟。", to:{pc:A.wfi}, ev:{kind:"trigger", cause:"WFI（TWI 陷阱）"}});
S({ph:5, pc:A.wfi, hw:true, code:"【硬件】陷阱入口：EL1 → EL2", loc:"CPU 自动", desc:"SPSR_EL2 ← 0x600003C5；ELR_EL2 ← 0x400035F4（指向 WFI 指令本身，模拟后需 +4 跳过）；ESR_EL2 ← 0x07E00000：EC=0x01（Trapped WFI/WFE）、IL=1、ISS 的 TI[3:0]=0（WFI）。查 VBAR_EL2+0x400。", w:{spsr_el2:0x600003C5, elr_el2:0x400035F4, esr_el2:0x07E00000}, to:{pc:A.syncSlot, el:2, mode:"EL2h", daif:15, sp:0x40018000}, ev:{kind:"exc", from:1, to:2, level:2, vec:0x400, cause:"WFI 陷阱（TWI）"}});
S({ph:5, pc:A.syncSlot, code:"b sync_trap_handler", loc:"vector_table.S:77 (+0x400)", desc:"同一个 +0x400 槽：hypervisor 不区分入口，用 EC 分发。", to:{pc:A.syncH}});
S({ph:5, pc:A.syncH, code:"save_all", loc:"vector_table.S:148", desc:"保存 guest 现场。", to:{sp:A.frame}});
S({ph:5, pc:0x4000282C, code:"mrs x0, esr_el2; mrs x1, elr_el2", loc:"vector_table.S:149-150", desc:"取异常原因与地址。", w:{x0:0x07E00000, x1:0x400035F4}});
S({ph:5, pc:0x40002834, code:"bl sync_trap_handler_c(esr, elr)", loc:"vector_table.S:151 → main.c:232-246", desc:"EC=0x01：WFI 陷阱。① ELR_EL2+4 跳过 guest 的 WFI（模拟“等完了”）；② 顺手置 HCR_EL2.VI/VF/VSE（bit7/6/8）——三个虚拟中断挂起，ERET 回 EL1 后即可送达（§8 演示的准备）。HCR_EL2: 0x80042039 → 0x800421F9。", to:{pc:0x40002838}, w:{x30:0x40002838, elr_el2:0x400035F8, g_trapped:1, hcr_el2:0x800421F9}, logs:[
  L.ln("[EL2]","捕获 WFI 陷阱：EC=0x01 (Trapped WFI/WFE)"),
  L.ln("[REG]","ELR_EL2 = 0x00000000400035f4"),
  L.ln("[EL2]","已置 HCR_EL2.VI/VF/VSE，生成 vIRQ/vFIQ/vSError")
]});
S({ph:5, pc:0x40002838, code:"restore_all + eret", loc:"vector_table.S:152-153", desc:"返回 guest：PC ← 0x400035F8（跳过 WFI），PSTATE 恢复 EL1h。虚拟中断已挂起但 guest 的 DAIF 全屏蔽，暂不送达。", to:{pc:0x400035F8, el:1, mode:"EL1h", daif:15, sp:0x40018000}, ev:{kind:"eret", from:2, to:1, cause:"ERET（WFI 模拟完成）"}});

S({ph:6, pc:0x40003614, code:'bl log_step(4, 7)', loc:"main.c:404", desc:"STEP 4：虚拟异常（§8）。", to:{pc:0x40003624}, w:{x30:0x40003624}, logs:[L.blank(), L.step(4,7,"虚拟异常（vIRQ + vFIQ + vSError）")]});
S({ph:6, pc:0x40003624, code:'bl log_line("解除 I 屏蔽")', loc:"main.c:405", desc:"guest 主动解除 IRQ 屏蔽。", to:{pc:0x40003628}, w:{x30:0x40003628}, logs:[L.ln("[EL1]","解除 PSTATE.I 屏蔽，等 vIRQ ...")]});
S({ph:6, pc:A.diClr, code:"msr daifclr, #2", loc:"main.c:406", desc:"PSTATE.I ← 0（DAIF=1111 → 1101）。VI=1 挂起的 vIRQ 立刻变为可送达。", w:{daif:13}});
S({ph:6, pc:0x4000362C, hw:true, code:"【硬件】vIRQ 注入到达：EL1 → EL1（+0x280）", loc:"HCR_EL2.VI + 路由", desc:"虚拟中断注入（§8.2）：HCR_EL2.VI=1 相当于 GIC 拉起一条虚拟 IRQ 线；FMO/IMO=1 使它以 vIRQ 身份送往 EL1 自身。异常发生在 EL1，所以走“当前 EL + SP_ELx”组的 +0x280 槽——注意：PSTATE 保存到 SPSR_EL1（不是 SPSR_EL2，那是从低 EL 陷入 EL2 时才用的）；ELR_EL1 ← 0x4000362C（被打断处）；入口自动屏蔽 DAIF。", w:{spsr_el1:0x60000345, elr_el1:0x4000362C}, to:{pc:A.irqSlot, el:1, mode:"EL1h", daif:15, sp:0x40018000}, ev:{kind:"exc", from:1, to:1, level:1, vec:0x280, cause:"vIRQ（HCR_EL2.VI=1）"}});
S({ph:6, pc:A.irqSlot, code:"b guest_irq_handler", loc:"vector_table.S:100 (+0x280)", desc:"guest 向量表 +0x280（当前 EL + SP_ELx，IRQ 槽）。", to:{pc:A.irqH}});
S({ph:6, pc:A.irqH, code:"save_all", loc:"vector_table.S:157", desc:"保存现场到 SP_EL1：0x40018000 → 0x40017F40。", to:{sp:A.frame}});
S({ph:6, pc:0x40002894, code:"bl guest_irq_handler_c", loc:"vector_table.S:158 → main.c:464", desc:"guest 的 vIRQ 处理：打印收到 vIRQ，并把 SPSR_EL1 的 I 位重新置 1（0x60000345 → 0x600003C5），防止 ERET 回去后 vIRQ 又立即重入；置 g_virq_ok=1 让主循环退出。", to:{pc:0x40002898}, w:{x30:0x40002898, g_virq_ok:1, spsr_el1:0x600003C5}, logs:[L.ln("[IRQ]","收到 vIRQ")]});
S({ph:6, pc:0x40002898, code:"restore_all + eret", loc:"vector_table.S:159-160", desc:"返回被打断的 guest 代码：PC ← 0x4000362C，DAIF 恢复为全屏蔽（I 位来自被 handler 改过的 SPSR_EL1）。", to:{pc:0x4000362C, el:1, mode:"EL1h", daif:15, sp:0x40018000}, ev:{kind:"eret", from:1, to:1, cause:"ERET（vIRQ 处理完）"}});
S({ph:6, pc:0x40003638, code:"循环检测 g_virq_ok=1，退出等待", loc:"main.c:407", desc:"忙等循环读到 g_virq_ok=1，跳出。", w:{x0:1}, to:{pc:0x4000364C}});
S({ph:6, pc:0x4000364C, code:'bl log_line("[OK]", "收到 vIRQ")', loc:"main.c:408", desc:"vIRQ 往返完成。", to:{pc:0x4000355C}, w:{x30:0x4000355C}, logs:[L.ln("[OK]","收到 vIRQ")]});

S({ph:6, pc:0x4000355C, code:'bl log_line("解除 F 屏蔽")', loc:"main.c:410", desc:"解除 FIQ 屏蔽，等 vFIQ。", to:{pc:0x40003660}, w:{x30:0x40003660}, logs:[L.ln("[EL1]","解除 PSTATE.F 屏蔽，等 vFIQ ...")]});
S({ph:6, pc:A.dfClr, code:"msr daifclr, #1", loc:"main.c:411", desc:"PSTATE.F ← 0（DAIF=1111 → 1110）。VF=1 挂起的 vFIQ 立刻送达。", w:{daif:14}});
S({ph:6, pc:0x40003664, hw:true, code:"【硬件】vFIQ 注入到达：EL1 → EL1（+0x300）", loc:"HCR_EL2.VF + 路由", desc:"vFIQ 走“当前 EL + SP_ELx”组的 +0x300 槽（FIQ）。SPSR_EL1 ← 0x60000385（EL1h、DAIF=1110：F 已开、I 仍屏蔽）；ELR_EL1 ← 0x40003664。", w:{spsr_el1:0x60000385, elr_el1:0x40003664}, to:{pc:A.fiqSlot, el:1, mode:"EL1h", daif:15, sp:0x40018000}, ev:{kind:"exc", from:1, to:1, level:1, vec:0x300, cause:"vFIQ（HCR_EL2.VF=1）"}});
S({ph:6, pc:A.fiqSlot, code:"b guest_fiq_handler", loc:"vector_table.S:101 (+0x300)", desc:"+0x300 槽。", to:{pc:A.fiqH}});
S({ph:6, pc:A.fiqH, code:"save_all", loc:"vector_table.S:164", desc:"保存现场。", to:{sp:A.frame}});
S({ph:6, pc:0x400028F4, code:"bl guest_fiq_handler_c", loc:"vector_table.S:165 → main.c:470", desc:"处理 vFIQ：SPSR_EL1.F 位重新置 1（0x385 → 0x3C5），置 g_vfiq_ok。", to:{pc:0x400028F8}, w:{x30:0x400028F8, g_vfiq_ok:1, spsr_el1:0x600003C5}, logs:[L.ln("[FIQ]","收到 vFIQ")]});
S({ph:6, pc:0x400028F8, code:"restore_all + eret", loc:"vector_table.S:166-167", desc:"返回 guest。", to:{pc:0x40003664, el:1, mode:"EL1h", daif:15, sp:0x40018000}, ev:{kind:"eret", from:1, to:1, cause:"ERET（vFIQ 处理完）"}});
S({ph:6, pc:0x40003668, code:"循环检测 g_vfiq_ok=1，退出等待", loc:"main.c:412", desc:"忙等退出。", w:{x0:1}, to:{pc:0x4000367C}});
S({ph:6, pc:0x4000367C, code:'bl log_line("[OK]", "收到 vFIQ")', loc:"main.c:413", desc:"vFIQ 往返完成。", to:{pc:0x4000368C}, w:{x30:0x4000368C}, logs:[L.ln("[OK]","收到 vFIQ")]});

S({ph:6, pc:0x4000368C, code:'bl log_line("解除 A 屏蔽")', loc:"main.c:415", desc:"解除 SError 屏蔽，等 vSError。", to:{pc:0x40003690}, w:{x30:0x40003690}, logs:[L.ln("[EL1]","解除 PSTATE.A 屏蔽，等 vSError ...")]});
S({ph:6, pc:A.daClr, code:"msr daifclr, #4", loc:"main.c:416", desc:"PSTATE.A ← 0（DAIF=1111 → 1011）。VSE=1 挂起的 vSError 立刻送达。", w:{daif:11}});
S({ph:6, pc:0x40003694, hw:true, code:"【硬件】vSError 注入到达：EL1 → EL1（+0x380）", loc:"HCR_EL2.VSE + 路由", desc:"vSError 走“当前 EL + SP_ELx”组的 +0x380 槽。SPSR_EL1 ← 0x600002C5（EL1h、DAIF=1011：A 已开、I/F 仍屏蔽）；ELR_EL1 ← 0x40003694。", w:{spsr_el1:0x600002C5, elr_el1:0x40003694}, to:{pc:A.serrSlot, el:1, mode:"EL1h", daif:15, sp:0x40018000}, ev:{kind:"exc", from:1, to:1, level:1, vec:0x380, cause:"vSError（HCR_EL2.VSE=1）"}});
S({ph:6, pc:A.serrSlot, code:"b guest_serror_handler", loc:"vector_table.S:102 (+0x380)", desc:"+0x380 槽。", to:{pc:A.serrH}});
S({ph:6, pc:A.serrH, code:"save_all", loc:"vector_table.S:171", desc:"保存现场。", to:{sp:A.frame}});
S({ph:6, pc:0x40002954, code:"bl guest_serror_handler_c", loc:"vector_table.S:172 → main.c:476", desc:"处理 vSError：SPSR_EL1.A 位重新置 1（0x2C5 → 0x3C5），置 g_vserr_ok。", to:{pc:0x40002958}, w:{x30:0x40002958, g_vserr_ok:1, spsr_el1:0x600003C5}, logs:[L.ln("[SErr]","收到 vSError")]});
S({ph:6, pc:0x40002958, code:"restore_all + eret", loc:"vector_table.S:173-174", desc:"返回 guest。三个虚拟异常全部验证完毕。", to:{pc:0x40003694, el:1, mode:"EL1h", daif:15, sp:0x40018000}, ev:{kind:"eret", from:1, to:1, cause:"ERET（vSError 处理完）"}});
S({ph:6, pc:0x40003698, code:"循环检测 g_vserr_ok=1，退出等待", loc:"main.c:417", desc:"忙等退出。", w:{x0:1}, to:{pc:0x400036AC}});
S({ph:6, pc:0x400036AC, code:'bl log_line("[OK]", "收到 vSError")', loc:"main.c:418", desc:"vSError 往返完成。", to:{pc:0x400036BC}, w:{x30:0x400036BC}, logs:[L.ln("[OK]","收到 vSError")]});

S({ph:7, pc:0x400036BC, code:'bl log_step(5, 7)', loc:"main.c:421", desc:"STEP 5：定时器虚拟化（§9）。", to:{pc:0x400036C0}, w:{x30:0x400036C0}, logs:[L.blank(), L.step(5,7,"定时器虚拟化（CNTVOFF_EL2 虚拟计数）")]});
S({ph:7, pc:A.cntpct, code:"mrs x1, cntpct_el0", loc:"main.c:422", desc:"读物理计数器 CNTPCT：真实硬件计数（本实跑捕获 0xA0BE6C）。", w:{x1:0xA0BE6C, cntpct:0xA0BE6C}});
S({ph:7, pc:A.cntvct, code:"mrs x7, cntvct_el0", loc:"main.c:423", desc:"读虚拟计数器 CNTVCT：硬件自动做“物理计数 − CNTVOFF_EL2(0x10000)”。两次读取间隔计数仍在走，所以差值 ≈ 0x10000 + 读取间隔。", w:{x7:0x9FCEFA, cntvct:0x9FCEFA}});
S({ph:7, pc:0x400036D0, code:"bl log_reg(CNTPCT) ; bl log_reg(CNTVCT)", loc:"main.c:424-425", desc:"打印两个计数器。", to:{pc:0x400036F0}, w:{x30:0x400036F0}, logs:[
  L.ln("[REG]","CNTPCT_EL0 = 0x0000000000a0be6c"),
  L.ln("[REG]","CNTVCT_EL0 = 0x00000000009fcefa")
]});
S({ph:7, pc:0x400036F0, code:'bl log_line("虚拟计数 = 物理 - 偏移")', loc:"main.c:426", desc:"guest 的“时间”被 hypervisor 平移了 0x10000——vCPU 迁移时用 CNTVOFF 抹平各物理核的计数差。", to:{pc:0x40003700}, w:{x30:0x40003700}, logs:[L.ln("[EL1]","虚拟计数 = 物理计数 - CNTVOFF_EL2(0x10000)")]});

S({ph:8, pc:0x40003700, code:'bl log_step(6, 7)', loc:"main.c:429", desc:"STEP 6：stage 2 翻译（§6）。", to:{pc:0x40003704}, w:{x30:0x40003704}, logs:[L.blank(), L.step(6,7,"stage 2 翻译（IPA 隔离与 fault）")]});
S({ph:8, pc:0x40003704, code:"bl el1_enable_stage1", loc:"main.c:430 → main.c:340", desc:"guest 开自己的 stage 1 MMU（VA→IPA）：L1 表 identity 映射 0x0 / 0x40000000 / 0x80000000 三个 1GB 块；MAIR_EL1=0xFF、TCR_EL1=0x3519（T0SZ=25，L1 起始）、TTBR0_EL1=0x40006000，SCTLR_EL1.M=1。注意 guest 以为自己拥有全部地址空间——映射到哪里由 stage2 说了算。", to:{pc:0x40003714}, w:{x30:0x40003714, s1e0:0x401, s1e1:0x40000401, s1e2:0x80000401, mair_el1:0xFF, tcr_el1:0x3519, ttbr0_el1:0x40006000, sctlr_el1:0xC50839}, logs:[L.ln("[EL1]","已建 stage1 页表(identity)并开 MMU")]});
S({ph:8, pc:0x40003714, code:'bl log_line("访问 IPA 0x80000000...")', loc:"main.c:431", desc:"guest 要读 0x80000000：stage1 有映射（identity），IPA=0x80000000；stage2 没映射——fault 即将发生。", to:{pc:0x40003728}, w:{x30:0x40003728}, logs:[L.ln("[EL1]","guest 访问 IPA 0x80000000（stage1 有映射、stage2 未映射）...")]});
S({ph:8, pc:A.fault, code:"ldr x2, [x2]（读 *(0x80000000)）", loc:"main.c:434", desc:"访问 VA 0x80000000：stage1 L1 entry[2] 命中 → IPA 0x80000000；stage2 L1 entry[2] 无效 → Translation fault (stage 2)。两页表一过一拦——这就是 IPA 隔离。", to:{pc:A.fault}, ev:{kind:"trigger", cause:"访问 stage2 未映射的 IPA 0x80000000"}});
S({ph:8, pc:A.fault, hw:true, code:"【硬件】stage2 fault + 陷阱入口：EL1 → EL2", loc:"MMU stage2 + CPU", desc:"两级翻译流水线：stage1 把 VA 0x80000000 译成 IPA 0x80000000；stage2 查不到 → Data abort 陷入 EL2。硬件自动：SPSR_EL2 ← 0x600003C5；ELR_EL2 ← 0x40003728（指向访存指令本身）；ESR_EL2 ← 0x93C28005：EC=0x24（Data abort，低 EL）、IL=1、ISS=0x1C28005（读访问、DFSC=0x05 = Translation fault, stage 2）；HPFAR_EL2 ← 0x800000（故障 IPA 0x80000000 的页帧编码）。", w:{spsr_el2:0x600003C5, elr_el2:0x40003728, esr_el2:0x93C28005, hpfar_el2:0x800000}, to:{pc:A.syncSlot, el:2, mode:"EL2h", daif:15, sp:0x40018000}, ev:{kind:"exc", from:1, to:2, level:2, vec:0x400, cause:"stage2 fault（Data abort，DFSC=0x05）", s2f:1}});
S({ph:8, pc:A.syncSlot, code:"b sync_trap_handler", loc:"vector_table.S:77 (+0x400)", desc:"还是同一个 +0x400 槽，EC 区分原因。", to:{pc:A.syncH}});
S({ph:8, pc:A.syncH, code:"save_all", loc:"vector_table.S:148", desc:"保存 guest 现场。", to:{sp:A.frame}});
S({ph:8, pc:0x4000282C, code:"mrs x0, esr_el2; mrs x1, elr_el2", loc:"vector_table.S:149-150", desc:"取原因与地址。", w:{x0:0x93C28005, x1:0x40003728}});
S({ph:8, pc:0x40002834, code:"bl sync_trap_handler_c(esr, elr)", loc:"vector_table.S:151 → main.c:285-295", desc:"EC=0x24：stage2 fault。读 HPFAR_EL2=0x800000 得知故障 IPA；真实 hypervisor 会在这里按 IPA 模拟虚拟外设（MMIO hole）或迁页；本例记录 IPA 并 ELR+4 跳过该访存。", to:{pc:0x40002838}, w:{x30:0x40002838, g_stage2_fault:0x800000, elr_el2:0x4000372C}, logs:[
  L.ln("[EL2]","捕获 stage2 fault：EC=0x24 (Data abort)，HPFAR_EL2(IPA)=0x0000000000800000")
]});
S({ph:8, pc:0x40002838, code:"restore_all + eret", loc:"vector_table.S:152-153", desc:"返回 guest：PC ← 0x4000372C（跳过该访存指令）。", to:{pc:0x4000372C, el:1, mode:"EL1h", daif:15, sp:0x40018000}, ev:{kind:"eret", from:2, to:1, cause:"ERET（stage2 fault 处理完）"}});
S({ph:8, pc:0x4000372C, code:'bl log_line("[OK]") ; bl log_reg(HPFAR_EL2)', loc:"main.c:436-437", desc:"打印结果：HPFAR_EL2 = 0x800000（×4096 → IPA 0x80000000）。", to:{pc:0x4000374C}, w:{x30:0x4000374C}, logs:[
  L.ln("[OK]","stage2 fault 被捕获后返回"),
  L.ln("[REG]","HPFAR_EL2 = 0x0000000000800000")
]});

S({ph:9, pc:0x4000374C, code:'bl log_step(7, 7)', loc:"main.c:440", desc:"STEP 7：嵌套虚拟化（§11）。", to:{pc:0x4000355C}, w:{x30:0x4000355C}, logs:[L.blank(), L.step(7,7,"嵌套虚拟化（HCR_EL2.NV）")]});
S({ph:9, pc:0x4000355C, code:'bl log_line("Guest Hypervisor 发 HVC")', loc:"main.c:441", desc:"guest 现在想扮演 hypervisor（运行嵌套的客户机）：先 HVC 请求外层 host 打开 NV。", to:{pc:0x40003760}, w:{x30:0x40003760}, logs:[L.ln("[EL1]","Guest Hypervisor 发 HVC 设 NV，再读 VTTBR_EL2（_EL2 寄存器）...")]});
S({ph:9, pc:A.hvc, code:"hvc #0", loc:"main.c:442", desc:"HVC：EL1 主动请求 EL2 服务（SCR_EL3.HCE=1 使能）。EC=0x16。", to:{pc:A.hvc}, ev:{kind:"trigger", cause:"HVC #0（请求设 NV）"}});
S({ph:9, pc:A.hvc, hw:true, code:"【硬件】陷阱入口：EL1 → EL2", loc:"CPU 自动", desc:"SPSR_EL2 ← 0x600003C5；ELR_EL2 ← 0x40003764——HVC 的 ELR 指向下一条指令（不像 WFI/MRS 陷阱指向自身）；ESR_EL2 ← 0x5A000000（EC=0x16 HVC、IL=1、imm=0）。查 VBAR_EL2+0x400。", w:{spsr_el2:0x600003C5, elr_el2:0x40003764, esr_el2:0x5A000000}, to:{pc:A.syncSlot, el:2, mode:"EL2h", daif:15, sp:0x40018000}, ev:{kind:"exc", from:1, to:2, level:2, vec:0x400, cause:"HVC #0"}});
S({ph:9, pc:A.syncSlot, code:"b sync_trap_handler", loc:"vector_table.S:77 (+0x400)", desc:"+0x400 槽。", to:{pc:A.syncH}});
S({ph:9, pc:A.syncH, code:"save_all", loc:"vector_table.S:148", desc:"保存现场。", to:{sp:A.frame}});
S({ph:9, pc:0x4000282C, code:"mrs x0, esr_el2; mrs x1, elr_el2", loc:"vector_table.S:149-150", desc:"取原因与地址。", w:{x0:0x5A000000, x1:0x40003764}});
S({ph:9, pc:0x40002834, code:"bl sync_trap_handler_c（EC=0x16：HVC）", loc:"vector_table.S:151 → main.c:248-255", desc:"HVC 处理：置 HCR_EL2.NV=1（bit42，FEAT_NV），HCR_EL2: 0x800421F9 → 0x400800421F9。NV=1 后 guest（作为 Guest Hypervisor）访问 _EL2 寄存器会陷阱回外层 EL2。不改 ELR——HVC 本来就指向下一条 mrs。", to:{pc:0x40002838}, w:{x30:0x40002838, hcr_el2:0x400800421F9}, logs:[
  L.ln("[EL2]","HVC：设 HCR_EL2.NV=1（ELR 保持指向下一条 mrs）")
]});
S({ph:9, pc:0x40002838, code:"restore_all + eret", loc:"vector_table.S:152-153", desc:"返回 guest：PC ← 0x40003764（mrs vttbr_el2）。", to:{pc:0x40003764, el:1, mode:"EL1h", daif:15, sp:0x40018000}, ev:{kind:"eret", from:2, to:1, cause:"ERET（NV 已设）"}});
S({ph:9, pc:A.nvMrs, code:"mrs x0, vttbr_el2", loc:"main.c:445", desc:"guest 以 hypervisor 自居去读 VTTBR_EL2——一个 _EL2 寄存器。NV=1：EL1/EL0 访问 _EL2 寄存器全部陷阱到 EL2（外层 host 来裁决“要不要给这只嵌套 hypervisor 真值”）。", to:{pc:A.nvMrs}, ev:{kind:"trigger", cause:"MRS vttbr_el2（NV 陷阱）"}});
S({ph:9, pc:A.nvMrs, hw:true, code:"【硬件】NV 陷阱入口：EL1 → EL2", loc:"CPU 自动", desc:"SPSR_EL2 ← 0x600003C5；ELR_EL2 ← 0x40003764（指向 mrs 指令本身）；ESR_EL2 ← 0x62310803：EC=0x18（MRS 陷阱）、IL=1、ISS=0x310803——Op0=3、Op1=4（_EL2 编码特征！）、CRn=2、CRm=1、Op2=0、Rt=X0、读。外层 host 用 Op1=4 区分“普通 ID 陷阱”与“嵌套 hypervisor 访问 _EL2”。查 VBAR_EL2+0x400。", w:{spsr_el2:0x600003C5, elr_el2:0x40003764, esr_el2:0x62310803}, to:{pc:A.syncSlot, el:2, mode:"EL2h", daif:15, sp:0x40018000}, ev:{kind:"exc", from:1, to:2, level:2, vec:0x400, cause:"NV 陷阱（访问 _EL2 寄存器）"}});
S({ph:9, pc:A.syncSlot, code:"b sync_trap_handler", loc:"vector_table.S:77 (+0x400)", desc:"+0x400 槽。", to:{pc:A.syncH}});
S({ph:9, pc:A.syncH, code:"save_all", loc:"vector_table.S:148", desc:"保存现场。", to:{sp:A.frame}});
S({ph:9, pc:0x4000282C, code:"mrs x0, esr_el2; mrs x1, elr_el2", loc:"vector_table.S:149-150", desc:"取原因与地址。", w:{x0:0x62310803, x1:0x40003764}});
S({ph:9, pc:0x40002834, code:"bl sync_trap_handler_c（EC=0x18, Op1=4：NV）", loc:"vector_table.S:151 → main.c:263-272", desc:"ISS 的 Op1=4 → 访问的是 _EL2 寄存器（嵌套虚拟化，§11）。外层 host 清 NV 结束演示，并 ELR+4 跳过该 mrs。HCR_EL2: 0x400800421F9 → 0x800421F9。", to:{pc:0x40002838}, w:{x30:0x40002838, hcr_el2:0x800421F9, elr_el2:0x40003768}, logs:[
  L.ln("[EL2]","捕获 Guest Hypervisor 访问 _EL2 寄存器（嵌套虚拟化 NV），Rt=x0，清 NV")
]});
S({ph:9, pc:0x40002838, code:"restore_all + eret", loc:"vector_table.S:152-153", desc:"返回 guest：PC ← 0x40003768。", to:{pc:0x40003768, el:1, mode:"EL1h", daif:15, sp:0x40018000}, ev:{kind:"eret", from:2, to:1, cause:"ERET（NV 陷阱处理完）"}});
S({ph:9, pc:0x40003774, code:'bl log_line("[OK]", "嵌套虚拟化陷阱验证完成")', loc:"main.c:448", desc:"嵌套虚拟化验证完成。", to:{pc:0x40003780}, w:{x30:0x40003780}, logs:[L.ln("[OK]","嵌套虚拟化陷阱验证完成")]});

S({ph:10, pc:0x40003780, code:'bl log_banner("全部验证完成")', loc:"main.c:450", desc:"收尾横幅。", to:{pc:0x40003788}, w:{x30:0x40003788}, logs:[
  L.blank(), L.banner("========== 全部验证完成（虚拟值+陷阱+虚拟异常+定时器+stage2+嵌套） =========="), L.blank()
]});
S({ph:10, pc:0x40003788, code:"wfe; b（无限循环）", loc:"main.c:451-453", desc:"演示结束：真实程序在 guest 的 WFE 循环里挂起（QEMU 中按 Ctrl-C 退出）。可视化到此为止。", to:{pc:0x40003788}, ev:{kind:"end"}});
