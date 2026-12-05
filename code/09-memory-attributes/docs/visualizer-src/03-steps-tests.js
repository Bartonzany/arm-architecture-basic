
S({ph:2, pc:0x400019B0, code:'bl log_step(2, "权限 AP")', loc:"main.c step2", desc:"STEP 2：权限 AP（§7）。", to:{pc:0x400019BC}, w:{x30:0x400019BC}, logs:[L.blank(), L.step(2,"权限 AP：写只读页 -> 权限故障(§7)")]});
S({ph:2, pc:0x400019BC, code:"ldr x0, [read_only_page]（读：允许）", loc:"main.c", desc:"先读只读页：AP=10 允许 EL1 读，返回 0（页内容为空）。page:0", w:{x0:0}, page:0});
S({ph:2, pc:0x400019C8, code:'bl log_reg("读只读页", 0)', loc:"main.c", desc:"打印读到的值。", to:{pc:0x400019D4}, w:{x30:0x400019D4}, logs:[L.reg("读只读页", 0)]});
S({ph:2, pc:0x400019D4, code:"g_test = T_PERM（武装异常处理器）", loc:"main.c", desc:"告诉 sync_handler_c 当前是“权限故障测试”，命中后修复 ELR 返回。", w:{g_test:1}});
S({ph:2, pc:0x400019E0, code:"str x0, [read_only_page]（写：禁止！）", loc:"main.c", desc:"写 0xDEADBEEF 到只读页：AP[2:1]=10 在 EL1 是只读——权限故障。page:0", to:{pc:0x400019E0}, page:0, ev:{kind:"trigger", cause:"写 AP=10 只读页"}});
S({ph:2, pc:0x400019E0, hw:true, code:"【硬件】权限故障：EL1 → EL1（+0x200）", loc:"MMU 权限检查 + CPU", desc:"数据访问走 MMU：L1[1]→L2[8]→L3[0]，AP=10 → 禁写。硬件自动：PSTATE → SPSR_EL1（EL1h、DAIF 全屏蔽）；ELR_EL1 ← 0x400019E0（指向故障指令本身）；ESR_EL1 ← 0x9600004F：EC=0x25（Data abort，当前 EL）、IL=1、ISS=0x4F（WnR=1 写访问、DFSC=0x0F = Permission fault, level 3）；FAR_EL1 ← 0x41000000（故障 VA）。异常发生在 EL1 自身，走“当前 EL + SP_ELx”组的 +0x200 槽（对比 03/04 的 +0x400：那是低 EL 触发才用的）。", w:{spsr_el1:0x3C5, elr_el1:0x400019E0, esr_el1:0x9600004F, far_el1:0x41000000}, to:{pc:0x40000A00, el:1, mode:"EL1h", daif:15, sp:0x40012DA0}, ev:{kind:"exc", from:1, to:1, level:1, vec:0x200, cause:"权限故障（AP）", page:0}});
S({ph:2, pc:0x40000A00, code:"b current_el_sync_handler", loc:"vector_table.S (+0x200)", desc:"+0x200 槽跳到共享同步处理器。", to:{pc:0x40001000}});
S({ph:2, pc:0x40001000, code:"save_all（12 × stp/str）", loc:"vector_table.S save_all", desc:"保存 x0–x30 到 EL1 栈：SP_EL1 0x40012DA0 → 0x40012CE0。", to:{sp:0x40012CE0}});
S({ph:2, pc:0x4000102C, code:"mrs x0, esr_el1; x1, elr_el1; x2, far_el1", loc:"vector_table.S", desc:"取异常三件套做参数。", w:{x0:0x9600004F, x1:0x400019E0, x2:0x41000000}});
S({ph:2, pc:0x40001038, code:"bl sync_handler_c(esr, elr, far)", loc:"vector_table.S → main.c", desc:"C 处理器：打印 EC/FSC/WnR/ELR/FAR；g_test=T_PERM → 置 g_fault_ok，返回 elr+4（跳过故障指令——数据没有写入）。", to:{pc:0x4000103C}, w:{x30:0x4000103C, g_fault_ok:1, g_test:0, x0:0x400019E4}, logs:[
  L.ln("[EXC]","EC=0x25 FSC=0x0f (WnR=1)"),
  L.reg("ELR_EL1", 0x400019E0),
  L.reg("FAR_EL1", 0x41000000)
]});
S({ph:2, pc:0x4000103C, code:"msr elr_el1, x0（写回返回地址）+ restore_all + eret", loc:"vector_table.S", desc:"处理器把 C 返回值写回 ELR_EL1 再 ERET：PC ← 0x400019E4（跳过了 str），PSTATE ← SPSR_EL1 恢复 EL1h。", to:{pc:0x400019E4, el:1, mode:"EL1h", daif:15, sp:0x40012DA0}, ev:{kind:"eret", from:1, to:1, cause:"ERET（权限故障修复）"}});
S({ph:2, pc:0x400019E4, code:"验证：重读只读页，值未变", loc:"main.c", desc:"g_fault_ok=1 → 重读页内容仍为 0：故障被拦下，数据未写入。", to:{pc:0x40001A2C}, w:{x30:0x40001A2C, x1:0}, logs:[
  L.ln("[OK]","写只读页触发权限故障，数据未写入"),
  L.reg("故障后页内容", 0)
]});

