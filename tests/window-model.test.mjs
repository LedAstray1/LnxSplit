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

import {splitAreaHeight,splitCapacity,splitGridMetrics,splitLayoutSettings,detailedTimerHeight,runLayoutHeight} from "../ui/window-model.js";
import {normalizeSplits,splitWindow} from "../ui/splits-model.js";
import {normalizeLayout} from "../ui/layout-model.js";
import {timerSettings} from "../ui/timer-model.js";
test("default split rows are 32px but stored custom heights are preserved",()=>{
 assert.equal(normalizeSplits().height,32);
 assert.equal(normalizeLayout().components.find(c=>c.kind==="subsplits").settings.height,32);
 assert.equal(normalizeLayout({components:[{kind:"splits",settings:{height:30}}]}).components[0].settings.height,30);
});
test("Total Splits determines height regardless of actual run length",()=>{
 const c=normalizeSplits({total:16});
 const h=splitAreaHeight(c);
 assert.equal(h,16*32+1);
 assert.equal(splitCapacity(c,h),16);
 for(const count of [1,3,40]){
  const {rows,pinned}=splitWindow(count,0,c,splitCapacity(c,h));
  assert.equal(rows.length+(pinned!==null?1:0),16);
  assert.equal(pinned,count-1);
 }
 assert.equal(runLayoutHeight([{kind:"title",height:50},{kind:"splits",settings:c},{kind:"timer",height:72}]),h+122);
});
test("changing count or row height updates the exact reserved height",()=>{
 const c=normalizeSplits({total:10,columnLabels:true});
 const smaller={...c,total:7};
 assert.equal(splitAreaHeight(c)-splitAreaHeight(smaller),3*32);
 assert.equal(splitAreaHeight({...c,height:40})-splitAreaHeight(c),10*8);
 assert.equal(splitCapacity(c,splitAreaHeight(c)),10);
 assert.equal(splitCapacity(c,splitAreaHeight(c)-32),9);
 assert.equal(runLayoutHeight([{kind:"splits",settings:c},{kind:"splits",settings:smaller}]),splitAreaHeight(c)+splitAreaHeight(smaller));
});
test("closing an idle run restores the compact timer without altering the configured layout",()=>{
 const e=new PreviewEngine(()=>0);
 const layout={title:true,splits:true,timer:true,previous:false,sum:false};
 e.newRun("Game","Any%",["Start","Finish"]);
 assert.deepEqual(componentsFor(layout,e.state().hasRun),layout);
 const closed=e.closeRun();
 assert.equal(closed.hasRun,false);assert.equal(closed.time,0);assert.equal(closed.game,"");assert.equal(closed.index,null);
 assert.deepEqual(componentsFor(layout,closed.hasRun),{title:false,splits:false,timer:true,previous:false,sum:false});
 e.newRun("New Game","Any%",["A","B"]);
 assert.deepEqual(componentsFor(layout,e.state().hasRun),layout);
 e.action("split");assert.throws(()=>e.closeRun(),/Reset/);
});
test("one pixel of native layout rounding must not hide an entire split above the pinned final row",()=>{
 const c=normalizeSplits({total:8});
 const height=splitAreaHeight(c);
 for(const available of [height,height-0.5,height-1]){
  const capacity=splitCapacity(c,available);
  assert.equal(capacity,8);
  const idle=splitWindow(20,null,c,capacity),running=splitWindow(20,0,c,capacity);
  assert.deepEqual(idle,running);assert.equal(running.rows.length,7);assert.equal(running.pinned,19);
 }
});

