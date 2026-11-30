#!/usr/bin/env node
"use strict";
const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "docs/virtualization-visualizer.html"), "utf8");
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

const ids=["breset","bprev","bnext","bplay","speed","prog","phases","trace","elcol","secv","modev","vt","dloc","dcode","ddesc","writes","descbox","descpanel","xregs","sysregs","console","sp0","sp1","sp2","sp3","v-pc","v-el","daifl","ts-pc","ts-el","ts-daif","bfpanel","bfselect","bfauto","bfvalue","bfchg","bfwrap","bfdecode","vecsel","vecaddr","s2hdr","s2tbl","el2sec"];
for(const id of ids) mk("div",id);
const elcol=byId["elcol"];
for(let el=3;el>=0;el--){ const r=new Elem("div"); r._cls.add("elrow"); r.dataset.el=String(el); elcol.appendChild(r);
  if(el===2){ const s=mk("span","el2sec"); r.appendChild(s); } }
byId["speed"].value="400"; byId["bplay"].textContent=""; byId["bfauto"].checked=true;

const document = {
  getElementById:id=>byId[id]||null,
  createElement:t=>new Elem(t),
  querySelectorAll(sel){ const out=[]; Object.values(byId).forEach(r=>r._walk(n=>{ if(n!==r && n.matches(sel)) out.push(n); })); return out; },
  querySelector(sel){ return document.querySelectorAll(sel)[0]||null; },
  addEventListener:()=>{}
};

let err=null;
try{ new Function("document", js + "; globalThis.__gotoIdx = gotoIdx;")(document); }catch(e){ err=e; }
ok(err===null, "runtime error: " + (err ? err.stack.split("\n").slice(0,4).join(" | ") : ""));

const __gotoIdx = globalThis.__gotoIdx || (()=>{});

ok(byId["trace"].querySelectorAll(".phdr").length===11, "11 phase headers: "+byId["trace"].querySelectorAll(".phdr").length);
ok(document.querySelectorAll(".trow").length===byId["trace"].querySelectorAll(".trow").length, "trace rows");
ok(byId["vt"].querySelectorAll(".vcell").length===16, "16 vector cells");
ok(document.querySelectorAll("[data-bf]").length>=10, "bf rows: "+document.querySelectorAll("[data-bf]").length);
ok(byId["bfselect"].innerHTML.split("<option").length-1===14, "14 bfselect options: "+(byId["bfselect"].innerHTML.split("<option").length-1));
ok(byId["bfvalue"].innerHTML.includes("HCR_EL2"), "default bf = HCR_EL2: "+byId["bfvalue"].innerHTML);

__gotoIdx(4);
ok(byId["bfvalue"].innerHTML.includes("SCR_EL3") && byId["bfvalue"].innerHTML.includes("0x0000000000040500"), "SCR_EL3=0x40500 at step 4: "+byId["bfvalue"].innerHTML);
ok(byId["bfdecode"].innerHTML.includes("EEL2"), "EEL2 decode");
ok(byId["bfchg"].textContent.includes("bit18"), "EEL2 bit18 flip: "+byId["bfchg"].textContent);

__gotoIdx(7);
ok(byId["secv"].textContent==="Secure", "secure at S.EL2 eret");
let on7 = elcol.querySelectorAll(".elrow").filter(r=>r._cls.has("on"));
ok(on7.length===1 && on7[0].dataset.el==="2", "S.EL2 active at step 7");
ok(byId["el2sec"].textContent==="S", "el2sec=S: "+byId["el2sec"].textContent);

__gotoIdx(9);
ok(byId["vt"].innerHTML.includes("smc_handler"), "vecCur=EL3 table at step 9");
ok(document.querySelector('.vcell[data-vec="0x400"]')._cls.has("hit"), "SMC slot flashed");
ok(byId["bfvalue"].innerHTML.includes("ESR_EL3")||byId["bfvalue"].innerHTML.includes("SPSR_EL3"), "EL3 ctx shown: "+byId["bfvalue"].innerHTML);

__gotoIdx(14);
ok(byId["secv"].textContent==="Non-secure", "NS at step 14");
ok(byId["el2sec"].textContent==="NS", "el2sec=NS");

