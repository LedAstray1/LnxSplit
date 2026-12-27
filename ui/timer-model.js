// Shared schema for GTK and browser controls. Values belong to individual components.
const options=(...pairs)=>pairs.map(p=>Array.isArray(p)?p:[p,p]);
const field=(key,label,kind,value,more={})=>({key,label,kind,value,...more});
const select=(key,label,value,choices,more={})=>field(key,label,"select",value,{options:choices,...more});
const check=(key,label,value)=>field(key,label,"check",value);
const slider=(key,label,value,min,max,more={})=>field(key,label,"slider",value,{min,max,...more});
const color=(key,label,value,more={})=>field(key,label,"color",value,more);
const font=(key,label,value,more={})=>field(key,label,"font",value,more);
const format=options(["compact","1"],["seconds","01"],["minutes","0:01"],["minutes2","00:01"],["hours","0:00:01"],["hours2","00:00:01"]);
const fractions=options(["0","Seconds"],["1",".2"],["2",".23"],["3",".234"]);
const timerFormatRow=(main,decimals)=>[
 select(main,"Timer Format","compact",format,{inlineGroup:"Timer Format"}),
 select(decimals,"Decimals","2",fractions,{inlineGroup:"Timer Format"})
];
const accuracy=options(["0","Seconds"],["1","Tenths"],["2","Hundredths"],["3","Milliseconds"]);
const backgrounds=options(["plain","Plain"],["vertical","Vertical Gradient"],["horizontal","Horizontal Gradient"],["transparent","Transparent"]);
// All fill selectors share one labelled row. Hidden swatches retain their values.
export function backgroundRow(label,mode,first,second){
 const inlineGroup=label;
 return [
  {...first,inlineGroup,visibleWhen:[mode.key,"!transparent"]},
  {...second,inlineGroup,visibleWhen:[mode.key,"two-colors"]},
  {...mode,inlineGroup}
 ];
}
export function fieldVisible(f,values){return fieldEnabled({depends:f.visibleWhen},values);}
export function timerSchema(kind,comparisons=[],size=62){
 const detailed=kind==="detailed";
 const choices=options(["current","Current Comparison"],...Array.from(new Set(["Personal Best","Best Segments",...comparisons])).map(s=>[s,s]));
 const base=[...backgroundRow("Background Color",select("backgroundMode","Background Type","transparent",backgrounds),color("backgroundColor","Background Color","#202020"),color("backgroundColor2","Second Color","#303030")),
 select("method","Timing Method","current",options(["current","Current Timing Method"],["RealTime","Real Time"],["GameTime","Game Time"]))];
 const main=[check("overrideColor","Override Layout Settings",false),color("timerColor","Color","#a8a8a8",{depends:["overrideColor",true]}),
 check("gradient","Show Gradient",true),...(!detailed?[check("center","Align to Center",false)]:[]),
 ...timerFormatRow("format","digits"),slider("decimalSize","Decimals Font Size",59,20,100)];
 if(!detailed)return [{label:"",fields:[...base,slider("height","Height",size+10,30,180)]},{label:"Timer",fields:main}];
 return [{label:"",fields:base},{label:"Segment Time Comparisons",fields:[check("hideSecond","Hide Comparison 2",false),select("comparison1","Comparison 1","current",choices),select("comparison2","Comparison 2","Best Segments",choices,{depends:["hideSecond",false]})]},
 {label:"",fields:[slider("height","Height",120,65,260),slider("segmentSize","Segment Timer Size",45,20,75)]},
 {label:"Timer",fields:main},{label:"Segment Timer",fields:[color("segmentColor","Color","#a8a8a8"),check("segmentGradient","Show Gradient",true),...timerFormatRow("segmentFormat","segmentDigits"),slider("segmentDecimalSize","Decimals Font Size",59,20,100)]},
 {label:"Segment Labels",fields:[font("labelFont","Font","Sans 10"),color("labelColor","Color","#eeeeee")]},
 {label:"Segment Times",fields:[font("timeFont","Font","Sans Bold 10"),color("timeColor","Color","#eeeeee"),select("accuracy","Accuracy","2",accuracy)]},
 {label:"Icon",fields:[check("displayIcon","Display Icon",false),slider("iconSize","Size",45,16,100,{depends:["displayIcon",true]})]},
 {label:"Split Name",fields:[check("showName","Show Split Name",false),font("nameFont","Font","Sans 10",{depends:["showName",true]}),color("nameColor","Color","#eeeeee",{depends:["showName",true]})]}];
}
export const isTimer=kind=>kind==="timer"||kind==="detailed";
export function timerSettings(kind,raw={},size=62,comparisons=[]){
 const result={...(raw&&typeof raw==="object"?raw:{})};
 for(const f of timerSchema(kind,comparisons,size).flatMap(g=>g.fields)){
   const v=result[f.key];
   if(f.kind==="check")result[f.key]=typeof v==="boolean"?v:f.value;
   else if(f.kind==="slider")result[f.key]=typeof v==="number"&&Number.isFinite(v)?Math.round(Math.min(f.max,Math.max(f.min,v))):f.value;
   else if(f.kind==="color")result[f.key]=typeof v==="string"&&/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)?v:f.value;
   else if(f.kind==="font")result[f.key]=typeof v==="string"&&v.length>0&&v.length<200?v:f.value;
   else result[f.key]=f.options.some(([key])=>key===v)||(f.key.startsWith("comparison")&&typeof v==="string"&&v.length<200)?v:f.value;
 }
 return result;
}
export function fieldEnabled(f,values){
 if(f.dependsAll&&!f.dependsAll.every(depends=>fieldEnabled({depends},values)))return false;
 if(!f.depends)return true;
 const [key,value]=f.depends,v=values[key];
 if(value==="two-colors")return ["alternating","vertical","horizontal"].includes(v);
 if(value==="gradient")return v==="vertical"||v==="horizontal";
 if(value==="!transparent")return v!=="transparent";
 return v===value;
}
export function timerParts(t,format="compact",digits="2"){
 if(t==null||!Number.isFinite(t))return ["—",""];
 const d=Number(digits),factor=10**d,total=Math.floor(Math.abs(t)*factor+1e-7),sec=Math.floor(total/factor),h=Math.floor(sec/3600),m=Math.floor(sec/60),s=sec%60,pad=n=>String(n).padStart(2,"0");
 let main;
 if(h||format==="hours"||format==="hours2")main=(format==="hours2"?pad(h):h)+":"+pad(m%60)+":"+pad(s);
 else if(m||format==="minutes"||format==="minutes2")main=(format==="minutes2"?pad(m):m)+":"+pad(s);
 else main=format==="seconds"?pad(s):String(s);
 return [(t<0?"−":"")+main,d?"."+String(total%factor).padStart(d,"0"):""];
}
export function segmentComparisonText(time,phase,accuracy){return phase==="NotRunning"?"":timerParts(time,"compact",accuracy).join("");}
export function segmentComparison(details,choice,current){const name=choice==="current"?current:choice;return {name,time:details?.comparisons?.[name]??null};}
// Only display labels are shortened. Comparison IDs remain full names.
const standardShortNames=new Map([["Personal Best","PB"],["Best Segments","Best"],["World Record","WR"]]);
export function comparisonDisplayLabel(name,labels){
 const label=labels&&Object.hasOwn(labels,name)?labels[name]:standardShortNames.get(name)??name;
 return String(label??"").replace(/:$/,"")+":";
}
export function timerClockColor(settings,pace,phase){
 if(settings.overrideColor)return settings.timerColor;
 if(phase==="Paused"||pace==="paused")return "var(--paused)";
 if(phase==="NotRunning")return "var(--notRunning)";
 if(pace==="personalBest")return "var(--personalBest)";
 if(pace==="bestSegment")return "var(--bestSegment)";
 if(pace==="aheadLosing")return "var(--aheadLosing)";
 if(pace==="behindGaining")return "var(--behindGaining)";
 return pace==="ahead"?"var(--ahead)":pace==="behind"?"var(--behind)":"var(--text)";
}
export function selectedMethod(view,settings){return settings.method==="current"?view.method:settings.method;}
// Legacy LiveSplit fields: preserve original XML and import supported scalar values.
export function legacyTimerSettings(kind,xml){
 if(typeof DOMParser==="undefined"||!xml)return {};
 const doc=new DOMParser().parseFromString(xml,"application/xml"),root=doc.documentElement;
 const s=root.localName==="Settings"?root:[...root.children].find(n=>n.localName==="Settings");
 if(!s)return {};
 const values=Object.fromEntries([...s.children].map(n=>[n.localName,n.textContent.trim()]));
 return legacySettingsFromValues(kind,values);
}
export function legacySettingsFromValues(kind,values){
 const out={};
 const set=(key,names,convert)=>{for(const n of names){if(values[n]!==undefined){const v=convert(values[n]);if(v!==undefined)out[key]=v;break;}}};
 const bool=x=>/^true$/i.test(x)?true:/^false$/i.test(x)?false:undefined;
 const num=x=>x!==""&&Number.isFinite(+x)?+x:undefined;
 const col=x=>/^[a-f0-9]{8}$/i.test(x)?"#"+x.slice(2)+x.slice(0,2):/^[a-f0-9]{6}$/i.test(x)?"#"+x:undefined;
 const method=x=>/real\s*time/i.test(x)?"RealTime":/game\s*time/i.test(x)?"GameTime":"current";
 const gradient=x=>/horizontal/i.test(x)?"horizontal":/vertical/i.test(x)?"vertical":/transparent/i.test(x)?"transparent":"plain";
 const fmt=x=>({"SingleDigitSeconds":"compact","DoubleDigitSeconds":"seconds","SingleDigitMinutes":"minutes","DoubleDigitMinutes":"minutes2","SingleDigitHours":"hours","DoubleDigitHours":"hours2","1":"compact","01":"seconds","0:01":"minutes","00:01":"minutes2","0:00:01":"hours","00:00:01":"hours2"})[x];
 const dec=x=>({Seconds:"0",Tenths:"1",Hundredths:"2",Milliseconds:"3"})[x]??(/^\.?[0-9]{0,3}$/.test(x)?String(x.replace(".","").length):undefined);
 const ratio=x=>{const n=num(x);return n===undefined?undefined:n<=1?n*100:n;};
 set("backgroundColor",["BackgroundColor"],col);set("backgroundColor2",["BackgroundColor2"],col);set("backgroundMode",["BackgroundGradient"],gradient);
 set("method",["TimingMethod"],method);set("height",["Height","TimerHeight"],num);
 set("overrideColor",["OverrideSplitColors","OverrideColor","OverrideTimerColor"],bool);set("timerColor",["TimerColor","Color"],col);
 set("gradient",["ShowGradient"],bool);set("center",["CenterTimer","AlignToCenter"],bool);
 set("format",["TimerFormat","Format"],fmt);set("digits",["TimerAccuracy","Decimals"],dec);set("decimalSize",["DecimalsSize","DecimalsFontSize"],ratio);
 if(kind==="detailed"){
  set("hideSecond",["HideComparison2","HideSecondComparison"],bool);set("comparison1",["Comparison1"],x=>x==="Current Comparison"?"current":x);
  set("comparison2",["Comparison2"],x=>x==="Current Comparison"?"current":x);
  set("segmentSize",["SegmentTimerSize","SegmentTimerHeight"],ratio);set("segmentColor",["SegmentTimerColor"],col);
  set("segmentGradient",["SegmentTimerShowGradient","SegmentTimerGradient"],bool);set("segmentFormat",["SegmentTimerFormat"],fmt);
  set("segmentDigits",["SegmentTimerAccuracy"],dec);set("segmentDecimalSize",["SegmentTimerDecimalsSize"],ratio);
  set("labelColor",["SegmentLabelColor","SegmentLabelsColor"],col);set("timeColor",["SegmentTimeColor","SegmentTimesColor"],col);
  set("accuracy",["SegmentTimeAccuracy","Accuracy"],x=>({Seconds:"0",Tenths:"1",Hundredths:"2",Milliseconds:"3"})[x]??dec(x));
  set("displayIcon",["DisplayIcon"],bool);set("iconSize",["IconSize"],num);set("showName",["ShowSplitName","ShowSegmentName"],bool);set("nameColor",["SplitNameColor","SegmentNameColor"],col);
 }
 return out;
}
