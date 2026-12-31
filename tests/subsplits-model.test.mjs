import test from "node:test";
import assert from "node:assert/strict";
import {splitName,sectionsFor,projectSubsplits,sectionTimes} from "../ui/subsplits-model.js";
import {normalizeSplits,columnValue,splitsSchema,splitWheelSteps} from "../ui/splits-model.js";
import {normalizeLayout,COMPONENT_GROUPS} from "../ui/layout-model.js";
import {PreviewEngine} from "../ui/preview-engine.js";
const rows=["-Calibration","{Intro} Lobby","-Doors","-Buttons","{Team Building} Laser","Finish"].map(name=>({name}));
const c=normalizeSplits({total:12,fillBlank:false},{},"subsplits");
test("section names support ordinary ending and explicit dash/brace syntax",()=>{
 assert.deepEqual(splitName("-{Intro} Lobby"),{name:"Lobby",section:"Intro",sub:true});
 assert.deepEqual(sectionsFor(rows).map(({start,end,name})=>[start,end,name]),[[0,1,"Intro"],[2,4,"Team Building"],[5,5,"Finish"]]);
 assert.deepEqual(sectionsFor([{name:"-A"},{name:"-B"}]).map(g=>[g.start,g.end]),[[0,1]]);
});
test("contextual expands active section, collapses others and pins actual last split",()=>{
 const view=projectSubsplits(rows,2,"Running",c);
 assert.deepEqual(view.rows.map(e=>[e.kind,e.name]),[["split","Intro"],["header","Team Building"],["split","Doors"],["split","Buttons"],["split","Laser"]]);
 assert.equal(view.pinned.i,5);
 const hidden=projectSubsplits(rows,2,"Running",{...c,subMode:"hide"});
 assert.deepEqual(hidden.rows.map(e=>e.name),["Intro","Team Building"]);
 assert.equal(hidden.rows[1].activeIndex,2);
 const all=projectSubsplits(rows,2,"Running",{...c,subMode:"show",sectionHeader:false});
 assert.deepEqual(all.rows.map(e=>e.name),["Calibration","Lobby","Doors","Buttons","Laser"]);
});
test("only current section and minimum prior sections respect last pin",()=>{
 const current=projectSubsplits(rows,2,"Running",{...c,onlyCurrent:true});
 assert.deepEqual(current.rows.map(e=>e.name),["Team Building","Doors","Buttons","Laser"]);
 assert.equal(current.pinned.i,5);
 const prior=projectSubsplits(rows,2,"Running",{...c,onlyCurrent:true,minSectionsBefore:1});
 assert.equal(prior.rows[0].name,"Intro");
});
test("section header target, live duration and completed duration use selected method",()=>{
 let now=0;const p=new PreviewEngine(()=>now);
 p.newRun("G","C",rows.map(r=>r.name));p.rows.forEach((r,i)=>{r.target=(i+1)*10;r.best=8;});
 p.action("split");now=9;p.action("split");now=18;p.action("split");now=25;
 const v=p.state(),g=sectionsFor(v.rows)[1];
 assert.deepEqual(sectionTimes(v,g,c),{total:30,live:7,active:true,overrun:null});
 assert.deepEqual(sectionTimes(v,sectionsFor(v.rows)[0],c),{total:18,live:null,active:false,overrun:null});
 const column={type:"segment",comparison:"current",method:"current"};
 assert.equal(columnValue(v,1,column,0).value,18);
 assert.equal(columnValue(v,4,column,2).value,30);
});
test("component instances use common and independent settings and legacy kind migration",()=>{
 assert.ok(COMPONENT_GROUPS.find(([n])=>n==="List")[1].includes("subsplits"));
 const layout=normalizeLayout({components:[{kind:"splits"},{kind:"subsplits",settings:{subMode:"hide",sectionComparison:"Custom"}},{kind:"splits",legacyPath:"Components/LiveSplit.Subsplits.dll"}]});
 assert.equal(layout.components[0].settings.subMode,undefined);
 assert.equal(layout.components[1].settings.subMode,"hide");
 assert.equal(layout.components[1].settings.sectionComparison,"Custom");
 assert.equal(layout.components[2].kind,"subsplits");
 assert.ok(splitsSchema([],{},"subsplits").some(g=>g.label==="Columns"));
});

