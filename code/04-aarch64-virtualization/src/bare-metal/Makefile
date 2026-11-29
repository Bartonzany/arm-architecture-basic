# Makefile — EL2 裸机虚拟化陷阱示例
# 产物输出到 ../../build/bare-metal/

CROSS   ?= aarch64-linux-gnu-
CC      := $(CROSS)gcc
LD      := $(CROSS)ld
OBJDUMP := $(CROSS)objdump
QEMU    ?= qemu-system-aarch64

# -mgeneral-regs-only：本示例不使能 CPACR 的 FP/SIMD，禁止编译器用 FP 寄存器
# NO_COLOR=1 编译期定义 -DNO_COLOR，关闭串口日志颜色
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

# secure=on 使 PE 从 EL3 启动（演示 §12 安全 EL2）；virtualization=on 支持 EL2；
# -cpu max 支持 VHE（§10）/SEL2（§12）等特性。程序末尾死循环，按 Ctrl-C 退出。
run: $(TARGET)
	$(QEMU) -machine virt,secure=on,virtualization=on -cpu max -nographic \
	        -monitor none -net none -kernel $(TARGET)

disasm: $(TARGET)
	$(OBJDUMP) -d --no-show-raw-insn $(TARGET) > $(OUTDIR)/kernel.dis

$(OUTDIR):
	mkdir -p $@

clean:
	rm -rf $(OUTDIR)