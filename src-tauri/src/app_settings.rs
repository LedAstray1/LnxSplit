// Application-wide settings are deliberately independent of imported layouts.
use crate::{Engine, Shared, control, view, View};
use gtk::{gdk, glib, prelude::*};
use serde::{Deserialize, Serialize};
use std::{collections::{BTreeMap}, path::PathBuf, time::{Duration, Instant}, cell::RefCell, rc::Rc};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

pub const ACTIONS: [(&str,&str,&str);8] = [
    ("split","Start / Split","F8"), ("reset","Reset","F9"),
    ("undo","Undo Split","F10"), ("skip","Skip Split","F11"),
    ("pause","Pause / Resume","F7"), ("previous_comparison","Switch Comparison (Previous)",""),
    ("next_comparison","Switch Comparison (Next)",""), ("toggle_global","Toggle Global Hotkeys",""),
];
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all="camelCase")]
pub struct Profile {
    pub bindings:BTreeMap<String,String>,
    pub global_hotkeys:bool,
    pub double_tap:bool,
    pub delay:f64,
}
impl Default for Profile {
    fn default()->Self {Self{bindings:ACTIONS.iter().map(|(id,_,key)|(id.to_string(),key.to_string())).collect(),global_hotkeys:false,double_tap:true,delay:0.0}}
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all="camelCase")]
pub struct Preferences {
    pub profiles:BTreeMap<String,Profile>,
    pub active_profile:String,
    pub always_on_top:Option<bool>,
    pub force_xwayland:bool,
    pub warn_reset:bool,
    pub simple_sum:bool,
    pub hidden_comparisons:Vec<String>,
    pub refresh_rate:u32,
}
impl Default for Preferences {
    fn default()->Self{Self{profiles:BTreeMap::from([("Default".into(),Profile::default())]),active_profile:"Default".into(),always_on_top:None,force_xwayland:false,warn_reset:true,simple_sum:false,hidden_comparisons:Vec::new(),refresh_rate:40}}
}
impl Preferences {
    pub fn profile(&self)->&Profile {&self.profiles[&self.active_profile]}
    fn normalize(mut self)->Self {
        if self.profiles.is_empty(){self.profiles.insert("Default".into(),Profile::default());}
        if !self.profiles.contains_key(&self.active_profile){self.active_profile=self.profiles.keys().next().unwrap().clone();}
        self.refresh_rate=self.refresh_rate.clamp(1,120);
        for profile in self.profiles.values_mut(){
            for (id,_,key) in ACTIONS{profile.bindings.entry(id.into()).or_insert(key.into());}
            profile.delay=if profile.delay.is_finite(){profile.delay.clamp(0.0,10.0)}else{0.0};
        }
        self.hidden_comparisons.retain(|n|n!="Personal Best");
        self
    }
}
#[derive(Default)]
pub struct RuntimeSettings {
    pub prefs:Preferences,
    pub global_active:bool,
    pub editing:bool,
    pub initialized:bool,
    pub startup_warning:Option<String>,
    generation:u64,
    last_presses:BTreeMap<String,Instant>,
}
impl RuntimeSettings {pub fn new(prefs:Preferences)->Self{Self{prefs,..Default::default()}}}
pub(crate) fn path()->PathBuf{
    std::env::var_os("XDG_CONFIG_HOME").filter(|p|!p.is_empty()).map(PathBuf::from)
        .or_else(||std::env::var_os("HOME").map(|p|PathBuf::from(p).join(".config")))
        .unwrap_or_else(std::env::temp_dir).join("io.github.livesplitlinux.timer").join("settings.json")
}
pub fn load()->Preferences{
    match std::fs::read(path()){
        Ok(bytes)=>serde_json::from_slice::<Preferences>(&bytes).map(Preferences::normalize).unwrap_or_else(|e|{eprintln!("Invalid settings.json: {e}");Preferences::default()}),
        Err(_)=>Preferences::default()
    }
}
fn save(prefs:&Preferences)->Result<(),String>{save_to(&path(),prefs)}
fn save_to(path:&std::path::Path,prefs:&Preferences)->Result<(),String>{
    std::fs::create_dir_all(path.parent().unwrap()).map_err(|e|e.to_string())?;
    let tmp=path.with_extension(format!("{}.tmp",std::process::id()));
    std::fs::write(&tmp,serde_json::to_vec_pretty(prefs).map_err(|e|e.to_string())?).map_err(|e|e.to_string())?;
    std::fs::rename(&tmp,path).map_err(|e|{let _=std::fs::remove_file(tmp);e.to_string()})
}
fn session_is_wayland(session_type:&str,has_wayland_display:bool)->bool{
    // An explicit X11 session takes precedence over a stale WAYLAND_DISPLAY.
    if session_type.eq_ignore_ascii_case("x11"){false}
    else if session_type.eq_ignore_ascii_case("wayland"){true}
    else{has_wayland_display}
}
pub fn wayland_session()->bool{
    session_is_wayland(&std::env::var("XDG_SESSION_TYPE").unwrap_or_default(),
        std::env::var_os("WAYLAND_DISPLAY").is_some_and(|v|!v.is_empty()))
}
pub fn xwayland_available()->bool{std::env::var_os("DISPLAY").is_some_and(|v|!v.is_empty())}
static GLOBAL_AVAILABLE:std::sync::atomic::AtomicBool=std::sync::atomic::AtomicBool::new(false);
// A marker is left behind if a forced XWayland process crashes or is killed.
// The next launch restores native Wayland in that case.
pub struct BackendLaunch {
    pub native_wayland:bool,
    pub warning:Option<String>,
    marker:Option<PathBuf>,
}
impl BackendLaunch {
    pub fn finish(&self){
        if let Some(path)=&self.marker{
            let pid=std::process::id().to_string();
            if std::fs::read_to_string(path).ok().as_deref()==Some(pid.as_str()){
                let _=std::fs::remove_file(path);
            }
        }
    }
}
fn marker_path()->PathBuf{path().with_file_name("xwayland-launch.pending")}
fn store_marker(path:&std::path::Path)->Result<(),String>{
    use std::io::Write;
    std::fs::create_dir_all(path.parent().ok_or("Invalid marker path")?).map_err(|e|e.to_string())?;
    let mut file=std::fs::OpenOptions::new().write(true).create_new(true).open(path).map_err(|e|e.to_string())?;
    file.write_all(std::process::id().to_string().as_bytes()).map_err(|e|e.to_string())
}
fn reset_backend_preference(p:&mut Preferences)->Result<(),String>{reset_backend_preference_at(p,&path())}
fn reset_backend_preference_at(p:&mut Preferences,path:&std::path::Path)->Result<(),String>{
    p.force_xwayland=false;save_to(path,p)
}
pub fn prepare_backend(p:&mut Preferences)->BackendLaunch{
    let mut warning=None;
    let mut marker=None;
    let recovery=std::env::args_os().any(|arg|arg==std::ffi::OsStr::new("--native-wayland"));
    let session=wayland_session();
    let explicit=std::env::var("GDK_BACKEND").unwrap_or_default();
    let pending=marker_path();
    if session&&recovery{
        if let Err(err)=reset_backend_preference(p){eprintln!("Could not save Wayland recovery: {err}");}
        else{let _=std::fs::remove_file(&pending);}
        std::env::set_var("GDK_BACKEND","wayland");
        warning=Some("Native Wayland recovery mode. Other settings were preserved.".into());
    }else if session&&p.force_xwayland&&explicit!="wayland"{
        if !xwayland_available() || pending.exists(){
            // A missing X display or an interrupted prior launch: recover
            // before GTK sees any forced X11 environment.
            let reason=if !xwayland_available(){"XWayland is unavailable."}else{"Previous XWayland launch did not shut down normally."};
            if let Err(err)=reset_backend_preference(p){eprintln!("Could not save Wayland recovery: {err}");}
            else{let _=std::fs::remove_file(&pending);}
            std::env::set_var("GDK_BACKEND","wayland");
            warning=Some(format!("{reason} Native Wayland restored."));
        }else{
            // Keep the saved preference enabled across normal restarts.
            // The pending marker still provides recovery after a failed launch.
            match store_marker(&pending){
                Ok(())=>{
                    marker=Some(pending);
                    std::env::set_var("GDK_BACKEND","x11");
                }
                Err(err)=>{
                    let _=reset_backend_preference(p);
                    std::env::set_var("GDK_BACKEND","wayland");
                    warning=Some(format!("Could not prepare a safe XWayland launch: {err}. Native Wayland restored."));
                }
            }
        }
    }else if session&&!p.force_xwayland&&explicit!="x11"{
        // Clear a stale marker when native Wayland is explicitly preferred.
        if pending.exists(){let _=std::fs::remove_file(&pending);}
    }
    let requested=std::env::var("GDK_BACKEND").unwrap_or_default();
    let wayland=if requested=="x11"{false}else if requested=="wayland"{true}else{session};
    // The DMA-BUF renderer can leave WebKitGTK black on X11/XWayland.
    // Keep compositing enabled: disabling only DMA-BUF fixes the tested setup.
    // Apply before GTK/WebKit startup, including explicit GDK_BACKEND=x11.
    // Respect user/packager overrides and leave native Wayland unchanged.
    if !wayland&&std::env::var_os("WEBKIT_DISABLE_COMPOSITING_MODE").is_none()&&std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none(){
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER","1");
    }
    GLOBAL_AVAILABLE.store(!wayland,std::sync::atomic::Ordering::Relaxed);
    if let Some(message)=&warning{eprintln!("{message}");}
    BackendLaunch{native_wayland:wayland,warning,marker}
}
pub(crate) fn actual_wayland()->bool{
    gdk::Display::default().map(|d|d.type_().name().to_ascii_lowercase().contains("wayland")).unwrap_or_else(||{
        match std::env::var("GDK_BACKEND").as_deref(){Ok("x11")=>false,Ok("wayland")=>true,_=>wayland_session()}
    })
}
#[derive(Clone,Serialize)]
#[serde(rename_all="camelCase")]
pub struct Status{prefs:Preferences,global_active:bool,wayland_session:bool,native_wayland:bool,xwayland_available:bool,warning:Option<String>}
fn status(e:&Engine,wayland:bool,warning:Option<String>)->Status{
    Status{prefs:e.app_settings.prefs.clone(),global_active:e.app_settings.global_active,wayland_session:wayland_session(),native_wayland:wayland,xwayland_available:xwayland_available(),warning}
}
async fn backend(app:&AppHandle)->Result<bool,String>{
    let(send,recv)=futures_channel::oneshot::channel();
    app.run_on_main_thread(move||{let _=send.send(actual_wayland());}).map_err(|e|e.to_string())?;
    recv.await.map_err(|_|"Cannot determine window backend".into())
}
fn parse_bindings(profile:&Profile)->Result<Vec<(Shortcut,String)>,String>{
    let mut result=Vec::new();
    for (id,label,_) in ACTIONS{
        let Some(key)=profile.bindings.get(id).filter(|s|!s.is_empty())else{continue;};
        let parsed:Shortcut=key.parse().map_err(|_|format!("Invalid shortcut for {label}: {key}"))?;
        if result.iter().any(|(old,_)|old==&parsed){return Err(format!("Shortcut {key} is assigned more than once."));}
        result.push((parsed,id.to_string()));
    }
    Ok(result)
}
fn configure(app:&AppHandle,shared:&Shared,prefs:&Preferences,wayland:bool)->Result<(),String>{
    let bindings=parse_bindings(prefs.profile())?;
    // Never call the global-shortcut API while holding Engine's mutex.
    if !wayland&&GLOBAL_AVAILABLE.load(std::sync::atomic::Ordering::Relaxed){
        let api=app.global_shortcut();
        api.unregister_all().map_err(|e|e.to_string())?;
        {let mut e=shared.lock().map_err(|e|e.to_string())?;e.shortcuts.clear();e.app_settings.global_active=false;}
        if prefs.profile().global_hotkeys{
            for (key,_) in &bindings{
                if let Err(err)=api.register(key.clone()){
                    let _=api.unregister_all();return Err(format!("Could not register {key:?}: {err}"));
                }
            }
            let mut e=shared.lock().map_err(|e|e.to_string())?;
            e.shortcuts=bindings;e.app_settings.global_active=true;
        }
    }else{
        let mut e=shared.lock().map_err(|e|e.to_string())?;e.shortcuts.clear();e.app_settings.global_active=false;
        if !wayland&&prefs.profile().global_hotkeys{return Err("The X11 shortcut backend is unavailable. Restart with GDK_BACKEND=x11.".into());}
    }
    Ok(())
}
fn apply_top(app:&AppHandle,prefs:&Preferences,wayland:bool)->Result<(),String>{
    if !wayland{app.get_webview_window("main").ok_or("Timer window not found")?.set_always_on_top(prefs.always_on_top.unwrap_or(false)).map_err(|e|e.to_string())?;}
    Ok(())
}
#[tauri::command]
pub async fn settings_init(app:AppHandle,engine:State<'_,Shared>,legacy_top:bool)->Result<Status,String>{
    let wayland=backend(&app).await?;
    let (prefs,first,migrated,startup_warning)={
        let mut e=engine.lock().map_err(|e|e.to_string())?;
        let migrated=e.app_settings.prefs.always_on_top.is_none();
        if migrated{e.app_settings.prefs.always_on_top=Some(legacy_top);}
        let first=!e.app_settings.initialized;e.app_settings.initialized=true;
        (e.app_settings.prefs.clone(),first,migrated,e.app_settings.startup_warning.take())
    };
    let mut warning=startup_warning;
    let mut warn=|err:String|{if let Some(text)=warning.as_mut(){text.push_str(" ");text.push_str(&err);}else{warning=Some(err);}};
    if first{
        if let Err(err)=configure(&app,engine.inner(),&prefs,wayland){warn(err);}
        if let Err(err)=apply_top(&app,&prefs,wayland){warn(err);}
        if migrated{if let Err(err)=save(&prefs){warn(err);}}
    }
    let e=engine.lock().map_err(|e|e.to_string())?;
    Ok(status(&e,wayland,warning))
}
pub fn active_comparisons(e:&Engine)->Vec<String>{
    e.timer.run().comparisons().filter(|n|!e.app_settings.prefs.hidden_comparisons.iter().any(|hidden|hidden==*n)).map(|name|name.to_string()).collect()
}
pub fn cycle_comparison(e:&mut Engine,forward:bool){
    let names=active_comparisons(e);if names.is_empty(){return;}
    let i=names.iter().position(|n|n==e.timer.current_comparison());
    let next=match i{Some(i) if forward=>(i+1)%names.len(),Some(i)=>(i+names.len()-1)%names.len(),None if forward=>0,None=>names.len()-1};
    let _=e.timer.set_current_comparison(names[next].as_str());
}
fn activate(app:AppHandle,shared:Shared,action:String){
    let (delay,generation)={
        let Ok(mut e)=shared.lock()else{return;};
        if e.editing||e.reset_pending||e.app_settings.editing{return;}
        let p=e.app_settings.prefs.profile();
        let delay=p.delay;
        let prevent=p.double_tap;
        let now=Instant::now();
        let debounce=if e.timer.current_phase()==livesplit_core::TimerPhase::NotRunning{600}else{300};
        if prevent&&e.app_settings.last_presses.get(&action).is_some_and(|t|now.duration_since(*t)<Duration::from_millis(debounce)){return;}
        e.app_settings.last_presses.insert(action.clone(),now);
        (delay,e.app_settings.generation)
    };
    if action=="toggle_global"{
        tauri::async_runtime::spawn(async move {
            let Ok(wayland)=backend(&app).await else{return;};if wayland{return;}
            let (old,mut next)={
                let Ok(mut e)=shared.lock()else{return;};
                if e.app_settings.editing{return;}
                e.app_settings.editing=true;
                (e.app_settings.prefs.clone(),e.app_settings.prefs.clone())
            };
            let active=shared.lock().map(|e|e.app_settings.global_active).unwrap_or(false);
            next.profiles.get_mut(&next.active_profile).unwrap().global_hotkeys=!active;
            let result=configure(&app,&shared,&next,wayland).and_then(|_|save(&next));
            if result.is_err(){let _=configure(&app,&shared,&old,wayland);}
            if let Ok(mut e)=shared.lock(){if result.is_ok(){e.app_settings.prefs=next;}e.app_settings.editing=false;e.app_settings.generation+=1;}
            if let Err(err)=result{use tauri::Emitter;let _=app.emit_to("main","settings-warning",err);}
        });
        return;
    }
    let execute=move||{
        if let Ok(mut e)=shared.lock(){if !e.editing&&!e.reset_pending&&!e.app_settings.editing&&e.app_settings.generation==generation{let _=control(&mut e,&action);}}
    };
    if delay>0.0{std::thread::spawn(move||{std::thread::sleep(Duration::from_secs_f64(delay));execute();});}else{execute();}
}
pub fn global_press(app:&AppHandle,key:&Shortcut){
    let shared=app.state::<Shared>().inner().clone();
    let action=shared.lock().ok().and_then(|e|if e.app_settings.global_active{e.shortcuts.iter().find(|(k,_)|k==key).map(|(_,id)|id.clone())}else{None});
    if let Some(action)=action{activate(app.clone(),shared,action);}
}
#[tauri::command]
pub fn local_hotkey(app:AppHandle,engine:State<'_,Shared>,key:String)->Result<View,String>{
    let parsed:Shortcut=key.parse().map_err(|_|"Unsupported shortcut".to_string())?;
    let action={
        let e=engine.lock().map_err(|e|e.to_string())?;
        if e.app_settings.global_active||e.app_settings.editing{None}else{parse_bindings(e.app_settings.prefs.profile())?.into_iter().find(|(k,_)|k==&parsed).map(|(_,id)|id)}
    };
    if let Some(action)=action{activate(app,engine.inner().clone(),action);}
    let e=engine.lock().map_err(|e|e.to_string())?;
    Ok(view(&e))
}
// Normalize GTK keysyms to the same keys used by the X11 hotkey parser and DOM.
fn key_code(name:&str)->Option<String>{
    if name.len()==1{
        let c=name.chars().next()?;
        if c.is_ascii_alphabetic(){return Some(format!("Key{}",c.to_ascii_uppercase()));}
        if c.is_ascii_digit(){return Some(format!("Digit{c}"));}
    }
    if let Some(n)=name.strip_prefix('F').and_then(|s|s.parse::<u8>().ok()){if (1..=24).contains(&n){return Some(format!("F{n}"));}}
    let key=match name{
        "KP_0"|"KP_Insert"=>"Numpad0","KP_1"|"KP_End"=>"Numpad1","KP_2"|"KP_Down"=>"Numpad2","KP_3"|"KP_Next"=>"Numpad3","KP_4"|"KP_Left"=>"Numpad4","KP_5"|"KP_Begin"=>"Numpad5","KP_6"|"KP_Right"=>"Numpad6","KP_7"|"KP_Home"=>"Numpad7","KP_8"|"KP_Up"=>"Numpad8","KP_9"|"KP_Prior"=>"Numpad9",
        "KP_Add"=>"NumpadAdd","KP_Subtract"=>"NumpadSubtract","KP_Multiply"=>"NumpadMultiply","KP_Divide"=>"NumpadDivide","KP_Decimal"|"KP_Delete"=>"NumpadDecimal","KP_Enter"=>"NumpadEnter",
        "space"=>"Space","Return"=>"Enter","Tab"|"ISO_Left_Tab"=>"Tab","Escape"=>"Escape","BackSpace"=>"Backspace","Delete"=>"Delete","Insert"=>"Insert","Home"=>"Home","End"=>"End","Page_Up"|"Prior"=>"PageUp","Page_Down"|"Next"=>"PageDown","Up"=>"ArrowUp","Down"=>"ArrowDown","Left"=>"ArrowLeft","Right"=>"ArrowRight",
        "minus"|"underscore"=>"Minus","equal"|"plus"=>"Equal","comma"|"less"=>"Comma","period"|"greater"=>"Period","slash"|"question"=>"Slash","backslash"|"bar"=>"Backslash","semicolon"|"colon"=>"Semicolon","apostrophe"|"quotedbl"=>"Quote","bracketleft"|"braceleft"=>"BracketLeft","bracketright"|"braceright"=>"BracketRight","grave"|"asciitilde"=>"Backquote",
        "exclam"=>"Digit1","at"=>"Digit2","numbersign"=>"Digit3","dollar"=>"Digit4","percent"=>"Digit5","asciicircum"=>"Digit6","ampersand"=>"Digit7","asterisk"=>"Digit8","parenleft"=>"Digit9","parenright"=>"Digit0",
        _=>return None
    };Some(key.into())
}
fn chord(event:&gdk::EventKey)->Option<String>{
    let name=event.keyval().name()?;
    let code=key_code(name.as_str())?;
    let state=event.state();let mut parts=Vec::new();
    if state.contains(gdk::ModifierType::CONTROL_MASK){parts.push("Ctrl");}
    if state.contains(gdk::ModifierType::MOD1_MASK){parts.push("Alt");}
    if state.contains(gdk::ModifierType::SHIFT_MASK){parts.push("Shift");}
    if state.intersects(gdk::ModifierType::SUPER_MASK|gdk::ModifierType::META_MASK|gdk::ModifierType::MOD4_MASK){parts.push("Super");}
    parts.push(&code);let key=parts.join("+");
    key.parse::<Shortcut>().ok().map(|_|key)
}
fn display_key(key:&str)->String{
    if key.is_empty(){return "None".into();}
    key.split('+').map(|s|s.strip_prefix("Key").or_else(||s.strip_prefix("Digit")).unwrap_or(s)).collect::<Vec<_>>().join(" + ")
}
fn label(text:&str)->gtk::Label{let l=gtk::Label::new(Some(text));l.set_xalign(0.0);l}
fn check(text:&str,value:bool)->gtk::CheckButton{let w=gtk::CheckButton::with_label(text);w.set_active(value);w}
fn frame(text:&str)->(gtk::Frame,gtk::Box){let f=gtk::Frame::new(Some(text));let b=gtk::Box::new(gtk::Orientation::Vertical,8);b.set_margin_top(10);b.set_margin_bottom(10);b.set_margin_start(10);b.set_margin_end(10);f.add(&b);(f,b)}
fn pair(body:&gtk::Box,text:&str,w:&impl IsA<gtk::Widget>){let row=gtk::Box::new(gtk::Orientation::Horizontal,12);row.pack_start(&label(text),true,true,0);row.pack_end(w,false,false,0);body.pack_start(&row,false,false,0);}
fn ask_name(parent:&gtk::Dialog,title:&str,initial:&str)->Option<String>{
    let d=gtk::Dialog::with_buttons(Some(title),Some(parent),gtk::DialogFlags::MODAL,&[("Cancel",gtk::ResponseType::Cancel),("OK",gtk::ResponseType::Ok)]);
    let entry=gtk::Entry::new();entry.set_text(initial);entry.set_activates_default(true);entry.set_max_length(80);
    d.content_area().pack_start(&entry,true,true,12);d.set_default_response(gtk::ResponseType::Ok);d.show_all();entry.grab_focus();
    let value=if d.run()==gtk::ResponseType::Ok{Some(entry.text().trim().to_owned()).filter(|s|!s.is_empty())}else{None};unsafe{d.destroy()};value
}

