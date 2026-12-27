import test from "node:test";
import assert from "node:assert/strict";
import {timerParts,timerSettings,timerSchema,fieldEnabled,fieldVisible,selectedMethod,segmentComparison,segmentComparisonText,comparisonDisplayLabel,timerClockColor,legacySettingsFromValues} from "../ui/timer-model.js";
import {normalizeLayout,visibleComponents,COMPONENT_GROUPS} from "../ui/layout-model.js";
import {PreviewEngine} from "../ui/preview-engine.js";
test("all requested timer precision and padding patterns",()=>{
 assert.deepEqual(timerParts(1.2349,"compact","3"),["1",".234"]);
 assert.deepEqual(timerParts(1.2349,"seconds","0"),["01",""]);
 assert.deepEqual(timerParts(1.2349,"minutes2","1"),["00:01",".2"]);
 assert.deepEqual(timerParts(-1.2349,"hours2","2"),["−00:00:01",".23"]);
 assert.deepEqual(timerParts(3600.1239,"compact","3"),["1:00:00",".123"]);
 assert.deepEqual(timerParts(null),["—",""]);
});
test("independent and validated component settings persist",()=>{
 const layout=normalizeLayout({components:[{kind:"timer",settings:{method:"GameTime",height:45,other:"preserved"}},{kind:"detailed",settings:{height:220,segmentSize:999,comparison1:"Custom",displayIcon:true}}]});
 assert.deepEqual(normalizeLayout(JSON.parse(JSON.stringify(layout))),layout);
 assert.equal(layout.components[0].settings.height,45);assert.equal(layout.components[0].settings.other,"preserved");
 assert.equal(layout.components[1].settings.segmentSize,75);assert.equal(layout.components[1].settings.comparison1,"Custom");
 assert.deepEqual(visibleComponents(layout,true).map(c=>c.kind),["timer","detailed"]);
 assert.deepEqual(COMPONENT_GROUPS[0],["Timer",["detailed","timer"]]);
});
test("method selection, comparison names, and dependent fields",()=>{
 assert.equal(selectedMethod({method:"RealTime"},{method:"GameTime"}),"GameTime");
 assert.deepEqual(segmentComparison({comparisons:{"Best Segments":4.3}},"Best Segments","Personal Best"),{name:"Best Segments",time:4.3});
 const cfg=timerSettings("detailed",{hideSecond:true,showName:false});
 const fields=timerSchema("detailed").flatMap(g=>g.fields);
 assert.equal(fieldEnabled(fields.find(f=>f.key==="comparison2"),cfg),false);
 assert.equal(fieldEnabled(fields.find(f=>f.key==="nameFont"),cfg),false);
 assert.equal(fieldVisible(fields.find(f=>f.key==="backgroundColor2"),{backgroundMode:"vertical"}),true);
});
test("old detailed timer migrates; known LSL fields are translated",()=>{
 const layout=normalizeLayout({components:[{kind:"unsupported",legacyPath:"Components\\LiveSplit.DetailedTimer.dll",legacyXml:"<Component/>"}]});
 assert.equal(layout.components[0].kind,"detailed");
 const values=legacySettingsFromValues("detailed",{TimerHeight:"88",TimerColor:"FFA23456",TimingMethod:"Game Time",HideComparison2:"True",TimerFormat:"00:01",SegmentTimerAccuracy:".234",ShowSplitName:"True"});
 assert.deepEqual(values,{method:"GameTime",height:88,timerColor:"#A23456FF",format:"minutes2",hideSecond:true,segmentDigits:"3",showName:true});
});
test("preview segment clock follows splits, comparison times are segment times",()=>{
 let t=0;const engine=new PreviewEngine(()=>t);engine.newRun("G","C",["A","B"]);
 engine.rows[0].target=4;engine.rows[1].target=11;engine.rows[1].best=6;
 engine.action("split");t=5;engine.action("split");t=8;
 const d=engine.state().timerDetails.realTime;
 assert.equal(d.time,8);assert.equal(d.segmentTime,3);assert.equal(d.comparisons["Personal Best"],7);assert.equal(d.comparisons["Best Segments"],6);
});

