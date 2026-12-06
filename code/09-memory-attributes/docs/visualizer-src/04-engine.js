
const SYSGROUPS = [
  {t:"EL1 MMU 控制（复位值在首次访问时点亮）", regs:[["sctlr_el1","SCTLR_EL1"],["tcr_el1","TCR_EL1"],["mair_el1","MAIR_EL1"],["ttbr0_el1","TTBR0_EL1"],["vbar_el1","VBAR_EL1"]]},
  {t:"异常上下文", regs:[["spsr_el1","SPSR_EL1"],["elr_el1","ELR_EL1"],["esr_el1","ESR_EL1"],["far_el1","FAR_EL1"]]},
  {t:"L1 / L2 表", regs:[["l1_0","L1[0]（1GB 块）"],["l1_1","L1[1]（table→L2）"],["l2_blk","L2[i]（2MB 块）"],["l2_8","L2[8]（table→L3）"]]},
  {t:"L3 页表（8 测试页）", regs:[["l3_0","L3[0] read_only"],["l3_1","L3[1] exec_never"],["l3_2","L3[2] af_page"],["l3_3","L3[3] normal_rw"],["l3_4","L3[4] dbm"],["l3_5","L3[5] user"],["l3_6","L3[6] hier"],["l3_7","L3[7] alias"]]},
  {t:"标志 / 数据", regs:[["g_test","[g_test] 当前测试"],["g_fault_ok","[g_fault_ok] 故障已处理"],["pan","PSTATE.PAN"],["mmfr1","ID_AA64MMFR1_EL1"],["hierData","[hier_page] 内容"],["rwData","[normal_rw_page] 内容"]]},
  {t:"EL3/EL2 预置", regs:[["scr_el3","SCR_EL3"],["hcr_el2","HCR_EL2"],["spsr_el3","SPSR_EL3"],["elr_el3","ELR_EL3"]]}
];

const NAMEMAP = {pc:"PC", el:"EL", mode:"PSTATE.M", daif:"PSTATE.DAIF", sp:"SP", spEl1:"SP_EL1", spEl3:"SP_EL3", pan:"PSTATE.PAN", secure:"安全状态"};
for(const g of SYSGROUPS) for(const r of g.regs) NAMEMAP[r[0]] = r[1];
for(let i=0;i<=30;i++) NAMEMAP["x"+i] = "X"+i;

const MODE_D = {5:"EL1h（内核，用 SP_ELx）",9:"EL2h",13:"EL3h（Secure Monitor）",0:"EL0t",4:"EL1t"};
const EC_D = {0x21:"Instruction abort（指令中止，当前 EL）",0x25:"Data abort（数据中止，当前 EL）",0x15:"SVC",0x16:"HVC",0x17:"SMC",0x18:"Trapped MRS/MSR"};

function F(h,l,n,o){ return Object.assign({h:h,l:l,n:n},o||{}); }
function isBig(v){ return typeof v === "bigint"; }
function num(v){ return isBig(v) ? Number(v) : v; }
function fldv(v,h,l){
  if(v===null||v===undefined) return null;
  if(isBig(v)) return (v>>BigInt(l)) & ((1n<<BigInt(h-l+1))-1n);
  return Math.floor(v/Math.pow(2,l))%Math.pow(2,h-l+1);
}
function fvstr(fv,w){
  if(fv===null) return "·";
  return w<=4 ? fv.toString(2).padStart(w,"0") : "0x"+fv.toString(16).toUpperCase();
}
function bitrange(f){ return f.h===f.l ? String(f.h) : f.h+":"+f.l; }
function bitOf(v,b){ return isBig(v) ? Number((v>>BigInt(b))&1n) : Math.floor(v/Math.pow(2,b))%2; }

function mairDesc(b){
  if(b===null||b===undefined) return "—";
  const hi=(b>>4)&0xF, lo=b&0xF;
  if(hi===0){
    if(lo===0) return "Device-nGnRnE";
    if(lo===4) return "Device-nGnRE";
    if(lo===8) return "Device-nGRE";
    if(lo===12) return "Device-GRE";
    return "保留编码";
  }
  const nib = n => ({4:"NC",5:"WT RA",0xB:"WB RA",0xE:"WT",0xF:"WB/WA"}[n] || "0x"+n.toString(16));
  return "Normal 外"+nib(hi)+" 内"+nib(lo);
}
function apDesc(a){ return {0:"00：EL1 RW · EL0 无",1:"01：EL0+EL1 RW",2:"10：EL1 只读",3:"11：EL1 RO · EL0 RW"}[a]||"?"; }

