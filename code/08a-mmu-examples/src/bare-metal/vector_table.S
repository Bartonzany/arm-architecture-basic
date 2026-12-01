/* vector_table.S — EL1 向量表（16 入口）
 *
 * 程序在 EL1h（SPSel=1）运行，同步异常（数据中止）命中
 * “当前 EL + SP_ELx”组的 +0x200 槽，进入 sync_handler。
 */

.section .text.vector, "ax"
.balign 0x800
.global vector_table

.macro ventry label
    b       \label
    .balign 0x80
.endm

vector_table:
    /* +0x000 当前 EL + SP_EL0 */
    ventry  default_handler     /* +0x000 同步 */
    ventry  default_handler     /* +0x080 IRQ  */
    ventry  default_handler     /* +0x100 FIQ  */
    ventry  default_handler     /* +0x180 SError */

    /* +0x200 当前 EL + SP_ELx（EL1h 走这组） */
    ventry  sync_handler        /* +0x200 同步（数据中止） */
    ventry  default_handler     /* +0x280 IRQ  */
    ventry  default_handler     /* +0x300 FIQ  */
    ventry  default_handler     /* +0x380 SError */

    /* +0x400 低 EL + AArch64 */
    ventry  default_handler     /* +0x400 同步 */
    ventry  default_handler     /* +0x480 IRQ  */
    ventry  default_handler     /* +0x500 FIQ  */
    ventry  default_handler     /* +0x580 SError */

    /* +0x600 低 EL + AArch32 */
    ventry  default_handler     /* +0x600 同步 */
    ventry  default_handler     /* +0x680 IRQ  */
    ventry  default_handler     /* +0x700 FIQ  */
    ventry  default_handler     /* +0x780 SError */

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

/* 同步异常：把 ESR/FAR/ELR 交给 C 处理（C 会 ELR+4 跳过 fault 指令） */
sync_handler:
    save_all
    mrs     x0, esr_el1
    mrs     x1, far_el1
    mrs     x2, elr_el1
    bl      sync_handler_c
    restore_all
    eret

/* 未预期异常：打印后死循环 */
default_handler:
    save_all
    bl      unexpected_handler_c
    restore_all
    eret
