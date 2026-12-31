import {backgroundRow} from "./timer-model.js";
import {fontProperties,layoutFont,GLOBAL_DEFAULTS,LAYOUT_TEXT_LINE_HEIGHT} from "./global-layout-model.js";
import {legacyComparisonTimeFromValues} from "./comparison-time-model.js";
const f=(key,label,kind,value,extra={})=>({key,label,kind,value,...extra});
const check=(key,label,value=false)=>f(key,label,"check",value);
const alignments=[["automatic","Automatic (Based on Icon)"],["left","Left"],["center","Center"],["right","Right"]];
export function titleSchema(layout={}){
 const font=layout.textFont||GLOBAL_DEFAULTS.textFont;
 const defaultFont=Number.isFinite(layout.textFontSize)?font.replace(/\s+\d+(?:\.\d+)?$/,"")+" "+layout.textFontSize:font;
 return [
  {label:"",fields:backgroundRow("Background Color",f("backgroundMode","Background Type","select","vertical",{options:[["plain","Plain"],["vertical","Vertical Gradient"],["horizontal","Horizontal Gradient"],["transparent","Transparent"]]}),f("backgroundColor","Background Color","color",layout.base||GLOBAL_DEFAULTS.base),f("backgroundColor2","Second Color","color",layout.row||"#2a2a2a"))},
  {label:"Title Font",fields:[check("overrideFont","Override Layout Settings"),f("font","Font","font",defaultFont,{depends:["overrideFont",true]})]},
  {label:"Title Color",fields:[check("overrideColor","Override Layout Settings"),f("color","Color","color",layout.text||GLOBAL_DEFAULTS.text,{depends:["overrideColor",true]})]},
  {label:"",columns:2,fields:[check("showGame","Show Game Name",true),check("showCategory","Show Category Name",true),check("showFinished","Show Finished Runs Count"),check("showAttempts","Show Attempt Count",!!layout.attempts),check("showIcon","Display Game Icon",true),check("singleLine","Display Game and Category in Single Line")]},
  {label:"",fields:[f("alignment","Text Alignment","select","automatic",{options:alignments})]},
  {label:"Additional Category Info",columns:2,fields:[check("showRegion","Show Region"),check("showPlatform","Show Platform"),check("showVariables","Show Variables",true)]}
 ];
}
export function titleSettings(raw={},layout={}){
 const out={...raw};
 for(const field of titleSchema(layout).flatMap(g=>g.fields)){
  const v=out[field.key];
  out[field.key]=field.kind==="check"?typeof v==="boolean"?v:field.value:
   field.kind==="color"?typeof v==="string"&&/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)?v:field.value:
   field.kind==="font"?typeof v==="string"&&v.trim()&&v.length<200?v:field.value:
   field.options.some(([key])=>key===v)?v:field.value;
 }
 return out;
}
export function titleFont(c,layout={},systemFamily="system-ui"){
 return c.overrideFont?fontProperties(c.font):layoutFont(layout,"text",systemFamily);
}
export const categoryMask=c=>(c.showRegion?1:0)|(c.showPlatform?2:0)|(c.showVariables?4:0);
// Browser preview approximates core's extended category formatting; the native
// application supplies all eight combinations from livesplit-core itself.
export function previewExtendedCategory(category,metadata={},mask=0){
 const parts=[];
 if(mask&4)for(const value of Object.values(metadata.variables??{}))if(value)parts.push(value);
 if(mask&1&&metadata.region)parts.push(metadata.region);
 if(mask&2&&metadata.platform)parts.push(metadata.platform+(metadata.usesEmulator?" Emulator":""));
 return parts.length?category+(category?" ":"")+"("+parts.join(", ")+")":category;
}
export function titleComponent(view,c){
 const game=c.showGame?(view?.game||"Untitled run"):"";
 const category=c.showCategory?(view?.extendedCategories?.[categoryMask(c)]??previewExtendedCategory(view?.category??"",view?.metadata,categoryMask(c))):"";
 const icon=c.showIcon&&(view?.gameIconId!=null||!!view?.gameIcon);
 const first=c.singleLine?[game,category].filter(Boolean).join(" – "):game||category;
 const second=!c.singleLine&&game&&category?category:"";
 const finished=String(view?.finishedRuns??0),attempts=String(view?.attempts??0);
 const counts=c.showFinished?(c.showAttempts?finished+"/"+attempts:finished):c.showAttempts?attempts:"";
 return {first,second,counts,icon,alignment:c.alignment==="automatic"?(icon?"left":"center"):c.alignment};
}
export function titleHeight(c,layout,view){
 const {first,second,icon}=titleComponent(view,c),size=titleFont(c,layout).size;
 const lines=(first?1:0)+(second?1:0);
 return Math.max(28,Math.ceil(Math.max(lines*size*LAYOUT_TEXT_LINE_HEIGHT+(lines>1?2:0),size,icon?36:0)+10));
}
export function legacyTitleFromValues(values){
 const base=legacyComparisonTimeFromValues(values),out={};
 for(const key of ["backgroundMode","backgroundColor","backgroundColor2"])if(base[key]!==undefined)out[key]=base[key];
 const set=(key,names,convert)=>{for(const n of names)if(values[n]!==undefined){const v=convert(values[n].trim());if(v!==undefined)out[key]=v;break;}};
 const bool=x=>/^true$/i.test(x)?true:/^false$/i.test(x)?false:undefined;
 const col=x=>/^[0-9a-f]{8}$/i.test(x)?"#"+x.slice(2)+x.slice(0,2):/^[0-9a-f]{6}$/i.test(x)?"#"+x:undefined;
 for(const [key,names] of Object.entries({
  overrideFont:["OverrideTitleFont","OverrideFont"],overrideColor:["OverrideTitleColor","OverrideTextColor","OverrideColor"],
  showGame:["ShowGameName"],showCategory:["ShowCategoryName"],showFinished:["ShowFinishedRunsCount","ShowFinishedRuns"],showAttempts:["ShowAttemptCount","ShowAttempts"],
  showIcon:["DisplayGameIcon","ShowGameIcon"],singleLine:["DisplayGameAndCategoryInSingleLine","SingleLine","DisplaySingleLine"],
  showRegion:["ShowRegion"],showPlatform:["ShowPlatform"],showVariables:["ShowVariables"]
 }))set(key,names,bool);
 set("color",["TitleColor","TextColor"],col);
 set("font",["TitleFont","Font"],x=>/\s+\d+(?:\.\d+)?$/.test(x)&&x.length<200?x:undefined);
 set("alignment",["TextAlignment","Alignment"],x=>/auto/i.test(x)?"automatic":/left/i.test(x)?"left":/right/i.test(x)?"right":/center/i.test(x)?"center":undefined);
 return out;
}
export function legacyTitleSettings(xml){
 if(!xml||typeof DOMParser==="undefined")return {};
 const root=new DOMParser().parseFromString(xml,"application/xml").documentElement;
 const s=root.localName==="Settings"?root:[...root.children].find(n=>n.localName==="Settings");
 return s?legacyTitleFromValues(Object.fromEntries([...s.children].map(n=>[n.localName,n.textContent.trim()]))):{};
}

// In browser preview the LSS icon can contain a .NET wrapper around the
// actual image bytes. Only recognized raster image signatures are accepted.
export function previewGameIcon(encoded){
 if(!encoded?.trim()||encoded.length>24*1024*1024)return null;
 try{
  const data=atob(encoded.replace(/\s/g,""));
  const signatures=[["\x89PNG\r\n\x1a\n","image/png"],["\xff\xd8\xff","image/jpeg"],["GIF87a","image/gif"],["GIF89a","image/gif"],["BM","image/bmp"]];
  for(const [signature,mime] of signatures){
   const i=data.indexOf(signature);
   if(i>=0&&(mime!=="image/bmp"||i===0))return "data:"+mime+";base64,"+btoa(data.slice(i));
  }
 }catch{}
 return null;
}
