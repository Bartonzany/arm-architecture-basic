"use strict";

/* ---------- 描述符构造辅助 ---------- */
const T = (next, h) => ({ type:"table", next, h: h || null });
const B = (pa, h, kind, attr, af, ap, uxn) => ({ type:"block", pa, h, kind, attr, af, ap, uxn:+uxn });
const P = (pa, h, kind, attr, af, ap, uxn) => ({ type:"page",  pa, h, kind, attr, af, ap, uxn:+uxn });
const INV = (h) => ({ type:"invalid", h: h || "0x0000000000000000" });

/* 数据页物理地址 */
const PA_A = "0x40007000", PA_B = "0x40006000", PA_RO = "0x40005000";

/* ---------- 9 个阶段的步骤 ----------
 * 每个步骤：p 阶段, t 轨迹标题, code 指令, loc 位置, d 说明,
 *           w 状态写入(regs/td/event/va/focus), logs 控制台行
 */
const STEPS = [
/* ===== 阶段 0：复位与 EL3 引导 → NS.EL1 ===== */
{p:0,hw:true,t:"复位进入 EL3",code:"— RESET —",loc:"QEMU 复位",d:"QEMU 以 secure=on,virtualization=on 复位，PE 进入 EL3（Secure）。",w:{el:3,mode:"EL3h",secure:true,daif:15},logs:["","========== AArch64 MMU 验证 启动 ==========","Exception level                     : EL1 (Non-secure)","Granule                             : 4KB","Stage                               : Stage 1 only (HCR_EL2.VM=0)"]},
{p:0,t:"装 EL1 向量表",code:"msr vbar_el1, #vector_table",loc:"boot.S",d:"EL3 里先把 VBAR_EL1 指向 EL1 向量表；EL1h 下的同步异常命中 +0x200。",w:{regs:{vbar_el1:"0x0000000040000800"}},logs:["[REG] VBAR_EL1 = 0x0000000040000800"]},
{p:0,t:"SCR_EL3：NS=1,RW=1",code:"msr scr_el3, #((1<<10)|1)",loc:"boot.S",d:"NS=1 进入非安全世界；RW=1 让 EL1 使用 AArch64。",w:{regs:{scr_el3:"0x0000000000000401"}},logs:["[REG] SCR_EL3 = 0x0000000000000401（NS=1, RW=1）"]},
{p:0,t:"HCR_EL2：RW=1",code:"msr hcr_el2, #(1<<31)",loc:"boot.S",d:"从 EL3 直接 ERET 到 EL1 时，HCR_EL2.RW=1 是 EL1 用 AArch64 的必要条件。",w:{regs:{hcr_el2:"0x0000000080000000"}},logs:["[REG] HCR_EL2 = 0x0000000080000000（RW=1）"]},
{p:0,t:"VTTBR_EL2：VMID=0x55",code:"msr vttbr_el2, #0x55<<48",loc:"boot.S",d:"只做 stage 1（HCR_EL2.VM=0），VTTBR 仅设 VMID，用于 TLB 标记。",w:{regs:{vttbr:"0x0055000000000000"}},logs:["[REG] VTTBR_EL2 = 0x0055000000000000（VMID=0x55）"]},
{p:0,t:"预置 SP_EL1 / SPSR / ELR",code:"msr sp_el1,sp ; spsr_el3=0x3c5 ; elr_el3=el1_entry",loc:"boot.S",d:"目标状态 EL1h（0x3c5）+ 入口 el1_entry；SP_EL1 由 EL3 预置。",w:{sp_el1:"0x000000004000f000",regs:{spsr_el3:"0x00000000000003c5",elr_el3:"0x0000000040000054"}},logs:["[REG] SPSR_EL3 = 0x00000000000003c5（EL1h）","[REG] ELR_EL3 = 0x0000000040000054（el1_entry）"]},
{p:0,t:"ERET：EL3 → NS.EL1",code:"eret",loc:"boot.S",d:"EL3 把控制权交给非安全 EL1；EL 只在这一步改变。",to:{el:1,mode:"EL1h",secure:false,daif:15,pc:0x40000054},logs:["[EL1] 已进入 EL1（Non-secure，EL1h）"]},
{p:0,t:"el1_entry → main",code:"bl main",loc:"boot.S",d:"EL1 里设 SPSel=1、装栈，调用 main；main 清零状态并打印横幅后进入 STEP 1。",to:{pc:0x40001ca0},logs:["[MMU] 进入 main，开始 9 个 STEP"]},
/* ===== 阶段 1：ID 寄存器与地址大小 ===== */
{p:1,t:"读 ID_AA64MMFR0",code:"mrs x0, id_aa64mmfr0_el1",loc:"step1_ids",d:"读 MMFR0：PARange 字段=6 → 物理地址 52 位；据此后面把 TCR_EL1.IPS 选 32 位。",
 w:{focus:null,va:"0x80000000",regs:{mmfr0:"0x0100032310201126"}},
 logs:["","[STEP 1/9] ID 寄存器与地址大小(§4.3 / §6)","[REG] ID_AA64MMFR0_EL1                    = 0x0100032310201126","[VAL] PARange                             = 6","[VAL] 物理地址位数                        = 52"]},
{p:1,t:"读 MMFR2.CnP",code:"mrs x0, id_aa64mmfr2_el1",loc:"step1_ids",d:"CnP（Common not Private）能力：为 1 时 TTBR0_EL1.CnP 可置 1，让相同 ASID 的翻译可跨核共享。",
 w:{regs:{mmfr2:"0x1221011110011011"}},logs:["[VAL] ID_AA64MMFR2.CnP                    = 1"]},
{p:1,t:"读 VTTBR_EL2（VMID）",code:"ldr g_vttbr（boot 已写入 VMID）",loc:"boot.S",d:"本示例只做 stage 1（HCR_EL2.VM=0），stage 2 关闭，VTTBR_EL2 仅用于设 VMID=0x55。",
 w:{regs:{vttbr:"0x0055000000000000"}},logs:["[REG] VTTBR_EL2 (VMID=0x55)               = 0x0055000000000000","[MMU] TCR_EL1.T0SZ=16 → 48 位 VA，4KB 颗粒，起始级别 L0"]},

/* ===== 阶段 2：建页表（L0→L3、block/page）===== */
{p:2,t:"L0[0] → L1",code:"l0[0] = l1 | DESC_TABLE",loc:"build_tables",d:"L0 只有一项有效：指向 L1 表。table 描述符 bit[1:0]=0b11。",
 w:{focus:"l0_0",td:{l0_0:T("l1","0x000000004000d003")}},
 logs:["","[STEP 2/9] 建立页表：L0→L3、block/page(§3 / §5 / §6)","","[PTE] 字段：条目 = 描述符  VA=覆盖范围  类型/角色  PA=输出地址  其他属性","[PTE] 低两位：00=invalid，01=block，11=table(L0–L2)/page(L3)","[PTE] 属性：AttrIndx 0=Normal WB / 1=Device nGnRnE；AF=1 已访问；AP 0=RW / 2=RO","[PTE] L0[0]                               = 0x000000004000d003  VA=0x0000_0000-0x7F_FFFF_FFFF      table -> L1           PA=0x4000d000"]},
{p:2,t:"L1[0..2] → L2 表",code:"l1[i] = l2_i | DESC_TABLE",loc:"build_tables",d:"L1 依 VA[38:30] 分三段：0x0→l2_0、0x40000000→l2_1、0x80000000→l2_2。运行日志只打印 L1[1]。",
 w:{focus:"l1_1",td:{l1_0:T("l2_0",null),l1_1:T("l2_1","0x000000004000b003"),l1_2:T("l2_2",null)}},
 logs:["[PTE] L1[1]                               = 0x000000004000b003  VA=0x4000_0000-0x7FFF_FFFF         table -> L2_1         PA=0x4000b000"]},
{p:2,t:"L2_0[0x48] UART 2MB Device block",code:"l2_0[0x48] = block_device(UART_BASE)",loc:"build_tables",d:"VA 0x09000000 落在 L2 索引 0x48：用 2MB block 直接映射，Device-nGnRnE、AF=1、RW、UXN=1。block 在此终止，不再下一级。",
 w:{focus:"l2_0_48",va:"0x09000000",td:{l2_0_48:B("0x09000000","0x0040000009000405","Device-nGnRnE",1,1,0,1)}},
 logs:["[PTE] L2_0[0x48]                          = 0x0040000009000405  VA=0x0900_0000-0x091F_FFFF         block UART            PA=0x09000000  Device nGnRnE AP=RW   AF=1"]},
{p:2,t:"L2_1[0] RAM 2MB Normal block",code:"l2_1[0] = block_normal(RAM_BASE)",loc:"build_tables",d:"VA 0x40000000 起用 2MB block 覆盖代码/栈/.bss/页表：Normal WB、inner shareable、AF=1、RW。",
 w:{focus:"l2_1_0",va:"0x40000000",td:{l2_1_0:B("0x40000000","0x0000000040000701","Normal",0,1,0,0)}},
 logs:["[PTE] L2_1[0]                             = 0x0000000040000701  VA=0x4000_0000-0x401F_FFFF         block RAM             PA=0x40000000  Normal WB     AP=RW   AF=1"]},
{p:2,t:"L2_2[0]/[0x80] → L3 表",code:"l2_2[0]=l3_test|3 ; l2_2[0x80]=l3_ro|3",loc:"build_tables",d:"0x80000000 与 0x90000000 各自下一级到 L3 表（4KB 页粒度）。",
 w:{focus:"l2_2_0",va:"0x80000000",td:{l2_2_0:T("l3_test","0x0000000040009003"),l2_2_80:T("l3_ro","0x0000000040008003")}},
 logs:["[PTE] L2_2[0x00]                          = 0x0000000040009003  VA=0x8000_0000-0x801F_FFFF         table -> L3_test      PA=0x40009000","[PTE] L2_2[0x80]                          = 0x0000000040008003  VA=0x9000_0000-0x901F_FFFF         table -> L3_ro        PA=0x40008000"]},
{p:2,t:"L3_test[0] 4KB page → A",code:"l3_test[0] = page_rw(&test_page_a)",loc:"build_tables",d:"VA 0x80000000 最终落到 L3 索引 0：4KB page，映射到 test_page_a 物理页 0x40007000。",
 w:{focus:"l3test_0",td:{l3test_0:P(PA_A,"0x0000000040007703","Normal",0,1,0,0)}},
 logs:["[PTE] L3_test[0]                          = 0x0000000040007703  VA=0x8000_0000-0x8000_0FFF         page test_page_a      PA=0x40007000  Normal WB     AP=RW   AF=1"]},
{p:2,t:"L3_ro[0] 只读 page",code:"l3_ro[0] = page_ro(&ro_page)",loc:"build_tables",d:"VA 0x90000000 → ro_page。AP[2]=1 表示只读（写会触发 permission fault）。",
 w:{focus:"l3ro_0",va:"0x90000000",td:{l3ro_0:P(PA_RO,"0x0000000040005783","Normal",0,1,2,0)}},
 logs:["[PTE] L3_ro[0]                            = 0x0000000040005783  VA=0x9000_0000-0x9000_0FFF         page ro_page (RO)     PA=0x40005000  Normal WB     AP=RO   AF=1"]},
{p:2,t:"L2_2[0x100] 留空 → invalid",code:"/* 0xA000_0000 故意不填 */",loc:"build_tables",d:"VA 0xA0000000 对应 L2 索引 0x100，描述符保持 0（invalid）→ 访问时触发 translation fault。",
 w:{focus:"l2_2_100",va:"0xA0000000",td:{l2_2_100:INV()}},
 logs:["[PTE] L2_2[0x100]                         = 0x0000000000000000  VA=0xA000_0000-0xA01F_FFFF         invalid unmapped      (访问触发 translation fault)"]},
{p:2,t:"遍历示例：0x8000_0000",code:"walk(VA=0x8000_0000)",loc:"—",d:"L0[0]→L1[2]→L2[0]→L3[0]→offset 0，最终 PA=0x40007000。",
 w:{focus:"l3test_0",va:"0x80000000"},logs:["[MMU] VA 0x4000_0000 (RAM) 在 L1[1]，用 2MB Normal block 恒等映射","[MMU] VA 0x8000_0000 遍历：L0[0] → L1[2] → L2[0] → L3[0] → 4KB page PA=0x40007000"]},
{p:2,t:"遍历示例：0x0900_0000",code:"walk(VA=0x0900_0000)",loc:"—",d:"L0[0]→L1[0]→L2[0x48] 是 2MB block，到此终止（不再查 L3）。",
 w:{focus:"l2_0_48",va:"0x09000000"},logs:["[MMU] VA 0x0900_0000 遍历：L0[0] → L1[0] → L2[0x48] → 2MB block PA=0x09000000 (L2 结束)"]},

/* ===== 阶段 3：配置并打开 MMU ===== */
{p:3,t:"写 MAIR_EL1",code:"msr mair_el1, #0xFF",loc:"step3_enable_mmu",d:"MAIR：AttrIndx0=0xFF(Normal WB)，AttrIndx1=0x00(Device-nGnRnE)。描述符用 AttrIndx 选择。",
 w:{focus:null,regs:{mair:"0x00000000000000ff"}},
 logs:["","[STEP 3/9] 配置 TCR/TTBR/MAIR 并打开 MMU(§6.2 / §6.3)","[REG] MAIR_EL1                            = 0x00000000000000ff"]},
{p:3,t:"写 TCR_EL1",code:"msr tcr_el1, #0x3510",loc:"step3_enable_mmu",d:"T0SZ=16→48 位 VA；TG0=4KB；IRGN0/ORGN0=WB；SH0=inner；IPS=32 位。",
 w:{regs:{tcr:"0x0000000000003510"}},
 logs:["[REG] TCR_EL1                             = 0x0000000000003510","[MMU] TCR_EL1.IPS=32 位(PS=0)，本例所有地址均 < 4GB"]},
{p:3,t:"写 TTBR0_EL1（ASID/CnP）",code:"msr ttbr0_el1, l0 | ASID<<48 | CnP",loc:"step3_enable_mmu",d:"TTBR0 高 16 位放 ASID=0x12，bit0 为 CnP（MMFR2.CnP=1 时置 1）。低 12 位是 L0 表地址。",
 w:{regs:{ttbr0:"0x001200004000e001"}},
 logs:["[REG] TTBR0_EL1 (ASID/CnP)                = 0x001200004000e001","[MMU] TTBR0: ASID=0x12；CnP 由 FEAT_CnP 决定(见上面的 ID_AA64MMFR2.CnP)"]},
{p:3,t:"SCTLR_EL1.M=1 打开 MMU",code:"sctlr |= 1; msr sctlr_el1",loc:"step3_enable_mmu",d:"只开 M 位（不开 C/I，避免裸机 cache 维护）。开 MMU 后 UART 仍靠 Device 2MB block 可用。",
 w:{regs:{sctlr:"0x0000000000c50839",probe:"0x1122334455667788"}},
 logs:["[REG] SCTLR_EL1 (before)                  = 0x0000000000c50838","[REG] SCTLR_EL1 (after)                   = 0x0000000000c50839","[MMU] MMU 已打开：UART 通过 Device 2MB block 继续可用","[REG] 恒等映射读 g_probe                  = 0x1122334455667788"]},

/* ===== 阶段 4：非恒等映射 ===== */
{p:4,t:"通过 VA 0x8000_0000 写入",code:"*(u32*)0x80000000 = 0x12345678",loc:"step4_nonidentity",d:"VA 0x80000000（≠ PA）经页表翻译到 test_page_a（PA 0x40007000），写入 0x12345678。",
 w:{focus:"l3test_0",va:"0x80000000",regs:{testA:PA_A,vaWrite:"0x12345678"}},
 logs:["","[STEP 4/9] 非恒等映射：0x8000_0000 → test_page_a(§2 / §3)","[REG] test_page_a 物理地址                = 0x0000000040007000","[REG] 通过 VA 0x8000_0000 写入            = 0x0000000012345678"]},
{p:4,t:"用符号读回 test_page_a",code:"v = *(u32*)test_page_a",loc:"step4_nonidentity",d:"用物理页符号读回同一值 → 证明 VA 与 PA 指向同一内存（非恒等映射生效）。",
 w:{regs:{symRead:"0x0000000012345678"}},
 logs:["[REG] 通过符号读 test_page_a              = 0x0000000012345678"]},

/* ===== 阶段 5：权限故障 ===== */
{p:5,t:"写只读页 → permission fault",code:"str x0, [0x90000000]",loc:"step5_perm_fault",d:"0x90000000 映射到 AP[2]=1 的只读页；这条 str 触发 data abort（EC=0x25，DFSC=0x0F = Permission fault, level 3）。异常在指令间被硬件接管，本步自身不改寄存器。",
 w:{focus:"l3ro_0",va:"0x90000000",
    event:{kind:"exc",title:"Data abort · Permission fault (L3)",lines:["EC=0x25  DFSC=0x0F","FAR_EL1 = 0x90000000","ELR_EL1 += 4 跳过"]}},
 logs:["","[STEP 5/9] 权限故障：写只读页 0x9000_0000(§6.2)"]},
{p:5,t:"向量槽：b sync_handler",code:"b sync_handler",loc:"vector_table +0x200",pc:0x40000a00,to:{pc:0x40001000},
 w:{va:"0x90000000",event:{kind:"exc",title:"Data abort · Permission fault (L3)",lines:["EC=0x25  DFSC=0x0F","FAR_EL1 = 0x90000000","ELR_EL1 += 4 跳过"]}},
 d:"异常被硬件接管后 PC 跳到 VBAR_EL1+0x200 的向量槽并 b 到 sync_handler；本步只是跳转。ESR/FAR/ELR 已由硬件写好，在下面三条 mrs 中逐个读出。",logs:[]},
{p:5,t:"异常入口：mrs x0, esr_el1",code:"mrs x0, esr_el1",loc:"sync_handler",pc:0x4000102c,x:{x0:"0x000000009600004f"},w:{regs:{esr:"0x000000009600004f"}},d:"读 ESR_EL1（异常原因：EC=0x25、DFSC=0x0F）到 x0，作为 sync_handler_c 的第 1 个参数。",logs:[]},
{p:5,t:"异常入口：mrs x1, far_el1",code:"mrs x1, far_el1",loc:"sync_handler",pc:0x40001030,x:{x1:"0x0000000090000000"},w:{regs:{far:"0x0000000090000000"}},d:"读 FAR_EL1（出错虚拟地址 0x90000000）到 x1，作为第 2 个参数。",logs:[]},
{p:5,t:"异常入口：mrs x2, elr_el1",code:"mrs x2, elr_el1",loc:"sync_handler",pc:0x40001034,x:{x2:"0x0000000040002304"},w:{regs:{elr:"0x0000000040002304"}},d:"读 ELR_EL1（触发指令地址 0x40002304）到 x2，作为第 3 个参数。",logs:[]},
{p:5,t:"异常入口：bl sync_handler_c",code:"bl sync_handler_c",loc:"sync_handler",pc:0x40001038,x:{x30:"0x000000004000103c"},to:{pc:0x40001a70},d:"参数就绪后 bl sync_handler_c；LR(X30)=0x4000103c，PC 进入 C 处理函数。",logs:[]},
{p:5,t:"sync_handler_c：保存 ESR/FAR/ELR",code:"mov x12,x0 ; mov x14,x1 ; mov x9,x2",loc:"sync_handler_c",pc:0x40001a80,x:{x9:"0x0000000040002304",x12:"0x000000009600004f",x14:"0x0000000090000000"},d:"把入参 x0/x1/x2 保存到 x12/x14/x9；随后记录 ESR_EL1 / FAR_EL1 / ELR_EL1 与 EC/DFSC。",
 logs:["[EXC] synchronous exception (data abort)","[REG] ESR_EL1                             = 0x000000009600004f","[REG] FAR_EL1                             = 0x0000000090000000","[REG] ELR_EL1                             = 0x0000000040002304","[EXC] EC=0x25 DFSC=0x0f Permission fault, level 3"]},
{p:5,t:"sync_handler_c：ELR_EL1 = ELR+4",code:"add x9,x9,#4 ; msr elr_el1,x9",loc:"sync_handler_c",pc:0x40001bdc,x:{x9:"0x0000000040002308"},w:{regs:{elr:"0x0000000040002308"}},d:"x9 = 原 ELR + 4，写回 ELR_EL1；ERET 后将跳过触发指令。",logs:["[EXC] ELR_EL1 += 4，跳过 fault 指令后继续"]},
{p:5,t:"异常返回：eret",code:"ret → eret",loc:"sync_handler",pc:0x40001068,to:{pc:0x40002308},w:{regs:{perm:"1"}},d:"sync_handler_c 返回后恢复现场，eret 回到 0x40002308（触发指令的下一条）。",logs:["[VAL] 权限故障计数                        = 1","[MMU] 写只读页被拦截，处理器已 ELR+4 跳过并继续"]},

/* ===== 阶段 6：翻译故障 ===== */
{p:6,t:"读未映射页 → translation fault",code:"ldr x0, [0xA0000000]",loc:"step6_trans_fault",d:"0xA0000000 对应 L2[0x100] 描述符为 0（invalid）→ 这条 ldr 触发 translation fault（DFSC=0x06 = level 2）。异常在指令间被硬件接管，本步自身不改寄存器。",
 w:{focus:"l2_2_100",va:"0xA0000000",
    event:{kind:"exc",title:"Data abort · Translation fault (L2)",lines:["EC=0x25  DFSC=0x06","FAR_EL1 = 0xA0000000","ELR_EL1 += 4 跳过"]}},
 logs:["","[STEP 6/9] 翻译故障：访问未映射 0xA000_0000(§3 / §4.3)"]},
{p:6,t:"向量槽：b sync_handler",code:"b sync_handler",loc:"vector_table +0x200",pc:0x40000a00,to:{pc:0x40001000},
 w:{va:"0xA0000000",event:{kind:"exc",title:"Data abort · Translation fault (L2)",lines:["EC=0x25  DFSC=0x06","FAR_EL1 = 0xA0000000","ELR_EL1 += 4 跳过"]}},
 d:"异常被硬件接管后 PC 跳到 VBAR_EL1+0x200 的向量槽并 b 到 sync_handler；本步只是跳转。ESR/FAR/ELR 已由硬件写好，在下面三条 mrs 中逐个读出。",logs:[]},
{p:6,t:"异常入口：mrs x0, esr_el1",code:"mrs x0, esr_el1",loc:"sync_handler",pc:0x4000102c,x:{x0:"0x0000000096000006"},w:{regs:{esr:"0x0000000096000006"}},d:"读 ESR_EL1（异常原因：EC=0x25、DFSC=0x06）到 x0，作为 sync_handler_c 的第 1 个参数。",logs:[]},
{p:6,t:"异常入口：mrs x1, far_el1",code:"mrs x1, far_el1",loc:"sync_handler",pc:0x40001030,x:{x1:"0x00000000a0000000"},w:{regs:{far:"0x00000000a0000000"}},d:"读 FAR_EL1（出错虚拟地址 0xA0000000）到 x1，作为第 2 个参数。",logs:[]},
{p:6,t:"异常入口：mrs x2, elr_el1",code:"mrs x2, elr_el1",loc:"sync_handler",pc:0x40001034,x:{x2:"0x0000000040002340"},w:{regs:{elr:"0x0000000040002340"}},d:"读 ELR_EL1（触发指令地址 0x40002340）到 x2，作为第 3 个参数。",logs:[]},
{p:6,t:"异常入口：bl sync_handler_c",code:"bl sync_handler_c",loc:"sync_handler",pc:0x40001038,x:{x30:"0x000000004000103c"},to:{pc:0x40001a70},d:"参数就绪后 bl sync_handler_c；LR(X30)=0x4000103c，PC 进入 C 处理函数。",logs:[]},
{p:6,t:"sync_handler_c：保存 ESR/FAR/ELR",code:"mov x12,x0 ; mov x14,x1 ; mov x9,x2",loc:"sync_handler_c",pc:0x40001a80,x:{x9:"0x0000000040002340",x12:"0x0000000096000006",x14:"0x00000000a0000000"},d:"把入参 x0/x1/x2 保存到 x12/x14/x9；随后记录 ESR_EL1 / FAR_EL1 / ELR_EL1 与 EC/DFSC。",
 logs:["[EXC] synchronous exception (data abort)","[REG] ESR_EL1                             = 0x0000000096000006","[REG] FAR_EL1                             = 0x00000000a0000000","[REG] ELR_EL1                             = 0x0000000040002340","[EXC] EC=0x25 DFSC=0x06 Translation fault, level 2"]},
{p:6,t:"sync_handler_c：ELR_EL1 = ELR+4",code:"add x9,x9,#4 ; msr elr_el1,x9",loc:"sync_handler_c",pc:0x40001bdc,x:{x9:"0x0000000040002344"},w:{regs:{elr:"0x0000000040002344"}},d:"x9 = 原 ELR + 4，写回 ELR_EL1；ERET 后将跳过触发指令。",logs:["[EXC] ELR_EL1 += 4，跳过 fault 指令后继续"]},
{p:6,t:"异常返回：eret",code:"ret → eret",loc:"sync_handler",pc:0x40001068,to:{pc:0x40002344},w:{regs:{trans:"1"}},d:"sync_handler_c 返回后恢复现场，eret 回到 0x40002344（触发指令的下一条）。",logs:["[VAL] 翻译故障计数                        = 1","[MMU] 未映射地址触发 translation fault，已继续"]},

/* ===== 阶段 7：AT 地址翻译 ===== */
{p:7,t:"AT S1E1R 0x8000_0000",code:"at s1e1r, x0; mrs par_el1",loc:"step7_at",d:"AT 让 MMU 查表并把结果写 PAR_EL1：成功时 PAR[47:12] 给 PA，bit0=0。",
 w:{focus:"l3test_0",va:"0x80000000",regs:{par:"0xff00000040007b80"},
    event:{kind:"at",title:"AT S1E1R 成功",lines:["PAR_EL1 = 0xFF00000040007B80","PA = 0x40007000"]}},
 logs:["","[STEP 7/9] 地址翻译指令 AT 与 PAR_EL1(§9)","[AT]  AT S1E1R 0x8000_0000                = 0xff00000040007b80  (PAR_EL1)  PA=0x0000000040007000"]},
{p:7,t:"AT S1E1W 0x9000_0000（RO）",code:"at s1e1w, x0; mrs par_el1",loc:"step7_at",d:"写权限查询：RO 页对写产生权限故障，PAR[6:1] 给故障码（0x1F）。",
 w:{focus:"l3ro_0",va:"0x90000000",regs:{par:"0x000000000000081f"},
    event:{kind:"at",title:"AT S1E1W 故障 · Permission (L3)",lines:["PAR_EL1 = 0x000000000000081F","FST=0x0F Permission fault, level 3"]}},
 logs:["[AT]  AT S1E1W 0x9000_0000 (RO)           = 0x000000000000081f  (PAR_EL1)  FAULT: Permission fault, level 3"]},
{p:7,t:"AT S1E1R 0xA000_0000（未映射）",code:"at s1e1r, x0; mrs par_el1",loc:"step7_at",d:"未映射 VA → 翻译故障，FST=0x06 translation fault, level 2。",
 w:{focus:"l2_2_100",va:"0xA0000000",regs:{par:"0x000000000000080d"},
    event:{kind:"at",title:"AT S1E1R 故障 · Translation (L2)",lines:["PAR_EL1 = 0x000000000000080D","FST=0x06 Translation fault, level 2"]}},
 logs:["[AT]  AT S1E1R 0xA000_0000 (unmapped)     = 0x000000000000080d  (PAR_EL1)  FAULT: Translation fault, level 2"]},

/* ===== 阶段 8：TLB / TLBI / BBM ===== */
{p:8,t:"读 VA 建立 TLB 项",code:"test_page_a=0xAAAA; v1=*(u32*)0x80000000",loc:"step8_tlb_bbm",d:"先读一次 0x80000000，把 VA→A 的翻译装进 TLB，并读到 0xAAAA。",
 w:{focus:"l3test_0",va:"0x80000000",regs:{read1:"0x000000000000aaaa"},event:{kind:"tlb",title:"TLB 建立",lines:["VA 0x80000000 → PA 0x40007000（A）"]}},
 logs:["","[STEP 8/9] TLB 与 TLBI / BBM(§7)","[REG] 初始读取(VA->test_page_a)           = 0x000000000000aaaa"]},
{p:8,t:"改 L3_test[0] → B",code:"l3_test[0] = page_rw(&test_page_b)",loc:"step8_tlb_bbm",d:"把 PTE 指向 test_page_b（PA 0x40006000），但不再 TLBI。注意 TLB 里仍是旧的 A 映射。",
 w:{focus:"l3test_0",td:{l3test_0:P(PA_B,"0x0000000040006703","Normal",0,1,0,0)},regs:{testB:PA_B,par:"0xff00000040006b80"},
    event:{kind:"at",title:"改 PTE 后 AT（看内存页表）",lines:["L3_test[0] → PA 0x40006000（B）","PAR_EL1 = 0xFF00000040006B80"]}},
 logs:["[PTE] L3_test[0] (after)                  = 0x0000000040006703  VA=0x8000_0000-0x8000_0FFF         page test_page_b      PA=0x40006000  Normal WB     AP=RW   AF=1","[REG] test_page_b PA                      = 0x0000000040006000","[AT]  改 PTE 后 AT S1E1R                  = 0xff00000040006b80  (PAR_EL1)  PA=0x0000000040006000"]},
{p:8,t:"未 TLBI：仍读到旧值 A",code:"v2 = *(u32*)0x80000000",loc:"step8_tlb_bbm",d:"不改 TLB 直接用 VA 读，仍命中旧翻译 → 读到 A 的 0xAAAA（不是 B 的 0xBBBB）。这说明改页表后必须失效 TLB。",
 w:{regs:{afterPte:"0x000000000000aaaa"},event:{kind:"tlb",title:"TLB 命中旧翻译",lines:["VA 仍译到 PA 0x40007000（A）","读到 0xAAAA"]}},
 logs:["[REG] 改 PTE 后(未 TLBI)                  = 0x000000000000aaaa","[TLB] 仍读到旧值 0xAAAA → TLB 命中旧翻译"]},
{p:8,t:"TLBI VAAE1IS 失效",code:"tlbi vaae1is, x0; dsb ish",loc:"tlbi_vaae1is",d:"按 VA 失效 TLB（所有 ASID），之后再查表就会用新 PTE。",
 w:{focus:"l3test_0",regs:{par:"0xff00000040006b80"},event:{kind:"tlb",title:"TLBI 生效",lines:["VAAE1IS 按 VA 失效","之后 AT/访问看到新页表"]}},
 logs:["[AT]  TLBI 后 AT S1E1R                    = 0xff00000040006b80  (PAR_EL1)  PA=0x0000000040006000"]},
{p:8,t:"TLBI 后读到新值 B",code:"v3 = *(u32*)0x80000000",loc:"step8_tlb_bbm",d:"失效后重新查表，VA 指向 B → 读到 0xBBBB。",
 w:{regs:{afterTlbi:"0x000000000000bbbb"}},
 logs:["[REG] TLBI VAAE1IS 后                     = 0x000000000000bbbb"]},
{p:8,t:"BBM：先失效再建立后不 TLBI",code:"l3=0; tlbi; l3=page(A); 读",loc:"step8_tlb_bbm",d:"BBM：先把 PTE 置 invalid 并 TLBI，再建立新映射（此处回到 A），之后无需再次 TLBI 即可读。",
 w:{focus:"l3test_0",td:{l3test_0:P(PA_A,"0x0000000040007703","Normal",0,1,0,0)},regs:{bbm:"0x000000000000aaaa"},event:{kind:"tlb",title:"BBM 验证",lines:["invalid → TLBI → 建立 A","不再 TLBI，读到 0xAAAA"]}},
 logs:["[REG] BBM 重建为 test_page_a              = 0x000000000000aaaa","[TLB] invalid→valid 不需要再次 TLBI，符合 §7.1"]},

/* ===== 阶段 9：汇总 ===== */
{p:9,t:"汇总",code:"— 验证完成 —",loc:"step9_summary",d:"block/page 描述符、属性/权限、AT、TLBI/BBM 全部验证通过。",
 w:{focus:null,event:{kind:"ok",title:"全部验证完成",lines:["权限故障累计 = 1","翻译故障累计 = 1"]}},
 logs:["","[STEP 9/9] 汇总","[VAL] 权限故障累计                        = 1","[VAL] 翻译故障累计                        = 1","[MMU] block/page、属性/权限、AT、TLBI/BBM 验证完成","","========== 全部验证完成 (多级页表 + block/page + 属性/权限 + AT + TLBI/BBM) =========="]},
];

