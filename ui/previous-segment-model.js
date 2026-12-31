// Previous Segment measures the difference over the last measured interval,
// not the cumulative split delta. During an actively lost segment it shows
// the loss live, using the same selected comparison and timing method.
import {comparisonOptions,formatColumn} from "./splits-model.js";
import {comparisonTimeHeight} from "./comparison-time-model.js";
import {backgroundRow,timerParts} from "./timer-model.js";
const f=(key,label,kind,value,extra={})=>({key,label,kind,value,...extra});
const check=(key,label,value=false)=>f(key,label,"check",value);
const select=(key,label,value,options,extra={})=>f(key,label,"select",value,{options,...extra});
const color=(key,label,value,depends)=>f(key,label,"color",value,{depends});
const backgrounds=[["plain","Plain"],["vertical","Vertical Gradient"],["horizontal","Horizontal Gradient"],["transparent","Transparent"]];
const accuracy=[["0","Seconds"],["1","Tenths"],["2","Hundredths"],["3","Milliseconds"]];

export function previousSegmentSchema(comparisons=[],layout={}){
 return [
  {label:"",fields:[
   ...backgroundRow("Background Color",select("backgroundMode","Background Type","transparent",backgrounds),color("backgroundColor","Background Color",layout.base||"#202020"),color("backgroundColor2","Second Color",layout.row||"#2a2a2a")),
   select("comparison","Comparison","current",comparisonOptions(comparisons)),check("twoRows","Display 2 Rows")
  ]},
  {label:"Text Color",fields:[check("overrideTextColor","Override Layout Settings"),color("textColor","Color",layout.text||"#eeeeee",["overrideTextColor",true])]},
  {label:"Delta Accuracy",fields:[check("dropDecimals","Drop Decimals When More Than 1 Minute",true),select("deltaAccuracy","Accuracy","1",accuracy)]},
  {label:"Possible Time Save",fields:[check("showPossibleTimeSave","Show Possible Time Save"),select("possibleTimeSaveAccuracy","Accuracy","1",accuracy,{depends:["showPossibleTimeSave",true]})]}
 ];
}
export function previousSegmentSettings(raw={},layout={}){
 const out={...raw};
 for(const f of previousSegmentSchema([],layout).flatMap(g=>g.fields)){
  const v=out[f.key];
  if(f.kind==="check")out[f.key]=typeof v==="boolean"?v:f.value;
  else if(f.kind==="color")out[f.key]=typeof v==="string"&&/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)?v:f.value;
  else out[f.key]=f.options.some(([key])=>key===v)||(f.key==="comparison"&&typeof v==="string"&&v.length>0&&v.length<200)?v:f.value;
 }
 return out;
}
export const previousSegmentHeight=(c,layout)=>comparisonTimeHeight(c,layout,1.25);

