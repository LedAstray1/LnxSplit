import {backgroundRow} from "./timer-model.js";
import {fontProperties,layoutFont,GLOBAL_DEFAULTS} from "./global-layout-model.js";
import {legacyComparisonTimeFromValues} from "./comparison-time-model.js";

const f=(key,label,kind,value,extra={})=>({key,label,kind,value,...extra});
const check=(key,label,value=false)=>f(key,label,"check",value);
function defaultTextFont(layout){
 const font=layout.textFont||GLOBAL_DEFAULTS.textFont;
 const size=layout.textFontSize;
 return Number.isFinite(size)?font.replace(/\s+\d+(?:\.\d+)?$/,"")+" "+size:font;
}
const fields=(side,layout)=>[
 f(side+"Text","Text","text",side==="left"?"Text":"",side==="right"?{visibleWhen:["customVariable",false]}:{}),
 ...(side==="right"?[f("variableName","Custom Variable Name","text","",{visibleWhen:["customVariable",true]})]:[]),
 check(side+"OverrideColor","Override Layout Color"),
 f(side+"Color","Color","color",layout.text||GLOBAL_DEFAULTS.text,{depends:[side+"OverrideColor",true]}),
 check(side+"OverrideFont","Override Layout Font"),
 f(side+"Font","Font","font",defaultTextFont(layout),{depends:[side+"OverrideFont",true]})
];
export function textSchema(layout={}){
 const backgrounds=[["plain","Plain"],["vertical","Vertical Gradient"],["horizontal","Horizontal Gradient"],["transparent","Transparent"]];
 return [
  {label:"",fields:[...backgroundRow("Background Color",f("backgroundMode","Background Type","select","transparent",{options:backgrounds}),f("backgroundColor","Background Color","color",layout.base||GLOBAL_DEFAULTS.base),f("backgroundColor2","Second Color","color",layout.row||"#2a2a2a")),check("twoRows","Display 2 Rows"),check("customVariable","Custom Variable")]},
  {label:"Left Text",fields:fields("left",layout)},
  {label:"Right Text",fields:fields("right",layout)}
 ];
}
export function textSettings(raw={},layout={}){
 const out={...raw};
 for(const field of textSchema(layout).flatMap(g=>g.fields)){
  const v=out[field.key];
  out[field.key]=field.kind==="check"?typeof v==="boolean"?v:field.value:
   field.kind==="color"?typeof v==="string"&&/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)?v:field.value:
   field.kind==="text"?typeof v==="string"?v.slice(0,200):field.value:
   field.kind==="font"?typeof v==="string"&&v.trim()&&v.length<200?v:field.value:
   field.options.some(([key])=>key===v)?v:field.value;
 }
 return out;
}
export function textFont(c,side,layout={},systemFamily="system-ui"){
 return c[side+"OverrideFont"]?fontProperties(c[side+"Font"]):layoutFont(layout,"text",systemFamily);
}
export function textHeight(c,layout={}){
 const left=textFont(c,"left",layout).size,right=textFont(c,"right",layout).size;
 return c.twoRows?Math.max(48,Math.ceil((left+right)*1.1+8)):Math.max(28,Math.ceil(Math.max(left,right)*1.1+8));
}
export function textComponent(view,c){
 const left=c.leftText,rightKey=c.variableName;
 const vars=view?.customVariables;
 const value=vars&&Object.hasOwn(vars,rightKey)?vars[rightKey]:"";
 const right=c.customVariable?typeof value==="string"?value:"":c.rightText;
 // Keep the two-column geometry even before a configured custom variable
 // has been populated. A single ordinary text is centered by default.
 const hasRight=c.customVariable?!!rightKey:!!right;
 return {left,right,split:!!left&&hasRight,showLeft:!!left,showRight:hasRight};
}
export function legacyTextFromValues(values){
 const bg=legacyComparisonTimeFromValues(Object.fromEntries(Object.entries(values).map(([k,v])=>[k,v.trim()])));
 const out={};
 for(const key of ["backgroundMode","backgroundColor","backgroundColor2","twoRows"])if(bg[key]!==undefined)out[key]=bg[key];
 const set=(key,names,convert=x=>x)=>{for(const n of names)if(values[n]!==undefined){const v=convert(values[n]);if(v!==undefined)out[key]=v;break;}};
 const bool=x=>/^true$/i.test(x.trim())?true:/^false$/i.test(x.trim())?false:undefined;
 const col=x=>/^[0-9a-f]{8}$/i.test(x)?"#"+x.slice(2)+x.slice(0,2):/^[0-9a-f]{6}$/i.test(x)?"#"+x:undefined;
 // WinForms may serialize fonts as binary data, not a Pango description.
 // Only import an explicit textual font description; the XML is preserved.
 const font=x=>/\s+\d+(?:\.\d+)?$/.test(x)&&x.length<200?x:undefined;
 set("leftText",["Text1","LeftText","Text"]);set("rightText",["Text2","RightText"]);
 set("customVariable",["CustomVariable","IsCustomVariable","UseCustomVariable"],bool);
 set("variableName",["CustomVariableName","VariableName"]);
 for(const [side,number,capital] of [["left","1","Left"],["right","2","Right"]]){
  set(side+"OverrideColor",["OverrideTextColor"+number,"OverrideText"+number+"Color","Override"+capital+"TextColor","Override"+capital+"Color"],bool);
  set(side+"Color",["TextColor"+number,"Text"+number+"Color",capital+"TextColor",capital+"Color"],col);
  set(side+"OverrideFont",["OverrideFont"+number,"OverrideTextFont"+number,"OverrideText"+number+"Font","Override"+capital+"Font"],bool);
  set(side+"Font",["Font"+number,"TextFont"+number,"Text"+number+"Font",capital+"Font"],font);
 }
 // Some older layouts used the right text field for the variable key.
 if(out.customVariable&&!out.variableName&&out.rightText)out.variableName=out.rightText;
 return out;
}
export function legacyTextSettings(xml){
 if(typeof DOMParser==="undefined"||!xml)return {};
 const root=new DOMParser().parseFromString(xml,"application/xml").documentElement;
 const s=root.localName==="Settings"?root:[...root.children].find(n=>n.localName==="Settings");
 return s?legacyTextFromValues(Object.fromEntries([...s.children].map(n=>[n.localName,n.textContent]))):{};
}
