import {test} from "node:test";
import assert from "node:assert/strict";
import {COMPACT_SIZE,RUN_SIZE,splitRows,compactParts,componentsFor} from "../ui/window-model.js";
import {PreviewEngine,timeParts} from "../ui/preview-engine.js";
test("new session opens compact without title or splits",()=>{
 const e=new PreviewEngine(()=>0);
 assert.equal(e.state().hasRun,false);
 assert.deepEqual(compactParts(timeParts(e.state().time)),["0",".00"]);
 const settings={title:true,splits:true,timer:true,previous:true,sum:true};
 assert.deepEqual(componentsFor(settings,false),{title:false,splits:false,timer:true,previous:false,sum:false});
 assert.equal(COMPACT_SIZE.width,256);assert.ok(COMPACT_SIZE.height<RUN_SIZE.height);
 e.newRun("Game","Any%",["Start","Finish"]);
 assert.equal(e.state().hasRun,true);assert.deepEqual(componentsFor(settings,true),settings);
});
test("last split is never in scrollable rows",()=>{
 const rows=Array.from({length:100},(_,i)=>({name:String(i)}));
 assert.equal(splitRows(rows).pinned,rows[99]);
 assert.deepEqual(splitRows(rows).scrollable,rows.slice(0,99));
 assert.deepEqual(splitRows([rows[0]]),{scrollable:[],pinned:rows[0]});
 assert.deepEqual(splitRows([]),{scrollable:[],pinned:null});
});
test("compact clock format preserves minutes and negative offsets",()=>{
 assert.deepEqual(compactParts(timeParts(9.42)),["9",".42"]);
 assert.deepEqual(compactParts(timeParts(65.25)),["1:05",".25"]);
 assert.deepEqual(compactParts(timeParts(-1.25)),["−1",".25"]);
});
test("compact formatting keeps the decimal separator",()=>{
 assert.equal(compactParts(timeParts(0)).join(""),"0.00");
 assert.equal(compactParts(timeParts(59.99)).join(""),"59.99");
});

import {splitAreaHeight,splitCapacity,runLayoutHeight} from "../ui/window-model.js";
import {normalizeSplits,splitWindow} from "../ui/splits-model.js";
import {normalizeLayout} from "../ui/layout-model.js";
test("default split rows are 32px but stored custom heights are preserved",()=>{
 assert.equal(normalizeSplits().height,32);
 assert.equal(normalizeLayout().components.find(c=>c.kind==="subsplits").settings.height,32);
 assert.equal(normalizeLayout({components:[{kind:"splits",settings:{height:30}}]}).components[0].settings.height,30);
});
test("Total Splits determines height regardless of actual run length",()=>{
 const c=normalizeSplits({total:16});
 const h=splitAreaHeight(c);
 assert.equal(h,16*32+1);
 assert.equal(splitCapacity(c,h),16);
 for(const count of [1,3,40]){
  const {rows,pinned}=splitWindow(count,0,c,splitCapacity(c,h));
  assert.equal(rows.length+(pinned!==null?1:0),16);
  assert.equal(pinned,count-1);
 }
 assert.equal(runLayoutHeight([{kind:"title",height:50},{kind:"splits",settings:c},{kind:"timer",height:72}]),h+122);
});
test("changing count or row height updates the exact reserved height",()=>{
 const c=normalizeSplits({total:10,columnLabels:true});
 const smaller={...c,total:7};
 assert.equal(splitAreaHeight(c)-splitAreaHeight(smaller),3*32);
 assert.equal(splitAreaHeight({...c,height:40})-splitAreaHeight(c),10*8);
 assert.equal(splitCapacity(c,splitAreaHeight(c)),10);
 assert.equal(splitCapacity(c,splitAreaHeight(c)-32),9);
 assert.equal(runLayoutHeight([{kind:"splits",settings:c},{kind:"splits",settings:smaller}]),splitAreaHeight(c)+splitAreaHeight(smaller));
});
