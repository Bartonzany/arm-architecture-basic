
const SYSGROUPS = [
  {t:"EL3（Secure Monitor）", regs:[["scr_el3","SCR_EL3"],["vbar_el3","VBAR_EL3"],["spsr_el3","SPSR_EL3"],["elr_el3","ELR_EL3"],["esr_el3","ESR_EL3"]]},
  {t:"EL2（hypervisor）", regs:[["hcr_el2","HCR_EL2"],["vbar_el2","VBAR_EL2"],["spsr_el2","SPSR_EL2"],["elr_el2","ELR_EL2"],["esr_el2","ESR_EL2"],["vpidr_el2","VPIDR_EL2"],["vmpidr_el2","VMPIDR_EL2"],["cntvoff_el2","CNTVOFF_EL2"],["vttbr_el2","VTTBR_EL2"],["vtcr_el2","VTCR_EL2"],["hpfar_el2","HPFAR_EL2"],["ttbr0_el2","TTBR0_EL2"]]},
  {t:"EL1（guest）", regs:[["sctlr_el1","SCTLR_EL1"],["ttbr0_el1","TTBR0_EL1"],["tcr_el1","TCR_EL1"],["mair_el1","MAIR_EL1"],["vbar_el1","VBAR_EL1"],["spsr_el1","SPSR_EL1"],["elr_el1","ELR_EL1"],["midr_el1","MIDR_EL1（虚拟值）"],["mpidr_el1","MPIDR_EL1（虚拟值）"]]},
  {t:"计数器", regs:[["cntpct","CNTPCT_EL0（物理）"],["cntvct","CNTVCT_EL0（虚拟）"]]},
  {t:"内存 / 标志", regs:[["g_trapped","[g_trapped] 0x40005000"],["g_virq_ok","[g_virq_ok] 0x40005010"],["g_vfiq_ok","[g_vfiq_ok] 0x40005014"],["g_vserr_ok","[g_vserr_ok] 0x40005018"],["g_stage2_fault","[g_stage2_fault] 0x40005008"]]},
  {t:"页表（L1 entry）", regs:[["s1e0","stage1[0]（0x0）"],["s1e1","stage1[1]（0x40000000）"],["s1e2","stage1[2]（0x80000000）"],["s2e0","stage2[0]（0x0）"],["s2e1","stage2[1]（0x40000000）"]]}
];

const NAMEMAP = {pc:"PC", el:"EL", mode:"PSTATE.M", daif:"PSTATE.DAIF", sp:"SP", spEl1:"SP_EL1", spEl2:"SP_EL2", spEl3:"SP_EL3", secure:"安全状态"};
for(const g of SYSGROUPS) for(const r of g.regs) NAMEMAP[r[0]] = r[1];
for(let i=0;i<=30;i++) NAMEMAP["x"+i] = "X"+i;

const MODE_D = {0:"EL0t（用户态，用 SP_EL0）",4:"EL1t",5:"EL1h（guest 内核，用 SP_ELx）",8:"EL2t",9:"EL2h（hypervisor，用 SP_ELx）",12:"EL3t",13:"EL3h（Secure Monitor，用 SP_ELx）"};
const EC_D = {0x15:"SVC（AArch64 系统调用）",0x16:"HVC（虚拟化调用）",0x17:"SMC（安全监控调用）",0x3C:"BRK（软件断点）",0x00:"UNDEFINED（未定义指令）",0x01:"Trapped WFI/WFE（陷阱 WFI/WFE）",0x18:"Trapped MRS/MSR（系统寄存器陷阱）",0x24:"Data abort（低 EL 数据中止）"};

function F(h,l,n,o){ return Object.assign({h:h,l:l,n:n},o||{}); }
function fldv(v,h,l){
  if(v===null||v===undefined) return null;
  return Math.floor(v/Math.pow(2,l))%Math.pow(2,h-l+1);
}
function fvstr(fv,w){
  if(fv===null) return "·";
  return w<=4 ? fv.toString(2).padStart(w,"0") : "0x"+fv.toString(16);
}
function bitrange(f){ return f.h===f.l ? String(f.h) : f.h+":"+f.l; }

