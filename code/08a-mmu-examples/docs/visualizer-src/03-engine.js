const $ = id => document.getElementById(id);
let idx = 0, playing = false, timer = null, bfCur = "scr_el3", bfPre = null, bfChg = [];

/* ---------- 状态 ---------- */
function freshState(){
  return { pc:0x40000000, el:3, mode:"EL3h", secure:true, daif:15,
    sp_el1:null, sp_el0:null, regs:{}, td:{}, event:null, va:"0x80000000", focus:null, desc:null, mmu:false };
}
let state = freshState();
function applyStep(st, s){
  const changed = [];
  const w = s.w || {};
  st.event = null;   /* 事件只属于当前步骤，避免上一步的事件残留 */
  for(const k in w){
    if(k==="regs"){ for(const r in w.regs){ if(r==="sctlr") st.mmu=true; if(st.regs[r]!==w.regs[r]){ st.regs[r]=w.regs[r]; changed.push(r); } } }
    else if(k==="td"){ for(const t in w.td){ const nv=w.td[t], nh=nv&&nv.h; const oh=st.td[t]&&st.td[t].h; if(oh!==nh) changed.push("d_"+t); st.td[t]=nv; if(w.focus && t===w.focus && nh) st.desc=nh; } }
    else if(k==="event"){ st.event=w.event; }
    else if(k==="va"){ st.va=w.va; }
    else if(k==="focus"){ st.focus=w.focus; const td=st.td[w.focus]; if(td&&td.h!=null) st.desc=td.h; }
    else { st[k]=w[k]; changed.push(k); }
  }
  if(s.to){ for(const k in s.to){ st[k]=s.to[k]; changed.push(k); } }
  else if(s.pc!==undefined){ st.pc=s.pc; changed.push("pc"); }
  else { st.pc=(st.pc||0)+4; }
  return changed;
}
/* 通用寄存器快照：按步骤给 X 寄存器赋值（取自反汇编/执行语义），让右侧 X0–X30 随步骤变化 */
const STEP_X=[
 ["复位进入 EL3",{x0:"0x000000004000f000"}],
 ["装 EL1 向量表",{x0:"0x0000000040000800"}],
 ["SCR_EL3",{x0:"0x0000000000000401"}],
 ["HCR_EL2",{x0:"0x0000000080000000"}],
 ["VTTBR_EL2：VMID",{x1:"0x0055000000000000"}],
 ["预置 SP_EL1",{x0:"0x00000000000003c5"}],
 ["el1_entry → main",{x0:"0x000000004000f000"}],
 ["读 ID_AA64MMFR0",{x1:"0x0100032310201126"}],
 ["读 MMFR2.CnP",{x15:"0x0000000000000001"}],
 ["读 VTTBR_EL2",{x1:"0x0055000000000000"}],
 ["L0[0] → L1",{x9:"0x000000004000d003"}],
 ["L1[0..2]",{x11:"0x000000004000b003"}],
 ["L2_0[0x48]",{x27:"0x0040000009000405"}],
 ["L2_1[0]",{x26:"0x0000000040000701"}],
 ["L2_2[0]/[0x80]",{x0:"0x0000000040009003"}],
 ["L3_test[0] 4KB",{x20:"0x0000000040007703"}],
 ["L3_ro[0]",{x28:"0x0000000040005783"}],
 ["L2_2[0x100]",{x5:"0x0000000040008003"}],
 ["遍历示例：0x8000",{x14:"0x0000000080000000"}],
 ["遍历示例：0x0900",{x14:"0x0000000009000000"}],
 ["写 MAIR_EL1",{x1:"0x00000000000000ff"}],
 ["写 TCR_EL1",{x9:"0x0000000000003510"}],
 ["写 TTBR0_EL1",{x8:"0x001200004000e001"}],
 ["SCTLR_EL1.M=1",{x8:"0x0000000000c50838",x1:"0x0000000000c50839"}],
 ["通过 VA 0x8000",{x2:"0x0000000012345678",x14:"0x0000000080000000"}],
 ["用符号读回",{x8:"0x0000000012345678"}],
 ["写只读页",{x0:"0x00000000deadbeef",x11:"0x0000000090000000"}],
 ["读未映射页",{x10:"0x00000000a0000000"}],
 ["AT S1E1R 0x8000",{x15:"0x0000000080000000",x1:"0xff00000040007b80"}],
 ["AT S1E1W",{x11:"0x0000000090000000",x1:"0x000000000000081f"}],
 ["AT S1E1R 0xA000",{x10:"0x00000000a0000000",x1:"0x000000000000080d"}],
 ["读 VA 建立 TLB",{x15:"0x0000000080000000",x1:"0x000000000000aaaa"}],
 ["改 L3_test[0] → B",{x24:"0x0000000040006703"}],
 ["未 TLBI",{x8:"0x000000000000aaaa"}],
 ["TLBI VAAE1IS",{x9:"0x0000000000080000",x1:"0xff00000040006b80"}],
 ["TLBI 后读到新值 B",{x15:"0x0000000080000000",x1:"0x000000000000bbbb"}],
 ["BBM",{x20:"0x0000000040007703",x1:"0x000000000000aaaa"}]
];
function stepXFor(t){ for(const e of STEP_X){ if(t.indexOf(e[0])>=0) return e[1]; } return null; }
let xChg = new Set();
function recompute(){
  state=freshState(); xChg=new Set();
  let changed=[];
  for(let j=0;j<=idx;j++){
    if(j===idx) bfPre = { regs:Object.assign({},state.regs), desc:state.desc };
    changed = applyStep(state, STEPS[j]);
    const sx = STEPS[j].x || stepXFor(STEPS[j].t);
    if(sx){ for(const r in sx){ if(state.regs[r]!==sx[r]){ state.regs[r]=sx[r]; if(j===idx) xChg.add(r); } } }
    const sc = STEPS[j].code || "";
    if(/(^|[^A-Za-z])bl([^A-Za-z]|$)/.test(sc)){
      const p=(STEPS[j].pc!=null)?STEPS[j].pc:pcFor(STEPS[j]);
      state.regs["x30"]="0x"+(((p||0)+4)>>>0).toString(16).padStart(16,"0");
      if(j===idx) xChg.add("x30");
    }
  }
  const wIdx=STEPS[idx].w||{};
  if(bfPre && wIdx.focus && !changed.includes("d_"+wIdx.focus)) bfPre.desc=state.desc;
  bfChg = changed;
}

/* ---------- 页表遍历 ---------- */
const LEVELS=[["L0",39],["L1",30],["L2",21],["L3",12]];
function getDesc(tbl,i){
  if(tbl==="l0") return i===0 ? state.td.l0_0||null : null;
  if(tbl==="l1") return state.td["l1_"+i]||null;
  if(tbl==="l2_0") return i===0x48 ? state.td.l2_0_48||null : null;
  if(tbl==="l2_1") return i===0 ? state.td.l2_1_0||null : null;
  if(tbl==="l2_2") return state.td["l2_2_"+i.toString(16)]||null;
  if(tbl==="l3_test") return i===0 ? state.td.l3test_0||null : null;
  if(tbl==="l3_ro") return i===0 ? state.td.l3ro_0||null : null;
  return null;
}
function walk(vaStr){
  const va=Number(vaStr); let tbl="l0", rows=[], pa=null, fault=null;
  for(let lv=0;lv<4;lv++){
    const i=Math.floor(va/Math.pow(2,LEVELS[lv][1]))%512, d=getDesc(tbl,i);
    rows.push({lvl:LEVELS[lv][0], tbl, idx:i, d});
    if(!d){ fault="页表尚未建立（"+LEVELS[lv][0]+"）"; break; }
    if(d.type==="invalid"){ fault="translation fault, level "+lv; break; }
    if(d.type==="block"||d.type==="page"){ pa=d.pa; break; }
    if(d.type==="table"){ tbl=d.next; }
  }
  return {va:vaStr, rows, pa, fault};
}