S({ph:3, pc:0x40001A2C, code:'bl log_step(3, "执行权限 PXN")', loc:"main.c step3", desc:"STEP 3：执行权限 PXN（§7.2）。", to:{pc:0x40001A38}, w:{x30:0x40001A38}, logs:[L.blank(), L.step(3,"执行权限 PXN：跳非执行页 -> 指令中止(§7.2)")]});
S({ph:3, pc:0x40001A38, code:"g_test = T_PXN", loc:"main.c", desc:"武装 PXN 测试。", w:{g_test:2}});
S({ph:3, pc:0x40001A3C, code:"blr x11（跳到 exec_never_page 0x41001000）", loc:"main.c", desc:"间接跳转到 L3[1] 映射的页：PXN=1（bit53）——EL1 特权代码不允许执行这里。page:1", to:{pc:0x41001000}, page:1, ev:{kind:"trigger", cause:"跳转 PXN=1 页"}});
S({ph:3, pc:0x41001000, hw:true, code:"【硬件】指令中止：EL1 → EL1（+0x200）", loc:"MMU 取指权限检查 + CPU", desc:"取指走 MMU：PXN=1 → 指令中止。硬件自动：SPSR_EL1 ← EL1h；ELR_EL1 ← 0x41001000（指向无法执行的指令地址）；ESR_EL1 ← 0x8600000F：EC=0x21（Instruction abort，当前 EL）、IL=1、DFSC=0x0F（Permission fault）；FAR_EL1 ← 0x41001000。注意：指令中止不能“跳过一条指令”了事——PC 本身非法，必须整体改道。", w:{spsr_el1:0x3C5, elr_el1:0x41001000, esr_el1:0x8600000F, far_el1:0x41001000}, to:{pc:0x40000A00, el:1, mode:"EL1h", daif:15, sp:0x40012DA0}, ev:{kind:"exc", from:1, to:1, level:1, vec:0x200, cause:"指令中止（PXN）", page:1}});
S({ph:3, pc:0x40000A00, code:"b current_el_sync_handler", loc:"vector_table.S (+0x200)", desc:"同一个 +0x200 槽。", to:{pc:0x40001000}});
S({ph:3, pc:0x40001000, code:"save_all", loc:"vector_table.S", desc:"保存现场。", to:{sp:0x40012CE0}});
S({ph:3, pc:0x4000102C, code:"mrs x0, esr_el1; x1, elr_el1; x2, far_el1", loc:"vector_table.S", desc:"取异常上下文。", w:{x0:0x8600000F, x1:0x41001000, x2:0x41001000}});
S({ph:3, pc:0x40001038, code:"bl sync_handler_c（T_PXN：改道 pxn_resume）", loc:"vector_table.S → main.c", desc:"g_test=T_PXN → 置 g_fault_ok，返回 pxn_resume（0x40001250）：指令中止无法“跳过”，返回地址整体改道到主流程的恢复点。", to:{pc:0x4000103C}, w:{x30:0x4000103C, g_fault_ok:1, g_test:0, x0:0x40001250}, logs:[
  L.ln("[EXC]","EC=0x21 FSC=0x0f (WnR=0)"),
  L.reg("ELR_EL1", 0x41001000),
  L.reg("FAR_EL1", 0x41001000)
]});
S({ph:3, pc:0x4000103C, code:"msr elr_el1, x0 + restore_all + eret", loc:"vector_table.S", desc:"ERET 到 pxn_resume：从非法执行点整体回到主流程。", to:{pc:0x40001250, el:1, mode:"EL1h", daif:15, sp:0x40012DA0}, ev:{kind:"eret", from:1, to:1, cause:"ERET（改道 pxn_resume）"}});
S({ph:3, pc:0x40001250, code:"pxn_resume: ret（回到主流程）", loc:"main.c pxn_resume", desc:"空函数立即返回，主流程继续。", to:{pc:0x40001A54}, w:{x30:0x40001A54}, logs:[L.ln("[OK]","跳非执行页触发指令中止，已恢复到主流程")]});