const SPSR_UPPER = [
  F(63,36,"RES0",{res:1}),
  F(35,32,"UINJ",{res:1,d:"架构扩展字段（本示例恒为 0）"}),
  F(31,31,"N",{d:"条件标志：负"}),
  F(30,30,"Z",{d:"条件标志：零"}),
  F(29,29,"C",{d:"条件标志：进位"}),
  F(28,28,"V",{d:"条件标志：溢出"})
];
const SPSR_LOW = [
  F(27,25,"RES0",{res:1}),
  F(24,24,"DIT",{res:1}),
  F(23,23,"UAO",{res:1}),
  F(22,22,"PAN",{d:v=>num(v)?"1：PAN 已置（§7.1 特权禁令生效中）":"0：PAN 关"}),
  F(21,21,"SS",{res:1}),
  F(20,20,"IL",{res:1}),
  F(19,13,"RES0",{res:1}),
  F(12,12,"SSBS",{res:1}),
  F(11,10,"RES0",{res:1}),
  F(9,9,"D",{d:v=>num(v)?"1：Debug 屏蔽":"0：开放"}),
  F(8,8,"A",{d:v=>num(v)?"1：SError 屏蔽":"0：开放"}),
  F(7,7,"I",{d:v=>num(v)?"1：IRQ 屏蔽":"0：开放"}),
  F(6,6,"F",{d:v=>num(v)?"1：FIQ 屏蔽":"0：开放"}),
  F(5,4,"RES0",{res:1}),
  F(3,0,"M",{d:v=>MODE_D[num(v)]||"?"})
];
const SPSR_ALT = [
  F(27,27,"Q"),F(26,25,"IT[1:0]"),F(24,24,"DIT"),F(23,23,"SSBS"),F(22,22,"PAN"),F(21,21,"SS"),F(20,20,"IL"),
  F(19,16,"GE"),F(15,10,"IT[7:2]"),F(9,9,"E"),F(8,8,"A"),F(7,7,"I"),F(6,6,"F"),F(5,5,"T"),F(4,4,"M[4]"),F(3,0,"M")
];
const ESR_ROW = [
  F(63,32,"ISS2",{res:1,d:"ISS 扩展位（本示例恒为 0）"}),
  F(31,26,"EC",{d:v=>EC_D[num(v)]||"其他类别"}),
  F(25,25,"IL",{d:v=>num(v)?"1：32 位指令触发":"0：保留"}),
  F(24,0,"ISS",{d:(v,full)=>{
    const ec = full===null?null:num(fldv(full,31,26));
    const wnr = num(fldv(v,6,6)), fsc = num(fldv(v,5,0));
    const fscD = {0x0F:"Permission fault（权限故障，level 3）",0x0B:"Access flag fault（访问标志故障，level 3）",0x21:"Alignment fault（对齐故障）"}[fsc]||"其他";
    if(ec===0x21) return "IFSC = 0x"+fsc.toString(16).toUpperCase()+"（"+fscD+"）";
    return "WnR = "+wnr+"（"+(wnr?"写":"读")+"访问） · DFSC = 0x"+fsc.toString(16).toUpperCase()+"（"+fscD+"）";
  }})
];
const SCTLR_ROW = [
  F(31,26,"RES0",{res:1, d:"保留位"}),
  F(25,25,"EE",{d:v=>num(v)?"1：整体大端":"0：整体小端（本例）"}),
  F(24,24,"E0E",{d:v=>num(v)?"1：EL0 数据访问大端":"0：EL0 小端"}),
  F(23,20,"RES0",{res:1, d:"保留位；QEMU 复位默认 0xC（bits 22/23，AArch32 视图兼容遗留，架构上应读 0）"}),
  F(19,19,"WXN",{d:v=>num(v)?"1：可写区域不可执行":"0：不限制（本例）"}),
  F(18,18,"nTWE",{d:v=>num(v)?"1：WFE 不 trap（QEMU 复位默认 1）":"0：WFE trap 到 EL1"}),
  F(17,17,"RES0",{res:1, d:"保留位"}),
  F(16,16,"nTWI",{d:v=>num(v)?"1：WFI 不 trap（QEMU 复位默认 1）":"0：WFI trap 到 EL1"}),
  F(15,13,"RES0",{res:1, d:"保留位"}),
  F(12,12,"I",{d:v=>num(v)?"1：I-cache 开（STEP1 置位）":"0：I-cache 关（复位默认）"}),
  F(11,6,"RES0",{res:1, d:"保留位；QEMU 复位默认 0x20（bit11，AArch32 Z 分支预测位 RAO 遗留），架构上应读 0"}),
  F(5,5,"RES0",{res:1, d:"保留位；QEMU 复位默认置 1（AArch32 视图兼容遗留），架构上应读 0"}),
  F(4,4,"SA0",{d:v=>num(v)?"1：EL0 SP 对齐检查开（QEMU 复位默认 1）":"0：EL0 SP 对齐不检查"}),
  F(3,3,"SA",{d:v=>num(v)?"1：SP 对齐检查开（QEMU 复位默认 1）":"0：SP 对齐不检查"}),
  F(2,2,"C",{d:v=>num(v)?"1：D-cache 开（STEP1 置位）":"0：D-cache 关（复位默认）"}),
  F(1,1,"A",{d:v=>num(v)?"1：对齐检查开——Normal 内存非对齐访问 → 对齐故障 ← §10":"0：允许 Normal 非对齐（复位默认，STEP4 演示开关）"}),
  F(0,0,"M",{d:v=>num(v)?"1：MMU 开——按页表属性翻译 ← §5/§6":"0：MMU 关——默认 Device-nGnRnE"})
];
const MAIR_ROW = [
  F(63,56,"Attr7",{d:v=>mairDesc(num(v))}),
  F(55,48,"Attr6",{d:v=>mairDesc(num(v))}),
  F(47,40,"Attr5",{d:v=>mairDesc(num(v))}),
  F(39,32,"Attr4",{d:v=>mairDesc(num(v))}),
  F(31,24,"Attr3",{d:v=>mairDesc(num(v))}),
  F(23,16,"Attr2",{d:v=>mairDesc(num(v))}),
  F(15,8,"Attr1",{d:v=>mairDesc(num(v))}),
  F(7,0,"Attr0",{d:v=>mairDesc(num(v))})
];
const TCR_ROW = [
  F(63,40,"RES0",{res:1, d:"保留位"}),
  F(39,39,"HA",{d:v=>num(v)?"1：AF 硬件更新（§9.2）——MMU 自动置 AF，不故障 ← STEP7":"0：软件管理 AF（AF=0 页首次访问 → 故障）"}),
  F(38,16,"RES0",{res:1, d:"保留位（TG1/SH1/ORGN1/IRGN1/T1SZ 等，本例全 0）"}),
  F(15,14,"TG0",{d:v=>"粒度（0=4KB）"}),
  F(13,12,"SH0",{d:"表可共享性"}),
  F(11,10,"ORGN0",{d:"外层 cache 属性"}),
  F(9,8,"IRGN0",{d:"内层 cache 属性"}),
  F(7,6,"RES0",{res:1, d:"保留位"}),
  F(5,0,"T0SZ",{d:v=>"VA 位宽 = 64−"+num(v)+" = "+(64-num(v))+" 位（L1 起始三级翻译）"})
];
const PTE_ROW = [
  F(63,55,"RES0",{res:1, d:"保留位"}),
  F(54,54,"UXN",{d:v=>num(v)?"1：EL0 不可执行":"0：EL0 可执行"}),
  F(53,53,"PXN",{d:v=>num(v)?"1：EL1 不可执行 ← §7.2 关键位":"0：EL1 可执行"}),
  F(52,52,"Contig",{res:1,d:"连续位（本例未用）"}),
  F(51,51,"DBM",{d:v=>num(v)?"1：脏位修饰符（AP[2] 复用，§9.3）":"0：不用脏位"}),
  F(50,12,"输出地址",{d:v=>"物理页帧（左移 12 位 = 0x"+((typeof v==="bigint"?v:BigInt(v))<<12n).toString(16).toUpperCase()+"）"}),
  F(11,11,"nG",{res:1, d:"非全局（TLB ASID 标记，本例 0）"}),
  F(10,10,"AF",{d:v=>num(v)?"1：已访问":"0：未访问——HA=0 时首次访问触发访问标志故障 ← §9"}),
  F(9,8,"SH",{res:1, d:"可共享性（本例 0）"}),
  F(7,6,"AP",{d:v=>apDesc(num(v))}),
  F(5,5,"NS",{res:1, d:"非安全位（仅 Secure 状态有效，本例 0）"}),
  F(4,4,"RES0",{res:1, d:"保留位"}),
  F(3,2,"AttrIndx",{d:v=>{
    const i = num(v);
    const m = state.mair_el1;
    const ma = (m===null||m===undefined)?null:Number((BigInt(m)>>BigInt(i*8))&0xFFn);
    return i+" → MAIR["+i+"] = 0x"+(ma===null?"??":ma.toString(16).toUpperCase().padStart(2,"0"))+"（"+mairDesc(ma)+"）← §5";
  }}),
  F(1,0,"类型",{d:v=>({1:"01：block 块（L1/L2）",3:"11：page 页（L3）"}[num(v)]||"无效描述符")})
];

