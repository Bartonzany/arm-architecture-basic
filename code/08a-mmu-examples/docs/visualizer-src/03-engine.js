const $ = id => document.getElementById(id);
let idx = 0, playing = false, timer = null, bfCur = "desc", bfPre = null, bfChg = [];

/* ---------- 状态 ---------- */
function freshState(){
  return { pc:0x40000000, el:3, mode:"EL3h", secure:true, daif:15,
    sp_el1:null, sp_el0:null, regs:{}, td:{}, event:null, va:"0x80000000", focus:null, desc:null, mmu:false };
}
let state = freshState();
function applyStep(st, s){
  const changed = [];
  const w = s.w || {};
  for(const k in w){
    if(k==="regs"){ for(const r in w.regs){ st.regs[r]=w.regs[r]; changed.push(r); if(r==="sctlr") st.mmu=true; } }
    else if(k==="td"){ for(const t in w.td){ st.td[t]=w.td[t]; changed.push("d_"+t); if(w.focus && t===w.focus && w.td[t].h) st.desc=w.td[t].h; } }
    else if(k==="event"){ st.event=w.event; }
    else if(k==="va"){ st.va=w.va; }
    else if(k==="focus"){ st.focus=w.focus; }
    else { st[k]=w[k]; changed.push(k); }
  }
  if(s.to){ for(const k in s.to){ st[k]=s.to[k]; changed.push(k); } }
  else if(s.pc!==undefined){ st.pc=s.pc; changed.push("pc"); }
  else { st.pc=(st.pc||0)+4; }
  return changed;
}
function recompute(){
  state=freshState();
  let changed=[];
  for(let j=0;j<=idx;j++){
    if(j===idx) bfPre = { regs:Object.assign({},state.regs), desc:state.desc };
    changed = applyStep(state, STEPS[j]);
  }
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
const ROWS = {
  desc:[F(1,0,"Type",{d:v=>v==1n?"block":v==3n?"table/page":"invalid"}),F(4,2,"AttrIndx"),F(7,6,"AP",{d:v=>v==0n?"RW":v==2n?"RO":String(v)}),F(9,8,"SH"),F(10,10,"AF"),F(47,12,"Output address"),F(54,54,"UXN")],
  tcr:[F(5,0,"T0SZ",{d:v=>"VA "+(64-Number(v))+" 位"}),F(7,7,"EPD0"),F(9,8,"IRGN0"),F(11,10,"ORGN0"),F(13,12,"SH0"),F(15,14,"TG0",{d:v=>Number(v)===0?"4KB":Number(v)===1?"64KB":Number(v)===2?"16KB":"?"}),F(34,32,"IPS",{d:v=>"PA "+Number(v)})],
  ttbr0:[F(0,0,"CnP"),F(47,1,"BADDR"),F(63,48,"ASID")],
  sctlr:[F(0,0,"M",{d:v=>v?"MMU 开":"MMU 关"}),F(1,1,"A"),F(2,2,"C"),F(3,3,"SA"),F(12,12,"I")],
  mair:[F(7,0,"Attr0",{d:"Normal WB"}),F(15,8,"Attr1",{d:"Device-nGnRnE"})],
  esr:[F(5,0,"DFSC"),F(24,6,"RES0",{res:1}),F(25,25,"IL"),F(31,26,"EC",{d:v=>"0x"+Number(v).toString(16)})],
  far:[F(63,0,"FAR",{d:"出错虚拟地址"})],
  par:[F(0,0,"F",{d:v=>v?"翻译失败":"成功"}),F(6,1,"FST"),F(47,12,"PA")],
  idmmfr0:[F(3,0,"PARange",{d:v=>"PA 索引 "+Number(v)})],
  scr_el3:[F(0,0,"NS"),F(8,8,"HCE"),F(10,10,"RW")],
  vttbr:[F(47,1,"BADDR"),F(63,48,"VMID")],
  hcr_el2:[F(0,0,"VM"),F(31,31,"RW")]
};
const BFNAME={desc:"页表描述符（PTE）",tcr:"TCR_EL1",ttbr0:"TTBR0_EL1",sctlr:"SCTLR_EL1",mair:"MAIR_EL1",esr:"ESR_EL1",far:"FAR_EL1",par:"PAR_EL1",idmmfr0:"ID_AA64MMFR0",scr_el3:"SCR_EL3",vttbr:"VTTBR_EL2",hcr_el2:"HCR_EL2"};
const BFPRIORITY=["desc","tcr","ttbr0","sctlr","mair","esr","far","par","idmmfr0","scr_el3","vttbr","hcr_el2"];

function cellCore(f,val,old){
  const w=f.h-f.l+1, fv=val===null?null:fld(val,f.h,f.l);
  const ov=old===null?null:fld(old,f.h,f.l);
  const set=fv!==null&&fv!==0n, flip=fv!==null&&ov!==null&&fv!==ov;
  return {cls:"bcell"+(f.res?" res":"")+(set?" set":"")+(flip?" flip":""),fv,w};
}
function fcell(f,val,old){
  const c=cellCore(f,val,old), mw=Math.max(28,f.n.length*7+9);
  return '<div class="'+c.cls+'" style="flex-grow:'+c.w+';min-width:'+mw+'px"><div class="bn">'+bitrange(f)+'</div><div class="bfn">'+f.n+'</div><div class="bv">'+fstr(c.fv,c.w)+'</div></div>';
}
function renderBitfield(){
  const key=bfCur, row=ROWS[key];
  if($("bfauto").checked && bfChg.length){
    if(state.focus && bfChg.includes("d_"+state.focus)) bfCur="desc";
    else for(const k of BFPRIORITY){ if(k!=="desc" && bfChg.includes(k)){ bfCur=k; break; } }
    $("bfselect").value=bfCur;
  }
  const raw = key==="desc" ? state.desc : state.regs[key];
  const val = toBig(raw);
  const oldRaw = bfPre ? (key==="desc"?bfPre.desc:bfPre.regs[key]) : null;
  const old = toBig(oldRaw);
  $("bfvalue").innerHTML='<span class="bfc">'+(BFNAME[key]||key)+"</span> = "+(val===null?"—（尚未写入，继续单步观察）":hxBig(val));
  let xs=[];
  if(val!==null && old!==null){ for(let b=0;b<64;b++){ const a=(old>>BigInt(b))&1n, c=(val>>BigInt(b))&1n; if(a!==c) xs.push("bit"+b+": "+a+"→"+c); } }
  $("bfchg").textContent = val===null ? "" : (xs.length?("本步位变化："+xs.slice(0,12).join(" · ")+(xs.length>12?" …":"")):(bfChg.includes(key)?"本步重写了该寄存器（值未变）":"本步该寄存器无变化"));
  $("bfwrap").innerHTML='<div class="bflbl">bits '+row[0].h+' … 0</div><div class="bfrow">'+row.map(f=>fcell(f,val,old)).join("")+'</div>';
  let dh="";
  if(val===null){ dh='<div class="bde"><span class="m">该寄存器/描述符尚未写入；单步到相关步骤时位图会自动出现。</span></div>'; }
  else {
    if(key==="desc") dh += '<div class="bde"><span class="m">页表描述符（PTE）：本步聚焦的 L0–L3 某一页表项。[1:0]=类型（01=block，11=table/page，00=invalid），[47:12] 为下一级表地址或物理地址，其余位为 AF/AP/AttrIndx/SH/UXN 等属性。</span></div>';
    for(const f of row){
      const w=f.h-f.l+1, fv=fld(val,f.h,f.l), ov=old===null?null:fld(old,f.h,f.l);
      if(f.res && fv===0n) continue;
      const chg=ov!==null && fv!==ov;
      const m = f.d ? (typeof f.d==="function"?f.d(fv,val):f.d) : "";
      dh += '<div class="bde'+(chg?" chg":"")+'"><span class="n">'+f.n+'</span><span class="b">['+bitrange(f)+']</span><span class="v">= '+fstr(fv,w)+'</span><span class="m">'+esc(m)+"</div>";
    }
  }
  $("bfdecode").innerHTML=dh;
}

/* ---------- 渲染 ---------- */
function renderPhases(){
  const cur=STEPS[idx].p;
  $("phases").innerHTML=PHASES.map(p=>{
    const first=STEPS.findIndex(s=>s.p===p.n);
    return '<span class="chip'+(p.n===cur?" cur":"")+'" data-jump="'+first+'">'+p.n+'. '+esc(p.t)+'</span>';
  }).join("");
}
let PCS=[];
/* 每个步骤对应的真实指令地址（取自 build/bare-metal/kernel.elf 反汇编） */
const STEP_PC=[
 ["复位进入 EL3",0x40000000],["装 EL1 向量表",0x4000000c],["SCR_EL3",0x40000014],["HCR_EL2",0x4000001c],
 ["VTTBR_EL2：VMID",0x40000028],["预置 SP_EL1",0x4000003c],["ERET：EL3",0x40000050],["el1_entry → main",0x40000054],
 ["读 ID_AA64MMFR0",0x40001db8],["读 MMFR2.CnP",0x40001dbc],["读 VTTBR_EL2",0x40001e28],
 ["L0[0] → L1",0x40001e70],["L1[0..2]",0x40001e78],["L2_0[0x48]",0x40001ed8],["L2_1[0]",0x40001e88],
 ["L2_2[0]/[0x80]",0x40001ea0],["L3_test[0] 4KB",0x40001eb4],["L3_ro[0]",0x40001ed0],["L2_2[0x100]",0x40001edc],
 ["遍历示例：0x8000",0x40001ee0],["遍历示例：0x0900",0x40001ef0],
 ["写 MAIR_EL1",0x40002010],["写 TCR_EL1",0x40002018],["写 TTBR0_EL1",0x4000201c],["SCTLR_EL1.M=1",0x4000208c],
 ["通过 VA 0x8000",0x400020fc],["用符号读回",0x40002108],["写只读页",0x40002154],["读未映射页",0x40002190],
 ["AT S1E1R 0x8000",0x400021c4],["AT S1E1W",0x400021dc],["AT S1E1R 0xA000",0x400021f4],
 ["读 VA 建立 TLB",0x4000222c],["改 L3_test[0] → B",0x40002244],["未 TLBI",0x40002298],["TLBI VAAE1IS",0x400022d4],
 ["TLBI 后读到新值 B",0x400022fc],["BBM",0x4000231c],["汇总",0x40002340]
];
function pcFor(s){ for(const e of STEP_PC){ if(s.t.indexOf(e[0])>=0) return e[1]; } return null; }
function precomputePC(){
  let prev=0x40000000; PCS=[];
  for(const s of STEPS){ let p=(s.pc!=null)?s.pc:pcFor(s); if(p==null) p=prev+4; PCS.push(p); prev=p; }
}
function renderTrace(){
  let h="", last=null;
  STEPS.forEach((s,i)=>{
    if(s.p!==last){ h+='<div class="phdr">STEP '+s.p+'/9 · '+esc(PHASE_T[s.p]||"")+'</div>'; last=s.p; }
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
}
function renderRegs(){
  $("v-pc").textContent=hx8(state.pc||0);
  $("v-el").textContent="EL"+state.el;
  $("v-mm").textContent=state.mmu?"ON (M=1)":"OFF";
  const sp=document.querySelector("#r-sp .v"); if(sp) sp.textContent=state.sp_el1||"—";
  const s1=document.querySelector("#r-spel1 .v"); if(s1) s1.textContent=state.sp_el1||"—";
  const s0=document.querySelector("#r-spel0 .v"); if(s0) s0.textContent=state.sp_el0||"—";
  let h="";
  for(let i=0;i<=30;i++){ const v=state.regs["x"+i]; h+='<div class="rrow"><span class="n">X'+i+'</span><span class="v'+(v===undefined?" na":"")+'">'+(v===undefined?"—":esc(v))+'</span></div>'; }
  $("xregs").innerHTML=h;
}
function renderSysregs(){
  const groups=[
    {t:"引导 / 虚拟化", regs:[["scr_el3","SCR_EL3"],["hcr_el2","HCR_EL2"],["vttbr","VTTBR_EL2"],["vbar_el1","VBAR_EL1"],["spsr_el3","SPSR_EL3"],["elr_el3","ELR_EL3"]]},
    {t:"MMU 配置", regs:[["tcr","TCR_EL1"],["ttbr0","TTBR0_EL1"],["mair","MAIR_EL1"],["sctlr","SCTLR_EL1"],["idmmfr0","ID_AA64MMFR0"]]},
    {t:"异常 / AT", regs:[["esr","ESR_EL1"],["far","FAR_EL1"],["elr","ELR_EL1"],["par","PAR_EL1"]]},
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
  $("sysregs").addEventListener("click", e=>{
    const r=e.target.closest(".rrow.bf"); if(!r) return;
    bfCur=r.dataset.bf; $("bfselect").value=bfCur; $("bfauto").checked=false; renderBitfield();
  });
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
  $("vasel").innerHTML=VAS.map(v=>'<option value="'+v.va+'">'+esc(v.label+" — "+v.note)+'</option>').join("");
  $("vasel").value=state.va;
  const vv=VAS.find(x=>x.va===state.va);
  const w=walk(state.va);
  $("vaaddr").textContent=state.va+(vv?("（"+vv.note+"）"):"");
  $("s2hdr").innerHTML = w.pa ? ('VA '+esc(w.va)+' → <b>PA '+esc(w.pa)+'</b>')
    : ('VA '+esc(w.va)+' → <b style="color:#ff8fae">'+esc(w.fault||"无法翻译")+'</b>');
  let h='<div class="s2c h">层级</div><div class="s2c h">索引</div><div class="s2c h">描述符</div><div class="s2c h">类型</div><div class="s2c h">PA / 下一级</div>';
  w.rows.forEach(r=>{
    let type="invalid", extra="—", cls="bad";
    if(r.d){
      if(r.d.type==="table"){ type="table"; extra="→ "+r.d.next; cls=""; }
      else if(r.d.type==="block"){ type="block"; extra=r.d.pa; cls="ok"; }
      else if(r.d.type==="page"){ type="page"; extra=r.d.pa; cls="ok"; }
      else { type="invalid"; extra="故障"; cls="bad"; }
    }
    h+='<div class="s2c dim">'+r.lvl+'</div>'
      +'<div class="s2c dim">'+hexn(r.idx)+'</div>'
      +'<div class="s2c">'+esc(r.d&&r.d.h?r.d.h:"—")+'</div>'
      +'<div class="s2c">'+esc(type)+'</div>'
      +'<div class="s2c '+cls+'">'+esc(extra)+'</div>';
  });
  $("s2tbl").innerHTML=h;
}
function hexn(i){ return "0x"+i.toString(16).padStart(3,"0"); }
function renderDesc(){
  const s=STEPS[idx];
  $("dloc").textContent=s.loc?("位置："+s.loc):"";
  $("dcode").textContent=s.code;
  $("ddesc").textContent=s.d||"";
  const w=s.w||{}; let out=[];
  if(w.regs) for(const k in w.regs) out.push("写 <b>"+esc(LBL[k]||k)+"</b> = "+esc(w.regs[k]));
  if(w.td) for(const k in w.td) out.push("写 <b>"+esc(k)+"</b> = "+esc(w.td[k].h||"—"));
  if(s.to) for(const k in s.to) if(k!=="pc") out.push("转 <b>"+esc(k)+"</b> = "+esc(s.to[k]));
  $("writes").innerHTML=out.length?out.map(x=>"<div>"+x+"</div>").join(""):'<div style="color:var(--dimmer)">（本步无寄存器写入）</div>';
}
const LBL={mmfr0:"ID_AA64MMFR0",vttbr:"VTTBR_EL2",mair:"MAIR_EL1",tcr:"TCR_EL1",ttbr0:"TTBR0_EL1",sctlr:"SCTLR_EL1",esr:"ESR_EL1",far:"FAR_EL1",elr:"ELR_EL1",par:"PAR_EL1",scr_el3:"SCR_EL3",hcr_el2:"HCR_EL2",vbar_el1:"VBAR_EL1",spsr_el3:"SPSR_EL3",elr_el3:"ELR_EL3",testA:"test_page_a PA",testB:"test_page_b PA",probe:"g_probe 读",read1:"VA→值",vaWrite:"VA 写入",symRead:"符号读回",afterPte:"未TLBI读",afterTlbi:"TLBI 后读",bbm:"BBM 读",perm:"权限故障数",trans:"翻译故障数"};
function renderEvent(){
  const e=state.event;
  if(!e){ $("event").innerHTML='<div style="color:var(--dimmer)">本步无异常 / AT / TLB 事件。</div>'; return; }
  const cls=e.kind==="exc"?"exc":e.kind==="at"?"at":e.kind==="tlb"?"tlb":"ok";
  $("event").innerHTML='<div class="evtitle '+cls+'">'+esc(e.title)+'</div>'+e.lines.map(l=>'<div class="evline">'+esc(l)+'</div>').join("");
}
const TAGCLS={"REG":"c-reg","VAL":"c-info","PTE":"c-PTE","MMU":"c-MMU","EXC":"c-EXC","AT":"c-AT","TLB":"c-TLB","EL1":"c-el1","INFO":"c-info","WARN":"c-warn","OK":"c-ok"};
function renderConsole(){
  const c=$("console"); let h="";
  for(let i=0;i<=idx;i++){
    for(const lg of (STEPS[i].logs||[])){
      if(lg===""){ h+='<div class="cl">&nbsp;</div>'; continue; }
      if(lg.indexOf("=====")===0){ h+='<div class="cl banner">'+esc(lg)+'</div>'; continue; }
      const m=/^\[(\w+)\]\s?(.*)$/.exec(lg);
      if(m) h+='<div class="cl"><span class="tag '+(TAGCLS[m[1]]||"")+'">['+m[1]+']</span>'+esc(m[2])+'</div>';
      else h+='<div class="cl">'+esc(lg)+'</div>';
    }
  }
  c.innerHTML=h; c.scrollTop=c.scrollHeight;
}
function renderProg(){ $("prog").textContent="步骤 "+(idx+1)+"/"+STEPS.length; }
function render(){
  recompute();
  if(PCS[idx]!=null) state.pc=PCS[idx];
  renderPhases(); renderTrace(); renderEL(); renderRegs(); renderSysregs(); renderVec(); renderStage2(); renderBitfield(); renderDesc(); renderEvent(); renderConsole(); renderProg();
  // 异常步骤：+0x200 向量槽闪烁
  if(state.event && state.event.kind==="exc"){
    const cell=document.querySelector('.vcell[data-vec="0x200"]');
    if(cell){ cell.classList.remove("hit"); void cell.offsetWidth; cell.classList.add("hit"); }
  }
}

/* ---------- 控制 ---------- */
function gotoIdx(i){
  idx=Math.max(0,Math.min(STEPS.length-1,i));
  bfCur = bfCur || "desc";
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
  $("phases").onclick=e=>{ const t=e.target.closest("[data-jump]"); if(t){ stop(); gotoIdx(+t.dataset.jump); } };
  $("trace").onclick=e=>{ const t=e.target.closest("[data-jump]"); if(t){ stop(); gotoIdx(+t.dataset.jump); } };
  $("vasel").onchange=e=>{ state.va=e.target.value; renderStage2(); };
  $("bnext").onclick=()=>{ stop(); next(); };
  $("bprev").onclick=()=>{ stop(); prev(); };
  $("breset").onclick=()=>{ stop(); bfCur="desc"; $("bfselect").value=bfCur; gotoIdx(0); };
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
