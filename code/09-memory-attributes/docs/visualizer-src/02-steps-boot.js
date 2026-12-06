
S({ph:0, pc:A.start, hw:true, code:"— RESET —", loc:"QEMU 复位", desc:"QEMU virt（secure=on, virtualization=on, -cpu max）上电：复位进入 EL3（Secure）。本示例只做 EL1 stage 1 内存属性：boot.S 直接 ERET 到非安全 EL1。此时 MMU 关闭——所有数据访问按 Device-nGnRnE（§2.2 默认属性），main 的第一步会把这条默认属性读出来印证。", to:{pc:A.start, el:3, mode:"EL3h", daif:15, secure:true, sp:0}, ev:{kind:"reset"}});
S({ph:0, pc:A.start, code:"ldr x0, =_stack_top", loc:"boot.S:18 _start", desc:"EL3 栈顶（64KB，0x40012DA0）。", w:{x0:0x40012DA0}});
S({ph:0, pc:A.start+4, code:"mov sp, x0", loc:"boot.S:19", desc:"设 SP_EL3。", w:{spEl3:0x40012DA0, sp:0x40012DA0}});
S({ph:0, pc:A.start+8, code:"ldr x0, =vector_table; msr vbar_el1, x0", loc:"boot.S:22-23", desc:"提前设好 EL1 向量表：+0x200 是 current_el_sync_handler，各属性故障都进它。", w:{x0:0x40000800, vbar_el1:0x40000800}});
S({ph:0, pc:A.start+16, code:"mov x0, #((1<<10)|(1<<0)); msr scr_el3, x0", loc:"boot.S:26-27", desc:"SCR_EL3 = 0x401：RW=1（下一级 AArch64）+ NS=1（ERET 后进非安全世界）。", w:{x0:0x401, scr_el3:0x401}});
S({ph:0, pc:A.start+24, code:"mov x0, #(1 << 31); msr hcr_el2, x0", loc:"boot.S:30-31", desc:"HCR_EL2.RW=1：EL1 使用 AArch64（不进 EL2，但路过 EL2 下降时必须配）。", w:{x0:0x80000000, hcr_el2:0x80000000}});
S({ph:0, pc:A.start+32, code:"ldr x0, =_stack_top; msr sp_el1, x0", loc:"boot.S:34-35", desc:"预置 SP_EL1：ERET 后 EL1h 直接使用它。", w:{x0:0x40012DA0, spEl1:0x40012DA0}});
S({ph:0, pc:A.start+40, code:"mov x0, #0x3c5; msr spsr_el3, x0", loc:"boot.S:38-39", desc:"SPSR_EL3 = 0x3C5：目标 NS.EL1 的 EL1h + DAIF 全屏蔽。", w:{x0:0x3C5, spsr_el3:0x3C5}});
S({ph:0, pc:A.start+48, code:"ldr x0, =el1_entry; msr elr_el3, x0", loc:"boot.S:42-43", desc:"ELR_EL3 = el1_entry。", w:{x0:0x4000003C, elr_el3:0x4000003C}});
S({ph:0, pc:A.start+56, code:"eret", loc:"boot.S:44", desc:"EL3 → NS.EL1：一次 ERET 跨两级下降（EL3→EL2→EL1 由 SCR/HCR 的位在硬件里合并生效）。MMU 仍关闭。", to:{pc:A.el1e, el:1, mode:"EL1h", daif:15, sp:0x40012DA0, secure:false}, ev:{kind:"eret", from:3, to:1, cause:"ERET（EL3 → NS.EL1）"}});
S({ph:0, pc:A.el1e, code:"msr spsel, #1; ldr x0, =_stack_top; mov sp, x0", loc:"boot.S:47-49 el1_entry", desc:"SPSel=1（用 SP_ELx），设 EL1 栈。", w:{x0:0x40012DA0, sp:0x40012DA0}});
S({ph:0, pc:A.el1e+12, code:"bl main", loc:"boot.S:50 → main.c", desc:"进入 C 主流程。", to:{pc:A.main}, w:{x30:0x40000050}, logs:[
  L.blank(), L.banner("========== AArch64 内存属性与特性 验证 启动 =========="), L.blank(),
  L.kv("Machine", "virt (secure=on, virtualization=on)"),
  L.kv("Stage", "Stage 1 only (HCR_EL2.VM=0)"),
  L.kv("Granule", "4KB")
]});