const SPSR_UPPER = [
  F(63,36,"RES0",{res:1}),
  F(35,32,"UINJ",{res:1,d:"架构扩展字段（FEAT_NMI 引入，本示例恒为 0）"}),
  F(31,31,"N",{d:"条件标志：负（Negative）"}),
  F(30,30,"Z",{d:"条件标志：零（Zero）"}),
  F(29,29,"C",{d:"条件标志：进位/借位（Carry）"}),
  F(28,28,"V",{d:"条件标志：有符号溢出（oVerflow）"})
];
const SPSR_LOW = [
  F(27,25,"RES0",{res:1,d:"AArch64 下保留（Q / IT[1:0] 仅 AArch32 有效）"}),
  F(24,24,"DIT",{d:"数据无关时间（FEAT_DIT）"}),
  F(23,23,"UAO",{d:"未对齐访问覆盖（FEAT_UAO）"}),
  F(22,22,"PAN",{d:"特权访问永不（FEAT_PAN）"}),
  F(21,21,"SS",{d:"软件单步状态位（配合 MDSCR_EL1.SS）"}),
  F(20,20,"IL",{d:"非法执行状态位（位宽组合非法时置位）"}),
  F(19,13,"RES0",{res:1,d:"保留"}),
  F(12,12,"SSBS",{d:"推测屏障抑制提示（FEAT_SSBS）"}),
  F(11,10,"RES0",{res:1,d:"保留"}),
  F(9,9,"D",{d:v=>v?"1：Debug 异常屏蔽":"0：Debug 异常开放"}),
  F(8,8,"A",{d:v=>v?"1：SError 中止屏蔽":"0：SError 开放"}),
  F(7,7,"I",{d:v=>v?"1：IRQ 屏蔽（异常入口自动置 1）":"0：IRQ 开放（允许中断）"}),
  F(6,6,"F",{d:v=>v?"1：FIQ 屏蔽":"0：FIQ 开放"}),
  F(5,4,"RES0",{res:1,d:"保留（T / M[4] 仅 AArch32 有效）"}),
  F(3,0,"M",{d:v=>MODE_D[v]||"保留编码"})
];
const SPSR_ALT = [
  F(27,27,"Q"),F(26,25,"IT[1:0]"),F(24,24,"DIT"),F(23,23,"SSBS"),F(22,22,"PAN"),F(21,21,"SS"),F(20,20,"IL"),
  F(19,16,"GE"),F(15,10,"IT[7:2]"),F(9,9,"E"),F(8,8,"A"),F(7,7,"I"),F(6,6,"F"),F(5,5,"T"),F(4,4,"M[4]"),F(3,0,"M")
];
const ESR_ROW = [
  F(63,32,"ISS2",{res:1,d:"ISS 扩展位（本示例恒为 0）"}),
  F(31,26,"EC",{d:v=>EC_D[v]||"其他/未知类别"}),
  F(25,25,"IL",{d:v=>v?"1：32 位指令触发（IL=1）":"0：（保留）"}),
  F(24,0,"ISS",{d:(v,full)=>{
    const ec = full===null?null:fldv(full,31,26);
    if(ec===0x16||ec===0x17) return "imm16 = 0x"+(v&0xFFFF).toString(16)+"（触发指令立即数）";
    if(ec===0x01) return "TI = "+(v&0xF)+"（0=WFI，1=WFE）——本例 WFI 陷阱";
    if(ec===0x18){
      const op0=fldv(v,21,20), op1=fldv(v,16,14), crn=fldv(v,13,10), crm=fldv(v,4,1), op2=fldv(v,19,17), rt=fldv(v,9,5), rd=v&1;
      return "Op0="+op0+" Op1="+op1+" CRn="+crn+" CRm="+crm+" Op2="+op2+" Rt=X"+rt+"，"+(rd?"读":"写")+(op1===4?"（Op1=4 → 访问 _EL2 寄存器，NV 嵌套特征）":"");
    }
    if(ec===0x24){
      const wnr=fldv(v,6,6), dfsc=v&0x3F;
      return (wnr?"写访问":"读访问")+" · DFSC=0x"+dfsc.toString(16)+(dfsc===0x05?"（Translation fault, stage 2）":"");
    }
    return "指令相关状态";
  }})
];
const SCR_ROW = [
  F(31,25,"RES0",{res:1}),
  F(24,24,"NSE",{d:"RME 路由域选择（本例 0）"}),
  F(23,19,"RES0",{res:1}),
  F(18,18,"EEL2",{d:v=>v?"1：启用安全 EL2（FEAT_SEL2，§12）← 本示例关键":"0：EL2 仅在 Non-secure 可用"}),
  F(17,15,"RES0",{res:1}),
  F(14,14,"TWE",{d:"Trap WFE 到 EL3"}),
  F(13,13,"TWI",{d:"Trap WFI 到 EL3"}),
  F(12,12,"RES0",{res:1}),
  F(11,11,"ST",{d:"Secure 自托管 trace 使能"}),
  F(10,10,"RW",{d:v=>v?"1：下一级（EL2）为 AArch64":"0：下一级为 AArch32"}),
  F(9,9,"RES0",{res:1}),
  F(8,8,"HCE",{d:v=>v?"1：HVC 使能（EL1 可发 HVC，§11 用）":"0：HVC 视为未定义"}),
  F(7,7,"SMD",{d:v=>v?"1：SMC 禁用":"0：SMC 可用"}),
  F(6,5,"RES0",{res:1,d:"保留"}),
  F(4,4,"SIF",{d:v=>v?"1：Secure 态禁止非安全取指":"0：不限制取指"}),
  F(3,3,"EA",{d:v=>v?"1：外部中止/SError 路由到 EL3":"0：按当前 EL 路由"}),
  F(2,2,"FIQ",{d:v=>v?"1：FIQ 路由到 EL3":"0：按路由规则"}),
  F(1,1,"IRQ",{d:v=>v?"1：IRQ 路由到 EL3":"0：IRQ 按路由规则"}),
  F(0,0,"NS",{d:v=>v?"1：ERET 后进入 Non-secure 世界 ← §12 演示切换":"0：保持 Secure"})
];
const HCR_ROW = [
  F(63,43,"RES0",{res:1}),
  F(42,42,"NV",{d:v=>v?"1：嵌套虚拟化（§11）：低 EL 访问 _EL2 寄存器全部陷阱":"0：不陷阱（本例常态）"}),
  F(41,35,"RES0",{res:1}),
  F(34,34,"E2H",{d:v=>v?"1：VHE（§10）：EL2 重定向 _EL1 编码到 _EL2 寄存器":"0：普通 EL2"}),
  F(33,32,"RES0",{res:1}),
  F(31,31,"RW",{d:v=>v?"1：EL1 为 AArch64":"0：EL1 为 AArch32"}),
  F(30,30,"RES0",{res:1}),
  F(29,29,"HCD",{d:v=>v?"1：HVC 禁用":"0：HVC 可用（本例）"}),
  F(28,28,"RES0",{res:1}),
  F(27,27,"TGE",{d:v=>v?"1：一般异常 trap 到 EL2":"0：不 trap"}),
  F(26,26,"TVM",{d:"Trap 虚拟内存控制寄存器到 EL2"}),
  F(25,19,"RES0",{res:1}),
  F(18,18,"TID3",{d:v=>v?"1：ID group3（ID_AA64*）访问陷阱到 EL2 ← §7.1":"0：直读真值"}),
  F(17,14,"RES0",{res:1}),
  F(13,13,"TWI",{d:v=>v?"1：WFI 陷阱到 EL2（§7）← 本例由软件模拟":"0：WFI 直通硬件"}),
  F(12,9,"RES0",{res:1}),
  F(8,8,"VSE",{d:v=>v?"1：vSError 挂起（§8，注入后置位）":"0：无挂起 vSError"}),
  F(7,7,"VI",{d:v=>v?"1：vIRQ 挂起（§8，注入后置位）":"0：无挂起 vIRQ"}),
  F(6,6,"VF",{d:v=>v?"1：vFIQ 挂起（§8，注入后置位）":"0：无挂起 vFIQ"}),
  F(5,5,"AMO",{d:v=>v?"1：物理 SError/虚拟 SError 路由使能（vSError 送达 EL1）":"0：不路由"}),
  F(4,4,"IMO",{d:v=>v?"1：物理 IRQ/虚拟 IRQ 路由使能（vIRQ 送达 EL1）← §8 前提":"0：IRQ 按物理路由"}),
  F(3,3,"FMO",{d:v=>v?"1：物理 FIQ/虚拟 FIQ 路由使能（vFIQ 送达 EL1）":"0：不路由"}),
  F(2,1,"RES0",{res:1}),
  F(0,0,"VM",{d:v=>v?"1：启用 stage 2 翻译（§6）← IPA 隔离总开关":"0：stage 2 关闭（IPA=PA）"})
];
const VTCR_ROW = [
  F(31,19,"RES0",{res:1}),
  F(18,16,"PS",{d:"PA 空间大小（0=32 位）"}),
  F(15,14,"TG0",{d:v=>"stage2 页表粒度（"+(v===0?"0=4KB":v===1?"1=16KB":"2=64KB")+"）"}),
  F(13,12,"SH0",{d:"表共享属性（1=外层可共享）"}),
  F(11,10,"ORGN0",{d:"表外层 cache 属性"}),
  F(9,8,"IRGN0",{d:"表内层 cache 属性（3=WB WA）"}),
  F(7,6,"SL0",{d:v=>v?"1：从 L1 表开始遍历（3 级翻译，配 T0SZ=25）":"0：从 L0 开始"}),
  F(5,0,"T0SZ",{d:v=>"IPA 空间 = 64−"+v+" 位（"+(64-v)+" 位）"})
];
const VTTBR_ROW = [
  F(63,48,"VMID",{d:"虚拟机标识（本例 0）：TLB 按 VMID 区分各虚拟机的翻译缓存"}),
  F(47,1,"BADDR",{d:"stage2 页表基址（指向 L1 表）"}),
  F(0,0,"CnP",{d:"表是否可跨 PE 共享"})
];
const HPFAR_ROW = [
  F(63,40,"RES0",{res:1}),
  F(39,4,"FPA",{d:v=>v?"故障 IPA 页帧（IPA = "+(v*4096).toString(16).toUpperCase()+"）":"0：无记录"}),
  F(3,0,"RES0",{res:1})
];
const MIDR_ROW = [
  F(31,24,"Implementer",{d:v=>v===0x41?"0x41：ARM（伪装）":"0x"+v.toString(16)}),
  F(23,20,"Variant",{d:"版本变体"}),
  F(19,16,"Architecture",{d:v=>v===0xF?"0xF：定义为 AArch64 处理器":"0x"+v.toString(16)}),
  F(15,4,"PartNum",{d:v=>"0x"+v.toString(16)+"（QEMU max 默认伪装值）"}),
  F(3,0,"Revision",{d:"修订号"})
];
const MPIDR_ROW = [
  F(31,31,"RES1",{res:1}),
  F(30,30,"U",{d:v=>v?"1：单处理器系统（伪装）":"0：多处理器"}),
  F(29,25,"RES0",{res:1}),
  F(24,24,"MT",{d:"多线程亲和格式"}),
  F(23,16,"Aff2",{d:"簇 2 级亲和（伪装 0xA8）"}),
  F(15,8,"Aff1",{d:"簇 1 级亲和"}),
  F(7,0,"Aff0",{d:"核号（伪装 1）"})
];
const SCTLR_ROW = [
  F(31,26,"RES0",{res:1}),
  F(25,25,"EE",{d:v=>v?"1：整体大端":"0：整体小端"}),
  F(24,24,"E0E",{d:"EL0 数据端序"}),
  F(23,20,"RES0",{res:1}),
  F(19,19,"WXN",{d:"可写不可执行"}),
  F(18,18,"nTWE",{d:"WFE 不 trap"}),
  F(17,17,"RES0",{res:1}),
  F(16,16,"nTWI",{d:"WFI 不 trap"}),
  F(15,13,"RES0",{res:1}),
  F(12,12,"I",{d:v=>v?"1：指令 cache 使能":"0：关闭"}),
  F(11,6,"RES0",{res:1}),
  F(5,5,"RES0",{res:1}),
  F(4,4,"SA0",{d:"EL0 SP 对齐检查"}),
  F(3,3,"SA",{d:"SP 对齐检查"}),
  F(2,2,"C",{d:"数据 cache"}),
  F(1,1,"A",{d:"对齐检查"}),
  F(0,0,"M",{d:v=>v?"1：stage 1 MMU 开启（VA→IPA）← §6 演示":"0：MMU 关闭（VA=IPA 直通）"})
];
const TCR_ROW = [
  F(31,16,"RES0",{res:1,d:"TG1/SH1/ORGN1/IRGN1/T1SZ 等（本例 0）"}),
  F(15,14,"TG0",{d:v=>"stage1 粒度（"+(v===0?"0=4KB":"其他")+"）"}),
  F(13,12,"SH0",{d:"表共享属性"}),
  F(11,10,"ORGN0",{d:"外层 cache 属性"}),
  F(9,8,"IRGN0",{d:"内层 cache 属性"}),
  F(7,6,"RES0",{res:1}),
  F(5,0,"T0SZ",{d:v=>"VA 空间 = 64−"+v+" 位（"+(64-v)+" 位，L1 起始）"})
];