const SCR_ROW = [
  F(63,25,"RES0",{res:1}),
  F(24,24,"NSE",{res:1,d:"RME 路由域选择"}),
  F(23,19,"RES0",{res:1}),
  F(18,18,"EEL2",{res:1,d:"1：启用安全 EL2（FEAT_SEL2）"}),
  F(17,17,"RES0",{res:1}),
  F(16,16,"APK",{res:1,d:"指针认证密钥使能"}),
  F(15,15,"RES0",{res:1}),
  F(14,14,"TWE",{res:1,d:"1：Trap WFE 到 EL3"}),
  F(13,13,"TWI",{res:1,d:"1：Trap WFI 到 EL3"}),
  F(12,12,"RES0",{res:1}),
  F(11,11,"ST",{res:1,d:"Secure 自托管 trace"}),
  F(10,10,"RW",{d:v=>num(v)?"1：下一级为 AArch64":"0：下一级为 AArch32"}),
  F(9,9,"SIF",{res:1,d:"1：禁止低 EL 直接取指"}),
  F(8,8,"HCE",{res:1,d:"1：HVC 使能"}),
  F(7,7,"SMD",{res:1,d:"1：禁用 SMC"}),
  F(6,4,"RES0",{res:1}),
  F(3,3,"EA",{res:1,d:"1：SError 路由到 EL3"}),
  F(2,2,"FIQ",{res:1,d:"1：FIQ 路由到 EL3"}),
  F(1,1,"IRQ",{res:1,d:"1：IRQ 路由到 EL3"}),
  F(0,0,"NS",{d:v=>num(v)?"1：ERET 后进非安全世界":"0：保持 Secure"})
];
const HCR_ROW = [
  F(63,43,"RES0",{res:1}),
  F(42,42,"NV",{res:1,d:"1：嵌套虚拟化"}),
  F(41,35,"RES0",{res:1}),
  F(34,34,"E2H",{res:1,d:"1：VHE"}),
  F(33,32,"RES0",{res:1}),
  F(31,31,"RW",{d:v=>num(v)?"1：低 EL 使用 AArch64":"0：AArch32"}),
  F(30,30,"RES0",{res:1}),
  F(29,29,"HCD",{res:1,d:"1：禁用 HVC"}),
  F(28,28,"RES0",{res:1}),
  F(27,27,"TGE",{res:1,d:"1：异常路由到 EL2"}),
  F(26,26,"TVM",{res:1,d:"1：EL1 写 MMU 寄存器陷入 EL2"}),
  F(25,19,"RES0",{res:1}),
  F(18,18,"TID3",{res:1,d:"1：ID 寄存器访问陷入 EL2"}),
  F(17,14,"RES0",{res:1}),
  F(13,13,"TWI",{res:1,d:"1：WFI 陷入 EL2"}),
  F(12,9,"RES0",{res:1}),
  F(8,8,"VSE",{res:1,d:"注入 vSError"}),
  F(7,7,"VI",{res:1,d:"注入 vIRQ"}),
  F(6,6,"VF",{res:1,d:"注入 vFIQ"}),
  F(5,5,"AMO",{res:1,d:"SError 路由 EL2"}),
  F(4,4,"IMO",{res:1,d:"IRQ 路由 EL2"}),
  F(3,3,"FMO",{res:1,d:"FIQ 路由 EL2"}),
  F(2,1,"RES0",{res:1}),
  F(0,0,"VM",{res:1,d:"1：启用 stage 2"})
];
const ELR_ROW = [F(63,0,"ELR",{d:"异常返回地址（ERET 目标）"})];
const FAR_ROW = [F(63,0,"FAR",{d:"出错虚拟地址（data abort 时硬件写入）"})];
const TTBR_ROW = [
  F(63,48,"ASID",{res:1,d:"地址空间标识（本例未用）"}),
  F(47,1,"BADDR",{d:v=>"翻译表基址字节地址 = 0x"+((typeof v==="bigint"?v:BigInt(num(v)))<<1n).toString(16).toUpperCase()}),
  F(0,0,"CnP",{res:1,d:"1：表可跨核共享"})
];
const VBAR_ROW = [
  F(63,11,"Base",{d:v=>"向量表字节地址 = 0x"+((typeof v==="bigint"?v:BigInt(num(v)))<<11n).toString(16).toUpperCase()}),
  F(10,0,"RES0",{res:1})
];
const MMFR1_ROW = [
  F(63,40,"扩展",{res:1,d:"更高位特性字段（本例不使用）"}),
  F(39,36,"ETS",{res:1,d:"异常跟踪综合征（ETS）"}),
  F(35,32,"TWED",{res:1,d:"WFE 超时延迟"}),
  F(31,28,"HAFDBS",{d:v=>({0:"0：无硬件更新",1:"1：仅 HA（AF 硬件更新）← 本例实测",2:"2：HA + DBM"}[num(v)]||num(v))}),
  F(27,24,"XNX",{res:1,d:"块级 XN 拆分"}),
  F(23,20,"PAN",{d:v=>({0:"0：不支持",1:"1：PAN",2:"2：PAN+ATS1E1",3:"3：PAN+PAN2（本例 STEP6 用 PAN）"}[num(v)]||num(v))}),
  F(19,16,"LOR",{res:1,d:"受限访问内存"}),
  F(15,12,"HPD",{res:1,d:"层次化权限禁用"}),
  F(11,8,"VHE",{d:v=>num(v)?"1：支持 VHE":"0：无"}),
  F(7,4,"VMIDBits",{d:v=>({0:"8 位",2:"16 位"}[num(v)]||num(v))}),
  F(3,0,"HADBS",{res:1,d:"旧编码槽位（以 HAFDBS 为准）"})
];
const PAN_ROW = [
  F(63,1,"RES0",{res:1}),
  F(0,0,"PAN",{d:v=>num(v)?"1：特权态禁止访问非特权可写数据（§7.1）":"0：特权态可直接访问非特权数据"})
];
const BF = {};
BF.esr_el1 = {name:"ESR_EL1", row:ESR_ROW, note:"数据/指令中止的原因：EC=类别，ISS 含 WnR（读/写）与 FSC（fault 具体类型：权限/访问标志/对齐）。"};
BF.spsr_el1 = {name:"SPSR_EL1", upper:SPSR_UPPER, low:SPSR_LOW, alt:SPSR_ALT, grid:true, note:"异常发生在 EL1 自身：硬件把 PSTATE 存进 SPSR_EL1。注意 bit22 的 PAN 也会被一并保存（STEP9）。"};
BF.sctlr_el1 = {name:"SCTLR_EL1", row:SCTLR_ROW, note:"复位值 0x00C50838（M=0）。STEP2 置 M|C|I 开 MMU；STEP6 置/清 A 演示对齐开关。"};
BF.mair_el1 = {name:"MAIR_EL1", row:MAIR_ROW, note:"8 个 8 位属性槽（§5）：本例用 0–3。描述符只存 3 位 AttrIndx 间接引用。0x00=nGnRnE（MMIO）、0xFF=Normal WB/WA（RAM）、0x44=Normal NC、0x0C=Device-GRE。"};
BF.tcr_el1 = {name:"TCR_EL1", row:TCR_ROW, note:"翻译区形状：T0SZ=25（39 位 VA 三级）+ 4KB 粒度。HA 位（bit39）在 STEP7 开关，控制 AF 硬件更新。"};
BF.scr_el3 = {name:"SCR_EL3", row:SCR_ROW, note:"boot.S 预置 0x401：RW(bit10)=1 + NS(bit0)=1 —— 一次 ERET 从 EL3 直达非安全 EL1（AArch64）。"};
BF.hcr_el2 = {name:"HCR_EL2", row:HCR_ROW, note:"本例只设 RW(bit31)=1：经过 EL2 下降时保证 EL1 用 AArch64；VM=0（stage 2 关）。"};
BF.spsr_el3 = {name:"SPSR_EL3", upper:SPSR_UPPER, low:SPSR_LOW, alt:SPSR_ALT, grid:true, note:"boot.S 预置 0x3C5：M=EL1h + DAIF 全屏蔽；ERET 后 EL1 按它恢复。"};
BF.elr_el3 = {name:"ELR_EL3", row:ELR_ROW, note:"指向 el1_entry（0x4000003C）：这次 ERET 的目标地址。"};
BF.elr_el1 = {name:"ELR_EL1", row:ELR_ROW, note:"异常返回地址：本例 AF 步骤软件置位后重试（ELR 不 +4）；PAN 步骤 +4 跳过被拦指令。"};
BF.far_el1 = {name:"FAR_EL1", row:FAR_ROW, note:"data abort 时硬件写入的出错虚拟地址。"};
BF.ttbr0_el1 = {name:"TTBR0_EL1", row:TTBR_ROW, note:"指向 L1 表基址 0x40003000（BADDR 字段 = 地址>>1）。"};
BF.vbar_el1 = {name:"VBAR_EL1", row:VBAR_ROW, note:"指向 vector_table（0x40000800）：各属性故障都进 +0x200 的 current_el_sync_handler。"};
BF.mmfr1 = {name:"ID_AA64MMFR1_EL1", row:MMFR1_ROW, note:"HAFDBS=1：本 QEMU 只实现 HA（AF 硬件更新，§9.2）未实现 DBM；PAN=3（STEP6 用）；VMIDBits=2（16 位 VMID）。"};
BF.pan = {name:"PSTATE.PAN", row:PAN_ROW, note:"PAN 是 PSTATE 的一个位（在 SPSR 里占 bit22；msr pan 直接读写）。这里用简化的单比特视图显示 msr pan 写入的 0/1；SPSR_EL1 里的 bit22 是异常进入时它的快照。"};
const PTENAMES = {l1_0:"L1[0]（1GB 块·Device）", l1_1:"L1[1]（table→L2）", l2_blk:"L2[i]（2MB 块·Normal）", l2_8:"L2[8]（table→L3，含 PXNTable）",
  l3_0:"L3[0] read_only", l3_1:"L3[1] exec_never", l3_2:"L3[2] af_page", l3_3:"L3[3] normal_rw", l3_4:"L3[4] dbm", l3_5:"L3[5] user", l3_6:"L3[6] hier", l3_7:"L3[7] alias"};
