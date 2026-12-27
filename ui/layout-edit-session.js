import {normalizeLayout,componentLabel} from "./layout-model.js";

// A restore replaces all layout fields, including imported legacy metadata.
export function defaultLayoutDraft(){
 const {components,...global}=normalizeLayout();
 return {components,global:{...global,legacy:null}};
}

// One transaction for each outer Layout Editor. Preview changes are displayed
// but never written to storage. A final OK is the only commit.
export function createLayoutEditSession(original, display, session=0) {
 let active=true,lastRevision=0;
 const parts=payload=>Array.isArray(payload)?{components:payload,global:{}}:payload??{};
 const show=payload=>{
   const {components,global}=parts(payload);
   if(!active||!Array.isArray(components)||!components.length)return false;
   display(normalizeLayout({...original,...global,components}),false);
   return true;
 };
 return {
   preview:show,
   accept(event){
     if(!active||event?.session!==session||!Number.isSafeInteger(event.revision)||event.revision<=lastRevision)return false;
     if(!show(event))return false;
     lastRevision=event.revision;
     return true;
   },
   finish(payload=null){
     const {components,global}=parts(payload);
     if(!active)return false;
     active=false;
     const commit=Array.isArray(components)&&components.length>0;
     display(commit?normalizeLayout({...original,...global,components}):original,commit);
     return true;
   }
 };
}

// The first tab contains global layout settings. Every instance in the
// ordered component list receives its own tab, including unsupported entries.
export function layoutSettingsTabs(components,currentComparison){
 return [{index:-1,label:"Layout"},...components.map((component,index)=>({index,label:componentLabel(component,currentComparison)}))];
}
