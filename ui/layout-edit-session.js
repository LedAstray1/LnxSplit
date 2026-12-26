import {normalizeLayout,componentLabel} from "./layout-model.js";

// One transaction for each outer Layout Editor. Preview changes are displayed
// but never written to storage. A final OK is the only commit.
export function createLayoutEditSession(original, display, session=0) {
 let active=true,lastRevision=0;
 const show=components=>{
   if(!active||!Array.isArray(components)||!components.length)return false;
   display(normalizeLayout({...original,components}),false);
   return true;
 };
 return {
   preview:show,
   accept(event){
     if(!active||event?.session!==session||!Number.isSafeInteger(event.revision)||event.revision<=lastRevision)return false;
     if(!show(event.components))return false;
     lastRevision=event.revision;
     return true;
   },
   finish(components=null){
     if(!active)return false;
     active=false;
     const commit=Array.isArray(components)&&components.length>0;
     display(commit?normalizeLayout({...original,components}):original,commit);
     return true;
   }
 };
}

// The first tab is reserved for future global settings. Every instance in the
// ordered component list receives its own tab, including unsupported entries.
export function layoutSettingsTabs(components){
 return [{index:-1,label:"Layout"},...components.map((component,index)=>({index,label:componentLabel(component)}))];
}
