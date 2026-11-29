
S({ph:0, pc:A.start, hw:true, code:"— RESET —", loc:"QEMU 复位", desc:"QEMU virt（secure=on, virtualization=on, -cpu max）上电：复位进入 EL3（Secure）。本章演示虚拟化：先经 SCR_EL3.EEL2 进入安全 EL2（§12），再进入非安全 EL2 跑 hypervisor，最后 ERET 到 EL1 guest。", to:{pc:A.start, el:3, mode:"EL3h", daif:15, secure:true, sp:0}, ev:{kind:"reset"}});
S({ph:0, pc:A.start, code:"ldr x0, =_stack_top", loc:"boot.S:17 _start", desc:"加载栈顶地址（64KB 栈，EL1/EL2 共用栈底 0x40018000）。", w:{x0:0x40018000}});
S({ph:0, pc:A.start+4, code:"mov sp, x0", loc:"boot.S:18", desc:"设 EL3 栈（EL3 恒用 SP_EL3）。", w:{spEl3:0x40018000, sp:0x40018000}});
S({ph:0, pc:A.start+8, code:"ldr x0, =vector_table_el3; msr vbar_el3, x0", loc:"boot.S:21-22", desc:"设 EL3 向量表：只有 +0x400 的 smc_handler 有用（安全 EL2 的 SMC 返回时走它）。", w:{x0:0x40000800, vbar_el3:0x40000800}});
S({ph:0, pc:A.start+16, code:"ldr x1, =((1<<18)|(1<<10)|(1<<8)); msr scr_el3, x1", loc:"boot.S:30-31", desc:"SCR_EL3 = 0x40500：EEL2(bit18)=1 启用安全 EL2（FEAT_SEL2，§12）；RW(bit10)=1 下一级 AArch64；HCE(bit8)=1 使能 HVC（§11 嵌套虚拟化用）；NS(bit0)=0 先留在 Secure。", w:{x1:0x40500, scr_el3:0x40500}});
S({ph:0, pc:A.start+24, code:"mov x2, #0x3c9; msr spsr_el3, x2", loc:"boot.S:34-35", desc:"SPSR_EL3 = 0x3C9：目标状态 EL2h + DAIF 全屏蔽（引导期不收中断）。", w:{x2:0x3C9, spsr_el3:0x3C9}});
S({ph:0, pc:A.start+32, code:"ldr x3, =secure_el2_entry; msr elr_el3, x3", loc:"boot.S:36-37", desc:"ELR_EL3 = 0x40002EB4：ERET 目标为安全 EL2 入口。", w:{x3:0x40002EB4, elr_el3:0x40002EB4}});
S({ph:0, pc:A.start+40, code:"eret", loc:"boot.S:38", desc:"EL3 → 安全 EL2（S.EL2）：因 SCR_EL3.EEL2=1，EL2 可以在 Secure 状态运行（无 EEL2 时 ERET 到 EL2 会陷入 Non-secure）。SP 切到 SP_EL2（尚未设置，为 0）。", to:{pc:A.sel2e, el:2, mode:"EL2h", daif:15, sp:0}, ev:{kind:"eret", from:3, to:2, cause:"ERET（进安全 EL2，§12）"}});

S({ph:1, pc:A.sel2e, code:"smc #0", loc:"main.c:177 secure_el2_entry", desc:"安全 EL2 侧的唯一动作：SMC 回 EL3。S.EL2 是安全态，UART（0x09000000）属于 NS 设备，安全态直接写会走 Secure 映射出问题，所以打印全部放到 NS.EL2 的 hyp_report。", to:{pc:A.sel2e}, ev:{kind:"trigger", cause:"SMC #0（从 S.EL2）"}});
S({ph:1, pc:A.sel2e, hw:true, code:"【硬件】异常入口：S.EL2 → EL3", loc:"CPU 自动", desc:"硬件自动：PSTATE → SPSR_EL3（EL2h，DAIF 全屏蔽）；ELR_EL3 ← PC+4 = 0x40002EB8；ESR_EL3 ← EC=0x17(SMC)、IL=1、imm=0；查 VBAR_EL3+0x400（低 EL、AArch64、同步）取向量。", w:{spsr_el3:0x3C9, elr_el3:0x40002EB8, esr_el3:0x5E000000}, to:{pc:A.smcSlot, el:3, mode:"EL3h", daif:15, sp:0x40018000}, ev:{kind:"exc", from:2, to:3, level:3, vec:0x400, cause:"SMC #0（从 S.EL2）"}});
S({ph:1, pc:A.smcSlot, code:"b smc_handler", loc:"vector_table.S:34 (+0x400)", desc:"向量槽 +0x400 跳到 EL3 的 SMC 处理器。", to:{pc:A.smcH}});
S({ph:1, pc:A.smcH, code:"mrs x0, scr_el3; orr x0, x0, #1; msr scr_el3, x0", loc:"vector_table.S:46-48 smc_handler", desc:"SCR_EL3.NS ← 1：下一次 ERET 将切到 Non-secure 世界。安全状态的切换只能发生在 EL3。", w:{x0:0x40501, scr_el3:0x40501}});
S({ph:1, pc:A.smcH+16, code:"mov x1, #0x3c9; msr spsr_el3, x1", loc:"vector_table.S:50-51", desc:"目标状态：NS.EL2 的 EL2h。", w:{x1:0x3C9, spsr_el3:0x3C9}});
S({ph:1, pc:A.smcH+24, code:"ldr x2, =hyp_entry; msr elr_el3, x2", loc:"vector_table.S:52-53", desc:"ELR_EL3 = hyp_entry（NS.EL2 hypervisor 入口）。", w:{x2:0x4000002C, elr_el3:0x4000002C}});
S({ph:1, pc:A.smcH+32, code:"eret", loc:"vector_table.S:54", desc:"EL3 → 非安全 EL2（NS.EL2）：安全状态随 ERET 切换。从此在 Non-secure 跑 Type-1 hypervisor。", to:{pc:A.hyp, el:2, mode:"EL2h", daif:15, sp:0, secure:false}, ev:{kind:"eret", from:3, to:2, cause:"ERET（切 Non-secure 进 NS.EL2）"}});