for(const k in PTENAMES){
  BF[k] = {name:PTENAMES[k], row:PTE_ROW, note:"转换表描述符（64 位）。块描述符（L1/L2）与页描述符（L3）共用本布局；L2[8] 的 bit59 是 PXNTable（§2.1 层次化一票否决）。"};
}
const BFPRIORITY = ["esr_el1","far_el1","elr_el1","spsr_el1","pan","scr_el3","hcr_el2","spsr_el3","elr_el3","vbar_el1","sctlr_el1","mair_el1","tcr_el1","ttbr0_el1","mmfr1","l3_2","l3_0","l3_1","l3_3","l3_4","l3_5","l3_6","l3_7","l2_8","l1_0","l1_1","l2_blk"];

let bfCur = "sctlr_el1", bfPre = null, bfChg = [];

function cellCore(f, val, old, alt){
  const w = f.h-f.l+1;
  const fv = fldv(val, f.h, f.l);
  const ov = (old===null||old===undefined) ? (fv===null?0:(isBig(fv)?0n:0)) : fldv(old, f.h, f.l);
  const set = fv!==null && !(fv===0n || fv===0);
  const flip = fv!==null && fv!==ov;
  const cls = "bcell"+(f.res?" res":"")+(set?" set":"")+(alt?" alt":"")+(flip?" flip":"");
  return {cls:cls, fv:fv, w:w, set:set, flip:flip};
}
function fcell(f, val, old, alt){
  const c = cellCore(f, val, old, alt);
  const mw = Math.max(28, f.n.length*7+9);
  return '<div class="'+c.cls+'" style="flex-grow:'+c.w+";min-width:"+mw+'px"><div class="bn">'+bitrange(f)+'</div><div class="bfn">'+f.n+'</div><div class="bv">'+fvstr(c.fv,c.w)+"</div></div>";
}
function gcell(f, val, old, alt){
  const c = cellCore(f, val, old, alt);
  return '<div class="'+c.cls+'" style="grid-column:span '+c.w+'"><div class="bn">'+bitrange(f)+'</div><div class="bfn">'+f.n+'</div><div class="bv">'+fvstr(c.fv,c.w)+"</div></div>";
}
function bfFields(def){ return def.grid ? def.upper.concat(def.low) : def.row; }
function bitOwner(def, b){
  for(const f of bfFields(def)){ if(b<=f.h && b>=f.l) return f.n; }
  return "";
}
function renderBitfield(pre, changed){
  bfPre = pre; bfChg = changed || [];
  const hint = STEPS[idx] ? STEPS[idx].bf : null;
  let reveal = false;
  if($("bfauto").checked){
    if(hint && BF[hint]){
      bfCur = hint;
      reveal = true;
      $("bfselect").value = bfCur;
    } else if(bfChg.length){
      for(const k of BFPRIORITY){ if(bfChg.includes(k)){ bfCur = k; break; } }
      $("bfselect").value = bfCur;
    }
  }
  const def = BF[bfCur];
  if(!def) return;
  const val = state[bfCur];
  const old = (pre===null||pre===undefined) ? null : pre[bfCur];
  const animOld = reveal ? null : old;

  $("bfvalue").innerHTML = '<span class="bfc">'+def.name+"</span> = "+(val===null?"—（尚未写入，继续单步观察）":hx16(val));

  let chgTxt = "";
  if(val!==null){
    const ov = (old===null||old===undefined)?(isBig(val)?0n:0):old;
    const xs = [];
    for(let b=0;b<64;b++){
      if(bitOf(val,b)!==bitOf(ov,b)) xs.push("bit"+b+(bitOwner(def,b)?"("+bitOwner(def,b)+")":"")+": "+bitOf(ov,b)+"→"+bitOf(val,b));
    }
    if(reveal) chgTxt = "只读展示——复位值首次点亮（本步仅 mrs 读取，未写入）";
    else if(xs.length) chgTxt = "本步位变化："+xs.join(" · ");
    else chgTxt = bfChg.includes(bfCur)?"本步重写了该寄存器（值未变）":"本步该寄存器无变化";
  }
  $("bfchg").textContent = chgTxt;

  let h = "";
  if(def.grid){
    h += '<div class="bflbl">bits 63 … 28</div>';
    h += '<div class="bfrow">'+def.upper.map(f=>fcell(f,val,animOld,false)).join("")+"</div>";
    h += '<div class="bflbl">bits 27 … 0 —— AArch64 视图（本示例实际状态）</div>';
    h += '<div class="bfgrid">'+def.low.map(f=>gcell(f,val,animOld,false)).join("")+"</div>";
    h += '<div class="bflbl">bits 27 … 0 —— AArch32 视图（对照参考）</div>';
    h += '<div class="bfgrid">'+def.alt.map(f=>gcell(f,val,animOld,true)).join("")+"</div>";
  } else {
    h += '<div class="bflbl">bits '+(def.row[0].h)+" … 0</div>";
    h += '<div class="bfrow">'+def.row.map(f=>fcell(f,val,animOld,false)).join("")+"</div>";
  }
  $("bfwrap").innerHTML = h;

  let dh = "";
  if(val===null){
    dh = '<div class="bde"><span class="m">该寄存器尚未被写入；单步到相关步骤时位图会自动出现。</span></div>';
  } else {
    for(const f of bfFields(def)){
      const w = f.h-f.l+1;
      const fv = fldv(val, f.h, f.l);
      const ov = (old===null||old===undefined)?(fv===null?0:(isBig(fv)?0n:0)):fldv(old, f.h, f.l);
      if(f.res && (fv===0 || fv===0n)) continue;
      const chg = fv!==ov;
      let m = "";
      if(f.d){ m = (typeof f.d==="function") ? f.d(fv, val) : f.d; }
      if(!m && f.res){ m = "保留位；非零为复位/遗留默认值（架构上应读 0）"; }
      dh += '<div class="bde'+(chg?" chg":"")+'"><span class="n">'+f.n+'</span><span class="b">['+bitrange(f)+']</span><span class="v">= '+fvstr(fv,w)+'</span><span class="m">'+m+"</span></div>";
    }
    if(def.note) dh += '<div class="bde"><span class="m">'+def.note+"</span></div>";
    if(def.alt) dh += '<div class="bde"><span class="m">第二行 AArch32 视图字段仅供对照，本示例恒为 0/无效。</span></div>';
  }
  $("bfdecode").innerHTML = dh;
}

