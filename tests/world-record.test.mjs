import test from "node:test";
import assert from "node:assert/strict";
import {worldRecordSettings,worldRecordSchema,worldRecordHeight,worldRecordText,worldRecordAuthorText,fitWorldRecordLabel,legacyWorldRecordFromValues} from "../ui/world-record-model.js";
import {worldRecordQuery,leaderboardFilters,fetchWorldRecord,recordFromLeaderboard,recordAuthors,createWorldRecordCache} from "../ui/world-record-api.js";
import {normalizeLayout,appendComponent,COMPONENT_GROUPS} from "../ui/layout-model.js";
import {fieldEnabled,fieldVisible} from "../ui/timer-model.js";

const view={hasRun:true,game:"Example Game",category:"Any%",metadata:{region:"USA",platform:"PC",variables:{Mode:"Normal",Version:"New"}}};
const game={id:"game1",names:{international:"Example Game"},ruleset:{"show-milliseconds":true,"default-time":"realtime_noloads"},regions:{data:[{id:"usa",name:"USA"}]},platforms:{data:[{id:"pc",name:"PC"}]}};
const cats=[{id:"cat1",type:"per-game",name:"Any%"},{id:"cat2",type:"per-level",name:"Any%"}];
const variables=[{id:"mode1",name:"Mode","is-subcategory":true,scope:{type:"full-game"},values:{values:{normal:{label:"Normal"},hard:{label:"Hard"}}}},{id:"ver1",name:"Version","is-subcategory":false,scope:{type:"global"},values:{values:{new1:{label:"New"}}}}];
const board={timing:"realtime_noloads",players:{data:[{id:"runner1",names:{international:"ExampleRunner"}},{id:"runner2",names:{international:"OtherRunner"}}]},runs:[{place:1,run:{players:[{rel:"user",id:"runner1"}],times:{primary_t:100.123,realtime_t:110.456,realtime_noloads_t:100.123,ingame_t:90.789}}}]};
function mock(calls=[],response=board){return async (path,params)=>{
 calls.push([path,params]);
 if(path==="games")return [game];
 if(path==="games/game1/categories")return cats;
 if(path==="games/game1")return game;
 if(path==="categories/cat1/variables")return variables;
 if(path==="leaderboards/game1/category/cat1")return response;
 throw Error("unexpected path "+path);
};}

