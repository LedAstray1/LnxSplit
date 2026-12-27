import test from "node:test";
import assert from "node:assert/strict";
import {totalPlaytimeSchema,totalPlaytimeSettings,totalPlaytimeHeight,formatPlaytime,totalPlaytime,legacyTotalPlaytimeFromValues,historyPlaytime} from "../ui/total-playtime-model.js";
import {normalizeLayout,COMPONENT_GROUPS,appendComponent} from "../ui/layout-model.js";
import {fieldEnabled,fieldVisible} from "../ui/timer-model.js";
import {PreviewEngine} from "../ui/preview-engine.js";
import {createLayoutEditSession} from "../ui/layout-edit-session.js";

test("Total Playtime displays days or cumulative hours and remains visible before starting",()=>{
 const s=totalPlaytimeSettings();
 assert.equal(totalPlaytime({totalPlaytime:0,phase:"NotRunning"},s).text,"0:00");
 assert.equal(formatPlaytime(35.9),"0:35");
 assert.equal(formatPlaytime(8123),"2:15:23");
 assert.equal(formatPlaytime(93784),"1d 02:03:04");
 assert.equal(formatPlaytime(93784,true),"26:03:04");
});
test("Total Playtime settings use live metric height and independent color overrides",()=>{
 const fields=totalPlaytimeSchema().flatMap(g=>g.fields),by=k=>fields.find(f=>f.key===k),s=totalPlaytimeSettings();
 for(const key of ["comparison","method","accuracy","type"])assert.equal(by(key),undefined);
 assert.equal(s.showTotalHours,false);assert.equal(s.twoRows,false);
 assert.equal(totalPlaytimeHeight(s),28);assert.equal(totalPlaytimeHeight({...s,twoRows:true}),48);
 assert.equal(fieldEnabled(by("textColor"),s),false);
 assert.equal(fieldEnabled(by("timeColor"),{...s,overrideTimeColor:true}),true);
 assert.equal(fieldVisible(by("backgroundColor2"),{...s,backgroundMode:"vertical"}),true);
 assert.equal(fieldVisible(by("backgroundColor2"),{...s,backgroundMode:"plain"}),false);
});
test("Total Playtime legacy settings and component order persist",()=>{
 assert.ok(COMPONENT_GROUPS.find(([name])=>name==="Information")[1].includes("totalPlaytime"));
 const legacy=legacyTotalPlaytimeFromValues({BackgroundGradient:"Vertical",Display2Rows:"True",ShowTotalHours:"True",OverrideTextColor:"True",TextColor:"FF112233",OverrideTimeColor:"True",TimeColor:"FF334455"});
 assert.deepEqual(legacy,{backgroundMode:"vertical",twoRows:true,overrideTextColor:true,textColor:"#112233FF",overrideTimeColor:true,timeColor:"#334455FF",showTotalHours:true});
 assert.equal(legacyTotalPlaytimeFromValues({ShowDays:"False"}).showTotalHours,true);
 const l=normalizeLayout({components:[{kind:"timer"},{kind:"unsupported",legacyPath:"Components/LiveSplit.TotalPlaytime.dll",settings:legacy}]});
 assert.equal(l.components[1].kind,"totalPlaytime");
 assert.equal(l.components[1].settings.showTotalHours,true);
 assert.deepEqual(normalizeLayout(JSON.parse(JSON.stringify(l))),l);
 assert.equal(appendComponent(l.components,"totalPlaytime").at(-1).kind,"totalPlaytime");
 let displayed;const edit=createLayoutEditSession(l,(layout,persist)=>{displayed={layout,persist};});
 edit.preview([{kind:"totalPlaytime",settings:{twoRows:true}}]);
 assert.equal(displayed.layout.components[0].settings.twoRows,true);
 assert.equal(displayed.persist,false);edit.finish();assert.equal(displayed.layout,l);
});
test("preview counts real time from interrupted and finished runs, excludes pause, offset and discarded history",()=>{
 let now=0;const e=new PreviewEngine(()=>now);e.newRun("Game","Cat",["A","B"]);e.offset=-5;
 e.historyPlaytime=100;e.action("split");now=17;e.action("pause");now=27;
 assert.equal(e.state().totalPlaytime,117);e.action("pause");e.action("GameTime");now=32;
 assert.equal(e.state().totalPlaytime,122);
 e.action("reset");e.resolveReset("yes");assert.equal(e.state().totalPlaytime,122);
 e.action("split");now=40;e.action("split");now=45;e.action("split");
 assert.equal(e.state().totalPlaytime,135);e.action("reset");e.resolveReset("yes");assert.equal(e.state().totalPlaytime,135);
 e.action("split");now=50;e.action("discard");assert.equal(e.state().totalPlaytime,135);
 e.newRun("Another","Cat",["Finish"]);assert.equal(e.state().totalPlaytime,0);
});
test("history uses attempt durations instead of duplicating segment history; legacy resets use recorded segments",()=>{
 assert.equal(historyPlaytime([
  {id:"1",start:0,end:60000,time:25,pause:10},
  {id:"2",time:40},
  {id:"3",time:null},
 ],[{id:"1",time:27},{id:"2",time:30},{id:"3",time:12},{id:"3",time:15},{id:"-1",time:999}]),117);
});
