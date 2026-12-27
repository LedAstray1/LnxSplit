// Possible Time Save uses the active timing method and comparison's segment
// times. A comparison faster than an individual gold never contributes negative savings.
import {comparisonOptions} from "./splits-model.js";
import {comparisonTimeHeight} from "./comparison-time-model.js";
import {backgroundRow,timerParts} from "./timer-model.js";
const f=(key,label,kind,value,extra={})=>({key,label,kind,value,...extra});
const check=(key,label,value=false)=>f(key,label,"check",value);
const select=(key,label,value,options)=>f(key,label,"select",value,{options});
const color=(key,label,value,depends)=>f(key,label,"color",value,{depends});
const backgrounds=[["plain","Plain"],["vertical","Vertical Gradient"],["horizontal","Horizontal Gradient"],["transparent","Transparent"]];
const accuracy=[["0","Seconds"],["1","Tenths"],["2","Hundredths"],["3","Milliseconds"]];

export function possibleTimeSaveSchema(comparisons=[],layout={}){
 return [
  {label:"",fields:[
   ...backgroundRow("Background Color",select("backgroundMode","Background Type","transparent",backgrounds),color("backgroundColor","Background Color",layout.base||"#202020"),color("backgroundColor2","Second Color",layout.row||"#2a2a2a")),
   select("comparison","Comparison","current",comparisonOptions(comparisons)),
   check("twoRows","Display 2 Rows"),check("showTotal","Show Total Possible Time Save")
  ]},
  {label:"Text Color",fields:[check("overrideTextColor","Override Layout Settings"),color("textColor","Color",layout.text||"#eeeeee",["overrideTextColor",true])]},
  {label:"Time",fields:[check("overrideTimeColor","Override Layout Settings"),color("timeColor","Color",layout.text||"#eeeeee",["overrideTimeColor",true])]},
  {label:"Accuracy",fields:[check("dropDecimals","Drop Decimals When More Than 1 Minute"),select("accuracy","Accuracy","2",accuracy)]}
 ];
}
export function possibleTimeSaveSettings(raw={},layout={}){
 const out={...raw};
 for(const f of possibleTimeSaveSchema([],layout).flatMap(g=>g.fields)){
  const v=out[f.key];
  if(f.kind==="check")out[f.key]=typeof v==="boolean"?v:f.value;
  else if(f.kind==="color")out[f.key]=typeof v==="string"&&/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)?v:f.value;
  else out[f.key]=f.options.some(([key])=>key===v)||(f.key==="comparison"&&typeof v==="string"&&v.length>0&&v.length<200)?v:f.value;
 }
 return out;
}
export const possibleTimeSaveHeight=comparisonTimeHeight;

export function possibleTimeSave(view,c){
 const rows=view.rows??[],key=view.method==="GameTime"?"gameTime":"realTime";
 const comparison=c.comparison==="current"?view.comparison:c.comparison;
 const start=view.phase==="Ended"?rows.length:Math.max(0,Math.min(rows.length,view.index??0));
 const running=["Running","Paused"].includes(view.phase);
 const methodData=i=>rows[i]?.times?.[key];
 const comparisonData=i=>{
  const comparisons=methodData(i)?.comparisons;
  return comparisons&&Object.hasOwn(comparisons,comparison)?comparisons[comparison]:null;
 };
 function segment(i){
  const data=methodData(i),entry=comparisonData(i);
  const best=data?data.best:rows[i]?.best;
  // The engine supplies the comparison's single-segment time. Only use the
  // cumulative fallback for views that have no per-method data at all.
  let target=entry?.segment;
  if(!data&&comparison===view.comparison){
   const previous=i===0?0:rows[i-1]?.target,cumulative=rows[i]?.target;
   if(Number.isFinite(previous)&&Number.isFinite(cumulative))target=cumulative-previous;
  }
  if(!Number.isFinite(best)||!Number.isFinite(target)||best<0||target<0)return null;
  let fastest=best;
  if(running&&i===start){
   // After a skipped split the measured live interval may span multiple
   // segments; do not compare it against this segment's individual gold.
   const prev=i>0?(methodData(i-1)?methodData(i-1).actual:rows[i-1]?.actual):0;
   if(Number.isFinite(prev)){
    const details=view.timerDetails?.[key];
    const elapsed=details?.segmentTime??(Number.isFinite(view.time)?view.time-prev:null);
    if(Number.isFinite(elapsed))fastest=Math.max(best,elapsed);
   }
  }
  return Math.max(0,target-fastest);
 }
 let value=null;
 if(c.showTotal){
  if(start===rows.length&&view.phase==="Ended")value=0;
  else for(let i=start;i<rows.length;i++){const save=segment(i);if(save!==null)value=(value??0)+save;}
 }else if(start<rows.length)value=segment(start);
 const label=(c.showTotal?"Total Possible Time Save":"Possible Time Save")+(c.comparison!=="current"?" ("+comparison+")":"");
 const digits=c.dropDecimals&&value>=60?"0":c.accuracy;
 return {label,value,text:view.phase==="NotRunning"?"":value===null?"—":timerParts(value,"compact",digits).join("")};
}
export function legacyPossibleTimeSaveSettings(xml){
 if(typeof DOMParser==="undefined"||!xml)return {};
 const root=new DOMParser().parseFromString(xml,"application/xml").documentElement;
 const s=root.localName==="Settings"?root:[...root.children].find(n=>n.localName==="Settings");
 return s?legacyPossibleTimeSaveFromValues(Object.fromEntries([...s.children].map(n=>[n.localName,n.textContent.trim()]))):{};
}
export function legacyPossibleTimeSaveFromValues(values){
 const out={},set=(key,names,convert)=>{for(const n of names)if(values[n]!==undefined){const v=convert(values[n]);if(v!==undefined)out[key]=v;break;}};
 const bool=x=>/^true$/i.test(x)?true:/^false$/i.test(x)?false:undefined;
 const col=x=>/^[0-9a-f]{8}$/i.test(x)?"#"+x.slice(2)+x.slice(0,2):/^[0-9a-f]{6}$/i.test(x)?"#"+x:undefined;
 set("backgroundColor",["BackgroundColor"],col);set("backgroundColor2",["BackgroundColor2"],col);
 set("backgroundMode",["BackgroundGradient"],x=>/vertical/i.test(x)?"vertical":/horizontal/i.test(x)?"horizontal":/transparent/i.test(x)?"transparent":"plain");
 set("comparison",["Comparison"],x=>/^(current comparison|current)$/i.test(x)?"current":x);
 set("twoRows",["Display2Rows"],bool);
 set("showTotal",["ShowTotalPossibleTimeSave","TotalPossibleTimeSave","ShowTotal"],bool);
 set("overrideTextColor",["OverrideTextColor","OverrideLabelColor"],bool);set("textColor",["TextColor","LabelColor"],col);
 set("overrideTimeColor",["OverrideTimeColor"],bool);set("timeColor",["TimeColor"],col);
 set("dropDecimals",["DropDecimals","DropDecimalsWhenMoreThan1Minute"],bool);
 set("accuracy",["Accuracy","TimeAccuracy"],x=>({seconds:"0",tenths:"1",hundredths:"2",milliseconds:"3"})[x.toLowerCase()]??(/^[0-3]$/.test(x)?x:undefined));
 return out;
}
