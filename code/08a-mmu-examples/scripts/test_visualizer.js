#!/usr/bin/env node
"use strict";
/* test_visualizer.js — 对 mmu-visualizer.html 做无浏览器的冒烟自检
 * 用最小 DOM 桩执行页面脚本，逐步骤渲染，并核对页表遍历/控制台关键结果。
 */
const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "docs/mmu-visualizer.html"), "utf8");

let fails = 0;
function ok(cond, msg){ if(!cond){ fails++; console.log("FAIL: " + msg); } }

ok(html.includes("</html>"), "html 完整");
const m = html.match(/<script>([\s\S]*)<\/script>/);
ok(m && m[1] && m[1].length > 5000, "script 提取");

// ---- 最小 DOM 桩 ----
const els = {};
function mk(){
  return { innerHTML:"", textContent:"", value:"500", scrollTop:0, scrollHeight:0, style:{}, className:"",
    querySelector:()=>null, querySelectorAll:()=>[], addEventListener:()=>{}, onclick:null, onchange:null };
}
const document = {
  getElementById:id => els[id] || (els[id] = mk()),
  addEventListener:()=>{}, querySelector:()=>null, querySelectorAll:()=>[]
};

let err = null;
try {
  const f = new Function("document", m[1] + "\n;globalThis.__goto=gotoIdx;globalThis.__STEPS=STEPS;");
  f(document);
} catch(e){ err = e; }
ok(err === null, "运行无异常: " + (err ? (err.stack||"").split("\n").slice(0,3).join(" | ") : "ok"));

if(err === null){
  const goto = globalThis.__goto;
  const STEPS = globalThis.__STEPS;
  ok(STEPS.length >= 20, "步骤数: " + STEPS.length);

  // 逐步骤渲染
  let rendered = 0;
  try { for(let i=0;i<STEPS.length;i++){ goto(i); if(els.s2tbl.innerHTML) rendered++; } }
  catch(e){ ok(false, "逐步骤渲染异常: " + e.message); }
  ok(rendered === STEPS.length, "全部步骤可渲染: " + rendered + "/" + STEPS.length);

  const stepByTitle = sub => STEPS.findIndex(s => s.t.includes(sub));
  const walkText = () => (els.s2hdr.innerHTML + ' ' + els.s2tbl.innerHTML).replace(/<[^>]+>/g," ").replace(/\s+/g," ");

  let i;
  i = stepByTitle("遍历示例：0x8000_0000");
  ok(i >= 0, "找到 0x8000_0000 遍历步骤");
  if(i >= 0){ goto(i); ok(walkText().includes("0x40007000"), "0x8000_0000 → PA 0x40007000"); }

  i = stepByTitle("遍历示例：0x0900_0000");
  ok(i >= 0, "找到 0x0900_0000 遍历步骤");
  if(i >= 0){ goto(i); ok(walkText().includes("0x09000000"), "0x0900_0000 → PA 0x09000000"); }

  i = stepByTitle("L2_2[0x100]");
  ok(i >= 0, "找到未映射步骤");
  if(i >= 0){ goto(i); ok(walkText().includes("translation fault"), "0xA000_0000 → translation fault"); }

  i = stepByTitle("改 L3_test[0]");
  ok(i >= 0, "找到改 PTE 步骤");
  if(i >= 0){ goto(i); ok(walkText().includes("0x40006000"), "改 PTE 后 → PA 0x40006000 (B)"); }

  // 描述符位域面板在聚焦步骤有内容
  i = stepByTitle("L3_test[0] 4KB page");
  if(i >= 0){ goto(i); ok(els.bfdecode.innerHTML.includes("Type") && els.bfdecode.innerHTML.includes("Output address"), "描述符位域面板渲染"); }

  // 寄存器面板
  ok(els.sysregs.innerHTML.includes("TCR_EL1"), "寄存器面板含 TCR_EL1");

  // 最终控制台
  goto(STEPS.length-1);
  ok(els.console.innerHTML.includes("验证 完成"), "最终控制台含完成横幅");
  ok(els.console.innerHTML.includes("TLBI") || els.console.innerHTML.includes("BBM"), "控制台含 TLBI/BBM 日志");
}

if(fails === 0){
  console.log("PASS: MMU visualizer 自检（" + (globalThis.__STEPS ? globalThis.__STEPS.length : "?") + " steps）");
} else {
  console.log(fails + " FAILURES");
  process.exit(1);
}
