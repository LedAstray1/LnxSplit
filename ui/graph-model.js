import {comparisonOptions} from "./splits-model.js";
const MIN_HEIGHT=24,MAX_HEIGHT=400;
const check=(key,label,value)=>({key,label,kind:"check",value});
const color=(key,label,value,depends)=>({key,label,kind:"color",value,...(depends?{depends}:{})});
export function graphSchema(comparisons=[]){
 return [
  {label:"",fields:[
   {key:"comparison",label:"Comparison",kind:"select",value:"current",options:comparisonOptions(comparisons)},
   {key:"height",label:"Height",kind:"slider",value:120,min:MIN_HEIGHT,max:MAX_HEIGHT}
  ]},
  {label:"",columns:2,fields:[
   color("behindBackgroundColor","Behind Background Color","#732828"),
   color("partialBehindColor","Partial Fill Color (Behind)","#ffffff19"),
   color("aheadBackgroundColor","Ahead Background Color","#287334"),
   color("completeBehindColor","Complete Fill Color (Behind)","#ffffff32"),
   color("gridLinesColor","Gridlines Color","#00000050"),
   color("partialAheadColor","Partial Fill Color (Ahead)","#ffffff19"),
   color("graphLinesColor","Main Graph Color","#ffffff"),
   color("completeAheadColor","Complete Fill Color (Ahead)","#ffffff32"),
   color("shadowsColor","Shadows Color","#00000038"),
   color("separatorsColor","Separators Color","#ffffff"),
   check("showBestSegments","Show Best Segments",false),
   color("bestSegmentColor","Best Segment Color","#d8af1f",["showBestSegments",true]),
   check("liveGraph","Live Graph",true),
   check("flipGraph","Flip Graph",false)
  ]}
 ];
}
export function graphSettings(raw={}){
 const out={...raw};
 for(const f of graphSchema().flatMap(g=>g.fields)){
  const v=raw[f.key];
  if(f.kind==="check")out[f.key]=typeof v==="boolean"?v:f.value;
  else if(f.kind==="color")out[f.key]=typeof v==="string"&&/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)?v:f.value;
  else if(f.kind==="slider")out[f.key]=Number.isFinite(v)?Math.round(Math.max(f.min,Math.min(f.max,v))):f.value;
  else out[f.key]=typeof v==="string"&&v.length>0&&v.length<200?v:f.value;
 }
 return out;
}
export const graphHeight=c=>graphSettings(c).height;
export function graphRequest(c){return {comparison:c.comparison,liveGraph:c.liveGraph,flipGraph:c.flipGraph,showBestSegments:c.showBestSegments};}
export const graphKey=c=>JSON.stringify([c.comparison,c.liveGraph,c.flipGraph,c.showBestSegments]);
const clamp=x=>Math.max(0,Math.min(1,x));
const point=(x,y,gold=false)=>({x,y,is_best_segment:gold});
const empty=()=>({points:[point(0,.5)],middle:.5,horizontal_grid_lines:[.25,.75],vertical_grid_lines:[.25,.5,.75],is_live_delta_active:false});
export function graphState(view,c){
 // The native state is derived directly from livesplit-core. Use the local
 // model for the browser preview and for the initial frame of a settings edit.
 const frame=view.graphs?.find(g=>graphKey(g.settings)===graphKey(c));
 return frame?.state??previewGraph(view,c);
}
export function previewGraph(v,c){
 const rows=v.rows??[],key=v.method==="GameTime"?"gameTime":"realTime";
 if(v.phase==="NotRunning"||!rows.length)return empty();
 const comparison=c.comparison==="current"?v.comparison:c.comparison;
 const data=i=>rows[i]?.times?.[key];
 const actual=i=>data(i)?data(i).actual:rows[i]?.actual;
 const target=i=>data(i)?.comparisons?.[comparison]?.split??(comparison===v.comparison?rows[i]?.target:null);
 const best=i=>data(i)?data(i).best:rows[i]?.best;
 const end=v.phase==="Ended"?rows.length:Math.max(0,Math.min(rows.length,v.index??0));
 const raw=[{time:0,delta:0,gold:false}];let lastTime=0;
 for(let i=0;i<end;i++){
  const a=actual(i),t=target(i);
  if(!Number.isFinite(a))continue;
  lastTime=a;
  if(!Number.isFinite(t))continue;
  const previous=i===0?0:actual(i-1);
  const gold=c.showBestSegments&&Number.isFinite(previous)&&Number.isFinite(best(i))&&a-previous<=best(i)+1e-6;
  raw.push({time:a,delta:a-t,gold});
 }
 const clock=v.timerDetails?.[key]?.time??v.time;
 const duration=c.liveGraph&&Number.isFinite(clock)?clock:lastTime;
 if(!(duration>0))return empty();
 let live=false;
 if(c.liveGraph&&v.phase!=="Ended"&&end<rows.length&&Number.isFinite(clock)&&Number.isFinite(target(end))){
  const delta=clock-target(end),minimum=Math.min(...raw.map(p=>p.delta));
  if(delta>minimum){raw.push({time:duration,delta,gold:false});live=true;}
 }
 // Keep a small range around zero so a tiny difference doesn't fill the
 // entire graph; grid steps follow 1/2/5 and scale with actual elapsed time.
 let lo=Math.min(0,...raw.map(p=>p.delta)),hi=Math.max(0,...raw.map(p=>p.delta));
 if(hi===lo){hi=1;lo=-1;}
 const padding=Math.max(.2,(hi-lo)*.12);lo-=padding;hi+=padding;
 const y=d=>clamp(c.flipGraph?(d-lo)/(hi-lo):(hi-d)/(hi-lo));
 const grid=(min,max,count,convert)=>{
  const range=max-min;if(!(range>0))return [];
  const rough=range/count,power=10**Math.floor(Math.log10(rough));
  const step=[1,2,5,10].map(n=>n*power).find(n=>n>=rough)??10*power;
  const lines=[];for(let n=Math.ceil(min/step);n*step<max&&lines.length<30;n++){
   const x=n*step;if(x>min&&x!==0)lines.push(convert(x));
  }return lines;
 };
 return {points:raw.map(p=>point(clamp(p.time/duration),y(p.delta),p.gold)),middle:y(0),horizontal_grid_lines:grid(lo,hi,4,y),vertical_grid_lines:grid(0,duration,6,t=>t/duration),is_live_delta_active:live};
}
export function legacyGraphFromValues(values){
 const out={},set=(key,aliases,parser)=>{for(const alias of aliases){if(values[alias]!==undefined){const v=parser(values[alias]);if(v!==undefined)out[key]=v;break;}}};
 const bool=v=>/^true$/i.test(v)?true:/^false$/i.test(v)?false:undefined;
 const col=v=>/^[0-9a-f]{8}$/i.test(v)?"#"+v.slice(2)+v.slice(0,2):/^[0-9a-f]{6}$/i.test(v)?"#"+v:undefined;
 set("comparison",["Comparison","ComparisonOverride"],v=>/^(current comparison|current)$/i.test(v)?"current":v);
 set("height",["Height","GraphHeight"],v=>v!==""&&Number.isFinite(+v)?+v:undefined);
 for(const [key,aliases] of Object.entries({showBestSegments:["ShowBestSegments"],liveGraph:["LiveGraph"],flipGraph:["FlipGraph"]}))set(key,aliases,bool);
 for(const [key,aliases] of Object.entries({
  behindBackgroundColor:["BehindGraphColor","BehindBackgroundColor"],aheadBackgroundColor:["AheadGraphColor","AheadBackgroundColor"],
  gridLinesColor:["GridlinesColor","GridLinesColor"],graphLinesColor:["GraphColor","MainGraphColor","GraphLineColor"],
  shadowsColor:["ShadowsColor","ShadowColor"],separatorsColor:["GraphLinesColor","SeparatorsColor","SeparatorColor"],
  bestSegmentColor:["GraphGoldColor","BestSegmentColor"],
  partialBehindColor:["PartialFillColorBehind","PartialFillBehindColor","BehindPartialFillColor","PartialFillColor"],
  completeBehindColor:["CompleteFillColorBehind","CompleteFillBehindColor","BehindCompleteFillColor","CompleteFillColor"],
  partialAheadColor:["PartialFillColorAhead","PartialFillAheadColor","AheadPartialFillColor","PartialFillColor"],
  completeAheadColor:["CompleteFillColorAhead","CompleteFillAheadColor","AheadCompleteFillColor","CompleteFillColor"]
 }))set(key,aliases,col);
 return out;
}
export function legacyGraphSettings(xml){
 if(typeof DOMParser==="undefined"||!xml)return {};
 const root=new DOMParser().parseFromString(xml,"application/xml").documentElement;
 const s=root.localName==="Settings"?root:[...root.children].find(n=>n.localName==="Settings");
 return s?legacyGraphFromValues(Object.fromEntries([...s.children].map(n=>[n.localName,n.textContent.trim()]))):{};
}
