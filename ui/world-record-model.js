import {comparisonTimeSchema,comparisonTimeSettings,legacyComparisonTimeFromValues} from "./comparison-time-model.js";
import {currentComparisonHeight} from "./current-comparison-model.js";
import {timerParts} from "./timer-model.js";

const omit=({comparison,method,type,accuracy,...settings})=>settings;
const check=(key,label,value=false)=>({key,label,kind:"check",value});
const select=(key,label,value,options)=>({key,label,kind:"select",value,options});
const timing=[["default","Default for Leaderboard"],["realtime","Real Time"],["realtime_noloads","Real Time Without Loads"],["ingame","Game Time"]];
const precision=[["leaderboard","From Leaderboard"],["seconds","Seconds"],["milliseconds","Milliseconds"]];
export function worldRecordSchema(layout={}){
 const [base,text,time]=comparisonTimeSchema([],layout);
 return [
  {...base,fields:base.fields.filter(f=>!["comparison","method","twoRows"].includes(f.key))},
  {label:"",columns:2,fields:[check("twoRows","Display 2 Rows"),check("centered","Centered Text",true)]},
  text,{...time,label:"Time Color",fields:time.fields.filter(f=>!["accuracy","type"].includes(f.key))},
  {label:"Filter Leaderboard By",columns:2,fields:[check("filterRegion","Region"),check("filterPlatform","Platform"),check("filterVariables","Variables"),check("filterSubcategories","Subcategories",true)]},
  {label:"",fields:[select("timing","Timing Method","default",timing)]},
  {label:"Precision",fields:[select("precision","Precision","leaderboard",precision)]}
 ];
}
export function worldRecordSettings(raw={},layout={}){
 const out=omit(comparisonTimeSettings(raw,layout));
 for(const f of worldRecordSchema(layout).flatMap(g=>g.fields)){
  if(f.kind==="check")out[f.key]=typeof raw[f.key]==="boolean"?raw[f.key]:f.value;
  if(["timing","precision"].includes(f.key))out[f.key]=f.options.some(([k])=>k===raw[f.key])?raw[f.key]:f.value;
 }
 return out;
}
export const worldRecordHeight=currentComparisonHeight;
export const WR_LABELS=["World Record is","WR is","WR:"];
export function fitWorldRecordLabel(label,author=null,container=null,centered=true){
 for(const text of centered?WR_LABELS:["World Record","WR"]){
  label.textContent=text;
  if(label.scrollWidth<=label.clientWidth&&(!author||author.scrollWidth<=author.clientWidth)&&(!container||container.scrollWidth<=container.clientWidth))break;
 }
}
export function worldRecordText(record,c){
 if(!Number.isFinite(record?.seconds))return "—";
 const decimals=c.precision==="milliseconds"||c.precision==="leaderboard"&&record.milliseconds;
 return timerParts(record.seconds,"minutes",decimals?"3":"0").join("");
}
export function worldRecordAuthorText(record){
 return Number.isFinite(record?.seconds)&&record.authors?.length?"by "+record.authors.join(" & "):"";
}
export function legacyWorldRecordFromValues(values){
 const out=omit(legacyComparisonTimeFromValues(values));
 const mapping={centered:["CenteredText","CenterText","Center"],filterRegion:["FilterRegion","FilterByRegion"],filterPlatform:["FilterPlatform","FilterByPlatform"],filterVariables:["FilterVariables","FilterByVariables"],filterSubcategories:["FilterSubcategories","FilterBySubcategories"],overrideTimeColor:["OverrideTimeColor","OverrideTimeColors"]};
 for(const [k,names] of Object.entries(mapping)){
  const v=names.map(n=>values[n]).find(v=>/^(true|false)$/i.test(v??""));
  if(v!=null)out[k]=/^true$/i.test(v);
 }
 const method=String(values.TimingMethod??"").replace(/[^a-z]/gi,"").toLowerCase();
 if(method)out.timing=/noload|withoutload/.test(method)?"realtime_noloads":/ingame|gametime/.test(method)?"ingame":/realtime/.test(method)?"realtime":"default";
 const p=String(values.Precision??values.TimeAccuracy??"").toLowerCase();
 if(p)out.precision=/milli/.test(p)?"milliseconds":/^seconds$/.test(p)?"seconds":"leaderboard";
 return out;
}
export function legacyWorldRecordSettings(xml){
 if(typeof DOMParser==="undefined"||!xml)return {};
 const root=new DOMParser().parseFromString(xml,"application/xml").documentElement;
 const s=root.localName==="Settings"?root:[...root.children].find(n=>n.localName==="Settings");
 return s?legacyWorldRecordFromValues(Object.fromEntries([...s.children].map(n=>[n.localName,n.textContent.trim()]))):{};
}
