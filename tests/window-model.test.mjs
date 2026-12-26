import {test} from "node:test";
import assert from "node:assert/strict";
import {COMPACT_SIZE,RUN_SIZE,splitRows,compactParts,componentsFor} from "../ui/window-model.js";
import {PreviewEngine,timeParts} from "../ui/preview-engine.js";
test("new session opens compact without title or splits",()=>{
 const e=new PreviewEngine(()=>0);
 assert.equal(e.state().hasRun,false);
 assert.deepEqual(compactParts(timeParts(e.state().time)),["0",".00"]);
 const settings={title:true,splits:true,timer:true,previous:true,sum:true};
 assert.deepEqual(componentsFor(settings,false),{title:false,splits:false,timer:true,previous:false,sum:false});
 assert.equal(COMPACT_SIZE.width,256);assert.ok(COMPACT_SIZE.height<RUN_SIZE.height);
 e.newRun("Game","Any%",["Start","Finish"]);
 assert.equal(e.state().hasRun,true);assert.deepEqual(componentsFor(settings,true),settings);
});
test("last split is never in scrollable rows",()=>{
 const rows=Array.from({length:100},(_,i)=>({name:String(i)}));
 assert.equal(splitRows(rows).pinned,rows[99]);
 assert.deepEqual(splitRows(rows).scrollable,rows.slice(0,99));
 assert.deepEqual(splitRows([rows[0]]),{scrollable:[],pinned:rows[0]});
 assert.deepEqual(splitRows([]),{scrollable:[],pinned:null});
});
test("compact clock format preserves minutes and negative offsets",()=>{
 assert.deepEqual(compactParts(timeParts(9.42)),["9",".42"]);
 assert.deepEqual(compactParts(timeParts(65.25)),["1:05",".25"]);
 assert.deepEqual(compactParts(timeParts(-1.25)),["−1",".25"]);
});
test("compact formatting keeps the decimal separator",()=>{
 assert.equal(compactParts(timeParts(0)).join(""),"0.00");
 assert.equal(compactParts(timeParts(59.99)).join(""),"59.99");
});
