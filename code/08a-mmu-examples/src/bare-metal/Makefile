# Makefile — 裸机 AArch64 MMU（EL1 stage 1）示例
# 源码在本目录，构建产物统一输出到 ../../build/bare-metal/

CROSS   ?= aarch64-linux-gnu-
CC      := $(CROSS)gcc
LD      := $(CROSS)ld
OBJDUMP := $(CROSS)objdump
QEMU    ?= qemu-system-aarch64

# -mgeneral-regs-only 禁用 FP/SIMD；march=armv8.2-a 以使用 ID_AA64MMFR2/CnP 等
CFLAGS  := -O2 -ffreestanding -nostdlib -nostartfiles -fno-stack-protector \
           -fno-pic -fno-pie -march=armv8.2-a -mgeneral-regs-only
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

# secure=on,virtualization=on：实现 EL3/EL2；boot.S 从 EL3 ERET 到 NS.EL1。
# 本示例只做 EL1 stage 1（HCR_EL2.VM=0），不需要 GIC/中断。
run: $(TARGET)
	$(QEMU) -machine virt,secure=on,virtualization=on -cpu max -nographic \
	        -monitor none -net none -kernel $(TARGET)

disasm: $(TARGET)
	$(OBJDUMP) -d --no-show-raw-insn $(TARGET) > $(OUTDIR)/kernel.dis

$(OUTDIR):
	mkdir -p $@

clean:
	rm -rf $(OUTDIR)