function freshState(){
  const st = {pc:A.start, el:3, mode:"EL3h", daif:15, secure:true, sp:0, pan:0,
    spEl1:null, spEl3:null,
    scr_el3:0x30, hcr_el2:null, spsr_el3:null, elr_el3:null,
    sctlr_el1:null, tcr_el1:null, mair_el1:null, ttbr0_el1:null, vbar_el1:null,
    spsr_el1:null, elr_el1:null, esr_el1:null, far_el1:null,
    l1_0:null, l1_1:null, l2_blk:null, l2_8:null,
    l3_0:null, l3_1:null, l3_2:null, l3_3:null, l3_4:null, l3_5:null, l3_6:null, l3_7:null,
    g_test:0, g_fault_ok:0, mmfr1:null, hierData:null, rwData:null};
  for(let i=0;i<=30;i++) st["x"+i] = null;
  return st;
}

function applyStep(st, s){
  const changed = [];
  for(const k in s.w){ if(st[k]!==s.w[k]){ st[k]=s.w[k]; changed.push(k); } }
  if(s.to){
    for(const k in s.to){ if(st[k]!==s.to[k]){ st[k]=s.to[k]; changed.push(k); } }
  } else if(st.pc !== s.pc+4){
    st.pc = s.pc+4; changed.push("pc");
  }
  return changed;
}

function hx16(v){
  if(v===null||v===undefined) return "—";
  return "0x"+(isBig(v)?v.toString(16):v.toString(16)).toUpperCase().padStart(8,"0").padStart(16,"0");
}
function hx8(v){ return v===null||v===undefined ? "—" : "0x"+(isBig(v)?v.toString(16):v.toString(16)).toUpperCase().padStart(8,"0"); }
function modeOfSPSR(v){ const m=num(v&0xF); return {5:"EL1h",9:"EL2h",13:"EL3h",0:"EL0t",4:"EL1t"}[m]||"?"; }
function esrDecode(v){
  if(v===null||v===undefined) return "";
  const ec=num(fldv(v,31,26));
  const wnr=num(fldv(v,6,6));
  const fsc=num(fldv(v,5,0));
  return "EC=0x"+ec.toString(16).toUpperCase()+(EC_D[ec]?" ("+EC_D[ec]+")":"")+" · WnR="+wnr+" · FSC=0x"+fsc.toString(16).toUpperCase();
}
function spsrDecode(v){
  if(v===null||v===undefined) return "";
  const nzcv=num(fldv(v,31,28)), m=num(v&0xF), daif=num(fldv(v,9,6)), pan=bitOf(v,22);
  return modeOfSPSR(v)+" · NZCV=0b"+nzcv.toString(2).padStart(4,"0")+" · DAIF=0b"+daif.toString(2).padStart(4,"0")+" · PAN="+pan;
}

const $ = id=>document.getElementById(id);
let idx = 0, state = freshState(), playing = false, timer = null, ptCur = null;

function descInfo(v){
  if(v===null||v===undefined) return null;
  const B = isBig(v)?v:BigInt(v);
  return {
    type: Number(B&3n),
    ai: Number((B>>2n)&7n),
    ap: Number((B>>6n)&3n),
    af: Number((B>>10n)&1n),
    dbm: Number((B>>51n)&1n),
    pxn: Number((B>>53n)&1n),
    uxn: Number((B>>54n)&1n),
    pxnt: Number((B>>59n)&1n),
    pa: ((B>>12n)&((1n<<39n)-1n))<<12n
  };
}
function mairSlot(i){
  const m = state.mair_el1;
  if(m===null||m===undefined) return null;
  return Number((BigInt(m)>>BigInt(i*8))&0xFFn);
}