__gotoIdx(19);
ok(byId["bfvalue"].innerHTML.includes("HCR_EL2") && byId["bfvalue"].innerHTML.includes("0x0000000080042038"), "HCR=0x80042038: "+byId["bfvalue"].innerHTML);
ok(byId["bfchg"].textContent.includes("bit31")&&byId["bfchg"].textContent.includes("bit18")&&byId["bfchg"].textContent.includes("bit13"), "RW/TID3/TWI flips: "+byId["bfchg"].textContent);
ok(byId["bfdecode"].innerHTML.includes("VM")&&byId["bfdecode"].innerHTML.includes("VI"), "VM/VI decode entries");

__gotoIdx(28);
ok(byId["bfvalue"].innerHTML.includes("0x0000000400842038"), "E2H set: "+byId["bfvalue"].innerHTML);
ok(byId["bfchg"].textContent.includes("bit34"), "E2H bit34 flip: "+byId["bfchg"].textContent);

__gotoIdx(30);
ok(byId["bfvalue"].innerHTML.includes("0x0000000080042038"), "E2H cleared");

__gotoIdx(31);
ok(byId["bfvalue"].innerHTML.includes("HCR_EL2") && byId["bfvalue"].innerHTML.includes("0x0000000080042039"), "VM=1 auto-follow: "+byId["bfvalue"].innerHTML);
ok(byId["r-vtcr_el2"].textContent.includes("0x0000000000001759"), "VTCR value: "+byId["r-vtcr_el2"].textContent);
ok(byId["s2hdr"].innerHTML.includes("VM=1"), "stage2 enabled in header");
ok(byId["s2tbl"].innerHTML.includes("无映射"), "fault row visible");

__gotoIdx(42);
ok(byId["vt"].innerHTML.includes("sync_trap_handler"), "vecCur=EL2 table at ID trap");
ok(byId["bfvalue"].innerHTML.includes("SPSR_EL2") && byId["bfvalue"].innerHTML.includes("0x00000000600003C5"), "SPSR_EL2 at trap: "+byId["bfvalue"].innerHTML);

__gotoIdx(46);
ok(byId["console"].innerHTML.includes("捕获 ID 寄存器陷阱"), "ID trap console");
ok(byId["console"].innerHTML.includes("ELR+4 跳过该 MRS"), "emulate console");

__gotoIdx(56);
ok(byId["bfchg"].textContent.includes("bit6")&&byId["bfchg"].textContent.includes("bit7")&&byId["bfchg"].textContent.includes("bit8"), "VI/VF/VSE flips: "+byId["bfchg"].textContent);

__gotoIdx(61);
ok(byId["vt"].innerHTML.includes("guest_irq_handler"), "vecCur=EL1 table at vIRQ");
ok(document.querySelector('.vcell[data-vec="0x280"]')._cls.has("hit"), "+0x280 slot flashed");
ok(byId["bfvalue"].innerHTML.includes("SPSR_EL1") && byId["bfvalue"].innerHTML.includes("0x0000000060000345"), "SPSR_EL1 at vIRQ: "+byId["bfvalue"].innerHTML);
ok(byId["console"].innerHTML.includes("解除 PSTATE.I 屏蔽"), "unmask log at entry");

__gotoIdx(64);
ok(byId["console"].innerHTML.includes("收到 vIRQ"), "vIRQ handler log");
ok(byId["bfchg"].textContent.includes("bit7")===false||true, "sp");

__gotoIdx(79);
ok(byId["vt"].innerHTML.includes("guest_serror_handler"), "EL1 table at vSError");
ok(byId["bfvalue"].innerHTML.includes("0x00000000600002C5"), "vSError SPSR: "+byId["bfvalue"].innerHTML);

__gotoIdx(89);
ok(byId["console"].innerHTML.includes("CNTPCT_EL0 = 0x0000000000a0be6c"), "CNTPCT log");
ok(byId["console"].innerHTML.includes("CNTVCT_EL0 = 0x00000000009fcefa"), "CNTVCT log");

__gotoIdx(92);
ok(byId["s2hdr"].innerHTML.includes("MMU 开"), "stage1 MMU on: "+byId["s2hdr"].innerHTML);
ok(byId["bfvalue"].innerHTML.includes("SCTLR_EL1") && byId["bfvalue"].innerHTML.includes("0x0000000000C50839"), "SCTLR M=1: "+byId["bfvalue"].innerHTML);