S({ph:4, pc:0x40001A64, code:'bl log_step(4, "对齐 SCTLR.A")', loc:"main.c step4", desc:"STEP 4：对齐检查开关（§10）。顺序：先演示默认 A=0 的非对齐访问成功，再开 A=1 看故障——先正常后异常。", to:{pc:0x40001A70}, w:{x30:0x40001A70}, logs:[L.blank(), L.step(4,"对齐 SCTLR.A：普通内存非对齐访问(§10)")]});
S({ph:4, pc:0x40001A70, code:"ldr x0, [normal_rw_page + 1]（A=0：非对齐也允许）", loc:"main.c", desc:"A=0（复位默认）：读 0x41003001——Normal 页但地址错位 1 字节。AArch64 允许 Normal 内存的非对齐访问：硬件自行拆分成多次访问拼出结果，不故障。page:3", w:{x0:0}, page:3, to:{pc:0x40001A98}, logs:[L.ln("[OK]","A=0：普通内存非对齐访问正常完成（默认允许）")]});
S({ph:4, pc:0x40001A98, code:"msr sctlr_el1, SCTLR | A（A=1）", loc:"main.c", desc:"打开对齐检查：SCTLR_EL1 0xC5183D → 0xC5183F。此后 Normal 内存（且仅 Normal——Device 非对齐本来就违规）的非对齐访问将故障。", w:{sctlr_el1:0xC5183F}});
S({ph:4, pc:0x40001AAC, code:"ldr x0, [normal_rw_page + 1]（同一指令，这次故障）", loc:"main.c", desc:"A=1：同样的非对齐读，这次被对齐检查单元拦下。page:3", to:{pc:0x40001AAC}, page:3, ev:{kind:"trigger", cause:"Normal 页非对齐访问（A=1）"}});
S({ph:4, pc:0x40001AAC, hw:true, code:"【硬件】对齐故障：EL1 → EL1（+0x200）", loc:"对齐检查单元 + CPU", desc:"SCTLR.A=1 且属性为 Normal：对齐故障。硬件自动：ELR_EL1 ← 0x40001AAC；ESR_EL1 ← 0x96000021：EC=0x25、DFSC=0x21（Alignment fault）；FAR_EL1 ← 0x41003001（未对齐地址）。", w:{spsr_el1:0x3C5, elr_el1:0x40001AAC, esr_el1:0x96000021, far_el1:0x41003001}, to:{pc:0x40000A00, el:1, mode:"EL1h", daif:15, sp:0x40012DA0}, ev:{kind:"exc", from:1, to:1, level:1, vec:0x200, cause:"对齐故障（SCTLR.A=1）", page:3}});
S({ph:4, pc:0x40000A00, code:"b current_el_sync_handler → save_all → bl sync_handler_c", loc:"vector_table.S → main.c", desc:"T_ALIGN：置 g_fault_ok，返回 elr+4 跳过该指令。", to:{pc:0x4000103C}, w:{x30:0x4000103C, g_fault_ok:1, g_test:0, x0:0x40001AB0, x2:0x41003001}, logs:[
  L.ln("[EXC]","EC=0x25 FSC=0x21 (WnR=0)"),
  L.reg("ELR_EL1", 0x40001AAC),
  L.reg("FAR_EL1", 0x41003001),
  L.ln("[OK]","A=1：普通内存非对齐访问触发对齐故障")
]});
S({ph:4, pc:0x4000103C, code:"msr elr_el1, x0 + restore_all + eret", loc:"vector_table.S", desc:"ERET 跳过非对齐访问指令。", to:{pc:0x40001AB0, el:1, mode:"EL1h", daif:15, sp:0x40012DA0}, ev:{kind:"eret", from:1, to:1, cause:"ERET（对齐故障修复）"}});
S({ph:4, pc:0x40001AD0, code:"msr sctlr_el1, SCTLR & ~A（恢复 A=0）+ Device 说明", loc:"main.c", desc:"恢复默认（SCTLR 回 0xC5183D）。注意 Device 内存没有“非对齐宽容”：A=0 也始终故障（架构规则，QEMU TCG 未建模）。AArch64 的“非对齐支持”仅限 Normal 内存。", to:{pc:0x40001AF8}, w:{sctlr_el1:0xC5183D}, logs:[
  L.ln("[MMU]","Device 内存非对齐访问始终故障(§10)；QEMU TCG 未建模")
]});

