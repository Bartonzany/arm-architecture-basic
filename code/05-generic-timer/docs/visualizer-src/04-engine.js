
const SYSGROUPS = [
  {t:"EL3 / 控制", regs:[["scr_el3","SCR_EL3"],["vbar_el3","VBAR_EL3"]]},
  {t:"系统计数器", regs:[["cntfrq","CNTFRQ_EL0"],["cntpct","CNTPCT_EL0（物理）"],["cntvct","CNTVCT_EL0（虚拟）"],["cntvoff","CNTVOFF_EL2"]]},
  {t:"定时器控制 / 比较", regs:[["cntps_ctl","CNTPS_CTL_EL1"],["cntps_cval","CNTPS_CVAL_EL1"],["cntp_ctl","CNTP_CTL_EL0"],["cntp_cval","CNTP_CVAL_EL0"],["cntv_ctl","CNTV_CTL_EL0"],["cntv_cval","CNTV_CVAL_EL0"],["cntkctl","CNTKCTL_EL1"]]},
  {t:"GIC / 外部定时器", regs:[["gicc_ctlr","GICC_CTLR"],["gicc_pmr","GICC_PMR"],["gwdt_wcs","GWDT_WCS"],["gwdt_wor","GWDT_WOR"],["gwdt_iidr","GWDT_W_IIDR"]]},
  {t:"计数 / 标志", regs:[["irq_count","[已处理中断数]"],["evt_wakes","[事件唤醒次数]"],["wd_hits","[看门狗命中]"]]}
];
const NAMEMAP = {pc:"PC", el:"EL", mode:"PSTATE.M", daif:"PSTATE.DAIF", secure:"安全状态"};
for(const g of SYSGROUPS) for(const r of g.regs) NAMEMAP[r[0]] = r[1];
for(let i=0;i<=30;i++) NAMEMAP["x"+i] = "X"+i;
Object.assign(NAMEMAP,{
  cntps_tval:"CNTPS_TVAL",cntp_tval:"CNTP_TVAL",cntv_tval:"CNTV_TVAL",
  gic_en27:"GIC 使能 INTID27",gic_en29:"GIC 使能 INTID29",gic_en30:"GIC 使能 INTID30",gic_en42:"GIC 使能 INTID42",
  wfe_mode:"[WFE 唤醒源]",wfe_delta:"[WFE 间隔]",active:"[当前中断]",done:"[完成]"
});
const DEC_KEYS = new Set(["el","daif","irq_count","evt_wakes","wd_hits","wfe_mode","wfe_delta","active","done",
  "gic_en27","gic_en29","gic_en30","gic_en42"]);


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

