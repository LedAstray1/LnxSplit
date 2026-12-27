import test from "node:test";
import assert from "node:assert/strict";
import {splitName,sectionsFor,projectSubsplits,sectionTimes} from "../ui/subsplits-model.js";
import {normalizeSplits,columnValue,splitsSchema} from "../ui/splits-model.js";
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


import {subsplitScrollPlan,projectedAnchorIndex,advanceBrowsePosition} from "../ui/subsplits-model.js";
test("contextual scrolling expands only the browsed section and restores the first group at the beginning",()=>{
 const c=normalizeSplits({total:8,fillBlank:false},{},"subsplits");
 const auto=subsplitScrollPlan(rows,2,c,8);
 const oldEntry=auto.rows.find(e=>e?.collapsed&&e.name==="Intro");
 assert.ok(oldEntry);
 const browsing=subsplitScrollPlan(rows,2,c,8,0);
 assert.ok(browsing.rows.some(e=>e?.name==="Calibration"));
 assert.ok(!browsing.rows.some(e=>e?.name==="Buttons"));
 assert.deepEqual(browsing.rows.filter(e=>e?.kind==="header").map(e=>e.name),["Intro"]);
 assert.equal(browsing.pinned.i,5);
 assert.equal(browsing.rows[projectedAnchorIndex(browsing.rows,oldEntry)].kind,"header");
 const oldHeader=browsing.rows.find(e=>e?.kind==="header");
 const next=subsplitScrollPlan(rows,2,c,8,2);
 assert.deepEqual(next.rows.filter(e=>e?.kind==="header").map(e=>e.name),["Team Building"]);
 assert.equal(next.rows[projectedAnchorIndex(next.rows,oldHeader)].name,"Intro");
 const withoutHeader=subsplitScrollPlan(rows,2,{...c,sectionHeader:false},8,0);
 assert.equal(withoutHeader.rows[projectedAnchorIndex(withoutHeader.rows,oldEntry)].name,"Calibration");
 const hidden=subsplitScrollPlan(rows,2,{...c,subMode:"hide"},8,0);
 assert.ok(!hidden.rows.some(e=>e?.name==="Calibration"));
 const only=subsplitScrollPlan(rows,2,{...c,onlyCurrent:true},8,0);
 assert.ok(only.rows.some(e=>e?.name==="Calibration"));
});
test("browse cursor preserves fractions and cannot jump over intermediate sections",()=>{
 const route=Array.from({length:5},(_,i)=>[{name:"-Room "+i},{name:"{Section "+i+"} Exit"}]).flat();
 assert.equal(advanceBrowsePosition(route,0,16,32),0.5);
 assert.equal(advanceBrowsePosition(route,0,1000,32),2);
 assert.equal(advanceBrowsePosition(route,2,1000,32),4);
 assert.equal(advanceBrowsePosition(route,4,-1000,32),3);
 assert.equal(advanceBrowsePosition(route,1,-1000,32),0);
 assert.equal(advanceBrowsePosition(route,9,1000,32),9);
 const c=normalizeSplits({total:4,fillBlank:false},{},"subsplits");
 const p=subsplitScrollPlan(route,0,c,4,4.5);
 assert.deepEqual(p.rows.filter(e=>e?.kind==="header").map(e=>e.name),["Section 2"]);
 assert.equal(p.scrollPosition%1,0.5);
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
