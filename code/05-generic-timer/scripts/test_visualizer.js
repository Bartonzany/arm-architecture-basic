#!/usr/bin/env node
"use strict";
const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "..");
const file = path.join(root, "docs/timer-visualizer.html");
const html = fs.readFileSync(file, "utf8");
const js = html.split("<script>")[1].split("</script>")[0];

let fails = 0;
function ok(cond, msg){ if(!cond){ fails++; console.log("FAIL: " + msg); } }

ok(html.includes("</html>"), "html complete");
ok(js.length > 5000, "script extracted (" + js.length + " bytes)");

const idRefs = new Set();
for(const m of js.matchAll(/\$\("([a-zA-Z0-9-]+)"\)/g)) idRefs.add(m[1]);
for(const id of idRefs){
  ok(new RegExp('id="' + id + '"').test(html), 'html 缺少 id="' + id + '"');
}

/* ---------- 1) 纯逻辑：不依赖 DOM ---------- */
const head = js.split("const $ =")[0];
let ctx = null, err = null;
try{ ctx = new Function(head + "; return {STEPS, PHASES, freshState, applyStep};")(); }
catch(e){ err = e; }
ok(err === null, "head eval: " + (err ? err.message : "ok"));

if(ctx){
  const {STEPS, PHASES, freshState, applyStep} = ctx;
  ok(STEPS.length >= 40, "step count: " + STEPS.length);
  ok(PHASES.length === 8, "phase count: " + PHASES.length);
  ok(STEPS.filter(s=>s.hw).length >= 5, "hardware steps: " + STEPS.filter(s=>s.hw).length);
  ok(STEPS.some(s=>s.code.toLowerCase().includes("cntvoff_el2")), "virtualization step present");
  ok(STEPS.some(s=>s.code.includes("GWDT")||s.desc.includes("GWDT")), "GWDT step present");
  ok(STEPS.some(s=>s.code.includes("cntkctl_el1")), "event stream step present");

  const st = freshState();
  const snap = {};
  let prevPh = null;
  for(let i=0;i<STEPS.length;i++){
    const s = STEPS[i];
    if(prevPh !== null && s.ph !== prevPh) snap[prevPh] = JSON.parse(JSON.stringify(st));
    applyStep(st, s);
    prevPh = s.ph;
  }
  snap[prevPh] = JSON.parse(JSON.stringify(st));

  ok(snap[2] && snap[2].cntp_cval !== null, "phase2 CVAL filled");
  ok(snap[3] && snap[3].irq_count === 2, "phase3 two physical IRQs: " + (snap[3]&&snap[3].irq_count));
  ok(snap[3] && snap[3].cntps_ctl === 0 && snap[3].cntp_ctl === 0, "phase3 timers disabled");
  ok(snap[4] && snap[4].cntvoff === 0x20000, "phase4 CNTVOFF=0x20000（含模拟空档追加）");
  ok(snap[4] && snap[4].irq_count === 3 && snap[4].cntv_ctl === 0, "phase4 virtual IRQ handled");
  ok(snap[5] && snap[5].gwdt_iidr === 0x1043b, "phase5 GWDT id");
  ok(snap[5] && snap[5].irq_count === 4 && snap[5].gwdt_wcs === 0, "phase5 GWDT IRQ handled");
  ok(snap[6] && snap[6].evt_wakes === 4, "phase6 event wakes: " + (snap[6]&&snap[6].evt_wakes));
  ok(snap[6] && snap[6].cntkctl === 0, "phase6 CNTKCTL restored");

  ok(st.cntvoff === 0x20000, "final CNTVOFF: " + st.cntvoff);
  ok(st.evt_wakes === 4, "final event wakes: " + st.evt_wakes);
  ok(st.irq_count >= 5, "final IRQ count: " + st.irq_count);
  ok(st.cntps_ctl === 0 && st.cntp_ctl === 0 && st.cntv_ctl === 0 && st.gwdt_wcs === 0, "all timers disabled");
  ok(st.active === null, "no active IRQ at end");
  ok(st.done === 1, "done flag");
  ok(st.x30 !== null, "X30 updated by bl");
}