const CTL_ROW = [
  F(31,3,"RES0",{res:1}),
  F(2,2,"ISTATUS",{d:v=>v?"1：CVAL <= Count，正在触发":"0：未触发"}),
  F(1,1,"IMASK",{d:v=>v?"1：屏蔽中断（不向 GIC 断言）":"0：允许中断"}),
  F(0,0,"ENABLE",{d:v=>v?"1：定时器使能":"0：定时器关闭"})
];
const CNTKCTL_ROW = [
  F(31,18,"RES0",{res:1}),
  F(17,17,"EVNTIS",{d:"事件流位选择扩展"}),
  F(16,12,"RES0",{res:1}),
  F(11,11,"EL1PTEN",{d:"EL0 访问物理定时器"}),
  F(10,10,"EL1PCTEN",{d:"EL0 访问物理计数器"}),
  F(9,9,"EL0PTEN",{d:"EL0 物理定时器访问"}),
  F(8,8,"EL0VTEN",{d:"EL0 虚拟定时器访问"}),
  F(7,4,"EVNTI",{d:v=>"计数 bit"+v+" 变化时产生事件（理论间隔 2^"+v+" tick）"}),
  F(3,3,"EVNTDIR",{d:v=>v?"1：该位 1→0 时出事件":"0：该位 0→1 时出事件"}),
  F(2,2,"EVNTEN",{d:v=>v?"1：事件流使能（WFE 可被事件唤醒）":"0：事件流关闭"}),
  F(1,0,"RES0",{res:1})
];
const SCR_ROW = [
  F(31,12,"RES0",{res:1}),
  F(11,11,"ST",{d:"S.EL1 可访问 CNTPS"}),
  F(10,10,"RW",{d:v=>v?"1：下一级 EL1 为 AArch64":"0：AArch32"}),
  F(9,4,"RES0",{res:1}),
  F(3,3,"EA",{d:"SError 路由到 EL3"}),
  F(2,2,"FIQ",{d:v=>v?"1：FIQ 路由到 EL3 ← 定时器中断靠它":"0：按路由规则"}),
  F(1,1,"IRQ",{d:v=>v?"1：IRQ 路由到 EL3":"0：按路由规则"}),
  F(0,0,"NS",{d:"0：Secure（本示例全程 Secure）"})
];
const GICC_ROW = [
  F(31,4,"RES0",{res:1}),
  F(3,3,"FIQEn",{d:v=>v?"1：Group 0 以 FIQ 发信号 ← 关键":"0：Group 0 当 IRQ 发"}),
  F(2,2,"RES0",{res:1}),
  F(1,1,"EnableGrp1",{d:"Group 1 使能"}),
  F(0,0,"EnableGrp0",{d:v=>v?"1：Group 0 使能":"0：关闭"})
];
const GWDT_ROW = [
  F(31,3,"RES0",{res:1}),
  F(2,2,"WS1",{d:"第二轮超时（触发看门狗动作）"}),
  F(1,1,"WS0",{d:"第一轮超时（断言 SPI 中断）"}),
  F(0,0,"EN",{d:v=>v?"1：GWDT 运行":"0：关闭"})
];
const BF = {};
BF.cntps_ctl = {name:"CNTPS_CTL_EL1", row:CTL_ROW, note:"安全物理定时器控制：ENABLE / IMASK / ISTATUS。"};
BF.cntp_ctl  = {name:"CNTP_CTL_EL0", row:CTL_ROW, note:"非安全 EL1 物理定时器控制。"};
BF.cntv_ctl  = {name:"CNTV_CTL_EL0", row:CTL_ROW, note:"EL1 虚拟定时器控制（比较 CNTVCT）。"};
BF.cntkctl   = {name:"CNTKCTL_EL1", row:CNTKCTL_ROW, note:"事件流：EVNTEN 使能，EVNTI 选计数位，EVNTDIR 选翻转方向。"};
BF.scr_el3   = {name:"SCR_EL3", row:SCR_ROW, note:"FIQ=1 把 Group0 中断路由到 EL3；ST=1 允许 S.EL1 访问 CNTPS。"};
BF.gicc_ctlr = {name:"GICC_CTLR", row:GICC_ROW, note:"FIQEn=1 让 Group0 中断以 FIQ 发信号。"};
BF.gwdt_wcs  = {name:"GWDT_WCS", row:GWDT_ROW, note:"外部 GWDT 控制/状态：EN 使能，WS0/WS1 两级超时。"};
BF.cntps_cval = {name:"CNTPS_CVAL_EL1", row:[F(63,0,"CVAL",{d:"绝对比较值：物理计数 ≥ CVAL 时触发"})], note:"安全物理定时器的比较值（64 位）。"};
BF.cntp_cval  = {name:"CNTP_CVAL_EL0",  row:[F(63,0,"CVAL",{d:"绝对比较值：物理计数 ≥ CVAL 时触发"})], note:"非安全 EL1 物理定时器的比较值（64 位）。"};
BF.cntv_cval  = {name:"CNTV_CVAL_EL0",  row:[F(63,0,"CVAL",{d:"绝对比较值：虚拟计数 ≥ CVAL 时触发"})], note:"EL1 虚拟定时器的比较值（64 位）。"};
BF.cntfrq     = {name:"CNTFRQ_EL0",     row:[F(31,0,"FREQ",{d:"系统计数频率（Hz），由固件写入"})], note:"系统计数器频率，决定 tick→时间的换算。"};
BF.cntpct     = {name:"CNTPCT_EL0",     row:[F(63,0,"CNTPCT",{d:"物理计数（只读，随时间递增）"})], note:"系统物理计数器当前值。"};
BF.cntvct     = {name:"CNTVCT_EL0",     row:[F(63,0,"CNTVCT",{d:"虚拟计数 = CNTPCT − CNTVOFF_EL2"})], note:"系统虚拟计数器当前值。"};
BF.cntvoff    = {name:"CNTVOFF_EL2",    row:[F(63,0,"VOFF",{d:"虚拟计数偏移：CNTVCT = CNTPCT − VOFF"})], note:"hypervisor 用它隐藏 vCPU 未被调度的时间。"};
BF.vbar_el3   = {name:"VBAR_EL3",       row:[F(63,11,"VBAR",{d:"向量表基址（2KB 对齐）"}),F(10,0,"RES0",{res:1})], note:"EL3 异常向量表基址，低 11 位 RES0。"};
BF.gicc_pmr   = {name:"GICC_PMR",       row:[F(31,8,"RES0",{res:1}),F(7,0,"Priority",{d:"优先级掩码：数值越小优先级越高，低于它的中断被屏蔽"})], note:"CPU 接口优先级掩码。"};
BF.gwdt_wor   = {name:"GWDT_WOR",       row:[F(31,0,"WO",{d:"看门狗偏移/超时值（写入后用于计时）"})], note:"外部 GWDT 的偏移寄存器。"};
BF.gwdt_iidr  = {name:"GWDT_W_IIDR",    row:[F(31,0,"IIDR",{d:"组件 ID（只读）"})], note:"GWDT 组件标识（只读）。"};
const BFPRIORITY = ["cntkctl","cntps_ctl","cntp_ctl","cntv_ctl","scr_el3","gicc_ctlr","gwdt_wcs",
  "cntvoff","gicc_pmr","gwdt_wor","vbar_el3","cntfrq","cntps_cval","cntp_cval","cntv_cval"];