function buildStatic(){
  const xr = $("xregs");
  let h = "";
  for(let i=0;i<=30;i++){
    h += '<div class="rrow" id="r-x'+i+'"><span class="n">X'+i+'</span><span class="v na">—</span></div>';
  }
  xr.innerHTML = h;

  const sr = $("sysregs");
  h = "";
  for(const g of SYSGROUPS){
    h += '<h3>'+g.t+'</h3><div class="reggrid">';
    for(const r of g.regs){
      if(BF[r[0]]){
        h += '<div class="rrow bf" id="r-'+r[0]+'" data-bf="'+r[0]+'" title="点击查看位域图"><span class="n">'+r[1]+'</span><span class="v na">—</span></div>';
      } else {
        h += '<div class="rrow" id="r-'+r[0]+'" title=""><span class="n">'+r[1]+'</span><span class="v na">—</span></div>';
      }
    }
    h += "</div>";
  }
  sr.innerHTML = h;
  sr.addEventListener("click", e=>{
    const r = e.target.closest(".rrow");
    if(!r || !r.dataset.bf) return;
    bfCur = r.dataset.bf;
    $("bfselect").value = bfCur;
    $("bfauto").checked = false;
    renderBitfield(bfPre, bfChg);
    $("bfpanel").scrollIntoView({behavior:"smooth", block:"nearest"});
  });

  const bs = $("bfselect");
  h = "";
  for(const k of BFPRIORITY) h += '<option value="'+k+'">'+BF[k].name+"</option>";
  bs.innerHTML = h;
  bs.value = bfCur;
  bs.addEventListener("change", ()=>{
    bfCur = bs.value;
    $("bfauto").checked = false;
    renderBitfield(bfPre, bfChg);
  });

  const ph = $("phases");
  h = "";
  PHASES.forEach((p,i)=>{ h += '<span class="chip" data-ph="'+i+'">'+p.name+"</span>"; });
  ph.innerHTML = h;
  ph.addEventListener("click", e=>{
    const c = e.target.closest(".chip");
    if(!c) return;
    const want = +c.dataset.ph;
    let t = 0;
    for(let i=0;i<STEPS.length;i++) if(STEPS[i].ph===want){ t=i; break; }
    pause(); gotoIdx(t);
  });

  const tr = $("trace");
  h = "";
  let lastPh = -1;
  STEPS.forEach((s,i)=>{
    if(s.ph!==lastPh){
      lastPh = s.ph;
      h += '<div class="phdr">'+PHASES[s.ph].name+' <small>'+PHASES[s.ph].hint+"</small></div>";
    }
    h += '<div class="trow'+(s.hw?" hw":"")+'" data-i="'+i+'"><span class="a">'+hx8(s.pc)+'</span><span class="c">'+s.code+"</span></div>";
  });
  tr.innerHTML = h;
  tr.addEventListener("click", e=>{
    const r = e.target.closest(".trow");
    if(!r) return;
    pause(); gotoIdx(+r.dataset.i);
  });
}

function renderVec(hitOff){
  const addr = state.vbar_el1;
  $("vecaddr").textContent = "VBAR_EL1 = "+(addr===null?"—（尚未设置）":hx8(addr))+" · 异常发生在 EL1 自身（EL1h+SP_ELx），同步走 +0x200 槽（对比 03/04 的 +0x400 低 EL 槽）";
  const groups = [
    {t:"当前EL SP_EL0", base:0x000},
    {t:"当前EL SP_ELx", base:0x200},
    {t:"低EL AArch64", base:0x400},
    {t:"低EL AArch32", base:0x600}
  ];
  const slots = [["0x000","同步"],["0x080","IRQ"],["0x100","FIQ"],["0x180","SError"],
    ["0x200","同步"],["0x280","IRQ"],["0x300","FIQ"],["0x380","SError"],
    ["0x400","同步"],["0x480","IRQ"],["0x500","FIQ"],["0x580","SError"],
    ["0x600","同步"],["0x680","IRQ"],["0x700","FIQ"],["0x780","SError"]];
  let h = "", gi = 0;
  for(const g of groups){
    h += '<div class="grouph">'+g.t+"</div>";
    for(let s=0;s<4;s++){
      const off = slots[gi][0];
      const live = off==="0x200" ? "current_el_sync_handler" : null;
      const cls = "vcell"+(live?" live":"");
      h += '<div class="'+cls+'" data-vec="'+off+'"><span class="off">+'+off+'</span> <span class="ty">'+slots[gi][1]+'</span><br><span class="hd">'+(live||"unexpected_handler")+"</span></div>";
      gi++;
    }
  }
  $("vt").innerHTML = h;
  if(hitOff!==undefined && hitOff!==null){
    const cell = document.querySelector('.vcell[data-vec="'+hitOff+'"]');
    if(cell){ cell.classList.remove("hit"); void cell.offsetWidth; cell.classList.add("hit"); }
  }
}

const PAGENAMES = ["STEP4 只读目标","STEP5 非执行目标","STEP7 AF 演示","STEP6/11 对齐与别名","STEP8 DBM","STEP9 EL0 可写","STEP10 层次化","STEP11 别名入口"];

function renderPT(ev){
  const s = STEPS[idx];
  if(s.page!==undefined) ptCur = s.page;
  else if(ev && ev.page!==undefined) ptCur = ev.page;
  const mmuOn = state.sctlr_el1!==null && (state.sctlr_el1&1);
  const l2_8i = state.l2_8===null?null:descInfo(state.l2_8);
  $("ptheader").innerHTML = "TTBR0_EL1 = "+hx8(state.ttbr0_el1)+"（L1 基址） · TCR_EL1 = "+hx16(state.tcr_el1)+"（T0SZ=25 → 39 位 VA，三级翻译，4KB 粒度） · MMU "+(mmuOn?"<b>开（M=1）</b>":"<b>关（M=0）</b>——一切按 Device-nGnRnE")+
    "<br>L1[0] = "+(state.l1_0===null?"—":hx16(state.l1_0))+"（1GB Device-nGnRnE 块：MMIO 区 0x0–0x3FFF_FFFF） · L1[1] = "+(state.l1_1===null?"—":hx16(state.l1_1))+"（table → L2） · L2[i] = "+(state.l2_blk===null?"—":hx16(state.l2_blk))+"（2MB Normal 块 × 512） · L2[8] = "+(state.l2_8===null?"—":hx16(state.l2_8))+"（table → L3"+(l2_8i&&l2_8i.pxnt?"，PXNTable=1 一票否决子树执行":"")+"）";

  let wh = "";
  if(ptCur===null || state["l3_"+ptCur]===null){
    wh = '<span class="dim">—（单步到 STEP4+ 的测试页访问时，此处展示该页的三级走查与有效属性）</span>';
  } else {
    const v = state["l3_"+ptCur];
    const d = descInfo(v);
    const ma = mairSlot(d.ai);
    const va = 0x41000000 + ptCur*0x1000;
    const effPxn = d.pxn || (l2_8i && l2_8i.pxnt);
    wh = 'VA <b class="wk">'+hx8(va)+'</b> → L1[1] = <b>'+hx16(state.l1_1)+'</b>（table）→ L2[8] = <b>'+hx16(state.l2_8)+'</b>（table'+(l2_8i&&l2_8i.pxnt?"，PXNTable=1":"")+')→ L3['+ptCur+'] = <b>'+hx16(v)+'</b>（page）→ PA <b class="wk">'+"0x"+d.pa.toString(16).toUpperCase()+'</b>'+
      '<br>有效属性：AttrIndx='+d.ai+' → MAIR['+d.ai+'] = 0x'+(ma===null?"??":ma.toString(16).toUpperCase().padStart(2,"0"))+' → <b class="'+(ma!==null&&(ma&0xF0)===0?"resb":"res")+'">'+(ma===null?"—":mairDesc(ma))+'</b> · AP='+(d.ap>>1)+d.ap%2+'（'+apDesc(d.ap).split("：")[1]+'） · PXN='+d.pxn+(l2_8i&&l2_8i.pxnt?'（或 PXNTable=1 → 实际<b class="resb">不可执行</b>）':'')+' · AF='+d.af+' · DBM='+d.dbm+
      (effPxn?' → <b class="resb">该页对 EL1 不可执行</b>':'');
  }
  $("ptwalk").innerHTML = wh;

  let h = '<div class="ptc h">VA</div><div class="ptc h">L3[n] 描述符</div><div class="ptc h">PA</div><div class="ptc h">AttrIndx → 类型</div><div class="ptc h">AP</div><div class="ptc h">PXN / UXN / DBM / AF</div><div class="ptc h">用途</div>';
  for(let n=0;n<8;n++){
    const v = state["l3_"+n];
    const isCur = ptCur===n;
    const hit = ev && ev.page===n;
    const stl = isCur ? "background:#1f6feb2b;" : "";
    if(v===null){
      h += '<div class="ptc" style="'+stl+'">'+hx8(0x41000000+n*0x1000)+'</div><div class="ptc dim" style="'+stl+'">—</div><div class="ptc dim" style="'+stl+'">—</div><div class="ptc dim" style="'+stl+'">—</div><div class="ptc dim" style="'+stl+'">—</div><div class="ptc dim" style="'+stl+'">—</div><div class="ptc'+(hit?" hit":"")+'" style="'+stl+'">'+PAGENAMES[n]+"</div>";
      continue;
    }
    const d = descInfo(v);
    const ma = mairSlot(d.ai);
    const apS = ["EL1 RW","EL0+1 RW","EL1 RO","EL1RO/EL0RW"][d.ap];
    const flags = (d.pxn?"PXN=1":"PXN=0")+(d.uxn?" UXN=1":"")+(d.dbm?" DBM=1":"");
    const faultRow = ev && ev.page===n && ev.kind==="exc";
    const cls = "ptc"+(faultRow?" bad":"")+(hit?" hit":"");
    h += '<div class="'+cls+'" style="'+stl+'">'+hx8(0x41000000+n*0x1000)+'</div><div class="'+cls+'" style="'+stl+'">'+hx16(v)+'</div><div class="'+cls+'" style="'+stl+'">0x'+d.pa.toString(16).toUpperCase()+'</div><div class="'+cls+'" style="'+stl+'">'+d.ai+' → '+(ma===null?"—":mairDesc(ma))+'</div><div class="'+cls+'" style="'+stl+'">'+apS+'</div><div class="'+cls+'" style="'+stl+'">'+flags+'<span class="sub">AF='+d.af+"</span></div><div class='"+cls+"' style='"+stl+"'>"+PAGENAMES[n]+"</div>";
  }
  $("pttbl").innerHTML = h;
}

