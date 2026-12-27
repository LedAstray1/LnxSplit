// Total Playtime measures real elapsed playtime, not the selected timing method.
import {comparisonTimeSchema,comparisonTimeSettings,comparisonTimeHeight,legacyComparisonTimeFromValues} from "./comparison-time-model.js";

const relevant=({comparison,method,type,accuracy,...settings})=>settings;
export function totalPlaytimeSchema(layout={}){
 const [base,text,time]=comparisonTimeSchema([],layout);
 return [
  {...base,fields:base.fields.filter(f=>!["comparison","method","twoRows"].includes(f.key))},
  {label:"",columns:2,fields:[base.fields.find(f=>f.key==="twoRows"),{key:"showTotalHours",label:"Show Total Hours",kind:"check",value:false}]},
  text,{...time,label:"Time Color",fields:time.fields.filter(f=>!["accuracy","type"].includes(f.key))}
 ];
}
export function totalPlaytimeSettings(raw={},layout={}){
 return {...relevant(comparisonTimeSettings(raw,layout)),showTotalHours:raw.showTotalHours===true};
}
export const totalPlaytimeHeight=comparisonTimeHeight;
export function formatPlaytime(seconds,showTotalHours=false){
 const n=Math.floor(Math.max(0,Number.isFinite(seconds)?seconds:0));
 const hours=Math.floor(n/3600),days=Math.floor(hours/24),minutes=Math.floor(n/60)%60;
 const pad=x=>String(x).padStart(2,"0");
 const clock=h=>h+":"+pad(minutes)+":"+pad(n%60);
 return !showTotalHours&&days?days+"d "+clock(pad(hours%24)):hours?clock(hours):minutes+":"+pad(n%60);
}
export function totalPlaytime(view,c){
 return {label:"Total Playtime",text:formatPlaytime(view.totalPlaytime,c.showTotalHours)};
}
export function legacyTotalPlaytimeFromValues(values){
 const out=relevant(legacyComparisonTimeFromValues(values));
 if(/^(true|false)$/i.test(values.ShowTotalHours??""))out.showTotalHours=/^true$/i.test(values.ShowTotalHours);
 else if(/^(true|false)$/i.test(values.ShowDays??""))out.showTotalHours=/^false$/i.test(values.ShowDays);
 return out;
}
export function legacyTotalPlaytimeSettings(xml){
 if(typeof DOMParser==="undefined"||!xml)return {};
 const root=new DOMParser().parseFromString(xml,"application/xml").documentElement;
 const s=root.localName==="Settings"?root:[...root.children].find(n=>n.localName==="Settings");
 return s?legacyTotalPlaytimeFromValues(Object.fromEntries([...s.children].map(n=>[n.localName,n.textContent.trim()]))):{};
}
// Older LSS attempts can lack timestamps; use the recorded segment durations
// for those attempts rather than counting both history records and segments.
export function historyPlaytime(attempts,segments){
 const byId=new Map();
 for(const {id,time} of segments)if(id!=null&&Number.isFinite(time))byId.set(id,(byId.get(id)||0)+time);
 let sum=0;
 for(const {id,start,end,time,pause} of attempts){
  const duration=Number.isFinite(start)&&Number.isFinite(end)?(end-start)/1000-(pause??0):Number.isFinite(time)?time-(pause??0):byId.get(id)??0;
  sum+=Math.max(0,duration);byId.delete(id);
 }
 return sum;
}
export function previewHistoryPlaytime(doc,parseTime){
 const date=s=>s?Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/i.test(s)?s:s.includes("T")?s+"Z":s+" UTC"):NaN;
 const read=(node,key)=>parseTime(node.querySelector(key)?.textContent);
 const attempts=[...doc.querySelectorAll("AttemptHistory > Attempt, RunHistory > Time")].map(n=>({id:n.getAttribute("id"),start:date(n.getAttribute("started")),end:date(n.getAttribute("ended")),time:read(n,"RealTime"),pause:read(n,"PauseTime")}));
 const segments=[...doc.querySelectorAll("Segments > Segment > SegmentHistory > Time")].map(n=>({id:n.getAttribute("id"),time:read(n,"RealTime")}));
 return historyPlaytime(attempts,segments);
}