const BFMENU = ["cntps_ctl","cntp_ctl","cntv_ctl","cntps_cval","cntp_cval","cntv_cval",
  "cntkctl","cntfrq","cntpct","cntvct","cntvoff","scr_el3","vbar_el3","gicc_ctlr","gicc_pmr","gwdt_wcs","gwdt_wor","gwdt_iidr"];

let bfCur = "cntps_ctl", bfPre = null, bfChg = [];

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
    scr_el3:0xC0E, vbar_el3:null, cntfrq:null, cntpct:null, cntvct:null, cntvoff:0,
    cntps_ctl:0, cntps_cval:null, cntps_tval:null,
    cntp_ctl:0, cntp_cval:null, cntp_tval:null,
    cntv_ctl:0, cntv_cval:null, cntv_tval:null,
    cntkctl:0, gicc_ctlr:0, gicc_pmr:0, gic_en27:0, gic_en29:0, gic_en30:0, gic_en42:0,
    gwdt_wcs:0, gwdt_wor:0, gwdt_iidr:null,
    wd_hits:0, evt_wakes:0, wfe_mode:0, wfe_delta:0, irq_count:0, active:null, done:0};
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

const $ = id=>document.getElementById(id);
let idx = 0, state = freshState(), playing = false, timer = null, vecCur = 3;

