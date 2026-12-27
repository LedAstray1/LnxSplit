import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {eventChord,displayChord,defaultPreferences,actionForChord,duplicateBinding,refreshInterval} from "../ui/settings-model.js";
import {globalLayoutSchema} from "../ui/global-layout-model.js";
import {PreviewEngine} from "../ui/preview-engine.js";
import {sumOfBest,sumOfBestSettings} from "../ui/sum-of-best-model.js";

test("hotkeys capture modifiers, physical digits and numpad separately",()=>{
 assert.equal(eventChord({code:"KeyA",ctrlKey:true,shiftKey:true}),"Ctrl+Shift+KeyA");
 assert.equal(eventChord({code:"Numpad1",altKey:true}),"Alt+Numpad1");
 assert.equal(eventChord({code:"Digit1"}),"Digit1");
 assert.equal(eventChord({code:"ControlLeft",ctrlKey:true}),null);
 assert.equal(eventChord({code:"F9"}),"F9");
 assert.equal(displayChord("Ctrl+Shift+KeyA"),"Ctrl + Shift + A");
});
test("profiles retain current F keys and reject duplicate shortcuts",()=>{
 const p=defaultPreferences().profiles.Default;
 assert.equal(actionForChord(p.bindings,"F9"),"reset");
 assert.equal(actionForChord(p.bindings,"Ctrl+F9"),null);
 assert.equal(duplicateBinding(p.bindings),null);
 p.bindings.split="F9";assert.equal(duplicateBinding(p.bindings),"F9");
});
test("Always on Top is no longer a layout setting and refresh rates are bounded",()=>{
 assert.equal(globalLayoutSchema().flatMap(g=>g.fields).some(f=>f.key==="alwaysOnTop"),false);
 assert.equal(refreshInterval(40),25);assert.equal(refreshInterval(0),1000);
});
test("warning preference allows reset without confirmation",()=>{
 let now=0;const e=new PreviewEngine(()=>now);e.newRun("Game","Any%",["Finish"]);e.warnReset=false;
 e.action("split");now=12;e.action("split");e.action("reset");
 assert.equal(e.state().resetPending,false);assert.equal(e.state().rows[0].target,12);
});
test("simple sum preference selects individual bests instead of generated history",()=>{
 const view={method:"RealTime",simpleSum:false,rows:[
  {times:{realTime:{best:10}}},
  {times:{realTime:{best:12,comparisons:{"Best Segments":{split:18}}}}}
 ]};
 assert.equal(sumOfBest(view,sumOfBestSettings()).value,18);
 assert.equal(sumOfBest({...view,simpleSum:true},sumOfBestSettings()).value,22);
});

test("X11 startup defaults to disabling DMA-BUF but preserves compositing and renderer overrides",()=>{
 const settings=readFileSync(new URL("../src-tauri/src/app_settings.rs",import.meta.url),"utf8");
 assert.match(settings,/if !wayland&&std::env::var_os\("WEBKIT_DISABLE_COMPOSITING_MODE"\)\.is_none\(\)&&std::env::var_os\("WEBKIT_DISABLE_DMABUF_RENDERER"\)\.is_none\(\)\{\s*std::env::set_var\("WEBKIT_DISABLE_DMABUF_RENDERER","1"\);/);
 assert.doesNotMatch(settings,/set_var\("WEBKIT_DISABLE_COMPOSITING_MODE"/);
 const main=readFileSync(new URL("../src-tauri/src/main.rs",import.meta.url),"utf8");
 assert.ok(main.indexOf("app_settings::prepare_backend")<main.indexOf("tauri::Builder::default()"));
});

test("Display Backend is first and both unavailable controls link to the permanent XWayland switch",()=>{
 const source=readFileSync(new URL("../src-tauri/src/app_settings.rs",import.meta.url),"utf8");
 const dialog=source.slice(source.indexOf("fn make_dialog("),source.indexOf("pub async fn open_app_settings"));
 assert.ok(dialog.indexOf('frame("Display Backend")')<dialog.indexOf('frame("Hotkeys")'));
 assert.match(dialog,/let force=check\("Use XWayland",/);
 assert.match(dialog,/unavailable\.set_visible\(w\.is_active\(\)\|\|!wayland\)/);
 assert.equal((dialog.match(/backend_link\(&scroll,&force,available\)/g)||[]).length,2);
 assert.match(source,/force\.grab_focus\(\)/);
 assert.match(source,/adjustment\.set_value\(adjustment\.lower\(\)\)/);
 assert.match(source,/add_class\("lnxsplit-jump-target"\)/);
 assert.match(dialog,/p\.force_xwayland=force\.is_active\(\)/);
 assert.doesNotMatch(source,/Try XWayland|xwayland_confirmed/);
 assert.match(source,/match store_marker\(&pending\)/);
});

test("native X11 never shows Wayland-only settings even with a stale display variable",()=>{
 const settings=readFileSync(new URL("../src-tauri/src/app_settings.rs",import.meta.url),"utf8");
 assert.match(settings,/if session_type\.eq_ignore_ascii_case\("x11"\)\{false\}/);
 assert.match(settings,/let show_backend=wayland\|\|wayland_session\(\);/);
 assert.match(settings,/if show_backend\{\s*let \(linux_frame,linux\)=frame\("Display Backend"\)/);
});
test("splits clipboard shortcuts only run with table focus and use native clipboard",()=>{
 const editor=readFileSync(new URL("../src-tauri/src/splits_editor.rs",import.meta.url),"utf8");
 assert.match(editor,/if !tree\.has_focus\(\)\{return glib::Propagation::Proceed;\}/);
 assert.match(editor,/key::c\|key::C=>\{ui\.copy_cells/);
 assert.match(editor,/key::v\|key::V=>\{ui\.paste_cells/);
 assert.match(editor,/gtk::Clipboard::get\(&gdk::SELECTION_CLIPBOARD\)/);
 assert.match(editor,/clipboard\.request_text/);
 assert.match(editor,/TimeSpan::parse_opt/);
});