S({ph:5, pc:0x40001AF8, code:'bl log_step(5, "访问标志 AF + 脏状态 DBM")', loc:"main.c step5", desc:"STEP 5：访问标志 AF 的软件/硬件管理（§9.2）+ 脏状态 DBM 特性探测（§9.3）。", to:{pc:0x40001B00}, w:{x30:0x40001B00}, logs:[L.blank(), L.step(5,"访问标志 AF + 脏状态 DBM(§9)")]});
S({ph:5, pc:0x40001B00, code:"msr tcr_el1, TCR & ~HA（HA=0：软件管理）", loc:"main.c", desc:"先关硬件更新：TCR_EL1 = 0x3519（HA 位保持 0）。AF=0 的页被访问将触发“访问标志故障”，由软件补 AF——经典软件换页。", w:{tcr_el1:0x3519}});
S({ph:5, pc:0x40001B08, code:"g_test = T_AF", loc:"main.c", desc:"武装 AF 测试。", w:{g_test:4}});
S({ph:5, pc:0x40001B14, code:"ldr x0, [af_page]（L3[2] 的 AF=0！）", loc:"main.c", desc:"读 AF=0 的页：首次访问 → 访问标志故障。page:2", to:{pc:0x40001B14}, page:2, ev:{kind:"trigger", cause:"访问 AF=0 页"}});
S({ph:5, pc:0x40001B14, hw:true, code:"【硬件】访问标志故障：EL1 → EL1（+0x200）", loc:"MMU AF 检查 + CPU", desc:"MMU 发现 L3[2].AF=0 且 TCR.HA=0：Access flag fault。硬件自动：ELR_EL1 ← 0x40001B14；ESR_EL1 ← 0x9600000B：EC=0x25、DFSC=0x0B（Access flag fault, level 3）；FAR_EL1 ← 0x41002000。", w:{spsr_el1:0x3C5, elr_el1:0x40001B14, esr_el1:0x9600000B, far_el1:0x41002000}, to:{pc:0x40000A00, el:1, mode:"EL1h", daif:15, sp:0x40012DA0}, ev:{kind:"exc", from:1, to:1, level:1, vec:0x200, cause:"访问标志故障（AF=0）", page:2}});
S({ph:5, pc:0x40000A00, code:"b current_el_sync_handler → save_all → bl sync_handler_c", loc:"vector_table.S → main.c", desc:"T_AF：软件管理 AF——set_af_software() 把 L3[2] 的 AF 置 1（0x41002007 → 0x41002407），dsb + tlbi vaae1（只失效该 VA）+ isb 后返回重试。", to:{pc:0x4000103C}, w:{x30:0x4000103C, g_fault_ok:1, g_test:0, x0:0x40001B14, l3_2:0x41002407n}, logs:[
  L.ln("[EXC]","EC=0x25 FSC=0x0b (WnR=0)"),
  L.reg("ELR_EL1", 0x40001B14),
  L.reg("FAR_EL1", 0x41002000),
  L.ln("[OK]","HA=0：首次访问触发访问标志故障，软件置 AF=1")
]});
S({ph:5, pc:0x4000103C, code:"msr elr_el1, x0 + restore_all + eret（重试同一指令）", loc:"vector_table.S", desc:"返回地址就是故障指令本身（x0=ELR 未 +4）：重试 ldr——这次 AF 已置位，访问成功。", to:{pc:0x40001B14, el:1, mode:"EL1h", daif:15, sp:0x40012DA0}, ev:{kind:"eret", from:1, to:1, cause:"ERET（AF 软件置位后重试）"}});
S({ph:5, pc:0x40001B1C, code:"重置 L3[2].AF=0 + tlbi vaae1（为硬件演示做准备）", loc:"main.c", desc:"把 AF 清回 0（0x41002407 → 0x41002007）并失效该页 TLB——同样的起点，换硬件方式。page:2", w:{l3_2:0x41002007n}, page:2});
S({ph:5, pc:0x40001B68, code:"msr tcr_el1, TCR | HA（HA=1：硬件管理）", loc:"main.c", desc:"打开 TCR.HA（bit39）：TCR_EL1 0x3519 → 0x8000003519。此后 AF=0 的页首次访问由 MMU 自动置 AF，不产生异常。", w:{tcr_el1:0x8000003519}});
S({ph:5, pc:0x40001B74, code:"ldr x0, [af_page]", loc:"main.c", desc:"再次访问 AF=0 的页——这次没有异常。page:2", w:{x0:0}, page:2});
S({ph:5, pc:0x40001B74, hw:true, code:"【硬件】MMU 自动置 AF=1（TCR.HA）", loc:"MMU 硬件更新", desc:"Armv8.1 HA：MMU 在翻译时发现 AF=0，直接把 L3[2] 的 AF 位改写为 1（0x41002007 → 0x41002407）并放行访问——零异常零软件开销。软件随后读页表能看到位已被置。", w:{l3_2:0x41002407n}, page:2});
S({ph:5, pc:0x40001B88, code:'bl log_line + bl log_reg("读回 L3[2]")', loc:"main.c", desc:"读回页表项确认硬件确实置了 AF。", to:{pc:0x40001B9C}, w:{x30:0x40001B9C}, logs:[
  L.ln("[OK]","HA=1：硬件自动置 AF=1，不产生异常"),
  L.reg("读回 L3[2]", 0x41002407)
]});
S({ph:5, pc:0x40001B9C, code:"mrs ID_AA64MMFR1_EL1; 提取 HAFDBS（DBM 部分）", loc:"main.c", desc:"AF 演示完，同一步骤内探测脏状态硬件能力：ID_AA64MMFR1_EL1 = 0x0010011010312122，HAFDBS = bits[31:28] = 1：本 QEMU -cpu max 只实现 HA（AF 硬件更新），未实现 DBM（脏位硬件更新）。", w:{mmfr1:0x0010011010312122}, to:{pc:0x40001C00}, logs:[
  L.reg("ID_AA64MMFR1_EL1", 0x0010011010312122),
  L.dec("HAFDBS", 1),
  L.ln("[MMU]","本 QEMU HAFDBS=1，只实现 HA(§9.2)，未实现 DBM(§9.3)"),
  L.ln("[MMU]","DBM 概念：DBM=1 使 AP[2] 复用为脏位；写时硬件自动置 1，不触发权限故障")
]});