const BF = {};
const SPSR_NOTE = {
  1:"vIRQ/vFIQ/vSError 发生在 EL1 自身，硬件把 guest PSTATE 存进 SPSR_EL1（注意不是 SPSR_EL2）。",
  2:"EL2 从 EL1 陷阱时保存 guest 的 PSTATE；ERET 恢复。",
  3:"SMC/异常进入 EL3 时把来源（本例为 S.EL2）的 PSTATE 存进 SPSR_EL3；处理完 ERET 用它恢复。本例 EL3 只做安全 EL2 演示与 SMC 处理。"
};
for(const el of [1,2,3]){
  BF["spsr_el"+el] = {name:"SPSR_EL"+el, upper:SPSR_UPPER, low:SPSR_LOW, alt:SPSR_ALT, grid:true,
    note:SPSR_NOTE[el]+" M 决定返回 EL，DAIF 决定中断开关。"};
}
BF.esr_el2 = {name:"ESR_EL2", row:ESR_ROW, note:"guest 的所有陷阱（TID3/TWI/NV/stage2 fault/HVC）都由 ESR_EL2 记录：EC=类别，ISS=细节（MRS 陷阱含寄存器编码，Data abort 含 DFSC）。"};
BF.esr_el3 = {name:"ESR_EL3", row:ESR_ROW, note:"本例仅安全 EL2 的 SMC 入口使用（EC=0x17）。"};
BF.scr_el3 = {name:"SCR_EL3", row:SCR_ROW, note:"本例核心：EEL2(bit18) 启用安全 EL2；NS(bit0) 由 SMC 处理器置 1 切到非安全世界。"};
BF.hcr_el2 = {name:"HCR_EL2", row:HCR_ROW, note:"hypervisor 总开关（64 位）：VM=stage2，TWI/TID3=陷阱，AMO/IMO/FMO=虚拟中断路由，VI/VF/VSE=注入，E2H=VHE，NV=嵌套虚拟化。每一步置位都能在下图看到位翻转。"};
BF.vtcr_el2 = {name:"VTCR_EL2", row:VTCR_ROW, note:"stage2 页表形状：T0SZ=25 + SL0=1 表示从 L1 开始的 3 级翻译（1GB 块）。"};
BF.vttbr_el2 = {name:"VTTBR_EL2", row:VTTBR_ROW, note:"stage2 页表基址 + VMID。"};
BF.hpfar_el2 = {name:"HPFAR_EL2", row:HPFAR_ROW, note:"stage2 fault 时硬件写入的故障 IPA 页帧。"};
BF.midr_el1 = {name:"MIDR_EL1", row:MIDR_ROW, note:"guest 读到的是 VPIDR_EL2 的虚拟值（伪装 Cortex-A57），非真实 CPU。"};
BF.mpidr_el1 = {name:"MPIDR_EL1", row:MPIDR_ROW, note:"guest 读到的是 VMPIDR_EL2 的虚拟值。"};
BF.sctlr_el1 = {name:"SCTLR_EL1", row:SCTLR_ROW, note:"guest 自己的 MMU 开关（stage 1）。复位值 0xC50838，STEP6 开 M 位。"};
BF.tcr_el1 = {name:"TCR_EL1", row:TCR_ROW, note:"guest 的 stage1 页表形状。"};
const BFPRIORITY = ["hcr_el2","hpfar_el2","spsr_el2","spsr_el3","spsr_el1","esr_el2","esr_el3","scr_el3","vtcr_el2","vttbr_el2","midr_el1","mpidr_el1","sctlr_el1","tcr_el1"];

