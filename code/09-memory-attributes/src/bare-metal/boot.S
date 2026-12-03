/* boot.S — 从 EL3 进入非安全 EL1
 *
 * QEMU -machine virt,secure=on,virtualization=on 复位进入 EL3（Secure）。
 * 本示例只做 EL1 stage 1 的内存属性，所以直接 ERET 到 NS.EL1：
 *   - SCR_EL3.NS=1 / RW=1：目标为非安全、AArch64
 *   - HCR_EL2.RW=1：EL1 使用 AArch64（有 EL2 时必需）
 *   - SPSR_EL3=EL1h：目标 EL1，使用 SP_EL1
 *
 * 复位后 SCTLR_EL1.M=0，MMU 关闭——此时所有数据访问按 Device-nGnRnE 处理（§2.2），
 * main 里第一步会把这条"默认属性"读出来印证，再建表、开 MMU 把自己从默认值里"解救"出来。
 */

.section .text.boot, "ax"
.global _start

_start:
    /* EL3 栈 */
    ldr     x0, =_stack_top
    mov     sp, x0

    /* EL1 向量表（进入 EL1 后用） */
    ldr     x0, =vector_table
    msr     vbar_el1, x0

    /* SCR_EL3：NS=1、RW=1（ERET 到非安全 EL1） */
    mov     x0, #((1 << 10) | (1 << 0))
    msr     scr_el3, x0

    /* HCR_EL2.RW=1：EL1 使用 AArch64 */
    mov     x0, #(1 << 31)
    msr     hcr_el2, x0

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