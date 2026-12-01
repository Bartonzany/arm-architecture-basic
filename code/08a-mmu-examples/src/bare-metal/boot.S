/* boot.S — 从 EL3 进入非安全 EL1，并初始化虚拟化相关的 VMID
 *
 * QEMU -machine virt,secure=on,virtualization=on 复位进入 EL3（Secure）。
 * 本示例只做 EL1 stage 1 的 MMU，所以直接 ERET 到 NS.EL1：
 *   - SCR_EL3.NS=1 / RW=1：目标为非安全、AArch64
 *   - SPSR_EL3=EL1h：目标 EL1，使用 SP_EL1
 *   - 在 EL3 先把 VTTBR_EL2.VMID 设成一个已知值（§4.5）
 */

.section .text.boot, "ax"
.global _start

_start:
    /* EL3 栈 */
    ldr     x0, =_stack_top
    mov     sp, x0

    /* EL1 向量表（之后在 EL1 里也可以重设） */
    ldr     x0, =vector_table
    msr     vbar_el1, x0

    /* SCR_EL3：NS=1、RW=1（ERET 到非安全 EL1） */
    mov     x0, #((1 << 10) | (1 << 0))
    msr     scr_el3, x0

    /* HCR_EL2.RW=1：EL1 使用 AArch64（EL3 直接 ERET 到 EL1 时也必须设置） */
    mov     x0, #(1 << 31)
    msr     hcr_el2, x0

    /* VTTBR_EL2：VMID=0x55、BADDR=0（本例不开 stage2，但 VMID 仍用于 TLB 标记） */
    mov     x1, #0x55
    lsl     x1, x1, #48
    msr     vttbr_el2, x1
    mrs     x1, vttbr_el2
    ldr     x2, =g_vttbr
    str     x1, [x2]

    /* 预置 SP_EL1，ERET 后 EL1h 直接使用它 */
    ldr     x0, =_stack_top
    msr     sp_el1, x0

    /* SPSR_EL3：EL1h + DAIF 全屏蔽 */
    mov     x0, #0x3c5
    msr     spsr_el3, x0

    /* ELR_EL3：EL1 入口 */
    ldr     x0, =el1_entry
    msr     elr_el3, x0
    eret

el1_entry:
    msr     spsel, #1
    ldr     x0, =_stack_top
    mov     sp, x0
    bl      main

hang:
    wfe
    b       hang