/* ---------- 2) 迷你 DOM：真正跑一遍渲染函数 ---------- */
const VOID = new Set(["br","hr","input","meta","link"]);
class Elem {
  constructor(tag){ this.tagName=(tag||"div").toUpperCase(); this.children=[]; this.dataset={}; this._cls=new Set();
    this._text=""; this.parentNode=null; this.style={}; this.scrollTop=0; this.scrollHeight=0;
    this.offsetTop=0; this.offsetWidth=0; this.disabled=false; this.value=""; this.attrs={}; this.checked=false; }
  set className(v){ this._cls=new Set(String(v).split(/\s+/).filter(Boolean)); }
  get className(){ return [...this._cls].join(" "); }
  get id(){ return this.attrs.id||""; }
  set id(v){ this.attrs.id=v; }
  get classList(){ const self=this; return {
    add:(...c)=>c.forEach(x=>self._cls.add(x)),
    remove:(...c)=>c.forEach(x=>self._cls.delete(x)),
    toggle:(c,f)=>{ if(f===undefined) f=!self._cls.has(c); f?self._cls.add(c):self._cls.delete(c); return f; },
    contains:c=>self._cls.has(c) }; }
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
      else if(p[0]==="["){ const m=p.match(/\[([a-zA-Z-]+)(?:(=)"([^"]*)")?\]/); if(m) attrs.push([m[1], m[2]?m[3]:null]); }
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
function parseHTML(parent, str){
  let pos=0; const stack=[parent];
  const tagRe=/<\/?([a-zA-Z][a-zA-Z0-9]*)((?:\s+[a-zA-Z-]+="[^"]*")*)\s*\/?>/;
  while(pos<str.length){
    const lt=str.indexOf("<",pos);
    if(lt<0){ stack[stack.length-1]._text+=str.slice(pos); break; }
    if(lt>pos) stack[stack.length-1]._text+=str.slice(pos,lt);
    const m=str.slice(lt).match(tagRe);
    if(!m){ stack[stack.length-1]._text+=str.slice(lt,lt+1); pos=lt+1; continue; }
    const full=m[0], tag=m[1].toLowerCase();
    pos=lt+full.length;
    if(full.startsWith("</")){ if(stack.length>1) stack.pop(); continue; }
    const el=new Elem(tag);
    const attrRe=/([a-zA-Z-]+)="([^"]*)"/g; let am;
    while((am=attrRe.exec(m[2]))){
      const k=am[1], v=am[2];
      if(k==="class") String(v).split(/\s+/).forEach(c=>c&&el._cls.add(c));
      else if(k==="id"){ el.attrs.id=v; byId[v]=el; }
      else if(k.startsWith("data-")) el.dataset[k.slice(5)]=v;
      else el.attrs[k]=v;
    }
    stack[stack.length-1].appendChild(el);
    if(!full.endsWith("/>") && !VOID.has(tag)) stack.push(el);
  }
}
function mk(tag,id){ const e=new Elem(tag); if(id){ e.attrs.id=id; byId[id]=e; } return e; }

for(const id of idRefs) mk("div", id);
// elcol 里的 4 条 EL 行
if(byId["elcol"]){
  for(let el=3;el>=0;el--){ const r=new Elem("div"); r._cls.add("elrow"); r.dataset.el=String(el); byId["elcol"].appendChild(r); }
}
if(byId["bfauto"]) byId["bfauto"].checked = true;
if(byId["speed"]) byId["speed"].value = "420";

const document = {
  getElementById:id=>byId[id]||null,
  createElement:t=>new Elem(t),
  querySelectorAll(sel){ const out=[]; Object.values(byId).forEach(r=>r._walk(n=>{ if(n!==r && n.matches(sel)) out.push(n); })); return out; },
  querySelector(sel){ return document.querySelectorAll(sel)[0]||null; },
  addEventListener:()=>{}
};

let runErr = null;
try{ new Function("document", js + "; globalThis.__gotoIdx = gotoIdx;")(document); }
catch(e){ runErr = e; }
ok(runErr === null, "full render run: " + (runErr ? (runErr.stack||"").split("\n").slice(0,3).join(" | ") : "ok"));

if(runErr === null && ctx){
  const goto = globalThis.__gotoIdx;
  const {STEPS} = ctx;

  goto(0);
  ok(byId["s2tbl"].innerHTML.includes("CNTPS") && byId["s2tbl"].innerHTML.includes("GWDT"), "timer table rendered");
  ok(byId["vt"].innerHTML.includes("fiq_handler"), "EL3 vector table rendered");
  ok(byId["sysregs"].innerHTML.includes("CNTFRQ_EL0"), "sysregs rendered");
  ok(byId["trace"].innerHTML.includes("0x40000000"), "trace shows PC values");
  ok(byId["trace"].innerHTML.includes("0x40000004"), "trace shows sequential PC values");

  const iCval = STEPS.findIndex(s=>s.w && s.w.cntp_cval);
  goto(iCval);
  ok(byId["s2tbl"].innerHTML.includes("CVAL"), "timer table shows CVAL");

  const iRun = STEPS.findIndex(s=>s.w && s.w.cntps_ctl===1);
  goto(iRun);
  ok(byId["s2tbl"].innerHTML.includes("运行中"), "CNTPS running state");

  const iVoff = STEPS.findIndex(s=>s.w && s.w.cntvoff===0x10000);
  goto(iVoff);
  ok(byId["s2hdr"].innerHTML.includes("CNTVOFF_EL2"), "counter header shows CNTVOFF");

  const iGwdt = STEPS.findIndex(s=>s.w && s.w.active===42);
  goto(iGwdt);
  ok(byId["s2tbl"].innerHTML.includes("42"), "GWDT INTID in timer table");
  const cell = document.querySelector('.vcell[data-vec="0x300"]');
  ok(cell && cell._cls.has("hit"), "EL3 +0x300 FIQ slot flashed");
  ok(byId["bfvalue"].innerHTML.length>0, "bitfield panel rendered");

  const iEvt = STEPS.findIndex(s=>s.w && s.w.evt_wakes===4);
  goto(iEvt);
  ok(byId["console"].innerHTML.includes("事件流"), "console shows event stream logs");

  goto(STEPS.length-1);
  ok(byId["console"].innerHTML.includes("全部验证完成"), "final console banner");
  ok(byId["console"].innerHTML.includes("INTID 42"), "GWDT IRQ in console");
}

console.log("steps total: " + (ctx ? ctx.STEPS.length : "?"));
if(fails === 0){
  console.log("PASS: generic-timer visualizer self-check (" + idRefs.size + " ids, " + (ctx?ctx.STEPS.length:0) + " steps, DOM + bitfield + vector)");
  process.exit(0);
}
console.log(fails + " FAILURES");
process.exit(1);
