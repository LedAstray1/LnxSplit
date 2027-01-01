import test from "node:test";
import assert from "node:assert/strict";
import {titleSchema,titleSettings,titleComponent,titleHeight,titleFont,titleNameVariants,fitTitleText,legacyTitleFromValues,previewExtendedCategory,previewGameIcon} from "../ui/title-model.js";
import {normalizeLayout} from "../ui/layout-model.js";
import {createLayoutEditSession,layoutSettingsTabs} from "../ui/layout-edit-session.js";
import {fieldEnabled,fieldVisible} from "../ui/timer-model.js";
import {PreviewEngine} from "../ui/preview-engine.js";
import {createWorldRecordCache} from "../ui/world-record-api.js";
const mode={id:"mode",name:"Cooperative Category",category:"coop",scope:{type:"full-game"},
 values:{values:{main:{label:"All Main Courses"}}}};
const coopScope={categoryId:"coop",variables:[mode]};
const v={game:"Portal 2",category:"Co-op",attempts:462,finishedRuns:15,metadata:{region:"USA",platform:"PC",variables:{"Cooperative Category":"All Main Courses"}},
 extendedCategories:["Co-op","Co-op (USA)","Co-op (PC)","Co-op (USA, PC)"]};
test("Title preserves default no counters, game and category, and icon-aware alignment",()=>{
 const c=titleSettings();
 assert.deepEqual(titleComponent(v,c,coopScope),{first:"Portal 2",second:"Co-op (All Main Courses)",counts:"",icon:false,alignment:"center"});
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
 assert.deepEqual(titleComponent(v,c,coopScope),{first:"Portal 2 – Co-op (All Main Courses, USA, PC)",second:"",counts:"15/462",icon:false,alignment:"center"});
 assert.equal(titleHeight(c,{},v),30);
 assert.equal(titleHeight(c,{}, {...v,gameIconId:1}),46);
 assert.equal(titleComponent(v,{...c,showGame:false},coopScope).first,"Co-op (All Main Courses, USA, PC)");
 assert.equal(titleComponent(v,{...c,showCategory:false}).first,"Portal 2");
 assert.equal(titleComponent(v,{...c,showAttempts:false}).counts,"15");
 assert.equal(titleComponent(v,{...c,showFinished:false}).counts,"462");
 assert.equal(titleComponent(v,{...c,showVariables:false,showRegion:false,showPlatform:false}).first,"Portal 2 – Co-op");
});
test("Co-op Title excludes stale solo metadata and category values that do not exist",()=>{
 const stale={...v,category:"Cooperative Game",
  metadata:{...v.metadata,variables:{...v.metadata.variables,"No SLA":"Yes",Quicksaves:"No"}},
  extendedCategories:["Cooperative Game","Cooperative Game (USA)","Cooperative Game (PC)",
   "Cooperative Game (USA, PC)","Cooperative Game (No SLA, No Quicksaves, All Main Courses)"]};
 const c=titleSettings({singleLine:true});
 const soloVariable={name:"No SLA",category:"solo",scope:{type:"full-game"},values:{values:{yes:{label:"Yes"}}}};
 const coop={...coopScope,variables:[mode,soloVariable,
  {name:"Quicksaves",category:null,scope:{type:"all-levels"},values:{values:{no:{label:"No"}}}}]};
 assert.equal(titleComponent(stale,c).first,"Portal 2 – Cooperative Game");
 assert.equal(titleComponent(stale,c,coop).first,"Portal 2 – Cooperative Game (All Main Courses)");
 const invalid={...stale,metadata:{variables:{"Cooperative Category":"No SLA"}}};
 assert.equal(titleComponent(invalid,c,coop).first,"Portal 2 – Cooperative Game");
 assert.ok(titleNameVariants(stale,c,coop)[0].every(name=>!name.includes("No SLA")&&!name.includes("Quicksaves")));
});
test("late responses for another game or category cannot supply Title variables",async()=>{
 let releaseSolo;
 const get=async(path,params)=>{
  if(path==="games")return [{id:params.name==="Portal 2"?"p2":"other",names:{international:params.name}}];
  if(path==="games/p2/categories")return [{id:"coop",name:"Co-op",type:"per-game"},{id:"solo",name:"Solo",type:"per-game"}];
  if(path==="games/other/categories")return [{id:"othercoop",name:"Co-op",type:"per-game"}];
  if(path==="categories/coop/variables")return [mode];
  if(path==="categories/othercoop/variables")return [];
  if(path==="categories/solo/variables")return new Promise(resolve=>{releaseSolo=resolve;});
  assert.fail(path);
 };
 const cache=createWorldRecordCache(get),flush=()=>new Promise(resolve=>setImmediate(resolve));
 assert.equal(cache.lookupCategoryVariables("Portal 2","Solo"),null);
 assert.equal(cache.lookupCategoryVariables("Portal 2","Co-op"),null);
 assert.equal(cache.lookupCategoryVariables("Other","Co-op"),null);
 await flush();
 assert.deepEqual(cache.lookupCategoryVariables("Portal 2","Co-op"),coopScope);
 assert.deepEqual(cache.lookupCategoryVariables("Other","Co-op"),{categoryId:"othercoop",variables:[]});
 releaseSolo([]);
 await flush();
 assert.deepEqual(cache.lookupCategoryVariables("Portal 2","Co-op"),coopScope);
});
test("Title keeps whole category details when they fit and drops them one at a time",()=>{
 const run={game:"Portal 2",category:"Cooperative Game (All Main Courses, PC, USA)"};
 const [games,categories]=titleNameVariants(run,titleSettings());
 assert.deepEqual(games,["Portal 2","P2"]);
 assert.deepEqual(categories,[
  "Cooperative Game (All Main Courses, PC, USA)",
  "Cooperative Game (All Main Courses, PC)",
  "Cooperative Game (All Main Courses)",
  "Cooperative Game",
 ]);
 assert.equal(fitTitleText(categories,name=>name.length<=35),"Cooperative Game (All Main Courses)");
 assert.equal(fitTitleText(categories,name=>name.length<=22),"Cooperative Game");
 assert.equal(fitTitleText(games,name=>name.length<=4),"P2");
 assert.equal(fitTitleText(games,name=>name.length<=8),"Portal 2");
});
test("Title uses LiveSplit's single-line fallback and preserves text after category details",()=>{
 const run={game:"Portal 2",category:"Co-op (All Main Courses, USA) Relay"};
 const [combined,second]=titleNameVariants(run,titleSettings({singleLine:true}));
 assert.deepEqual(second,[]);
 assert.equal(fitTitleText(combined,name=>name.length<=35),"P2 – Co-op (All Main Courses) Relay");
 assert.equal(fitTitleText(combined,name=>name.length<=24),"P2 – Co-op Relay");
 assert.deepEqual(titleNameVariants(run,titleSettings({showGame:false})),
  [["Co-op (All Main Courses, USA) Relay","Co-op (All Main Courses) Relay","Co-op Relay"],[]]);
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
test("preview editing drops variable selections when changing a game's category",()=>{
 const preview=new PreviewEngine();
 preview.newRun("Portal 2","Single Player",["Finish"]);
 preview.metadata={platform:"PC",variables:{"No SLA":"Yes"}};
 assert.deepEqual(preview.edit("Portal 2","single player",["Finish"]).metadata.variables,{"No SLA":"Yes"});
 assert.deepEqual(preview.edit("Portal 2","Cooperative Game",["Finish"]).metadata,{platform:"PC",variables:{}});
});