import {reserveBlankIcon} from "../ui/subsplits-model.js";
test("Subsplits defaults to eight rows independently of ordinary Splits",()=>{
 assert.equal(normalizeSplits({},{},"subsplits").total,8);
 assert.equal(normalizeSplits().total,10);
 assert.equal(normalizeSplits({total:16},{},"subsplits").total,16);
});
test("scrolling projected sections retains final split and indentation only for expanded subsplits",()=>{
 const route=Array.from({length:12},(_,i)=>[{name:"-Room "+i},{name:"{Section "+i+"} Exit"}]).flat();
 const c=normalizeSplits({total:8,fillBlank:false},{},"subsplits");
 const initial=projectSubsplits(route,0,"Running",c);
 assert.equal(initial.start,0);assert.ok(initial.maxStart>0);
 const expanded=initial.rows.find(e=>e?.kind==="split"&&e.name==="Room 0");
 const collapsed=initial.rows.find(e=>e?.collapsed);
 assert.equal(expanded.indent,true);assert.equal(reserveBlankIcon(expanded,c),true);
 assert.equal(collapsed.indent,false);assert.equal(reserveBlankIcon(collapsed,c),false);
 const end=projectSubsplits(route,0,"Running",c,8,100);
 assert.equal(end.start,end.maxStart);assert.equal(initial.pinned.i,route.length-1);
 assert.equal(end.pinned.i,initial.pinned.i);
 assert.ok(end.rows.every(e=>e?.indent===false));
});