function setVal(id, txt, chg, title){
  const el = $(id);
  if(!el) return;
  const v = el.querySelector(".v");
  v.textContent = txt;
  v.classList.toggle("na", txt==="—");
  el.classList.toggle("chg", !!chg);
  if(title!==undefined) el.title = title;
}

function renderRegs(changed){
  const ch = new Set(changed);
  for(let i=0;i<=30;i++) setVal("r-x"+i, state["x"+i]===null?"—":hx16(state["x"+i]), ch.has("x"+i));
  for(const g of SYSGROUPS){
    for(const r of g.regs){
      const k = r[0];
      let title = "";
      if(k==="esr_el1") title = esrDecode(state[k]);
      if(k==="spsr_el1") title = spsrDecode(state[k]);
      if(k==="spsr_el3") title = spsrDecode(state[k]);
      if(k==="scr_el3" && state[k]!==null) title = "RW="+bitOf(state[k],10)+" NS="+bitOf(state[k],0);
      if(k==="hcr_el2" && state[k]!==null) title = "RW="+bitOf(state[k],31)+" VM="+bitOf(state[k],0);
      if(k==="pan"){ setVal("r-pan", state[k]===null?"—":(state[k]?"1":"0"), ch.has(k)); continue; }
      if(k==="sctlr_el1" && state[k]!==null) title = "M="+((state[k]>>0)&1)+" A="+((state[k]>>1)&1)+" C="+((state[k]>>2)&1)+" I="+((state[k]>>12)&1);
      if(k==="tcr_el1" && state[k]!==null) title = "HA="+bitOf(state[k],39);
      if(k.startsWith("l3_") || k.startsWith("l1_") || k.startsWith("l2_")){
        const d = descInfo(state[k]);
        if(d) title = "AttrIndx="+d.ai+" AP="+d.ap+" AF="+d.af+" PXN="+d.pxn+" UXN="+d.uxn+" DBM="+d.dbm+(d.pxnt?" PXNTable=1":"");
      }
      setVal("r-"+k, state[k]===null?"—":hx16(state[k]), ch.has(k), title);
    }
  }
  setVal("r-sp", state.sp===null?"—":hx16(state.sp), ch.has("sp"));
  setVal("r-spel1", state.spEl1===null?"—":hx16(state.spEl1), ch.has("spEl1"));
  setVal("r-spel3", state.spEl3===null?"—":hx16(state.spEl3), ch.has("spEl3"));

  $("v-pc").textContent = hx8(STEPS[idx].pc);
  $("ts-pc").classList.toggle("chg", ch.has("pc"));
  $("v-el").textContent = "EL"+state.el;
  $("ts-el").classList.toggle("chg", ch.has("el"));
  const d = state.daif;
  $("daifl").innerHTML = ["D","A","I","F"].map((c,i)=>'<span class="'+(((d>>(3-i))&1)?"m":"")+'" title="'+c+"="+(d>>(3-i)&1)+'">'+c+"</span>").join(" ")
    + ' <span class="dv">0b'+d.toString(2).padStart(4,"0")+'</span>';
  $("ts-daif").title = "D="+((d>>3)&1)+" A="+((d>>2)&1)+" I="+((d>>1)&1)+" F="+(d&1)+"\n本例全程屏蔽中断：boot 置 SPSR_EL3=0x3C5（DAIF=1111），ERET 恢复进 PSTATE；\n异常进入再置 A/I=1（本已为 1，D/F 不变），ERET 又从 SPSR_EL1 恢复 1111；\n程序从不执行 msr daifclr —— 所以四盏灯全程点亮，这不是渲染错误。";
  $("ts-daif").classList.toggle("chg", ch.has("daif"));
  $("panv").textContent = state.pan ? "PAN=1" : "PAN=0";
  $("ts-pan").classList.toggle("chg", ch.has("pan"));
}

function renderEL(){
  document.querySelectorAll(".elrow").forEach(r=>{
    r.classList.toggle("on", +r.dataset.el===state.el);
  });
  $("sp1").textContent = "SP_EL1 "+(state.spEl1===null?"—":hx8(state.spEl1));
  $("sp2").textContent = "SP_EL2 —";
  $("sp3").textContent = "SP_EL3 "+(state.spEl3===null?"—":hx8(state.spEl3));
  const sec = $("secv");
  sec.textContent = state.secure ? "Secure" : "Non-secure";
  sec.classList.toggle("ns", !state.secure);
  $("modev").textContent = state.mode;
}

