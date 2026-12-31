// Sum of Best uses the active timing method, independently of the comparison.
import {comparisonTimeSchema,comparisonTimeSettings,comparisonTimeHeight,legacyComparisonTimeSettings,legacyComparisonTimeFromValues} from "./comparison-time-model.js";
import {timerParts} from "./timer-model.js";

const withoutComparison=({comparison,method,type,...settings})=>settings;
export const FULL_SUM_LABEL="Sum of Best Segments";
export const SHORT_SUM_LABEL="Sum of Best";
export function sumOfBestSchema(layout={}){
 return comparisonTimeSchema([],layout).map(g=>({...g,label:g.label==="Text Color"?"Text":g.label,fields:g.fields.filter(f=>!["comparison","method","type"].includes(f.key))}));
}
export function sumOfBestSettings(raw={},layout={}){
 return withoutComparison(comparisonTimeSettings(raw,layout));
}
export const sumOfBestHeight=(c,layout)=>comparisonTimeHeight(c,layout,1.25);
export function sumOfBest(view,c){
 const method=view.method==="GameTime"?"gameTime":"realTime",rows=view.rows??[];
 const bests=rows.map(row=>row.times?row.times[method]?.best:row.best);
 const simple=bests.length&&bests.every(Number.isFinite)?bests.reduce((a,b)=>a+b,0):null;
 // With Simple Sum disabled, use the generated history-aware comparison.
 const generated=rows.at(-1)?.times?.[method]?.comparisons?.["Best Segments"]?.split;
 const value=view.simpleSum===false&&Number.isFinite(generated)?generated:simple;
 return {value,text:timerParts(value,"minutes",c.accuracy).join("")};
}
// The flex label occupies precisely the space remaining after the time and
// padding; measure the real glyphs (including the currently selected font).
export function fitSumOfBestLabel(label){
 label.textContent=FULL_SUM_LABEL;
 if(label.scrollWidth>label.clientWidth)label.textContent=SHORT_SUM_LABEL;
}
export const legacySumOfBestSettings=xml=>withoutComparison(legacyComparisonTimeSettings(xml));
export const legacySumOfBestFromValues=values=>withoutComparison(legacyComparisonTimeFromValues(values));
