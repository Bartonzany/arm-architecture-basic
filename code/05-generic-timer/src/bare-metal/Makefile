# Makefile — 裸机 Arm 通用定时器验证示例（EL3，参考 ARM 官方 generic_timer）
# 源码在本目录，构建产物统一输出到 ../../build/bare-metal/

CROSS   ?= aarch64-linux-gnu-
CC      := $(CROSS)gcc
LD      := $(CROSS)ld
OBJDUMP := $(CROSS)objdump
QEMU    ?= qemu-system-aarch64

# -mgeneral-regs-only 禁用 FP/SIMD 寄存器（本示例不改 CPTR_EL3 使能 FP）。
CFLAGS  := -O2 -ffreestanding -nostdlib -nostartfiles -fno-stack-protector \
           -fno-pic -fno-pie -march=armv8-a -mgeneral-regs-only
ifneq ($(NO_COLOR),)
CFLAGS  += -DNO_COLOR
endif

SRCDIR  := .
OUTDIR  := ../../build/bare-metal

OBJS    := $(OUTDIR)/boot.o $(OUTDIR)/vector_table.o $(OUTDIR)/main.o
TARGET  := $(OUTDIR)/kernel.elf

.PHONY: all build run disasm clean

all: build

build: $(TARGET)

$(TARGET): $(OBJS)
	$(LD) -T $(SRCDIR)/linker.ld -o $@ $(OBJS)

$(OUTDIR)/%.o: $(SRCDIR)/%.S | $(OUTDIR)
	$(CC) $(CFLAGS) -c $< -o $@

$(OUTDIR)/%.o: $(SRCDIR)/%.c | $(OUTDIR)
	$(CC) $(CFLAGS) -c $< -o $@

# 关键：-machine virt,secure=on,virtualization=on 使 CPU 复位进入 EL3（Secure 世界），
# 同时实现 EL2，才能从 EL3 访问 CNTVOFF_EL2、演示定时器虚拟化；gicv2 让示例用
# GICD/GICC MMIO；定时器中断配成 Group0（FIQ）路由到 EL3。
# -device sbsa-gwdt 提供外部 MMIO 定时器（INTID 42），用于验证「外部定时器」。程序末尾死循环，随时退出。
run: $(TARGET)
	$(QEMU) -machine virt,secure=on,virtualization=on,gic-version=2 -cpu cortex-a53 -nographic \
	        -device sbsa-gwdt -monitor none -net none -kernel $(TARGET)

disasm: $(TARGET)
	$(OBJDUMP) -d --no-show-raw-insn $(TARGET) > $(OUTDIR)/kernel.dis

$(OUTDIR):
	mkdir -p $@

clean:
	rm -rf $(OUTDIR)