S({ph:6, pc:0x40001C00, code:'bl log_step(6, "PAN + LDTR/STTR")', loc:"main.c step6", desc:"STEP 6：PAN——特权态禁止访问非特权可写数据（§7.1，缓解内核绕过劫持）。", to:{pc:0x40001C0C}, w:{x30:0x40001C0C}, logs:[L.blank(), L.step(6,"PAN + LDTR/STTR：特权禁止访问非特权数据(§7.1)")]});
S({ph:6, pc:0x40001C0C, code:"ldr x0, [user_page]（PAN=0：允许）", loc:"main.c", desc:"PAN=0 时 EL1 普通加载访问 EL0 可写页（AP=01）正常。page:5", w:{x0:0}, page:5, to:{pc:0x40001C30}, logs:[L.ln("[OK]","PAN=0：EL1 普通 ldr 访问 EL0 可写页正常")]});
S({ph:6, pc:0x40001C30, code:"msr pan, #1（PSTATE.PAN=1）", loc:"main.c", desc:"打开 PAN：此后 EL1 用普通 load/store 访问“EL0 可写（AP[2:1]=01）”的页一律权限故障。", w:{pan:1}});
S({ph:6, pc:0x40001C38, code:"g_test = T_PAN", loc:"main.c", desc:"武装 PAN 测试。", w:{g_test:5}});
S({ph:6, pc:0x40001C40, code:"ldr x0, [user_page]（PAN=1：禁止！）", loc:"main.c", desc:"同一条 ldr，这次被 PAN 拦下。page:5", to:{pc:0x40001C40}, page:5, ev:{kind:"trigger", cause:"PAN=1 下 EL1 读 EL0 可写页"}});
S({ph:6, pc:0x40001C40, hw:true, code:"【硬件】权限故障（PAN）：EL1 → EL1（+0x200）", loc:"PAN 检查 + CPU", desc:"PAN=1 且目标页 AP 允许 EL0 写：权限故障。硬件自动：SPSR_EL1 ← 0x4003C5（注意 bit22=PAN 被一并保存！）；ELR_EL1 ← 0x40001C40；ESR_EL1 ← 0x9600000F（EC=0x25、WnR=0、DFSC=0x0F 权限故障）；FAR_EL1 ← 0x41005000。", w:{spsr_el1:0x4003C5, elr_el1:0x40001C40, esr_el1:0x9600000F, far_el1:0x41005000}, to:{pc:0x40000A00, el:1, mode:"EL1h", daif:15, sp:0x40012DA0}, ev:{kind:"exc", from:1, to:1, level:1, vec:0x200, cause:"权限故障（PAN）", page:5}});
S({ph:6, pc:0x40000A00, code:"b current_el_sync_handler → save_all → bl sync_handler_c", loc:"vector_table.S → main.c", desc:"T_PAN：置 g_fault_ok，返回 elr+4。", to:{pc:0x4000103C}, w:{x30:0x4000103C, g_fault_ok:1, g_test:0, x0:0x40001C44, x2:0x41005000}, logs:[
  L.ln("[EXC]","EC=0x25 FSC=0x0f (WnR=0)"),
  L.reg("ELR_EL1", 0x40001C40),
  L.reg("FAR_EL1", 0x41005000),
  L.ln("[OK]","PAN=1：EL1 普通 ldr 访问 EL0 可写页 -> 权限故障")
]});
S({ph:6, pc:0x4000103C, code:"msr elr_el1, x0 + restore_all + eret", loc:"vector_table.S", desc:"ERET 跳过被拦的 ldr。", to:{pc:0x40001C44, el:1, mode:"EL1h", daif:15, sp:0x40012DA0}, ev:{kind:"eret", from:1, to:1, cause:"ERET（PAN 故障修复）"}});
S({ph:6, pc:0x40001C64, code:"ldtr x25, [user_page]（非特权加载）", loc:"main.c", desc:"ldtr：以 EL0 权限显式加载——不受 PAN 拦（PAN 只拦“特权访问”，而 ldtr 主动降权，正是内核安全访问用户数据的正道）。page:5", w:{x25:0}, page:5, to:{pc:0x40001C80}, logs:[L.ln("[OK]","PAN=1：LDTR 非特权加载不受 PAN 拦")]});
S({ph:6, pc:0x40001C80, code:"msr pan, #0（恢复）", loc:"main.c", desc:"关 PAN 恢复常态。", w:{pan:0}});