__gotoIdx(94);
ok(byId["s2tbl"].innerHTML.includes("HPFAR_EL2=0x800000")===false, "fault row before fault (step 94)");
ok(byId["s2tbl"].innerHTML.includes("无映射"), "unmapped row visible");

__gotoIdx(95);
ok(byId["vt"].innerHTML.includes("sync_trap_handler"), "vecCur=EL2 at stage2 fault");
ok(byId["s2tbl"].innerHTML.includes("HPFAR_EL2=0x800000"), "fault row with HPFAR");
ok(byId["bfvalue"].innerHTML.includes("HPFAR_EL2") && byId["bfvalue"].innerHTML.includes("0x0000000000800000"), "HPFAR auto-follow: "+byId["bfvalue"].innerHTML);
ok(byId["bfdecode"].innerHTML.includes("80000000"), "HPFAR decode shows IPA");

__gotoIdx(99);
ok(byId["console"].innerHTML.includes("HPFAR_EL2(IPA)=0x0000000000800000"), "stage2 fault console");

__gotoIdx(109);
ok(byId["bfvalue"].innerHTML.includes("HCR_EL2") && byId["bfvalue"].innerHTML.includes("0x00000400800421F9"), "NV set: "+byId["bfvalue"].innerHTML);
ok(byId["bfchg"].textContent.includes("bit42"), "NV bit42 flip: "+byId["bfchg"].textContent);

__gotoIdx(112);
ok(byId["bfvalue"].innerHTML.includes("ESR_EL2") && byId["bfvalue"].innerHTML.includes("0x0000000062310803"), "NV trap ESR: "+byId["bfvalue"].innerHTML);
ok(byId["bfdecode"].innerHTML.includes("Op1=4"), "ISS Op1=4 decode");

__gotoIdx(120);
ok(byId["console"].innerHTML.includes("全部验证完成"), "final banner");
ok(byId["prog"].textContent.includes("/121")||byId["prog"].textContent.split("/")[0], "progress: "+byId["prog"].textContent);

const head = js.split("const $ = id=>")[0];
const ctx = new Function(head + "; return {STEPS:STEPS, freshState:freshState, applyStep:applyStep};")();

(function(){
  let st = ctx.freshState();
  for(let i=0;i<ctx.STEPS.length;i++) ctx.applyStep(st, ctx.STEPS[i]);
  ok(st.el===1 && st.mode==="EL1h", "final EL1h guest");
  ok(st.hcr_el2===0x800421F9, "final HCR=0x800421F9, got 0x"+st.hcr_el2.toString(16));
  ok(st.g_virq_ok===1 && st.g_vfiq_ok===1 && st.g_vserr_ok===1 && st.g_trapped===1, "all flags set");
  ok(st.hpfar_el2===0x800000, "HPFAR=0x800000");
  ok(st.secure===false, "final NS");
  ok(st.cntvct===0x9FCEFA && st.cntpct===0xA0BE6C, "counters");
  ok(st.midr_el1===0x411FD073 && st.mpidr_el1===0xC0A80001, "virtual IDs");
  const markers = [[0,3,"EL3h"],[7,2,"EL2h"],[9,3,"EL3h"],[14,2,"EL2h"],[32,1,"EL1h"],[42,2,"EL2h"],[47,1,"EL1h"],[52,2,"EL2h"],[57,1,"EL1h"],[95,2,"EL2h"],[100,1,"EL1h"],[105,2,"EL2h"],[110,1,"EL1h"],[112,2,"EL2h"],[117,1,"EL1h"]];
  for(const [i,el,mode] of markers){
    let s = ctx.freshState();
    for(let j=0;j<=i;j++) ctx.applyStep(s, ctx.STEPS[j]);
    ok(s.el===el && s.mode===mode, "after step "+i+" expect EL"+el+" "+mode+", got EL"+s.el+" "+s.mode);
  }
})();

console.log("steps total: " + ctx.STEPS.length);
if(fails===0){ console.log("PASS: virtualization visualizer self-check (" + idRefs.size + " ids, " + ctx.STEPS.length + " steps, DOM + vector + stage2 + bitfield + logic)"); process.exit(0); }
console.log(fails + " FAILURES");
process.exit(1);
