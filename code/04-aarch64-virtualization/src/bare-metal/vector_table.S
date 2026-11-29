/* vector_table.S — 三张向量表：EL3、EL2(hypervisor)、EL1(guest)
 *
 * EL3 的 vector_table_el3（VBAR_EL3）：
 *   安全 EL2 执行 SMC 返回 EL3，走 +0x400（低 EL AArch64 同步）的 smc_handler。
 *
 * hypervisor 的 vector_table_el2（VBAR_EL2）：
 *   guest(EL1) 执行 WFI 因 HCR_EL2.TWI=1 陷阱到 EL2，走 +0x400（低 EL AArch64 同步）。
 *
 * guest 的 vector_table_el1（VBAR_EL1）：
 *   hypervisor 置 HCR_EL2.VI=1 生成的 vIRQ 送到 EL1，走 +0x280（当前 EL + SP_ELx IRQ）。
 */

.section .text.vector, "ax"

.macro ventry label
    b       \label
    .balign 0x80
.endm

/* ============ EL3 向量表（处理安全 EL2 的 SMC 返回）============ */
.balign 0x800
.global vector_table_el3
vector_table_el3:
    ventry  el3_unexpected_handler   /* 0x000 同步 */
    ventry  el3_unexpected_handler   /* 0x080 IRQ  */
    ventry  el3_unexpected_handler   /* 0x100 FIQ  */
    ventry  el3_unexpected_handler   /* 0x180 SError */

    ventry  el3_unexpected_handler   /* 0x200 同步 */
    ventry  el3_unexpected_handler   /* 0x280 IRQ  */
    ventry  el3_unexpected_handler   /* 0x300 FIQ  */
    ventry  el3_unexpected_handler   /* 0x380 SError */

    ventry  smc_handler              /* 0x400 低 EL AArch64 同步（SMC）*/
    ventry  el3_unexpected_handler   /* 0x480 IRQ  */
    ventry  el3_unexpected_handler   /* 0x500 FIQ  */
    ventry  el3_unexpected_handler   /* 0x580 SError */

    ventry  el3_unexpected_handler   /* 0x600 同步 */
    ventry  el3_unexpected_handler   /* 0x680 IRQ  */
    ventry  el3_unexpected_handler   /* 0x700 FIQ  */
    ventry  el3_unexpected_handler   /* 0x780 SError */

/* EL3 SMC 处理器：安全 EL2 的 SMC 回 EL3，设 NS=1 后 ERET 到 NS.EL2(hyp_entry) */
smc_handler:
    mrs     x0, scr_el3
    orr     x0, x0, #1                  /* NS=1：切到非安全状态 */
    msr     scr_el3, x0
    isb
    mov     x1, #0x3c9                   /* SPSR_EL3 = EL2h */
    msr     spsr_el3, x1
    ldr     x2, =hyp_entry               /* ELR_EL3 = NS.EL2 入口 */
    msr     elr_el3, x2
    eret                                 /* EL3 -> NS.EL2 */

el3_unexpected_handler:
    wfe
    b       el3_unexpected_handler

/* ============ EL2 hypervisor 向量表 ============ */
.balign 0x800
.global vector_table_el2
vector_table_el2:
    /* +0x000 当前 EL(EL2) + SP_EL0 */
    ventry  el2_unexpected_handler   /* 0x000 同步 */
    ventry  el2_unexpected_handler   /* 0x080 IRQ  */
    ventry  el2_unexpected_handler   /* 0x100 FIQ  */
    ventry  el2_unexpected_handler   /* 0x180 SError */

    /* +0x200 当前 EL(EL2) + SP_ELx */
    ventry  el2_unexpected_handler   /* 0x200 同步 */
    ventry  el2_unexpected_handler   /* 0x280 IRQ  */
    ventry  el2_unexpected_handler   /* 0x300 FIQ  */
    ventry  el2_unexpected_handler   /* 0x380 SError */

    /* +0x400 低 EL + AArch64 */
    ventry  sync_trap_handler        /* 0x400 同步（WFI/ID 寄存器等陷阱）*/
    ventry  el2_unexpected_handler   /* 0x480 IRQ  */
    ventry  el2_unexpected_handler   /* 0x500 FIQ  */
    ventry  el2_unexpected_handler   /* 0x580 SError */

    /* +0x600 低 EL + AArch32 */
    ventry  el2_unexpected_handler   /* 0x600 同步 */
    ventry  el2_unexpected_handler   /* 0x680 IRQ  */
    ventry  el2_unexpected_handler   /* 0x700 FIQ  */
    ventry  el2_unexpected_handler   /* 0x780 SError */