S({ph:7, pc:0x40001C90, code:'bl log_step(7, "层次化属性 PXNTable")', loc:"main.c step7", desc:"STEP 7：层次化属性——上层表项一票否决下层（§2.1）。", to:{pc:0x40001C9C}, w:{x30:0x40001C9C}, logs:[L.blank(), L.step(7,"层次化属性 PXNTable：上层表一票否决(§2.1)")]});
S({ph:7, pc:0x40001C9C, code:"*(hier_page) = 0xD65F03C0（写入 ret 指令）", loc:"main.c", desc:"往 hier_page 写一条 ret 指令（L3[6] 本身 PXN=0、可执行）。page:6", w:{hierData:0xD65F03C0}, page:6});
S({ph:7, pc:0x40001CA8, code:"blr x26（跳 hier_page：PXNTable=0，可执行）", loc:"main.c", desc:"L2[8]（table 描述符）的 PXNTable=0：下层 L3[6] 自己说了算——可执行，ret 正常返回。page:6", w:{x30:0x40001CB4}, page:6, to:{pc:0x40001CB4}, logs:[L.ln("[OK]","PXNTable=0：hier_page(本身 PXN=0)可执行，ret 正常返回")]});
S({ph:7, pc:0x40001CC0, code:"L2[8] |= PXNTable（bit59）+ tlbi vmalle1", loc:"main.c", desc:"给 L2[8] 的 table 描述符置 PXNTable=1（bit59）：0x40005003 → 0x800000040005003。层次化规则：上层表的 PXNTable 对该子树“一票否决”——不管 L3 页自己 PXN 是否为 0，统统不可执行。TLB 失效后生效。", w:{l2_8:((1n<<59n)|0x40005003n)}, page:6});
S({ph:7, pc:0x40001CD8, code:"g_test = T_HIER", loc:"main.c", desc:"武装层次化测试。", w:{g_test:6}});
S({ph:7, pc:0x40001CE0, code:"blr x26（同一个函数，这次被否决）", loc:"main.c", desc:"同一条跳转：L3[6] 没变（PXN=0），但上层 L2[8].PXNTable=1 → 整个子树不可执行。page:6", to:{pc:0x41006000}, page:6, ev:{kind:"trigger", cause:"PXNTable=1 下跳可执行页"}});
S({ph:7, pc:0x41006000, hw:true, code:"【硬件】指令中止（层次化）：EL1 → EL1（+0x200）", loc:"MMU 层次化权限 + CPU", desc:"取指时 MMU 合并各级属性：L2[8].PXNTable=1 一票否决。硬件自动：ELR_EL1 ← 0x41006000；ESR_EL1 ← 0x8600000F（EC=0x21 指令中止、DFSC=0x0F 权限故障）；FAR_EL1 ← 0x41006000。", w:{spsr_el1:0x3C5, elr_el1:0x41006000, esr_el1:0x8600000F, far_el1:0x41006000}, to:{pc:0x40000A00, el:1, mode:"EL1h", daif:15, sp:0x40012DA0}, ev:{kind:"exc", from:1, to:1, level:1, vec:0x200, cause:"指令中止（PXNTable 一票否决）", page:6}});
S({ph:7, pc:0x40000A00, code:"b current_el_sync_handler → save_all → bl sync_handler_c", loc:"vector_table.S → main.c", desc:"T_HIER：同 PXN，指令中止必须整体改道——返回 hier_resume。", to:{pc:0x4000103C}, w:{x30:0x4000103C, g_fault_ok:1, g_test:0, x0:0x40001254}, logs:[
  L.ln("[EXC]","EC=0x21 FSC=0x0f (WnR=0)"),
  L.reg("ELR_EL1", 0x41006000),
  L.reg("FAR_EL1", 0x41006000),
  L.ln("[OK]","PXNTable=1：hier_page 不可执行 -> 指令中止(一票否决)")
]});
S({ph:7, pc:0x4000103C, code:"msr elr_el1, x0 + restore_all + eret（改道 hier_resume）", loc:"vector_table.S", desc:"ERET 到 hier_resume 回主流程。", to:{pc:0x40001254, el:1, mode:"EL1h", daif:15, sp:0x40012DA0}, ev:{kind:"eret", from:1, to:1, cause:"ERET（改道 hier_resume）"}});
S({ph:7, pc:0x40001CFC, code:"L2[8] &= ~PXNTable + tlbi（恢复）", loc:"main.c", desc:"清回 PXNTable=0 并失效 TLB。page:6", w:{l2_8:0x40005003n}, page:6});