import {subsplitScrollPlan,projectedAnchorIndex,advanceBrowsePosition,browseScrollStart} from "../ui/subsplits-model.js";
test("contextual scrolling expands only the browsed section and restores the first group at the beginning",()=>{
 const c=normalizeSplits({total:8,fillBlank:false},{},"subsplits");
 const auto=subsplitScrollPlan(rows,2,c,8);
 const oldEntry=auto.rows.find(e=>e?.collapsed&&e.name==="Intro");
 assert.ok(oldEntry);
 const browsing=subsplitScrollPlan(rows,2,c,8,0);
 assert.ok(browsing.rows.some(e=>e?.name==="Calibration"));
 assert.ok(!browsing.rows.some(e=>e?.name==="Buttons"));
 assert.equal(browsing.pinnedHeader.name,"Intro");
 assert.ok(!browsing.rows.some(e=>e?.kind==="header"));
 assert.equal(browsing.slots,auto.slots-1);
 assert.equal(browsing.pinned.i,5);
 assert.equal(browsing.rows[projectedAnchorIndex(browsing.rows,oldEntry)].name,"Calibration");
 const oldHeader=browsing.pinnedHeader;
 const next=subsplitScrollPlan(rows,2,c,8,2);
 assert.equal(next.pinnedHeader.name,"Team Building");
 assert.ok(!next.rows.some(e=>e?.kind==="header"));
 assert.equal(next.rows[projectedAnchorIndex(next.rows,oldHeader)].name,"Intro");
 const withoutHeader=subsplitScrollPlan(rows,2,{...c,sectionHeader:false},8,0);
 assert.equal(withoutHeader.rows[projectedAnchorIndex(withoutHeader.rows,oldEntry)].name,"Calibration");
 const hidden=subsplitScrollPlan(rows,2,{...c,subMode:"hide"},8,0);
 assert.ok(!hidden.rows.some(e=>e?.name==="Calibration"));
 const only=subsplitScrollPlan(rows,2,{...c,onlyCurrent:true},8,0);
 assert.ok(only.rows.some(e=>e?.name==="Calibration"));
});
test("wheel input accumulates small deltas and advances at most one split",()=>{
 const route=Array.from({length:5},(_,i)=>[{name:"-Room "+i},{name:"{Section "+i+"} Exit"}]).flat();
 const first=splitWheelSteps(8,32);
 assert.deepEqual(first,{steps:0,remainder:0.25});
 assert.deepEqual(splitWheelSteps(24,32,first.remainder),{steps:1,remainder:0});
 assert.deepEqual(splitWheelSteps(240,32),{steps:1,remainder:0});
 assert.deepEqual(splitWheelSteps(-240,32),{steps:-1,remainder:0});
 assert.deepEqual(splitWheelSteps(-32,32,0.75),{steps:-1,remainder:0});
 assert.deepEqual(splitWheelSteps(-8,32,0.75),{steps:0,remainder:-0.25});
 assert.equal(advanceBrowsePosition(route,0,1),1);
 assert.equal(advanceBrowsePosition(route,0,20),1);
 assert.equal(advanceBrowsePosition(route,1,20),2);
 assert.equal(advanceBrowsePosition(route,2,-20),1);
 assert.equal(advanceBrowsePosition(route,4,-20),3);
 assert.equal(advanceBrowsePosition(route,1,-20),0);
 assert.equal(advanceBrowsePosition(route,9,20),9);
 const c=normalizeSplits({total:4,fillBlank:false},{}, "subsplits");
 const p=subsplitScrollPlan(route,0,c,4,4);
 assert.equal(p.pinnedHeader.name,"Section 2");
 assert.ok(Number.isInteger(p.start));
});
test("section overrun appears only after the full comparison duration is exceeded",()=>{
 let now=0;const p=new PreviewEngine(()=>now);
 p.newRun("G","C",rows.map(r=>r.name));p.rows.forEach((r,i)=>{r.target=(i+1)*10;r.best=8;});
 p.action("split");now=12;p.action("split");now=24;p.action("split");
 const group=sectionsFor(p.state().rows)[1];
 // Four seconds behind overall, but not yet behind on the second section.
 now=50;assert.equal(sectionTimes(p.state(),group,c).overrun,null);
 now=56.5;assert.equal(sectionTimes(p.state(),group,c).overrun,2.5);
 p.action("split");now=57;p.action("split");now=59;p.action("split");
 assert.equal(sectionTimes(p.state(),group,c).overrun,5);
});
test("Thin Separators are off for new Subsplits without changing Splits or saved choices",()=>{
 assert.equal(normalizeSplits({},{},"subsplits").thinSeparators,false);
 assert.equal(normalizeSplits().thinSeparators,true);
 assert.equal(normalizeSplits({thinSeparators:true},{},"subsplits").thinSeparators,true);
});

import {detailedTimerAnnotations} from "../ui/subsplits-model.js";
test("detailed timer annotations use visible split names and disappear on idle/reset",()=>{
 const settings={showName:true};
 for(const [raw,expected] of [["-Calibration","Calibration"],["{Intro} Lobby 1","Lobby 1"],["-{Team Building} - Laser Crusher","Laser Crusher"],["{} Finish","Finish"],["Map - Exit","Map - Exit"],["{Chapter}","Chapter"]]){
  const v={phase:"Running",timerDetails:{segmentName:raw}};
  assert.deepEqual(detailedTimerAnnotations(v,settings),{active:true,name:expected,showName:true});
  for(const phase of ["Paused","Ended"])assert.equal(detailedTimerAnnotations({...v,phase},settings).name,expected);
  assert.deepEqual(detailedTimerAnnotations({...v,phase:"NotRunning"},settings),{active:false,name:"",showName:false});
  assert.deepEqual(detailedTimerAnnotations(v,{showName:false}),{active:true,name:"",showName:false});
 }
});
test("starting the first split does not shift the contextual list or its pinned final row",()=>{
 const c=normalizeSplits({total:5,fillBlank:true},{},"subsplits");
 const idle=subsplitScrollPlan(rows,null,c,5),running=subsplitScrollPlan(rows,0,c,5);
 assert.deepEqual(idle.rows,running.rows);
 assert.equal(idle.start,running.start);assert.equal(running.slots,4);assert.equal(running.pinned.i,5);
});

