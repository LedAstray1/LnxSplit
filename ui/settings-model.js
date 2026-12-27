// Shared browser key representation; the native GTK editor produces the
// same canonical codes for X11 registration and focused hotkeys.
export const HOTKEY_ACTIONS=[
 ["split","Start / Split","F8"],["reset","Reset","F9"],["undo","Undo Split","F10"],["skip","Skip Split","F11"],["pause","Pause / Resume","F7"],
 ["previous_comparison","Switch Comparison (Previous)",""],["next_comparison","Switch Comparison (Next)",""],["toggle_global","Toggle Global Hotkeys",""]
];
export const defaultProfile=()=>({bindings:Object.fromEntries(HOTKEY_ACTIONS.map(([id,,key])=>[id,key])),globalHotkeys:false,doubleTap:true,delay:0});
export const defaultPreferences=()=>({profiles:{Default:defaultProfile()},activeProfile:"Default",alwaysOnTop:false,forceXwayland:false,warnReset:true,simpleSum:false,hiddenComparisons:[],refreshRate:40});
const allowed=/^(?:Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Numpad(?:[0-9]|Add|Subtract|Multiply|Divide|Decimal|Enter)|Space|Enter|Tab|Escape|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Arrow(?:Up|Down|Left|Right)|Minus|Equal|Comma|Period|Slash|Backslash|Semicolon|Quote|BracketLeft|BracketRight|Backquote)$/;
export function eventChord(event){
 let code=event.code;
 if(!code||code==="Unidentified"){
   const k=event.key;
   if(/^[a-z]$/i.test(k))code="Key"+k.toUpperCase();
   else if(/^\d$/.test(k))code=(event.location===3?"Numpad":"Digit")+k;
   else code=k===" "?"Space":k;
 }
 if(!allowed.test(code||""))return null;
 return [event.ctrlKey&&"Ctrl",event.altKey&&"Alt",event.shiftKey&&"Shift",event.metaKey&&"Super",code].filter(Boolean).join("+");
}
export const displayChord=key=>key?key.split("+").map(k=>k.replace(/^(Key|Digit)/,"")).join(" + "):"None";
export function actionForChord(bindings,key){return Object.entries(bindings||{}).find(([,value])=>key&&value===key)?.[0]??null;}
export const refreshInterval=rate=>1000/Math.max(1,Math.min(120,Number.isFinite(rate)?rate:40));
export function duplicateBinding(bindings){const assigned=Object.values(bindings).filter(Boolean);return assigned.find((key,i)=>assigned.indexOf(key)!==i)??null;}
