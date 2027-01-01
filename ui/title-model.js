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
// Format the category in the browser or when the saved variables have been
// filtered. The native view supplies its own labels for region and platform.
export function previewExtendedCategory(category,metadata={},mask=0){
 const parts=[];
 if(mask&4)for(const [name,value] of Object.entries(metadata.variables??{})){
  if(!value)continue;
  const label=name.replace(/\?+$/,"");
  parts.push(/^yes$/i.test(value)?label:/^no$/i.test(value)?"No "+label:value);
 }
 if(mask&1&&metadata.region)parts.push(metadata.region);
 if(mask&2&&(metadata.platform||metadata.usesEmulator))parts.push([metadata.platform,metadata.usesEmulator?"Emulator":""].filter(Boolean).join(" "));
 if(!parts.length)return category;
 const group=/\(([^()]*)\)/.exec(category);
 if(group)return category.slice(0,group.index)+"("+[group[1],...parts].filter(Boolean).join(", ")+")"+category.slice(group.index+group[0].length);
 return category+(category?" ":"")+"("+parts.join(", ")+")";
}
function scopedVariables(selections,scope){
 const norm=value=>String(value??"").trim().toLowerCase();
 if(!Array.isArray(scope?.variables))return {};
 return Object.fromEntries(Object.entries(selections??{}).flatMap(([name,selected])=>{
  if(!norm(selected))return [];
  const variable=scope.variables.find(variable=>typeof variable?.name==="string"&&
   (variable.category==null||variable.category===scope.categoryId)&&
   ["global","full-game",undefined].includes(variable.scope?.type)&&
   (norm(variable.name)===norm(name)||norm(variable.id)===norm(name)));
  const option=Object.entries(variable?.values?.values??{}).find(([id,value])=>
   norm(id)===norm(selected)||norm(value?.label)===norm(selected))?.[1];
  return typeof option?.label==="string"?[[variable.name,option.label]]:[];
 }));
}
function titleNames(view,c,scope){
 const game=c.showGame?(view?.game||"Untitled run"):"";
 const mask=categoryMask(c);
 const variables=mask&4?scopedVariables(view?.metadata?.variables,scope):{};
 const category=c.showCategory?(Object.keys(variables).length?
  previewExtendedCategory(view?.category??"",{...view?.metadata,variables},mask):
  view?.extendedCategories?.[mask&3]??previewExtendedCategory(view?.category??"",view?.metadata,mask&3)):"";
 return {game,category};
}
const combineTitle=(game,category)=>[game,category].filter(Boolean).join(" – ");
export function titleComponent(view,c,scope){
 const {game,category}=titleNames(view,c,scope);
 const icon=c.showIcon&&(view?.gameIconId!=null||!!view?.gameIcon);
 const first=c.singleLine?combineTitle(game,category):game||category;
 const second=!c.singleLine&&game&&category?category:"";
 const finished=String(view?.finishedRuns??0),attempts=String(view?.attempts??0);
 const counts=c.showFinished?(c.showAttempts?finished+"/"+attempts:finished):c.showAttempts?attempts:"";
 return {first,second,counts,icon,alignment:c.alignment==="automatic"?(icon?"left":"center"):c.alignment};
}

const longestFirst=names=>[...new Set(names)].sort((a,b)=>b.length-a.length);
function gameNames(name){
 const full=name.trim(),alternatives=[full];
 const open=full.lastIndexOf("("),close=full.indexOf(")",open+1);
 if(open>=0&&close>=0){
  alternatives.push(...gameNames([full.slice(0,open).trim(),full.slice(close+1).trim()].filter(Boolean).join(" ")));
  return longestFirst(alternatives);
 }
 const separator=[": "," - "," | "].find(token=>full.includes(token));
 if(separator){
  const split=full.indexOf(separator),series=full.slice(0,split).trim();
  const prefixes=gameNames(series),subtitles=gameNames(full.slice(split+separator.length));
  const numbered=/(?:\p{Nd}|(?:^| )[IVX]+)$/u.test(series);
  if(separator!==" | "){
   if(numbered)alternatives.push(...prefixes);
   alternatives.push(...subtitles);
  }
  for(const subtitle of subtitles)for(const prefix of prefixes){
   if(separator===" | "||numbered||prefixes.length===1||prefix!==series)alternatives.push(prefix+separator+subtitle);
  }
  return longestFirst(alternatives);
 }
 if(/ and /i.test(full))return longestFirst([full,...gameNames(full.replace(/ and /i," & "))]);
 if(/^(the|a) /i.test(full))alternatives.push(full.replace(/^(the|a) /i,""));
 if(full.includes(" ")){
  let initials="";
  for(const word of full.replaceAll("&","a").split(/[ -]+/).filter(Boolean)){
   if(/^\p{Nd}/u.test(word))initials+=word;
   else if(word.length<=4&&/^[\p{Lu}\p{Nd}]+$/u.test(word))initials+=" "+word;
   else initials+=String.fromCodePoint(word.codePointAt(0));
  }
  alternatives.push(initials.trim());
 }
 return longestFirst(alternatives);
}
function categoryNames(category){
 const open=category.indexOf("("),close=category.indexOf(")",open+1);
 if(open<0||close<0)return [category];
 const base=category.slice(0,open).trim(),suffix=category.slice(close+1).trim();
 const details=category.slice(open+1,close).split(",");
 const names=[category];
 while(details.length>1){
  details.pop();
  names.push([base,"("+details.join(",")+")",suffix].filter(Boolean).join(" "));
 }
 names.push([base,suffix].filter(Boolean).join(" "));
 return longestFirst(names);
}

// Like LiveSplit, keep the full text first. In single-line mode, shortened
// categories are paired with the shortest game name.
export function titleNameVariants(view,c,scope){
 const {game,category}=titleNames(view,c,scope);
 const games=game?gameNames(game):[],categories=category?categoryNames(category):[];
 if(!game||!category)return [game?[...new Set([game,...games])]:categories,[]];
 if(!c.singleLine)return [[...new Set([game,...games])],categories];
 const shortestGame=games.at(-1);
 const candidates=[...games.map(name=>combineTitle(name,category)),...categories.map(name=>combineTitle(shortestGame,name))];
 return [[...new Set([combineTitle(game,category),...longestFirst(candidates)])],[]];
}
export function fitTitleText(variants,fits){
 return variants.find(fits)??variants.at(-1)??"";
}
export function titleHeight(c,layout,view,scope){
 const {first,second,icon}=titleComponent(view,c,scope),size=titleFont(c,layout).size;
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