const VTDEF = {
  3:{name:"VBAR_EL3", bar:"vbar_el3",
     live:{"0x100":"fiq_handler","0x300":"fiq_handler","0x500":"fiq_handler","0x700":"fiq_handler"},
     def:"el3_unexpected_handler",
     note:"EL3 表：定时器的 FIQ 从 +0x300（当前 EL + SP_ELx）进入 fiq_handler。"}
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
  for(const k of BFMENU) h += '<option value="'+k+'">'+BF[k].name+"</option>";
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
  const p=state.cntpct, v=state.cntvct, off=state.cntvoff||0;
  let diff="—";
  if(p!==null && v!==null){
    const d=(BigInt(p)-BigInt(v))&0xFFFFFFFFFFFFFFFFn;
    diff="0x"+d.toString(16).toUpperCase().padStart(16,"0");
  }
  $("s2hdr").innerHTML = "CNTPCT_EL0 = <b>"+hx16(p)+"</b> · CNTVCT_EL0 = <b>"+hx16(v)+"</b> · CNTVOFF_EL2 = <b>"+hx16(off)+"</b> · 差值 = <b>"+diff+"</b><br>"+
    "GICC_CTLR = <b>"+hx16(state.gicc_ctlr)+"</b>（FIQEn="+bitOf(state.gicc_ctlr,3)+" · EnableGrp0="+bitOf(state.gicc_ctlr,0)+"） · GICC_PMR = <b>"+hx16(state.gicc_pmr)+"</b>";

  const rows=[
    {id:"CNTPS",name:"安全物理",src:"CNTPCT",intid:29,ctl:state.cntps_ctl,cval:state.cntps_cval,tval:state.cntps_tval},
    {id:"CNTP",name:"非安全 EL1 物理",src:"CNTPCT",intid:30,ctl:state.cntp_ctl,cval:state.cntp_cval,tval:state.cntp_tval},
    {id:"CNTV",name:"EL1 虚拟",src:"CNTVCT",intid:27,ctl:state.cntv_ctl,cval:state.cntv_cval,tval:state.cntv_tval},
    {id:"GWDT",name:"外部 MMIO",src:"自身时钟",intid:42,ctl:state.gwdt_wcs,cval:null,tval:null}
  ];
  let h='<div class="s2c h">定时器</div><div class="s2c h">比较源</div><div class="s2c h">CVAL / TVAL</div><div class="s2c h">INTID（GIC）</div><div class="s2c h">状态</div>';
  for(const r of rows){
    const en=bitOf(r.ctl,0), ist=bitOf(r.ctl,2);
    const hit = state.active===r.intid;
    const gic = state["gic_en"+r.intid] ? "已使能" : "未使能";
    const val = r.id==="GWDT"
      ? ('WOR <span class="sub">'+state.gwdt_wor+' ns</span>')
      : ('CVAL '+hx8(r.cval)+'<br>TVAL '+(r.tval===null?"—":String(r.tval)));
    let stTxt;
    if(ist) stTxt='<span style="color:var(--irq)">已触发</span>';
    else if(en) stTxt='<span style="color:var(--ok)">运行中</span>';
    else if(r.cval!==null||r.tval!==null||(r.id==="GWDT"&&state.gwdt_wor>0)) stTxt='<span style="color:var(--dimmer)">已停</span>';
    else stTxt='<span style="color:var(--dimmer)">未配置</span>';
    h += '<div class="s2c'+(hit?" hit":"")+'">'+r.id+' <span class="sub">'+r.name+'</span></div>'
       + '<div class="s2c">'+r.src+'</div>'
       + '<div class="s2c">'+val+'</div>'
       + '<div class="s2c">'+r.intid+' · '+gic+'</div>'
       + '<div class="s2c'+(ist?" bad":"")+'">'+stTxt+'</div>';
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
      if(k==="cntps_ctl"||k==="cntp_ctl"||k==="cntv_ctl")
        title = "EN="+bitOf(state[k],0)+" IMASK="+bitOf(state[k],1)+" ISTATUS="+bitOf(state[k],2);
      if(k==="cntkctl")
        title = "EVNTEN="+bitOf(state[k],2)+" EVNTDIR="+bitOf(state[k],3)+" EVNTI="+fldv(state[k],7,4);
      if(k==="gicc_ctlr")
        title = "FIQEn="+bitOf(state[k],3)+" EnableGrp0="+bitOf(state[k],0);
      if(k==="gwdt_wcs")
        title = "EN="+bitOf(state[k],0)+" WS0="+bitOf(state[k],1)+" WS1="+bitOf(state[k],2);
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
  document.querySelectorAll(".elrow").forEach(r=>{ r.classList.toggle("on", +r.dataset.el===state.el); });
  $("sp1").textContent = "SP_EL1 "+(state.spEl1===null?"—":hx8(state.spEl1));
  $("sp2").textContent = "SP_EL2 "+(state.spEl2===null?"—":hx8(state.spEl2));
  $("sp3").textContent = "SP_EL3 "+(state.spEl3===null?"—":hx8(state.spEl3));
  const sec = $("secv");
  sec.textContent = "Secure";
  sec.classList.remove("ns");
  $("modev").textContent = state.mode;
}

function elBadge(ev){
  if(!ev || ev.vec===undefined) return;
  const col = $("elcol"); if(!col) return;
  const dst = col.querySelectorAll(".elrow").find(r=>+r.dataset.el===3);
  if(!dst) return;
  const b = document.createElement("div");
  b.className = "tbadge up";
  b.textContent = "▲ FIQ INTID "+(ev.irq!==undefined?ev.irq:"?")+" → +0x"+ev.vec.toString(16).toUpperCase()+"（fiq_handler）";
  b.style.top = dst.offsetTop+"px";
  col.appendChild(b);
  setTimeout(()=>b.remove(), 1400);
}

const TAGCLS = {"[EL3]":"c-el3","[FIQ]":"c-irq","[OK]":"c-ok","[REG]":"c-reg","[INFO]":"c-info","[EVT]":"c-async","[WARN]":"c-warn"};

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
    const name = NAMEMAP[k] || k;
    let val;
    if(s.w[k]===null) val="—";
    else if(DEC_KEYS.has(k)) val=String(s.w[k]);
    else val=hx16(s.w[k]);
    parts.push(name+" ← "+val);
  }
  if(s.w.x30!==undefined) parts.push("X30(LR) ← "+hx8(s.w.x30));
  const w = $("writes");
  if(parts.length){
    w.innerHTML = "<div>本步效果：</div>"+parts.map(p=>"<div>  <b>"+p+"</b></div>").join("");
    w.style.display = "block";
  } else { w.style.display = "none"; }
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
  renderVec(animate!==false && ev && ev.vec!==undefined ? "0x"+ev.vec.toString(16) : null);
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