/* ============ EL1 guest 向量表 ============ */
.balign 0x800
.global vector_table_el1
vector_table_el1:
    /* +0x000 当前 EL(EL1) + SP_EL0 */
    ventry  el1_unexpected_handler   /* 0x000 同步 */
    ventry  el1_unexpected_handler   /* 0x080 IRQ  */
    ventry  el1_unexpected_handler   /* 0x100 FIQ  */
    ventry  el1_unexpected_handler   /* 0x180 SError */

    /* +0x200 当前 EL(EL1) + SP_ELx */
    ventry  el1_unexpected_handler   /* 0x200 同步 */
    ventry  guest_irq_handler        /* 0x280 IRQ（vIRQ 走这里）*/
    ventry  guest_fiq_handler        /* 0x300 FIQ（vFIQ 走这里）*/
    ventry  guest_serror_handler     /* 0x380 SError（vSError 走这里）*/

    /* +0x400 低 EL + AArch64 */
    ventry  el1_unexpected_handler   /* 0x400 同步 */
    ventry  el1_unexpected_handler   /* 0x480 IRQ  */
    ventry  el1_unexpected_handler   /* 0x500 FIQ  */
    ventry  el1_unexpected_handler   /* 0x580 SError */

    /* +0x600 低 EL + AArch32 */
    ventry  el1_unexpected_handler   /* 0x600 同步 */
    ventry  el1_unexpected_handler   /* 0x680 IRQ  */
    ventry  el1_unexpected_handler   /* 0x700 FIQ  */
    ventry  el1_unexpected_handler   /* 0x780 SError */

/* ============ 现场保存/恢复 ============ */
.macro save_all
    stp     x0,  x1,  [sp, #-16]!
    stp     x2,  x3,  [sp, #-16]!
    stp     x4,  x5,  [sp, #-16]!
    stp     x6,  x7,  [sp, #-16]!
    stp     x8,  x9,  [sp, #-16]!
    stp     x10, x11, [sp, #-16]!
    stp     x12, x13, [sp, #-16]!
    stp     x14, x15, [sp, #-16]!
    stp     x16, x17, [sp, #-16]!
    stp     x18, x29, [sp, #-16]!
    str     x30, [sp, #-16]!
.endm

.macro restore_all
    ldr     x30, [sp], #16
    ldp     x18, x29, [sp], #16
    ldp     x16, x17, [sp], #16
    ldp     x14, x15, [sp], #16
    ldp     x12, x13, [sp], #16
    ldp     x10, x11, [sp], #16
    ldp     x8,  x9,  [sp], #16
    ldp     x6,  x7,  [sp], #16
    ldp     x4,  x5,  [sp], #16
    ldp     x2,  x3,  [sp], #16
    ldp     x0,  x1,  [sp], #16
.endm

/* ============ EL2：低 EL 同步陷阱处理器（+0x400）============
 * guest 的 WFI/ID 寄存器访问等被陷阱到这里，EC 区分具体类型。 */
sync_trap_handler:
    save_all
    mrs     x0, esr_el2          /* 异常原因（EC 区分 WFI/系统寄存器陷阱等）*/
    mrs     x1, elr_el2          /* guest 触发地址 */
    bl      sync_trap_handler_c  /* C：按 EC 分发处理 */
    restore_all
    eret

/* ============ EL1：guest 的 IRQ 处理器（+0x280，收 vIRQ）============ */
guest_irq_handler:
    save_all
    bl      guest_irq_handler_c  /* C：打印"收到 vIRQ" + 屏蔽 + 置标志 */
    restore_all
    eret

/* ============ EL1：guest 的 FIQ 处理器（+0x300，收 vFIQ）============ */
guest_fiq_handler:
    save_all
    bl      guest_fiq_handler_c  /* C：打印"收到 vFIQ" + 屏蔽 + 置标志 */
    restore_all
    eret

/* ============ EL1：guest 的 SError 处理器（+0x380，收 vSError）============ */
guest_serror_handler:
    save_all
    bl      guest_serror_handler_c  /* C：打印"收到 vSError" + 屏蔽 */
    restore_all
    eret

/* ============ 未预期向量 ============ */
el2_unexpected_handler:
    bl      el2_unexpected_handler_c
hang2:
    wfe
    b       hang2

el1_unexpected_handler:
    bl      el1_unexpected_handler_c
hang1:
    wfe
    b       hang1