let bfCur = "hcr_el2", bfPre = null, bfChg = [];

function cellCore(f, val, old, alt){
  const w = f.h-f.l+1;
  const fv = fldv(val, f.h, f.l);
  const ov = (old===null||old===undefined) ? 0 : fldv(old, f.h, f.l);
  const set = fv!==null && fv!==0;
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
function bitOf(v, b){ return Math.floor(v/Math.pow(2,b))%2; }
function renderBitfield(pre, changed){
  bfPre = pre; bfChg = changed || [];
  if($("bfauto").checked && bfChg.length){
    for(const k of BFPRIORITY){ if(bfChg.includes(k)){ bfCur = k; break; } }
    $("bfselect").value = bfCur;
  }
  const def = BF[bfCur];
  if(!def) return;
  const val = state[bfCur];
  const old = (pre===null||pre===undefined) ? null : pre[bfCur];

  $("bfvalue").innerHTML = '<span class="bfc">'+def.name+"</span> = "+(val===null?"—（尚未写入，继续单步观察）":hx16(val));

  let chgTxt = "";
  if(val!==null){
    const ov = (old===null||old===undefined)?0:old;
    const xs = [];
    for(let b=0;b<64;b++){
      if(bitOf(val,b)!==bitOf(ov,b)) xs.push("bit"+b+(bitOwner(def,b)?"("+bitOwner(def,b)+")":"")+": "+bitOf(ov,b)+"→"+bitOf(val,b));
    }
    chgTxt = xs.length ? "本步位变化："+xs.join(" · ") : (bfChg.includes(bfCur)?"本步重写了该寄存器（值未变）":"本步该寄存器无变化");
  }
  $("bfchg").textContent = chgTxt;

  let h = "";
  if(def.grid){
    h += '<div class="bflbl">bits 63 … 28</div>';
    h += '<div class="bfrow">'+def.upper.map(f=>fcell(f,val,old,false)).join("")+"</div>";
    h += '<div class="bflbl">bits 27 … 0 —— AArch64 视图（本示例实际状态）</div>';
    h += '<div class="bfgrid">'+def.low.map(f=>gcell(f,val,old,false)).join("")+"</div>";
    h += '<div class="bflbl">bits 27 … 0 —— AArch32 视图（对照参考，本示例为 AArch64）</div>';
    h += '<div class="bfgrid">'+def.alt.map(f=>gcell(f,val,old,true)).join("")+"</div>";
  } else {
    h += '<div class="bflbl">bits '+(def.row[0].h)+" … 0</div>";
    h += '<div class="bfrow">'+def.row.map(f=>fcell(f,val,old,false)).join("")+"</div>";
  }
  $("bfwrap").innerHTML = h;

  let dh = "";
  if(val===null){
    dh = '<div class="bde"><span class="m">该寄存器尚未被写入；单步到相关步骤时位图会自动出现。</span></div>';
  } else {
    for(const f of bfFields(def)){
      const w = f.h-f.l+1;
      const fv = fldv(val, f.h, f.l);
      const ov = (old===null||old===undefined)?0:fldv(old, f.h, f.l);
      if(f.res && fv===0) continue;
      const chg = fv!==ov;
      let m = "";
      if(f.d){ m = (typeof f.d==="function") ? f.d(fv, val) : f.d; }
      dh += '<div class="bde'+(chg?" chg":"")+'"><span class="n">'+f.n+'</span><span class="b">['+bitrange(f)+']</span><span class="v">= '+fvstr(fv,w)+'</span><span class="m">'+m+"</span></div>";
    }
    if(def.note) dh += '<div class="bde"><span class="m">'+def.note+"</span></div>";
    if(def.alt) dh += '<div class="bde"><span class="m">第二行 AArch32 视图字段（Q、IT、GE、E、T、M[4]）仅 AArch32 状态有效，本示例恒为 0/无效，仅供对照。</span></div>';
  }
  $("bfdecode").innerHTML = dh;
}

function freshState(){
  const st = {pc:A.start, el:3, mode:"EL3h", daif:15, secure:true, sp:0,
    spEl1:null, spEl2:null, spEl3:null,
    scr_el3:0x30, vbar_el3:null, spsr_el3:null, elr_el3:null, esr_el3:null,
    hcr_el2:null, vbar_el2:null, spsr_el2:null, elr_el2:null, esr_el2:null,
    vpidr_el2:null, vmpidr_el2:null, cntvoff_el2:null, vttbr_el2:null, vtcr_el2:null, hpfar_el2:null, ttbr0_el2:null,
    sctlr_el1:0xC50838, ttbr0_el1:null, tcr_el1:null, mair_el1:null, vbar_el1:null, spsr_el1:null, elr_el1:null,
    midr_el1:null, mpidr_el1:null, cntpct:null, cntvct:null,
    s1e0:null, s1e1:null, s1e2:null, s2e0:null, s2e1:null,
    g_trapped:0, g_virq_ok:0, g_vfiq_ok:0, g_vserr_ok:0, g_stage2_fault:0};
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

function hx16(v){ return v===null||v===undefined ? "—" : "0x"+v.toString(16).toUpperCase().padStart(8,"0").padStart(16,"0"); }
function hx8(v){ return v===null||v===undefined ? "—" : "0x"+v.toString(16).toUpperCase().padStart(8,"0"); }
function modeOfSPSR(v){ const m=v&0xF; return {0:"EL0t",4:"EL0t",5:"EL1h",9:"EL2h",13:"EL3h"}[m]||"?"; }
function esrDecode(v){
  if(v===null||v===undefined) return "";
  const ec=Math.floor(v/0x4000000), il=bitOf(v,25);
  return "EC=0x"+ec.toString(16)+(EC_D[ec]?" ("+EC_D[ec]+")":"")+"  IL="+il;
}
function spsrDecode(v){
  if(v===null||v===undefined) return "";
  const nzcv=fldv(v,31,28), m=v&0xF, daif=fldv(v,9,6);
  return modeOfSPSR(v)+" · NZCV=0b"+nzcv.toString(2).padStart(4,"0")+" · DAIF=0b"+daif.toString(2).padStart(4,"0");
}

const $ = id=>document.getElementById(id);
let idx = 0, state = freshState(), playing = false, timer = null, vecCur = 3;

const VTDEF = {
  3:{name:"VBAR_EL3", bar:"vbar_el3", live:{"0x400":"smc_handler"}, def:"el3_unexpected_handler",
    note:"EL3 表：只有 +0x400（低 EL 同步）的 smc_handler 在用——安全 EL2 的 SMC 返回走它。"},
  2:{name:"VBAR_EL2", bar:"vbar_el2", live:{"0x400":"sync_trap_handler"}, def:"el2_unexpected_handler",
    note:"hypervisor 表：+0x400（低 EL 同步）接住 guest 的全部陷阱（TID3/TWI/NV/stage2 fault/HVC）。"},
  1:{name:"VBAR_EL1", bar:"vbar_el1", live:{"0x280":"guest_irq_handler","0x300":"guest_fiq_handler","0x380":"guest_serror_handler"}, def:"el1_unexpected_handler",
    note:"guest 表：vIRQ/vFIQ/vSError 发生在 EL1 自身，走“当前 EL + SP_ELx”组的 +0x280/+0x300/+0x380。"}
};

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

  $("vecsel").value = String(vecCur);
  $("vecsel").addEventListener("change", ()=>{
    vecCur = +$("vecsel").value;
    renderVec(null);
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
  const d = VTDEF[vecCur];
  const addr = state[d.bar];
  $("vecaddr").textContent = d.name+" = "+(addr===null?"—（尚未设置）":hx8(addr))+" · "+d.note;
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
      const live = d.live[off];
      const cls = "vcell"+(live?" live":"");
      h += '<div class="'+cls+'" data-vec="'+off+'"><span class="off">+'+off+'</span> <span class="ty">'+slots[gi][1]+'</span><br><span class="hd">'+(live?live:d.def)+"</span></div>";
      gi++;
    }
  }
  $("vt").innerHTML = h;
  if(hitOff!==undefined && hitOff!==null){
    const cell = document.querySelector('.vcell[data-vec="'+hitOff+'"]');
    if(cell){ cell.classList.remove("hit"); void cell.offsetWidth; cell.classList.add("hit"); }
  }
}

function renderStage2(ev){
  const vm = state.hcr_el2!==null && bitOf(state.hcr_el2,0);
  const s2ok = state.s2e0!==null;
  const s1on = state.sctlr_el1!==null && bitOf(state.sctlr_el1,0);
  $("s2hdr").innerHTML = "stage2（EL2）："+
    (s2ok ? (vm?"<b>启用（HCR_EL2.VM=1）</b>":"已建表，VM=0 未启用") : "<b>未建表</b>")+
    " · VTTBR_EL2 = "+hx8(state.vttbr_el2)+"（VMID=0） · VTCR_EL2 = "+hx8(state.vtcr_el2)+
    (state.vtcr_el2!==null?"（T0SZ=25 / SL0=1 / TG0=4KB）":"")+
    "<br>stage1（EL1 guest）："+(s1on?"<b>MMU 开（SCTLR_EL1.M=1）</b> · TTBR0_EL1 = "+hx8(state.ttbr0_el1)+" · TCR_EL1 = "+hx8(state.tcr_el1)+" · MAIR_EL1 = "+hx8(state.mair_el1):"<b>MMU 关（VA=IPA 直通）</b>");
  const rows = [
    {va:"0x00000000", ipa:"0x00000000", s1i:0, s2i:0, pa:"PA 0x00000000"},
    {va:"0x40000000", ipa:"0x40000000", s1i:1, s2i:1, pa:"PA 0x40000000（代码/栈）"},
    {va:"0x80000000", ipa:"0x80000000", s1i:2, s2i:-1, pa:""}
  ];
  let h = '<div class="s2c h">guest VA</div><div class="s2c h">stage 1（EL1，TTBR0_EL1）</div><div class="s2c h">IPA</div><div class="s2c h">stage 2（EL2，VTTBR_EL2）</div><div class="s2c h">结果</div>';
  for(const r of rows){
    const hit = ev && ev.s2f && r.s2i<0 ? " hit" : "";
    const s1c = !s1on ? "MMU 关：直通" : "entry["+r.s1i+"] = "+hx8(state["s1e"+r.s1i])+" · 1GB 块";
    const s2c = !s2ok ? "未建表" : (r.s2i<0 ? "无映射" : "entry["+r.s2i+"] = "+hx8(state["s2e"+r.s2i])+" · 1GB 块");
    let res;
    if(!s2ok) res = "—";
    else if(r.s2i>=0) res = vm ? "✓ "+r.pa : "映射存在，VM=0 未启用";
    else res = state.hpfar_el2!==null ? "✗ FAULT → HPFAR_EL2=0x"+state.hpfar_el2.toString(16).toUpperCase()+"（IPA 0x80000000）" : "✗ 无映射（访问必 fault）";
    const bad = s2ok && r.s2i<0;
    h += '<div class="s2c'+hit+'">'+r.va+'</div><div class="s2c'+(bad&&s1on?" bad":"")+'">'+s1c+'</div><div class="s2c'+hit+'">'+r.ipa+'</div><div class="s2c'+(bad?" bad":"")+'">'+s2c+'</div><div class="s2c'+(bad?" bad":"")+'">'+res+"</div>";
  }
  $("s2tbl").innerHTML = h;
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
      if(k.startsWith("esr")) title = esrDecode(state[k]);
      if(k.startsWith("spsr")) title = spsrDecode(state[k]);
      if(k==="scr_el3" && state[k]!==null) title = "EEL2(bit18)="+bitOf(state[k],18)+" RW(bit10)="+bitOf(state[k],10)+" HCE(bit8)="+bitOf(state[k],8)+" NS(bit0)="+bitOf(state[k],0);
      if(k==="hcr_el2" && state[k]!==null) title = "VM="+bitOf(state[k],0)+" FMO="+bitOf(state[k],3)+" IMO="+bitOf(state[k],4)+" AMO="+bitOf(state[k],5)+" TWI="+bitOf(state[k],13)+" TID3="+bitOf(state[k],18)+" RW="+bitOf(state[k],31)+" E2H="+bitOf(state[k],34)+" NV="+bitOf(state[k],42);
      if(k==="vtcr_el2" && state[k]!==null) title = "T0SZ="+(state[k]&0x3F)+" SL0="+fldv(state[k],7,6);
      setVal("r-"+k, state[k]===null?"—":hx16(state[k]), ch.has(k), title);
    }
  }
  setVal("r-sp", state.sp===null?"—":hx16(state.sp), ch.has("sp"));
  setVal("r-spel1", state.spEl1===null?"—":hx16(state.spEl1), ch.has("spEl1"));
  setVal("r-spel2", state.spEl2===null?"—":hx16(state.spEl2), ch.has("spEl2"));
  setVal("r-spel3", state.spEl3===null?"—":hx16(state.spEl3), ch.has("spEl3"));

  $("v-pc").textContent = hx8(STEPS[idx].pc);
  $("ts-pc").classList.toggle("chg", ch.has("pc"));
  $("v-el").textContent = "EL"+state.el;
  $("ts-el").classList.toggle("chg", ch.has("el"));
  const d = state.daif;
  $("daifl").innerHTML = ["D","A","I","F"].map((c,i)=>'<span class="'+(((d>>(3-i))&1)?"m":"")+'">'+c+"</span>").join(" ");
  $("ts-daif").classList.toggle("chg", ch.has("daif"));
}