S({ph:1, pc:0x400017B0, code:'bl log_step(1, "引导")', loc:"main.c step1", desc:"STEP 1：引导——一个阶段串起四件事：读默认属性（§2.2）→ 建 MAIR 槽（§5）→ 建三级表（§6）→ 开 MMU。", to:{pc:0x400017C8}, w:{x30:0x400017C8}, logs:[L.blank(), L.step(1,"引导：默认属性 + MAIR + 建表 + 开 MMU(§2.2/§3/§4/§5/§6)")]});
S({ph:1, pc:0x400017C8, code:"mrs sctlr_el1（开 MMU 前）+ 说明", loc:"main.c step1", bf:"sctlr_el1", desc:"读出复位后的 SCTLR_EL1 = 0x00C50838（M=0）。MMU 关：没有转换表可查，所有数据访问一律按 Device-nGnRnE 处理（最严格：不聚合、不重排、不缓存）；取指可缓存性由 SCTLR.I 决定；权限默认全开。寄存器首次被程序访问——复位值从这一步起进入右侧面板与位域视图的展示。", to:{pc:0x40001800}, w:{x30:0x40001800, sctlr_el1:0xC50838}, logs:[
  L.reg("SCTLR_EL1", 0xC50838),
  L.ln("[MMU]","SCTLR.M=0：MMU 关，所有数据访问按 Device-nGnRnE 处理"),
  L.ln("[MMU]","取指按 SCTLR.I 决定可缓存性；权限默认全开(无表可查)")
]});
S({ph:1, pc:0x40001800, code:"zero_table(L1/L2/L3)（3 × 512 项清零）", loc:"main.c build_page_tables", desc:"先清零三张表（各 4KB/512 项）：L1@0x40003000、L2@0x40004000、L3@0x40005000。全零描述符 = 无效（bit0=0），访问即 Translation fault。"});
S({ph:1, pc:0x40001880, code:"L1[0] = block_device(0)（1GB Device 块）", loc:"main.c", desc:"L1[0]：0x0–0x3FFF_FFFF 恒等映射为 1GB 块（block_device 助手构造）：AttrIndx=0（查 MAIR[0]=0x00 → Device-nGnRnE），AF=1，AP=00（EL1 读写），PXN|UXN=1（不可执行）。UART(0x09000000)/GIC 等 MMIO 都在这段。", w:{l1_0:((1n<<54n)|(1n<<53n)|0x401n)}});
S({ph:1, pc:0x40001890, code:"L1[1] = 0x40004003（table → L2）", loc:"main.c", desc:"L1[1]：0x40000000–0x7FFF_FFFF 走二级表（RAM 区）。", w:{l1_1:0x40004003}});
S({ph:1, pc:0x400018A4, code:"L2[i] = block_normal(pa)（2MB Normal 块 × 512）", loc:"main.c", desc:"L2 全表 512 项（block_normal 助手）：每项 2MB 恒等块，AttrIndx=1（MAIR[1]=0xFF → Normal WB/WA），AF=1，AP=00。覆盖 0x4000_0000–0x7FFF_FFFF——内核代码/数据/栈在首个 2MB 里。", w:{l2_blk:0x40000405}});
S({ph:1, pc:0x400018C8, code:"L2[8] = 0x40005003（table → L3）", loc:"main.c", desc:"L2[8]：0x4100_0000 起的 2MB 区改走三级表，逐个 4KB 页挂不同属性——8 个测试页的舞台。", w:{l2_8:0x40005003n}});
S({ph:1, pc:0x400018DC, code:"L3[0..3]：page_ro / page_pxn / page_af0 / page_rw", loc:"main.c", desc:"L3[0] read_only_page（page_ro）：AP=10（EL1 只读）。L3[1] exec_never_page（page_pxn）：PXN=1。L3[2] af_page（page_af0）：故意不带 AF 位。L3[3] normal_rw_page（page_rw）：普通读写页。全部 AttrIndx=1（Normal WB/WA）、page 描述符（bit1:0=11）。", w:{l3_0:0x41000487n, l3_1:((1n<<53n)|0x41001407n), l3_2:0x41002007n, l3_3:0x41003407n}});
S({ph:1, pc:0x400018F8, code:"L3[4..7]：page_dbm / page_user / hier / 别名", loc:"main.c", desc:"L3[4] dbm_page（page_dbm）：DBM=1（bit51，初始“干净”）。L3[5] user_page（page_user）：AP=01（EL0/EL1 都可读写）。L3[6] hier_page：本身可执行（PXN=0，演示层次化）。L3[7] alias_page：输出地址指向 normal_rw_page 的物理地址 0x41003000——同一物理页两个虚拟地址！VA 0x41007000 → L3[7] → PA 0x41003000。", w:{l3_4:((1n<<51n)|0x41004407n), l3_5:0x41005447n, l3_6:0x41006407n, l3_7:0x41003407n}});
S({ph:1, pc:A.mair, code:"msr mair_el1, 0xC44FF00", loc:"main.c enable_mmu", desc:"MAIR_EL1 = 0x0C44FF00：四个属性槽——[0]=0x00 Device-nGnRnE（MMIO 最严）、[1]=0xFF Normal WB/WA（RAM）、[2]=0x44 Normal NC（非缓存）、[3]=0x0C Device-GRE（可聚合/重排）。描述符里只存 3 位 AttrIndx 间接引用它们（§5：一张 8 槽属性表 + 页表里的 3 位索引）。", w:{mair_el1:0x0C44FF00}});
S({ph:1, pc:A.tcr, code:"msr tcr_el1, 0x3519", loc:"main.c", desc:"TCR_EL1 = 0x3519：T0SZ=25（39 位 VA，L1 起始三级翻译）、TG0=4KB、SH0=3（内层可共享）、ORGN0/IRGN0=WB/WA。", w:{tcr_el1:0x3519}});
S({ph:1, pc:A.ttbr0, code:"msr ttbr0_el1, 0x40003000", loc:"main.c", desc:"TTBR0_EL1 指向 L1 表基址。", w:{ttbr0_el1:0x40003000}});
S({ph:1, pc:A.tlbiAll, code:"tlbi vmalle1; dsb sy; isb", loc:"main.c", desc:"全量失效 EL1 TLB + 屏障：保证后续开启 MMU 时不会命中旧的表项。"});
S({ph:1, pc:A.sctlrOn, code:"msr sctlr_el1, SCTLR | M | C | I", loc:"main.c", desc:"SCTLR_EL1：0xC50838 → 0xC5183D。M=1（MMU 开）、C=1（D-cache 开）、I=1（I-cache 开）。从此数据访问按页表属性走：Normal 区可缓存聚合，Device 区保持强序。", w:{sctlr_el1:0xC5183D}});
S({ph:1, pc:0x40001950, code:"mrs 读回打印 + 引导说明", loc:"main.c step1 尾部", desc:"读回配置确认，并说明三件事：UART 仍走 Device 块、MAIR 槽布局、Device 四档子类型。", to:{pc:0x400019B0}, w:{x30:0x400019B0}, logs:[
  L.reg("SCTLR_EL1", 0xC5183D),
  L.reg("MAIR_EL1", 0x0C44FF00),
  L.reg("TCR_EL1", 0x3519),
  L.ln("[MMU]","MMU 已打开：UART 经 L1[0] Device 块继续可用(0x09000000)"),
  L.ln("[MMU]","MAIR 槽：0=Device-nGnRnE, 1=Normal WB/WA, 2=Normal NC, 3=Device-GRE(§5)"),
  L.ln("[MMU]","Device 四档(§4)：GRE > nGRE > nGnRE > nGnRnE，nGnRnE 最严；QEMU 不区分行为")
]});
