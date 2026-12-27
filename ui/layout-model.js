import {DEFAULT_LAYOUT_DOCUMENT} from "./default-layout.js";
import {layoutGeometry} from "./window-model.js";
import {graphSettings,legacyGraphSettings} from "./graph-model.js";
import {worldRecordSettings,legacyWorldRecordSettings} from "./world-record-model.js";
import {totalPlaytimeSettings,legacyTotalPlaytimeSettings} from "./total-playtime-model.js";
import {titleSettings,legacyTitleSettings} from "./title-model.js";
import {textSettings,legacyTextSettings} from "./text-model.js";
import {sumOfBestSettings,legacySumOfBestSettings} from "./sum-of-best-model.js";
import {GLOBAL_DEFAULTS,globalLayoutSettings,legacyGlobalSettings,upgradePalette} from "./global-layout-model.js";
import {runPredictionSettings,legacyRunPredictionSettings,predictionLabel} from "./run-prediction-model.js";
import {previousSegmentSettings,legacyPreviousSegmentSettings} from "./previous-segment-model.js";
import {possibleTimeSaveSettings,legacyPossibleTimeSaveSettings} from "./possible-time-save-model.js";
import {deltaSettings,legacyDeltaSettings} from "./delta-model.js";
import {currentComparisonSettings,legacyCurrentComparisonSettings} from "./current-comparison-model.js";
import {comparisonTimeSettings,legacyComparisonTimeSettings} from "./comparison-time-model.js";
import {normalizeSplits,legacySplitsSettings,isSplitList} from "./splits-model.js";
import {isTimer,timerSettings,legacyTimerSettings} from "./timer-model.js";
// Version 2 layouts: ordered, repeatable component records, plus visual settings.
// A record may carry component-specific configuration or original LSL XML.
// Unknown records are preserved on import/save, never treated as executable code.
export const COMPONENTS = Object.freeze([
  ["title","Title"],["splits","Splits"],["subsplits","Subsplits"],["timer","Timer"],["detailed","Detailed Timer"],["previous","Previous Segment"],
  ["sum","Sum of Best"],["comparisonTime","Comparison Time"],["currentComparison","Current Comparison"],["delta","Delta"],["possibleTimeSave","Possible Time Save"],["runPrediction","Run Prediction"],["text","Text"],["totalPlaytime","Total Playtime"],["worldRecord","World Record"],["graph","Graph"],["separator","Separator"],["blank","Blank Space"],
]);
const known=new Map(COMPONENTS);
const legacyOrder=["title","splits","timer","previous","sum"];
const previousDefaultOrder=["title","subsplits","timer"];
export const COMPONENT_GROUPS=[
 ["Timer",["detailed","timer"]],["List",["splits","subsplits"]],
 ["Information",["comparisonTime","currentComparison","delta","possibleTimeSave","previous","runPrediction","sum","text","title","totalPlaytime","worldRecord"]],["Media",["graph"]],["Control",[]],["Other",["separator","blank"]]
];
export const DEFAULTS=Object.freeze({
  ...GLOBAL_DEFAULTS,row:"#2a2a2a",alternate:"#242424",active:"#4b4b4b",text:GLOBAL_DEFAULTS.text,
  timerSize:62,rowSize:32,attempts:false,
});
export function componentLabel(c,currentComparison="Personal Best"){return c.kind==="runPrediction"?predictionLabel(c.settings?.comparison,currentComparison):known.get(c.kind)??`${c.name||c.kind} (not supported yet)`;}
export function componentMenuLabel(kind){return known.get(kind)??kind;}
export function supported(c){return known.has(c.kind);}
export function defaultComponents(){return JSON.parse(JSON.stringify(DEFAULT_LAYOUT_DOCUMENT.components));}
export function normalizeLayout(s={}){
  // Empty preferences use the new standard; explicit old files retain their settings.
  if(s&&typeof s==="object"&&Object.keys(s).length===0)s=DEFAULT_LAYOUT_DOCUMENT;
  s=upgradePalette(s);
  const out={...DEFAULTS,version:2,direction:"vertical",styleVersion:2};
  for(const k of Object.keys(DEFAULTS)){
    const v=s?.[k];
    if(typeof DEFAULTS[k]==="boolean"&&typeof v==="boolean")out[k]=v;
    else if(typeof DEFAULTS[k]==="string"&&typeof v==="string"&&/^#[0-9a-f]{6}$/i.test(v))out[k]=v;
    else if(typeof DEFAULTS[k]==="number"&&Number.isFinite(v))out[k]=Math.min(k==="timerSize"?120:60,Math.max(k==="timerSize"?24:20,v));
  }
  Object.assign(out,globalLayoutSettings({...legacyGlobalSettings(s?.legacy?.settingsXml),...s}),layoutGeometry(s));
  if(Array.isArray(s?.components)){
    const entries=s.components.slice(0,128).filter(c=>c&&typeof c==="object"&&!Array.isArray(c)&&typeof c.kind==="string"&&c.kind.length>0);
    out.components=entries.length?entries.map(c=>({...c})): [{kind:"timer"}];
  }else{
    // Migrate the existing checkbox-based layouts without re-enabling hidden components.
    out.components=legacyOrder.some(k=>typeof s?.[k]==="boolean")
      ?legacyOrder.filter(k=>s?.[k]!==false).map(kind=>({kind}))
      :previousDefaultOrder.map(kind=>({kind}));
    if(!out.components.length)out.components=[{kind:"timer"}];
  }
  out.components=out.components.map(c=>{
    // Old defaults used a solid fill equal to the window background. Migrate
    // only that redundant fill; keep custom or imported backgrounds intact.
    if(!s.styleVersion&&!c.legacyXml&&(isTimer(c.kind)||c.kind==="comparisonTime")&&c.settings?.backgroundMode==="plain"&&c.settings.backgroundColor?.slice(0,7).toLowerCase()===(s.base||"#202020").slice(0,7).toLowerCase())c={...c,settings:{...c.settings,backgroundMode:"transparent"}};

    if(c.kind==="unsupported"&&c.legacyPath?.toLowerCase().split(/[\\/]/).at(-1)==="livesplit.detailedtimer.dll")c={...c,kind:"detailed"};
    if(isTimer(c.kind)){
      const legacy=legacyTimerSettings(c.kind,c.legacyXml);
      return {...c,settings:timerSettings(c.kind,{backgroundColor:out.base,...legacy,...c.settings},out.timerSize)};
    }
    if(c.kind==="splits"&&c.legacyPath?.toLowerCase().split(/[\\/]/).at(-1)==="livesplit.subsplits.dll")c={...c,kind:"subsplits"};
    if(c.kind==="unsupported"&&c.legacyPath?.toLowerCase().split(/[\\/]/).at(-1)==="livesplit.comparisontime.dll")c={...c,kind:"comparisonTime"};
    if(c.kind==="unsupported"&&c.legacyPath?.toLowerCase().split(/[\\/]/).at(-1)==="livesplit.currentcomparison.dll")c={...c,kind:"currentComparison"};
    if(c.kind==="unsupported"&&c.legacyPath?.toLowerCase().split(/[\\/]/).at(-1)==="livesplit.delta.dll")c={...c,kind:"delta"};
    if(c.kind==="unsupported"&&c.legacyPath?.toLowerCase().split(/[\\/]/).at(-1)==="livesplit.possibletimesave.dll")c={...c,kind:"possibleTimeSave"};
    if(c.kind==="unsupported"&&c.legacyPath?.toLowerCase().split(/[\\/]/).at(-1)==="livesplit.runprediction.dll")c={...c,kind:"runPrediction"};
    if(c.kind==="unsupported"&&c.legacyPath?.toLowerCase().split(/[\\/]/).at(-1)==="livesplit.text.dll")c={...c,kind:"text"};
    if(c.kind==="unsupported"&&c.legacyPath?.toLowerCase().split(/[\\/]/).at(-1)==="livesplit.totalplaytime.dll")c={...c,kind:"totalPlaytime"};
    if(c.kind==="unsupported"&&c.legacyPath?.toLowerCase().split(/[\\/]/).at(-1)==="livesplit.worldrecord.dll")c={...c,kind:"worldRecord"};
    if(c.kind==="unsupported"&&c.legacyPath?.toLowerCase().split(/[\\/]/).at(-1)==="livesplit.graph.dll")c={...c,kind:"graph"};
    if(c.kind==="graph")return {...c,settings:graphSettings({...legacyGraphSettings(c.legacyXml),...c.settings})};
    if(c.kind==="worldRecord")return {...c,settings:worldRecordSettings({...legacyWorldRecordSettings(c.legacyXml),...c.settings},out)};
    if(c.kind==="totalPlaytime")return {...c,settings:totalPlaytimeSettings({...legacyTotalPlaytimeSettings(c.legacyXml),...c.settings},out)};
    if(c.kind==="title")return {...c,settings:titleSettings({...legacyTitleSettings(c.legacyXml),...c.settings},out)};
    if(c.kind==="text")return {...c,settings:textSettings({...legacyTextSettings(c.legacyXml),...c.settings},out)};
    if(c.kind==="sum")return {...c,settings:sumOfBestSettings({...legacySumOfBestSettings(c.legacyXml),...c.settings},out)};
    if(c.kind==="runPrediction")return {...c,settings:runPredictionSettings({...legacyRunPredictionSettings(c.legacyXml),...c.settings},out)};
    if(c.kind==="previous")return {...c,settings:previousSegmentSettings({...legacyPreviousSegmentSettings(c.legacyXml),...c.settings},out)};
    if(c.kind==="possibleTimeSave")return {...c,settings:possibleTimeSaveSettings({...legacyPossibleTimeSaveSettings(c.legacyXml),...c.settings},out)};
    if(c.kind==="delta")return {...c,settings:deltaSettings({...legacyDeltaSettings(c.legacyXml),...c.settings},out)};
    if(c.kind==="currentComparison")return {...c,settings:currentComparisonSettings({...legacyCurrentComparisonSettings(c.legacyXml),...c.settings},out)};
    if(c.kind==="comparisonTime")return {...c,settings:comparisonTimeSettings({...legacyComparisonTimeSettings(c.legacyXml),...c.settings},out)};
    if(isSplitList(c.kind))return {...c,settings:normalizeSplits({...legacySplitsSettings(c.legacyXml),...c.settings},out,c.kind)};
    return c;
  });
  if(s?.legacy&&typeof s.legacy==="object"&&!Array.isArray(s.legacy))out.legacy=s.legacy;
  return out;
}
// Native layout files use a versioned JSON document with their own extension.
export const LAYOUT_EXTENSION="lnxl";
export function serializeLayout(layout){
  const {alwaysOnTop,...data}=normalizeLayout(layout);
  return JSON.stringify({format:LAYOUT_EXTENSION,...data},null,2);
}
export function visibleComponents(layout,hasRun){
  if(!hasRun)return [{kind:"timer"}];
  const entries=layout.components.filter(supported);
  // Keep a usable timer if an imported layout contains only unsupported plugins.
  return entries.length?entries:[{kind:"timer"}];
}
export function appendComponent(list,kind){
  return list.length<128&&known.has(kind)?[...list,{kind}]:[...list];
}
export function moveComponent(list,index,to){
  if(index<0||index>=list.length||to<0||to>=list.length||index===to)return [...list];
  const copy=[...list];const [item]=copy.splice(index,1);copy.splice(to,0,item);return copy;
}
const dlls=new Map([
 ["livesplit.title.dll","title"],["livesplit.splits.dll","splits"],["livesplit.subsplits.dll","subsplits"],
 ["livesplit.timer.dll","timer"],["livesplit.detailedtimer.dll","detailed"],["livesplit.previoussegment.dll","previous"],["livesplit.sumofbest.dll","sum"],["livesplit.comparisontime.dll","comparisonTime"],["livesplit.currentcomparison.dll","currentComparison"],["livesplit.delta.dll","delta"],["livesplit.possibletimesave.dll","possibleTimeSave"],["livesplit.runprediction.dll","runPrediction"],["livesplit.text.dll","text"],["livesplit.totalplaytime.dll","totalPlaytime"],["livesplit.worldrecord.dll","worldRecord"],["livesplit.graph.dll","graph"],
 ["","separator"],["livesplit.separator.dll","separator"],["livesplit.blankspace.dll","blank"]
]);
// Browser-only importer, matching the native importer. The original XML,
// including unknown settings, is preserved for future support.
export function parseLegacyLayout(source){
  const doc=new DOMParser().parseFromString(source,"application/xml");
  const root=doc.documentElement;
  if(doc.querySelector("parsererror")||root.localName!=="Layout")throw Error("Not a valid LiveSplit layout (.lsl).");
  const child=(node,name)=>[...node.children].find(n=>n.localName===name);
  const list=child(root,"Components");
  const nodes=list?[...list.children].filter(n=>n.localName==="Component"):[];
  if(!nodes.length||nodes.length>128)throw Error("Invalid number of layout components.");
  const serializer=new XMLSerializer();
  const components=nodes.map(node=>{
    const path=child(node,"Path"),legacyPath=path?.textContent.trim()??null;
    const file=legacyPath?.split(/[\\/]/).at(-1)??"";
    const kind=path?dlls.get(file.toLowerCase())??"unsupported":"unsupported";
    return {kind,...(kind==="unsupported"?{name:file||"Unknown component"}:{}),
      ...(legacyPath!==null?{legacyPath}:{}),legacyXml:serializer.serializeToString(node)};
  });
  const global=child(root,"Settings");
  return {version:2,direction:"vertical",components,legacy:{format:"lsl",mode:child(root,"Mode")?.textContent||"Vertical",settingsXml:global?serializer.serializeToString(global):null,source}};
}