function renderEL(){
  document.querySelectorAll(".elrow").forEach(r=>{
    r.classList.toggle("on", +r.dataset.el===state.el);
  });
  $("sp1").textContent = "SP_EL1 "+(state.spEl1===null?"—":hx8(state.spEl1));
  $("sp2").textContent = "SP_EL2 "+(state.spEl2===null?"—":hx8(state.spEl2));
  $("sp3").textContent = "SP_EL3 "+(state.spEl3===null?"—":hx8(state.spEl3));
  const sec = $("secv");
  sec.textContent = state.secure ? "Secure" : "Non-secure";
  sec.classList.toggle("ns", !state.secure);
  const b = $("el2sec");
  b.textContent = state.secure ? "S" : "NS";
  b.className = "sec "+(state.secure?"s":"ns");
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

const TAGCLS = {"[EL0]":"c-el0","[EL1]":"c-el1","[EL2]":"c-el2y","[EL3]":"c-el3","[SYNC]":"c-sync","[ASYNC]":"c-async","[IRQ]":"c-irq","[FIQ]":"c-irq","[SErr]":"c-serr","[OK]":"c-ok","[REG]":"c-reg","[RET]":"c-ret","[WARN]":"c-warn","[INFO]":"c-info"};

function renderConsole(){
  const c = $("console");
  let h = "";
  for(let i=0;i<=idx;i++){
    for(const lg of STEPS[i].logs){
      if(lg.k==="blank"){ h += '<div class="cl"></div>'; }
      else if(lg.k==="banner"){ h += '<div class="cl banner">'+lg.t+"</div>"; }
      else if(lg.k==="kv"){ h += '<div class="cl kv"><span class="kk">'+lg.key+":</span>"+lg.val+"</div>"; }
      else if(lg.k==="step"){ h += '<div class="cl step">'+lg.t+"</div>"; }
      else if(lg.k==="test"){ h += '<div class="cl test">'+lg.t+"</div>"; }
      else if(lg.k==="ln"){ h += '<div class="cl"><span class="tag '+(TAGCLS[lg.tag]||"")+'">'+lg.tag+"</span>"+lg.t+"</div>"; }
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
  if(ev && ev.kind==="exc" && ev.level){
    vecCur = ev.level;
    $("vecsel").value = String(vecCur);
  }
  renderTrace();
  renderRegs(changed);
  renderEL();
  renderVec(animate!==false && ev && ev.kind==="exc" && ev.vec!==undefined ? "0x"+ev.vec.toString(16) : null);
  renderStage2(animate!==false ? ev : null);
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
