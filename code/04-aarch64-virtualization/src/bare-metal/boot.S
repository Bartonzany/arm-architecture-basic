/* boot.S — EL3 裸机启动：先演示安全 EL2（§12），再切入 NS.EL2 跑 hypervisor 演示
 *
 * QEMU -machine virt,secure=on,virtualization=on 复位进入 EL3（已验证）。
 *
 * 启动流程：
 *   1. EL3 设 SCR_EL3.EEL2=1（启用安全 EL2）+ RW=1，ERET 到安全 EL2（§12 演示）。
 *   2. 安全 EL2 打印后 SMC 回 EL3。
 *   3. EL3 的 SMC 处理器设 SCR_EL3.NS=1，ERET 到 NS.EL2（hyp_entry）。
 *   4. hyp_entry 配 HCR_EL2/VPIDR/VMPIDR/CNTVOFF 后 ERET 到 guest(EL1)。
 */

.section .text.boot, "ax"
.global _start

_start:
    /* 1. EL3 栈（EL3 恒用 SP_EL3，即当前 sp） */
    ldr     x0, =_stack_top
    mov     sp, x0

    /* 2. EL3 向量表（处理安全 EL2 的 SMC 返回） */
    ldr     x0, =vector_table_el3
    msr     vbar_el3, x0

    /* 3. SCR_EL3：
     *    bit18 EEL2 = 1 -> 启用安全 EL2（§12）
     *    bit10 RW   = 1 -> 下一级 EL2 用 AArch64
     *    bit8  HCE  = 1 -> 使能 HVC（§11 嵌套虚拟化用）
     *    NS(bit0)   = 0 -> 先留在 Secure，进安全 EL2
     */
    ldr     x1, =((1 << 18) | (1 << 10) | (1 << 8))   // EEL2 | RW | HCE
    msr     scr_el3, x1

    /* 4. SPSR_EL3 = EL2h + AArch64，ELR_EL3 = 安全 EL2 入口，ERET 进入安全 EL2 */
    mov     x2, #0x3c9
    msr     spsr_el3, x2
    ldr     x3, =secure_el2_entry
    msr     elr_el3, x3
    eret                                    // EL3 -> S.EL2（§12 演示）

/* ============ NS.EL2（hypervisor）============
 * 由 EL3 的 SMC 处理器 ERET 进入（SCR_EL3.NS 已置 1）。
 */
.global hyp_entry
hyp_entry:
    /* 1. hypervisor 栈（SP_EL2） */
    ldr     x0, =_stack_top
    msr     spsel, #1                      // SPSel=1 -> 用 SP_EL2
    mov     sp, x0

    /* 2. hypervisor 向量表 */
    ldr     x0, =vector_table_el2
    msr     vbar_el2, x0

    /* 3. HCR_EL2：
     *    bit31 RW   = 1：低 EL 用 AArch64
     *    bit18 TID3 = 1：EL1 读 ID group3 陷阱到 EL2（§7.1）
     *    bit13 TWI  = 1：EL0/1 执行 WFI 陷阱到 EL2
     *    bit5/4/3 AMO/IMO/FMO = 1：使能 EL1 收 vSError/vIRQ/vFIQ
     */
    ldr     x0, =0x80042038
    msr     hcr_el2, x0

    /* 4. 虚拟寄存器值（§7.2） */
    ldr     x0, =0x411FD073                // VPIDR_EL2
    msr     vpidr_el2, x0
    ldr     x0, =0x00000000C0A80001        // VMPIDR_EL2
    msr     vmpidr_el2, x0

    /* 5. 虚拟计数器偏移（§9） */
    ldr     x0, =0x10000
    msr     cntvoff_el2, x0

    /* 6. guest 栈（SP_EL1）与 guest 向量表 */
    ldr     x1, =_stack_top
    msr     sp_el1, x1
    ldr     x1, =vector_table_el1
    msr     vbar_el1, x1

    /* 7. SPSR_EL2 = EL1h，DAIF 全屏蔽 */
    mov     x2, #0x3c5
    msr     spsr_el2, x2

    /* 8. ELR_EL2 = guest 入口 */
    ldr     x3, =guest_entry
    msr     elr_el2, x3

    /* 9. 打印 hypervisor 配置 + VHE 演示（§10） */
    bl      hyp_report

    /* 10. 建 stage2 页表并 HCR_EL2.VM=1 使能（§6） */
    bl      el2_stage2_setup

    /* 11. ERET 进入 guest(EL1) */
    eret

hang:
    wfe
    b       hang