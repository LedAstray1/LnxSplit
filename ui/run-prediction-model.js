// Project the finish using the selected comparison's remaining time.
// Keep the last measured delta until the current segment loses time, then
// let the prediction grow. No unavailable comparison time is invented.
import {comparisonTimeSchema,comparisonTimeSettings,comparisonTimeHeight,legacyComparisonTimeFromValues,legacyComparisonTimeSettings} from "./comparison-time-model.js";
import {timerParts} from "./timer-model.js";

export function runPredictionSchema(comparisons=[],layout={}){
 return comparisonTimeSchema(comparisons,layout).map(g=>({...g,fields:g.fields.filter(f=>f.key!=="method"&&f.key!=="type")}));
}
export function runPredictionSettings(raw={},layout={}){
 const {method,type,...settings}=comparisonTimeSettings(raw,layout);
 return settings;
}
export const runPredictionHeight=comparisonTimeHeight;
export function predictionComparison(choice,current){
 return !choice||choice==="current"?current||"Personal Best":choice;
}
export function predictionLabel(choice,current){
 const name=predictionComparison(choice,current);
 switch(name){
  case "Personal Best":return "Current Pace";
  case "Best Segments":return "Best Possible Time";
  case "Average Segments":return "Predicted Time";
  case "Worst Segments":return "Worst Possible Time";
  default:return "Current Pace ("+name+")";
 }
}
export function runPrediction(view,c){
 const name=predictionComparison(c.comparison,view.comparison),label=predictionLabel(c.comparison,view.comparison);
 const rows=view.rows??[],method=view.method==="GameTime"?"gameTime":"realTime";
 const data=i=>rows[i]?.times?.[method];
 const target=i=>{
  const comparisons=data(i)?.comparisons;
  return comparisons&&Object.hasOwn(comparisons,name)?comparisons[name]?.split:name===view.comparison?rows[i]?.target:null;
 };
 const actual=i=>data(i)?data(i).actual:rows[i]?.actual;
 const finish=target(rows.length-1);
 const detail=view.timerDetails?.[method];
 const clock=detail?detail.time:view.time;
 let value=null;
 if(view.phase==="Ended"){
  const finalActual=actual(rows.length-1);
  value=Number.isFinite(finalActual)?finalActual:Number.isFinite(clock)?clock:null;
 }else if(Number.isFinite(finish)){
  if(view.phase==="NotRunning")value=finish;
  else if(["Running","Paused"].includes(view.phase)){
   const i=Math.max(0,Math.min(rows.length,view.index??0));
   let measured=null;
   for(let j=i-1;j>=0;j--){
    const a=actual(j),b=target(j);
    if(Number.isFinite(a)&&Number.isFinite(b)){measured=a-b;break;}
   }
   if(Number.isFinite(clock)||measured!==null){
    let delta=measured??0;
    const next=target(i);
    if(Number.isFinite(clock)&&Number.isFinite(next))delta=Math.max(delta,clock-next);
    // A projection of a finish cannot precede the measured elapsed time,
    // even if the current comparison has a missing or skipped split.
    value=Number.isFinite(clock)?Math.max(clock,finish+delta):finish+delta;
   }
  }
 }
 return {label,value,text:timerParts(value,"minutes",c.accuracy).join("")};
}
export function legacyRunPredictionSettings(xml){
 const {method,type,...settings}=legacyComparisonTimeSettings(xml);
 return settings;
}
export function legacyRunPredictionFromValues(values){
 const {method,type,...settings}=legacyComparisonTimeFromValues(values);
 return settings;
}