S({ph:8, pc:0x40001D20, code:'bl log_step(8, "内存别名")', loc:"main.c step8", desc:"STEP 8：内存别名——同一物理地址多个虚拟映射（§11）。", to:{pc:0x40001D2C}, w:{x30:0x40001D2C}, logs:[L.blank(), L.step(8,"内存别名：同一物理地址多虚拟别名(§11)")]});
S({ph:8, pc:0x40001D2C, code:"*(normal_rw_page) = 0x12345678DEADBEEF（写 VA 0x41003000）", loc:"main.c", desc:"写 normal_rw_page（VA 0x41003000）。page:3", w:{rwData:0x12345678DEADBEEFn}, page:3});
S({ph:8, pc:0x40001D38, code:"ldr x1, [alias_page]（读 VA 0x41007000）", loc:"main.c", desc:"读 alias_page——L3[7] 输出地址也是 0x41003000：两个 VA、一个 PA。读回刚写入的值。page:7", w:{x1:0x12345678DEADBEEFn}, page:7});
S({ph:8, pc:0x40001D44, code:'bl log_reg("alias_page 读回") + 说明', loc:"main.c", desc:"别名成立。注意属性跟着 VA 走（各自查各自描述符）：两个别名属性不兼容（如一个 Device 一个 Normal）时架构不保证行为。", to:{pc:0x40001D84}, w:{x30:0x40001D84}, logs:[
  L.reg("alias_page 读回", 0x12345678DEADBEEFn),
  L.ln("[OK]","别名指向同一物理页：写 normal_rw_page，经 alias_page 读回同值"),
  L.ln("[MMU]","属性跟着 VA 走(来自转换表)；两别名属性不兼容时架构不保证行为")
]});

S({ph:9, pc:0x40001D84, code:'bl log_banner("全部验证完成")', loc:"main.c", desc:"收尾横幅。", to:{pc:0x40001D8C}, w:{x30:0x40001D8C}, logs:[
  L.blank(), L.banner("========== 全部验证完成 (默认属性 + MAIR/Device + AP/PXN + 对齐 + AF/DBM + PAN + 层次化 + 别名) =========="), L.blank()
]});
S({ph:9, pc:0x40001D8C, code:"wfe; b（无限循环）", loc:"main.c", desc:"演示结束：真实程序在 WFE 循环挂起（QEMU 中 Ctrl-C 退出）。可视化到此为止。", to:{pc:0x40001D8C}, ev:{kind:"end"}});
