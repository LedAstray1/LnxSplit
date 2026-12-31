import test from "node:test";
import assert from "node:assert/strict";
import {sumOfBestSchema,sumOfBestSettings,sumOfBestHeight,sumOfBest,fitSumOfBestLabel,legacySumOfBestFromValues} from "../ui/sum-of-best-model.js";
import {normalizeLayout,COMPONENT_GROUPS} from "../ui/layout-model.js";
import {createLayoutEditSession,layoutSettingsTabs} from "../ui/layout-edit-session.js";
import {fieldEnabled,fieldVisible} from "../ui/timer-model.js";
import {PreviewEngine} from "../ui/preview-engine.js";
test("Sum of Best uses active timing method, not chosen comparison, and displays before starting",()=>{
 const e=new PreviewEngine();
 e.newRun("Game","Category",["A","B"]);
 Object.assign(e.rows[0],{best:25.125,gameBest:10.125});
 Object.assign(e.rows[1],{best:40.25,gameBest:27.25});
 const settings=sumOfBestSettings({accuracy:"3"});
 assert.deepEqual(sumOfBest(e.state(),settings),{value:65.375,text:"1:05.375"});
 e.compare("Best Segments");
 assert.equal(sumOfBest(e.state(),settings).value,65.375);
 e.action("GameTime");
 assert.equal(sumOfBest(e.state(),settings).text,"0:37.375");
 e.rows[1].gameBest=null;
 assert.equal(sumOfBest(e.state(),settings).text,"—");
 assert.equal(sumOfBest({rows:[]},settings).value,null);
});
test("Sum of Best schema offers only requested controls and defaults to seconds",()=>{
 const fields=sumOfBestSchema().flatMap(g=>g.fields),by=k=>fields.find(f=>f.key===k);
 for(const key of ["comparison","method","type"])assert.equal(by(key),undefined);
 const s=sumOfBestSettings();
 assert.equal(s.accuracy,"0");assert.equal(s.twoRows,false);
 assert.equal(sumOfBestHeight(s),28);
 assert.equal(sumOfBestHeight({...s,twoRows:true}),48);
 assert.equal(fieldEnabled(by("textColor"),s),false);
 assert.equal(fieldEnabled(by("timeColor"),{...s,overrideTimeColor:true}),true);
 assert.equal(fieldVisible(by("backgroundColor2"),{...s,backgroundMode:"vertical"}),true);
 assert.equal(sumOfBest({rows:[{best:100.875}]},s).text,"1:40");
});
test("Full label returns when width permits and a narrow label stays readable",()=>{
 const label={textContent:"",clientWidth:140,get scrollWidth(){return Math.max(this.clientWidth,this.textContent.length*8);}};
 fitSumOfBestLabel(label);assert.equal(label.textContent,"Sum of Best");
 label.clientWidth=180;fitSumOfBestLabel(label);assert.equal(label.textContent,"Sum of Best Segments");
 label.clientWidth=140;fitSumOfBestLabel(label);assert.equal(label.textContent,"Sum of Best");
});
test("Sum of Best settings survive migration, duplicate instances, and transactional preview",()=>{
 assert.ok(COMPONENT_GROUPS.find(([name])=>name==="Information")[1].includes("sum"));
 const legacy=legacySumOfBestFromValues({BackgroundGradient:"Horizontal",BackgroundColor:"FF123456",BackgroundColor2:"FFABCDEF",Display2Rows:"True",OverrideTextColor:"True",TextColor:"FF111111",OverrideTimeColor:"True",TimeColor:"FF222222",TimeAccuracy:"Tenths"});
 assert.deepEqual(legacy,{backgroundMode:"horizontal",backgroundColor:"#123456FF",backgroundColor2:"#ABCDEFFF",twoRows:true,overrideTextColor:true,textColor:"#111111FF",overrideTimeColor:true,timeColor:"#222222FF",accuracy:"1"});
 const l=normalizeLayout({components:[{kind:"sum"},{kind:"sum",settings:legacy}]});
 assert.equal(l.components[0].settings.accuracy,"0");
 assert.equal(l.components[1].settings.accuracy,"1");
 assert.equal(layoutSettingsTabs(l.components)[1].label,"Sum of Best");
 assert.deepEqual(normalizeLayout(JSON.parse(JSON.stringify(l))),l);
 let displayed;const edit=createLayoutEditSession(l,(layout,persist)=>{displayed={layout,persist};});
 edit.preview([{kind:"sum",settings:{twoRows:true}}]);
 assert.equal(displayed.layout.components[0].settings.twoRows,true);
 assert.equal(displayed.persist,false);edit.finish();assert.equal(displayed.layout,l);
});

test("Sum of Best reserves full line height for larger layout fonts",()=>{
 const layout={textFontSize:27,timesFontSize:18};
 const settings=sumOfBestSettings({},layout);
 assert.equal(sumOfBestHeight(settings,layout),53);
 assert.equal(sumOfBestHeight({...settings,twoRows:true},layout),83);
});
