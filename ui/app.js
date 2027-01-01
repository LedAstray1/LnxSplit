import {HOTKEY_ACTIONS,defaultPreferences,eventChord,displayChord,actionForChord,refreshInterval,duplicateBinding} from "./settings-model.js";
import {titleSchema,titleSettings,titleFont,titleComponent,titleHeight,titleNameVariants,fitTitleText,previewGameIcon} from "./title-model.js";
import {textSchema,textSettings,textFont,textHeight,textComponent} from "./text-model.js";
import {graphSchema,graphSettings,graphHeight,graphState,graphRequest} from "./graph-model.js";
import {renderGraph} from "./graph-renderer.js";
import {worldRecordSchema,worldRecordSettings,worldRecordHeight,worldRecordText,worldRecordAuthorText,fitWorldRecordLabel} from "./world-record-model.js";
import {worldRecordQuery,createWorldRecordCache,browserSpeedrunGet} from "./world-record-api.js";
import {totalPlaytimeSchema,totalPlaytimeSettings,totalPlaytimeHeight,totalPlaytime,previewHistoryPlaytime} from "./total-playtime-model.js";
import {sumOfBestSchema,sumOfBestSettings,sumOfBestHeight,sumOfBest,fitSumOfBestLabel} from "./sum-of-best-model.js";
import {globalLayoutSchema,globalLayoutSettings,layoutOpacity,systemFontCss,fontProperties,layoutFont,LAYOUT_TEXT_LINE_HEIGHT,timerFontScale,glyphEffects,deltaColor,shouldIgnoreMouse} from "./global-layout-model.js";
import {runPredictionSchema,runPredictionSettings,runPredictionHeight,runPrediction} from "./run-prediction-model.js";
import {previousSegmentSchema,previousSegmentSettings,previousSegmentHeight,previousSegment} from "./previous-segment-model.js";
import {possibleTimeSaveSchema,possibleTimeSaveSettings,possibleTimeSaveHeight,possibleTimeSave} from "./possible-time-save-model.js";
import {deltaSchema,deltaSettings,deltaHeight,deltaComponent} from "./delta-model.js";
import {currentComparisonSchema,currentComparisonSettings,currentComparisonHeight,currentComparison} from "./current-comparison-model.js";
import {comparisonTimeSchema,comparisonTimeSettings,comparisonTimeHeight,comparisonTime} from "./comparison-time-model.js";
import {subsplitScrollPlan,projectedAnchorIndex,advanceBrowsePosition,browseScrollStart,splitName,sectionTimes,reserveBlankIcon,detailedTimerAnnotations} from "./subsplits-model.js";
import {splitsSchema,normalizeSplits,splitScrollPlan,wheelPixels,splitWheelSteps,columnValue,formatColumn,isSplitList} from "./splits-model.js";
import {PreviewEngine,timeParts,parseTime} from "./preview-engine.js";
import {COMPACT_SIZE,RUN_SIZE,compactParts,detailedTimerHeight,splitAreaHeight,splitCapacity,splitGridMetrics,splitLayoutSettings,runLayoutHeight,layoutGeometry,scaledLayoutHeight,sizeWithAspect,SIZE_LIMITS,scaledPx,scaledPixels} from "./window-model.js";
import {COMPONENT_GROUPS,componentLabel,componentMenuLabel,normalizeLayout,visibleComponents,moveComponent,appendComponent,supported,parseLegacyLayout,serializeLayout,LAYOUT_EXTENSION} from "./layout-model.js";
import {isTimer,timerSchema,timerSettings,timerParts,segmentComparison,segmentComparisonText,comparisonDisplayLabel,timerClockColor,selectedMethod,fieldEnabled,fieldVisible} from "./timer-model.js";
import {createLayoutEditSession,layoutSettingsTabs,defaultLayoutDraft} from "./layout-edit-session.js";
const $=id=>document.getElementById(id);
const native=!!window.__TAURI__;
const opaqueWindow=native&&window.__LNXSPLIT_OPAQUE_WINDOW__===true;
const invoke=native?window.__TAURI__.core.invoke:null;
const win=native?window.__TAURI__.window.getCurrentWindow():null;
const preview=native?null:new PreviewEngine();
const worldRecords=createWorldRecordCache(native?(path,params)=>invoke("speedrun_get",{path,params}):browserSpeedrunGet);
let revision=0;let settings=normalizeLayout(),view=null,busy=false,polling=false,menuPos={x:0,y:0},noticeTimer,nativeEditorOpen=false,resetDialogOpen=false;
let mounted=[],mountKey="",layoutSessionId=0;
let ignoredMouse=false,mouseUnsupported=false;
let appPrefs=defaultPreferences(),globalKeys=false,settingsReady=!native;
let systemFontFamily="system-ui";
let layoutPath=null;
try{
 const cached=JSON.parse(localStorage.getItem("layout-v1")||"{}");
 settings=normalizeLayout(cached);
 if(typeof cached?.layoutPath==="string")layoutPath=cached.layoutPath;
}catch{}
let savedLayout=serializeLayout(settings);
try{
 const snapshot=localStorage.getItem("layout-saved-v1");
 if(snapshot)savedLayout=serializeLayout(normalizeLayout(JSON.parse(snapshot)));
 else localStorage.setItem("layout-saved-v1",savedLayout);
}catch{}
function notify(message){$("notice").textContent=String(message);$("notice").hidden=false;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$("notice").hidden=true,5500);}
function refitWorldRecord(m){
 const label=m.el.querySelector(".lc-world-record-label"),author=m.el.querySelector(".lc-world-record-author");
 fitWorldRecordLabel(label,m.settings?.twoRows||author.hidden?null:author,m.el,m.settings?.centered!==false);
}
const displayScale=()=>view?.hasRun?settings.layoutScale:1;
const pixels=value=>scaledPixels(value,displayScale());
const px=value=>scaledPx(value,displayScale());
function applyVisibility(){
 const hasRun=!!view?.hasRun,entries=visibleComponents(settings,hasRun);
 const key=JSON.stringify([hasRun,entries.map(c=>c.kind)]);
 $("timer-window").classList.toggle("empty",!hasRun);
 applySizeStyle(hasRun);
 if(key!==mountKey){
   mountKey=key;
   for(const m of mounted){m.iconObserver?.disconnect();m.labelObserver?.disconnect();}
   mounted=entries.map(c=>{
     const m={kind:c.kind,spec:c,el:$("component-"+(c.kind==="subsplits"?"splits":c.kind)).content.firstElementChild.cloneNode(true)};
     if(m.kind==="subsplits"){
       const scroll=m.el.querySelector(".lc-split-scroll");
       scroll.addEventListener("scroll",()=>clipStickySectionRows(m,scroll),{passive:true});
     }
     if(isSplitList(m.kind))m.el.addEventListener("wheel",e=>{
       if(e.ctrlKey||!view||!m.listSettings||!e.deltaY)return;
       const scroll=m.el.querySelector(".lc-split-scroll"),c=m.listSettings;
       e.preventDefault();
       const top=wheelPixels(e.deltaY,e.deltaMode,m.rowHeight,scroll.clientHeight);
       const {steps,remainder}=splitWheelSteps(top,m.rowHeight,m.wheelRemainder);
       m.wheelRemainder=remainder;
       if(!steps)return;
       m.manualScrolling=true;
       if(m.kind==="subsplits"&&c.subMode==="contextual"){
         const before=m.browsePosition??Math.min(view.rows.length-1,view.index??0);
         m.browsePosition=advanceBrowsePosition(view.rows,before,steps);
         renderSplits(m,view,m.rowKey,steps);
       }else{
         const index=Math.max(0,Math.min(m.maxScrollRow,m.scrollRow+steps));
         if(index!==m.scrollRow)scrollToSplitRow(m,scroll,index,true);
       }
     },{passive:false});
     return m;
   });
   $("timer-window").replaceChildren(...mounted.map(m=>m.el));
   for(const m of mounted)if(m.kind==="worldRecord"&&typeof ResizeObserver!=="undefined"){
     m.labelObserver=new ResizeObserver(()=>refitWorldRecord(m));
     m.labelObserver.observe(m.el);
   }
   for(const m of mounted)if(m.kind==="sum"&&typeof ResizeObserver!=="undefined"){
     const label=m.el.querySelector(".lc-sum-label");
     m.labelObserver=new ResizeObserver(()=>fitSumOfBestLabel(label));
     m.labelObserver.observe(label);
   }
   for(const m of mounted)if(m.kind==="title"&&typeof ResizeObserver!=="undefined"){
     m.labelObserver=new ResizeObserver(()=>refitTitle(m));
     for(const line of m.el.querySelectorAll(".lc-game,.lc-category"))m.labelObserver.observe(line);
   }
 }
 // Slider/color changes update existing timer elements in place. The split
 // list keeps its DOM and scrolling when only component settings change.
 mounted.forEach((m,i)=>{
   m.spec=entries[i];
   if(hasRun&&isTimer(m.kind)){
     const configKey=JSON.stringify([settings.base,settings.timerSize,settings.timerFont,settings.timerFontSize,settings.useSystemFonts,settings.timerSystemSize,settings.timerSystemStyle,displayScale(),m.spec.settings]);
     if(m.configKey!==configKey){m.configKey=configKey;configureTimer(m);}
   }
   if(m.kind==="comparisonTime"){
     const c=m.settings=comparisonTimeSettings(m.spec.settings,settings),el=m.el;
     el.style.background=splitBackground(c.backgroundMode,c.backgroundColor,c.backgroundColor2);
     el.classList.toggle("two-rows",c.twoRows);el.style.height=px(comparisonTimeHeight(c,settings));
     el.querySelector(".lc-comparison-time-label").style.color=c.overrideTextColor?c.textColor:"";
     el.querySelector(".lc-value").style.color=c.overrideTimeColor?c.timeColor:"";
   }
   if(m.kind==="text"){
     const c=m.settings=textSettings(m.spec.settings,settings),el=m.el;
     el.style.background=splitBackground(c.backgroundMode,c.backgroundColor,c.backgroundColor2);
     el.classList.toggle("two-rows",c.twoRows);el.style.height=px(textHeight(c,settings));
     for(const side of ["left","right"]){
       const span=el.querySelector(".lc-text-"+side),font=textFont(c,side,settings,systemFontFamily);
       Object.assign(span.style,{color:c[side+"OverrideColor"]?c[side+"Color"]:"",fontFamily:font.family,fontWeight:font.weight,fontStyle:font.style,fontSize:px(font.size)});
     }
   }
   if(m.kind==="graph"){
     m.settings=graphSettings(m.spec.settings);m.el.style.height=px(graphHeight(m.settings));
   }
   if(m.kind==="worldRecord"){
     const c=m.settings=worldRecordSettings(m.spec.settings,settings),el=m.el;
     el.style.background=splitBackground(c.backgroundMode,c.backgroundColor,c.backgroundColor2);
     el.classList.toggle("two-rows",c.twoRows);el.classList.toggle("centered",c.centered);el.style.height=px(worldRecordHeight(c,settings));
     for(const selector of [".lc-world-record-label",".lc-world-record-by",".lc-world-record-author"])el.querySelector(selector).style.color=c.overrideTextColor?c.textColor:"";
     el.querySelector(".lc-value").style.color=c.overrideTimeColor?c.timeColor:"";
     refitWorldRecord(m);
   }
   if(m.kind==="totalPlaytime"){
     const c=m.settings=totalPlaytimeSettings(m.spec.settings,settings),el=m.el;
     el.style.background=splitBackground(c.backgroundMode,c.backgroundColor,c.backgroundColor2);
     el.classList.toggle("two-rows",c.twoRows);el.style.height=px(totalPlaytimeHeight(c,settings));
     el.querySelector(".lc-total-playtime-label").style.color=c.overrideTextColor?c.textColor:"";
     el.querySelector(".lc-value").style.color=c.overrideTimeColor?c.timeColor:"";
   }
   if(m.kind==="sum"){
     const c=m.settings=sumOfBestSettings(m.spec.settings,settings),el=m.el;
     el.style.background=splitBackground(c.backgroundMode,c.backgroundColor,c.backgroundColor2);
     el.classList.toggle("two-rows",c.twoRows);el.style.height=px(sumOfBestHeight(c,settings));
     const label=el.querySelector(".lc-sum-label");
     label.style.color=c.overrideTextColor?c.textColor:"";
     el.querySelector(".lc-value").style.color=c.overrideTimeColor?c.timeColor:"";
     fitSumOfBestLabel(label);
   }
   if(m.kind==="runPrediction"){
     const c=m.settings=runPredictionSettings(m.spec.settings,settings),el=m.el;
     el.style.background=splitBackground(c.backgroundMode,c.backgroundColor,c.backgroundColor2);
     el.classList.toggle("two-rows",c.twoRows);el.style.height=px(runPredictionHeight(c,settings));
     el.querySelector(".lc-run-prediction-label").style.color=c.overrideTextColor?c.textColor:"";
     el.querySelector(".lc-value").style.color=c.overrideTimeColor?c.timeColor:"";
   }
   if(m.kind==="previous"){
     const c=m.settings=previousSegmentSettings(m.spec.settings,settings),el=m.el;
     el.style.background=splitBackground(c.backgroundMode,c.backgroundColor,c.backgroundColor2);
     el.classList.toggle("two-rows",c.twoRows);el.style.height=px(previousSegmentHeight(c,settings));
     el.querySelector(".lc-previous-segment-label").style.color=c.overrideTextColor?c.textColor:"";
   }
   if(m.kind==="possibleTimeSave"){
     const c=m.settings=possibleTimeSaveSettings(m.spec.settings,settings),el=m.el;
     el.style.background=splitBackground(c.backgroundMode,c.backgroundColor,c.backgroundColor2);
     el.classList.toggle("two-rows",c.twoRows);el.style.height=px(possibleTimeSaveHeight(c,settings));
     el.querySelector(".lc-possible-time-save-label").style.color=c.overrideTextColor?c.textColor:"";
     el.querySelector(".lc-value").style.color=c.overrideTimeColor?c.timeColor:"";
   }
   if(m.kind==="delta"){
     const c=m.settings=deltaSettings(m.spec.settings,settings),el=m.el;
     el.style.background=splitBackground(c.backgroundMode,c.backgroundColor,c.backgroundColor2);
     el.classList.toggle("two-rows",c.twoRows);el.style.height=px(deltaHeight(c,settings));
     el.querySelector(".lc-delta-label").style.color=c.overrideTextColor?c.textColor:"";
   }
   if(m.kind==="currentComparison"){
     const c=m.settings=currentComparisonSettings(m.spec.settings,settings),el=m.el;
     el.style.background=splitBackground(c.backgroundMode,c.backgroundColor,c.backgroundColor2);
     el.classList.toggle("two-rows",c.twoRows);el.style.height=px(currentComparisonHeight(c,settings));
     el.querySelector(".lc-current-comparison-label").style.color=c.overrideLabelColor?c.labelColor:"";
     el.querySelector(".lc-current-comparison-value").style.color=c.overrideComparisonColor?c.comparisonColor:"";
   }
   if(m.kind==="title"){
     const c=m.settings=titleSettings(m.spec.settings,settings),el=m.el,font=titleFont(c,settings,systemFontFamily);
     el.style.background=splitBackground(c.backgroundMode,c.backgroundColor,c.backgroundColor2);
     el.style.color=c.overrideColor?c.color:"";
     el.style.setProperty("--title-font-family",font.family);el.style.setProperty("--title-font-style",font.style);
     el.style.setProperty("--title-font-weight",font.weight);el.style.setProperty("--title-font-size",px(font.size));
     el.style.height=px(titleHeight(c,settings,view));
     refitTitle(m);
   }
 });
}
function refitLayoutLabels(){
 for(const m of mounted){
   if(m.kind==="sum")fitSumOfBestLabel(m.el.querySelector(".lc-sum-label"));
   else if(m.kind==="worldRecord")refitWorldRecord(m);
   else if(m.kind==="title")refitTitle(m);
 }
}
window.addEventListener("resize",refitLayoutLabels);
document.fonts?.ready.then(refitLayoutLabels);
document.fonts?.addEventListener("loadingdone",refitLayoutLabels);
function syncMouse(){
 if(!native)return;
 if(!settings.ignoreMouse)mouseUnsupported=false;
 if(mouseUnsupported)return;
 const next=shouldIgnoreMouse(settings,view,document.hasFocus(),nativeEditorOpen);
 if(next===ignoredMouse)return;
 ignoredMouse=next;
 if(typeof win.setIgnoreCursorEvents!=="function"){mouseUnsupported=true;ignoredMouse=false;return;}
 win.setIgnoreCursorEvents(next).catch(e=>{ignoredMouse=false;mouseUnsupported=true;notify("Mouse passthrough unavailable: "+e);});
}
function applyLayout(persist=true){
 const root=document.documentElement,el=$("timer-window");
 for(const k of ["base","row","alternate","active","text","ahead","behind","aheadLosing","behindGaining","bestSegment","notRunning","personalBest","paused","thinSeparators","separators","textOutlines","shadows"])root.style.setProperty("--"+k,settings[k]);
 root.style.setProperty("--timer-size",settings.timerSize+"px");root.style.setProperty("--row-size",settings.rowSize+"px");
 for(const [role,key] of [["timer","timerFont"],["times","timesFont"],["text","textFont"]]){
  const f=layoutFont(settings,role,systemFontFamily);root.style.setProperty("--"+role+"-font-family",f.family);root.style.setProperty("--"+role+"-font-weight",f.weight);root.style.setProperty("--"+role+"-font-style",f.style);root.style.setProperty("--"+role+"-font-size",f.size+"px");
 }
 el.style.setProperty("--layout-background",splitBackground(settings.backgroundMode,settings.base,settings.base2));
 el.classList.toggle("no-aa",!settings.antiAliasing);el.classList.toggle("drop-shadows",settings.dropShadows);
 const effects=glyphEffects(settings);
 el.classList.toggle("text-outlines",effects.alpha>0);
 const flood=$("layout-outline-color");flood.setAttribute("flood-color",effects.color);flood.setAttribute("flood-opacity",String(effects.alpha));
 el.style.setProperty("--text-filters",effects.filter);
 el.style.setProperty("--clock-font-scale",String(timerFontScale(settings)));
 // On X11 keep the surface opaque, without overwriting the stored layout opacity.
 root.classList.toggle("opaque-window",opaqueWindow);
 el.style.opacity=String(layoutOpacity(settings,opaqueWindow));
 applyVisibility();if(view){render(view);syncRunHeight();}
 syncMouse();
 if(persist)try{persistLayoutDraft();}catch(e){notify("Could not save Layout: "+e);}
}
async function refreshSystemFont(){
 if(!native||nativeEditorOpen)return;
 try{
  const family=systemFontCss(await invoke("system_font"));
  if(family!==systemFontFamily){systemFontFamily=family;if(settings.useSystemFonts)applyLayout(false);}
 }catch{} // A browser/system fallback is available if GTK cannot supply a name.
}
window.addEventListener("focus",()=>{syncMouse();refreshSystemFont();});window.addEventListener("blur",syncMouse);
function displayLayout(layout,persist){settings=layout;applyLayout(persist);}
function resizeWindow(size){if(!native)return Promise.resolve();return invoke("set_timer_size",{width:Math.round(size.width),height:Math.round(size.height),minWidth:view?.hasRun?220:120});}
// Serialize resize requests: a rapid series of spin-button changes, including
// Cancel, must leave the window at the most recently requested geometry.
let pendingSize=null,activeSize=null,resizing=false,lastRequestedHeight=null,lastRunWidth=settings.layoutWidth??RUN_SIZE.width;
async function queueWindowResize(size,initial=false){
 if(!native)return;
 pendingSize={size,initial:initial||pendingSize?.initial||false};
 if(resizing)return;
 resizing=true;
 try{
   while(pendingSize){
     const next=pendingSize;pendingSize=null;activeSize=next.size;
     await resizeWindow(next.size);
   }
 }catch(e){lastRequestedHeight=null;notify(e);}
 finally{activeSize=null;resizing=false;if(pendingSize){const next=pendingSize;queueWindowResize(next.size,next.initial);}}
}
function naturalLayoutHeight(){return predictedLayoutHeight(settings,view);}
function applySizeStyle(hasRun){
 const el=$("timer-window"),scale=hasRun?settings.layoutScale:1;
 // This is layout/rasterization scaling, not a compositor transform. Fonts
 // are requested at their final pixel size; the renderer never stretches
 // a pre-rendered timer texture.
 el.style.removeProperty("transform");el.style.removeProperty("transform-origin");
 el.style.setProperty("--layout-px",scaledPx(1,scale));
 el.style.setProperty("--layout-line-height",LAYOUT_TEXT_LINE_HEIGHT);
 el.style.setProperty("--text-filters",glyphEffects(settings,scale).filter);
 document.querySelector("#layout-text-outline feMorphology").setAttribute("radius",String(scale));
 el.style.setProperty("--layout-vw","1vw");
 for(const role of ["timer","times","text"]){
   const font=layoutFont(settings,role,systemFontFamily);
   el.style.setProperty("--"+role+"-font-family",font.family);
   el.style.setProperty("--"+role+"-font-style",font.style);
   el.style.setProperty("--"+role+"-font-weight",font.weight);
   el.style.setProperty("--"+role+"-font-size",scaledPx(font.size,scale));
 }
 el.style.setProperty("--timer-size",scaledPx(settings.timerSize,scale));
 el.style.setProperty("--row-size",scaledPx(settings.rowSize,scale));
 const explicitPreview=!native&&hasRun&&settings.layoutWidth!=null;
 el.style.width=explicitPreview?settings.layoutWidth+"px":"100%";
 el.style.height=explicitPreview?scaledLayoutHeight(naturalLayoutHeight(),scale)+"px":"100%";
 if(explicitPreview)el.style.setProperty("--layout-vw",settings.layoutWidth/100+"px");
}
function syncRunHeight(initial=false,forcedWidth=null){
 if(!native||!view?.hasRun||nativeEditorOpen)return;
 const height=scaledLayoutHeight(naturalLayoutHeight(),settings.layoutScale,window.screen?.availHeight);
 if(!initial&&forcedWidth==null&&height===lastRequestedHeight)return;
 lastRequestedHeight=height;
 const width=forcedWidth??(initial?lastRunWidth:pendingSize?.size.width??activeSize?.width??window.innerWidth);
 queueWindowResize({width,height},initial);
}
function color(el,d){el.classList.toggle("ahead",d!=null&&d<0);el.classList.toggle("behind",d!=null&&d>0);}
const splitIcons=new Map();
// A full scrollable list may contain hundreds of icons. Request them only
// when they enter the visible area, not all at once while mounting the run.
function fetchRowIcon(img,index,id){
 if(!native||id==null)return;
 img.dataset.iconIndex=index;img.dataset.iconId=id;img.hidden=false;img.style.visibility="hidden";
}
function loadRowIcon(img){
 const id=Number(img.dataset.iconId),index=Number(img.dataset.iconIndex),key=String(id);
 if(!splitIcons.has(key)){
  if(splitIcons.size>512)splitIcons.clear();
  splitIcons.set(key,invoke("segment_icon",{index,id}).catch(()=>null));
 }
 splitIcons.get(key).then(url=>{if(url&&img.isConnected){img.src=url;img.hidden=false;img.style.visibility="visible";}});
}
function observeRowIcons(m){
 m.iconObserver?.disconnect();
 if(!native)return;
 const images=m.el.querySelectorAll("img[data-icon-id]");
 if(typeof IntersectionObserver==="undefined"){for(const img of images)loadRowIcon(img);return;}
 m.iconObserver=new IntersectionObserver((entries,observer)=>{
  for(const e of entries)if(e.isIntersecting){observer.unobserve(e.target);loadRowIcon(e.target);}
 });
 for(const img of images)m.iconObserver.observe(img);
}
function splitBackground(mode,first,second){
 return mode==="transparent"?"transparent":mode==="vertical"||mode==="horizontal"?`linear-gradient(${mode==="vertical"?"to bottom":"to right"},${first},${second})`:first;
}
// Fit numeric columns to the actual displayed values, not a percentage of
// the entire window. All rows, headers and the pinned split share the tracks.
const columnCanvas=document.createElement("canvas");
const columnContext=columnCanvas.getContext("2d");
function splitGrid(widths){return ["minmax(0,1fr)",...widths.map(w=>`minmax(0,${w}px)`)].join(" ");}
function fitSplitColumns(m,c){
 const widths=c.columns.map(()=>0),el=m.el;
 const header=el.querySelector(".lc-split-header");
 const styles=new Map(),measures=new Map(),digitsByFont=new Map();
 const measure=(cell,kind)=>{
   const value=cell.textContent;if(!value)return 0;
   if(!styles.has(kind)){
     const font=getComputedStyle(cell);styles.set(kind,`${font.fontStyle} ${font.fontWeight} ${font.fontSize} ${font.fontFamily}`);
   }
   const font=styles.get(kind),key=font+"|"+value;if(measures.has(key))return measures.get(key);
   if(!columnContext)return pixels(value.length*8+2);
   columnContext.font=font;
   if(!digitsByFont.has(font))digitsByFont.set(font,"0123456789".split("").reduce((a,b)=>columnContext.measureText(a).width>=columnContext.measureText(b).width?a:b));
   const widest=digitsByFont.get(font);
   const width=Math.ceil(Math.max(columnContext.measureText(value).width,columnContext.measureText(value.replace(/\d/g,widest)).width))+pixels(2);
   measures.set(key,width);return width;
 };
 for(const cell of el.querySelectorAll(".split-column")){
   const j=+cell.dataset.column; widths[j]=Math.max(widths[j],measure(cell,cell.classList.contains("delta")?"delta":"time"));
 }
 if(c.columnLabels)for(const [j,cell] of [...header.children].slice(1).entries())widths[j]=Math.max(widths[j],Math.min(pixels(100),measure(cell,"header")));
 // Even when the delta is empty, reserve only the width of a short value,
 // rather than a large fixed column. This avoids a jump at the first split.
 const sampleWidth=text=>{if(!columnContext)return pixels(text.length*8);const f=layoutFont(settings,"times",systemFontFamily);columnContext.font=`${f.style} ${f.weight} ${px(f.size)} ${f.family}`;return Math.ceil(columnContext.measureText(text).width)+pixels(2);};
 for(let j=0;j<widths.length;j++){
   const column=c.columns[j],isDelta=column.type==="delta"||column.type==="segmentDelta";
   const digits=+(isDelta?c.deltaAccuracy:c.timeAccuracy);
   const sample=(isDelta?"+0":"0:00")+(digits?"."+"0".repeat(digits):"");
   widths[j]=Math.max(widths[j],sampleWidth(sample));
 }
 // The section total can have more precision than regular split times.
 for(const total of el.querySelectorAll(".section-grid>.section-total:not([hidden])")){
   const last=widths.length-1;
   widths[last]=Math.max(widths[last],measure(total,"section-total"));
 }
 const grid=splitGrid(widths);if(m.columnGrid===grid)return;m.columnGrid=grid;el.style.setProperty("--split-grid",grid);
}
function createSplitRow(r,i,v,c,entry=null){
 const row=document.createElement("div"),active=i!=null&&v.index!=null&&(entry?.activeIndex??i)===v.index&&v.phase!=="Ended",position=active?"Current":v.index!=null&&i<v.index?"Before":"After";
 row.className="split"+(i%2?" alternate":"")+(active?" current":"")+(c.twoRows?" two-rows":"");
 if(c.thinSeparators)row.classList.add("thin-separator");
 row.style.background=active?splitBackground(c.currentMode,c.currentColor,c.currentColor2):c.backgroundMode==="alternating"?(i%2?c.backgroundColor2:c.backgroundColor):"transparent";
 row.dataset.index=i??"";
 if(entry){row.dataset.activeIndex=entry.activeIndex;if(entry.collapsed)row.dataset.groupStart=entry.group.start;}
 if(entry&&entry.group.grouped&&!entry.collapsed&&c.subOverride&&!active)row.style.background=splitBackground(c.subBgMode,c.subBgColor,c.subBgColor2);
 const rawName=r?.name??"";
 const displayName=entry?.name??(c.hideSubsplitMarkers?splitName(rawName).name:rawName);
 const indent=entry?entry.indent:!c.hideSubsplitMarkers&&rawName.startsWith("-");
 const name=document.createElement("span");name.className="split-name"+(indent?" sub":"");
 const blankIcon=reserveBlankIcon(entry,c);
 if(r&&c.icons&&!entry?.hideIcon&&(r.iconId!=null||blankIcon)){
  const img=document.createElement("img");img.className="split-icon";img.hidden=!blankIcon;img.style.visibility="hidden";img.alt="";img.style.width=img.style.height=px(Math.floor(c.height*c.iconSize/100/(c.twoRows?2:1)));if(c.iconShadows)img.classList.add("shadow");if(r.iconId==null){img.classList.add("empty-icon");img.removeAttribute("src");}name.append(img);fetchRowIcon(img,i,r.iconId);
 }
 const label=document.createElement("span");label.className="split-name-text layout-text-clip";label.textContent=displayName;if(r&&c.abbreviate)label.classList.add("abbreviate");
 name.append(label);if(c.nameOverride)name.style.color=c["name"+position];row.append(name);
 for(const [j,column] of c.columns.entries()){
  const cell=document.createElement("span");cell.className="split-column layout-text-clip";cell.dataset.column=j;if(c.twoRows)cell.style.gridColumn=String(j+2);row.append(cell);
 }
 if(r)updateSplitValues(row,i,v,c,position);
 if(r&&c.abbreviate)requestAnimationFrame(()=>{
   if(!label.isConnected||label.scrollWidth<=label.clientWidth)return;
   const words=displayName.trim().split(/\s+/);
   if(words.length>1){for(let j=0;j<words.length-1;j++){if(words[j].length>2)words[j]=words[j][0]+".";label.textContent=words.join(" ");if(label.scrollWidth<=label.clientWidth)break;}}
 });
 return row;
}
function updateSplitValues(row,i,v,c,position){
 let changed=false;
 position??=i===v.index&&v.phase!=="Ended"?"Current":v.index!=null&&i<v.index?"Before":"After";
 row.querySelectorAll(".split-column").forEach((cell,j)=>{
  const value=columnValue(v,i,c.columns[j],row.dataset.groupStart==null?null:+row.dataset.groupStart);const formatted=formatColumn(value.value,value.isDelta,c);if(cell.textContent!==formatted){changed ||= cell.textContent.replace(/\d/g,"0")!==formatted.replace(/\d/g,"0");cell.textContent=formatted;}
  if(cell.classList.contains("delta")!==value.isDelta)changed=true;
  cell.classList.toggle("delta",value.isDelta);cell.classList.toggle("split-time",!value.isDelta);color(cell,value.isDelta?value.value:null);
  const column=c.columns[j],previous=i>0?columnValue(v,i-1,column):null;
  const method=column.method==="current"?v.method:column.method,methodKey=method==="GameTime"?"gameTime":"realTime",r=v.rows[i]?.times?.[methodKey],priorActual=i===0?0:v.rows[i-1]?.times?.[methodKey]?.actual;
  const gold=value.isDelta&&!value.live&&row.dataset.groupStart==null&&r?.actual!=null&&r.best!=null&&priorActual!=null&&r.actual-priorActual<=r.best+1e-6;
  if(value.live)cell.style.color=c.liveOverride?c.liveColor:"var(--text)";
  else if(value.isDelta)cell.style.color=deltaColor(value.value,previous?.isDelta?previous.value:null,settings,gold);
  else cell.style.color=c.timeOverride?c["time"+position]:"";
 });
 return changed;
}
function createSectionHeader(entry,v,c){
 const row=document.createElement("div");row.className="split-section-header";row.style.background=splitBackground(c.sectionBgMode,c.sectionBg,c.sectionBg2);
 if(c.thinSeparators)row.classList.add("thin-separator");
 const name=document.createElement("span");name.className="section-heading";if(c.sectionTextOverride)name.style.color=c.sectionNameColor;
 if(c.icons&&c.sectionIcon&&v.rows[entry.i]?.iconId!=null){const img=document.createElement("img");img.className="split-icon";img.alt="";img.hidden=true;img.style.width=img.style.height=px(Math.floor(c.height*c.iconSize/100));if(c.iconShadows)img.classList.add("shadow");name.append(img);fetchRowIcon(img,entry.i,v.rows[entry.i].iconId);}
 const label=document.createElement("span");label.className="layout-text-clip";label.textContent=c.sectionName?entry.name:"";name.append(label);
 const lead=document.createElement("span");lead.className="section-lead";lead.append(name);
 const target=document.createElement("span");target.className="section-total";if(c.sectionTextOverride)target.style.color=c.sectionTimeColor;
 const timer=document.createElement("span");timer.className="section-timer";timer.style.color=c.sectionTimerColor;timer.classList.toggle("section-gradient",c.sectionGradient);
 const deltaColumn=c.columns.findIndex(({type})=>["delta","segmentDelta","deltaOrSplit","segmentDeltaOrTime"].includes(type));
 if(deltaColumn>=0&&deltaColumn<c.columns.length-1){
  const edge=deltaColumn+3;
  row.classList.add("section-grid");
  lead.style.gridColumn=`1 / ${edge}`;
  target.style.gridColumn=`${edge} / -1`;
  lead.append(timer);
  row.append(lead,target);
 }else if(deltaColumn>=0){
  // The last column's right edge belongs to the timer when both values are visible.
  lead.append(target,timer);
  row.append(lead);
 }else{
  lead.append(timer);
  row.append(lead,target);
 }
 row.dataset.sectionStart=entry.group.start;row.dataset.sectionEnd=entry.group.end;
 updateSectionHeader(row,entry.group,v,c);return row;
}
function updateSectionHeader(row,group,v,c){
 const t=sectionTimes(v,group,c),target=row.querySelector(".section-total"),timer=row.querySelector(".section-timer");
 const total=t.overrun!=null?"+"+timerParts(t.overrun,"compact",c.sectionAccuracy).join(""):t.total==null?"—":timerParts(t.total,"minutes",c.sectionAccuracy).join("");
 const totalSizeChanged=target.textContent.replace(/\d/g,"0")!==total.replace(/\d/g,"0");
 target.hidden=!c.sectionTotal;
 if(target.textContent!==total)target.textContent=total;
 target.style.color=t.overrun!=null?"var(--behind)":c.sectionTextOverride?c.sectionTimeColor:"";
 timer.hidden=!c.sectionTimer||!t.active||t.live==null;
 const elapsed=t.live==null?"":timerParts(t.live,"minutes",c.sectionTimerAccuracy).join("");
 if(timer.textContent!==elapsed)timer.textContent=elapsed;
 return c.sectionTotal&&totalSizeChanged&&row.classList.contains("section-grid");
}
function splitScrollContent(entries,makeRow){
 const content=document.createDocumentFragment();
 let sectionRows=null,group=null;
 for(const entry of entries){
  const row=makeRow(entry);
  if(entry?.kind==="header"){
   const section=document.createElement("div");
   section.className="split-section";
   sectionRows=document.createElement("div");
   section.append(row,sectionRows);
   group=entry.group;
   content.append(section);
  }else{
   if(entry?.group!==group){
    sectionRows=null;
    group=null;
   }
   (sectionRows??content).append(row);
  }
 }
 return content;
}
function clipStickySectionRows(m,scroll){
 let clippedRows=null,overlap=0;
 if(scroll.classList.contains("sticky-section-headers")){
  const top=scroll.getBoundingClientRect().top;
  for(const section of scroll.querySelectorAll(".split-section")){
   const bounds=section.getBoundingClientRect();
   if(bounds.top>top)break;
   if(bounds.bottom<=top)continue;
   const [header,rows]=section.children;
   overlap=header.getBoundingClientRect().bottom-rows.getBoundingClientRect().top;
   if(overlap>0)clippedRows=rows;
   break;
  }
 }
 // Clip only the covered part of the rows, preserving the header's opacity.
 if(m.clippedSectionRows&&m.clippedSectionRows!==clippedRows)m.clippedSectionRows.style.clipPath="";
 if(clippedRows)clippedRows.style.clipPath=`inset(${overlap}px 0 0)`;
 m.clippedSectionRows=clippedRows;
}
function scrollToSplitRow(m,scroll,index,smooth=false){
 const top=index*m.rowHeight;
 // Store the destination so rapid wheel steps never use an in-between row.
 m.scrollRow=index;
 if(smooth&&!window.matchMedia("(prefers-reduced-motion: reduce)").matches){
  scroll.scrollTo({top,behavior:"smooth"});
 }else scroll.scrollTop=top;
 if(m.kind==="subsplits")clipStickySectionRows(m,scroll);
}
function renderSplits(m,v,rowKey,browseStep=0){
 const sub=m.kind==="subsplits",c=splitLayoutSettings(normalizeSplits(m.spec.settings,settings,m.kind),settings),el=m.el,scroll=el.querySelector(".lc-split-scroll"),pin=el.querySelector(".lc-last-split"),header=el.querySelector(".lc-split-header");
 const scale=displayScale(),{rowHeight,columnHeight,dividerHeight}=splitGridMetrics(c,scale);
 const oldEntries=m.scrollEntries;
 const oldHeight=m.rowHeight,oldTop=scroll.scrollTop;
 el.style.background=c.backgroundMode==="alternating"?c.backgroundColor:splitBackground(c.backgroundMode,c.backgroundColor,c.backgroundColor2);
 el.style.setProperty("--split-height",rowHeight+"px");
 el.style.setProperty("--split-column-height",columnHeight+"px");
 el.style.setProperty("--split-divider-height",dividerHeight+"px");
 el.style.flexBasis=px(splitAreaHeight(c));
 const height=el.offsetHeight,capacity=height>0?splitCapacity(c,height,scale):c.total;
 const anchor=JSON.stringify([v.path,v.game,v.category,v.rows.length,v.index,v.phase==="NotRunning",c.subMode,c.onlyCurrent,c.sectionHeader,c.minSectionsBefore]);
 const reset=m.scrollAnchor!==anchor;
 if(reset){m.scrollAnchor=anchor;m.manualScrolling=false;m.browsePosition=null;m.wheelRemainder=0;}
 const browse=sub&&c.subMode==="contextual"&&m.manualScrolling&&Number.isFinite(m.browsePosition);
 const plan=sub?subsplitScrollPlan(v.rows,v.index,c,capacity,browse?m.browsePosition:null):splitScrollPlan(v.rows.length,v.index,c,capacity);
 m.rowKey=rowKey;m.listSettings=c;m.rowHeight=rowHeight;m.maxScrollRow=plan.maxStart;
 const start=browse&&browseStep?browseScrollStart(plan,oldEntries?.[m.scrollRow],browseStep):plan.start;
 const key=JSON.stringify([rowKey,c,capacity,scale,settings.textFont,settings.timesFont,settings.textFontSize,settings.timesFontSize,settings.useSystemFonts,settings.textSystemStyle,settings.timesSystemStyle,settings.textSystemSize,settings.timesSystemSize,systemFontFamily,browse?plan.focusGroupStart:null]);
 const pinnedHeader=plan.pinnedHeader;
 const makeRow=entry=>entry==null?createSplitRow(null,null,v,c):sub?entry.kind==="header"?createSectionHeader(entry,v,c):createSplitRow(v.rows[entry.i],entry.i,v,c,entry):createSplitRow(v.rows[entry],entry,v,c);
 if(key===m.splitKey&&browse&&browseStep&&start!==m.scrollRow)scrollToSplitRow(m,scroll,start,true);
 if(key!==m.splitKey){
  m.splitKey=key;header.hidden=!c.columnLabels;header.style.color=c.labelColor;
  const spacer=document.createElement("span");header.replaceChildren(spacer,...c.columns.map(column=>{const s=document.createElement("span");s.className="layout-text-clip";s.textContent=column.name;return s;}));
  // Render the full projected list inside a fixed-height scroll viewport.
  // The final split always stays outside that scroll container.
  scroll.style.maxHeight=plan.slots*rowHeight+"px";
  scroll.style.flex=plan.pinned!=null&&!c.lockLast?"0 1 auto":"1 1 auto";
  pin.style.marginTop=plan.pinned!=null&&c.lockLast?"auto":"0";
  const pinnedSection=el.querySelector(".lc-browse-section-header");
  pinnedSection.replaceChildren(...(pinnedHeader?[createSectionHeader(pinnedHeader,v,c)]:[]));
  pinnedSection.hidden=!pinnedHeader;
  scroll.classList.toggle("sticky-section-headers",sub&&plan.slots>1&&!pinnedHeader);
  scroll.replaceChildren(splitScrollContent(plan.rows,makeRow));
  pin.replaceChildren(...(plan.pinned!=null?[makeRow(plan.pinned)]:[]));
  pin.classList.toggle("last-separator",c.lastSeparator&&c.lockLast&&plan.pinned!=null);
  if(c.lastSeparator&&v.rows.length>1){
    if(plan.pinned!=null&&!c.lockLast)pin.firstElementChild?.classList.add("last-separator");
    else if(plan.pinned==null)scroll.querySelector(`[data-index="${v.rows.length-1}"]`)?.classList.add("last-separator");
  }
  let restoredStart=start;
  if(m.manualScrolling&&!reset&&!browseStep&&oldEntries){
   const previous=oldEntries[m.scrollRow];
   if(browse)restoredStart=browseScrollStart(plan,previous,0);
   else{
    const mapped=sub?projectedAnchorIndex(plan.rows,previous):plan.rows.indexOf(previous);
    if(mapped>=0)restoredStart=Math.min(plan.maxStart,mapped);
   }
  }
  // Section changes replace the scrolling rows. Start from the remapped
  // visible row and keep the animation near its new grid position.
  let smooth=false;
  if(browse&&browseStep&&oldEntries&&oldHeight){
   const oldIndex=Math.floor(oldTop/oldHeight);
   const mapped=projectedAnchorIndex(plan.rows,oldEntries[oldIndex]);
   if(mapped>=0){
    const top=restoredStart*rowHeight;
    const previousTop=(mapped+oldTop/oldHeight-oldIndex)*rowHeight;
    scroll.scrollTop=Math.max(0,Math.min(top+rowHeight,Math.max(top-rowHeight,previousTop)));
    smooth=true;
   }
  }
  scrollToSplitRow(m,scroll,restoredStart,smooth);
  m.scrollEntries=plan.rows;
  fitSplitColumns(m,c);observeRowIcons(m);
 }else if(v.index!=null&&v.phase!=="Ended"){
  const row=el.querySelector(sub?`[data-active-index="${v.index}"]`:`[data-index="${v.index}"]`);
  let refit=row&&updateSplitValues(row,+row.dataset.index,v,c,"Current");
  if(sub)for(const row of el.querySelectorAll(".split-section-header")){
   if(updateSectionHeader(row,{start:+row.dataset.sectionStart,end:+row.dataset.sectionEnd},v,c))refit=true;
  }
  if(refit)fitSplitColumns(m,c);
 }
}
function fontStyle(el,font){
 const match=font.match(/\s+(\d+(?:\.\d+)?)$/);
 let family=match?font.slice(0,match.index):font;
 const bold=/\b(?:Bold|Semibold|Heavy|Black)\b/i.test(family),italic=/\b(?:Italic|Oblique)\b/i.test(family);
 family=family.replace(/\b(?:Bold|Semibold|Heavy|Black|Italic|Oblique|Regular|Medium|Light)\b/gi,"").trim();
 el.style.fontFamily=family||"sans-serif";el.style.fontWeight=bold?"700":"400";el.style.fontStyle=italic?"italic":"normal";el.style.fontSize=px(match?fontProperties(font).size:40/3);
}
function configureTimer(m){
 const c=m.settings=timerSettings(m.kind,{backgroundColor:settings.base,...m.spec.settings},settings.timerSize,view?.comparisons);
 const el=m.el, detailed=m.kind==="detailed";
 const bg=c.backgroundMode==="transparent"?"transparent":c.backgroundMode==="vertical"||c.backgroundMode==="horizontal"?
   `linear-gradient(${c.backgroundMode==="vertical"?"to bottom":"to right"},${c.backgroundColor},${c.backgroundColor2})`:c.backgroundColor;
 el.style.background=bg;
 const clock=detailed?el.querySelector(".lc-attempt-clock"):el;
 function setupClock(clock,size,frac,gradient){
   clock.style.setProperty("--component-size",px(size*timerFontScale(settings)));clock.style.setProperty("--fraction-ratio",frac/100);
   clock.classList.toggle("clock-gradient",gradient);
 }
 if(!detailed){
   el.style.height=px(Math.ceil(c.height*Math.max(1,timerFontScale(settings))));setupClock(clock,c.height-10,c.decimalSize,c.gradient);
   el.classList.toggle("clock-centered",c.center);
 }else{
   // Reserve the same height before and during the run, regardless of annotations.
   el.style.height=px(detailedTimerHeight(c,settings));
   setupClock(clock,Math.max(25,(c.height-22)*(1-c.segmentSize/100)),c.decimalSize,c.gradient);
   const segment=el.querySelector(".lc-segment-clock");setupClock(segment,Math.max(16,(c.height-22)*c.segmentSize/100),c.segmentDecimalSize,c.segmentGradient);
   const name=el.querySelector(".lc-detailed-name");fontStyle(name,c.nameFont);name.style.color=c.nameColor;
   const icon=el.querySelector(".lc-detailed-icon");icon.style.width=px(c.iconSize);icon.style.height=px(c.iconSize);
   el.querySelectorAll(".lc-comparison-label").forEach(e=>{fontStyle(e,c.labelFont);e.style.color=c.labelColor;});
   el.querySelectorAll(".lc-comparison-time").forEach(e=>{fontStyle(e,c.timeFont);e.style.color=c.timeColor;});
   el.querySelectorAll(".lc-comparison")[1].hidden=c.hideSecond;
 }
}
let iconKey=null,iconData=null,iconPending=false;
function segmentIcon(v){
 const detail=v.timerDetails,id=detail?.segmentIconId;
 if(id==null)return null;
 const key=String(id);
 if(iconKey!==key){iconKey=key;iconData=null;iconPending=false;}
 if(native&&!iconPending){iconPending=true;invoke("segment_icon",{index:detail.segmentIndex,id}).then(data=>{if(iconKey===key)iconData=data;}).catch(()=>{});}
 return iconData;
}
// A separate lazy icon request avoids serializing the game image on each poll.
let gameIconKey=null,gameIconData=null,gameIconPending=false;
function gameIcon(v){
 if(!native)return v.gameIcon||null;
 const id=v.gameIconId;
 if(id==null){gameIconKey=null;gameIconData=null;gameIconPending=false;return null;}
 const key=String(id);
 if(gameIconKey!==key){gameIconKey=key;gameIconData=null;gameIconPending=false;}
 if(!gameIconPending){gameIconPending=true;invoke("game_icon",{id}).then(data=>{if(gameIconKey===key)gameIconData=data;}).catch(()=>{});}
 return gameIconData;
}
function refitTitle(m){
 if(!m.titleChoices)return;
 const lines=m.el.querySelectorAll(".lc-game,.lc-category"),range=document.createRange();
 lines.forEach((line,index)=>{
   if(line.hidden)return;
   const text=fitTitleText(m.titleChoices[index],candidate=>{
     if(line.textContent!==candidate)line.textContent=candidate;
     range.selectNodeContents(line);
     return range.getBoundingClientRect().width<=line.getBoundingClientRect().width;
   });
   if(line.textContent!==text)line.textContent=text;
 });
}
function renderTitle(m,v){
 const c=m.settings,el=m.el;
 const scope=c.showCategory&&c.showVariables&&Object.keys(v.metadata?.variables??{}).length?
  worldRecords.lookupCategoryVariables(v.game,v.category):null;
 const result=titleComponent(v,c,scope),q=selector=>el.querySelector(selector);
 const first=q(".lc-game"),second=q(".lc-category"),counts=q(".lc-attempts"),icon=q(".lc-title-icon");
 const key=JSON.stringify([v.game,result.first,result.second,c.singleLine,c.showGame,c.showCategory]);
 const changedTitle=m.titleKey!==key;
 if(changedTitle){
   m.titleKey=key;
   m.titleChoices=titleNameVariants(v,c,scope);
   first.hidden=!result.first;second.hidden=!result.second;
   first.setAttribute("aria-label",result.first);second.setAttribute("aria-label",result.second);
 }
 const changedCounts=counts.textContent!==result.counts;
 if(changedCounts){counts.textContent=result.counts;counts.hidden=!result.counts;}
 q(".lc-title-lines").dataset.counts=result.counts;
 const changedAlignment=el.dataset.alignment!==result.alignment;
 el.dataset.alignment=result.alignment;
 const url=result.icon?gameIcon(v):null;
 const hideIcon=!url,changedIcon=icon.hidden!==hideIcon;
 icon.hidden=hideIcon;
 if(url&&icon.getAttribute("src")!==url){icon.src=url;icon.onerror=()=>{icon.hidden=true;refitTitle(m);};}
 const h=px(titleHeight(c,settings,v,scope)),changed=el.style.height!==h;el.style.height=h;
 if(changedTitle||changedCounts||changedAlignment||changedIcon)refitTitle(m);
 return changed;
}
function setClock(clock,time,fmt,digits,colorValue,phase){
 const [a,b]=timerParts(time,fmt,digits);clock.querySelector(".lc-clock-main").textContent=a;clock.querySelector(".lc-clock-fraction").textContent=b;
 clock.classList.toggle("paused",phase==="Paused");clock.classList.toggle("running",phase==="Running");
 clock.style.color=colorValue;
}
function renderTimer(m,v){
 const c=m.settings,el=m.el,detailed=m.kind==="detailed";
 const method=selectedMethod(v,c);
 const d=v.timerDetails?.[method==="GameTime"?"gameTime":"realTime"];
 const time=d?d.time:method===v.method?v.time:null;
 const colorValue=!c.overrideColor&&d?.pace==="bestSegment"?(settings.showBestSegments?(settings.rainbowBest?"var(--rainbow-gold)":"var(--bestSegment)"):"var(--text)"):timerClockColor(c,d?.pace,v.phase);
 setClock(detailed?el.querySelector(".lc-attempt-clock"):el,time,c.format,c.digits,colorValue,v.phase);
 if(!detailed)return;
 setClock(el.querySelector(".lc-segment-clock"),d?.segmentTime,c.segmentFormat,c.segmentDigits,c.segmentColor,v.phase);
 const annotation=detailedTimerAnnotations(v,c),name=el.querySelector(".lc-detailed-name");
 name.textContent=annotation.name;name.hidden=!annotation.showName;
 el.querySelector(".lc-comparisons").hidden=!annotation.active;
 const icon=el.querySelector(".lc-detailed-icon"),url=c.displayIcon?segmentIcon(v):null;
 icon.hidden=!url;if(url&&icon.getAttribute("src")!==url){icon.src=url;icon.onerror=()=>{if(iconKey===String(v.timerDetails?.segmentIconId))iconData=null;icon.hidden=true;};}
 const rows=el.querySelectorAll(".lc-comparison");
 [c.comparison1,c.comparison2].forEach((choice,i)=>{
   const item=segmentComparison(d,choice,v.comparison);
   const label=rows[i].querySelector(".lc-comparison-label");label.textContent=annotation.active?comparisonDisplayLabel(item.name,v.comparisonLabels):"";
   if(annotation.active)label.setAttribute("aria-label",item.name);else label.removeAttribute("aria-label");
   rows[i].querySelector(".lc-comparison-time").textContent=segmentComparisonText(item.time,v.phase,c.accuracy);
 });
}
function render(v){
 if(!v)return;
 if(settings.rainbowBest)document.documentElement.style.setProperty("--rainbow-gold",`hsl(${(Date.now()/14)%360} 90% 65%)`);
 const wasEmpty=!view?.hasRun,initial=wasEmpty&&v.hasRun,closed=!wasEmpty&&!v.hasRun,categoryChanged=view?.category!==v.category;
 if(closed&&native)lastRunWidth=Math.max(220,pendingSize?.size.width??activeSize?.width??window.innerWidth);
 view=v;
 if(native&&typeof v.globalHotkeys==="boolean")globalKeys=v.globalHotkeys;
 if(wasEmpty!==!v.hasRun){applyVisibility();if(!v.hasRun)lastRequestedHeight=null;}
 if(closed)queueWindowResize(COMPACT_SIZE,true);
 const [a,b]=v.hasRun?timeParts(v.time):compactParts(timeParts(v.time));
 const last=v.rows.slice(0,v.index??0).findLast(r=>r.actual!=null&&r.target!=null);
 const timerDelta=last?last.actual-last.target:null;
 const rowKey=JSON.stringify([v.rows,v.index,v.phase,v.hasRun]);
 let titleResized=false;
 for(const m of mounted){
   const {kind,el}=m,q=selector=>el.querySelector(selector);
   if(kind==="title"){titleResized=renderTitle(m,v)||titleResized;}
   else if(isTimer(kind)){
     if(!v.hasRun){q(".lc-clock-main").textContent=a;q(".lc-clock-fraction").textContent=b;el.classList.toggle("paused",v.phase==="Paused");el.classList.toggle("running",v.phase==="Running");color(el,v.phase==="Paused"?null:timerDelta);el.style.color=timerClockColor({},v.timerDetails?.[v.method==="GameTime"?"gameTime":"realTime"]?.pace,v.phase);}
     else renderTimer(m,v);
   }
   else if(isSplitList(kind))renderSplits(m,v,rowKey);
   else if(kind==="comparisonTime"){const result=comparisonTime(v,m.settings);q(".lc-comparison-time-label").textContent=result.label;q(".lc-value").textContent=result.text;}
   else if(kind==="runPrediction"){const result=runPrediction(v,m.settings);q(".lc-run-prediction-label").textContent=result.label;q(".lc-value").textContent=result.text;el.setAttribute("aria-label",result.label);}
   else if(kind==="possibleTimeSave"){const result=possibleTimeSave(v,m.settings);q(".lc-possible-time-save-label").textContent=result.label;q(".lc-value").textContent=result.text;}
   else if(kind==="delta"){const result=deltaComponent(v,m.settings);q(".lc-delta-label").textContent=result.label;const value=q(".lc-value");value.textContent=result.text;value.style.color=deltaColor(result.value,result.prior,settings);}
   else if(kind==="currentComparison"){const result=currentComparison(v);q(".lc-current-comparison-label").textContent=result.label;q(".lc-current-comparison-value").textContent=result.text;}
   else if(kind==="previous"){const result=previousSegment(v,m.settings);q(".lc-previous-segment-label").textContent=result.label;const value=q(".lc-value");value.textContent=result.text;value.style.color=deltaColor(result.value,0,settings,result.gold); }
   else if(kind==="text"){
     const result=textComponent(v,m.settings),left=q(".lc-text-left"),right=q(".lc-text-right");
     if(left.textContent!==result.left)left.textContent=result.left;
     if(right.textContent!==result.right)right.textContent=result.right;
     left.hidden=!result.showLeft;right.hidden=!result.showRight;
     el.classList.toggle("split-text",result.split);
   }
   else if(kind==="graph"){renderGraph(q("canvas"),graphState(v,m.settings),m.settings);}
   else if(kind==="worldRecord"){
     const record=worldRecords.lookup(worldRecordQuery(v,m.settings)),value=q(".lc-value"),author=q(".lc-world-record-author"),text=worldRecordText(record,m.settings),names=worldRecordAuthorText(record).slice(3);
     if(value.textContent!==text||author.textContent!==names){
       value.textContent=text;author.textContent=names;author.hidden=!names;q(".lc-world-record-by").hidden=!names;refitWorldRecord(m);
     }
   }
   else if(kind==="totalPlaytime"){const result=totalPlaytime(v,m.settings);q(".lc-value").textContent=result.text;}
   else if(kind==="sum"){
     const result=sumOfBest(v,m.settings),value=q(".lc-value");
     if(value.textContent!==result.text){value.textContent=result.text;fitSumOfBestLabel(q(".lc-sum-label"));}
   }
 }
 if(initial||(categoryChanged||titleResized)&&v.hasRun){applySizeStyle(v.hasRun);syncRunHeight(initial);}
 syncMouse();
 if(v.resetPending)maybeConfirmReset();
}
async function maybeConfirmReset(){
 if(resetDialogOpen||nativeEditorOpen||$("editor").open)return;
 resetDialogOpen=true;hideMenu();revision++;
 if(native){nativeEditorOpen=true;syncMouse();}
 try{
   let result;
   if(native)result=await invoke("confirm_reset");
   else{
     const dialog=$("reset-question");
     dialog.returnValue="cancel";
     const choice=await new Promise(resolve=>{dialog.addEventListener("close",()=>resolve(dialog.returnValue),{once:true});dialog.showModal();});
     result=preview.resolveReset(choice);
   }
   revision++;
   if(result)render(result);
 }catch(e){notify(e);}
 finally{
   resetDialogOpen=false;
   if(native){nativeEditorOpen=false;syncMouse();}
 }
}
async function call(fn,params={}){if(native)return invoke(fn,params);switch(fn){case "state":return preview.state();case "action":return preview.action(params.name);case "compare":return preview.compare(params.name);case "new_run":return preview.newRun(params.game,params.category,params.names);case "edit_splits":return preview.edit(params.game,params.category,params.names);case "close_splits":return preview.closeRun();default:throw Error("Available in the desktop application only.");}}
async function perform(fn,params={}){if(busy||resetDialogOpen)return false;busy=true;revision++;try{render(await call(fn,params));return true;}catch(e){notify(e);return false;}finally{busy=false;}}
const action=name=>perform("action",{name});
async function refresh(){if(busy||polling)return;polling=true;const ticket=revision;try{const v=await call("state",native?{graphs:mounted.filter(m=>m.kind==="graph").map(m=>graphRequest(m.settings))}:{});if(!busy&&revision===ticket)render(v);}catch(e){if(!view)notify(e);}finally{polling=false;}}
// The GTK menu lives in Rust. The following tree is for browser preview only.
function hideMenu(){$("menu").hidden=true;$("submenu").hidden=true;}
function item(text,fn,hint="",disabled=false,checked){return {text,fn,hint,disabled,checked};}
function branch(text,children){return {text,children};}
const sep={separator:true};
function menuModel(){
 const active=!!view&&view.phase!=="NotRunning";
 return [
 branch("Control",[item("Start / Split",()=>action("split"),"F8"),item("Reset",()=>action("reset"),"F9",!active),item("Pause / Resume",()=>action("pause"),"F7",!active||view?.phase==="Ended"),item("Undo Split",()=>action("undo"),"F10",!(view?.index>0)),item("Skip Split",()=>action("skip"),"F11",!active||view?.index>=view?.rows.length-1)]),
 branch("Compare Against",(view?.activeComparisons||view?.comparisons||[]).map(c=>item(c,()=>perform("compare",{name:c}),"",false,c===view?.comparison))),
 branch("Timing Method",["RealTime","GameTime"].map(m=>item(m==="RealTime"?"Real Time":"Game Time",()=>action(m),"",false,view?.method===m))),sep,
 item("Edit Splits…",()=>editRun(!view?.hasRun),"",active),item("Open Splits…",openSplits,"",active),item("Save Splits",()=>perform("save_splits",{saveAs:false}),"",!native||!view?.hasRun),item("Save Splits As…",()=>perform("save_splits",{saveAs:true}),"",!native||!view?.hasRun),item("Close Splits",()=>perform("close_splits"),"",active||!view?.hasRun),sep,
 item("Edit Layout…",editLayout),branch("Open Layout",[item("From file…",openLayout),item("Default",resetLayout)]),item("Save Layout…",saveLayout),sep,
 item("Settings…",editSettings),item("Exit",requestQuit,"",!native),
 ...(!native?[sep,item("Browser preview — demo",()=>notify("This preview uses a demo engine. Desktop timing is provided by livesplit-core."))]:[])
 ];
}
function safeAction(fn){hideMenu();try{Promise.resolve(fn()).catch(notify);}catch(e){notify(e);}}
function mainMenu(){if(!native)showWebMenu(menuModel());}
async function handleNativeMenu({id,value}){
 switch(id){
   case "action":return action(value);
   case "compare":return perform("compare",{name:value});
   case "edit_splits":return editRun(!view?.hasRun);
   case "open_splits":return openSplits(value);
   case "edit_file_history":return editFileHistory(value);
   case "save_splits":return perform("save_splits",{saveAs:false});
   case "save_splits_as":return perform("save_splits",{saveAs:true});
   case "close_splits":return perform("close_splits");
   case "edit_layout":return editLayout();
   case "open_layout":return openLayout(value);
   case "default_layout":return resetLayout();
   case "save_layout":return documentChangeBlocked()?undefined:saveLayout();
   case "save_layout_as":return documentChangeBlocked()?undefined:saveLayout(true);
   case "settings":return editSettings();
   case "exit":return requestQuit();
 }
}
if(native)window.__TAURI__.event.listen("native-menu-action",e=>{Promise.resolve(handleNativeMenu(e.payload)).catch(notify);}).catch(notify);
function webItem(x,isSub=false){
 if(x.separator){const d=document.createElement("div");d.className="menu-divider";return d;}
 const b=document.createElement("button");b.className="menu-item";b.type="button";b.setAttribute("role","menuitem");b.disabled=!!x.disabled;
 const t=document.createElement("span");t.textContent=x.text;b.append(t);
 const hint=x.children?"›":x.checked?"✓":x.hint;
 if(hint){const h=document.createElement("span");h.className="menu-hint";h.textContent=hint;b.append(h);}
 if(x.children){
   b.setAttribute("aria-haspopup","menu");b.setAttribute("aria-expanded","false");
   const open=()=>openWebSubmenu(b,x.children);
   b.addEventListener("pointerenter",open);b.addEventListener("focus",open);b.onclick=open;
 }else{
   if(!isSub)b.addEventListener("pointerenter",closeWebSubmenu);
   b.onclick=()=>safeAction(x.fn);
 }
 return b;
}
function closeWebSubmenu(){$("submenu").hidden=true;$("menu").querySelectorAll(".submenu-open").forEach(el=>{el.classList.remove("submenu-open");el.setAttribute("aria-expanded","false");});}
function openWebSubmenu(anchor,items){
 closeWebSubmenu();anchor.classList.add("submenu-open");anchor.setAttribute("aria-expanded","true");
 const m=$("submenu");m.replaceChildren(...items.map(x=>webItem(x,true)));m.hidden=false;m.style.left="0px";m.style.top="0px";
 const a=anchor.getBoundingClientRect(),p=$("menu").getBoundingClientRect(),r=m.getBoundingClientRect();
 const x=p.right+r.width<=innerWidth-3?p.right:p.left-r.width;
 m.style.left=Math.max(3,Math.min(x,innerWidth-r.width-3))+"px";m.style.top=Math.max(3,Math.min(a.top,innerHeight-r.height-3))+"px";
}
function showWebMenu(items){
 closeWebSubmenu();const m=$("menu");m.replaceChildren(...items.map(x=>webItem(x)));m.hidden=false;m.style.left="0px";m.style.top="0px";
 const rect=m.getBoundingClientRect();m.style.left=Math.max(3,Math.min(menuPos.x,innerWidth-rect.width-3))+"px";m.style.top=Math.max(3,Math.min(menuPos.y,innerHeight-rect.height-3))+"px";
}
document.addEventListener("contextmenu",e=>{if($("editor").open||resetDialogOpen)return;e.preventDefault();if(native){invoke("native_popup_fallback",{x:Math.round(e.clientX),y:Math.round(e.clientY)}).catch(notify);return;}menuPos={x:e.clientX,y:e.clientY};mainMenu();});
document.addEventListener("pointerdown",e=>{if(!e.target.closest("#menu,#submenu"))hideMenu();});
document.addEventListener("keydown",e=>{
 if($("editor").open||resetDialogOpen||nativeEditorOpen||globalKeys||e.repeat||e.target.matches("input,textarea,select"))return;
 if(e.key==="Escape")hideMenu();
 const key=eventChord(e),profile=appPrefs.profiles[appPrefs.activeProfile];
 const name=actionForChord(profile?.bindings,key);
 if(!name||!settingsReady)return;
 e.preventDefault();
 if(native){const ticket=++revision;invoke("local_hotkey",{key}).then(v=>{if(revision===ticket){revision++;render(v);}}).catch(notify);return;}
 if(name==="previous_comparison"||name==="next_comparison"){
   const names=view?.activeComparisons??view?.comparisons??[],i=names.indexOf(view?.comparison);
   if(names.length)perform("compare",{name:names[(i+(name==="next_comparison"?1:names.length-1))%names.length]});
 }else if(name!=="toggle_global")action(name);
});
function clearSelection(){window.getSelection()?.removeAllRanges();}
$("timer-window").addEventListener("selectstart",e=>e.preventDefault());
$("timer-window").addEventListener("mousedown",e=>{if(e.button!==0)return;e.preventDefault();clearSelection();if(native&&!$("editor").open&&!nativeEditorOpen)win.startDragging().catch(notify);});
window.addEventListener("blur",()=>{hideMenu();clearSelection();});
window.addEventListener("focus",clearSelection);
document.addEventListener("pointercancel",clearSelection);
document.querySelectorAll(".resize").forEach(el=>el.addEventListener("mousedown",e=>{if(native&&e.button===0&&["West","East"].includes(el.dataset.edge)){e.preventDefault();clearSelection();win.startResizeDragging(el.dataset.edge).catch(notify);}}));
function field(text,input){const l=document.createElement("label");l.className="field";l.append(document.createTextNode(text),input);return l;}
function input(type,value){const i=document.createElement("input");i.type=type;i.value=value;return i;}
function check(text,value){const l=document.createElement("label");l.className="check";const i=input("checkbox","");i.checked=value;l.append(i,document.createTextNode(text));return [l,i];}
function paragraph(text){const p=document.createElement("p");p.className="detail";p.textContent=text;return p;}
function dialog(title,contents,submit){
 $("editor-title").textContent=title;$("editor-body").replaceChildren(...contents);
 $("editor-form").onsubmit=async e=>{e.preventDefault();$("apply").disabled=true;try{const ok=await submit();if(ok!==false)$("editor").close();}catch(err){notify(err);}finally{$("apply").disabled=false;}};
 $("editor").showModal();
}
$("cancel").onclick=()=>$("editor").close();
async function nativeForm(title,fields,reset=false){
 if(nativeEditorOpen)return null;
 nativeEditorOpen=true;
 try{return await invoke("native_form",{title,fields,reset});}
 finally{nativeEditorOpen=false;}
}
const formField=(key,label,kind,value,more={})=>({key,label,kind,value,...more});
const note=label=>formField("",label,"note",null);
async function editRun(fresh){
 const title="Edit Splits";
 if(native){
   if(nativeEditorOpen)return;
   const hadRun=!!view?.hasRun;
   nativeEditorOpen=true;
   try{await perform("open_splits_editor");}
   finally{
     nativeEditorOpen=false;
     // render() may have mounted the run while the native dialog was open.
     // The initial resize is deliberately deferred until that modal closes.
     if(view?.hasRun)syncRunHeight(!hadRun);
   }
   return;
 }
 const game=input("text",fresh?"":view.game),category=input("text",fresh?"":view.category);const names=document.createElement("textarea");names.value=fresh?"Finish":view.rows.map(r=>r.name).join("\n");names.required=true;const [replaceLabel,replace]=check("Replace route and start with empty history",false);
 dialog(title,[field("Game",game),field("Category",category),field("Splits — one per line",names),...(!fresh?[replaceLabel,paragraph("Renaming keeps history. Save your old splits before replacing the route.")]:[])],()=>perform(fresh||replace.checked?"new_run":"edit_splits",{game:game.value,category:category.value,names:names.value.split(/\r?\n/).map(n=>n.trim()).filter(Boolean)}));
}
async function openSplits(recentPath=null){
 if(native){await perform("open_splits",{recentPath});}else{$("file").click();}
}
async function editFileHistory(kind){
 if(nativeEditorOpen||resetDialogOpen)return;
 nativeEditorOpen=true;syncMouse();
 try{await perform("edit_file_history",{kind});}
 finally{nativeEditorOpen=false;syncMouse();}
}
$("file").onchange=async()=>{try{const f=$("file").files[0];if(!f)return;const doc=new DOMParser().parseFromString(await f.text(),"application/xml");if(doc.querySelector("parsererror")||doc.documentElement.tagName!=="Run")throw Error("Not a valid LSS file.");const nodes=[...doc.querySelectorAll("Segments > Segment")];preview.newRun(doc.querySelector("GameName")?.textContent||"",doc.querySelector("CategoryName")?.textContent||"",nodes.map(n=>n.querySelector("Name")?.textContent||""));preview.historyPlaytime=previewHistoryPlaytime(doc,parseTime);preview.customVariables=Object.fromEntries([...doc.querySelectorAll("Metadata > CustomVariables > Variable")].map(n=>[n.getAttribute("name"),n.textContent]).filter(([name])=>name!==null));preview.metadata={region:doc.querySelector("Metadata > Region")?.textContent||"",platform:doc.querySelector("Metadata > Platform")?.textContent||"",usesEmulator:/^true$/i.test(doc.querySelector("Metadata > Platform")?.getAttribute("usesEmulator")||""),variables:Object.fromEntries([...doc.querySelectorAll("Metadata > Variables > Variable")].map(n=>[n.getAttribute("name"),n.textContent]).filter(([k])=>k!==null))};preview.finishedRuns=[...doc.querySelectorAll("AttemptHistory > Attempt")].filter(n=>["RealTime","GameTime"].some(t=>parseTime(n.querySelector(t)?.textContent)!=null)).length;preview.gameIcon=previewGameIcon(doc.querySelector("GameIcon")?.textContent);preview.attempts=Number(doc.querySelector("AttemptCount")?.textContent)||0;preview.offset=parseTime(doc.querySelector("Offset")?.textContent)||0;preview.elapsed=preview.offset;nodes.forEach((n,i)=>{const pb=n.querySelector('SplitTime[name="Personal Best"]');preview.rows[i].target=parseTime(pb?.querySelector("RealTime")?.textContent);preview.rows[i].gameTarget=parseTime(pb?.querySelector("GameTime")?.textContent);preview.rows[i].best=parseTime(n.querySelector("BestSegmentTime > RealTime")?.textContent);preview.rows[i].gameBest=parseTime(n.querySelector("BestSegmentTime > GameTime")?.textContent);});render(preview.state());}catch(e){notify(e);}finally{$("file").value="";}};
function previewTimerSettings(draft,selected,live,outerGlobal,onClose=()=>{}){
 const panel=document.createElement("dialog");panel.className="timer-settings-preview";const form=document.createElement("form");form.method="dialog";
 const title=document.createElement("h2");title.textContent="Layout Settings";form.append(title);
 const tabs=document.createElement("div"),body=document.createElement("div");
 tabs.className="layout-settings-tabs";tabs.setAttribute("role","tablist");body.setAttribute("role","tabpanel");form.append(tabs,body);
 const entries=draft.map((c,i)=>[c,i]);
 const schemaFor=kind=>kind==="title"?titleSchema(settings):kind==="text"?textSchema(settings):kind==="graph"?graphSchema(view?.comparisons):kind==="worldRecord"?worldRecordSchema(settings):kind==="totalPlaytime"?totalPlaytimeSchema(settings):kind==="sum"?sumOfBestSchema(settings):kind==="runPrediction"?runPredictionSchema(view?.comparisons,settings):kind==="previous"?previousSegmentSchema(view?.comparisons,settings):kind==="possibleTimeSave"?possibleTimeSaveSchema(view?.comparisons,settings):kind==="delta"?deltaSchema(view?.comparisons,settings):kind==="currentComparison"?currentComparisonSchema(settings):kind==="comparisonTime"?comparisonTimeSchema(view?.comparisons,settings):isSplitList(kind)?splitsSchema(view?.comparisons,settings,kind):timerSchema(kind,view?.comparisons,settings.timerSize);
 const globalDraft={...outerGlobal};
 const values=new Map(entries.filter(([c])=>isTimer(c.kind)||isSplitList(c.kind)||c.kind==="comparisonTime"||c.kind==="currentComparison"||c.kind==="delta"||c.kind==="possibleTimeSave"||c.kind==="previous"||c.kind==="runPrediction"||c.kind==="sum"||c.kind==="totalPlaytime"||c.kind==="worldRecord"||c.kind==="graph"||c.kind==="text"||c.kind==="title").map(([c,i])=>[i,c.kind==="title"?titleSettings(c.settings,settings):c.kind==="text"?textSettings(c.settings,settings):c.kind==="graph"?graphSettings(c.settings):c.kind==="worldRecord"?worldRecordSettings(c.settings,settings):c.kind==="totalPlaytime"?totalPlaytimeSettings(c.settings,settings):c.kind==="sum"?sumOfBestSettings(c.settings,settings):c.kind==="runPrediction"?runPredictionSettings(c.settings,settings):c.kind==="previous"?previousSegmentSettings(c.settings,settings):c.kind==="possibleTimeSave"?possibleTimeSaveSettings(c.settings,settings):c.kind==="delta"?deltaSettings(c.settings,settings):c.kind==="currentComparison"?currentComparisonSettings(c.settings,settings):c.kind==="comparisonTime"?comparisonTimeSettings(c.settings,settings):isSplitList(c.kind)?normalizeSplits(c.settings,settings,c.kind):timerSettings(c.kind,c.settings,settings.timerSize,view?.comparisons)]));
 let active=Number.isInteger(selected)&&selected>=0&&selected<draft.length?selected:-1;
 const nestedComponents=()=>draft.map((c,i)=>values.has(i)?{...c,settings:values.get(i)}:c);
 const update=()=>{const components=nestedComponents();live(components,globalDraft);for(const tab of tabs.children){const i=Number(tab.dataset.index);if(i>=0)tab.textContent=componentLabel(components[i],view?.comparison);}};
 const tabItems=layoutSettingsTabs(draft,view?.comparison);
 for(const {index,label:name} of tabItems){
   const tab=document.createElement("button");tab.type="button";tab.textContent=name;tab.setAttribute("role","tab");tab.dataset.index=index;
   tab.onclick=()=>{active=index;draw();};tabs.append(tab);
 }
 function draw(){
   for(const tab of tabs.children)tab.setAttribute("aria-selected",String(Number(tab.dataset.index)===active));
   body.replaceChildren();
   if(active!==-1&&!values.has(active)){body.append(paragraph("Settings are not implemented yet."));return;}
   const v=active===-1?globalDraft:values.get(active),groups=active===-1?globalLayoutSchema():schemaFor(draft[active].kind),rows=[];
   const syncDependencies=()=>{for(const [f,i] of rows){
     i.disabled=!fieldEnabled(f,v);(f.inlineGroup?i:i.closest("label.field")||i).hidden=!fieldVisible(f,v);
     if(f.rowVisibleWhen){const row=i.closest(".inline-background-row");if(row)row.hidden=!fieldVisible({visibleWhen:f.rowVisibleWhen},v);}
   }};
   for(const group of groups){const inlineRows=new Map();const box=document.createElement("fieldset");if(group.columns===2)box.classList.add("settings-columns");if(group.label){const legend=document.createElement("legend");legend.textContent=group.label;box.append(legend);}
     for(const f of group.fields){
       if(f.kind==="hint"){box.append(paragraph(f.label));continue;}
       if(f.kind==="columns"){
         const add=document.createElement("button");add.type="button";add.textContent="Add Column";add.disabled=v.columns.length>=16;
         add.onclick=()=>{v.columns.push({name:"Time",type:"split",comparison:"current",method:"current"});update();draw();};box.append(add);
         v.columns.forEach((column,j)=>{
           const sub=document.createElement("fieldset");const legend=document.createElement("legend");legend.textContent="Column: "+column.name;sub.append(legend);
           for(const [k,l] of [["name","Name"],["type","Column Type"],["comparison","Comparison"],["method","Timing Method"]]){
             const i=k==="name"?input("text",column[k]):document.createElement("select");
             if(k!=="name"){const choices=f.columnOptions[k];i.append(...choices.map(([k,l])=>new Option(l,k)));if(!choices.some(([x])=>x===column[k]))i.append(new Option(column[k],column[k]));}
             i.value=column[k];i.oninput=()=>{column[k]=i.value;if(k==="name")legend.textContent="Column: "+i.value;update();};sub.append(field(l,i));
           }
           for(const [label,action,disabled] of [["Move Up",()=>{v.columns=moveComponent(v.columns,j,j-1);},j===0],["Move Down",()=>{v.columns=moveComponent(v.columns,j,j+1);},j===v.columns.length-1],["Remove Column",()=>{v.columns.splice(j,1);},false]]){
             const b=document.createElement("button");b.type="button";b.textContent=label;b.disabled=disabled;b.onclick=()=>{action();update();draw();};sub.append(b);
           }box.append(sub);
         });continue;
       }
       const i=f.kind==="select"?document.createElement("select"):input({check:"checkbox",slider:"range",number:"number",color:"color",font:"text"}[f.kind]||"text",v[f.key]);
       if(f.kind==="select")i.append(...f.options.map(([k,l])=>new Option(l,k)),...(!f.options.some(([k])=>k===v[f.key])?[new Option(v[f.key],v[f.key])]:[]));
       if(f.kind==="check")i.checked=v[f.key];else i.value=f.kind==="color"?v[f.key].slice(0,7):f.fontFaceOnly?v[f.key].replace(/\s+\d+(?:\.\d+)?$/,""):v[f.key];
       if(f.kind==="text")i.maxLength=200;
       if(f.kind==="slider"||f.kind==="number"){i.min=f.min;i.max=f.max;i.step=1;}
       if(f.inlineGroup){
         let row=inlineRows.get(f.inlineGroup);
         if(!row){row=document.createElement("div");row.className="inline-background-row";const label=document.createElement("span");label.textContent=f.inlineGroup+":";row.append(label);inlineRows.set(f.inlineGroup,row);box.append(row);}
         i.setAttribute("aria-label",f.label);row.append(i);
       }else box.append(field(f.label,i));
       rows.push([f,i]);
       i.oninput=()=>{v[f.key]=f.kind==="check"?i.checked:(f.kind==="slider"||f.kind==="number")?+i.value:i.value;syncDependencies();update();};
     }body.append(box);
   }syncDependencies();
 }
 draw();
 const buttons=document.createElement("div");buttons.className="actions";
 for(const label of ["Cancel","OK"]){const b=document.createElement("button");b.type="submit";b.value=label;b.textContent=label;buttons.append(b);}
 form.append(buttons);panel.append(form);document.body.append(panel);panel.addEventListener("close",()=>{if(panel.returnValue==="OK"){for(const [i,v] of values)draft[i].settings=v;Object.assign(outerGlobal,globalDraft);}live(draft,outerGlobal);panel.remove();onClose();},{once:true});panel.showModal();
}
function predictedLayoutHeight(layout,v){
 const metrics={comparisonTime:comparisonTimeHeight,currentComparison:currentComparisonHeight,delta:deltaHeight,possibleTimeSave:possibleTimeSaveHeight,previous:previousSegmentHeight,runPrediction:runPredictionHeight,sum:sumOfBestHeight,totalPlaytime:totalPlaytimeHeight,worldRecord:worldRecordHeight,text:textHeight};
 return Math.max(44,runLayoutHeight(visibleComponents(layout,true).map(c=>{
  if(isSplitList(c.kind))return {kind:c.kind,settings:splitLayoutSettings(normalizeSplits(c.settings,layout,c.kind),layout)};
  const height=c.kind==="detailed"?detailedTimerHeight(timerSettings(c.kind,c.settings,layout.timerSize),layout):
    isTimer(c.kind)?Math.ceil(timerSettings(c.kind,c.settings,layout.timerSize).height*Math.max(1,timerFontScale(layout))):
    c.kind==="title"?titleHeight(titleSettings(c.settings,layout),layout,v):c.kind==="graph"?graphHeight(c.settings):
    metrics[c.kind]?metrics[c.kind](c.settings,layout):c.kind==="separator"?1:c.kind==="blank"?12:0;
  return {kind:c.kind,height};
 })));
}
function previewSizeDialog(draft,outerGlobal,live){
 const initial={...layoutGeometry(outerGlobal)};
 const natural=view?.hasRun?naturalLayoutHeight():predictedLayoutHeight(normalizeLayout({...settings,...outerGlobal,components:draft}),view);
 const original={width:initial.layoutWidth??RUN_SIZE.width,height:scaledLayoutHeight(natural,initial.layoutScale)};
 const panel=document.createElement("dialog"),form=document.createElement("form");form.method="dialog";
 const title=document.createElement("h2");title.textContent="Set Layout Size";
 const w=input("number",original.width),h=input("number",original.height);
 for(const [field,min,max] of [[w,SIZE_LIMITS.minWidth,SIZE_LIMITS.maxWidth],[h,SIZE_LIMITS.minHeight,SIZE_LIMITS.maxHeight]]){field.min=min;field.max=max;field.step=1;field.required=true;}
 const [aspectLabel,aspect]=check("Keep Aspect Ratio",false);let ratio=original.width/original.height;
 aspect.onchange=()=>{if(aspect.checked)ratio=Number(w.value)/Number(h.value);};
 const change=axis=>{
  if(!w.checkValidity()||!h.checkValidity())return;
  const size=aspect.checked?sizeWithAspect(Number(w.value),Number(h.value),ratio,axis):{width:Number(w.value),height:Number(h.value)};
  w.value=size.width;h.value=size.height;
  outerGlobal.layoutWidth=size.width;outerGlobal.layoutScale=size.height===original.height?initial.layoutScale:size.height/natural;live(draft);
 };
 w.oninput=()=>change("width");h.oninput=()=>change("height");
 const actions=document.createElement("div");actions.className="actions";
 for(const name of ["Cancel","OK"]){const b=document.createElement("button");b.type="submit";b.value=name;b.textContent=name;actions.append(b);}
 form.append(title,field("Width",w),field("Height",h),aspectLabel,actions);panel.append(form);document.body.append(panel);
 panel.addEventListener("close",()=>{if(panel.returnValue!=="OK"){Object.assign(outerGlobal,initial);live(draft);}panel.remove();},{once:true});panel.showModal();
}
async function editLayout(){
 if(native){
   if(nativeEditorOpen)return;
   await refreshSystemFont();
   if(nativeEditorOpen)return;
   nativeEditorOpen=true;syncMouse();
   const session=++layoutSessionId;
   const original=settings,edit=createLayoutEditSession(original,displayLayout,session);
   let unlisten,committed=false;
   try{
     // Listen before opening GTK. Session/revision filtering rejects any
     // queued event from a closed editor or an earlier draft.
     unlisten=await window.__TAURI__.event.listen("layout-preview",e=>edit.accept(e.payload));
     const schema=kind=>timerSchema(kind,view?.comparisons,original.timerSize).map(g=>({...g,fields:g.fields.map(f=>f.key==="backgroundColor"?{...f,value:original.base}:f)}));
     const editorWidth=view?.hasRun?Math.round(window.innerWidth):undefined;
     const result=await invoke("open_layout_editor",{session,defaultLayout:defaultLayoutDraft(),components:original.components,global:{...globalLayoutSettings(original),...layoutGeometry(original),...(editorWidth!=null?{layoutWidth:editorWidth}:{})},currentComparison:view?.comparison??"Personal Best",schemas:{layout:globalLayoutSchema(opaqueWindow),title:titleSchema(original),text:textSchema(original),sum:sumOfBestSchema(original),totalPlaytime:totalPlaytimeSchema(original),worldRecord:worldRecordSchema(original),graph:graphSchema(view?.comparisons),runPrediction:runPredictionSchema(view?.comparisons,original),previous:previousSegmentSchema(view?.comparisons,original),possibleTimeSave:possibleTimeSaveSchema(view?.comparisons,original),delta:deltaSchema(view?.comparisons,original),currentComparison:currentComparisonSchema(original),comparisonTime:comparisonTimeSchema(view?.comparisons,original),timer:schema("timer"),detailed:schema("detailed"),splits:splitsSchema(view?.comparisons,original),subsplits:splitsSchema(view?.comparisons,original,"subsplits")},geometry:{enabled:!!view?.hasRun,screenHeight:window.screen?.availHeight||0,screenWidth:window.screen?.availWidth||0,title:{hasIcon:view?.gameIconId!=null||!!view?.gameIcon,categories:(view?.extendedCategories??Array(8).fill(view?.category||"")).map(Boolean)},heights:Object.fromEntries(mounted.filter(m=>!isSplitList(m.kind)).map(m=>[m.kind,Math.round(m.el.offsetHeight/displayScale())]))}});
     // A measured window width is only a preview fallback for a layout without a stored width.
     if(result?.global&&original.layoutWidth==null&&result.global.layoutWidth===editorWidth){
       result.global.layoutWidth=null;
     }
     committed=Array.isArray(result?.components);edit.finish(result);
   }finally{edit.finish();unlisten?.();nativeEditorOpen=false;syncMouse();refreshSystemFont();}
   if(committed){lastRunWidth=settings.layoutWidth??lastRunWidth;syncRunHeight(false,settings.layoutWidth);}
   return;
 }
 if($("editor").open)return;
 const edit=createLayoutEditSession(settings,displayLayout);
 const outerGlobal={...globalLayoutSettings(settings),...layoutGeometry(settings)};
 let draft=settings.components.map(c=>({...c,settings:c.settings?{...c.settings}:undefined})),selected=0,dragged=null;
 const live=(components,global=outerGlobal)=>edit.preview({components,global});
 const grid=document.createElement("div");grid.className="layout-edit-grid";
 const toolbar=document.createElement("div");toolbar.className="layout-edit-tools";
 const list=document.createElement("div");list.className="layout-edit-list";list.setAttribute("role","listbox");
 function button(text,title,fn){const b=document.createElement("button");b.type="button";b.textContent=text;b.title=title;b.setAttribute("aria-label",title);b.onclick=fn;return b;}
 const picker=document.createElement("select");picker.hidden=true;picker.append(new Option("Add component…",""));for(const [group,kinds] of COMPONENT_GROUPS){const opt=document.createElement("optgroup");opt.label=group;for(const kind of kinds)opt.append(new Option(componentMenuLabel(kind),kind));picker.append(opt);}
 const add=button("+","Add component",()=>{picker.hidden=!picker.hidden;if(!picker.hidden)picker.focus();});
 const remove=button("−","Remove component",()=>{if(draft.length>1){draft.splice(selected,1);selected=Math.min(selected,draft.length-1);draw();live(draft);}});
 const move=to=>{draft=moveComponent(draft,selected,to);selected=to;draw();live(draft);};
 const up=button("↑","Move up",()=>move(selected-1)),down=button("↓","Move down",()=>move(selected+1));
 picker.onchange=()=>{if(picker.value&&draft.length<128){draft=appendComponent(draft,picker.value);selected=draft.length-1;draw();list.lastElementChild?.scrollIntoView({block:"nearest"});live(draft);}picker.value="";picker.hidden=true;};
 const restore=button("↶","Restore default layout",()=>{
   const panel=document.createElement("dialog"),form=document.createElement("form");form.method="dialog";
   const question=document.createElement("p");question.textContent="Restore default layout?";
   const actions=document.createElement("div");actions.className="actions";
   for(const name of ["No","Yes"]){const b=document.createElement("button");b.type="submit";b.value=name;b.textContent=name;if(name==="Yes")b.className="restore-yes";actions.append(b);}
   form.append(question,actions);panel.append(form);document.body.append(panel);
   panel.addEventListener("close",()=>{if(panel.returnValue==="Yes"){
     const defaults=defaultLayoutDraft();draft=defaults.components;Object.assign(outerGlobal,defaults.global);selected=0;draw();live(draft);
   }panel.remove();},{once:true});panel.showModal();
 });
 restore.classList.add("restore-layout");toolbar.append(add,picker,remove,up,down,restore);grid.append(toolbar,list);
 function draw(){
   list.replaceChildren(...draft.map((c,i)=>{
     const row=button(componentLabel(c,view?.comparison),componentLabel(c,view?.comparison),()=>{selected=i;for(const [j,child] of [...list.children].entries())child.setAttribute("aria-selected",String(j===i));remove.disabled=draft.length<=1;up.disabled=i<=0;down.disabled=i>=draft.length-1;});row.className="layout-edit-row";row.setAttribute("role","option");row.setAttribute("aria-selected",String(i===selected));row.draggable=true;row.ondblclick=()=>previewTimerSettings(draft,i,live,outerGlobal,draw);
     row.ondragstart=e=>{dragged=i;e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",String(i));};
     row.ondragover=e=>{e.preventDefault();e.dataTransfer.dropEffect="move";};
     row.ondrop=e=>{e.preventDefault();if(dragged!==null){selected=dragged;move(i);dragged=null;}};
     row.ondragend=()=>{dragged=null;};return row;
   }));
   remove.disabled=draft.length<=1;up.disabled=selected<=0;down.disabled=selected>=draft.length-1;add.disabled=draft.length>=128;
 }
 const footer=document.createElement("div");footer.className="layout-edit-footer";
 footer.append(button("Layout","Layout",()=>previewTimerSettings(draft,-1,live,outerGlobal,draw)),
  button("Set Size","Set Size",()=>previewSizeDialog(draft,outerGlobal,live)));
 for(const label of ["Horizontal","Vertical"]){const l=document.createElement("label"),r=input("radio",label);r.name="layout-direction";r.checked=label==="Vertical";r.disabled=label==="Horizontal";l.append(r,label);footer.append(l);}
 draw();dialog("Layout Editor",[grid,footer],()=>{edit.finish({components:draft,global:outerGlobal});return true;});
 $("editor").addEventListener("close",()=>edit.finish(),{once:true});
}
function persistLayoutDraft(layout=settings){
 const {alwaysOnTop,...data}=layout;
 localStorage.setItem("layout-v1",JSON.stringify({...data,layoutPath}));
}
function markLayoutSaved(json=serializeLayout(settings)){
 savedLayout=json;
 try{localStorage.setItem("layout-saved-v1",json);}catch(e){notify("Could not remember saved layout: "+e);}
}
function canonicalLayoutJson(json){
 return JSON.stringify(JSON.parse(json),(_key,value)=>value&&typeof value==="object"&&!Array.isArray(value)
   ?Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])):value);
}
function layoutIsDirty(){return canonicalLayoutJson(serializeLayout(settings))!==canonicalLayoutJson(savedLayout);}
async function saveLayout(saveAs=false){
 const json=serializeLayout(settings);
 if(native){
   const wasOpen=nativeEditorOpen;
   nativeEditorOpen=true;syncMouse();
   try{
     const saved=await invoke("save_layout",{json,expectedPath:layoutPath,saveAs});
     if(!saved)return false;
     layoutPath=saved.savePath;
     markLayoutSaved(json);
     try{persistLayoutDraft();}catch(e){notify("Could not remember layout path: "+e);return true;}
     notify("Layout saved");
     return true;
   }finally{nativeEditorOpen=wasOpen;syncMouse();}
 }
 const blob=new Blob([json],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");
 a.href=url;a.download="layout."+LAYOUT_EXTENSION;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 markLayoutSaved(json);
 return true;
}
async function confirmLayoutChange(){
 if(!layoutIsDirty())return true;
 let choice;
 if(native)choice=await invoke("save_layout_question");
 else{
   const dialog=$("save-layout-question");
   dialog.returnValue="cancel";
   choice=await new Promise(resolve=>{
     dialog.addEventListener("close",()=>resolve(dialog.returnValue),{once:true});
     dialog.showModal();
   });
 }
 if(choice==="save")return saveLayout();
 return choice==="discard";
}
function applySelectedLayout({layout,savePath=null}){
 settings=layout;
 layoutPath=savePath;
 markLayoutSaved();
 lastRunWidth=settings.layoutWidth??lastRunWidth;
 applyLayout();
 syncRunHeight(false,settings.layoutWidth);
}
function documentChangeBlocked(){
 return nativeEditorOpen||resetDialogOpen||busy||$("editor").open;
}
async function withLayoutConfirmation(change){
 if(documentChangeBlocked())return;
 nativeEditorOpen=true;syncMouse();
 let next;
 try{
   if(!await confirmLayoutChange())return;
   next=await change();
 }finally{nativeEditorOpen=false;syncMouse();}
 if(next){applySelectedLayout(next);reportLegacyLayout();}
}
async function resetLayout(){
 await withLayoutConfirmation(()=>({layout:normalizeLayout()}));
}
function parseLayoutFile(json){
 const parsed=json.trimStart().startsWith("<")?parseLegacyLayout(json):JSON.parse(json);
 if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))throw Error("Invalid layout.");
 return normalizeLayout(parsed);
}
function reportLegacyLayout(){
 if(settings.legacy?.format==="lsl"){
   const n=settings.components.filter(c=>!supported(c)).length;
   notify("LiveSplit layout imported. Original settings kept; vertical layout used."+(n?" "+n+" unsupported component(s) retained.":""));
 }
}
async function openLayout(recentPath=null){
 if(!native){if(!documentChangeBlocked())$("layout-file").click();return;}
 await withLayoutConfirmation(async()=>{
   const opened=await invoke("open_layout",{recentPath});
   return opened?{layout:parseLayoutFile(opened.json),savePath:opened.savePath}:null;
 });
}
$("layout-file").onchange=async()=>{
 try{
   const f=$("layout-file").files[0];
   if(f)await withLayoutConfirmation(async()=>({layout:parseLayoutFile(await f.text())}));
 }catch(e){notify(e);}
 finally{$("layout-file").value="";}
};
async function requestQuit(){
 if(!native||documentChangeBlocked())return;
 nativeEditorOpen=true;syncMouse();
 try{
   if(!await confirmLayoutChange()||!await invoke("confirm_quit"))return;
   // Restore the saved copy only after both confirmations have accepted exit.
   const discardLayout=layoutIsDirty();
   const draft=discardLayout?localStorage.getItem("layout-v1"):null;
   if(discardLayout)persistLayoutDraft(JSON.parse(savedLayout));
   try{await invoke("quit");}
   catch(e){
     if(discardLayout){
       if(draft==null)localStorage.removeItem("layout-v1");
       else localStorage.setItem("layout-v1",draft);
     }
     throw e;
   }
 }finally{nativeEditorOpen=false;syncMouse();}
}
function applyAppStatus(result){
 if(!result)return;
 appPrefs=result.prefs??appPrefs;globalKeys=!!result.globalActive;
 if(result.warning)notify(result.warning);
}
async function editSettings(){
 if(native){
   if(nativeEditorOpen||resetDialogOpen)return;
   nativeEditorOpen=true;syncMouse();
   try{applyAppStatus(await invoke("open_app_settings"));}
   finally{nativeEditorOpen=false;syncMouse();}
   return;
 }
 const draft=structuredClone(appPrefs),profile=draft.profiles[draft.activeProfile],rows=[];
 for(const [id,label] of HOTKEY_ACTIONS){
   const row=document.createElement("div");row.className="key-row";
   const l=document.createElement("span");l.textContent=label;
   const entry=input("text",displayChord(profile.bindings[id]));entry.readOnly=true;
   entry.onkeydown=e=>{e.preventDefault();e.stopPropagation();const key=eventChord(e);if(key){profile.bindings[id]=key;entry.value=displayChord(key);}};
   const clear=document.createElement("button");clear.type="button";clear.textContent="Clear";clear.onclick=()=>{profile.bindings[id]="";entry.value="None";};
   row.append(l,entry,clear);rows.push(row);
 }
 const [warn,w]=check("Warn on Reset if Better Times",draft.warnReset);
 const [simple,s]=check("Simple Sum of Best Calculation",draft.simpleSum);
 const rate=input("number",draft.refreshRate);rate.min=1;rate.max=120;
 dialog("Settings",[...rows,warn,simple,field("Refresh Rate (Hz)",rate),paragraph("Global hotkeys, Always on Top and display backend options are available in the desktop application.")],()=>{
   const duplicate=duplicateBinding(profile.bindings);if(duplicate){notify("Shortcut "+displayChord(duplicate)+" is assigned more than once.");return false;}
   draft.warnReset=w.checked;draft.simpleSum=s.checked;draft.refreshRate=Math.max(1,Math.min(120,Number(rate.value)||40));
   appPrefs=draft;preview.warnReset=draft.warnReset;preview.simpleSum=draft.simpleSum;return true;
 });
}
applyLayout();refreshSystemFont();
if(native){
 window.__TAURI__.event.listen("settings-warning",e=>notify(e.payload)).catch(notify);
 window.__TAURI__.event.listen("request-quit",()=>requestQuit().catch(notify)).catch(notify);
}else window.addEventListener("beforeunload",event=>{
 if(layoutIsDirty()){event.preventDefault();event.returnValue=true;}
});
if(native)invoke("settings_init",{legacyTop:!!settings.alwaysOnTop}).then(applyAppStatus).catch(notify).finally(()=>settingsReady=true);
async function pollLoop(){await refresh();setTimeout(pollLoop,refreshInterval(appPrefs.refreshRate));}
pollLoop();
