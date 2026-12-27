// Delta compares cumulative split times, not the duration of a single segment.
import {comparisonOptions,formatColumn} from "./splits-model.js";
import {comparisonTimeHeight} from "./comparison-time-model.js";
import {backgroundRow} from "./timer-model.js";
const f=(key,label,kind,value,extra={})=>({key,label,kind,value,...extra});
const check=(key,label,value=false,extra={})=>f(key,label,"check",value,extra);
const select=(key,label,value,options)=>f(key,label,"select",value,{options});
const color=(key,label,value,depends)=>f(key,label,"color",value,{depends});
const backgrounds=[["plain","Plain"],["vertical","Vertical Gradient"],["horizontal","Horizontal Gradient"],["transparent","Transparent"]];
const accuracy=[["0","Seconds"],["1","Tenths"],["2","Hundredths"],["3","Milliseconds"]];

export function deltaSchema(comparisons=[],layout={}){
 return [
  {label:"",fields:[
   ...backgroundRow("Background Color",select("backgroundMode","Background Type","transparent",backgrounds),color("backgroundColor","Background Color",layout.base||"#202020"),color("backgroundColor2","Second Color",layout.row||"#2a2a2a")),
   select("comparison","Comparison","current",comparisonOptions(comparisons)),
   check("twoRows","Display 2 Rows")
  ]},
  {label:"Delta Accuracy",fields:[check("dropDecimals","Drop Decimals When More Than 1 Minute",true),select("deltaAccuracy","Accuracy","1",accuracy)]},
  {label:"Text",fields:[
   check("overrideTextColor","Override Layout Settings"),color("textColor","Color",layout.text||"#eeeeee",["overrideTextColor",true]),
   check("overrideLabel","Override Default Label"),check("differentLabelWhenAhead","Different Label When Ahead",false,{depends:["overrideLabel",true]}),
   f("label","Label","text","",{depends:["overrideLabel",true]}),
   f("labelWhenAhead","Label When Ahead","text","",{dependsAll:[["overrideLabel",true],["differentLabelWhenAhead",true]]})
  ]}
 ];
}
export function deltaSettings(raw={},layout={}){
 const out={...raw};
 for(const f of deltaSchema([],layout).flatMap(g=>g.fields)){
  const v=out[f.key];
  if(f.kind==="check")out[f.key]=typeof v==="boolean"?v:f.value;
  else if(f.kind==="color")out[f.key]=typeof v==="string"&&/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)?v:f.value;
  else if(f.kind==="text")out[f.key]=typeof v==="string"?v.slice(0,200):f.value;
  else out[f.key]=f.options.some(([key])=>key===v)||(f.key==="comparison"&&typeof v==="string"&&v.length>0&&v.length<200)?v:f.value;
 }
 return out;
}
export const deltaHeight=comparisonTimeHeight;

export function deltaComponent(view,c){
 const comparison=c.comparison==="current"?view.comparison:c.comparison;
 const rows=view.rows??[],method=view.method==="GameTime"?"gameTime":"realTime";
 const selected=comparison===view.comparison;
 const data=i=>rows[i]?.times?.[method];
 const target=i=>{
  const comparisons=data(i)?.comparisons;
  return comparisons&&Object.hasOwn(comparisons,comparison)?comparisons[comparison]?.split:selected?rows[i]?.target:null;
 };
 const actual=i=>data(i)?data(i).actual:rows[i]?.actual;
 let value=null,prior=null,live=false;
 if(view.phase!=="NotRunning"){
  const end=view.phase==="Ended"?rows.length:Math.max(0,Math.min(rows.length,view.index??0));
  // Skipped and unmeasured splits cannot be treated as zero.
  for(let i=end-1;i>=0;i--){
   const a=actual(i),b=target(i);
   if(!Number.isFinite(a)||!Number.isFinite(b))continue;
   if(value===null)value=a-b;
   else{prior=a-b;break;}
  }
  // Carry the last completed delta until the current segment starts losing
  // time against the comparison. Then expose the growing loss live.
  if(["Running","Paused"].includes(view.phase)&&end<rows.length){
   const t=view.timerDetails?.[method]?.time??view.time,b=target(end);
   if(Number.isFinite(t)&&Number.isFinite(b)){
    const candidate=t-b;
    if(candidate>(value??0)){prior=value??0;value=candidate;live=true;}
   }
  }
  if(value!==null&&prior===null)prior=0;
 }
 const label=c.overrideLabel?(c.differentLabelWhenAhead&&value!==null&&value<0?c.labelWhenAhead:c.label):(c.comparison==="current"?"Delta":"Delta ("+comparison+")");
 return {label,value,prior,live,text:view.phase==="NotRunning"?"":value===null?"—":formatColumn(value,true,c)};
}

export function legacyDeltaSettings(xml){
 if(typeof DOMParser==="undefined"||!xml)return {};
 const root=new DOMParser().parseFromString(xml,"application/xml").documentElement;
 const s=root.localName==="Settings"?root:[...root.children].find(n=>n.localName==="Settings");
 return s?legacyDeltaFromValues(Object.fromEntries([...s.children].map(n=>[n.localName,n.textContent.trim()]))):{};
}
export function legacyDeltaFromValues(values){
 const out={},set=(key,names,convert)=>{for(const n of names)if(values[n]!==undefined){const v=convert(values[n]);if(v!==undefined)out[key]=v;break;}};
 const bool=x=>/^true$/i.test(x)?true:/^false$/i.test(x)?false:undefined;
 const col=x=>/^[0-9a-f]{8}$/i.test(x)?"#"+x.slice(2)+x.slice(0,2):/^[0-9a-f]{6}$/i.test(x)?"#"+x:undefined;
 set("backgroundColor",["BackgroundColor"],col);set("backgroundColor2",["BackgroundColor2"],col);
 set("backgroundMode",["BackgroundGradient"],x=>/vertical/i.test(x)?"vertical":/horizontal/i.test(x)?"horizontal":/transparent/i.test(x)?"transparent":"plain");
 set("comparison",["Comparison"],x=>/^(current comparison|current)$/i.test(x)?"current":x);
 set("twoRows",["Display2Rows"],bool);
 set("dropDecimals",["DropDecimals","DeltaDropDecimals"],bool);
 set("deltaAccuracy",["DeltaAccuracy","Accuracy"],x=>({seconds:"0",tenths:"1",hundredths:"2",milliseconds:"3"})[x.toLowerCase()]??(/^[0-3]$/.test(x)?x:undefined));
 set("overrideTextColor",["OverrideTextColor","OverrideLabelColor"],bool);set("textColor",["TextColor","LabelColor"],col);
 set("overrideLabel",["OverrideDefaultLabel","OverrideLabel"],bool);
 set("differentLabelWhenAhead",["DifferentLabelWhenAhead","ShowDifferentLabelWhenAhead"],bool);
 set("label",["Label","DefaultLabel"],x=>x);set("labelWhenAhead",["LabelWhenAhead","AheadLabel"],x=>x);
 return out;
}