// Internal GTK link: jump to the native checkbox without toggling it.
fn backend_link(scroll:&gtk::ScrolledWindow,force:&gtk::CheckButton,available:bool)->gtk::Label{
    let hint=label("");
    hint.set_line_wrap(true);
    if available{
        hint.set_markup("Unavailable on native Wayland. <a href=\"xwayland\">Use XWayland</a>.");
        let scroll=scroll.downgrade();let force=force.downgrade();
        hint.connect_activate_link(move |_,_|{
            if let (Some(scroll),Some(force))=(scroll.upgrade(),force.upgrade()){
                force.grab_focus();
                let adjustment=scroll.vadjustment();adjustment.set_value(adjustment.lower());
                force.style_context().add_class("lnxsplit-jump-target");
            }
            glib::Propagation::Stop
        });
    }else{
        hint.set_text("Unavailable on native Wayland. XWayland is not available.");
    }
    hint
}

fn make_dialog(parent:&gtk::ApplicationWindow,prefs:Preferences,names:Vec<String>,wayland:bool,send:futures_channel::oneshot::Sender<Option<Preferences>>,app:AppHandle){
    let d=gtk::Dialog::with_buttons(Some("Settings"),Some(parent),gtk::DialogFlags::MODAL|gtk::DialogFlags::DESTROY_WITH_PARENT,&[("Cancel",gtk::ResponseType::Cancel),("OK",gtk::ResponseType::Ok)]);
    d.set_default_size(510,620);d.set_default_response(gtk::ResponseType::Ok);
    let scroll=gtk::ScrolledWindow::new(None::<&gtk::Adjustment>,None::<&gtk::Adjustment>);
    scroll.set_policy(gtk::PolicyType::Never,gtk::PolicyType::Automatic);
    let body=gtk::Box::new(gtk::Orientation::Vertical,12);body.set_margin_top(12);body.set_margin_bottom(12);body.set_margin_start(12);body.set_margin_end(12);
    scroll.add(&body);d.content_area().pack_start(&scroll,true,true,0);
    let draft=Rc::new(RefCell::new(prefs));
    let (memory_frame,_)=crate::memory_access::section(&d,false,app);
    body.pack_start(&memory_frame,false,false,0);
    let show_backend=wayland||wayland_session();
    let available=xwayland_available();
    let force=check("Use XWayland",draft.borrow().force_xwayland);
    if show_backend{
        let (linux_frame,linux)=frame("Display Backend");body.pack_start(&linux_frame,false,false,0);
        force.set_sensitive(available||draft.borrow().force_xwayland);
        linux.pack_start(&force,false,false,0);
        let required=label("Required for: Global Hotkeys, Always on Top.");
        required.set_line_wrap(true);linux.pack_start(&required,false,false,0);
        let unavailable=label("Unavailable with XWayland: Opacity.");
        unavailable.set_line_wrap(true);unavailable.set_no_show_all(true);linux.pack_start(&unavailable,false,false,0);
        let restart=label("Restart LnxSplit to apply this change.");
        restart.set_line_wrap(true);restart.set_no_show_all(true);linux.pack_start(&restart,false,false,0);
        let update=move |w:&gtk::CheckButton|{
            unavailable.set_visible(w.is_active()||!wayland);
            restart.set_visible(w.is_active()==wayland);
        };
        update(&force);force.connect_toggled(update);
        if !available{
            let l=label("XWayland is not available in this session.");
            l.set_line_wrap(true);linux.pack_start(&l,false,false,0);
        }
        // Keep the highlight in the system theme and clear it when focus moves.
        let provider=gtk::CssProvider::new();
        if provider.load_from_data(b"checkbutton.lnxsplit-jump-target { background-color: alpha(@theme_selected_bg_color, 0.25); }").is_ok(){
            force.style_context().add_provider(&provider,gtk::STYLE_PROVIDER_PRIORITY_APPLICATION);
        }
        force.connect_focus_out_event(|w,_|{
            w.style_context().remove_class("lnxsplit-jump-target");glib::Propagation::Proceed
        });
    }
    let (hotframe,hot)=frame("Hotkeys");body.pack_start(&hotframe,false,false,0);
    let grid=gtk::Grid::new();grid.set_column_spacing(12);grid.set_row_spacing(5);
    hot.pack_start(&grid,false,false,0);
    let mut entries=Vec::new();
    for (i,(id,title,_)) in ACTIONS.iter().enumerate(){
        let l=label(title);grid.attach(&l,0,i as i32,1,1);
        let entry=gtk::Entry::new();entry.set_editable(false);entry.set_hexpand(true);
        entry.set_placeholder_text(Some("Press a key combination"));
        let key=Rc::new(RefCell::new(String::new()));
        let k=key.clone();
        entry.connect_key_press_event(move |w,event|{
            if let Some(value)=chord(event){w.set_text(&display_key(&value));*k.borrow_mut()=value;}
            glib::Propagation::Stop
        });
        let clear=gtk::Button::with_label("Clear");let k=key.clone();let w=entry.clone();
        clear.connect_clicked(move |_|{k.borrow_mut().clear();w.set_text("None");});
        grid.attach(&entry,1,i as i32,1,1);grid.attach(&clear,2,i as i32,1,1);
        entries.push((id.to_string(),entry,key));
    }
    let help=label("Click a shortcut field and press the desired key or combination.");help.set_line_wrap(true);hot.pack_start(&help,false,false,0);
    let options=gtk::Grid::new();options.set_column_spacing(12);options.set_row_spacing(5);
    let global=check("Global Hotkeys",false);global.set_sensitive(!wayland);
    let double=check("Double Tap Prevention",true);
    let delay=gtk::SpinButton::with_range(0.0,10.0,0.05);delay.set_digits(2);
    options.attach(&global,0,0,1,1);
    let extra=if wayland{
        options.attach(&backend_link(&scroll,&force,available),0,1,2,1);1
    }else{0};
    options.attach(&double,0,1+extra,1,1);
    let delay_row=gtk::Box::new(gtk::Orientation::Horizontal,6);delay_row.pack_start(&label("Hotkey Delay (Seconds):"),true,true,0);delay_row.pack_end(&delay,false,false,0);
    options.attach(&delay_row,1,1+extra,1,1);
    let exclusive=check("Deactivate For Other Programs",false);exclusive.set_sensitive(false);
    exclusive.set_tooltip_text(Some("X11 global shortcuts reserve the registered key combination; this cannot be configured independently."));
    let gamepads=check("Allow Gamepads as Hotkeys",false);gamepads.set_sensitive(false);gamepads.set_tooltip_text(Some("Gamepad support is not implemented yet."));
    let dpi=check("Enable DPI Aware",true);dpi.set_sensitive(false);dpi.set_tooltip_text(Some("Display scaling is handled by GTK."));
    options.attach(&exclusive,1,0,1,1);options.attach(&gamepads,0,2+extra,1,1);options.attach(&dpi,1,2+extra,1,1);
    let ex=exclusive.clone();global.connect_toggled(move|w|ex.set_active(w.is_active()));
    hot.pack_start(&options,false,false,0);
    let (profiles_frame,profiles)=frame("Hotkey Profiles");hot.pack_start(&profiles_frame,false,false,0);
    let combo=gtk::ComboBoxText::new();combo.set_hexpand(true);
    pair(&profiles,"Active Hotkey Profile:",&combo);
    let buttons=gtk::Box::new(gtk::Orientation::Horizontal,6);
    let new=gtk::Button::with_label("New");let rename=gtk::Button::with_label("Rename");let remove=gtk::Button::with_label("Remove");
    buttons.pack_end(&remove,false,false,0);buttons.pack_end(&rename,false,false,0);buttons.pack_end(&new,false,false,0);profiles.pack_start(&buttons,false,false,0);
    let write_profile:Rc<dyn Fn()>={
        let draft=draft.clone();let entries=entries.clone();let global=global.clone();let double=double.clone();let delay=delay.clone();
        Rc::new(move||{
            let mut d=draft.borrow_mut();let active=d.active_profile.clone();let p=d.profiles.get_mut(&active).unwrap();
            for (id,_,value) in &entries{p.bindings.insert(id.clone(),value.borrow().clone());}
            if !wayland{p.global_hotkeys=global.is_active();}p.double_tap=double.is_active();p.delay=delay.value();
        })
    };
    let read_profile:Rc<dyn Fn()>={
        let draft=draft.clone();let entries=entries.clone();let global=global.clone();let double=double.clone();let delay=delay.clone();let remove=remove.clone();
        Rc::new(move||{
            let d=draft.borrow();let p=d.profile();
            for (id,entry,value) in &entries{let key=p.bindings.get(id).cloned().unwrap_or_default();entry.set_text(&display_key(&key));*value.borrow_mut()=key;}
            global.set_active(p.global_hotkeys);double.set_active(p.double_tap);delay.set_value(p.delay);
            remove.set_sensitive(d.profiles.len()>1);
        })
    };
    let updating=Rc::new(std::cell::Cell::new(false));
    let refill:Rc<dyn Fn()>={
        let draft=draft.clone();let updating=updating.clone();let combo=combo.clone();let read=read_profile.clone();
        Rc::new(move||{updating.set(true);{let d=draft.borrow();combo.remove_all();for name in d.profiles.keys(){combo.append(Some(name),name);}combo.set_active_id(Some(&d.active_profile));}updating.set(false);read();})
    };
    {
        let draft=draft.clone();let updating=updating.clone();let write=write_profile.clone();let read=read_profile.clone();
        combo.connect_changed(move|c|{if updating.get(){return;}if let Some(name)=c.active_id(){write();draft.borrow_mut().active_profile=name.to_string();read();}});
    }
    let error=label("");error.set_line_wrap(true);error.set_no_show_all(true);
    {
        let draft=draft.clone();let write=write_profile.clone();let refill=refill.clone();let parent=d.clone();let error=error.clone();
        new.connect_clicked(move |_|{if let Some(name)=ask_name(&parent,"New Hotkey Profile",""){
            write();if draft.borrow().profiles.contains_key(&name){error.set_text("A profile with this name already exists.");error.show();return;}
            {let mut d=draft.borrow_mut();let p=d.profile().clone();d.profiles.insert(name.clone(),p);d.active_profile=name;}refill();error.hide();
        }});
    }
    {
        let draft=draft.clone();let write=write_profile.clone();let refill=refill.clone();let parent=d.clone();let error=error.clone();
        rename.connect_clicked(move |_|{let old=draft.borrow().active_profile.clone();if let Some(name)=ask_name(&parent,"Rename Hotkey Profile",&old){
            if name==old{return;}write();if draft.borrow().profiles.contains_key(&name){error.set_text("A profile with this name already exists.");error.show();return;}
            {let mut d=draft.borrow_mut();let p=d.profiles.remove(&old).unwrap();d.profiles.insert(name.clone(),p);d.active_profile=name;}refill();error.hide();
        }});
    }
    {
        let draft=draft.clone();let refill=refill.clone();let error=error.clone();
        remove.connect_clicked(move |_|{{let mut d=draft.borrow_mut();if d.profiles.len()<=1{return;}let old=d.active_profile.clone();d.profiles.remove(&old);d.active_profile=d.profiles.keys().next().unwrap().clone();}refill();error.hide();});
    }
    refill();
    let (general_frame,general)=frame("Timer");body.pack_start(&general_frame,false,false,0);
    let top=check("Always on Top",draft.borrow().always_on_top.unwrap_or(false));top.set_sensitive(!wayland);
    let warn=check("Warn on Reset if Better Times",draft.borrow().warn_reset);
    let simple=check("Simple Sum of Best Calculation",draft.borrow().simple_sum);
    general.pack_start(&top,false,false,0);
    if wayland{general.pack_start(&backend_link(&scroll,&force,available),false,false,0);}
    for w in [&warn,&simple]{general.pack_start(w,false,false,0);}
    let rate=gtk::SpinButton::with_range(1.0,120.0,1.0);rate.set_value(draft.borrow().refresh_rate as f64);pair(&general,"Refresh Rate (Hz):",&rate);
    let comparison_expander=gtk::Expander::new(Some("Active Comparisons"));let comparison_box=gtk::Box::new(gtk::Orientation::Vertical,4);
    comparison_box.set_margin_start(12);comparison_box.set_margin_top(6);
    let mut comparisons=Vec::new();
    for name in names{
        let w=check(&name,!draft.borrow().hidden_comparisons.contains(&name));w.set_sensitive(name!="Personal Best");
        comparison_box.pack_start(&w,false,false,0);comparisons.push((name,w));
    }
    comparison_expander.add(&comparison_box);general.pack_start(&comparison_expander,false,false,0);
    body.pack_start(&error,false,false,0);
    let sender=Rc::new(RefCell::new(Some(send)));let response_sender=sender.clone();
    d.connect_response(move|d,response|{
        let result=if response==gtk::ResponseType::Ok{
            write_profile();
            let mut p=draft.borrow().clone();
            if let Some(err)=p.profiles.values().find_map(|profile|parse_bindings(profile).err()){error.set_text(&err);error.show();return;}
            if !wayland{p.always_on_top=Some(top.is_active());}
            p.warn_reset=warn.is_active();p.simple_sum=simple.is_active();p.refresh_rate=rate.value_as_int() as u32;
            if show_backend{p.force_xwayland=force.is_active();}
            for (name,w) in &comparisons{p.hidden_comparisons.retain(|n|n!=name);if !w.is_active(){p.hidden_comparisons.push(name.clone());}}
            Some(p.normalize())
        }else{None};
        if let Some(sender)=response_sender.borrow_mut().take(){let _=sender.send(result);}
        d.hide();let d=d.clone();glib::idle_add_local_once(move||unsafe{d.destroy()});
    });
    d.connect_destroy(move |_|{crate::native_ui::finish_modal_editor();if let Some(sender)=sender.borrow_mut().take(){let _=sender.send(None);}});
    d.show_all();d.present();
}
#[tauri::command]
pub async fn open_app_settings(app:AppHandle,engine:State<'_,Shared>)->Result<Option<Status>,String>{
    let wayland=backend(&app).await?;
    let (old,names)={
        let mut e=engine.lock().map_err(|e|e.to_string())?;
        if e.app_settings.editing||e.reset_pending||e.editing{return Ok(None);}
        e.app_settings.editing=true;e.app_settings.generation+=1;
        (e.app_settings.prefs.clone(),e.timer.run().comparisons().map(|name|name.to_string()).collect())
    };
    let mut suspended=old.clone();suspended.profiles.get_mut(&suspended.active_profile).unwrap().global_hotkeys=false;
    if let Err(err)=configure(&app,engine.inner(),&suspended,wayland){
        engine.lock().map_err(|e|e.to_string())?.app_settings.editing=false;return Err(err);
    }
    let(send,recv)=futures_channel::oneshot::channel();let handle=app.clone();let initial=old.clone();
    let scheduled=app.run_on_main_thread(move||{
        let Some(window)=handle.get_webview_window("main")else{let _=send.send(None);return;};
        let Ok(parent)=window.gtk_window()else{let _=send.send(None);return;};
        if !crate::native_ui::begin_modal_editor(){let _=send.send(None);return;}
        make_dialog(&parent,initial,names,wayland,send,handle.clone());
    });
    let choice=if scheduled.is_ok(){recv.await.ok().flatten()}else{None};
    let mut warning=None;
    let mut committed=old.clone();
    if let Some(next)=choice{
        let changed_backend=next.force_xwayland!=old.force_xwayland;
        match configure(&app,engine.inner(),&next,wayland).and_then(|_|apply_top(&app,&next,wayland)).and_then(|_|save(&next)){
            Ok(())=>{committed=next;if changed_backend{warning=Some("Restart LnxSplit to apply the display backend change.".into());}},
            Err(err)=>{warning=Some(err);let _=configure(&app,engine.inner(),&old,wayland);let _=apply_top(&app,&old,wayland);}
        }
    }else if let Err(err)=configure(&app,engine.inner(),&old,wayland){warning=Some(err);}
    let mut e=engine.lock().map_err(|e|e.to_string())?;
    e.app_settings.prefs=committed;e.app_settings.editing=false;e.app_settings.last_presses.clear();e.app_settings.generation+=1;
    if !active_comparisons(&e).iter().any(|n|n==e.timer.current_comparison()){let _=e.timer.set_current_comparison("Personal Best");}
    Ok(Some(status(&e,wayland,warning)))
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn bindings_accept_chords_and_reject_duplicates(){
        let mut p=Profile::default();p.bindings.insert("split".into(),"Ctrl+Shift+KeyA".into());
        assert!(parse_bindings(&p).is_ok());p.bindings.insert("reset".into(),"Ctrl+Shift+KeyA".into());assert!(parse_bindings(&p).is_err());
    }
    #[test]fn explicit_x11_session_has_no_xwayland_controls(){
        assert!(!session_is_wayland("x11",true));
        assert!(!session_is_wayland("X11",false));
        assert!(session_is_wayland("wayland",false));
        assert!(session_is_wayland("",true));
        assert!(!session_is_wayland("",false));
    }
    #[test]fn selects_numpad_separately(){assert_eq!(key_code("KP_End").as_deref(),Some("Numpad1"));assert_eq!(key_code("1").as_deref(),Some("Digit1"));}
    #[test]fn recovery_clears_xwayland_preference_without_touching_other_settings(){
        let folder=std::env::temp_dir().join(format!("lnxsplit-backend-test-{}",std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let file=folder.join("settings.json");
        let mut p=Preferences::default();p.force_xwayland=true;
        p.warn_reset=false;p.refresh_rate=75;
        reset_backend_preference_at(&mut p,&file).unwrap();
        let disk:Preferences=serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert!(!disk.force_xwayland);assert!(!disk.warn_reset);assert_eq!(disk.refresh_rate,75);
        let marker=folder.join("xwayland-launch.pending");
        store_marker(&marker).unwrap();assert!(store_marker(&marker).is_err());
        BackendLaunch{native_wayland:false,warning:None,marker:Some(marker.clone())}.finish();
        assert!(!marker.exists());
        std::fs::remove_dir_all(folder).unwrap();
    }
    #[test]fn old_trial_settings_migrate_to_a_permanent_switch(){
        let decoded:Preferences=serde_json::from_str(r#"{"forceXwayland":true,"xwaylandConfirmed":false}"#).unwrap();
        assert!(decoded.force_xwayland);
        assert!(!serde_json::to_string(&decoded).unwrap().contains("xwaylandConfirmed"));
    }
    #[test]fn profile_and_preferences_roundtrip(){
        let mut p=Preferences::default();p.force_xwayland=true;p.always_on_top=Some(true);p.refresh_rate=60;
        let decoded:Preferences=serde_json::from_str(&serde_json::to_string(&p).unwrap()).unwrap();
        assert!(decoded.force_xwayland);assert_eq!(decoded.always_on_top,Some(true));assert_eq!(decoded.refresh_rate,60);
    }
}
