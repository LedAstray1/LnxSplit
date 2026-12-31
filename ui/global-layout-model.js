import {backgroundRow} from "./timer-model.js";

// Global settings use the same flat document as the original layout colors.
export const GLOBAL_DEFAULTS=Object.freeze({
 base:"#202020",base2:"#303030",backgroundMode:"plain",opacity:100,
 timerFont:"Sans Bold 36",timesFont:"Sans Bold 12",textFont:"Sans 12",timerFontSize:36,timesFontSize:12,textFontSize:12,useSystemFonts:false,
 timerSystemStyle:"bold",timerSystemSize:36,timesSystemStyle:"bold",timesSystemSize:12,textSystemStyle:"regular",textSystemSize:12,antiAliasing:true,dropShadows:true,
 bestSegment:"#d8af1f",rainbowBest:false,ahead:"#00cc36",aheadLosing:"#52cc73",behindGaining:"#cc5c52",behind:"#cc1200",
 notRunning:"#acacac",personalBest:"#16a6ff",paused:"#7a7a7a",text:"#ffffff",thinSeparators:"#88888855",separators:"#777777",textOutlines:"#00000000",shadows:"#000000cc",
 showBestSegments:true,alwaysOnTop:false,ignoreMouse:false
});
const f=(key,label,kind,extra={})=>({key,label,kind,value:GLOBAL_DEFAULTS[key],...extra});
const color=(k,l)=>f(k,l,"color"),check=(k,l)=>f(k,l,"check");
export const FONT_STYLES=[
 ["regular","Regular"],["italic","Italic"],["light","Light"],["lightItalic","Light Italic"],["medium","Medium"],["mediumItalic","Medium Italic"],
 ["semibold","Semibold"],["semiboldItalic","Semibold Italic"],["bold","Bold"],["boldItalic","Bold Italic"],["heavy","Heavy"],["heavyItalic","Heavy Italic"]
];
const fontFields=(role,label)=>[
 f(role+"Font",label,"font",{inlineGroup:label,visibleWhen:["useSystemFonts",false],fontFaceOnly:true}),
 f(role+"FontSize","Size","number",{min:6,max:role==="timer"?72:30,inlineGroup:label,visibleWhen:["useSystemFonts",false]}),
 f(role+"SystemStyle","Style","select",{options:FONT_STYLES,inlineGroup:label,visibleWhen:["useSystemFonts",true]}),
 f(role+"SystemSize","Size","number",{min:6,max:role==="timer"?72:30,inlineGroup:label,visibleWhen:["useSystemFonts",true]})
];
const slider=(k,l,min,max,depends)=>f(k,l,"slider",{min,max,depends});
export function globalLayoutSchema(opaqueWindow=false){
 const mode=f("backgroundMode","Fill","select",{options:[["plain","Solid Color"],["vertical","Vertical Gradient"],["horizontal","Horizontal Gradient"]]});
 const bg=backgroundRow("Color",mode,color("base","Color"),color("base2","Second Color"));
 return [
  {label:"Background",fields:bg},
  {label:"",fields:[{...slider("opacity",opaqueWindow?"Opacity (Wayland only)":"Opacity",10,100),disabled:opaqueWindow}]},
  {label:"Fonts",fields:[check("useSystemFonts","Use System Fonts"),...fontFields("timer","Timer"),...fontFields("times","Times"),...fontFields("text","Text"),check("antiAliasing","Anti-Aliasing"),check("dropShadows","Drop Shadows")]},
  {label:"Colors",columns:2,fields:[
   color("bestSegment","Best Segment"),check("rainbowBest","Use Rainbow Best Segment Color"),
   color("ahead","Ahead (Gaining Time)"),color("notRunning","Not Running"),
   color("aheadLosing","Ahead (Losing Time)"),color("personalBest","Personal Best"),
   color("behindGaining","Behind (Gaining Time)"),color("paused","Paused"),
   color("behind","Behind (Losing Time)"),color("thinSeparators","Thin Separators"),
   color("text","Text"),color("separators","Separators"),color("textOutlines","Text Outlines"),color("shadows","Shadows")
  ]},
  {label:"",fields:[check("showBestSegments","Show Best Segments"),check("ignoreMouse","Ignore Mouse While Running and Not In Focus")]}
 ];
}
export function globalLayoutSettings(raw={}){
 const out={};
 for(const f of globalLayoutSchema().flatMap(g=>g.fields)){
  let v=raw?.[f.key];
  // Initialize the independent system style/size from the existing chosen
  // font once, without replacing that font when the checkbox is toggled.
  const match=f.key.match(/^(timer|times|text)(?:System(Style|Size)|Font(Size))$/);
  if(v==null&&match&&typeof raw?.[match[1]+"Font"]==="string"){
   const p=fontProperties(raw[match[1]+"Font"]);
   v=match[2]==="Style"?styleFromFont(p):Math.round(p.size*3/4);
  }
  out[f.key]=f.kind==="color"?typeof v==="string"&&/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)?v:f.value:
   f.kind==="check"?typeof v==="boolean"?v:f.value:
   (f.kind==="slider"||f.kind==="number")?Number.isFinite(v)?Math.round(Math.max(f.min,Math.min(f.max,v))):f.value:
   f.kind==="font"?typeof v==="string"&&v.length>0&&v.length<200?v:f.value:
   f.options.some(([k])=>k===v)?v:f.value;
 }
 // Retain the old value solely for one-time migration to application settings.
 if(typeof raw.alwaysOnTop==="boolean")out.alwaysOnTop=raw.alwaysOnTop;
 return out;
}
export const layoutOpacity=(layout,opaqueWindow=false)=>opaqueWindow?1:Math.max(10,Math.min(100,Number.isFinite(layout?.opacity)?layout.opacity:100))/100;
// Parse a Pango font description into inherited web styles. Component timer
// height still controls the actual clock size; the chosen family and style apply.
export function fontProperties(font){
 const match=font.match(/\s+(\d+(?:\.\d+)?)$/),pt=match?Number(match[1]):12;
 let family=match?font.slice(0,match.index):font;
 const weight=/\b(?:Heavy|Black)\b/i.test(family)?900:/\bBold\b/i.test(family)?700:/\bSemibold\b/i.test(family)?600:/\bMedium\b/i.test(family)?500:/\bLight\b/i.test(family)?300:400;
 const style=/\b(?:Italic|Oblique)\b/i.test(family)?"italic":"normal";
 family=family.replace(/\b(?:Bold|Semibold|Heavy|Black|Italic|Oblique|Regular|Medium|Light)\b/gi,"").trim();
 family=({sans:"sans-serif",serif:"serif",monospace:"monospace"})[family.toLowerCase()]||family;
 return {family:family||"sans-serif",weight,style,size:Math.max(8,Math.min(96,pt*4/3))};
}
function styleFromFont(f){
 const base=({300:"light",400:"regular",500:"medium",600:"semibold",700:"bold",900:"heavy"})[f.weight]||"regular";
 return f.style==="italic"?base==="regular"?"italic":base+"Italic":base;
}
// GTK returns a Pango family, not a CSS font description. Quote actual
// families (including names containing spaces or style-like words), preserve
// generic aliases and remove Pango's trailing comma/list separator.
export function systemFontCss(family){
 const generic={sans:"sans-serif",serif:"serif",monospace:"monospace","sans-serif":"sans-serif","system-ui":"system-ui"};
 const names=String(family??"").split(",").map(s=>s.trim()).filter(Boolean);
 const css=names.map(name=>generic[name.toLowerCase()]??JSON.stringify(name));
 return [...css,"system-ui","sans-serif"].filter((name,index,all)=>all.indexOf(name)===index).join(", ");
}
export function layoutFont(layout,role,systemFamily="system-ui"){
 const custom=fontProperties(layout?.[role+"Font"]||GLOBAL_DEFAULTS[role+"Font"]);
 if(!layout?.useSystemFonts){const pt=layout?.[role+"FontSize"];return {...custom,size:Math.min(role==="timer"?96:40,Math.max(8,Number.isFinite(pt)?pt*4/3:custom.size))};}
 const style=layout[role+"SystemStyle"]||GLOBAL_DEFAULTS[role+"SystemStyle"];
 const italic=/italic/i.test(style),base=style==="italic"?"regular":style.replace(/Italic$/,"");
 const weight=({light:300,regular:400,medium:500,semibold:600,bold:700,heavy:900})[base]||400;
 const pt=layout[role+"SystemSize"]||GLOBAL_DEFAULTS[role+"SystemSize"];
 return {family:systemFamily,weight,style:italic?"italic":"normal",size:Math.min(role==="timer"?96:40,Math.max(8,pt*4/3))};
}
// All layout labels use the same line box. Metric components reserve room
// for it in both the webview and the native layout editor.
export const LAYOUT_TEXT_LINE_HEIGHT=1.25;
export function layoutMetricHeight(twoRows,leftSize,rightSize){
 const fontSize=twoRows?leftSize+rightSize:Math.max(leftSize,rightSize);
 return Math.max(twoRows?48:28,Math.ceil(fontSize*LAYOUT_TEXT_LINE_HEIGHT+8));
}