test("scrolling leaves a slot above the focused subsplit for the sticky section header",()=>{
 const route=[...Array.from({length:8},(_,i)=>"-Room "+i),"{Long Section} Exit","Finish"].map(name=>({name}));
 const settings=normalizeSplits({total:4,upcoming:3,alwaysLast:false},{},"subsplits");
 const running=subsplitScrollPlan(route,3,settings);
 const activeRow=running.rows.findIndex(e=>e?.kind==="split"&&e.i===3);
 assert.equal(running.rows[0].kind,"header");
 assert.equal(running.start,activeRow-1);

 const browsing=subsplitScrollPlan(route,3,settings,4,3);
 assert.equal(browsing.start,activeRow-2);
 assert.equal(subsplitScrollPlan(route,3,settings,1).start,activeRow);
 const noHeader=subsplitScrollPlan(route,3,{...settings,sectionHeader:false});
 assert.equal(noHeader.rows[noHeader.start].i,3);
});

test("contextual browsing advances one visible row as preceding summaries scroll away",()=>{
 const route=[...Array.from({length:8},(_,i)=>"-Room "+i),"{Long Section} Exit","Finish"].map(name=>({name}));
 const settings=normalizeSplits({total:5,upcoming:1,minSectionsBefore:1},{},"subsplits");
 const before=subsplitScrollPlan(route,0,settings,5,3);
 const after=subsplitScrollPlan(route,0,settings,5,4);
 assert.equal(after.start-before.start,1);
 assert.equal(browseScrollStart(after,before.rows[before.start],1),before.start+1);
 assert.equal(browseScrollStart(before,after.rows[after.start],-1),after.start-1);
});

test("a wheel step remaps the previous top row when the next section expands",()=>{
 const settings=normalizeSplits({total:4,upcoming:1},{}, "subsplits");
 const before=subsplitScrollPlan(rows,0,settings,4,1);
 const after=subsplitScrollPlan(rows,0,settings,4,2);
 assert.notEqual(after.focusGroupStart,before.focusGroupStart);
 const top=before.rows[before.start];
 const mapped=projectedAnchorIndex(after.rows,top);
 assert.ok(mapped>=0);
 const start=browseScrollStart(after,top,1);
 assert.ok(start>=mapped&&start<=mapped+1);
});

test("the first upward wheel step moves away from a clamped bottom position",()=>{
 const route=[...Array.from({length:8},(_,i)=>"-Room "+i),"{Long Section} Exit","Finish"].map(name=>({name}));
 const settings=normalizeSplits({total:5,upcoming:3},{},"subsplits");
 const bottom=subsplitScrollPlan(route,0,settings,5,8);
 const upward=subsplitScrollPlan(route,0,settings,5,7);
 assert.equal(bottom.start,bottom.maxStart);
 assert.equal(upward.start,bottom.start);
 assert.equal(browseScrollStart(upward,bottom.rows[bottom.start],-1),bottom.start-1);
});

test("browsing in either direction keeps the expanded section near the middle",()=>{
 const route=Array.from({length:10},(_,section)=>[
  ...Array.from({length:6},(_,split)=>({name:`-Room ${section}.${split}`})),
  {name:`{Section ${section}} Exit`},
 ]).flat();
 const settings=normalizeSplits({total:5,upcoming:3,minSectionsBefore:2},{}, "subsplits");
 const positions=Array.from({length:route.length},(_,i)=>i);
 let plan=subsplitScrollPlan(route,0,settings);
 let top=plan.rows[plan.start];

 for(const [direction,order] of [[1,positions],[-1,positions.slice().reverse()]]){
  for(const position of order){
   plan=subsplitScrollPlan(route,0,settings,5,position);
   const start=browseScrollStart(plan,top,direction);
   const visible=plan.rows.slice(start,start+plan.slots);
   const focus=position===plan.pinned?.i?position-1:position;
   const offset=visible.findIndex(entry=>entry?.kind==="split"&&!entry.collapsed&&entry.i===focus);
   assert.equal(plan.pinnedHeader.group.start,Math.floor(position/7)*7);
   assert.ok(offset>=0&&offset<plan.slots,`subsplit ${position} at row ${offset} (direction ${direction})`);
   top=plan.rows[start];
  }
 }
});
