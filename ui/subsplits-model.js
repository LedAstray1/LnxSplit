// Subsplits are a display projection. The raw run and split indices never change.
import {splitViewport,splitScrollPlan} from "./splits-model.js";
export function splitName(raw=""){
 let name=String(raw).trim(),sub=name.startsWith("-");
 name=name.replace(/^-\s*/,"");
 const match=name.match(/^\{([^}]*)\}\s*(.*)$/);
 if(match){name=match[2].replace(/^-\s*/,"").trim();return {name:name||match[1],section:match[1].trim(),sub};}
 return {name,sub,section:null};
}
// Detailed Timer uses the same visible split names as the Subsplits
// list, and never exposes raw section markers or idle annotations.
export function detailedTimerAnnotations(view,settings){
 const active=view?.phase!=null&&view.phase!=="NotRunning";
 const name=active&&settings.showName?splitName(view.timerDetails?.segmentName??"").name:"";
 return {active,name,showName:!!name};
}
export function sectionsFor(rows){
 const groups=[];let start=0;
 for(let i=0;i<rows.length;i++){
  const parsed=splitName(rows[i].name);
  if(parsed.sub&&!parsed.section&&i<rows.length-1)continue;
  const grouped=i>start||parsed.sub||!!parsed.section;
  groups.push({start,end:i,name:parsed.section||parsed.name,grouped});
  start=i+1;
 }
 return groups;
}
function projectedEntries(rows,index,c,capacity,browsePosition=null){
 const groups=sectionsFor(rows),current=Math.min(rows.length-1,index??0);
 const currentGroup=groups.findIndex(g=>g.start<=current&&g.end>=current);
 const manual=c.subMode==="contextual"&&Number.isFinite(browsePosition);
 const focus=manual?Math.max(0,Math.min(rows.length-1,Math.trunc(browsePosition))):current;
 const focusGroup=manual?groups.findIndex(g=>g.start<=focus&&g.end>=focus):currentGroup;
 const list=[];
 groups.forEach((g,gi)=>{
   const currentSection=gi===currentGroup,expanded=g.grouped&&(c.subMode==="show"||c.subMode==="contextual"&&gi===focusGroup);
   const filtered=!manual&&c.subMode==="contextual"&&c.onlyCurrent&&!currentSection&&!(gi<currentGroup&&gi>=currentGroup-c.minSectionsBefore);
   const final=gi===groups.length-1;
   if(filtered&&!(final&&c.alwaysLast))return;
   if(!expanded){
     list.push({kind:"split",i:g.end,activeIndex:currentSection?current:g.end,name:g.grouped?g.name:splitName(rows[g.end].name).name,group:g,collapsed:g.grouped,indent:false,hideIcon:false});
   }else{
     if(c.sectionHeader)list.push({kind:"header",i:g.end,group:g,name:g.name});
     for(let i=g.start;i<=g.end;i++){
       const last=i===g.end;
       list.push({kind:"split",i,activeIndex:i,name:splitName(rows[i].name).name,group:g,indent:c.indentSubs&&(!last||c.indentLast),hideIcon:last&&!c.lastIcon});
     }
   }
 });
 let active=list.findIndex(e=>e.kind==="split"&&(e.activeIndex===current||e.i===current));
 if(active<0)active=0;
 // In contextual mode retain the configured preceding section summaries
 // when possible, without hiding the active split in an undersized viewport.
 if(c.subMode==="contextual"&&c.minSectionsBefore>0){
   const reference=manual?list.findIndex(e=>e.kind==="split"&&e.i===focus):active;
   const before=list.findIndex(e=>e.group===groups[Math.max(0,focusGroup-c.minSectionsBefore)]);
   if(before>=0&&reference>=before&&reference-before<capacity) c={...c,upcoming:Math.min(c.upcoming,Math.max(0,capacity-1-(reference-before)))};
 }
 const focusEntry=manual?list.findIndex(e=>e.kind==="split"&&e.i===focus):active;
 return {list,active:index==null?null:active,settings:c,focusEntry:Math.max(0,focusEntry),focusGroupStart:groups[focusGroup]?.start??null,manual};
}
export function projectSubsplits(rows,index,phase,c,capacity=c.total,manualStart=null){
 const {list,active,settings}=projectedEntries(rows,index,c,capacity);
 const range=splitViewport(list.length,active,settings,capacity,manualStart);
 return {start:range.start,maxStart:range.maxStart,rows:range.rows.map(i=>i==null?null:list[i]),pinned:range.pinned==null?null:list[range.pinned]};
}
// A contextual browse position identifies one raw split. Exactly its
// section is expanded; all other groups remain summaries.
export function subsplitScrollPlan(rows,index,c,capacity=c.total,browsePosition=null){
 const {list,active,settings,focusEntry,focusGroupStart,manual}=projectedEntries(rows,index,c,capacity,browsePosition);
 let reference=manual?focusEntry:active;
 let entries=list,range=splitScrollPlan(list.length,reference,settings,capacity);
 const group=list[reference]?.group;
 const headerIndex=list.findIndex(e=>e.kind==="header"&&e.group===group);
 const pinnedHeader=manual&&range.slots>1&&headerIndex>=0?list[headerIndex]:null;
 if(pinnedHeader){
  // The pinned header occupies a fixed row above the scrolling viewport.
  entries=list.filter((_,i)=>i!==headerIndex);
  reference--;
  range=splitScrollPlan(entries.length,reference,settings,Math.min(capacity,c.total)-1);
 }
 const headerAhead=!pinnedHeader&&range.slots>1&&headerIndex>=0;
 let start=headerAhead?Math.min(range.start,reference-1):range.start;
 let browseRange=null;
 if(manual&&group?.grouped){
  // The pinned final split is outside the scrolling rows. Use its nearest
  // sibling as the focus when browsing that final split.
  const focus=Math.min(reference,(range.pinned??entries.length)-1);
  if(entries[focus]?.kind==="split"&&entries[focus].group===group){
   const first=headerAhead?1:0,last=range.slots-1;
   const middle=Math.floor((first+last)/2);
   const limit=position=>Math.max(0,Math.min(range.maxStart,position));
   start=limit(focus-middle);
   browseRange={
    min:limit(focus-Math.min(last,middle+1)),
    max:limit(focus-Math.max(first,middle-1)),
   };
  }
 }
 return {...range,start,browseRange,focusGroupStart,pinnedHeader,rows:range.rows.map(i=>i==null?null:entries[i]),pinned:range.pinned==null?null:entries[range.pinned]};
}
export function advanceBrowsePosition(rows,position,direction){
 if(!rows.length)return 0;
 return Math.max(0,Math.min(rows.length-1,(position??0)+Math.sign(direction)));
}
// A step starts from the existing viewport. After a section expands or
// collapses, keep the focused split near the middle of the visible rows.
export function browseScrollStart(plan,previousEntry,direction){
 const mapped=projectedAnchorIndex(plan.rows,previousEntry);
 if(mapped<0)return plan.start;
 const start=Math.min(mapped,plan.maxStart);
 const min=plan.browseRange?.min??0,max=plan.browseRange?.max??plan.maxStart;
 return Math.max(min,Math.min(max,start+Math.sign(direction)));
}
// Preserve the visible row through both expansion and collapse of a section.
export function projectedAnchorIndex(entries,anchor){
 if(!anchor)return -1;
 if(anchor.collapsed){
  const sectionStart=anchor.group.start;
  const header=entries.findIndex(e=>e?.kind==="header"&&e.group.start===sectionStart);
  if(header>=0)return header;
  const first=entries.findIndex(e=>e?.kind==="split"&&e.i===sectionStart);
  if(first>=0)return first;
 }
 const exact=entries.findIndex(e=>e&&e.kind===anchor.kind&&e.i===anchor.i);
 if(exact>=0)return exact;
 return entries.findIndex(e=>e?.collapsed&&e.group.start===anchor.group?.start);
}
const data=(r,method)=>r?.times?.[method==="GameTime"?"gameTime":"realTime"];
function timeAt(v,index,method,comparison,actual){
 if(index<0)return 0;
 const r=v.rows[index],d=data(r,method);
 return actual?(d?d.actual:method===v.method?r?.actual:null):d?.comparisons?.[comparison]?.split??(method===v.method&&comparison===v.comparison?r?.target:null);
}
const subtract=(a,b)=>a!=null&&b!=null?a-b:null;
export function sectionTimes(v,g,c){
 const method=c.sectionMethod==="current"?v.method:c.sectionMethod,comparison=c.sectionComparison==="current"?v.comparison:c.sectionComparison;
 const active=v.index!=null&&v.phase!=="Ended"&&v.index>=g.start&&v.index<=g.end;
 const complete=v.phase==="Ended"||v.index!=null&&v.index>g.end;
 const actualStart=timeAt(v,g.start-1,method,comparison,true);
 const target=subtract(timeAt(v,g.end,method,comparison,false),timeAt(v,g.start-1,method,comparison,false));
 const total=complete?subtract(timeAt(v,g.end,method,comparison,true),actualStart):target;
 const live=active?subtract(v.timerDetails?.[method==="GameTime"?"gameTime":"realTime"]?.time,actualStart):null;
 const duration=active?live:complete?total:null;
 const difference=subtract(duration,target);
 const overrun=difference!=null&&difference>0?difference:null;
 return {total,live,active,overrun};
}

export const reserveBlankIcon=(entry,c)=>!!(c.indentBlankIcons&&entry?.indent&&!entry.hideIcon);