function elBadge(ev){
  if(!ev || (ev.kind!=="exc" && ev.kind!=="eret")) return;
  const col = $("elcol");
  const rows = col.querySelectorAll(".elrow");
  const up = ev.kind==="exc";
  const from = up?ev.from:ev.to, to = up?ev.to:ev.from;
  const src = rows[3-from];
  const dst = rows[3-to];
  if(!src||!dst) return;
  const b = document.createElement("div");
  b.className = "tbadge "+(up?"up":"down");
  b.textContent = (up?"▲ "+ev.cause+"：EL"+from+" → EL"+to : "▼ "+ev.cause+"：EL"+from+" → EL"+to);
  const y = (src.offsetTop + dst.offsetTop)/2;
  b.style.top = y+"px";
  col.appendChild(b);
  setTimeout(()=>b.remove(), 1400);
}

const TAGCLS = {"[REG]":"c-reg","[VAL]":"c-val","[PTE]":"c-pte","[MMU]":"c-mmu","[DEV]":"c-dev","[EXC]":"c-exc","[OK]":"c-ok","[WARN]":"c-warn","[INFO]":"c-mmu"};

function dw(s){
  let w = 0;
  for(const ch of String(s)){
    const cp = ch.codePointAt(0);
    w += (cp<0x80 || (cp>=0x80 && cp<0x800)) ? 1 : 2;
  }
  return w;
}
function padw(s, width){
  let out = String(s);
  let w = dw(out);
  while(w < width){ out += " "; w++; }
  return out;
}
function hx16pad(v){ return (isBig(v)?v.toString(16):v.toString(16)).padStart(16,"0"); }

function renderConsole(){
  const c = $("console");
  let h = "";
  for(let i=0;i<=idx;i++){
    for(const lg of STEPS[i].logs){
      if(lg.k==="blank"){ h += '<div class="cl"></div>'; }
      else if(lg.k==="banner"){ h += '<div class="cl banner">'+lg.t+"</div>"; }
      else if(lg.k==="kv"){ h += '<div class="cl kv"><span class="kk">'+padw(lg.key,36)+"</span>: "+lg.val+"</div>"; }
      else if(lg.k==="reg"){ h += '<div class="cl"><span class="tag c-reg">'+padw("[REG]",6)+"</span>"+padw(lg.name,36)+"= 0x"+hx16pad(lg.val)+"</div>"; }
      else if(lg.k==="dec"){ h += '<div class="cl"><span class="tag c-val">'+padw("[VAL]",6)+"</span>"+padw(lg.name,36)+"= "+lg.val+"</div>"; }
      else if(lg.k==="step"){ h += '<div class="cl step">'+lg.t+"</div>"; }
      else if(lg.k==="ln"){ h += '<div class="cl"><span class="tag '+(TAGCLS[lg.tag]||"")+'">'+padw(lg.tag,6)+"</span>"+lg.t+"</div>"; }
    }
  }
  c.innerHTML = h;
  c.scrollTop = c.scrollHeight;
}

function renderDesc(changed){
  const s = STEPS[idx];
  $("dloc").textContent = s.loc + (s.hw?"  ·  硬件/隐含动作":"");
  $("dcode").textContent = s.code;
  $("descbox").classList.toggle("hwstep", !!s.hw);
  $("ddesc").textContent = s.desc;
  const parts = [];
  for(const k in s.w){
    if(k==="x30") continue;
    const isFlag = k.startsWith("g_");
    parts.push(NAMEMAP[k]+" ← "+(isFlag?String(s.w[k]):hx16(s.w[k])));
  }
  if(s.w.x30!==undefined) parts.push("X30(LR) ← "+hx8(s.w.x30));
  if(s.to){
    if(s.to.pc!==undefined) parts.push("PC ← "+hx8(s.to.pc));
    if(s.to.el!==undefined) parts.push("PSTATE ← "+s.to.mode+"（EL"+s.to.el+"，DAIF="+(s.to.daif?"屏蔽":"开放")+"）");
    if(s.to.sp!==undefined) parts.push("SP ← "+hx16(s.to.sp));
    if(s.to.secure!==undefined) parts.push("安全状态 ← "+(s.to.secure?"Secure":"Non-secure"));
  }
  const w = $("writes");
  if(parts.length){
    w.innerHTML = "<div>本步效果：</div>"+parts.map(p=>"<div>  <b>"+p+"</b></div>").join("");
    w.style.display = "block";
  } else {
    w.style.display = "none";
  }
}

function renderTrace(){
  const cur = document.querySelector('.trow[data-i="'+idx+'"]');
  document.querySelectorAll(".trow.cur").forEach(r=>r.classList.remove("cur"));
  if(cur){ cur.classList.add("cur"); cur.scrollIntoView({block:"nearest"}); }
  document.querySelectorAll(".chip.cur").forEach(c=>c.classList.remove("cur"));
  const chip = document.querySelector('.chip[data-ph="'+STEPS[idx].ph+'"]');
  if(chip) chip.classList.add("cur");
}

function renderProg(){
  $("prog").textContent = "步骤 "+(idx+1)+"/"+STEPS.length+" · "+PHASES[STEPS[idx].ph].name;
  $("bprev").disabled = idx===0;
  $("bnext").disabled = idx===STEPS.length-1;
}

function gotoIdx(i, animate){
  idx = Math.max(0, Math.min(STEPS.length-1, i));
  const st = freshState();
  let changed = [], pre = null;
  for(let j=0;j<=idx;j++){
    if(j===idx){
      pre = {};
      for(const k in BF) pre[k] = st[k];
      changed = applyStep(st, STEPS[j]);
    } else {
      applyStep(st, STEPS[j]);
    }
  }
  state = st;
  const ev = STEPS[idx].ev;
  renderTrace();
  renderRegs(changed);
  renderEL();
  renderVec(animate!==false && ev && ev.kind==="exc" && ev.vec!==undefined ? "0x"+ev.vec.toString(16) : null);
  renderPT(animate!==false ? ev : null);
  renderDesc();
  renderConsole();
  renderProg();
  renderBitfield(pre, changed);
  if(animate!==false){
    elBadge(ev);
  }
}

function step(){ if(idx<STEPS.length-1) gotoIdx(idx+1); else pause(); }
function play(){
  if(playing) return;
  playing = true;
  $("bplay").textContent = "暂停";
  const tick = ()=>{
    if(!playing) return;
    step();
    if(idx>=STEPS.length-1){ pause(); return; }
    timer = setTimeout(tick, +$("speed").value);
  };
  tick();
}
function pause(){
  playing = false;
  clearTimeout(timer);
  $("bplay").textContent = "自动运行";
}

$("bnext").addEventListener("click", ()=>{ pause(); step(); });
$("bprev").addEventListener("click", ()=>{ pause(); gotoIdx(idx-1); });
$("bplay").addEventListener("click", ()=>{ playing?pause():play(); });
$("breset").addEventListener("click", ()=>{ pause(); gotoIdx(0); });
document.addEventListener("keydown", e=>{
  if(e.target.tagName==="SELECT") return;
  if(e.code==="Space"){ e.preventDefault(); playing?pause():play(); }
  else if(e.code==="ArrowRight"){ e.preventDefault(); pause(); step(); }
  else if(e.code==="ArrowLeft"){ e.preventDefault(); pause(); gotoIdx(idx-1); }
  else if(e.code==="KeyR"){ pause(); gotoIdx(0); }
});

buildStatic();
gotoIdx(0);
