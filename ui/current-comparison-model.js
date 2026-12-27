// The comparison name is text, not a time; both fields inherit Layout's Text font.
import {layoutFont,GLOBAL_DEFAULTS} from "./global-layout-model.js";
import {backgroundRow} from "./timer-model.js";
const f=(key,label,kind,value,extra={})=>({key,label,kind,value,...extra});
const check=(key,label)=>f(key,label,"check",false);
const color=(key,label,value,depends)=>f(key,label,"color",value,{depends});
const backgrounds=[["plain","Plain"],["vertical","Vertical Gradient"],["horizontal","Horizontal Gradient"],["transparent","Transparent"]];

export function currentComparisonSchema(layout={}){
 return [
  {label:"",fields:[
   ...backgroundRow("Background Color",f("backgroundMode","Background Type","select","transparent",{options:backgrounds}),color("backgroundColor","Background Color",layout.base||"#202020"),color("backgroundColor2","Second Color",layout.row||"#2a2a2a")),
   check("twoRows","Display 2 Rows")
  ]},
  {label:"Comparing Against Label",fields:[check("overrideLabelColor","Override Layout Settings"),color("labelColor","Color",layout.text||"#eeeeee",["overrideLabelColor",true])]},
  {label:"Comparison Text",fields:[check("overrideComparisonColor","Override Layout Settings"),color("comparisonColor","Color",layout.text||"#eeeeee",["overrideComparisonColor",true])]}
 ];
}
export function currentComparisonSettings(raw={},layout={}){
 const out={...raw};
 for(const f of currentComparisonSchema(layout).flatMap(g=>g.fields)){
  const v=out[f.key];
  if(f.kind==="check")out[f.key]=typeof v==="boolean"?v:f.value;
  else if(f.kind==="color")out[f.key]=typeof v==="string"&&/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)?v:f.value;
  else out[f.key]=f.options.some(([k])=>k===v)?v:f.value;
 }
 return out;
}
export function currentComparisonHeight(c,layout=GLOBAL_DEFAULTS){
 const size=layoutFont(layout,"text").size;
 return c.twoRows?Math.max(48,Math.ceil(2*size*1.1+8)):Math.max(28,Math.ceil(size*1.1+8));
}
export function currentComparison(view){
 return {label:"Comparing Against",text:typeof view?.comparison==="string"&&view.comparison.length?view.comparison:"—"};
}
export function legacyCurrentComparisonSettings(xml){
 if(typeof DOMParser==="undefined"||!xml)return {};
 const root=new DOMParser().parseFromString(xml,"application/xml").documentElement;
 const s=root.localName==="Settings"?root:[...root.children].find(n=>n.localName==="Settings");
 return s?legacyCurrentComparisonFromValues(Object.fromEntries([...s.children].map(n=>[n.localName,n.textContent.trim()]))):{};
}
export function legacyCurrentComparisonFromValues(values){
 const out={},set=(key,names,convert)=>{for(const n of names)if(values[n]!==undefined){const v=convert(values[n]);if(v!==undefined)out[key]=v;break;}};
 const bool=x=>/^true$/i.test(x)?true:/^false$/i.test(x)?false:undefined;
 const col=x=>/^[0-9a-f]{8}$/i.test(x)?"#"+x.slice(2)+x.slice(0,2):/^[0-9a-f]{6}$/i.test(x)?"#"+x:undefined;
 set("backgroundColor",["BackgroundColor"],col);
 set("backgroundColor2",["BackgroundColor2"],col);
 set("backgroundMode",["BackgroundGradient"],x=>/vertical/i.test(x)?"vertical":/horizontal/i.test(x)?"horizontal":/transparent/i.test(x)?"transparent":"plain");
 set("twoRows",["Display2Rows"],bool);
 set("overrideLabelColor",["OverrideLabelColor","OverrideComparingAgainstLabelColor","OverrideComparingAgainstColor","OverrideTextColor"],bool);
 set("labelColor",["LabelColor","ComparingAgainstLabelColor","ComparingAgainstColor","TextColor"],col);
 set("overrideComparisonColor",["OverrideComparisonColor","OverrideComparisonTextColor","OverrideTimeColor"],bool);
 set("comparisonColor",["ComparisonColor","ComparisonTextColor","TimeColor"],col);
 return out;
}
