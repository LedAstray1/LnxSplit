import test from "node:test";
import assert from "node:assert/strict";
import {possibleTimeSave,possibleTimeSaveSchema,possibleTimeSaveSettings,possibleTimeSaveHeight,legacyPossibleTimeSaveFromValues} from "../ui/possible-time-save-model.js";
import {normalizeLayout,COMPONENT_GROUPS,componentLabel,appendComponent} from "../ui/layout-model.js";
import {PreviewEngine} from "../ui/preview-engine.js";
import {fieldEnabled,fieldVisible} from "../ui/timer-model.js";
import {createLayoutEditSession} from "../ui/layout-edit-session.js";

test("per-segment savings and remaining savings decrease as a run progresses",()=>{
 let now=0;const e=new PreviewEngine(()=>now);
 e.newRun("Game","Category",["A","B","C"]);
 [20,45,70].forEach((target,i)=>Object.assign(e.rows[i],{target,best:[18,21,23][i]}));
 const get=(raw={})=>possibleTimeSave(e.state(),possibleTimeSaveSettings(raw));
 assert.equal(get().text,"");assert.equal(get({showTotal:true}).text,"");
 assert.equal(get().value,2);assert.equal(get({showTotal:true}).value,8);
 e.action("split");now=19;assert.equal(get().text,"1.00");assert.equal(get({showTotal:true}).text,"7.00");
 now=20;e.action("split");assert.equal(get().text,"4.00");assert.equal(get({showTotal:true}).text,"6.00");
 now=43;assert.equal(get().text,"2.00");assert.equal(get({showTotal:true}).text,"4.00");
 e.action("pause");now=50;assert.equal(get().text,"2.00");
 e.action("pause");now=52;e.action("split");assert.equal(get().text,"2.00");
 now=85;e.action("split");assert.equal(get().text,"—");assert.equal(get({showTotal:true}).text,"0.00");
 e.action("discard");assert.equal(get({showTotal:true}).text,"");
});
test("comparison choice and active timing method are independent and saved golds cannot yield negative savings",()=>{
 const e=new PreviewEngine(()=>0);e.newRun("Game","Category",["A","B"]);
 Object.assign(e.rows[0],{target:20,best:17,gameTarget:15,gameBest:10});
 Object.assign(e.rows[1],{target:40,best:22,gameTarget:30,gameBest:12});
 const get=raw=>possibleTimeSave(e.state(),possibleTimeSaveSettings(raw));
 assert.equal(get({showTotal:true}).value,3);
 e.compare("Best Segments");assert.equal(get({showTotal:true}).value,0);
 e.action("GameTime");assert.equal(get({comparison:"Personal Best",showTotal:true}).value,8);
 assert.equal(get({comparison:"Best Segments",showTotal:true}).value,0);
 assert.equal(get({comparison:"Missing"}).value,null);
 e.rows[0].gameBest=null;
 assert.equal(get({comparison:"Personal Best"}).value,null);
 assert.equal(get({comparison:"Personal Best",showTotal:true}).value,3);
});
test("missing comparisons and skipped preceding splits do not invent measurements",()=>{
 const row=(segment,best,actual)=>({times:{realTime:{actual,best,comparisons:{PB:{segment}}}}});
 const view={phase:"Running",index:1,method:"RealTime",comparison:"PB",time:35,timerDetails:{realTime:{segmentTime:35}},rows:[row(20,18,null),row(20,15,null),row(null,5,null)]};
 assert.equal(possibleTimeSave(view,possibleTimeSaveSettings({})).text,"5.00");
 assert.equal(possibleTimeSave({...view,index:2},possibleTimeSaveSettings({})).text,"—");
});
test("precision, one minute cutoff, background controls and separate text colors",()=>{
 const view={phase:"Running",index:0,time:0,method:"RealTime",comparison:"PB",rows:[{target:80.234,best:10}]};
 const get=raw=>possibleTimeSave(view,possibleTimeSaveSettings(raw));
 assert.equal(get({accuracy:"3"}).text,"1:10.234");
 assert.equal(get({dropDecimals:true,accuracy:"3"}).text,"1:10");
 assert.equal(get({}).text,"1:10.23");
 const by=k=>possibleTimeSaveSchema(["Custom"]).flatMap(g=>g.fields).find(f=>f.key===k);
 assert.ok(by("comparison").options.some(([k])=>k==="Custom"));
 assert.equal(fieldVisible(by("backgroundColor2"),possibleTimeSaveSettings({backgroundMode:"vertical"})),true);
 assert.equal(fieldEnabled(by("timeColor"),possibleTimeSaveSettings({overrideTextColor:true})),false);
 assert.equal(fieldEnabled(by("timeColor"),possibleTimeSaveSettings({overrideTimeColor:true})),true);
 assert.equal(possibleTimeSaveHeight(possibleTimeSaveSettings({twoRows:true})),48);
});
test("append leaves the previous order intact, including duplicate components; optional legacy component is editable",()=>{
 const old=[{kind:"title"},{kind:"timer"}];
 const added=appendComponent(old,"possibleTimeSave");
 assert.deepEqual(added.map(c=>c.kind),["title","timer","possibleTimeSave"]);
 assert.equal(old.length,2);assert.equal(appendComponent(added,"timer").at(-1).kind,"timer");
 assert.equal(appendComponent(Array(128).fill({kind:"timer"}),"delta").length,128);
 assert.ok(COMPONENT_GROUPS.find(([name])=>name==="Information")[1].includes("possibleTimeSave"));
 assert.ok(!normalizeLayout().components.some(c=>c.kind==="possibleTimeSave"));
 const l=normalizeLayout({components:[{kind:"unsupported",legacyPath:"Components\\LiveSplit.PossibleTimeSave.dll"},{kind:"possibleTimeSave",settings:{showTotal:true}}]});
 assert.equal(componentLabel(l.components[0]),"Possible Time Save");assert.equal(l.components[0].settings.showTotal,false);
 assert.deepEqual(normalizeLayout(JSON.parse(JSON.stringify(l))),l);
 let displayed;const edit=createLayoutEditSession(l,(layout,persist)=>{displayed={layout,persist};});
 edit.preview([{kind:"possibleTimeSave",settings:{twoRows:true}}]);assert.equal(displayed.layout.components[0].settings.twoRows,true);
 edit.finish();assert.equal(displayed.layout,l);
 assert.deepEqual(legacyPossibleTimeSaveFromValues({BackgroundColor:"FF112233",BackgroundGradient:"Vertical",Comparison:"Current Comparison",Display2Rows:"True",ShowTotalPossibleTimeSave:"True",OverrideTextColor:"True",TextColor:"FFABCDEF",OverrideTimeColor:"True",TimeColor:"FF000000",DropDecimals:"False",Accuracy:"Hundredths"}),{
  backgroundColor:"#112233FF",backgroundMode:"vertical",comparison:"current",twoRows:true,showTotal:true,overrideTextColor:true,textColor:"#ABCDEFFF",overrideTimeColor:true,timeColor:"#000000FF",dropDecimals:false,accuracy:"2"
 });
});