const PHASES = [
  {name:"复位与 EL3 引导", hint:"EL3 → NS.EL1：VBAR/SCR/HCR/VTTBR/SP/SPSR/ELR"},
  {name:"ID 寄存器与地址大小（§4.3 / §6）", hint:"PARange / 物理地址位数 / CnP / VMID"},
  {name:"建立页表（§3 / §5 / §6）", hint:"L0→L1→L2→L3 · block / table / page"},
  {name:"打开 MMU（§6.2 / §6.3）", hint:"MAIR_EL1 / TCR_EL1 / TTBR0_EL1 / SCTLR_EL1.M"},
  {name:"非恒等映射（§2 / §3）", hint:"VA 0x8000_0000 → test_page_a"},
  {name:"权限故障（§6.2）", hint:"写只读页 → data abort（+0x200）"},
  {name:"翻译故障（§3 / §4.3）", hint:"访问未映射页 → data abort（+0x200）"},
  {name:"AT 地址翻译（§9）", hint:"AT S1E1R / S1E1W + PAR_EL1"},
  {name:"TLB / TLBI / BBM（§7）", hint:"旧 TLB 命中 → TLBI → BBM"},
  {name:"结束", hint:"全部验证完成"}
];

const VAS = [
  {va:"0x40000000",label:"0x4000_0000",note:"代码/栈（2MB block）"},
  {va:"0x80000000",label:"0x8000_0000",note:"测试页 RW → A"},
  {va:"0x90000000",label:"0x9000_0000",note:"只读页"},
  {va:"0xA0000000",label:"0xA000_0000",note:"未映射"},
  {va:"0x09000000",label:"0x0900_0000",note:"UART 2MB block"}
];

/* ---------- 状态 ---------- */