test("World Record defaults, fields, color dependencies and geometry",()=>{
 const s=worldRecordSettings(),fields=worldRecordSchema().flatMap(g=>g.fields),by=k=>fields.find(f=>f.key===k);
 assert.equal(s.centered,true);assert.equal(s.filterSubcategories,true);assert.equal(s.filterVariables,false);
 assert.equal(s.filterRegion,false);assert.equal(s.filterPlatform,false);
 assert.equal(s.timing,"default");assert.equal(s.precision,"leaderboard");assert.equal(s.twoRows,false);
 assert.equal(worldRecordHeight(s),28);assert.equal(worldRecordHeight({...s,twoRows:true}),48);
 assert.equal(worldRecordHeight(s,{textFontSize:12,timesFontSize:30}),28);
 assert.equal(worldRecordHeight({...s,twoRows:true},{textFontSize:12,timesFontSize:30}),48);
 assert.equal(fieldEnabled(by("timeColor"),s),false);
 assert.equal(fieldVisible(by("backgroundColor2"),{...s,backgroundMode:"vertical"}),true);
});
test("World Record label contracts only as needed and expands after resizing",()=>{
 const label={textContent:"",clientWidth:120,get scrollWidth(){return Math.max(this.clientWidth,this.textContent.length*8);}};
 fitWorldRecordLabel(label);assert.equal(label.textContent,"World Record is");
 label.clientWidth=45;fitWorldRecordLabel(label);assert.equal(label.textContent,"WR is");
 label.clientWidth=26;fitWorldRecordLabel(label);assert.equal(label.textContent,"WR:");
 label.clientWidth=140;fitWorldRecordLabel(label);assert.equal(label.textContent,"World Record is");
});
test("World Record precision follows rules or explicit setting",()=>{
 const record=recordFromLeaderboard(board,game.ruleset,"default"),s=worldRecordSettings();
 assert.deepEqual(record,{seconds:100.123,milliseconds:true,authors:["ExampleRunner"]});
 assert.equal(worldRecordText(record,s),"1:40.123");
 assert.equal(worldRecordText(record,{...s,precision:"seconds"}),"1:40");
 assert.equal(worldRecordText({...record,milliseconds:false},s),"1:40");
 assert.equal(worldRecordText({...record,milliseconds:false},{...s,precision:"milliseconds"}),"1:40.123");
 assert.equal(worldRecordText(null,s),"—");
 assert.equal(recordFromLeaderboard({...board,timing:"ingame"},game.ruleset,"ingame").seconds,90.789);
 assert.equal(recordFromLeaderboard({runs:[]},game.ruleset,"default"),null);
});
test("World Record resolves names and sends only enabled filters including subcategories",async()=>{
 const calls=[],q=worldRecordQuery(view,worldRecordSettings());
 assert.deepEqual(await fetchWorldRecord(q,mock(calls)),{seconds:100.123,milliseconds:true,authors:["ExampleRunner"]});
 assert.deepEqual(calls.at(-1),["leaderboards/game1/category/cat1",{top:"1",embed:"players","var-mode1":"normal"}]);
 const all=worldRecordQuery(view,worldRecordSettings({filterRegion:true,filterPlatform:true,filterVariables:true,timing:"ingame"}));
 assert.deepEqual(leaderboardFilters(all,game,variables),{top:"1",embed:"players",timing:"ingame",region:"usa",platform:"pc","var-mode1":"normal","var-ver1":"new1"});
 assert.deepEqual(leaderboardFilters({...all,filterSubcategories:false},game,variables),{top:"1",embed:"players",timing:"ingame",region:"usa",platform:"pc","var-ver1":"new1"});
 assert.equal(leaderboardFilters({...all,region:"Unknown"},game,variables),null);
 assert.equal(leaderboardFilters({...all,variables:{Mode:"Unknown"}},game,variables),null);
 const other=worldRecordQuery({...view,game:"Example"},worldRecordSettings());
 assert.equal(await fetchWorldRecord(other,mock()),null);
 assert.equal(worldRecordQuery({...view,hasRun:false},worldRecordSettings()),null);
});
test("World Record cache deduplicates API requests and separates different filters",async()=>{
 const calls=[],cache=createWorldRecordCache(mock(calls),{delay:0});
 const q=worldRecordQuery(view,worldRecordSettings());
 assert.equal(cache.lookup(q),null);assert.equal(cache.lookup(q),null);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(cache.lookup(q).seconds,100.123);
 assert.equal(calls.filter(([p])=>p.startsWith("leaderboards/")).length,1);
 const filtered=worldRecordQuery(view,worldRecordSettings({filterPlatform:true}));
 assert.equal(cache.lookup(filtered),null);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(cache.lookup(filtered).seconds,100.123);
 assert.equal(calls.filter(([p])=>p==="games").length,1);
 assert.equal(calls.filter(([p])=>p.startsWith("leaderboards/")).length,2);
 assert.equal(cache.lookup(q).seconds,100.123);
});
test("World Record imports legacy settings and appends to Information",()=>{
 const legacy=legacyWorldRecordFromValues({Display2Rows:"True",CenteredText:"False",FilterByPlatform:"True",FilterBySubcategories:"False",TimingMethod:"RealTimeWithoutLoads",Precision:"Milliseconds"});
 assert.deepEqual(legacy,{twoRows:true,centered:false,filterPlatform:true,filterSubcategories:false,timing:"realtime_noloads",precision:"milliseconds"});
 const l=normalizeLayout({components:[{kind:"timer"},{kind:"unsupported",legacyPath:"Components/LiveSplit.WorldRecord.dll",settings:legacy}]});
 assert.equal(l.components[1].kind,"worldRecord");assert.equal(l.components[1].settings.centered,false);
 assert.deepEqual(normalizeLayout(JSON.parse(JSON.stringify(l))),l);
 assert.equal(appendComponent(l.components,"worldRecord").at(-1).kind,"worldRecord");
 assert.ok(COMPONENT_GROUPS.find(([name])=>name==="Information")[1].includes("worldRecord"));
});

test("World Record uses names from the selected run only, including co-op guests",()=>{
 const run={players:[{rel:"guest",name:"Guest"},{rel:"user",id:"runner2"},{rel:"user",id:"runner1"}]};
 assert.deepEqual(recordAuthors(board,run),["Guest","OtherRunner","ExampleRunner"]);
 const r=recordFromLeaderboard({...board,runs:[{place:1,run:{...board.runs[0].run,...run}}]},game.ruleset,"default");
 assert.equal(worldRecordAuthorText(r),"by Guest & OtherRunner & ExampleRunner");
 assert.equal(worldRecordAuthorText(null),"");
 assert.equal(worldRecordAuthorText({seconds:12,authors:[]}),"");
});
test("World Record shortens the label to make more room for authors",()=>{
 const label={textContent:"",clientWidth:120,get scrollWidth(){return Math.max(this.clientWidth,this.textContent.length*8);}};
 const author={get clientWidth(){return 150-label.textContent.length*8;},scrollWidth:118};
 fitWorldRecordLabel(label,author);assert.equal(label.textContent,"WR:");
 fitWorldRecordLabel(label);assert.equal(label.textContent,"World Record is");
});

test("World Record picks WR: when fixed-width label and time alone overflow",()=>{
 const label={textContent:"",get clientWidth(){return this.textContent.length*8;},get scrollWidth(){return this.clientWidth;}};
 const container={clientWidth:90,get scrollWidth(){return label.clientWidth+64;}};
 fitWorldRecordLabel(label,null,container);assert.equal(label.textContent,"WR:");
});

test("Uncentered World Record label uses neither is nor colon at any width",()=>{
 const label={textContent:"",clientWidth:120,get scrollWidth(){return Math.max(this.clientWidth,this.textContent.length*8);}};
 fitWorldRecordLabel(label,null,null,false);assert.equal(label.textContent,"World Record");
 label.clientWidth=24;fitWorldRecordLabel(label,null,null,false);assert.equal(label.textContent,"WR");
 fitWorldRecordLabel(label,null,null,true);assert.equal(label.textContent,"WR:");
 label.clientWidth=120;fitWorldRecordLabel(label,null,null,false);assert.equal(label.textContent,"World Record");
});