S({ph:2, pc:A.hyp, code:"ldr x0, =_stack_top", loc:"boot.S:46 hyp_entry", desc:"hypervisor 准备自己的栈。", w:{x0:0x40018000}});
S({ph:2, pc:A.hyp+4, code:"msr spsel, #1", loc:"boot.S:47", desc:"SPSel=1：当前 SP 用 SP_ELx（EL2 即 SP_EL2）。"});
S({ph:2, pc:A.hyp+8, code:"mov sp, x0", loc:"boot.S:48", desc:"设 SP_EL2 = 0x40018000（与 EL3/EL1 共用栈底，时序上互不嵌套）。", w:{spEl2:0x40018000, sp:0x40018000}});
S({ph:2, pc:A.hyp+12, code:"ldr x0, =vector_table_el2; msr vbar_el2, x0", loc:"boot.S:51-52", desc:"设 hypervisor 向量表：+0x400（低 EL 同步）是 sync_trap_handler，接住 guest 的所有陷阱。", w:{x0:0x40001800, vbar_el2:0x40001800}});
S({ph:2, pc:A.hyp+20, code:"ldr x0, =0x80042038; msr hcr_el2, x0", loc:"boot.S:60-61", desc:"HCR_EL2 = 0x80042038（hypervisor 的总开关）：RW=1（EL1 为 AArch64）；TID3=1（读 ID group3 寄存器陷阱，§7.1）；TWI=1（WFI 陷阱，§7）；AMO/IMO/FMO=1（使能 vSError/vIRQ/vFIQ 送往 EL1，§8）。", w:{x0:0x80042038, hcr_el2:0x80042038}});
S({ph:2, pc:A.hyp+28, code:"ldr x0, =0x411FD073; msr vpidr_el2, x0", loc:"boot.S:64-65", desc:"VPIDR_EL2：guest 读 MIDR_EL1 时看到的虚拟处理器 ID（伪装成 Cortex-A57，0x411FD073）——不用陷阱就能给 guest 假身份（§7.2）。", w:{x0:0x411FD073, vpidr_el2:0x411FD073}});
S({ph:2, pc:A.hyp+36, code:"ldr x0, =0xC0A80001; msr vmpidr_el2, x0", loc:"boot.S:66-67", desc:"VMPIDR_EL2：guest 读 MPIDR_EL1 时看到的虚拟亲和值（U=1 单处理器伪装 + 伪造 Aff0/Aff2）。", w:{x0:0xC0A80001, vmpidr_el2:0xC0A80001}});
S({ph:2, pc:A.hyp+44, code:"ldr x0, =0x10000; msr cntvoff_el2, x0", loc:"boot.S:70-71", desc:"CNTVOFF_EL2 = 0x10000：虚拟计数器偏移（§9）。guest 读 CNTVCT 得到“物理计数 − 偏移”，让各 vCPU 感受各自独立的时钟。", w:{x0:0x10000, cntvoff_el2:0x10000}});
S({ph:2, pc:A.hyp+52, code:"ldr x1, =_stack_top; msr sp_el1, x1", loc:"boot.S:74-75", desc:"提前设好 guest 的栈 SP_EL1（EL1 自己的 mov sp 也行，这里在 EL2 先配好）。", w:{x1:0x40018000, spEl1:0x40018000}});
S({ph:2, pc:A.hyp+60, code:"ldr x1, =vector_table_el1; msr vbar_el1, x1", loc:"boot.S:76-77", desc:"设 guest 向量表：+0x280/+0x300/+0x380 是 vIRQ/vFIQ/vSError 处理器（当前 EL + SP_ELx 组——虚拟中断“发生”在 EL1 自身）。", w:{x1:0x40002000, vbar_el1:0x40002000}});
S({ph:2, pc:A.hyp+68, code:"mov x2, #0x3c5; msr spsr_el2, x2", loc:"boot.S:80-81", desc:"SPSR_EL2 = 0x3C5：目标状态 EL1h + DAIF 全屏蔽。", w:{x2:0x3C5, spsr_el2:0x3C5}});
S({ph:2, pc:A.hyp+76, code:"ldr x3, =guest_entry; msr elr_el2, x3", loc:"boot.S:84-85", desc:"ELR_EL2 = guest_entry：ERET 进入 guest。", w:{x3:0x40003534, elr_el2:0x40003534}});
S({ph:2, pc:A.hyp+80, code:"bl hyp_report", loc:"boot.S:88 → main.c:187", desc:"打印 hypervisor 配置：横幅、HCR_EL2/VPIDR/VMPIDR/CNTVOFF 寄存器值，并检查 ID_AA64PFR0.SEL2=1（§12 特性存在）。", to:{pc:0x40000084}, w:{x30:0x40000084}, logs:[
  L.blank(), L.banner("========== AArch64 虚拟化验证 启动 =========="), L.blank(),
  L.kv("Machine:", "virt (secure=on, virtualization=on)"),
  L.kv("Hypervisor:", "EL2（独立式 Type 1）"),
  L.ln("[EL2]","当前级别 EL2（非安全 hypervisor，NS.EL2）"),
  L.ln("[REG]","ID_AA64PFR0.SEL2 = 0x0000000000000001"),
  L.ln("[EL2]","§12：SCR_EL3.EEL2=1 已使能安全 EL2（FEAT_SEL2），已从 S.EL2 返回 NS.EL2"),
  L.ln("[REG]","HCR_EL2   = 0x0000000080042038"),
  L.ln("[REG]","VPIDR_EL2 = 0x00000000411fd073"),
  L.ln("[REG]","VMPIDR_EL2 = 0x00000000c0a80001"),
  L.ln("[REG]","CNTVOFF_EL2 = 0x0000000000010000"),
  L.ln("[EL2]","已配 HCR_EL2(TWI/TID3/FMO/IMO/AMO)、VPIDR/VMPIDR、CNTVOFF，ERET 到 guest")
]});
S({ph:2, pc:0x40003000, code:"（hyp_report 内）mrs hcr_el2; orr #E2H(bit34); msr hcr_el2", loc:"main.c:214-217 VHE 演示", desc:"VHE（§10.3）演示第一步：置 HCR_EL2.E2H=1。E2H 使 EL2 直接复用 _EL1 编码的寄存器——运行在 EL2 的“host 内核”无需两套寄存器名。", w:{hcr_el2:0x400842038}});
S({ph:2, pc:0x40003008, code:"msr ttbr0_el1, 0x1234（重定向 → TTBR0_EL2）", loc:"main.c:218", desc:"写 TTBR0_EL1=0x1234：E2H=1 时这条指令访问的是 TTBR0_EL2（寄存器重定向）！这是 VHE 的核心效果。", w:{ttbr0_el2:0x1234}, logs:[
  L.ln("[EL2]","VHE 演示：E2H=1，写 TTBR0_EL1 重定向到 TTBR0_EL2")
]});
S({ph:2, pc:0x4000300C, code:"mrs x5, ttbr0_el2; 清 E2H 恢复", loc:"main.c:219-224", desc:"读回 TTBR0_EL2 = 0x1234（证明写确实落到了 _EL2 寄存器），然后清 E2H 恢复普通 EL2 模式。", w:{x5:0x1234, hcr_el2:0x80042038}, logs:[
  L.ln("[REG]","TTBR0_EL2 = 0x0000000000001234"),
  L.ln("[EL2]","清 E2H 恢复")
], to:{pc:0x40000084}});
S({ph:2, pc:0x40000084, code:"bl el2_stage2_setup", loc:"boot.S:91 → main.c:314", desc:"建 stage 2 页表（§6）：L1 表只映射两个 1GB IPA 块（0x0 外设区、0x40000000 代码栈），故意不映射 0x80000000 用于演示 fault。设 VTCR_EL2（T0SZ=25/SL0=1/TG0=4KB）、VTTBR_EL2（表基址+VMID=0），最后 HCR_EL2.VM=1 使能 stage 2。", to:{pc:0x40000088}, w:{x30:0x40000088, s2e0:0x4FD, s2e1:0x400004FD, vtcr_el2:0x1759, vttbr_el2:0x40007000, hcr_el2:0x80042039}, logs:[
  L.ln("[EL2]","已建 stage2 页表(仅映射 IPA 0x40000000)并 HCR_EL2.VM=1 使能")
]});
S({ph:2, pc:0x40000088, code:"eret", loc:"boot.S:94", desc:"NS.EL2 → EL1（guest）：PSTATE ← SPSR_EL2（EL1h、DAIF 全屏蔽），PC ← ELR_EL2 = guest_entry。从此 guest 的内存访问都要过 stage2，WFI/ID 寄存器访问都会陷阱回 EL2。", to:{pc:A.guest, el:1, mode:"EL1h", daif:15, sp:0x40018000}, ev:{kind:"eret", from:2, to:1, cause:"ERET（进入 guest）"}});
