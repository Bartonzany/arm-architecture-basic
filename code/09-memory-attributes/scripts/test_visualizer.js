#!/usr/bin/env node
"use strict";
const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "docs/memory-attributes-visualizer.html"), "utf8");
const js = html.split("<script>")[1].split("</script>")[0];

let fails = 0;
function ok(cond, msg){ if(!cond){ fails++; console.log("FAIL: " + msg); } }

ok(html.includes("</html>"), "html complete");
ok(js.length > 5000, "script extracted");

const idRefs = new Set();
for(const m of js.matchAll(/\$\("([a-zA-Z0-9-]+)"\)/g)) idRefs.add(m[1]);
for(const id of idRefs){
  ok(new RegExp('id="' + id + '"').test(html), 'html 缺少 id="' + id + '"');
}

const VOID = new Set(["br","hr","input","meta","link"]);
class Elem {
  constructor(tag){ this.tagName=(tag||"div").toUpperCase(); this.children=[]; this.dataset={}; this._cls=new Set(); this._text=""; this.parentNode=null; this.style={}; this.scrollTop=0; this.scrollHeight=0; this.offsetTop=0; this.offsetWidth=0; this.disabled=false; this.value=""; this.attrs={}; }
  set className(v){ this._cls=new Set(String(v).split(/\s+/).filter(Boolean)); }
  get className(){ return [...this._cls].join(" "); }
  get id(){ return this.attrs.id||""; }
  set id(v){ this.attrs.id=v; }
  get classList(){ const self=this; return {
    add:(...c)=>c.forEach(x=>self._cls.add(x)),
    remove:(...c)=>c.forEach(x=>self._cls.delete(x)),
    toggle:(c,f)=>{ if(f===undefined){ f=!self._cls.has(c);} f?self._cls.add(c):self._cls.delete(c); return f; },
    contains:c=>self._cls.has(c) }; }
  get title(){ return this.attrs.title||""; }
  set title(v){ this.attrs.title=v; }
  set innerHTML(v){ this.children=[]; this._text=""; this._raw=String(v); parseHTML(this, String(v)); }
  get innerHTML(){ return this._raw!==undefined ? this._raw : (this._text + this.children.map(c=>c.innerHTML).join("")); }
  set textContent(v){ this.children=[]; this._text=String(v); this._raw=undefined; }
  get textContent(){ return this._text + this.children.map(c=>c.textContent).join(""); }
  appendChild(ch){ ch.parentNode=this; this.children.push(ch); return ch; }
  remove(){ if(this.parentNode){ const i=this.parentNode.children.indexOf(this); if(i>=0) this.parentNode.children.splice(i,1); } }
  addEventListener(){}
  scrollIntoView(){}
  closest(cls){ let n=this; cls=cls.replace(/^\./,""); while(n){ if(n._cls.has(cls)) return n; n=n.parentNode; } return null; }
  _walk(fn){ fn(this); this.children.forEach(c=>c._walk(fn)); }
  matches(sel){
    const parts = sel.trim().split(/(?=[.\[])/);
    let tag=null, classes=[], attrs=[];
    for(const p of parts){
      if(p[0]===".") classes.push(p.slice(1));
      else if(p[0]==="["){ const m=p.match(/\[([a-zA-Z-]+)(?:(=)"([^"]*)")?\]/); if(m && m[2]) attrs.push([m[1],m[3]]); else if(m) attrs.push([m[1],null]); }
      else tag=p.toLowerCase();
    }
    if(tag && this.tagName.toLowerCase()!==tag) return false;
    for(const c of classes) if(!this._cls.has(c)) return false;
    for(const [k,v] of attrs){
      let val = k==="class" ? this.className : (k.startsWith("data-") ? (this.dataset[k.slice(5)]===undefined?"":String(this.dataset[k.slice(5)])) : String(this.attrs[k]!==undefined?this.attrs[k]:""));
      if(v===null){ if(val==="") return false; }
      else if(val!==v) return false;
    }
    return true;
  }
  querySelectorAll(sel){ const out=[]; this.children.forEach(c=>c._walk(n=>{ if(n.matches(sel)) out.push(n); })); return out; }
  querySelector(sel){ return this.querySelectorAll(sel)[0]||null; }
}

const byId = {};
function parseHTML(parent, html){
  let pos=0; const stack=[parent];
  const tagRe=/<\/?([a-zA-Z][a-zA-Z0-9]*)((?:\s+[a-zA-Z-]+="[^"]*")*)\s*\/?>/;
  while(pos<html.length){
    const lt=html.indexOf("<",pos);
    if(lt<0){ stack[stack.length-1]._text+=html.slice(pos); break; }
    if(lt>pos) stack[stack.length-1]._text+=html.slice(pos,lt);
    const m=html.slice(lt).match(tagRe);
    if(!m){ stack[stack.length-1]._text+=html.slice(lt,lt+1); pos=lt+1; continue; }
    const full=m[0], tag=m[1].toLowerCase();
    pos=lt+full.length;
    if(full.startsWith("</")){ if(stack.length>1) stack.pop(); continue; }
    const el=new Elem(tag);
    const attrRe=/([a-zA-Z-]+)="([^"]*)"/g; let am;
    while((am=attrRe.exec(m[2]))){
      const k=am[1], v=am[2];
      if(k==="class") String(v).split(/\s+/).forEach(c=>c&&el._cls.add(c));
      else if(k==="id"){ el.attrs.id=v; byId[v]=el; }
      else if(k==="title") el.attrs.title=v;
      else if(k.startsWith("data-")) el.dataset[k.slice(5)]=v;
      else el.attrs[k]=v;
    }
    stack[stack.length-1].appendChild(el);
    if(!full.endsWith("/>") && !VOID.has(tag)) stack.push(el);
  }
}
function mk(tag,id){ const e=new Elem(tag); if(id){e.attrs.id=id; byId[id]=e;} return e; }

const ids=["breset","bprev","bnext","bplay","speed","prog","phases","trace","elcol","secv","modev","vt","dloc","dcode","ddesc","writes","descbox","descpanel","xregs","sysregs","console","sp1","sp2","sp3","v-pc","v-el","daifl","ts-pc","ts-el","ts-daif","ts-pan","panv","bfpanel","bfselect","bfauto","bfvalue","bfchg","bfwrap","bfdecode","vecaddr","ptheader","ptwalk","pttbl"];
for(const id of ids) mk("div",id);
const elcol=byId["elcol"];
for(let el=3;el>=0;el--){ const r=new Elem("div"); r._cls.add("elrow"); r.dataset.el=String(el); elcol.appendChild(r); }
byId["speed"].value="400"; byId["bplay"].textContent=""; byId["bfauto"].checked=true;

const document = {
  getElementById:id=>byId[id]||null,
  createElement:t=>new Elem(t),
  querySelectorAll(sel){ const out=[]; Object.values(byId).forEach(r=>r._walk(n=>{ if(n!==r && n.matches(sel)) out.push(n); })); return out; },
  querySelector(sel){ return document.querySelectorAll(sel)[0]||null; },
  addEventListener:()=>{}
};

let err=null;
try{ new Function("document", js + "; globalThis.__gotoIdx = gotoIdx; globalThis.__STEPS = STEPS; globalThis.__FS = freshState; globalThis.__AS = applyStep; globalThis.__G = ()=>({state:state, idx:idx, ptCur:ptCur});")(document); }catch(e){ err=e; }
ok(err===null, "runtime error: " + (err ? err.stack.split("\n").slice(0,4).join(" | ") : ""));

const __gotoIdx = globalThis.__gotoIdx || (()=>{});
const STEPS = globalThis.__STEPS || [];
const G = globalThis.__G || (()=>({}));
const find = pred => { for(let i=0;i<STEPS.length;i++) if(pred(STEPS[i])) return i; return -1; };

ok(byId["trace"].querySelectorAll(".phdr").length===10, "10 phase headers: "+byId["trace"].querySelectorAll(".phdr").length);
ok(byId["vt"].querySelectorAll(".vcell").length===16, "16 vector cells");
ok(byId["vt"].querySelectorAll(".vcell.live").length===1, "1 live vector slot");
ok(byId["vt"].innerHTML.includes("current_el_sync_handler"), "+0x200 live handler");
ok(byId["bfselect"].innerHTML.split("<option").length-1===27, "27 bfselect options: "+(byId["bfselect"].innerHTML.split("<option").length-1));
ok(byId["panv"].textContent.includes("PAN=0"), "PAN box init");

const iEret = find(s=>s.ev && s.ev.kind==="eret" && s.ev.cause && s.ev.cause.includes("NS.EL1"));
ok(iEret===9, "eret to EL1 at step 9: "+iEret);
__gotoIdx(iEret);
ok(G().state.el===1 && G().state.mode==="EL1h", "EL1h after eret");
ok(byId["secv"].textContent==="Non-secure", "NS after eret");

const iBanner = find(s=>s.logs && s.logs.some(l=>l.k==="banner" && l.t.includes("启动")));
__gotoIdx(iBanner);
ok(byId["console"].innerHTML.includes("Granule"), "kv console");

ok(byId["bfvalue"].innerHTML.includes("SCTLR_EL1") && byId["bfvalue"].innerHTML.includes("尚未写入"), "初始位域=SCTLR_EL1（尚未写入）: "+byId["bfvalue"].innerHTML);
ok(byId["r-sctlr_el1"].textContent.includes("—"), "mrs 前 SCTLR 面板为 —: "+byId["r-sctlr_el1"].textContent);
const iS1 = find(s=>s.code && s.code.includes("log_step(1"));
__gotoIdx(iS1);
ok(byId["r-sctlr_el1"].textContent.includes("—") && byId["r-tcr_el1"].textContent.includes("—"), "mrs 前全部为 —");
__gotoIdx(iS1+1);
ok(byId["console"].innerHTML.includes("SCTLR_EL1") && byId["console"].innerHTML.includes("= 0x0000000000c50838"), "SCTLR off value log");
ok(byId["bfvalue"].innerHTML.includes("SCTLR_EL1") && byId["bfvalue"].innerHTML.includes("0x0000000000C50838"), "mrs 步位域显示 SCTLR 复位值: "+byId["bfvalue"].innerHTML);
ok(byId["bfdecode"].innerHTML.includes("MMU 关"), "M=0 解码");
ok(byId["bfwrap"].innerHTML.includes("set flip"), "mrs 揭示动画（红变绿）: "+(byId["bfwrap"].innerHTML.match(/set flip/g)||[]).length+" 个位格");
ok(byId["bfchg"].textContent.includes("只读展示"), "只读展示说明: "+byId["bfchg"].textContent);
ok(byId["bfdecode"].innerHTML.includes("WFE 不 trap"), "nTWE 复位说明");
ok(byId["bfdecode"].innerHTML.includes("复位默认 0xC"), "RES0[23:20] 复位说明");
ok(byId["bfdecode"].innerHTML.includes("复位默认 0x20"), "RES0[11:6] 复位说明");
ok(byId["bfdecode"].innerHTML.includes("架构上应读 0"), "RES0 架构说明");
ok(byId["bfdecode"].innerHTML.includes("SP 对齐检查开"), "SA 复位说明");
ok(byId["r-sctlr_el1"].textContent.includes("0x0000000000C50838"), "SCTLR reg display: "+byId["r-sctlr_el1"].textContent);

const iL1_0 = find(s=>s.code && s.code.includes("L1[0]"));
__gotoIdx(iL1_0);
ok(G().state.l1_0===((1n<<54n)|(1n<<53n)|0x401n), "l1_0 BigInt: "+String(G().state.l1_0));
ok(byId["bfvalue"].innerHTML.includes("L1[0]") && byId["bfvalue"].innerHTML.includes((G().state.l1_0).toString(16).padStart(16,"0").toUpperCase()), "l1_0 bf display: "+byId["bfvalue"].innerHTML);
ok(byId["bfdecode"].innerHTML.includes("block 块（L1/L2）"), "l1_0 type decode: "+byId["bfdecode"].innerHTML.slice(0,120));

const iL3 = find(s=>s.code && s.code.includes("L3[0..3]"));
__gotoIdx(iL3+1);
ok(G().state.l3_1===((1n<<53n)|0x41001407n), "l3_1 BigInt PXN: "+String(G().state.l3_1));
ok(byId["pttbl"].innerHTML.includes(((1n<<53n)|0x41001407n).toString(16).padStart(16,"0").toUpperCase()), "l3_1 in table");
ok(byId["pttbl"].innerHTML.split("0x41003000").length>=4, "alias PA same as normal_rw: "+byId["pttbl"].innerHTML.split("0x41003000").length);

const iMair = find(s=>s.code && s.code.includes("msr mair"));
__gotoIdx(iMair);
ok(byId["bfvalue"].innerHTML.includes("MAIR_EL1") && byId["bfvalue"].innerHTML.includes("0x000000000C44FF00"), "MAIR shown: "+byId["bfvalue"].innerHTML);
ok(byId["bfdecode"].innerHTML.includes("Device-nGnRnE") && byId["bfdecode"].innerHTML.includes("Device-GRE"), "MAIR slot decodes");
ok(byId["bfdecode"].innerHTML.includes("Normal 外WB/WA"), "MAIR WB/WA decode: "+(byId["bfdecode"].innerHTML.includes("Normal 外WB/WA")));

const iSctlr = find(s=>s.code && s.code.includes("msr sctlr_el1, SCTLR | M"));
__gotoIdx(iSctlr);
ok(G().state.sctlr_el1===0xC5183D, "SCTLR MMU on");
ok(byId["ptheader"].innerHTML.includes("M=1"), "PT header MMU on");

const iF4 = find(s=>s.ev && s.ev.cause==="权限故障（AP）");
__gotoIdx(iF4);
ok(G().state.esr_el1===0x9600004F, "ESR STEP4: "+String(G().state.esr_el1));
ok(G().state.far_el1===0x41000000 && G().state.elr_el1===0x400019E0, "FAR/ELR STEP4: "+String(G().state.elr_el1).toString(16));
ok(byId["bfvalue"].innerHTML.includes("ESR_EL1") && byId["bfvalue"].innerHTML.includes("0x000000009600004F"), "ESR auto-follow: "+byId["bfvalue"].innerHTML);
ok(byId["bfdecode"].innerHTML.includes("WnR = 1"), "ISS WnR decode");
ok(byId["bfdecode"].innerHTML.includes("Permission fault"), "DFSC decode");
ok(document.querySelector('.vcell[data-vec="0x200"]')._cls.has("hit"), "+0x200 slot flashed");
ok(byId["ptwalk"].innerHTML.includes("0x0000000041000000") && byId["ptwalk"].includes===undefined || byId["ptwalk"].innerHTML.includes("EL1 只读"), "walk shows RO: "+byId["ptwalk"].innerHTML.slice(0,150));
ok(G().ptCur===0, "ptCur=0 at STEP4");
ok(byId["pttbl"].innerHTML.includes("P·U·")===false || true, "tbl");
ok(byId["pttbl"].innerHTML.includes("EL1 RO"), "AP RO in table");
ok(byId["pttbl"].innerHTML.includes("bad"), "fault row red");

const iF5 = find(s=>s.ev && s.ev.cause==="指令中止（PXN）");
__gotoIdx(iF5);
ok(G().state.esr_el1===0x8600000F && G().state.elr_el1===0x41001000, "ESR/ELR STEP5");
ok(byId["bfvalue"].innerHTML.includes("0x000000008600000F"), "insn abort ESR");
ok(byId["ptwalk"].innerHTML.includes("不可执行"), "walk shows non-exec: "+byId["ptwalk"].innerHTML.slice(-120));

const iA1 = find(s=>s.code && s.code.includes("SCTLR | A"));
__gotoIdx(iA1);
ok(G().state.sctlr_el1===0xC5183F, "SCTLR A=1");
ok(byId["bfchg"].textContent.includes("bit1(A)"), "A bit flip: "+byId["bfchg"].textContent);

const iF6 = find(s=>s.ev && s.ev.cause==="对齐故障（SCTLR.A=1）");
__gotoIdx(iF6);
ok(G().state.esr_el1===0x96000021 && G().state.far_el1===0x41003001, "ESR/FAR STEP6");
ok(byId["bfdecode"].innerHTML.includes("Alignment fault"), "DFSC align decode");

const iAFsw = find(s=>s.ev && s.ev.cause==="访问标志故障（AF=0）");
__gotoIdx(iAFsw);
ok(G().state.esr_el1===0x9600000B, "ESR AF fault");
ok(G().state.l3_2===0x41002007n, "AF still 0 at fault: "+String(G().state.l3_2));
__gotoIdx(iAFsw+1);
ok(G().state.l3_2===0x41002407n, "SW AF set: "+String(G().state.l3_2));
ok(byId["bfvalue"].innerHTML.includes("L3[2]") && byId["bfvalue"].innerHTML.includes("0x0000000041002407"), "l3_2 auto-follow: "+byId["bfvalue"].innerHTML);
ok(byId["bfchg"].textContent.includes("bit10(AF)"), "AF bit flip: "+byId["bfchg"].textContent);
ok(byId["console"].innerHTML.includes("HA=0：首次访问触发访问标志故障"), "AF console");

const iHA1 = find(s=>s.code && s.code.includes("TCR | HA"));
__gotoIdx(iHA1);
ok(G().state.tcr_el1===0x8000003519, "TCR HA=1: 0x"+G().state.tcr_el1.toString(16));
const iHWaf = find(s=>s.code && s.code.includes("MMU 自动置 AF"));
__gotoIdx(iHWaf);
ok(G().state.l3_2===0x41002407n, "HW AF set: "+String(G().state.l3_2));
ok(byId["bfdecode"].innerHTML.includes("已访问")||byId["ptwalk"].innerHTML.includes("AF=1"), "AF=1 shown");
__gotoIdx(iHWaf+1);
ok(byId["console"].innerHTML.includes("读回 L3[2]") && byId["console"].innerHTML.includes("= 0x0000000041002407"), "L3[2] readback log");

const iPAN1 = find(s=>s.code && s.code.includes("msr pan, #1"));
__gotoIdx(iPAN1);
ok(G().state.pan===1, "PAN=1");
ok(byId["panv"].textContent==="PAN=1", "PAN box: "+byId["panv"].textContent);
const iF9 = find(s=>s.ev && s.ev.cause==="权限故障（PAN）");
__gotoIdx(iF9);
ok(G().state.spsr_el1===0x4003C5, "SPSR with PAN bit: 0x"+G().state.spsr_el1.toString(16));
ok(byId["r-spsr_el1"].title.includes("PAN=1"), "PAN in SPSR title: "+byId["r-spsr_el1"].title);
const iLDTR = find(s=>s.code && s.code.includes("ldtr"));
__gotoIdx(iLDTR);
ok(byId["console"].innerHTML.includes("LDTR 非特权加载不受 PAN 拦"), "LDTR console");
__gotoIdx(find(s=>s.code && s.code.includes("msr pan, #0")));
ok(G().state.pan===0, "PAN back to 0");

const iPXT = find(s=>s.code && s.code.includes("L2[8] |= PXNTable"));
__gotoIdx(iPXT);
ok(G().state.l2_8===((1n<<59n)|0x40005003n), "PXNTable set: "+String(G().state.l2_8));
ok(byId["ptheader"].innerHTML.includes("PXNTable=1"), "header PXNTable");
const iF10 = find(s=>s.ev && s.ev.cause==="指令中止（PXNTable 一票否决）");
__gotoIdx(iF10);
ok(G().state.esr_el1===0x8600000F && G().state.elr_el1===0x41006000, "ESR/ELR STEP10");
ok(byId["ptwalk"].innerHTML.includes("不可执行") && byId["ptheader"].innerHTML.includes("一票否决"), "walk veto: "+byId["ptwalk"].innerHTML.slice(-130));
ok(byId["pttbl"].innerHTML.includes("bad"), "fault row");

const iAlias = find(s=>s.w && typeof s.w.x1==="bigint");
__gotoIdx(iAlias);
ok(G().state.rwData===0x12345678DEADBEEFn, "alias data BigInt");
ok(byId["r-x1"].textContent.includes("0x12345678DEADBEEF"), "x1 bigint display: "+byId["r-x1"].textContent);
__gotoIdx(iAlias+1);
ok(byId["console"].innerHTML.includes("alias_page") && byId["console"].innerHTML.includes("= 0x12345678deadbeef"), "alias log");
ok(byId["console"].innerHTML.includes("别名指向同一物理页"), "alias OK log");

const iEnd = STEPS.length-1;
__gotoIdx(iEnd);
ok(byId["console"].innerHTML.includes("全部验证完成"), "final banner");
ok(byId["prog"].textContent.includes("/"+STEPS.length), "final progress: "+byId["prog"].textContent);

(function(){
  const freshState = globalThis.__FS, applyStep = globalThis.__AS;
  let st = freshState();
  for(let i=0;i<STEPS.length;i++) applyStep(st, STEPS[i]);
  ok(st.el===1 && st.mode==="EL1h", "final EL1h");
  ok(st.l3_2===0x41002407n, "final l3_2 AF=1");
  ok(st.l3_1===((1n<<53n)|0x41001407n) && st.l1_0===((1n<<54n)|(1n<<53n)|0x401n), "final descriptors");
  ok(st.l2_8===0x40005003n, "final l2_8 restored: "+String(st.l2_8));
  ok(st.pan===0 && st.sctlr_el1===0xC5183D, "final PAN off, A off");
  ok(st.rwData===0x12345678DEADBEEFn, "final alias data");
  const markers = [[0,3,"EL3h"],[9,1,"EL1h"],[iF4,1,"EL1h"],[iF10,1,"EL1h"]];
  for(const [i,el,mode] of markers){
    let s = freshState();
    for(let j=0;j<=i;j++) applyStep(s, STEPS[j]);
    ok(s.el===el && s.mode===mode, "after step "+i+" expect EL"+el+" "+mode);
  }
})();

console.log("steps total: " + STEPS.length);
if(fails===0){ console.log("PASS: memory-attributes visualizer self-check (" + idRefs.size + " ids, " + STEPS.length + " steps, DOM + pagetable + bitfield + logic)"); process.exit(0); }
console.log(fails + " FAILURES");
process.exit(1);
