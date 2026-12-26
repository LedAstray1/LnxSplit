import {PreviewEngine,timeParts,formatTime,delta,parseTime} from "./preview-engine.js";
import {RUN_SIZE,splitRows,compactParts,componentsFor} from "./window-model.js";
const $=id=>document.getElementById(id);
const native=!!window.__TAURI__;
const invoke=native?window.__TAURI__.core.invoke:null;
const win=native?window.__TAURI__.window.getCurrentWindow():null;
const preview=native?null:new PreviewEngine();
const defaults={base:"#202020",row:"#2a2a2a",alternate:"#242424",active:"#4b4b4b",text:"#eeeeee",ahead:"#76d39a",behind:"#ed8888",timerSize:62,rowSize:30,title:true,splits:true,timer:true,previous:true,sum:true,attempts:true,alwaysOnTop:false};
let revision=0;let settings={...defaults},view=null,busy=false,globalKeys=false,polling=false,menuPos={x:0,y:0},lastRows="",lastIndex=null,noticeTimer,nativeEditorOpen=false;
function validatedSettings(s){const out={...defaults};for(const k of Object.keys(defaults)){const v=s?.[k];if(typeof defaults[k]==="boolean"&&typeof v==="boolean")out[k]=v;else if(typeof defaults[k]==="string"&&typeof v==="string"&&/^#[0-9a-f]{6}$/i.test(v))out[k]=v;else if(typeof defaults[k]==="number"&&Number.isFinite(v))out[k]=Math.min(k==="timerSize"?120:60,Math.max(k==="timerSize"?24:20,v));}return out;}
try{settings=validatedSettings(JSON.parse(localStorage.getItem("layout-v1")||"{}"));}catch{}
function notify(message){$("notice").textContent=String(message);$("notice").hidden=false;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$("notice").hidden=true,5500);}
function applyVisibility(){
 const hasRun=!!view?.hasRun, visibility=componentsFor(settings,hasRun);
 $("timer-window").classList.toggle("empty",!hasRun);
 document.querySelectorAll("[data-component]").forEach(el=>el.hidden=!visibility[el.dataset.component]);
 $("information").hidden=!visibility.previous&&!visibility.sum;
 $("attempts").hidden=!settings.attempts;
}
function applyLayout(){for(const k of ["base","row","alternate","active","text","ahead","behind"])document.documentElement.style.setProperty("--"+k,settings[k]);document.documentElement.style.setProperty("--timer-size",settings.timerSize+"px");document.documentElement.style.setProperty("--row-size",settings.rowSize+"px");applyVisibility();try{localStorage.setItem("layout-v1",JSON.stringify(settings));}catch{}}
function logicalSize(size){const LogicalSize=window.__TAURI__.dpi?.LogicalSize??window.__TAURI__.window.LogicalSize;return new LogicalSize(size.width,size.height);}
function resizeWindow(size){if(!native)return Promise.resolve();return win.setSize(logicalSize(size));}
async function expandForRun(){if(!native)return;try{await win.setMinSize(logicalSize({width:220,height:180}));}catch(e){notify(e);}await resizeWindow(RUN_SIZE);}
function color(el,d){el.classList.toggle("ahead",d!=null&&d<0);el.classList.toggle("behind",d!=null&&d>0);}
function createSplitRow(r,i,v){
 const row=document.createElement("div");row.className="split"+(i%2?" alternate":"")+(v.index===i&&v.phase!=="Ended"?" current":"");row.dataset.index=i;
 const name=document.createElement("span");name.className="split-name"+(r.name.startsWith("-")?" sub":"");name.textContent=r.name;
 const d=document.createElement("span");d.className="delta";const diff=r.actual!=null&&r.target!=null?r.actual-r.target:null;d.textContent=diff==null?"":delta(diff);color(d,diff);
 const time=document.createElement("span");time.className="split-time";time.textContent=formatTime(r.actual??r.target);row.append(name,d,time);return row;
}
function render(v){
 if(!v)return;
 const wasEmpty=!view?.hasRun;view=v;
 if(wasEmpty!==!v.hasRun){applyVisibility();if(v.hasRun)expandForRun().catch(notify);}
 $("game").textContent=v.game||"Untitled run";$("category").textContent=v.category;$("attempts").textContent=v.attempts;
 const [a,b]=v.hasRun?timeParts(v.time):compactParts(timeParts(v.time));
 $("clock-main").textContent=a;$("clock-fraction").textContent=b;$("clock").classList.toggle("paused",v.phase==="Paused");$("clock").classList.toggle("running",v.phase==="Running");
 const last=v.rows.slice(0,v.index??0).findLast(r=>r.actual!=null&&r.target!=null);
 const timerDelta=last?last.actual-last.target:null;color($("clock"),v.phase==="Paused"?null:timerDelta);
 const rowKey=JSON.stringify([v.rows,v.index,v.phase,v.hasRun]);
 if(lastRows!==rowKey){
   lastRows=rowKey;const scroll=$("split-scroll"),top=scroll.scrollTop;
   const {scrollable,pinned}=splitRows(v.hasRun?v.rows:[]);const fragment=document.createDocumentFragment();
   scrollable.forEach((r,i)=>fragment.append(createSplitRow(r,i,v)));
   scroll.replaceChildren(fragment);
   $("last-split").replaceChildren(...(pinned?[createSplitRow(pinned,scrollable.length,v)]:[]));
   scroll.scrollTop=top;
   if(v.index!==lastIndex){
     if(v.index===null)scroll.scrollTop=0;
     else if(v.index>=scrollable.length)scroll.scrollTop=scroll.scrollHeight;
     else {const current=scroll.querySelector(".current");if(current){const box=current.getBoundingClientRect(),viewport=scroll.getBoundingClientRect();if(box.top<viewport.top)scroll.scrollTop-=viewport.top-box.top;else if(box.bottom>viewport.bottom)scroll.scrollTop+=box.bottom-viewport.bottom;}}
     lastIndex=v.index;
   }
 }
 const completed=(v.index??0)-1;let previous=null;if(completed>=0&&v.rows[completed]?.actual!=null&&v.rows[completed]?.target!=null){const current=v.rows[completed];let prev=completed-1;while(prev>=0&&(v.rows[prev].actual==null||v.rows[prev].target==null))prev--;previous=current.actual-current.target-(prev>=0?v.rows[prev].actual-v.rows[prev].target:0);}
 $("previous").textContent=delta(previous);color($("previous"),previous);
 $("sum").textContent=formatTime(v.rows.every(r=>r.best!=null)?v.rows.reduce((a,r)=>a+r.best,0):null);
}
async function call(fn,params={}){if(native)return invoke(fn,params);switch(fn){case "state":return preview.state();case "action":return preview.action(params.name);case "compare":return preview.state();case "new_run":return preview.newRun(params.game,params.category,params.names);case "edit_splits":return preview.edit(params.game,params.category,params.names);default:throw Error("Available in the desktop application only.");}}
async function perform(fn,params={}){if(busy)return false;busy=true;revision++;try{render(await call(fn,params));return true;}catch(e){notify(e);return false;}finally{busy=false;}}
const action=name=>perform("action",{name});
async function refresh(){if(busy||polling)return;polling=true;const ticket=revision;try{const v=await call("state");if(!busy&&revision===ticket)render(v);}catch(e){if(!view)notify(e);}finally{polling=false;}}
// The GTK menu lives in Rust. The following tree is for browser preview only.
function hideMenu(){$("menu").hidden=true;$("submenu").hidden=true;}
function item(text,fn,hint="",disabled=false,checked){return {text,fn,hint,disabled,checked};}
function branch(text,children){return {text,children};}
const sep={separator:true};
function menuModel(){
 const active=!!view&&view.phase!=="NotRunning";
 return [
 branch("Control",[item("Start / Split",()=>action("split"),"F8"),item("Reset",()=>action("reset"),"F9",!active),item("Pause / Resume",()=>action("pause"),"F7",!active||view?.phase==="Ended"),item("Undo Split",()=>action("undo"),"F10",!(view?.index>0)),item("Skip Split",()=>action("skip"),"F11",!active||view?.index>=view?.rows.length-1)]),
 branch("Compare Against",(view?.comparisons||[]).map(c=>item(c,()=>perform("compare",{name:c}),"",false,c===view?.comparison))),
 branch("Timing Method",["RealTime","GameTime"].map(m=>item(m==="RealTime"?"Real Time":"Game Time",()=>action(m),"",false,view?.method===m))),sep,
 item("Edit Splits…",()=>editRun(!view?.hasRun),"",active),item("Open Splits…",openSplits,"",active),item("Save Splits",()=>perform("save_splits",{saveAs:false}),"",!native||!view?.hasRun),item("Save Splits As…",()=>perform("save_splits",{saveAs:true}),"",!native||!view?.hasRun),sep,
 item("Edit Layout…",editLayout),item("Open Layout…",openLayout),item("Save Layout…",saveLayout),sep,
 item("Settings…",editSettings),item("Always on Top",toggleTop,"",!native,settings.alwaysOnTop),item("Exit",()=>win.close(),"",!native),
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
   case "open_splits":return openSplits();
   case "save_splits":return perform("save_splits",{saveAs:false});
   case "save_splits_as":return perform("save_splits",{saveAs:true});
   case "edit_layout":return editLayout();
   case "open_layout":return openLayout();
   case "save_layout":return saveLayout();
   case "settings":return editSettings();
   case "always_on_top":return toggleTop();
   case "exit":return win.close();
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
document.addEventListener("contextmenu",e=>{if($("editor").open)return;e.preventDefault();if(native){invoke("native_popup_fallback",{x:Math.round(e.clientX),y:Math.round(e.clientY)}).catch(notify);return;}menuPos={x:e.clientX,y:e.clientY};mainMenu();});
document.addEventListener("pointerdown",e=>{if(!e.target.closest("#menu,#submenu"))hideMenu();});
document.addEventListener("keydown",e=>{if(e.key==="Escape"){hideMenu();return;}if($("editor").open||nativeEditorOpen||globalKeys||e.repeat||e.target.matches("input,textarea,select"))return;const keys={F8:"split",F9:"reset",F10:"undo",F11:"skip",F7:"pause"};if(keys[e.key]){e.preventDefault();action(keys[e.key]);}});
function clearSelection(){window.getSelection()?.removeAllRanges();}
$("timer-window").addEventListener("selectstart",e=>e.preventDefault());
$("timer-window").addEventListener("mousedown",e=>{if(e.button!==0)return;e.preventDefault();clearSelection();if(native&&!$("editor").open&&!nativeEditorOpen)win.startDragging().catch(notify);});
window.addEventListener("blur",()=>{hideMenu();clearSelection();});
window.addEventListener("focus",clearSelection);
document.addEventListener("pointercancel",clearSelection);
document.querySelectorAll(".resize").forEach(el=>el.addEventListener("mousedown",e=>{if(native&&e.button===0){e.preventDefault();clearSelection();win.startResizeDragging(el.dataset.edge).catch(notify);}}));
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
   const result=await nativeForm(title,[
      formField("game","Game","text",fresh?"":view.game),formField("category","Category","text",fresh?"":view.category),
      formField("names","Splits — one per line","multiline",fresh?"Finish":view.rows.map(r=>r.name).join("\n")),
      ...(!fresh?[formField("replace","Replace route and start with empty history","check",false),note("Renaming keeps history. Only select Replace route if you want a new route; save your old splits first.")]:[])
   ]);
   if(result)await perform(fresh||result.replace?"new_run":"edit_splits",{game:result.game,category:result.category,names:result.names.split(/\r?\n/).map(n=>n.trim()).filter(Boolean)});
   return;
 }
 const game=input("text",fresh?"":view.game),category=input("text",fresh?"":view.category);const names=document.createElement("textarea");names.value=fresh?"Finish":view.rows.map(r=>r.name).join("\n");names.required=true;const [replaceLabel,replace]=check("Replace route and start with empty history",false);
 dialog(title,[field("Game",game),field("Category",category),field("Splits — one per line",names),...(!fresh?[replaceLabel,paragraph("Renaming keeps history. Save your old splits before replacing the route.")]:[])],()=>perform(fresh||replace.checked?"new_run":"edit_splits",{game:game.value,category:category.value,names:names.value.split(/\r?\n/).map(n=>n.trim()).filter(Boolean)}));
}
async function openSplits(){if(native){await perform("open_splits");}else{$("file").click();}}
$("file").onchange=async()=>{try{const f=$("file").files[0];if(!f)return;const doc=new DOMParser().parseFromString(await f.text(),"application/xml");if(doc.querySelector("parsererror")||doc.documentElement.tagName!=="Run")throw Error("Not a valid LSS file.");const nodes=[...doc.querySelectorAll("Segments > Segment")];preview.newRun(doc.querySelector("GameName")?.textContent||"",doc.querySelector("CategoryName")?.textContent||"",nodes.map(n=>n.querySelector("Name")?.textContent||""));preview.attempts=Number(doc.querySelector("AttemptCount")?.textContent)||0;preview.offset=parseTime(doc.querySelector("Offset")?.textContent)||0;preview.elapsed=preview.offset;nodes.forEach((n,i)=>{const pb=n.querySelector('SplitTime[name="Personal Best"]');preview.rows[i].target=parseTime(pb?.querySelector("RealTime")?.textContent);preview.rows[i].gameTarget=parseTime(pb?.querySelector("GameTime")?.textContent);preview.rows[i].best=parseTime(n.querySelector("BestSegmentTime > RealTime")?.textContent);});render(preview.state());}catch(e){notify(e);}finally{$("file").value="";}};
async function editLayout(){
 if(native){
   const fields=[];
   for(const [k,label] of [["title","Title"],["attempts","Attempt count"],["splits","Splits"],["timer","Timer"],["previous","Previous Segment"],["sum","Sum of Best"]])fields.push(formField(k,label,"check",settings[k],{default:defaults[k]}));
   for(const [k,label] of [["base","Background"],["row","Split rows"],["alternate","Alternate rows"],["active","Current split"],["text","Text"],["ahead","Ahead"],["behind","Behind"]])fields.push(formField(k,label,"color",settings[k],{default:defaults[k]}));
   for(const [k,label] of [["timerSize","Timer size (px)"],["rowSize","Split height (px)"]])fields.push(formField(k,label,"number",settings[k],{default:defaults[k],min:k==="timerSize"?24:20,max:k==="timerSize"?120:60}));
   const result=await nativeForm("Edit Layout",fields,true);
   if(result){settings=validatedSettings({...settings,...result});applyLayout();}
   return;
 }
 const controls={},els=[];for(const [k,label] of [["title","Title"],["attempts","Attempt count"],["splits","Splits"],["timer","Timer"],["previous","Previous Segment"],["sum","Sum of Best"]]){const [l,i]=check(label,settings[k]);controls[k]=i;els.push(l);}for(const [k,label] of [["base","Background"],["row","Split rows"],["alternate","Alternate rows"],["active","Current split"],["text","Text"],["ahead","Ahead"],["behind","Behind"]]){const i=input("color",settings[k]);controls[k]=i;els.push(field(label,i));}for(const [k,label] of [["timerSize","Timer size (px)"],["rowSize","Split height (px)"]]){const i=input("number",settings[k]);i.min=k==="timerSize"?24:20;i.max=k==="timerSize"?120:60;i.required=true;controls[k]=i;els.push(field(label,i));}const reset=document.createElement("button");reset.type="button";reset.className="plain";reset.textContent="Restore defaults";reset.onclick=()=>{for(const k in controls){if(controls[k].type==="checkbox")controls[k].checked=defaults[k];else controls[k].value=defaults[k];}};els.push(reset);dialog("Edit Layout",els,()=>{const s={...settings};for(const k in controls)s[k]=controls[k].type==="checkbox"?controls[k].checked:controls[k].type==="number"?Number(controls[k].value):controls[k].value;settings=validatedSettings(s);applyLayout();return true;});}
async function saveLayout(){if(native){if(await invoke("save_layout",{json:JSON.stringify(settings,null,2)}))notify("Layout saved");return;}const blob=new Blob([JSON.stringify(settings,null,2)],{type:"application/json"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="layout.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function importLayout(json){const parsed=JSON.parse(json);if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))throw Error("Invalid layout.");settings=validatedSettings({...parsed,alwaysOnTop:settings.alwaysOnTop});applyLayout();}
async function openLayout(){if(native){const json=await invoke("open_layout");if(json!=null)importLayout(json);}else $("layout-file").click();}
$("layout-file").onchange=async()=>{try{const f=$("layout-file").files[0];if(f){importLayout(await f.text());}}catch(e){notify(e);}finally{$("layout-file").value="";}};
async function toggleTop(){if(!native)return;await win.setAlwaysOnTop(!settings.alwaysOnTop);settings.alwaysOnTop=!settings.alwaysOnTop;applyLayout();await invoke("native_menu_top",{enabled:settings.alwaysOnTop});}
async function editSettings(){
 if(native){
   const result=await nativeForm("Settings",[
      note("Start / Split — F8\nReset — F9\nUndo Split — F10\nSkip Split — F11\nPause / Resume — F7"),
      formField("global","Enable global hotkeys (X11)","check",globalKeys),
      note("Wayland global shortcuts are not implemented yet. Local hotkeys are available when global shortcuts are disabled.")
   ]);
   if(result&&result.global!==globalKeys){try{await invoke("global_hotkeys",{enabled:result.global});globalKeys=result.global;}catch(e){globalKeys=false;notify(e);}}
   return;
 }
 const [l,i]=check("Enable global hotkeys (X11)",globalKeys);i.disabled=!native;const rows=[["Start / Split","F8"],["Reset","F9"],["Undo Split","F10"],["Skip Split","F11"],["Pause / Resume","F7"]].map(([label,key])=>{const row=document.createElement("div");row.className="key-row";const left=document.createElement("span"),right=document.createElement("kbd");left.textContent=label;right.textContent=key;row.append(left,right);return row;});dialog("Settings",[...rows,l,paragraph(native?"Wayland global shortcuts are not implemented yet. Local hotkeys are always available when global shortcuts are disabled.":"Browser preview: local hotkeys only.")],async()=>{if(native&&i.checked!==globalKeys){try{await invoke("global_hotkeys",{enabled:i.checked});globalKeys=i.checked;}catch(e){globalKeys=false;notify(e);return false;}}return true;});}
applyLayout();if(native&&settings.alwaysOnTop)win.setAlwaysOnTop(true).then(()=>invoke("native_menu_top",{enabled:true})).catch(e=>{settings.alwaysOnTop=false;applyLayout();notify(e);});
refresh();setInterval(refresh,native?40:30);