export function previousSegment(view,c){
 const rows=view.rows??[],key=view.method==="GameTime"?"gameTime":"realTime";
 const comparison=c.comparison==="current"?view.comparison:c.comparison;
 const labelFor=live=>(live?"Live Segment":"Previous Segment")+(c.comparison==="current"?"":" ("+comparison+")");
 if(view.phase==="NotRunning")return {label:labelFor(false),value:null,save:null,live:false,gold:false,text:""};
 const end=view.phase==="Ended"?rows.length:Math.max(0,Math.min(rows.length,view.index??0));
 const data=i=>rows[i]?.times?.[key];
 const actual=i=>i<0?0:data(i)?data(i).actual:rows[i]?.actual;
 const target=i=>{
  if(i<0)return 0;
  const comparisons=data(i)?.comparisons;
  return comparisons&&Object.hasOwn(comparisons,comparison)?comparisons[comparison]?.split:comparison===view.comparison?rows[i]?.target:null;
 };
 const best=i=>data(i)?data(i).best:rows[i]?.best;
 // The previous measured boundary can span a skipped or missing split, but
 // only measured cumulative pairs may be subtracted from one another.
 function boundary(before){
  for(let i=before-1;i>=0;i--)if(Number.isFinite(actual(i))&&Number.isFinite(target(i)))return i;
  return -1;
 }
 function measure(i,a){
  const p=boundary(i),t=target(i);
  if(!Number.isFinite(a)||!Number.isFinite(t))return null;
  const elapsed=a-actual(p),expected=t-target(p);
  const bests=rows.slice(p+1,i+1).map((_,j)=>best(p+1+j));
  const sumBest=bests.length&&bests.every(b=>Number.isFinite(b)&&b>=0)?bests.reduce((s,b)=>s+b,0):null;
  return {value:elapsed-expected,save:sumBest===null?null:Math.max(0,expected-sumBest),gold:p===i-1&&sumBest!==null&&Number.isFinite(actual(i))&&elapsed<=sumBest+1e-6};
 }
 let measured=null,live=false;
 const i=boundary(end);
 if(i>=0)measured=measure(i,actual(i));
 if(["Running","Paused"].includes(view.phase)&&end<rows.length){
  const detail=view.timerDetails?.[key],t=detail?detail.time:view.time;
  const current=measure(end,t);
  if(current&&current.value>0){measured={...current,gold:false};live=true;}
 }
 const value=measured?.value??null,save=measured?.save??null;
 let text=value===null?"—":formatColumn(value,true,c);
 if(value!==null&&c.showPossibleTimeSave&&save!==null)text+=" / "+timerParts(save,"compact",c.possibleTimeSaveAccuracy).join("");
 return {label:labelFor(live),value,save,live,gold:!!measured?.gold,text};
}
export function legacyPreviousSegmentSettings(xml){
 if(typeof DOMParser==="undefined"||!xml)return {};
 const root=new DOMParser().parseFromString(xml,"application/xml").documentElement;
 const s=root.localName==="Settings"?root:[...root.children].find(n=>n.localName==="Settings");
 return s?legacyPreviousSegmentFromValues(Object.fromEntries([...s.children].map(n=>[n.localName,n.textContent.trim()]))):{};
}
export function legacyPreviousSegmentFromValues(values){
 const out={},set=(key,names,convert)=>{for(const n of names)if(values[n]!==undefined){const v=convert(values[n]);if(v!==undefined)out[key]=v;break;}};
 const bool=x=>/^true$/i.test(x)?true:/^false$/i.test(x)?false:undefined;
 const col=x=>/^[0-9a-f]{8}$/i.test(x)?"#"+x.slice(2)+x.slice(0,2):/^[0-9a-f]{6}$/i.test(x)?"#"+x:undefined;
 const acc=x=>({seconds:"0",tenths:"1",hundredths:"2",milliseconds:"3"})[x.toLowerCase()]??(/^[0-3]$/.test(x)?x:undefined);
 set("backgroundColor",["BackgroundColor"],col);set("backgroundColor2",["BackgroundColor2"],col);
 set("backgroundMode",["BackgroundGradient"],x=>/vertical/i.test(x)?"vertical":/horizontal/i.test(x)?"horizontal":/transparent/i.test(x)?"transparent":"plain");
 set("comparison",["Comparison"],x=>/^(current comparison|current)$/i.test(x)?"current":x);
 set("twoRows",["Display2Rows"],bool);
 set("overrideTextColor",["OverrideTextColor","OverrideLabelColor"],bool);set("textColor",["TextColor","LabelColor"],col);
 set("dropDecimals",["DropDecimals","DeltaDropDecimals"],bool);set("deltaAccuracy",["DeltaAccuracy","Accuracy"],acc);
 set("showPossibleTimeSave",["ShowPossibleTimeSave"],bool);set("possibleTimeSaveAccuracy",["PossibleTimeSaveAccuracy","TimeSaveAccuracy"],acc);
 return out;
}
