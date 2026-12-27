import {test} from "node:test";
import assert from "node:assert/strict";
import {PreviewEngine,formatTime,parseTime,delta} from "../ui/preview-engine.js";
test("time formatting and signed offsets",()=>{assert.equal(formatTime(3601.23),"1:00:01.23");assert.equal(formatTime(-1.25),"−0:01.25");assert.equal(parseTime("-00:00:05.250"),-5.25);assert.equal(parseTime("1.02:03:04"),93784);assert.equal(formatTime(null),"—");assert.equal(delta(-2.1),"−0:02.10");});
test("start split skip undo pause finish and reset",()=>{let now=0;const e=new PreviewEngine(()=>now);e.newRun("Test","Any%",["a","b","c"]);e.action("split");assert.equal(e.state().index,0);now=5;e.action("split");assert.equal(e.state().rows[0].actual,5);e.action("skip");assert.equal(e.state().index,2);e.action("undo");assert.equal(e.state().index,1);now=6;e.action("pause");now=20;assert.equal(e.state().time,6);e.action("pause");now=22;e.action("split");now=25;e.action("split");assert.equal(e.state().phase,"Ended");assert.equal(e.state().time,11);e.action("reset");e.resolveReset("yes");assert.equal(e.state().phase,"NotRunning");assert.equal(e.state().rows[2].target,11);assert.equal(e.state().attempts,1);});
test("names-only editing preserves comparison times",()=>{const e=new PreviewEngine();e.newRun("Game","Category",["One","Two"]);e.rows[0].target=38.24;e.edit("Game","Category",e.rows.map(r=>r.name+"!"));assert.equal(e.state().rows[0].target,38.24);assert.throws(()=>e.edit("","",["one"]));});

test("reset asks before saving a new gold; cancel preserves the attempt, no discards it",()=>{
 let now=0;const e=new PreviewEngine(()=>now);e.newRun("Test","Any%",["A","B"]);
 e.rows[0].best=10;e.rows[0].target=10;
 e.action("split");now=8;e.action("split");
 assert.equal(e.action("reset").resetPending,true);
 assert.equal(e.state().rows[0].best,10);
 assert.equal(e.action("split").index,1);
 assert.equal(e.resolveReset("cancel").phase,"Running");
 assert.equal(e.state().rows[0].actual,8);
 assert.equal(e.action("reset").resetPending,true);
 assert.equal(e.resolveReset("no").phase,"NotRunning");
 assert.equal(e.state().rows[0].best,10);
 assert.equal(e.state().rows[0].actual,null);
});
test("yes stores golds and a PB; a slower attempt resets without asking",()=>{
 let now=0;const e=new PreviewEngine(()=>now);e.newRun("Test","Any%",["A","B"]);
 e.action("split");now=5;e.action("split");now=10;e.action("split");
 assert.equal(e.action("reset").resetPending,true);
 assert.equal(e.resolveReset("yes").phase,"NotRunning");
 assert.equal(e.state().rows[0].best,5);assert.equal(e.state().rows[1].target,10);
 e.action("split");now=16;e.action("split");now=22;e.action("split");
 assert.equal(e.action("reset").resetPending,false);assert.equal(e.state().phase,"NotRunning");
 assert.equal(e.state().rows[1].target,10);
});
test("a skipped split follows the core combined-segment update rule",()=>{
 let now=0;const e=new PreviewEngine(()=>now);e.newRun("Test","Any%",["A","B","C"]);
 e.action("split");e.action("skip");now=7;e.action("split");
 assert.equal(e.action("reset").resetPending,true);
 assert.equal(e.state().rows[1].best,null);
 e.resolveReset("yes");assert.equal(e.state().rows[1].best,7);
});
