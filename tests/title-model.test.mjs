import test from "node:test";
import assert from "node:assert/strict";
import {titleSchema,titleSettings,titleComponent,titleHeight,titleFont,legacyTitleFromValues,previewExtendedCategory,previewGameIcon} from "../ui/title-model.js";
import {normalizeLayout} from "../ui/layout-model.js";
import {createLayoutEditSession,layoutSettingsTabs} from "../ui/layout-edit-session.js";
import {fieldEnabled,fieldVisible} from "../ui/timer-model.js";
import {PreviewEngine} from "../ui/preview-engine.js";
const v={game:"Portal 2",category:"Co-op",attempts:462,finishedRuns:15,extendedCategories:["Co-op","Co-op (USA)","Co-op (PC)","Co-op (USA, PC)","Co-op (No SLA)","Co-op (No SLA, USA)","Co-op (No SLA, PC)","Co-op (No SLA, USA, PC)"]};
test("Title preserves default no counters, game and category, and icon-aware alignment",()=>{
 const c=titleSettings();
 assert.deepEqual(titleComponent(v,c),{first:"Portal 2",second:"Co-op (No SLA)",counts:"",icon:false,alignment:"center"});
 assert.equal(titleComponent({...v,gameIconId:0},c).alignment,"left");
 assert.equal(titleComponent({...v,gameIconId:0},{...c,showIcon:false}).alignment,"center");
 assert.equal(titleComponent({...v,gameIconId:0},{...c,alignment:"right"}).alignment,"right");
 assert.equal(titleHeight(c,{},v),52);
});
test("new Title components default to vertical gradient without replacing saved custom fills",()=>{
 assert.equal(titleSettings().backgroundMode,"vertical");
 assert.equal(normalizeLayout().components.find(c=>c.kind==="title").settings.backgroundMode,"vertical");
 for(const backgroundMode of ["transparent","plain","horizontal","vertical"]){
  const layout=normalizeLayout({components:[{kind:"title",settings:{backgroundMode,backgroundColor:"#123456",backgroundColor2:"#654321"}}]});
  assert.equal(layout.components[0].settings.backgroundMode,backgroundMode);
  assert.equal(layout.components[0].settings.backgroundColor,"#123456");
  assert.equal(layout.components[0].settings.backgroundColor2,"#654321");
 }
});
test("Title supports independent names, one-line display, counts and metadata toggles",()=>{
 const c=titleSettings({singleLine:true,showAttempts:true,showFinished:true,showRegion:true,showPlatform:true});
 assert.deepEqual(titleComponent(v,c),{first:"Portal 2 – Co-op (No SLA, USA, PC)",second:"",counts:"15/462",icon:false,alignment:"center"});
 assert.equal(titleHeight(c,{},v),30);
 assert.equal(titleHeight(c,{}, {...v,gameIconId:1}),46);
 assert.equal(titleComponent(v,{...c,showGame:false}).first,"Co-op (No SLA, USA, PC)");
 assert.equal(titleComponent(v,{...c,showCategory:false}).first,"Portal 2");
 assert.equal(titleComponent(v,{...c,showAttempts:false}).counts,"15");
 assert.equal(titleComponent(v,{...c,showFinished:false}).counts,"462");
 assert.equal(titleComponent(v,{...c,showVariables:false,showRegion:false,showPlatform:false}).first,"Portal 2 – Co-op");
});
test("Title font, colors, and fill controls are independent and height follows font",()=>{
 const layout={textFont:"Sans Bold 12",textFontSize:18,text:"#abcdef"};
 const c=titleSettings({overrideFont:true,font:"Serif Italic 24",overrideColor:true,color:"#aabbcc",backgroundMode:"vertical"},layout);
 assert.equal(titleFont(c,layout).size,32);
 assert.equal(titleFont(c,layout).style,"italic");
 assert.equal(titleHeight(c,layout,v),92);
 assert.equal(titleFont({...c,overrideFont:false},layout).size,24);
 const fields=titleSchema(layout).flatMap(g=>g.fields),by=k=>fields.find(f=>f.key===k);
 assert.equal(fieldEnabled(by("font"),c),true);
 assert.equal(fieldEnabled(by("color"),{...c,overrideColor:false}),false);
 assert.equal(fieldVisible(by("backgroundColor2"),c),true);
 assert.ok(fields.some(f=>f.key==="showVariables"));
});
test("legacy Title settings and previous global attempt-count preference migrate once",()=>{
 const legacy=legacyTitleFromValues({BackgroundGradient:"Vertical",BackgroundColor:"FF112233",ShowGameName:"False",ShowCategoryName:"True",ShowFinishedRunsCount:"True",ShowAttemptCount:"True",DisplayGameIcon:"False",DisplayGameAndCategoryInSingleLine:"True",TextAlignment:"Right",ShowRegion:"True",ShowPlatform:"True",ShowVariables:"False",OverrideTitleColor:"True",TitleColor:"FFAABBCC"});
 assert.deepEqual(legacy,{backgroundMode:"vertical",backgroundColor:"#112233FF",showGame:false,showCategory:true,showFinished:true,showAttempts:true,showIcon:false,singleLine:true,alignment:"right",showRegion:true,showPlatform:true,showVariables:false,overrideColor:true,color:"#AABBCCFF"});
 const l=normalizeLayout({attempts:true,components:[{kind:"title"},{kind:"title",settings:{...legacy,showAttempts:false}}]});
 assert.equal(l.components[0].settings.showAttempts,true);
 assert.equal(l.components[1].settings.showAttempts,false);
 assert.equal(layoutSettingsTabs(l.components)[1].label,"Title");
 assert.deepEqual(normalizeLayout(JSON.parse(JSON.stringify(l))),l);
 let displayed;const edit=createLayoutEditSession(l,(layout,persist)=>{displayed={layout,persist};});
 edit.preview([{kind:"title",settings:{singleLine:true}}]);
 assert.equal(displayed.layout.components[0].settings.singleLine,true);assert.equal(displayed.persist,false);
 edit.finish();assert.equal(displayed.layout,l);
});
test("preview tracks completed attempts without counting resets or double counting",()=>{
 let now=0;const e=new PreviewEngine(()=>now);
 e.newRun("Game","Category",["Finish"]);e.action("split");now=10;e.action("split");
 assert.equal(e.state().finishedRuns,1);e.action("reset");e.resolveReset("yes");assert.equal(e.state().finishedRuns,1);
 e.action("split");now=12;e.action("reset");e.resolveReset("yes");assert.equal(e.state().finishedRuns,1);
 e.action("split");now=15;e.action("split");assert.equal(e.state().finishedRuns,2);e.action("discard");assert.equal(e.state().finishedRuns,1);
 assert.equal(previewExtendedCategory("Co-op",{region:"USA",platform:"PC",variables:{mode:"No SLA"}},7),"Co-op (No SLA, USA, PC)");
 assert.equal(previewGameIcon("invalid"),null);
});
