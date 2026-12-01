/* linker.ld — QEMU -machine virt 裸机链接脚本
 *
 * QEMU virt 的 RAM 从 0x40000000 开始，复位入口即该地址。
 * 页表/测试页放在 .bss（4KB 对齐），由恒等映射的 2MB 块覆盖。
 */
ENTRY(_start)

SECTIONS
{
    . = 0x40000000;

    .text : {
        *(.text.boot)      /* 启动代码最前 */
        *(.text.vector)    /* 向量表 0x800 对齐 */
        *(.text*)
    }

    .rodata : { *(.rodata*) }
    .data   : { *(.data*) }

    . = ALIGN(4096);
    .bss : {
        *(.bss*)
        *(COMMON)
    }

    . = ALIGN(16);
    _stack_top = . + 0x10000;   /* 64KB 栈 */
}