export const timerFontScale=layout=>layoutFont(layout,"timer").size/48;
export function glyphEffects(layout,scale=1){
 const hex=layout.textOutlines||GLOBAL_DEFAULTS.textOutlines;
 const alpha=hex.length===9?parseInt(hex.slice(7),16)/255:1;
 const filters=[];
 if(alpha>0)filters.push("url(#layout-text-outline)");
 if(layout.dropShadows)filters.push(`drop-shadow(${2*scale}px ${3*scale}px ${scale}px var(--shadows))`);
 return {color:hex.slice(0,7),alpha,filter:filters.join(" ")||"none"};
}
// The exact colors of the earlier shipped palette are upgraded, not the
// user's custom colors, and imported legacy styles are never recolored.
const OLD_PALETTE={bestSegment:"#d6b53b",ahead:"#76d39a",aheadLosing:"#53b77a",behindGaining:"#e7a09a",behind:"#ed8888",notRunning:"#a9a9a9",personalBest:"#4eabec",paused:"#a0a0a0",text:"#eeeeee",shadows:"#00000099"};
export function upgradePalette(raw){
 if(raw?.styleVersion>=2||raw?.legacy?.settingsXml)return raw;
 const out={...raw};
 for(const [key,old] of Object.entries(OLD_PALETTE)){
  const value=raw?.[key]?.toLowerCase?.();
  if(value===old||old.length===7&&value===old+"ff")out[key]=GLOBAL_DEFAULTS[key];
 }
 return out;
}
export function shouldIgnoreMouse(layout,view,focused,editorOpen=false){
 return !!layout.ignoreMouse&&view?.phase==="Running"&&!focused&&!editorOpen;
}
// Distinguish the four delta states using the current and previous comparison
// delta; gold is based only on a completed, single measured segment.
export function deltaColor(d,prior,layout,gold=false){
 if(gold&&layout.showBestSegments)return layout.rainbowBest?"var(--rainbow-gold)":"var(--bestSegment)";
 if(!Number.isFinite(d))return "";
 if(d===0)return Object.is(d,-0)?"var(--ahead)":"var(--behind)";
 return d<0?(Number.isFinite(prior)&&d>prior?"var(--aheadLosing)":"var(--ahead)"):(Number.isFinite(prior)&&d<prior?"var(--behindGaining)":"var(--behind)");
}
export function legacyGlobalSettings(xml){
 if(!xml||typeof DOMParser==="undefined")return {};
 const root=new DOMParser().parseFromString(xml,"application/xml").documentElement;
 const v=Object.fromEntries([...root.children].map(n=>[n.localName,n.textContent.trim()]));
 const out={},color=x=>/^[0-9a-f]{8}$/i.test(x)?"#"+x.slice(2)+x.slice(0,2):/^[0-9a-f]{6}$/i.test(x)?"#"+x:undefined;
 for(const [k,n] of Object.entries({base:"BackgroundColor",base2:"BackgroundColor2",text:"TextColor",ahead:"AheadGainingTimeColor",aheadLosing:"AheadLosingTimeColor",behind:"BehindLosingTimeColor",behindGaining:"BehindGainingTimeColor",bestSegment:"BestSegmentColor",personalBest:"PersonalBestColor",notRunning:"NotRunningColor",paused:"PausedColor",thinSeparators:"ThinSeparatorsColor",separators:"SeparatorsColor",textOutlines:"TextOutlineColor",shadows:"ShadowsColor"}))if(v[n]&&color(v[n]))out[k]=color(v[n]);
 if(v.BackgroundGradient)out.backgroundMode=/vertical/i.test(v.BackgroundGradient)?"vertical":/horizontal/i.test(v.BackgroundGradient)?"horizontal":"plain";
 for(const [k,n] of Object.entries({antiAliasing:"AntiAliasing",dropShadows:"DropShadows",showBestSegments:"ShowBestSegments",rainbowBest:"RainbowBestSegmentColor",alwaysOnTop:"AlwaysOnTop",ignoreMouse:"IgnoreMouseWhileRunningAndNotInFocus"}))if(/^(true|false)$/i.test(v[n]||""))out[k]=/^true$/i.test(v[n]);
 return out;
}
