import test from "node:test";
import assert from "node:assert/strict";
import {comparisonTime,comparisonTimeSchema,comparisonTimeSettings,comparisonTimeHeight,legacyComparisonTimeFromValues} from "../ui/comparison-time-model.js";
import {normalizeLayout,componentLabel,COMPONENT_GROUPS,visibleComponents} from "../ui/layout-model.js";
import {PreviewEngine} from "../ui/preview-engine.js";
import {fieldEnabled,fieldVisible} from "../ui/timer-model.js";
import {layoutSettingsTabs,createLayoutEditSession} from "../ui/layout-edit-session.js";
import {runLayoutHeight} from "../ui/window-model.js";

function run(){
 const e=new PreviewEngine(()=>0);
 e.newRun("Game","Category",["A","B","C"]);
 [35.125,60.5,100.75].forEach((t,i)=>Object.assign(e.rows[i],{target:t,best:[30,20,29][i],gameTarget:[20,40,70][i],gameBest:[18,17,23][i]}));
 return e;
}
const cfg=raw=>comparisonTimeSettings(raw);
test("Final, Split and Segment Time choose the correct comparison row throughout attempts",()=>{
 const e=run();
 assert.equal(comparisonTime(e.state(),cfg()).text,"1:40");
 assert.equal(comparisonTime(e.state(),cfg({type:"split",accuracy:"3"})).text,"0:35.125");
 assert.equal(comparisonTime(e.state(),cfg({type:"segment",accuracy:"3"})).text,"0:35.125");
 e.action("split");e.action("split");
 assert.equal(comparisonTime(e.state(),cfg({type:"split",accuracy:"1"})).text,"1:00.5");
 assert.equal(comparisonTime(e.state(),cfg({type:"segment",accuracy:"3"})).text,"0:25.375");
 e.action("split");e.action("split");
 assert.equal(comparisonTime(e.state(),cfg({type:"segment",accuracy:"2"})).text,"0:40.25");
 e.action("discard");
 assert.equal(comparisonTime(e.state(),cfg({type:"split"})).text,"0:35");
});
test("follow current comparison and method or use independent explicit selections",()=>{
 const e=run();
 e.compare("Best Segments");e.action("GameTime");
 assert.equal(comparisonTime(e.state(),cfg()).text,"0:58");
 assert.equal(comparisonTime(e.state(),cfg()).label,"Best Segments");
 assert.equal(comparisonTime(e.state(),cfg({comparison:"Personal Best",method:"RealTime",accuracy:"2"})).text,"1:40.75");
 assert.equal(comparisonTime(e.state(),cfg({type:"segment",method:"RealTime"})).text,"0:30");
 const v=e.state();v.rows.at(-1).times.realTime.comparisons.Custom={split:42.2,segment:11};
 assert.equal(comparisonTime(v,cfg({comparison:"Custom",method:"RealTime",accuracy:"1"})).text,"0:42.2");
 assert.equal(comparisonTime(v,cfg({comparison:"Missing"})).text,"—");
 e.rows.at(-1).gameTarget=null;
 assert.equal(comparisonTime(e.state(),cfg({comparison:"Personal Best"})).text,"—");
 assert.equal(comparisonTime({...e.state(),rows:[]},cfg()).text,"—");
});
test("schema respects fill mode, color overrides and independent two-row sizing",()=>{
 const fields=comparisonTimeSchema(["Custom"]).flatMap(g=>g.fields),by=k=>fields.find(f=>f.key===k);
 assert.deepEqual(fields.filter(f=>f.inlineGroup).map(f=>f.key),["backgroundColor","backgroundColor2","backgroundMode"]);
 assert.equal(fieldVisible(by("backgroundColor"),cfg({backgroundMode:"transparent"})),false);
 assert.equal(fieldVisible(by("backgroundColor2"),cfg()),false);
 assert.equal(fieldVisible(by("backgroundColor2"),cfg({backgroundMode:"horizontal"})),true);
 assert.equal(fieldEnabled(by("textColor"),cfg()),false);
 assert.equal(fieldEnabled(by("timeColor"),cfg({overrideTimeColor:true})),true);
 assert.ok(by("comparison").options.some(([k])=>k==="Custom"));
 assert.equal(comparisonTimeHeight(cfg()),28);
 assert.equal(runLayoutHeight([{kind:"comparisonTime",height:comparisonTimeHeight(cfg({twoRows:true}))},{kind:"timer",height:72}]),120);
});
test("instances persist independently; previous default layout is unchanged; settings preview is transactional",()=>{
 assert.equal(normalizeLayout().components.some(c=>c.kind==="comparisonTime"),false);
 const entries=[{kind:"comparisonTime",settings:{comparison:"Custom",accuracy:"3",twoRows:true}},{kind:"comparisonTime",settings:{method:"GameTime",backgroundColor:"#fedcba"}}];
 const l=normalizeLayout({components:entries});
 assert.deepEqual(normalizeLayout(JSON.parse(JSON.stringify(l))),l);
 assert.equal(l.components[0].settings.method,"current");assert.equal(l.components[1].settings.comparison,"current");
 assert.equal(l.components[0].settings.comparison,"Custom");
 assert.equal(componentLabel(l.components[0]),"Comparison Time");
 assert.ok(COMPONENT_GROUPS.find(([k])=>k==="Information")[1].includes("comparisonTime"));
 assert.equal(layoutSettingsTabs(l.components)[1].label,"Comparison Time");
 assert.equal(visibleComponents(l,false)[0].kind,"timer");
 let displayed;const edit=createLayoutEditSession(l,(layout,persist)=>{displayed={layout,persist};});
 edit.preview([{...entries[0],settings:{type:"segment"}}]);
 assert.equal(displayed.layout.components[0].settings.type,"segment");
 assert.equal(displayed.persist,false);
 edit.finish();assert.equal(displayed.layout,l);
});
test("recognize legacy component and translate common settings",()=>{
 const l=normalizeLayout({components:[{kind:"unsupported",legacyPath:"Components\\LiveSplit.ComparisonTime.dll"}]});
 assert.equal(l.components[0].kind,"comparisonTime");
 assert.deepEqual(legacyComparisonTimeFromValues({BackgroundGradient:"Vertical",BackgroundColor:"FF123456",Comparison:"Personal Best",TimingMethod:"Game Time",Display2Rows:"True",OverrideTextColor:"True",TextColor:"FFEEEEEE",OverrideTimeColor:"True",TimeColor:"FF00FF00",Accuracy:"Hundredths",Type:"SegmentTime"}),{
  backgroundMode:"vertical",backgroundColor:"#123456FF",comparison:"Personal Best",method:"GameTime",twoRows:true,overrideTextColor:true,textColor:"#EEEEEEFF",overrideTimeColor:true,timeColor:"#00FF00FF",accuracy:"2",type:"segment"
 });
});
