import test from "node:test";
import assert from "node:assert/strict";
import {normalizeSplits,splitWindow,columnValue,formatColumn,splitsSchema} from "../ui/splits-model.js";
import {normalizeLayout,serializeLayout} from "../ui/layout-model.js";
import {PreviewEngine} from "../ui/preview-engine.js";
test("Splits instances retain independent settings and column order",()=>{
 const layout=normalizeLayout({components:[{kind:"splits",settings:{total:4,columns:[{name:"GT",type:"split",method:"GameTime"}]}},{kind:"splits"}]});
 assert.equal(layout.components[0].settings.total,4);assert.equal(layout.components[1].settings.total,10);
 assert.equal(layout.components[0].settings.columns[0].method,"GameTime");
 assert.deepEqual(layout.components[1].settings.columns.map(c=>c.type),["delta","split"]);
});
test("Hide Subsplit Markers defaults on in Splits and can be saved off per component",()=>{
 const fields=kind=>splitsSchema([],{},kind).find(group=>group.label==="Split Names").fields;
 assert.equal(fields("splits").find(field=>field.key==="hideSubsplitMarkers")?.value,true);
 assert.ok(!fields("subsplits").some(field=>field.key==="hideSubsplitMarkers"));
 const layout=normalizeLayout({components:[
  {kind:"splits"},
  {kind:"splits",settings:{hideSubsplitMarkers:false}},
  {kind:"subsplits"}
 ]});
 const restored=normalizeLayout(JSON.parse(serializeLayout(layout)));
 assert.deepEqual(restored.components.map(c=>c.settings.hideSubsplitMarkers),[true,false,undefined]);
});
test("Visible range reserves final split, respects upcoming, pads short runs",()=>{
 const c=normalizeSplits({total:5,upcoming:1});
 assert.deepEqual(splitWindow(20,9,c),{rows:[7,8,9,10],pinned:19});
 assert.deepEqual(splitWindow(3,0,c),{rows:[0,1,null,null],pinned:2});
 assert.deepEqual(splitWindow(20,9,{...c,alwaysLast:false}),{rows:[6,7,8,9,10],pinned:null});
 assert.deepEqual(splitWindow(20,9,c,3),{rows:[9,10],pinned:19});
});
test("Column comparisons and timing methods are independent of main comparison",()=>{
 const p=new PreviewEngine(()=>0);p.newRun("Game","Category",["A","B"]);p.rows[0].target=15;p.rows[0].best=10;p.rows[0].gameTarget=13;p.rows[0].gameBest=8;p.rows[0].actual=12;p.index=1;p.phase="Running";p.started=0;
 const v=p.state(),col={comparison:"Best Segments",method:"RealTime",type:"delta"};
 assert.equal(columnValue(v,0,col).value,2);
 assert.equal(columnValue(v,0,{...col,comparison:"Personal Best"}).value,-3);
 assert.equal(columnValue(v,0,{...col,type:"best",method:"GameTime"}).value,8);
 assert.equal(columnValue(v,0,{...col,type:"split",method:"GameTime"}).value,null);
});
test("Live delta and decimal accuracy, including minute threshold",()=>{
 let now=0;const p=new PreviewEngine(()=>now);p.newRun("Game","Category",["A"]);p.rows[0].target=10;p.action("split");now=12.5;
 const c=normalizeSplits({deltaAccuracy:"2",timeAccuracy:"3"});
 assert.deepEqual(columnValue(p.state(),0,{comparison:"current",method:"current",type:"delta"}),{value:2.5,isDelta:true,live:true});
 const thousandths={...c,deltaAccuracy:"3"};
 assert.equal(formatColumn(0,true,thousandths),"+0.000");
 assert.equal(formatColumn(-0,true,thousandths),"−0.000");
 assert.equal(formatColumn(0.0001,true,thousandths),"+0.000");
 assert.equal(formatColumn(-0.0001,true,thousandths),"−0.000");
 assert.equal(formatColumn(-61.23,true,c),"−1:01");
 assert.equal(formatColumn(2.5,true,c),"+2.50");
 assert.equal(formatColumn(2.5,false,c),"0:02.500");
 assert.equal(formatColumn(35,false,{...c,timeAccuracy:"0"}),"0:35");
 assert.equal(formatColumn(65,false,{...c,timeAccuracy:"0"}),"1:05");
 assert.equal(formatColumn(3605,false,{...c,timeAccuracy:"0"}),"1:00:05");
});

import {splitViewport,splitScrollPlan,wheelPixels} from "../ui/splits-model.js";
test("smooth scrolling keeps the full list accessible and the final split outside it",()=>{
 const c=normalizeSplits({total:5});
 const plan=splitScrollPlan(20,0,c);
 assert.equal(plan.slots,4);assert.equal(plan.pinned,19);assert.equal(plan.maxStart,15);
 assert.deepEqual(plan.rows,Array.from({length:19},(_,i)=>i));
 assert.equal(splitScrollPlan(20,8,c).start,6);
 const unlocked=splitScrollPlan(20,0,{...c,lockLast:false});
 assert.equal(unlocked.pinned,19);assert.equal(unlocked.slots,4);
 assert.deepEqual(splitScrollPlan(3,0,c).rows,[0,1,null,null]);
 assert.equal(splitScrollPlan(20,0,{...c,alwaysLast:false}).pinned,null);
 assert.equal(splitViewport(20,0,c,5,999).start,15);
});
test("wheel deltas preserve fractional pixels, lines and pages",()=>{
 assert.equal(wheelPixels(15.25,0,32,128),15.25);
 assert.equal(wheelPixels(3,1,32,128),96);
 assert.equal(wheelPixels(-1,2,32,128),-128);
});
