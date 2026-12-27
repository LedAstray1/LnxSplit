import test from "node:test";
import assert from "node:assert/strict";
import {runPrediction,runPredictionSettings,runPredictionSchema,runPredictionHeight,predictionLabel,legacyRunPredictionFromValues} from "../ui/run-prediction-model.js";
import {normalizeLayout,componentLabel,componentMenuLabel,COMPONENT_GROUPS} from "../ui/layout-model.js";
import {layoutSettingsTabs,createLayoutEditSession} from "../ui/layout-edit-session.js";
import {PreviewEngine} from "../ui/preview-engine.js";
import {fieldEnabled,fieldVisible} from "../ui/timer-model.js";
test("every comparison name uses the required dynamic component label",()=>{
 const names={"Personal Best":"Current Pace","Best Segments":"Best Possible Time","Average Segments":"Predicted Time","Worst Segments":"Worst Possible Time","Best Split Times":"Current Pace (Best Split Times)","Median":"Current Pace (Median)","Median Segments":"Current Pace (Median Segments)","Balanced PB":"Current Pace (Balanced PB)","Custom goal":"Current Pace (Custom goal)"};
 for(const [name,label] of Object.entries(names)){
  assert.equal(predictionLabel(name,"Personal Best"),label);
  assert.equal(predictionLabel("current",name),label);
  const c={kind:"runPrediction",settings:{comparison:"current"}};
  assert.equal(componentLabel(c,name),label);
  assert.equal(layoutSettingsTabs([c],name)[1].label,label);
 }
 assert.equal(componentMenuLabel("runPrediction"),"Run Prediction");
 assert.equal(predictionLabel("current"),"Current Pace");
});
test("prediction uses the remaining comparison time and live losses, then actual finish",()=>{
 let now=0;const e=new PreviewEngine(()=>now);
 e.newRun("Game","Category",["A","B","C"]);
 [20,45,70].forEach((target,i)=>Object.assign(e.rows[i],{target,best:[18,21,23][i]}));
 const get=(raw={})=>runPrediction(e.state(),runPredictionSettings(raw));
 assert.equal(get().text,"1:10");assert.equal(get({comparison:"Best Segments"}).text,"1:02");
 e.action("split");now=17;e.action("split");
 assert.equal(get().value,67);
 now=40;assert.equal(get().value,67);
 now=43;assert.equal(get().value,68);
 assert.equal(get({comparison:"Best Segments"}).value,66);
 e.compare("Best Segments");
 assert.equal(get().label,"Best Possible Time");assert.equal(get().value,66);
 e.action("split");now=65;e.action("split");
 assert.equal(get().value,65);assert.equal(get({comparison:"Personal Best"}).value,65);
 e.action("discard");assert.equal(get().label,"Best Possible Time");assert.equal(get().value,62);
});
test("prediction uses game time, tolerates missing splits and never invents a missing final comparison",()=>{
 const row=(actual,comparison)=>({times:{gameTime:{actual,comparisons:{PB:{split:comparison}}},realTime:{actual:1000,comparisons:{PB:{split:1500}}}}});
 const v={phase:"Running",method:"GameTime",comparison:"PB",index:2,time:45,rows:[row(15,20),row(null,null),row(null,60)]};
 assert.equal(runPrediction(v,runPredictionSettings()).value,55);
 assert.equal(runPrediction({...v,time:58},runPredictionSettings()).value,58);
 assert.equal(runPrediction(v,runPredictionSettings({comparison:"Missing"})).text,"—");
 assert.equal(runPrediction({...v,phase:"Ended",time:72,rows:[row(15,20),row(null,null),row(72,60)]},runPredictionSettings({comparison:"Missing"})).value,72);
 assert.equal(runPrediction({...v,index:0,time:null},runPredictionSettings()).text,"—");
});
test("schema matches the requested background, comparison, two-row and independent text/time colors",()=>{
 const fields=runPredictionSchema(["Average Segments","Worst Segments"]).flatMap(g=>g.fields),by=k=>fields.find(f=>f.key===k);
 assert.equal(by("method"),undefined);assert.equal(by("type"),undefined);
 assert.ok(by("comparison").options.some(([k])=>k==="Average Segments"));
 assert.ok(by("comparison").options.some(([k])=>k==="Worst Segments"));
 assert.equal(fieldVisible(by("backgroundColor2"),runPredictionSettings({backgroundMode:"horizontal"})),true);
 assert.equal(fieldEnabled(by("textColor"),runPredictionSettings({overrideTextColor:true})),true);
 assert.equal(fieldEnabled(by("timeColor"),runPredictionSettings({overrideTextColor:true})),false);
 assert.equal(runPredictionHeight(runPredictionSettings({twoRows:true})),48);
 assert.equal(runPrediction({phase:"NotRunning",method:"RealTime",comparison:"Personal Best",rows:[{target:83.629}]},runPredictionSettings({accuracy:"3"})).text,"1:23.629");
});
test("run prediction is repeatable, optional and supports preview/legacy import",()=>{
 assert.ok(COMPONENT_GROUPS.find(([name])=>name==="Information")[1].includes("runPrediction"));
 assert.ok(!normalizeLayout().components.some(c=>c.kind==="runPrediction"));
 const l=normalizeLayout({components:[{kind:"unsupported",legacyPath:"Components\\LiveSplit.RunPrediction.dll"},{kind:"runPrediction",settings:{comparison:"Average Segments",twoRows:true}}]});
 assert.equal(l.components[0].kind,"runPrediction");
 assert.equal(componentLabel(l.components[0],"Personal Best"),"Current Pace");
 assert.equal(componentLabel(l.components[1],"Personal Best"),"Predicted Time");
 assert.deepEqual(normalizeLayout(JSON.parse(JSON.stringify(l))),l);
 let displayed;const edit=createLayoutEditSession(l,(layout,persist)=>{displayed={layout,persist};});
 edit.preview([{kind:"runPrediction",settings:{comparison:"Worst Segments"}}]);
 assert.equal(componentLabel(displayed.layout.components[0]),"Worst Possible Time");assert.equal(displayed.persist,false);
 edit.finish();assert.equal(displayed.layout,l);
 assert.deepEqual(legacyRunPredictionFromValues({BackgroundColor:"FF112233",BackgroundGradient:"Vertical",Comparison:"Average Segments",Display2Rows:"True",OverrideTextColor:"True",TextColor:"FFABCDE0",OverrideTimeColor:"True",TimeColor:"FF001122",Accuracy:"Hundredths"}),{
  backgroundMode:"vertical",backgroundColor:"#112233FF",comparison:"Average Segments",twoRows:true,overrideTextColor:true,textColor:"#ABCDE0FF",overrideTimeColor:true,timeColor:"#001122FF",accuracy:"2"
 });
});
