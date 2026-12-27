import test from "node:test";
import assert from "node:assert/strict";
import {graphSchema,graphSettings,graphHeight,graphRequest,graphState,previewGraph,legacyGraphFromValues} from "../ui/graph-model.js";
import {paintGraph,renderGraph} from "../ui/graph-renderer.js";
import {normalizeLayout,COMPONENT_GROUPS,appendComponent} from "../ui/layout-model.js";
import {createLayoutEditSession} from "../ui/layout-edit-session.js";
import {fieldEnabled} from "../ui/timer-model.js";
import {runLayoutHeight} from "../ui/window-model.js";

const s=graphSettings();
const row=(actual,pb,other,best,gameActual=null,gamePb=null)=>({times:{realTime:{actual,best,comparisons:{"Personal Best":{split:pb},"Best Segments":{split:other}}},gameTime:{actual:gameActual,best:null,comparisons:{"Personal Best":{split:gamePb}}}}});
const v={phase:"Running",index:3,method:"RealTime",time:45,comparison:"Personal Best",rows:[row(8,10,7,8,7,9),row(null,20,16,9),row(34,30,24,10,29,27),row(null,40,33,10)]};

test("Graph provides all requested settings and clamps height",()=>{
 const fields=graphSchema(["Average Segments"]).flatMap(g=>g.fields),by=k=>fields.find(f=>f.key===k);
 assert.equal(s.liveGraph,true);assert.equal(s.flipGraph,false);assert.equal(s.showBestSegments,false);
 assert.equal(graphHeight(s),120);assert.equal(graphHeight({height:155}),155);
 assert.equal(graphHeight({height:-3}),24);assert.equal(graphHeight({height:900}),400);
 assert.equal(fieldEnabled(by("bestSegmentColor"),s),false);
 assert.equal(fieldEnabled(by("bestSegmentColor"),{...s,showBestSegments:true}),true);
 assert.ok(by("comparison").options.some(([k])=>k==="Average Segments"));
 assert.equal(fields.filter(f=>f.kind==="color").length,11);
 assert.equal(runLayoutHeight([{kind:"graph",height:155},{kind:"timer",height:72}]),227);
});
test("Graph uses elapsed split times and skips absent split times",()=>{
 const state=previewGraph(v,{...s,liveGraph:false,showBestSegments:true});
 assert.equal(state.points.length,3);
 assert.equal(state.points[0].x,0);
 assert.equal(state.points[1].x,8/34);
 assert.equal(state.points[2].x,1);
 assert.ok(state.points[1].y>state.middle); // ahead goes below zero
 assert.ok(state.points[2].y<state.middle);
 assert.equal(state.points[1].is_best_segment,true);
 assert.equal(state.points[2].is_best_segment,false);
 assert.equal(state.is_live_delta_active,false);
});
test("Graph switches comparison and timing method, live tail, flip, reset and ended state",()=>{
 const state=previewGraph(v,s);
 assert.equal(state.points.length,4);
 assert.equal(state.points[1].x,8/45);
 assert.equal(state.is_live_delta_active,true);
 assert.equal(state.points.at(-1).x,1);
 const flipped=previewGraph(v,{...s,flipGraph:true});
 assert.ok(Math.abs(flipped.middle+state.middle-1)<1e-10);
 assert.ok(flipped.points.every((p,i)=>Math.abs(p.y+state.points[i].y-1)<1e-10));
 const other=previewGraph(v,{...s,comparison:"Best Segments"});
 assert.ok(other.points[1].y<other.middle);
 const gt=previewGraph({...v,method:"GameTime",time:30},{...s,liveGraph:false});
 assert.equal(gt.points[1].x,7/29);
 assert.equal(previewGraph({...v,phase:"Ended",index:4},s).is_live_delta_active,false);
 const reset=previewGraph({...v,phase:"NotRunning"},s);
 assert.equal(reset.points.length,1);assert.equal(reset.middle,.5);
});
test("Graph chooses native results only if settings match the component",()=>{
 const nativeState={middle:.23,points:[],is_live_delta_active:false};
 const state=graphState({...v,graphs:[{settings:graphRequest(s),state:nativeState}]},s);
 assert.equal(state,nativeState);
 assert.notEqual(graphState({...v,graphs:[{settings:graphRequest(s),state:nativeState}]},{...s,flipGraph:true}),nativeState);
 assert.equal(graphState({...v,graphs:[{settings:graphRequest(s),state:nativeState}]},{...s,height:200,graphLinesColor:"#112233"}),nativeState);
});
test("Graph imports legacy colors/settings and appends to Media without changing defaults",()=>{
 assert.ok(COMPONENT_GROUPS.find(([name])=>name==="Media")[1].includes("graph"));
 const imported=legacyGraphFromValues({GraphHeight:"110",Comparison:"Best Segments",LiveGraph:"False",FlipGraph:"True",ShowBestSegments:"True",BehindGraphColor:"FF112233",GraphColor:"FF998877",GraphLinesColor:"FF123456",PartialFillColorBehind:"80123456",CompleteFillColorAhead:"FFABCDEF",GraphGoldColor:"FFAA9900"});
 const layout=normalizeLayout({components:[{kind:"timer"},{kind:"unsupported",legacyPath:"Components/LiveSplit.Graph.dll",settings:imported}]});
 const c=layout.components[1];assert.equal(c.kind,"graph");assert.equal(c.settings.height,110);
 assert.equal(c.settings.behindBackgroundColor,"#112233FF");assert.equal(c.settings.graphLinesColor,"#998877FF");assert.equal(c.settings.separatorsColor,"#123456FF");assert.equal(c.settings.bestSegmentColor,"#AA9900FF");
 assert.equal(c.settings.partialBehindColor,"#12345680");assert.equal(c.settings.completeAheadColor,"#ABCDEFFF");assert.equal(c.settings.flipGraph,true);
 assert.deepEqual(normalizeLayout(JSON.parse(JSON.stringify(layout))),layout);
 assert.equal(appendComponent(layout.components,"graph").at(-1).kind,"graph");
 assert.ok(!normalizeLayout().components.some(c=>c.kind==="graph"));
 let displayed;const edit=createLayoutEditSession(layout,(layout,persist)=>{displayed={layout,persist};});
 edit.preview([{kind:"graph",settings:{height:190}}]);
 assert.equal(displayed.layout.components[0].settings.height,190);assert.equal(displayed.persist,false);edit.finish();assert.equal(displayed.layout,layout);
});
test("Graph canvas paints both background and fill colors, live fill, separators and gold",()=>{
 const log=[],ctx=new Proxy({},{
  get:(o,k)=>k in o?o[k]:(...args)=>log.push([k,...args]),
  set:(o,k,v)=>{o[k]=v;log.push([k,v]);return true;}
 });
 const c={...s,showBestSegments:true,completeAheadColor:"#123456",completeBehindColor:"#654321",partialAheadColor:"#abcdef",partialBehindColor:"#fedcba"};
 const state={middle:.5,horizontal_grid_lines:[.25,.75],vertical_grid_lines:[.5],is_live_delta_active:true,points:[{x:0,y:.5},{x:.4,y:.8,is_best_segment:true},{x:1,y:.2}]};
 paintGraph(ctx,300,80,state,c);
 for(const color of [c.behindBackgroundColor,c.aheadBackgroundColor,c.completeAheadColor,c.completeBehindColor,c.partialAheadColor,c.partialBehindColor,c.bestSegmentColor])assert.ok(log.some(e=>e[0]==="fillStyle"&&e[1]===color));
 assert.ok(log.some(e=>e[0]==="strokeStyle"&&e[1]===c.separatorsColor));
 assert.ok(log.some(e=>e[0]==="strokeStyle"&&e[1]===c.shadowsColor));
 assert.equal(log.filter(e=>e[0]==="clip").length,4);
 const canvas={width:0,height:0,getBoundingClientRect:()=>({width:300,height:80}),getContext:()=>ctx};
 renderGraph(canvas,state,c);const n=log.length;renderGraph(canvas,state,c);assert.equal(log.length,n);
 assert.equal(canvas.width,300);assert.equal(canvas.height,80);
});