import {layoutGeometry,scaledLayoutHeight,sizeWithAspect,SIZE_LIMITS} from "../ui/window-model.js";
test("Set Size persists the width and scales the component stack instead of removing rows",()=>{
 const c=normalizeSplits({total:8,height:32});
 const natural=runLayoutHeight([{kind:"splits",settings:c},{kind:"timer",height:72}]);
 const geometry=layoutGeometry({layoutWidth:322,layoutScale:727/natural});
 assert.equal(geometry.layoutWidth,322);assert.equal(scaledLayoutHeight(natural,geometry.layoutScale),727);
 assert.equal(normalizeLayout({...geometry}).layoutScale,geometry.layoutScale);
 assert.equal(normalizeLayout({...geometry}).layoutWidth,322);
 const smaller=runLayoutHeight([{kind:"splits",settings:{...c,total:6}},{kind:"timer",height:72}]);
 assert.equal(scaledLayoutHeight(smaller,geometry.layoutScale),Math.round(smaller*geometry.layoutScale));
 assert.equal(splitCapacity(c,splitAreaHeight(c)),8);
 assert.equal(scaledLayoutHeight(natural,geometry.layoutScale,600),600);
 assert.deepEqual(layoutGeometry(),{layoutWidth:null,layoutScale:1});
});
test("Keep Aspect Ratio works in both directions and respects the display bounds",()=>{
 const r=400/800,limits={...SIZE_LIMITS,maxWidth:1000,maxHeight:1200};
 assert.deepEqual(sizeWithAspect(500,800,r,"width",limits),{width:500,height:1000});
 assert.deepEqual(sizeWithAspect(400,1000,r,"height",limits),{width:500,height:1000});
 assert.deepEqual(sizeWithAspect(900,800,r,"width",limits),{width:600,height:1200});
 assert.deepEqual(sizeWithAspect(400,200,r,"height",limits),{width:220,height:440});
});

import {scaledPx,scaledPixels} from "../ui/window-model.js";
test("layout scaling uses final font and row pixel sizes and preserves slot capacity",()=>{
 const c=normalizeSplits({total:8,height:32,columnLabels:true});
 for(const scale of [.5,1,1.25,2,3]){
   const height=scaledLayoutHeight(splitAreaHeight(c),scale);
   assert.equal(splitCapacity(c,height,scale),8);
   assert.equal(splitCapacity(c,height-32*scale,scale),7);
   assert.equal(scaledPixels(c.height,scale),32*scale);
   assert.equal(scaledPx(12*4/3,scale),16*scale+"px");
 }
});

import {readFileSync} from "node:fs";
test("main timer scales its glyph sizes without a root compositor transform",()=>{
 const js=readFileSync(new URL("../ui/app.js",import.meta.url),"utf8");
 const size=js.slice(js.indexOf("function applySizeStyle"),js.indexOf("function syncRunHeight"));
 assert.doesNotMatch(size,/\.style\.transform\s*=/);
 assert.match(size,/const font=layoutFont\(settings,role,systemFontFamily\)/);
 assert.match(size,/scaledPx\(font.size,scale\)/);
 assert.match(size,/setProperty\("--"\+role\+"-font-family",font.family\)/);
 assert.match(js,/px\(size\*timerFontScale\(settings\)\)/);
 const css=readFileSync(new URL("../ui/style.css",import.meta.url),"utf8");
 assert.match(css,/\.lc-title-icon\{[^}]*width:calc\(36 \* var\(--layout-px,1px\)\)/);
});

test("fractional layout scales keep the split grid in whole CSS pixels",()=>{
 const c=normalizeSplits({total:8,height:32,columnLabels:true});
 const scale=1.17;
 const {rowHeight,columnHeight,dividerHeight,overhead}=splitGridMetrics(c,scale);
 assert.deepEqual([rowHeight,columnHeight,dividerHeight,overhead],[37,25,1,26]);
 const height=overhead+c.total*rowHeight;
 assert.ok(height<=scaledLayoutHeight(splitAreaHeight(c),scale));
 assert.equal(splitCapacity(c,height,scale),8);
 assert.equal(splitCapacity(c,height-rowHeight,scale),7);
});


test("split rows and Detailed Timer reserve room for large annotation fonts",()=>{
 const layout=normalizeLayout({textFontSize:30,timesFontSize:18});
 const splits=normalizeSplits({height:24});
 assert.equal(splitLayoutSettings(splits,layout).height,52);
 assert.equal(splitLayoutSettings({...splits,twoRows:true},layout).height,82);
 assert.equal(splitLayoutSettings(normalizeSplits(),normalizeLayout()).height,32);
 assert.equal(detailedTimerHeight(timerSettings("detailed"),layout),120);
 const detailed=timerSettings("detailed",{labelFont:"Sans 30",timeFont:"Sans 24"});
 assert.ok(detailedTimerHeight(detailed,layout)>detailed.height);
});