test("comparison labels shorten without changing full comparison IDs",()=>{
 const labels={"Personal Best":"PB","Best Segments":"Best","Average Segments":"Average"};
 assert.equal(comparisonDisplayLabel("Personal Best",labels),"PB:");
 assert.equal(comparisonDisplayLabel("Best Segments",labels),"Best:");
 assert.equal(comparisonDisplayLabel("World Record"),"WR:");
 assert.equal(comparisonDisplayLabel("Average Segments",labels),"Average:");
 assert.equal(comparisonDisplayLabel("My comparison",labels),"My comparison:");
 assert.deepEqual(segmentComparison({comparisons:{"Personal Best":83.63}},"current","Personal Best"),{name:"Personal Best",time:83.63});
});
test("clock colors use layout variables and honor explicit overrides",()=>{
 const cfg=timerSettings("detailed");
 assert.equal(timerClockColor(cfg,"ahead","Running"),"var(--ahead)");
 assert.equal(timerClockColor(cfg,"behind","Running"),"var(--behind)");
 assert.equal(timerClockColor(cfg,"neutral","NotRunning"),"var(--notRunning)");
 assert.equal(timerClockColor(cfg,"ahead","Paused"),"var(--paused)");
 assert.equal(timerClockColor({...cfg,overrideColor:true,timerColor:"#123456"},"behind","Running"),"#123456");
});
test("clock changes ahead/behind within one segment and respects the main comparison",()=>{
 let t=0;const e=new PreviewEngine(()=>t);e.newRun("G","C",["A","B"]);
 e.rows[0].target=10;e.rows[0].best=5;e.rows[1].target=20;e.rows[1].best=12;
 assert.equal(e.state().timerDetails.realTime.pace,"neutral");
 e.action("split");t=7;assert.equal(e.state().timerDetails.realTime.pace,"ahead");
 assert.equal(e.compare("Best Segments").timerDetails.realTime.pace,"behind");
 assert.equal(e.compare("Personal Best").timerDetails.realTime.pace,"ahead");
 t=11;assert.equal(e.state().timerDetails.realTime.pace,"behind");
 assert.equal(e.state().index,0);
 e.action("split");assert.equal(e.state().timerDetails.realTime.pace,"ahead");
 t=21;assert.equal(e.state().timerDetails.realTime.pace,"behind");
 e.action("pause");assert.equal(e.state().timerDetails.realTime.pace,"paused");
});

import {splitsSchema,normalizeSplits} from "../ui/splits-model.js";
test("all fill controls form one row and show only the required color swatches",()=>{
 for(const groups of [timerSchema("timer"),timerSchema("detailed"),splitsSchema(),splitsSchema([],{},"subsplits")]){
  for(const group of groups){
   const names=new Set(group.fields.map(f=>f.inlineGroup).filter(Boolean));
   for(const name of names){
    const fields=group.fields.filter(f=>f.inlineGroup===name);
    if(!fields.some(f=>f.kind==="color"))continue;
    assert.deepEqual(fields.map(f=>f.kind),["color","color","select"]);
    assert.equal(group.fields.indexOf(fields[2])-group.fields.indexOf(fields[0]),2);
    const [first,second,mode]=fields;
    for(const [key] of mode.options){
     const values={[mode.key]:key};
     assert.equal(fieldVisible(first,values),key!=="transparent");
     assert.equal(fieldVisible(second,values),["vertical","horizontal","alternating"].includes(key));
     assert.equal(fieldVisible(mode,values),true);
    }
   }
  }
 }
 const cfg=normalizeSplits({backgroundMode:"transparent",backgroundColor:"#123456",backgroundColor2:"#abcdef"});
 assert.equal(cfg.backgroundColor,"#123456");
 assert.equal(cfg.backgroundColor2,"#abcdef");
 assert.deepEqual(timerParts(35,"minutes","0"),["0:35",""]);
 assert.deepEqual(timerParts(35,"compact","2"),["35",".00"]);
});

test("main and segment timer format and fraction selectors share one row",()=>{
 for(const kind of ["timer","detailed"]){
  const groups=timerSchema(kind);
  const pairs=groups.map(group=>group.fields.filter(f=>f.inlineGroup==="Timer Format")).filter(fields=>fields.length);
  assert.equal(pairs.length,kind==="timer"?1:2);
  assert.deepEqual(pairs[0].map(f=>f.key),["format","digits"]);
  if(kind==="detailed")assert.deepEqual(pairs[1].map(f=>f.key),["segmentFormat","segmentDigits"]);
  for(const pair of pairs){assert.deepEqual(pair.map(f=>f.kind),["select","select"]);assert.equal(pair[0].options[0][0],"compact");assert.equal(pair[1].options[2][0],"2");}
 }
 const cfg=timerSettings("detailed",{format:"hours2",digits:"3",segmentFormat:"seconds",segmentDigits:"0"});
 assert.deepEqual(timerParts(12.345,cfg.format,cfg.digits),["00:00:12",".345"]);
 assert.deepEqual(timerParts(4.32,cfg.segmentFormat,cfg.segmentDigits),["04",""]);
});


test("Detailed Timer segment comparisons omit zero minutes but keep full minutes and selected accuracy",()=>{
 assert.equal(segmentComparisonText(5.123,"Running","3"),"5.123");
 assert.equal(segmentComparisonText(35.12,"Running","2"),"35.12");
 assert.equal(segmentComparisonText(59.99,"Running","0"),"59");
 assert.equal(segmentComparisonText(60,"Running","2"),"1:00.00");
 assert.equal(segmentComparisonText(3600,"Running","0"),"1:00:00");
 assert.equal(segmentComparisonText(null,"Running","2"),"—");
 assert.equal(segmentComparisonText(35.12,"NotRunning","2"),"");
 assert.equal(timerParts(35,"minutes","0").join(""),"0:35");
});
