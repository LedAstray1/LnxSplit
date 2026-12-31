// Comparison Time is an information component. The timer engine already
// provides every comparison's split and single-segment time for both methods.
import {layoutFont,GLOBAL_DEFAULTS} from "./global-layout-model.js";
import {backgroundRow,selectedMethod,timerParts} from "./timer-model.js";
import {comparisonOptions,methods} from "./splits-model.js";
const f=(key,label,kind,value,extra={})=>({key,label,kind,value,...extra});
const select=(key,label,value,options)=>f(key,label,"select",value,{options});
const check=(key,label,value)=>f(key,label,"check",value);
const color=(key,label,value,depends)=>f(key,label,"color",value,{depends});
const choices=(...pairs)=>pairs;
const backgrounds=choices(["plain","Plain"],["vertical","Vertical Gradient"],["horizontal","Horizontal Gradient"],["transparent","Transparent"]);
const accuracy=choices(["0","Seconds"],["1","Tenths"],["2","Hundredths"],["3","Milliseconds"]);
const timeTypes=choices(["final","Final Time"],["split","Split Time"],["segment","Segment Time"]);

export function comparisonTimeSchema(comparisons=[],layout={}){
 return [
  {label:"",fields:[
   ...backgroundRow("Background Color",select("backgroundMode","Background Type","transparent",backgrounds),color("backgroundColor","Background Color",layout.base||"#202020"),color("backgroundColor2","Second Color",layout.row||"#2a2a2a")),
   select("comparison","Comparison","current",comparisonOptions(comparisons)),
   select("method","Timing Method","current",methods),
   check("twoRows","Display 2 Rows",false)
  ]},
  {label:"Text Color",fields:[check("overrideTextColor","Override Layout Settings",false),color("textColor","Color",layout.text||"#eeeeee",["overrideTextColor",true])]},
  {label:"Time",fields:[check("overrideTimeColor","Override Layout Settings",false),color("timeColor","Color",layout.text||"#eeeeee",["overrideTimeColor",true]),select("accuracy","Accuracy","0",accuracy),select("type","Type","final",timeTypes)]}
 ];
}
export function comparisonTimeSettings(raw={},layout={}){
 const out={...raw};
 for(const f of comparisonTimeSchema([],layout).flatMap(g=>g.fields)){
  const v=out[f.key];
  if(f.kind==="check")out[f.key]=typeof v==="boolean"?v:f.value;
  else if(f.kind==="color")out[f.key]=typeof v==="string"&&/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)?v:f.value;
  else out[f.key]=f.options.some(([k])=>k===v)||(f.key==="comparison"&&typeof v==="string"&&v.length>0&&v.length<200)?v:f.value;
 }
 return out;
}
export function comparisonTimeHeight(c,layout=GLOBAL_DEFAULTS,lineHeight=1.1){
 const text=layoutFont(layout,"text").size,time=layoutFont(layout,"times").size;
 return c.twoRows?Math.max(48,Math.ceil((text+time)*lineHeight+8)):Math.max(28,Math.ceil(Math.max(text,time)*lineHeight+8));
}

export function comparisonTime(view,c){
 const name=c.comparison==="current"?view.comparison:c.comparison;
 const rows=view.rows??[],method=selectedMethod(view,c);
 const last=rows.length-1, index=c.type==="final"?last:Math.min(last,Math.max(0,view.index??0));
 const values=rows[index]?.times?.[method==="GameTime"?"gameTime":"realTime"]?.comparisons;
 const entry=values&&Object.hasOwn(values,name)?values[name]:null;
 const time=entry?.[c.type==="segment"?"segment":"split"];
 const label=(name||"Comparison")+(c.type==="split"?" (Split)":c.type==="segment"?" (Segment)":"");
 return {label,value:Number.isFinite(time)?time:null,text:timerParts(time,"minutes",c.accuracy).join("")};
}

export function legacyComparisonTimeSettings(xml){
 if(typeof DOMParser==="undefined"||!xml)return {};
 const root=new DOMParser().parseFromString(xml,"application/xml").documentElement;
 const s=root.localName==="Settings"?root:[...root.children].find(n=>n.localName==="Settings");
 return s?legacyComparisonTimeFromValues(Object.fromEntries([...s.children].map(n=>[n.localName,n.textContent.trim()]))):{};
}
export function legacyComparisonTimeFromValues(values){
 const out={},set=(key,names,convert)=>{for(const n of names)if(values[n]!==undefined){const v=convert(values[n]);if(v!==undefined)out[key]=v;break;}};
 const bool=x=>/^true$/i.test(x)?true:/^false$/i.test(x)?false:undefined;
 const col=x=>/^[0-9a-f]{8}$/i.test(x)?"#"+x.slice(2)+x.slice(0,2):/^[0-9a-f]{6}$/i.test(x)?"#"+x:undefined;
 set("backgroundColor",["BackgroundColor"],col);set("backgroundColor2",["BackgroundColor2"],col);
 set("backgroundMode",["BackgroundGradient"],x=>/vertical/i.test(x)?"vertical":/horizontal/i.test(x)?"horizontal":/transparent/i.test(x)?"transparent":"plain");
 set("comparison",["Comparison"],x=>/^(current comparison|current)$/i.test(x)?"current":x);
 set("method",["TimingMethod"],x=>/game/i.test(x)?"GameTime":/real/i.test(x)?"RealTime":"current");
 set("twoRows",["Display2Rows"],bool);
 set("overrideTextColor",["OverrideTextColor","OverrideTextColors","OverrideLabelColor"],bool);
 set("textColor",["TextColor","LabelColor"],col);
 set("overrideTimeColor",["OverrideTimeColor","OverrideTimeColors"],bool);set("timeColor",["TimeColor"],col);
 set("accuracy",["Accuracy","TimeAccuracy"],x=>({seconds:"0",tenths:"1",hundredths:"2",milliseconds:"3"})[x.toLowerCase()]);
 set("type",["Type","TimeType","ComparisonTimeType"],x=>/segment/i.test(x)?"segment":/split/i.test(x)?"split":/final/i.test(x)?"final":undefined);
 return out;
}
