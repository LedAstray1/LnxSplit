// Independent settings and column calculations for every Splits component.
import {timerParts,backgroundRow} from "./timer-model.js";
const opt=(...a)=>a.map(x=>Array.isArray(x)?x:[x,x]);
const f=(key,label,kind,value,extra={})=>({key,label,kind,value,...extra});
const check=(k,l,v,extra)=>f(k,l,"check",v,extra);
const col=(k,l,v,depends)=>f(k,l,"color",v,{depends});
const num=(k,l,v,min,max,kind="number")=>f(k,l,kind,v,{min,max});
const sel=(k,l,v,options)=>f(k,l,"select",v,{options});
const accuracy=opt(["0","Seconds"],["1","Tenths"],["2","Hundredths"],["3","Milliseconds"]);
const bg=opt(["plain","Plain"],["alternating","Alternating"],["vertical","Vertical Gradient"],["horizontal","Horizontal Gradient"],["transparent","Transparent"]);
export const columnTypes=opt(["delta","Delta"],["split","Split Time"],["segment","Segment Time"],["segmentDelta","Segment Delta"],["deltaOrSplit","Delta (or Split Time)"],["segmentDeltaOrTime","Segment Delta (or Segment Time)"],["possibleSave","Possible Time Save"],["best","Best Segment Time"]);
export const methods=opt(["current","Current Timing Method"],["RealTime","Real Time"],["GameTime","Game Time"]);
export const defaultColumns=()=>[{name:"+/-",type:"delta",comparison:"current",method:"current"},{name:"Time",type:"split",comparison:"current",method:"current"}];
export const comparisonOptions=(comparisons=[])=>opt(["current","Current Comparison"],...new Set(["Personal Best","Best Segments",...comparisons]));
export const isSplitList=kind=>kind==="splits"||kind==="subsplits";
export function splitsSchema(comparisons=[],layout={},kind="splits"){
 const text=layout.text||"#eeeeee";
 const colors=(prefix)=>[check(prefix+"Override","Override Layout Settings",false),...["Before","Current","After"].map(p=>col(prefix+p,"Color ("+p+" Current Split)",text,[prefix+"Override",true]))];
 const groups=[
 {label:"",fields:[...backgroundRow("Background Color",sel("backgroundMode","Background Type","transparent",bg),col("backgroundColor","Background Color",layout.row||"#2a2a2a"),col("backgroundColor2","Second Color",layout.alternate||"#242424")),
 num("total","Total Splits",kind==="subsplits"?8:10,1,200),num("upcoming","Upcoming Splits",1,0,199),
 check("thinSeparators","Show Thin Separators",kind!=="subsplits"),check("lastSeparator","Show Separator Before Last Split",true),check("alwaysLast","Always Show Last Split",true),check("fillBlank","Fill with Blank Space if Not Enough Splits",true),check("lockLast","Lock Last Split to Bottom",true,{depends:["alwaysLast",true]}),check("twoRows","Display 2 Rows",false),num("height","Split Height",layout.rowSize||32,16,100,"slider"),
 ...backgroundRow("Current Split Background Color",sel("currentMode","Current Split Background Type","plain",bg.filter(([k])=>k!=="alternating")),col("currentColor","Current Split Background Color",layout.active||"#4b4b4b"),col("currentColor2","Second Color","#313131"))]},
 {label:"Split Names",fields:[
   ...(kind==="splits"?[check("hideSubsplitMarkers","Hide Subsplit Markers",true)]:[]),
   check("abbreviate","Automatically Abbreviate Names If Necessary",false),...colors("name")]},
 {label:"Icons",fields:[check("icons","Display Icons",true),check("iconShadows","Show Icon Shadows",true,{depends:["icons",true]}),{...num("iconSize","Size",75,10,100,"slider"),depends:["icons",true]}]},
 {label:"Deltas",fields:[check("dropDecimals","Drop Decimals When More Than 1 Minute",true),sel("deltaAccuracy","Accuracy","1",accuracy),check("liveOverride","Override Live Delta Color",false),col("liveColor","Live Delta Color",text,["liveOverride",true])]},
 {label:"Split Times",fields:[...colors("time"),sel("timeAccuracy","Accuracy","0",accuracy)]},
 {label:"Columns",fields:[check("columnLabels","Show Column Labels",false),col("labelColor","Labels Color",text,["columnLabels",true]),f("columns","","columns",defaultColumns(),{columnOptions:{type:columnTypes,comparison:comparisonOptions(comparisons),method:methods}})]}];
 if(kind==="subsplits"){
   const modes=bg.filter(([k])=>k!=="alternating");
   groups.splice(1,0,
    {label:"Subsplits",fields:[
      f("subHint","Prefix split names with a dash (-). Use {Section} on the final split to name the section.","hint",""),
      sel("subMode","Visibility","contextual",opt(["hide","Always Hide Subsplits"],["contextual","Contextual Subsplits"],["show","Always Show Subsplits"])),
      check("indentSubs","Indent Subsplits",true),check("onlyCurrent","Only Current Section",false,{depends:["subMode","contextual"]}),
      num("minSectionsBefore","Minimum Number of Sections Before Current Section",0,0,200)]},
    {label:"Subsplit Color",fields:[check("subOverride","Override Layout Settings",false),...backgroundRow("Subsplit Background Color",{...sel("subBgMode","Background Type","plain",modes),depends:["subOverride",true]},col("subBgColor","Subsplit Background Color","#404040",["subOverride",true]),col("subBgColor2","Second Color","#303030",["subOverride",true]))]},
    {label:"Section Header",fields:[check("sectionHeader","Show Section Header",true),check("sectionIcon","Show Icon",true),sel("sectionComparison","Comparison","current",comparisonOptions(comparisons)),sel("sectionMethod","Timing Method","current",methods),check("indentLast","Indent Last Split of Section",true),check("lastIcon","Show Icon of Last Split of Section",true)]},
    {label:"Section Header Color",fields:[...backgroundRow("Background Color",sel("sectionBgMode","Background Type","vertical",modes),col("sectionBg","Background Color",layout.row||"#2a2a2a"),col("sectionBg2","Second Color",layout.base||"#202020")),check("sectionTextOverride","Override Layout Text Colors",false),col("sectionNameColor","Name Color",text,["sectionTextOverride",true]),col("sectionTimeColor","Time Color",text,["sectionTextOverride",true]),check("sectionName","Show Split Name",true),check("sectionTotal","Show Total Section Time",true),sel("sectionAccuracy","Time Accuracy","1",accuracy)]},
    {label:"Section Timer",fields:[check("sectionTimer","Show Section Timer",true),col("sectionTimerColor","Color","#a8a8a8",["sectionTimer",true]),check("sectionGradient","Show Gradient",true,{depends:["sectionTimer",true]}),sel("sectionTimerAccuracy","Timer Accuracy","1",accuracy)]});
   groups.find(g=>g.label==="Icons").fields.splice(2,0,check("indentBlankIcons","Indent Blank Icons",true,{depends:["icons",true]}));
 }
 return groups;
}
export function normalizeSplits(raw={},layout={},kind="splits"){
 const out={...raw};
 for(const a of splitsSchema([],layout,kind).flatMap(g=>g.fields)){
  const v=out[a.key];
  if(a.kind==="hint")continue;
  if(a.kind==="check")out[a.key]=typeof v==="boolean"?v:a.value;
  else if(a.kind==="number"||a.kind==="slider")out[a.key]=Number.isFinite(v)?Math.round(Math.max(a.min,Math.min(a.max,v))):a.value;
  else if(a.kind==="select")out[a.key]=(a.options.some(([k])=>k===v)||a.key==="sectionComparison"&&typeof v==="string")?v:a.value;
  else if(a.kind==="color")out[a.key]=typeof v==="string"&&/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)?v:a.value;
  else if(a.kind==="columns")out.columns=(Array.isArray(v)?v:a.value).slice(0,16).filter(c=>c&&typeof c==="object").map(c=>({name:typeof c.name==="string"?c.name.slice(0,100):"Time",type:columnTypes.some(([k])=>k===c.type)?c.type:"split",comparison:typeof c.comparison==="string"?c.comparison:"current",method:methods.some(([k])=>k===c.method)?c.method:"current"}));
 }
 return out;
}
// Indices are preserved even when a range of splits has been hidden.
export function splitViewport(count,index,c,capacity=c.total,manualStart=null){
 const total=Math.max(c.alwaysLast&&c.total>1&&count>1?2:1,Math.min(c.total,capacity)), final=count-1;
 if(!count)return {rows:[],pinned:null,start:0,maxStart:0};
 const keep=c.alwaysLast&&count>0&&total>1, limit=total-(keep?1:0), end=keep?final:count;
 const current=Math.min(final,index??0),maxStart=Math.max(0,end-limit);
 const automatic=current-Math.max(0,limit-1-Math.min(c.upcoming,limit-1));
 const start=Math.max(0,Math.min(maxStart,Number.isFinite(manualStart)?Math.round(manualStart):automatic));
 const rows=Array.from({length:Math.max(0,Math.min(limit,end-start))},(_,i)=>start+i);
 const pinned=keep&&c.lockLast?final:null;
 if(keep&&!c.lockLast)rows.push(final);
 if(c.fillBlank)while(rows.length+(pinned!==null?1:0)<total)rows.push(null);
 return {rows,pinned,start,maxStart};
}
export function splitWindow(count,index,c,capacity=c.total){
 const {rows,pinned}=splitViewport(count,index,c,capacity);
 return {rows,pinned};
}
// Full scrollable content; the viewport size, not the number of DOM rows,
// is limited. The final split occupies a dedicated, non-scrolling slot.
export function splitScrollPlan(count,index,c,capacity=c.total){
 const range=splitViewport(count,index,c,capacity);
 const total=Math.max(c.alwaysLast&&c.total>1&&count>1?2:1,Math.min(c.total,capacity));
 const pinned=c.alwaysLast&&count>0&&total>1?count-1:null;
 const slots=Math.max(1,total-(pinned==null?0:1));
 const rows=Array.from({length:pinned??count},(_,i)=>i);
 if(c.fillBlank&&(pinned==null||c.lockLast))while(rows.length<slots)rows.push(null);
 return {rows,pinned,slots,start:range.start,maxStart:range.maxStart};
}
export function wheelPixels(delta,mode,rowHeight,pageHeight){
 return mode===1?delta*rowHeight:mode===2?delta*pageHeight:delta;
}
export function splitWheelSteps(delta,rowHeight,remainder=0){
 const carried=Math.sign(remainder)===Math.sign(delta)?remainder:0;
 const distance=carried+delta/Math.max(1,rowHeight);
 if(Math.abs(distance)<1)return {steps:0,remainder:distance};
 return {steps:Math.sign(distance),remainder:0};
}
const diff=(a,b)=>a==null||b==null?null:a-b;
const data=(r,method)=>r?.times?.[method==="GameTime"?"gameTime":"realTime"];
export function columnValue(v,i,c,groupStart=null){
 const method=c.method==="current"?v.method:c.method,comparison=c.comparison==="current"?v.comparison:c.comparison,r=v.rows[i],d=data(r,method);
 const target=d?.comparisons?.[comparison]?.split??(method===v.method&&comparison===v.comparison?r.target:null);
 let segment=d?.comparisons?.[comparison]?.segment??null,best=d?d.best:method===v.method?r.best:null;
 const actual=d?d.actual:method===v.method?r.actual:null;
 if(groupStart!=null){
   const prior=v.rows[groupStart-1],priorData=data(prior,method),priorTarget=groupStart===0?0:priorData?.comparisons?.[comparison]?.split??(method===v.method&&comparison===v.comparison?prior?.target:null);
   segment=diff(target,priorTarget);
   const bests=v.rows.slice(groupStart,i+1).map(r=>{const x=data(r,method);return x?x.best:method===v.method?r.best:null;});
   best=bests.every(x=>x!=null)?bests.reduce((a,b)=>a+b,0):null;
 }
 const complete=v.index!=null&&(i<v.index||v.phase==="Ended"),active=v.index!=null&&(groupStart==null?i===v.index:v.index>=groupStart&&v.index<=i)&&["Running","Paused"].includes(v.phase);
 let previous=0;
 for(let j=["segment","segmentDelta","segmentDeltaOrTime"].includes(c.type)?(groupStart??i)-1:-1;j>=0;j--){const other=data(v.rows[j],method);const t=other?other.actual:method===v.method?v.rows[j].actual:null;if(t!=null){previous=t;break;}}
 const actualSegment=diff(actual,previous);
 const live=v.timerDetails?.[method==="GameTime"?"gameTime":"realTime"]?.time;
 const delta=complete?diff(actual,target):active&&live!=null&&target!=null&&live>target?live-target:null;
 const segmentDelta=complete?diff(actualSegment,segment):active&&live!=null&&segment!=null&&live-previous>segment?live-previous-segment:null;
 const result=(value,isDelta=false)=>({value,isDelta,live:active&&isDelta});
 switch(c.type){
 case "delta":return result(delta,true);
 case "segmentDelta":return result(segmentDelta,true);
 case "deltaOrSplit":return delta!=null?result(delta,true):result(complete?actual:target);
 case "segmentDeltaOrTime":return segmentDelta!=null?result(segmentDelta,true):result(complete?actualSegment:segment);
 case "segment":return result(complete?actualSegment:segment);
 case "possibleSave":return result(segment==null||best==null?null:Math.max(0,segment-best));
 case "best":return result(best);
 default:return result(complete?actual:target);
 }
}
export function formatColumn(value,isDelta,c){
 if(value==null)return "";
 const digits=isDelta?c.dropDecimals&&Math.abs(value)>=60?"0":c.deltaAccuracy:c.timeAccuracy;
 const sign=isDelta?(value<0||Object.is(value,-0)?"−":"+"):"";
 return sign+timerParts(isDelta?Math.abs(value):value,isDelta?"compact":"minutes",digits).join("");
}
export function legacySplitsSettings(xml){
 if(!xml||typeof DOMParser==="undefined")return {};
 const doc=new DOMParser().parseFromString(xml,"application/xml"),s=doc.querySelector("Settings");if(!s)return {};
 const val=Object.fromEntries([...s.children].map(n=>[n.localName,n.textContent.trim()]));
 const out={},set=(k,keys,fn)=>{for(const key of keys)if(val[key]!=null){const v=fn(val[key]);if(v!==undefined)out[k]=v;break;}};
 const bool=x=>/^true$/i.test(x)?true:/^false$/i.test(x)?false:undefined,num=x=>x!==""&&Number.isFinite(+x)?+x:undefined, color=x=>/^[0-9a-f]{8}$/i.test(x)?"#"+x.slice(2)+x.slice(0,2):/^[0-9a-f]{6}$/i.test(x)?"#"+x:undefined;
 const mode=x=>/alternat/i.test(x)?"alternating":/vertical/i.test(x)?"vertical":/horizontal/i.test(x)?"horizontal":/transparent/i.test(x)?"transparent":"plain";
 const acc=x=>({Seconds:"0",Tenths:"1",Hundredths:"2",Milliseconds:"3"})[x];
 for(const [k,keys] of Object.entries({thinSeparators:["ShowThinSeparators"],lastSeparator:["ShowSeparatorBeforeLastSplit"],alwaysLast:["AlwaysShowLastSplit"],fillBlank:["FillWithBlankSpace","FillWithBlankSpaceIfNotEnoughSplits"],lockLast:["LockLastSplit","LockLastSplitToBottom"],twoRows:["Display2Rows"],abbreviate:["AutomaticallyAbbreviateNames"],icons:["DisplayIcons"],iconShadows:["ShowIconShadows"],dropDecimals:["DropDecimals"],nameOverride:["OverrideSplitNameColor"],timeOverride:["OverrideSplitTimeColor"],liveOverride:["OverrideLiveDeltaColor"],columnLabels:["ShowColumnLabels"]}))set(k,keys,bool);
 for(const [k,keys] of Object.entries({total:["VisualSplitCount","TotalSplits"],upcoming:["SplitPreviewCount","UpcomingSplits"],height:["SplitHeight"],iconSize:["IconSize"]}))set(k,keys,num);
 for(const [k,keys] of Object.entries({backgroundColor:["BackgroundColor"],backgroundColor2:["BackgroundColor2"],currentColor:["CurrentSplitTopColor","CurrentSplitBackgroundColor"],currentColor2:["CurrentSplitBottomColor","CurrentSplitBackgroundColor2"],nameBefore:["BeforeSplitNameColor"],nameCurrent:["CurrentSplitNameColor"],nameAfter:["AfterSplitNameColor"],timeBefore:["BeforeSplitTimeColor"],timeCurrent:["CurrentSplitTimeColor"],timeAfter:["AfterSplitTimeColor"],labelColor:["ColumnLabelsColor","ColumnLabelColor"],liveColor:["LiveDeltaColor"]}))set(k,keys,color);
 set("backgroundMode",["BackgroundGradient"],mode);set("currentMode",["CurrentSplitGradient"],mode);set("deltaAccuracy",["DeltaAccuracy"],acc);set("timeAccuracy",["SplitTimeAccuracy"],acc);
 for(const [k,keys] of Object.entries({indentSubs:["IndentSubsplits"],onlyCurrent:["OnlyCurrentSection"],subOverride:["OverrideSubsplitColor"],sectionHeader:["ShowSectionHeader"],sectionIcon:["ShowSectionIcon","ShowIcon"],indentLast:["IndentLastSplit","IndentLastSplitOfSection"],lastIcon:["ShowLastSplitIcon","ShowIconOfLastSplitOfSection"],sectionTextOverride:["OverrideSectionTextColors"],sectionName:["ShowSplitName"],sectionTotal:["ShowTotalSectionTime"],sectionTimer:["ShowSectionTimer"],sectionGradient:["SectionTimerShowGradient","ShowSectionTimerGradient"],indentBlankIcons:["IndentBlankIcons"]}))set(k,keys,bool);
 set("subMode",["SubsplitMode","SubsplitsMode","Visibility"],x=>/hide/i.test(x)?"hide":/context/i.test(x)?"contextual":/show/i.test(x)?"show":undefined);
 set("minSectionsBefore",["MinimumSectionsBeforeCurrentSection","MinSectionsBeforeCurrentSection"],num);
 for(const [k,keys] of Object.entries({subBgColor:["SubsplitBackgroundColor"],subBgColor2:["SubsplitBackgroundColor2"],sectionBg:["SectionHeaderBackgroundColor","SectionHeaderColor"],sectionBg2:["SectionHeaderBackgroundColor2","SectionHeaderColor2"],sectionNameColor:["SectionNameColor"],sectionTimeColor:["SectionTimeColor"],sectionTimerColor:["SectionTimerColor"]}))set(k,keys,color);
 set("subBgMode",["SubsplitBackgroundGradient"],mode);set("sectionBgMode",["SectionHeaderBackgroundGradient"],mode);set("sectionAccuracy",["SectionTimeAccuracy"],acc);set("sectionTimerAccuracy",["SectionTimerAccuracy"],acc);
 set("sectionComparison",["SectionComparison"],x=>x==="Current Comparison"?"current":x);set("sectionMethod",["SectionTimingMethod"],x=>/game/i.test(x)?"GameTime":/real/i.test(x)?"RealTime":"current");
 const columns=[...s.querySelectorAll("Columns > Column")];if(columns.length)out.columns=columns.map(n=>{const get=k=>n.querySelector(k)?.textContent.trim();const type=get("Type")??get("ColumnType")??"";return {name:get("Name")??"Time",type:({"Delta":"delta","SplitTime":"split","SegmentTime":"segment","SegmentDelta":"segmentDelta","DeltaOrSplitTime":"deltaOrSplit","SegmentDeltaOrSegmentTime":"segmentDeltaOrTime","PossibleTimeSave":"possibleSave","BestSegmentTime":"best"})[type.replace(/\s/g,"")]??"split",comparison:get("Comparison")==="Current Comparison"?"current":get("Comparison")||"current",method:/game/i.test(get("TimingMethod"))?"GameTime":/real/i.test(get("TimingMethod"))?"RealTime":"current"};});
 return out;
}