/* ---------- 工具 ---------- */
function esc(s){ return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"); }
function hx8(n){ return "0x"+(n>>>0).toString(16).padStart(8,"0"); }
function toBig(v){ if(v===null||v===undefined) return null; try{ return BigInt(v); }catch(e){ return null; } }
function hxBig(v){ return v===null?"—":"0x"+v.toString(16).padStart(16,"0"); }
const F=(h,l,n,o)=>Object.assign({h,l,n},o||{});
function fld(b,h,l){ const w=BigInt(h-l+1); return (b>>BigInt(l))&((1n<<w)-1n); }
function fstr(fv,w){ if(fv===null) return "·"; return w<=4 ? fv.toString(2).padStart(w,"0") : "0x"+fv.toString(16); }
function bitrange(f){ return f.h===f.l?String(f.h):f.h+":"+f.l; }
const PHASE_T={0:"复位/EL3 引导",1:"ID/地址大小",2:"建页表",3:"打开 MMU",4:"非等映射",5:"权限故障",6:"翻译故障",7:"AT 翻译",8:"TLB/BBM",9:"汇总"};

/* ---------- 位域定义 ---------- */
const MODE_D={0:"EL0t",4:"EL1t",5:"EL1h",8:"EL2t",9:"EL2h",12:"EL3t",13:"EL3h",16:"AArch32 USR",17:"AArch32 FIQ",18:"AArch32 IRQ",19:"AArch32 SVC",22:"AArch32 MON",23:"AArch32 ABT",27:"AArch32 UND",31:"AArch32 SYS"};
const SPSR_ROW=[
  F(63,36,"RES0",{res:1}),F(35,32,"RES0",{res:1,d:"架构扩展字段（AArch64 下保留）"}),
  F(31,31,"N",{d:"条件标志：负（Negative）"}),F(30,30,"Z",{d:"条件标志：零（Zero）"}),
  F(29,29,"C",{d:"条件标志：进位/借位（Carry）"}),F(28,28,"V",{d:"条件标志：有符号溢出（oVerflow）"}),
  F(27,25,"RES0",{res:1}),F(24,24,"DIT",{d:"数据无关时间（FEAT_DIT）"}),F(23,23,"UAO",{d:"未对齐访问覆盖"}),
  F(22,22,"PAN",{d:"特权访问永不"}),F(21,21,"SS",{d:"软件单步状态"}),F(20,20,"IL",{d:"非法执行状态"}),
  F(19,13,"RES0",{res:1}),F(12,12,"SSBS",{d:"推测屏障抑制"}),F(11,10,"RES0",{res:1}),
  F(9,9,"D",{d:"Debug 异常屏蔽"}),F(8,8,"A",{d:"SError 屏蔽"}),F(7,7,"I",{d:"IRQ 屏蔽"}),F(6,6,"F",{d:"FIQ 屏蔽"}),
  F(5,4,"RES0",{res:1}),F(3,0,"M",{d:v=>"返回模式："+(MODE_D[Number(v)]||"保留编码")})
];
const ELR_ROW=[F(63,0,"ELR",{d:"异常返回地址（ERET 用它恢复 PC）"})];
const VBAR_ROW=[F(63,11,"Base",{d:v=>"向量表字节地址 = 0x"+(v<<11n).toString(16)+"（2KB 对齐）"}),F(10,0,"RES0",{res:1})];
const VPIDR_ROW=[F(31,24,"Implementer",{d:v=>"0x"+v.toString(16)}),F(23,20,"Variant",{d:"版本变体"}),F(19,16,"Architecture",{d:v=>v===15n?"0xF：AArch64":"0x"+v.toString(16)}),F(15,4,"PartNum",{d:v=>"0x"+v.toString(16)}),F(3,0,"Revision",{d:"修订号"})];
const VMPIDR_ROW=[F(31,31,"RES1",{res:1}),F(30,30,"U",{d:"1：单处理器系统"}),F(29,25,"RES0",{res:1}),F(24,24,"MT",{d:"多线程亲和格式"}),F(23,16,"Aff2",{d:"簇 2 级亲和"}),F(15,8,"Aff1",{d:"簇 1 级亲和"}),F(7,0,"Aff0",{d:"核号"})];
const VTCR_EL2_ROW=[F(31,19,"RES0",{res:1}),F(18,16,"PS",{d:"PA 空间大小（0=32 位）"}),F(15,14,"TG0",{d:"stage2 页表粒度"}),F(13,12,"SH0",{d:"表共享属性"}),F(11,10,"ORGN0",{d:"外层 cache 属性"}),F(9,8,"IRGN0",{d:"内层 cache 属性"}),F(7,6,"SL0",{d:"1：从 L1 开始遍历"}),F(5,0,"T0SZ",{d:v=>"IPA "+(64-Number(v))+" 位"})];
const HPFAR_EL2_ROW=[F(63,40,"RES0",{res:1}),F(39,4,"FPA",{d:v=>"故障 IPA 页帧 = 0x"+(v<<12n).toString(16)}),F(3,0,"RES0",{res:1})];
const TTBR0_EL2_ROW=[F(63,48,"ASID",{d:"地址空间标识"}),F(47,1,"BADDR",{d:v=>"表基址字节地址 = 0x"+(v<<1n).toString(16)}),F(0,0,"CnP",{d:"跨 PE 共享"})];
const CNTVOFF_ROW=[F(63,0,"CNTVOFF",{d:"虚拟计数器偏移：CNTVCT = CNTPCT - CNTVOFF"})];
const ROWS = {
  desc:[
    F(63,55,"RES0",{res:1}),F(54,54,"UXN",{d:"1：EL0 不可执行"}),F(53,53,"PXN",{d:"1：EL1 不可执行"}),
    F(52,52,"Contig",{d:"连续映射提示位"}),F(51,51,"DBM",{d:"脏位管理"}),F(50,50,"GP",{d:"保护密钥"}),
    F(49,48,"RES0",{res:1}),F(47,12,"Output address",{d:"下一级表地址或物理地址（block/page）"}),
    F(11,11,"nG",{d:"非全局（TLB 是否跨 ASID）"}),F(10,10,"AF",{d:"1：已访问；0 会触发 access flag fault"}),
    F(9,8,"SH",{d:"共享属性：00 非共享/10 外共享/11 内共享"}),
    F(7,6,"AP",{d:v=>v==0n?"00/10=RW":v==2n?"10/11=RO（AP[2]=1 只读）":String(v)}),
    F(5,5,"NS",{d:"非安全位"}),F(4,2,"AttrIndx",{d:"MAIR 属性索引（0=Normal，1=Device）"}),
    F(1,0,"Type",{d:v=>v==1n?"01=block":v==3n?"11=table/page":"00=invalid"})
  ],
  tcr:[
    F(63,60,"RES0",{res:1}),F(59,59,"DS",{d:"1：52 位地址时禁用 TTBR1 扩展"}),F(58,39,"RES0",{res:1}),
    F(38,38,"TBI1",{d:"1：忽略地址最高字节（带标签指针）"}),F(37,37,"TBI0",{d:"1：忽略地址最高字节（带标签指针）"}),F(36,36,"AS",{d:"1：地址空间标识取自 TTBR1"}),
    F(35,35,"RES0",{res:1}),F(34,32,"IPS",{d:v=>["32","36","40","42","44","48","52","?"][Number(v)]+" 位物理地址"}),
    F(31,30,"TG1",{d:"TTBR1 页大小（本例未用）"}),F(29,28,"SH1",{d:"TTBR1 共享属性（本例未用）"}),F(27,26,"ORGN1",{d:"TTBR1 外层缓存属性（本例未用）"}),
    F(25,24,"IRGN1",{d:"TTBR1 内层缓存属性（本例未用）"}),F(23,23,"EPD1",{d:"1：禁止 TTBR1 页表遍历"}),F(22,22,"A1",{d:"1：地址空间标识取自 TTBR1"}),
    F(21,16,"T1SZ",{d:v=>"TTBR1 虚拟地址 "+(64-Number(v))+" 位（本例未用）"}),
    F(15,14,"TG0",{d:v=>Number(v)===0?"4KB 页，四级页表":Number(v)===1?"16KB 页":Number(v)===2?"64KB 页":"保留"}),
    F(13,12,"SH0",{d:v=>Number(v)===0?"不共享":Number(v)===2?"外共享（多核共享）":Number(v)===3?"内共享（多核共享）":"保留"}),
    F(11,10,"ORGN0",{d:v=>Number(v)===0?"不走缓存":Number(v)===1?"走缓存，写回+写分配":Number(v)===2?"走缓存，写直达":Number(v)===3?"走缓存，写回不预分配":"?"}),
    F(9,8,"IRGN0",{d:v=>Number(v)===0?"不走缓存":Number(v)===1?"走缓存，写回+写分配":Number(v)===2?"走缓存，写直达":Number(v)===3?"走缓存，写回不预分配":"?"}),
    F(7,7,"EPD0",{d:"0：允许 TTBR0 遍历；1：禁止（访问会失败）"}),F(6,6,"RES0",{res:1}),F(5,0,"T0SZ",{d:v=>"低半地址虚拟地址 "+(64-Number(v))+" 位"})
  ],
  ttbr0:[
    F(63,48,"ASID",{d:"地址空间标识，TLB 按它区分"}),F(47,1,"BADDR",{d:"翻译表基址（地址>>1）"}),
    F(0,0,"CnP",{d:"1：相同 ASID 的翻译可跨 PE 共享"})
  ],
  sctlr:[
    F(63,32,"RES0",{res:1}),F(31,31,"EnIA",{d:"指针认证相关"}),F(30,30,"EnIB",{d:"指针认证相关"}),
    F(29,29,"LSMAOE",{d:"LSM 访问覆盖"}),F(28,28,"nTLSMD",{d:"关闭 LSM 默认"}),F(27,27,"EnDA",{d:"禁用数据访问"}),
    F(26,26,"UCI",{d:"cache 维护指令陷阱"}),F(25,25,"EE",{d:"1：小端"}),F(24,24,"E0E",{d:"EL0 端序"}),
    F(23,23,"SPAN",{d:"特权访问不置 PAN"}),F(22,22,"EIS",{d:"异常返回后关 I"}),F(21,21,"IESB",{d:"隐式 I SB"}),
    F(20,20,"TSCXT",{d:"上下文切换陷阱"}),F(19,19,"WXN",{d:"1：可写区不可执行"}),F(18,18,"nTWE",{d:"1：允许 EL0 WFE"}),
    F(17,17,"RES0",{res:1}),F(16,16,"nTWI",{d:"1：允许 EL0 WFI"}),F(15,15,"UCT",{d:"1：EL0 可访问 CTR_EL0"}),
    F(14,14,"DZE",{d:"1：EL0 可执行 DC ZVA"}),F(13,13,"EnDB",{d:"指针认证调试"}),F(12,12,"I",{d:"1：开指令 cache"}),
    F(11,11,"EOS",{d:"异常 exit 同步"}),F(10,10,"RES0",{res:1}),F(9,9,"UMA",{d:"1：EL0 可改 PSTATE"}),F(8,8,"SED",{d:"SETEND 禁用"}),
    F(7,7,"ITD",{d:"IT 指令禁用"}),F(6,6,"RES0",{res:1}),F(5,5,"CP15BEN",{d:"CP15 屏障使能"}),F(4,4,"SA0",{d:"EL0 栈对齐"}),
    F(3,3,"SA",{d:"栈对齐检查"}),F(2,2,"C",{d:"1：开数据 cache"}),F(1,1,"A",{d:"对齐检查"}),F(0,0,"M",{d:"1：开 MMU"})
  ],
  mair:[
    F(63,56,"Attr7",{d:"属性字节 7"}),F(55,48,"Attr6",{d:"属性字节 6"}),F(47,40,"Attr5",{d:"属性字节 5"}),F(39,32,"Attr4",{d:"属性字节 4"}),
    F(31,24,"Attr3",{d:"属性字节 3"}),F(23,16,"Attr2",{d:"属性字节 2"}),F(15,8,"Attr1",{d:"属性字节 1（本例：设备内存，禁止重排/合并）"}),
    F(7,0,"Attr0",{d:"属性字节 0（本例：普通内存，写回缓存）"})
  ],
  esr:[
    F(63,37,"RES0",{res:1}),F(36,32,"ISS2",{d:"扩展综合信息"}),F(31,26,"EC",{d:v=>"异常类 0x"+Number(v).toString(16)}),
    F(25,25,"IL",{d:"1：32 位指令"}),F(24,0,"ISS",{d:"指令特定综合信息（含 DFSC）"})
  ],
  far:[ F(63,0,"FAR",{d:"出错虚拟地址（data abort 时由硬件写入）"}) ],
  par:[
    F(63,48,"RES0",{res:1}),F(47,12,"PA",{d:"翻译得到的物理地址"}),F(11,9,"RES0",{res:1}),
    F(8,8,"PTW",{d:"1：翻译时已遍历页表"}),F(7,7,"S",{d:"1：安全地址"}),F(6,1,"FST",{d:"故障状态码（0x0F=权限，0x06=翻译 L2）"}),
    F(0,0,"F",{d:v=>v?"1：翻译失败":"0：成功"})
  ],
  mmfr0:[
    F(63,60,"RES0",{res:1}),F(59,56,"ECV",{d:"1：支持增强计数器虚拟化（FEAT_ECV）"}),F(55,52,"RES0",{res:1}),F(51,48,"FGT",{d:"细粒度 trap 支持"}),F(47,44,"ExS",{d:"异常支持"}),
    F(43,40,"TGran4_2",{d:"4KB 颗粒（stage2）"}),F(39,36,"TGran64_2",{d:"64KB 颗粒（stage2）"}),F(35,32,"TGran16_2",{d:"16KB 颗粒（stage2）"}),
    F(31,28,"TGran4",{d:"4KB 颗粒支持"}),F(27,24,"TGran64",{d:"64KB 颗粒支持"}),F(23,20,"TGran16",{d:"16KB 颗粒支持"}),
    F(19,16,"BigEndEL0",{d:"EL0 大端支持"}),F(15,12,"SNSMem",{d:"安全/非安全内存分离"}),F(11,8,"BigEnd",{d:"大端支持"}),
    F(7,4,"ASIDBits",{d:"ASID 位数：2=16 位"}),F(3,0,"PARange",{d:v=>"PA 范围索引 "+Number(v)+"（6=52 位）"})
  ],
  mmfr2:[
    F(63,60,"E0PD",{d:"阻止 EL0 访问不可访问页（FEAT_E0PD）"}),
    F(59,56,"EVT",{d:"增强虚拟化陷阱（FEAT_EVT）"}),
    F(55,52,"BBM",{d:"先断后建等级（2=允许无需二次 TLBI）"}),
    F(51,48,"TTL",{d:"TLB 范围维护提示（FEAT_TTL）"}),
    F(47,44,"RES0",{res:1}),
    F(43,40,"FWB",{d:"第二阶段强制写回（FEAT_S2FWB）"}),
    F(39,36,"IDS",{d:"ID 空间能力字段"}),
    F(35,32,"AT",{d:"EL0 可访问 CTR_EL0（USCAT）"}),
    F(31,28,"ST",{d:"安全翻译能力字段"}),
    F(27,24,"NV",{d:"嵌套虚拟化（FEAT_NV）"}),
    F(23,20,"CCIDX",{d:"扩展缓存索引（FEAT_CCIDX）"}),
    F(19,16,"LVA",{d:"大虚拟地址（52 位，FEAT_LVA）"}),
    F(15,12,"IESB",{d:"隐式错误同步屏障（FEAT_IESB）"}),
    F(11,8,"LSM",{d:"多寄存器加载/存储（FEAT_LSM）"}),
    F(7,4,"UAO",{d:"非特权访问覆盖（FEAT_UAO）"}),
    F(3,0,"CnP",{d:"公共非私有（FEAT_CnP）；1=支持跨核共享 TLB"})
  ],
  scr_el3:[
    F(63,25,"RES0",{res:1}),F(24,24,"NSE",{d:"RME 路由域选择（本例 0）"}),F(23,19,"RES0",{res:1}),
    F(18,18,"EEL2",{d:"1：启用安全 EL2（FEAT_SEL2；本例为 0，不启用安全 EL2）"}),F(17,17,"RES0",{res:1}),F(16,16,"APK",{d:"指针认证密钥使能"}),
    F(15,15,"RES0",{res:1}),F(14,14,"TWE",{d:"1：Trap WFE 到 EL3"}),F(13,13,"TWI",{d:"1：Trap WFI 到 EL3"}),
    F(12,12,"RES0",{res:1}),F(11,11,"ST",{d:"Secure 自托管 trace 使能"}),F(10,10,"RW",{d:"1：下一级为 AArch64"}),
    F(9,9,"SIF",{d:"1：禁止低 EL 直接取指"}),F(8,8,"HCE",{d:"1：HVC 使能（EL1 可发 HVC）"}),F(7,7,"SMD",{d:"1：禁用 SMC 指令"}),
    F(6,4,"RES0",{res:1}),F(3,3,"EA",{d:"1：SError 路由到 EL3"}),F(2,2,"FIQ",{d:"1：FIQ 路由到 EL3"}),
    F(1,1,"IRQ",{d:"1：IRQ 路由到 EL3"}),F(0,0,"NS",{d:"1：切换到非安全世界"})
  ],
  vttbr:[ F(63,48,"VMID",{d:"虚拟机标识，TLB 按 VMID 区分"}),F(47,1,"BADDR",{d:"stage2 表基址（地址>>1）"}),F(0,0,"CnP",{d:"跨 PE 共享"}) ],
  hcr_el2:[
    F(63,43,"RES0",{res:1}),F(42,42,"NV",{d:"1：启用嵌套虚拟化（EL1 访问 _EL2 陷阱到 EL2）"}),F(41,35,"RES0",{res:1}),
    F(34,34,"E2H",{d:"1：VHE，EL2 访问 _EL1 重定向到 _EL2"}),F(33,32,"RES0",{res:1}),F(31,31,"RW",{d:"1：低 EL 使用 AArch64"}),
    F(30,30,"RES0",{res:1}),F(29,29,"HCD",{d:"1：HVC 被禁用"}),F(28,28,"RES0",{res:1}),F(27,27,"TGE",{d:"1：EL0 属 Host，异常路由到 EL2"}),
    F(26,26,"TVM",{d:"1：EL1 写虚拟化控制寄存器陷阱"}),F(25,19,"RES0",{res:1}),F(18,18,"TID3",{d:"1：EL1 读 ID group3 陷阱到 EL2"}),
    F(17,14,"RES0",{res:1}),F(13,13,"TWI",{d:"1：EL0/1 执行 WFI 陷阱到 EL2"}),F(12,9,"RES0",{res:1}),
    F(8,8,"VSE",{d:"1：向 vCPU 注入 vSError"}),F(7,7,"VI",{d:"1：向 vCPU 注入 vIRQ"}),F(6,6,"VF",{d:"1：向 vCPU 注入 vFIQ"}),
    F(5,5,"AMO",{d:"1：SError 路由到 EL2"}),F(4,4,"IMO",{d:"1：IRQ 路由到 EL2"}),F(3,3,"FMO",{d:"1：FIQ 路由到 EL2"}),
    F(2,1,"RES0",{res:1}),F(0,0,"VM",{d:"1：启用 stage 2 翻译"})
  ]
};
ROWS.spsr_el3=SPSR_ROW; ROWS.spsr_el2=SPSR_ROW; ROWS.spsr_el1=SPSR_ROW;
ROWS.esr_el3=ROWS.esr; ROWS.esr_el2=ROWS.esr;
ROWS.elr_el3=ELR_ROW; ROWS.elr_el2=ELR_ROW; ROWS.elr=ELR_ROW;
ROWS.vbar_el3=VBAR_ROW; ROWS.vbar_el2=VBAR_ROW; ROWS.vbar_el1=VBAR_ROW;
ROWS.vpidr_el2=VPIDR_ROW; ROWS.vmpidr_el2=VMPIDR_ROW;
ROWS.cntvoff_el2=CNTVOFF_ROW; ROWS.vtcr_el2=VTCR_EL2_ROW;
ROWS.hpfar_el2=HPFAR_EL2_ROW; ROWS.ttbr0_el2=TTBR0_EL2_ROW;
const BNOTE={
  desc:"页表描述符（PTE）：Type 决定 block/table/page；Output address 是下一级表或物理地址；AF/AP/AttrIndx 决定可访问性与内存属性。",
  tcr:"TCR_EL1：低半地址用 48 位虚拟地址；页大小 4KB，从 L0 开始四级页表；页表在多核间内共享；页表遍历走缓存（写回+写分配）；TTBR0 遍历开启；物理地址 32 位。",
  ttbr0:"TTBR0_EL1：BADDR 是 L0 表基址（地址>>1），ASID 区分地址空间，CnP 表示可跨核共享。",
  sctlr:"SCTLR_EL1：M(bit0)=1 打开 MMU；本例只开 M，不开 C/I，避免裸机 cache 维护。",
  mair:"MAIR_EL1：属性 0=普通内存/写回缓存（0xFF），属性 1=设备内存/禁止重排合并（0x00）；页表描述符用属性索引（AttrIndx）选择其中一组。",
  esr:"ESR_EL1：EC 表示异常类（0x25=Data abort），ISS 低 6 位 DFSC 给出故障类型（0x0F=权限，0x06=翻译 L2）。",
  far:"FAR_EL1：data abort 时记录出错的虚拟地址。",
  par:"PAR_EL1：AT 指令把翻译结果写这里；F=0 成功（PA 有效），F=1 失败（FST 给故障码）。",
  mmfr0:"ID_AA64MMFR0_EL1：PARange=6 表示支持 52 位 PA；TGran* 描述支持的颗粒。",
  mmfr2:"ID_AA64MMFR2_EL1：本例支持跨核共享 TLB（CnP=1）、无需二次 TLBI 的先断后建（BBM=2）、52 位大虚拟地址（LVA=1）。",
  scr_el3:"本例核心：NS(bit0) 决定 eret 回哪个世界；EEL2(bit18) 控制是否启用安全 EL2。",
  vttbr:"VTTBR_EL2：本例 stage2 关闭（HCR_EL2.VM=0），只设 VMID=0x55 供 TLB 标记。",
  hcr_el2:"HCR_EL2：RW=1 让 EL1 用 AArch64；VM=0 表示只做 stage1；TID3/TWI/IMO/FMO/AMO 等在本例里未开启。",
  spsr_el3:"SPSR_EL3：ERET 前保存的目标 PSTATE；本例 0x3C5 → M=EL1h、D/A/I/F=1。",
  spsr_el2:"SPSR_EL2：从 EL1 陷入 EL2 时保存 guest PSTATE（本例未使用）。",
  spsr_el1:"SPSR_EL1：异常进入 EL1 时保存来源 PSTATE（本例未使用）。",
  elr_el3:"ELR_EL3：ERET 的返回地址；本例指向 el1_entry=0x40000054。",
  elr:"ELR_EL1：异常返回地址；本例记录 fault 指令之后的位置（ELR += 4 跳过）。",
  vbar_el1:"VBAR_EL1：EL1 向量表基址（本例 0x40000800）；EL1h 的同步异常走 +0x200 槽。"
};
const BFNAME={desc:"页表描述符（PTE）",tcr:"TCR_EL1",ttbr0:"TTBR0_EL1",sctlr:"SCTLR_EL1",mair:"MAIR_EL1",esr:"ESR_EL1",far:"FAR_EL1",par:"PAR_EL1",mmfr0:"ID_AA64MMFR0",scr_el3:"SCR_EL3",vttbr:"VTTBR_EL2",hcr_el2:"HCR_EL2",mmfr2:"ID_AA64MMFR2_EL1",spsr_el3:"SPSR_EL3",spsr_el2:"SPSR_EL2",spsr_el1:"SPSR_EL1",elr_el3:"ELR_EL3",elr_el2:"ELR_EL2",elr:"ELR_EL1",vbar_el3:"VBAR_EL3",vbar_el2:"VBAR_EL2",vbar_el1:"VBAR_EL1",esr_el3:"ESR_EL3",esr_el2:"ESR_EL2",vpidr_el2:"VPIDR_EL2",vmpidr_el2:"VMPIDR_EL2",cntvoff_el2:"CNTVOFF_EL2",vtcr_el2:"VTCR_EL2",hpfar_el2:"HPFAR_EL2",ttbr0_el2:"TTBR0_EL2"};
const BFPRIORITY=["desc","tcr","ttbr0","sctlr","mair","esr","esr_el2","esr_el3","far","par","spsr_el3","spsr_el2","spsr_el1","elr","elr_el3","elr_el2","mmfr0","mmfr2","scr_el3","hcr_el2","vttbr","vtcr_el2","ttbr0_el2","hpfar_el2","vbar_el1","vbar_el2","vbar_el3","vpidr_el2","vmpidr_el2","cntvoff_el2"];

function bitOwner(fields,b){ for(const f of fields){ if(b<=f.h&&b>=f.l) return f.n; } return ""; }
function cellCore(f,val,old){
  const w=f.h-f.l+1, fv=val===null?null:fld(val,f.h,f.l);
  const ov=(old===null||old===undefined)?0n:fld(old,f.h,f.l);
  const set=fv!==null&&fv!==0n, flip=fv!==null&&fv!==ov;
  return {cls:"bcell"+(f.res?" res":"")+(set?" set":"")+(flip?" flip":""),fv,w};
}
function fcell(f,val,old){
  const c=cellCore(f,val,old), mw=Math.max(28,f.n.length*7+9);
  return '<div class="'+c.cls+'" style="flex-grow:'+c.w+';min-width:'+mw+'px"><div class="bn">'+bitrange(f)+'</div><div class="bfn">'+f.n+'</div><div class="bv">'+(f.res?"·":fstr(c.fv,c.w))+'</div></div>';
}
function renderBitfield(){
  if($("bfauto").checked && bfChg.length){
    if(state.focus && bfChg.includes("d_"+state.focus)) bfCur="desc";
    else for(const k of BFPRIORITY){ if(k!=="desc" && bfChg.includes(k)){ bfCur=k; break; } }
  }
  const key=bfCur, row=ROWS[key];
  if(!row) return;
  $("bfselect").value=key;
  const raw = key==="desc" ? state.desc : state.regs[key];
  const val = toBig(raw);
  const oldRaw = bfPre ? (key==="desc"?bfPre.desc:bfPre.regs[key]) : null;
  const old = toBig(oldRaw);
  $("bfvalue").innerHTML='<span class="bfc">'+(BFNAME[key]||key)+"</span> = "+(val===null?"—（尚未写入，继续单步观察）":hxBig(val));
  let xs=[], fields=[];
  if(val!==null){
    const ov=(old===null||old===undefined)?0n:old;
    for(let b=0;b<64;b++){
      const a=(ov>>BigInt(b))&1n, c=(val>>BigInt(b))&1n;
      if(a!==c){ const own=bitOwner(row,b); xs.push({b:b,own:own,a:a,c:c}); if(own && fields.indexOf(own)<0) fields.push(own); }
    }
  }
  let chgTxt="";
  if(val!==null){
    if(xs.length===0){
      chgTxt=bfChg.includes(key)?"本步重写了该寄存器（值未变）":"本步该寄存器无变化";
    } else if(xs.length<=3){
      chgTxt="本步位变化："+xs.map(x=>"bit"+x.b+(x.own?"("+x.own+")":"")+": "+x.a+"→"+x.c).join(" · ");
    } else {
      chgTxt="本步 "+xs.length+" 位变化（"+fields.length+" 个字段，见下方红色高亮）";
    }
  }
  $("bfchg").textContent = chgTxt;
  $("bfwrap").innerHTML='<div class="bflbl">bits '+row[0].h+' … 0</div><div class="bfrow">'+row.map(f=>fcell(f,val,old)).join("")+'</div>';
  let dh="";
  if(val===null){ dh='<div class="bde"><span class="m">该寄存器/描述符尚未写入；单步到相关步骤时位图会自动出现。</span></div>'; }
  else {
    if(key==="desc") dh += '<div class="bde"><span class="m">页表描述符（PTE）：本步聚焦的 L0–L3 某一页表项。[1:0]=类型（01=block，11=table/page，00=invalid），[47:12] 为下一级表地址或物理地址，其余位为 AF/AP/AttrIndx/SH/UXN 等属性。</span></div>';
    for(const f of row){
      const w=f.h-f.l+1, fv=fld(val,f.h,f.l), ov=fld(old===null?0n:old,f.h,f.l);
      if(f.res && fv===0n) continue;
      const chg=fv!==ov;
      const m = f.d ? (typeof f.d==="function"?f.d(fv,val):f.d) : "";
      dh += '<div class="bde'+(chg?" chg":"")+'"><span class="n">'+f.n+'</span><span class="b">['+bitrange(f)+']</span><span class="v">= '+fstr(fv,w)+'</span><span class="m">'+esc(m)+"</div>";
    }
    if(BNOTE[key]) dh += '<div class="bde"><span class="m">'+esc(BNOTE[key])+'</span></div>';
  }
  $("bfdecode").innerHTML=dh;
}

/* ---------- 渲染 ---------- */
function renderPhases(){
  const cur=STEPS[idx].p;
  $("phases").innerHTML=PHASES.map((p,i)=>'<span class="chip'+(i===cur?" cur":"")+'" data-ph="'+i+'">'+esc(p.name)+'</span>').join("");
}
let PCS=[];
/* 每个步骤对应的真实指令地址（取自 build/bare-metal/kernel.elf 反汇编） */
const STEP_PC=[
 ["复位进入 EL3",0x40000000],["装 EL1 向量表",0x4000000c],["SCR_EL3",0x40000014],["HCR_EL2",0x4000001c],
 ["VTTBR_EL2：VMID",0x40000028],["预置 SP_EL1",0x4000003c],["ERET：EL3",0x40000050],["el1_entry → main",0x40000060],
 ["读 ID_AA64MMFR0",0x40001eb8],["读 MMFR2.CnP",0x40001ebc],["读 VTTBR_EL2",0x40001f28],
 ["L0[0] → L1",0x40001fbc],["L1[0..2]",0x40001f80],["L2_0[0x48]",0x40001fe4],["L2_1[0]",0x40001fa0],
 ["L2_2[0]/[0x80]",0x40001f78],["L3_test[0] 4KB",0x40001fd4],["L3_ro[0]",0x40001f90],["L2_2[0x100]",0x40002160],
 ["遍历示例：0x8000",0x40002180],["遍历示例：0x0900",0x40002190],
 ["写 MAIR_EL1",0x400021c0],["写 TCR_EL1",0x400021c8],["写 TTBR0_EL1",0x400021cc],["SCTLR_EL1.M=1",0x4000223c],
 ["通过 VA 0x8000",0x400022ac],["用符号读回",0x400022b8],["写只读页",0x40002304],["读未映射页",0x40002340],
 ["AT S1E1R 0x8000",0x40002374],["AT S1E1W",0x4000238c],["AT S1E1R 0xA000",0x400023a4],
 ["读 VA 建立 TLB",0x400023d0],["改 L3_test[0] → B",0x400023f4],["未 TLBI",0x40002454],["TLBI VAAE1IS",0x40002498],
 ["TLBI 后读到新值 B",0x400024bc],["BBM",0x400024d0],["汇总",0x40002520],
 ["向量槽：b sync_handler",0x40000a00],["异常入口：mrs x0, esr_el1",0x4000102c],["异常入口：mrs x1, far_el1",0x40001030],
 ["异常入口：mrs x2, elr_el1",0x40001034],["异常入口：bl sync_handler_c",0x40001038],["保存 ESR/FAR/ELR",0x40001a80],
 ["ELR_EL1 = ELR+4",0x40001bdc],["异常返回：eret",0x40001068]
];
function pcFor(s){ for(const e of STEP_PC){ if(s.t.indexOf(e[0])>=0) return e[1]; } return null; }
function precomputePC(){
  let prev=0x40000000; PCS=[];
  for(const s of STEPS){ let p=(s.pc!=null)?s.pc:pcFor(s); if(p==null) p=prev+4; PCS.push(p); prev=p; }
}
function renderTrace(){
  let h="", last=null;
  STEPS.forEach((s,i)=>{
    if(s.p!==last){ const pm=PHASES[s.p]||{name:"",hint:""}; h+='<div class="phdr">'+esc(pm.name)+(pm.hint?' <small>'+esc(pm.hint)+'</small>':'')+'</div>'; last=s.p; }
    h+='<div class="trow'+(i===idx?" cur":"")+(s.hw?" hw":"")+'" data-jump="'+i+'" title="'+esc(s.code)+'">'
      +'<span class="a">'+hx8(PCS[i]||0)+'</span><span class="c">'+esc(s.code)+'</span></div>';
  });
  $("trace").innerHTML=h;
  const on=$("trace").querySelector(".trow.cur"); if(on&&on.scrollIntoView) on.scrollIntoView({block:"nearest"});
}
function renderEL(){
  document.querySelectorAll("#elcol .elrow").forEach(r=>r.classList.toggle("on", +r.dataset.el===state.el));
  const v=$("secv"); v.textContent=state.secure?"Secure":"Non-secure"; v.className=state.secure?"":"ns";
  $("modev").textContent=state.mode;
  const sp=(lbl,x)=>lbl+" "+(x==null?"—":hx8(parseInt(x,16)));
  $("sp0").textContent=sp("SP_EL0",state.sp_el0);
  $("sp1").textContent=sp("SP_EL1",state.sp_el1);
  $("sp2").textContent="SP_EL2 —";
  $("sp3").textContent="SP_EL3 —";
}
function renderRegs(){
  const ch=new Set(bfChg||[]);
  $("v-pc").textContent=hx8(state.pc||0);
  $("v-el").textContent="EL"+state.el;
  $("v-mm").textContent=state.mmu?"ON (M=1)":"OFF";
  $("ts-pc").classList.toggle("chg", idx>0 && PCS[idx]!==PCS[idx-1]);
  $("ts-el").classList.toggle("chg", ch.has("el"));
  $("ts-mm").classList.toggle("chg", ch.has("sctlr"));
  const curSp=state.el===1?state.sp_el1:(state.el===0?state.sp_el0:null);
  const sp=document.querySelector("#r-sp .v"); if(sp) sp.textContent=curSp||"—";
  const s1=document.querySelector("#r-spel1 .v"); if(s1) s1.textContent=state.sp_el1||"—";
  const s0=document.querySelector("#r-spel0 .v"); if(s0) s0.textContent=state.sp_el0||"—";
  let h="";
  for(let i=0;i<=30;i++){ const key="x"+i, v=state.regs[key]; const chg=xChg.has(key)?" chg":""; h+='<div class="rrow'+chg+'"><span class="n">X'+i+'</span><span class="v'+(v===undefined?" na":"")+'">'+(v===undefined?"—":esc(v))+'</span></div>'; }
  $("xregs").innerHTML=h;
}
function renderSysregs(){
  const groups=[
    {t:"EL3（Secure Monitor）", regs:[["scr_el3","SCR_EL3"],["vbar_el3","VBAR_EL3"],["spsr_el3","SPSR_EL3"],["elr_el3","ELR_EL3"],["esr_el3","ESR_EL3"]]},
    {t:"EL2（hypervisor，本例仅设 VMID）", regs:[["hcr_el2","HCR_EL2"],["vbar_el2","VBAR_EL2"],["spsr_el2","SPSR_EL2"],["elr_el2","ELR_EL2"],["esr_el2","ESR_EL2"],["vpidr_el2","VPIDR_EL2"],["vmpidr_el2","VMPIDR_EL2"],["cntvoff_el2","CNTVOFF_EL2"],["vttbr","VTTBR_EL2"],["vtcr_el2","VTCR_EL2"],["hpfar_el2","HPFAR_EL2"],["ttbr0_el2","TTBR0_EL2"]]},
    {t:"EL1（MMU 示例主体）", regs:[["sctlr","SCTLR_EL1"],["ttbr0","TTBR0_EL1"],["tcr","TCR_EL1"],["mair","MAIR_EL1"],["vbar_el1","VBAR_EL1"],["spsr_el1","SPSR_EL1"],["elr","ELR_EL1"],["esr","ESR_EL1"],["far","FAR_EL1"],["par","PAR_EL1"],["mmfr0","ID_AA64MMFR0"],["mmfr2","ID_AA64MMFR2"]]},
    {t:"数据 / 计数", regs:[["testA","test_page_a PA"],["testB","test_page_b PA"],["probe","g_probe 读"],["read1","VA→值(初始)"],["afterPte","未TLBI读"],["afterTlbi","TLBI 后读"],["bbm","BBM 读"],["perm","权限故障数"],["trans","翻译故障数"]]}
  ];
  const changedKeys = new Set(bfChg||[]);
  let h="";
  groups.forEach(g=>{
    h+='<h3>'+g.t+'</h3><div class="reggrid">';
    g.regs.forEach(([k,label])=>{
      const v=state.regs[k];
      const chg=changedKeys.has(k)?" chg":"";
      if(ROWS[k]) h+='<div class="rrow bf'+chg+'" data-bf="'+k+'" title="点击查看位域"><span class="n">'+esc(label)+'</span><span class="v'+(v===undefined?" na":"")+'">'+(v===undefined?"—":esc(v))+'</span></div>';
      else h+='<div class="rrow'+chg+'"><span class="n">'+esc(label)+'</span><span class="v'+(v===undefined?" na":"")+'">'+(v===undefined?"—":esc(v))+'</span></div>';
    });
    h+='</div>';
  });
  $("sysregs").innerHTML=h;
}
function renderVec(){
  const addr=state.regs.vbar_el1;
  $("vecaddr").textContent="VBAR_EL1 = "+(addr===undefined?"—（尚未设置）":addr)+" · EL1h 同步异常走 +0x200";
  const groups=[{t:"当前EL SP_EL0",base:0x000},{t:"当前EL SP_ELx",base:0x200},{t:"低EL AArch64",base:0x400},{t:"低EL AArch32",base:0x600}];
  const slots=[["0x000","同步"],["0x080","IRQ"],["0x100","FIQ"],["0x180","SError"],["0x200","同步"],["0x280","IRQ"],["0x300","FIQ"],["0x380","SError"],["0x400","同步"],["0x480","IRQ"],["0x500","FIQ"],["0x580","SError"],["0x600","同步"],["0x680","IRQ"],["0x700","FIQ"],["0x780","SError"]];
  const live={"0x200":"sync_handler"};
  let h="", gi=0;
  for(const g of groups){
    h+='<div class="grouph">'+g.t+'</div>';
    for(let s=0;s<4;s++){
      const off=slots[gi][0], l=live[off];
      const cls="vcell"+(g.base===0x200?" hot":"")+(l?" live":"");
      h+='<div class="'+cls+'" data-vec="'+off+'"><span class="off">+'+off+'</span> <span class="ty">'+slots[gi][1]+'</span><br><span class="hd">'+(l||"default_handler")+"</span></div>";
      gi++;
    }
  }
  $("vt").innerHTML=h;
}
function renderStage2(){
  // VA 下拉
  const knownVas=VAS.some(v=>v.va===state.va);
  $("vasel").innerHTML=VAS.map(v=>'<option value="'+v.va+'">'+esc(v.label+" — "+v.note)+'</option>').join("")
    + (knownVas?"":'<option value="'+esc(state.va)+'">'+esc(state.va)+'（当前）</option>');
  $("vasel").value=state.va;
  const vv=VAS.find(x=>x.va===state.va);
  const w=walk(state.va);
  const ev=state.event;
  const stepVa=STEPS[idx].w && STEPS[idx].w.va;
  const evText=ev?((ev.title||"")+" "+((ev.lines||[]).join(" "))):"";
  const evVa=!!(ev && stepVa && stepVa===state.va);
  const permFault=evVa && /Permission|权限/.test(evText);
  const transFault=evVa && /Translation|翻译/.test(evText);
  const notBuilt=!!(w.fault && w.fault.indexOf("页表尚未建立")===0);
  const fail=w.fault || (permFault?"permission fault（AP[2]=1 只读，写入被拒）":null);
  $("vaaddr").textContent=state.va+(vv?("（"+vv.note+"）"):"");
  $("s2hdr").innerHTML = fail ? ('VA '+esc(w.va)+' → <b style="color:'+(notBuilt?"var(--dim)":"#ff8fae")+'">'+esc(fail)+'</b>')
    : ('VA '+esc(w.va)+' → <b>PA '+esc(w.pa)+'</b>');
  let h='<div class="s2c h">层级</div><div class="s2c h">索引</div><div class="s2c h">描述符</div><div class="s2c h">类型</div><div class="s2c h">PA / 下一级</div>';
  w.rows.forEach(r=>{
    let type="invalid", extra="—", cls="bad";
    let leafFault=false;
    if(!r.d){ type="—"; extra="尚未建立"; cls="dim"; }
    else if(r.d.type==="table"){ type="table"; extra="→ "+r.d.next; cls=""; }
    else if(r.d.type==="block"){ type="block"; extra=r.d.pa; cls=permFault?"bad":"ok"; leafFault=permFault; }
    else if(r.d.type==="page"){ type="page"; extra=r.d.pa; cls=permFault?"bad":"ok"; leafFault=permFault; }
    else { type="invalid"; extra="故障"; cls="bad"; leafFault=transFault; }
    h+='<div class="s2c dim">'+r.lvl+'</div>'
      +'<div class="s2c dim">'+hexn(r.idx)+'</div>'
      +'<div class="s2c">'+esc(r.d&&r.d.h?r.d.h:"—")+'</div>'
      +'<div class="s2c">'+esc(type)+'</div>'
      +'<div class="s2c '+cls+(leafFault?(cls==="bad"?" hit":""):"")+'">'+esc(extra)+'</div>';
  });
  $("s2tbl").innerHTML=h;
}
function hexn(i){ return "0x"+i.toString(16).padStart(3,"0"); }
function renderDesc(){
  const s=STEPS[idx];
  $("dloc").textContent=(s.loc||"")+(s.hw?"  ·  硬件/隐含动作":"");
  $("dcode").textContent=s.code||"";
  $("descbox").classList.toggle("hwstep", !!s.hw);
  $("ddesc").textContent=s.d||"";
  const fmt=(k,v)=>{
    if(v===null||v===undefined) return "—";
    if(k==="pc"){ const n=typeof v==="number"?v:parseInt(v,16); return "0x"+(n>>>0).toString(16).padStart(8,"0"); }
    if(k==="secure") return v?"Secure":"Non-secure";
    return String(v);
  };
  const w=s.w||{}, parts=[];
  for(const k in w){
    if(k==="event"||k==="focus"||k==="va") continue;
    if(k==="regs"){ for(const r in w.regs) parts.push((LBL[r]||r)+" ← "+fmt(r,w.regs[r])); }
    else if(k==="td"){ for(const t in w.td) parts.push(t+" ← "+((w.td[t]&&w.td[t].h)||"—")); }
    else parts.push((LBL[k]||k)+" ← "+fmt(k,w[k]));
  }
  if(s.x){ for(const k in s.x) parts.push(k.toUpperCase()+" ← "+fmt(k,s.x[k])); }
  if(s.to){ for(const k in s.to) parts.push((LBL[k]||k)+" ← "+fmt(k,s.to[k])); }
  const box=$("writes");
  if(parts.length){
    box.innerHTML="<div>本步效果：</div>"+parts.map(p=>"<div>  <b>"+esc(p)+"</b></div>").join("");
    box.style.display="block";
  } else {
    box.innerHTML='<div style="color:var(--dimmer)">（本步无寄存器写入）</div>';
    box.style.display="block";
  }
}
const LBL={mmfr0:"ID_AA64MMFR0",mmfr2:"ID_AA64MMFR2",vttbr:"VTTBR_EL2",mair:"MAIR_EL1",tcr:"TCR_EL1",ttbr0:"TTBR0_EL1",sctlr:"SCTLR_EL1",esr:"ESR_EL1",far:"FAR_EL1",elr:"ELR_EL1",par:"PAR_EL1",scr_el3:"SCR_EL3",hcr_el2:"HCR_EL2",vbar_el1:"VBAR_EL1",spsr_el3:"SPSR_EL3",elr_el3:"ELR_EL3",el:"EL",mode:"SPSel/模式",secure:"安全状态",daif:"DAIF",sp_el1:"SP_EL1",sp_el0:"SP_EL0",pc:"PC",testA:"test_page_a PA",testB:"test_page_b PA",probe:"g_probe 读",read1:"VA→值",vaWrite:"VA 写入",symRead:"符号读回",afterPte:"未TLBI读",afterTlbi:"TLBI 后读",bbm:"BBM 读",perm:"权限故障数",trans:"翻译故障数"};
const TAGCLS={"REG":"c-reg","VAL":"c-info","PTE":"c-PTE","MMU":"c-MMU","EXC":"c-EXC","AT":"c-AT","TLB":"c-TLB","EL1":"c-el1","INFO":"c-info","WARN":"c-warn","OK":"c-ok"};
function renderConsole(){
  const c=$("console"); let h="";
  for(let i=0;i<=idx;i++){
    for(const lg of (STEPS[i].logs||[])){
      if(lg===""){ h+='<div class="cl">&nbsp;</div>'; continue; }
      if(lg.indexOf("=====")===0){ h+='<div class="cl banner">'+esc(lg)+'</div>'; continue; }
      if(/^\[STEP\b/.test(lg)){ h+='<div class="cl step">'+esc(lg)+'</div>'; continue; }
      if(/^-{5,}/.test(lg)){ h+='<div class="cl test">'+esc(lg)+'</div>'; continue; }
      const m=/^\[(\w+)\]\s*(.*)$/.exec(lg);
      if(m) h+='<div class="cl"><span class="tag '+(TAGCLS[m[1]]||"")+'">['+m[1]+']</span>'+esc(m[2])+'</div>';
      else h+='<div class="cl">'+esc(lg)+'</div>';
    }
  }
  c.innerHTML=h; c.scrollTop=c.scrollHeight;
}
function renderProg(){ $("prog").textContent="步骤 "+(idx+1)+"/"+STEPS.length+" · "+(PHASES[STEPS[idx].p]?PHASES[STEPS[idx].p].name:""); $("bprev").disabled=idx===0; $("bnext").disabled=idx===STEPS.length-1; }
function render(){
  recompute();
  if(PCS[idx]!=null) state.pc=PCS[idx];
  renderPhases(); renderTrace(); renderEL(); renderRegs(); renderSysregs(); renderVec(); renderStage2(); renderDesc(); renderConsole(); renderProg(); renderBitfield();
  // 异常步骤：+0x200 向量槽闪烁
  if(state.event && state.event.kind==="exc"){
    const off=state.event.vec!=null?state.event.vec:0x200;
    const cell=document.querySelector('.vcell[data-vec="0x'+off.toString(16).padStart(3,"0")+'"]');
    if(cell){ cell.classList.remove("hit"); void cell.offsetWidth; cell.classList.add("hit"); }
  }
}

/* ---------- 控制 ---------- */
function gotoIdx(i){
  idx=Math.max(0,Math.min(STEPS.length-1,i));
  bfCur = bfCur || "scr_el3";
  render();
}
function next(){ if(idx<STEPS.length-1) gotoIdx(idx+1); else stop(); }
function prev(){ gotoIdx(idx-1); }
function stop(){ playing=false; $("bplay").textContent="自动运行"; if(timer){ clearInterval(timer); timer=null; } }
function play(){ if(playing){ stop(); return; } playing=true; $("bplay").textContent="暂停"; const sp=+$("speed").value; timer=setInterval(()=>{ if(idx>=STEPS.length-1){ stop(); } else next(); }, sp); }

/* ---------- 初始化 ---------- */
function buildStatic(){
  // bfselect 选项
  $("bfselect").innerHTML=BFPRIORITY.map(k=>'<option value="'+k+'">'+BFNAME[k]+'</option>').join("");
  $("bfselect").value=bfCur;
  $("bfselect").onchange=()=>{ bfCur=$("bfselect").value; $("bfauto").checked=false; renderBitfield(); };
  $("bfauto").onchange=()=>renderBitfield();
  $("sysregs").addEventListener("click", e=>{
    const r=e.target.closest(".rrow.bf"); if(!r||!r.dataset.bf) return;
    bfCur=r.dataset.bf; $("bfselect").value=bfCur; $("bfauto").checked=false; renderBitfield();
    $("bfpanel").scrollIntoView({behavior:"smooth", block:"nearest"});
  });
  $("phases").onclick=e=>{ const c=e.target.closest(".chip[data-ph]"); if(c){ stop(); const ph=+c.dataset.ph; const first=STEPS.findIndex(s=>s.p===ph); gotoIdx(first<0?0:first); } };
  $("trace").onclick=e=>{ const t=e.target.closest("[data-jump]"); if(t){ stop(); gotoIdx(+t.dataset.jump); } };
  $("vasel").onchange=e=>{ state.va=e.target.value; renderStage2(); };
  $("bnext").onclick=()=>{ stop(); next(); };
  $("bprev").onclick=()=>{ stop(); prev(); };
  $("breset").onclick=()=>{ stop(); gotoIdx(0); };
  $("bplay").onclick=play;
  $("speed").onchange=()=>{ if(playing){ stop(); play(); } };
  document.addEventListener("keydown", e=>{
    if(e.key===" "){ e.preventDefault(); play(); }
    else if(e.key==="ArrowRight"){ e.preventDefault(); stop(); next(); }
    else if(e.key==="ArrowLeft"){ e.preventDefault(); stop(); prev(); }
    else if(e.key==="r"||e.key==="R"){ stop(); gotoIdx(0); }
  });
}
buildStatic();
precomputePC();
gotoIdx(0);
