// Local installation and auto splitter runtimes for the same livesplit-core Timer
// managed by the application. Network and WASM compilation stay off GTK.
mod asl;

use crate::{catalog::{self,AutoSplitter},Shared};
use livesplit_auto_splitting::{Runtime,Config as RuntimeConfig,Timer as AsrTimer,TimerState,LogLevel,InterruptHandle,settings::{Map as SettingsMap,Value as SettingValue,WidgetKind}};
use livesplit_core::{Timer,TimerPhase,TimeSpan};
use serde::{Serialize,Deserialize};
use std::{collections::BTreeMap,fs,io::Read,path::{Path,PathBuf},sync::{Arc,Mutex,OnceLock,mpsc,atomic::{AtomicBool,AtomicU64,Ordering}},thread,time::{Duration,Instant}};

static ASL_RESOURCE_DIR:OnceLock<PathBuf>=OnceLock::new();

pub fn set_resource_dir(path:PathBuf){
    let _=ASL_RESOURCE_DIR.set(path);
}

#[derive(Clone,Debug,Serialize,Deserialize)]
pub struct Config{
    pub game:String,pub source:String,pub filename:String,
    pub enabled:bool,pub values:BTreeMap<String,bool>,
}
#[derive(Clone,Debug,Deserialize,PartialEq,Eq)]
pub struct Setting{
    pub key:String,pub description:String,pub value:bool,
    pub parent:Option<String>,pub tooltip:Option<String>,
}
#[derive(Clone,Default)]
pub struct Status{pub ready:bool,pub error:Option<String>,pub settings:Vec<Setting>}
pub fn root()->PathBuf{
    let data=std::env::var_os("XDG_DATA_HOME").filter(|p|!p.is_empty()).map(PathBuf::from)
        .or_else(||std::env::var_os("HOME").map(|p|PathBuf::from(p).join(".local/share")))
        .unwrap_or_else(std::env::temp_dir);
    data.join("io.github.livesplitlinux.timer").join("autosplitters")
}
fn game_dir(game:&str)->PathBuf{
    let normalized=game.trim().to_lowercase();
    let mut hash=0xcbf29ce484222325u64;
    for b in normalized.bytes(){hash^=u64::from(b);hash=hash.wrapping_mul(0x100000001b3);}
    let slug:String=normalized.chars().map(|c|if c.is_ascii_alphanumeric(){c}else{'-'}).take(48).collect();
    root().join(format!("{slug}-{hash:016x}"))
}
fn write_atomic(path:&Path,bytes:&[u8])->Result<(),String>{
    let parent=path.parent().ok_or("Invalid installation path.")?;
    fs::create_dir_all(parent).map_err(|e|e.to_string())?;
    static ID:AtomicU64=AtomicU64::new(0);
    let tmp=parent.join(format!(".download-{}-{}.tmp",std::process::id(),ID.fetch_add(1,Ordering::Relaxed)));
    fs::write(&tmp,bytes).map_err(|e|e.to_string())?;
    if let Err(e)=fs::rename(&tmp,path){let _=fs::remove_file(tmp);return Err(e.to_string());}
    Ok(())
}
fn safe_filename(filename:&str)->bool{
    (filename.starts_with("script.")||filename.starts_with("script-"))&&filename.len()<48&&filename.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'.'||b==b'-')&&!filename.contains("..")
}
pub fn saved(game:&str)->Option<Config>{
    let c:Config=serde_json::from_slice(&fs::read(game_dir(game).join("settings.json")).ok()?).ok()?;
    (catalog::same_name(&c.game,game)&&safe_filename(&c.filename)).then_some(c)
}
pub fn save(config:&Config)->Result<(),String>{
    let bytes=serde_json::to_vec_pretty(config).map_err(|e|e.to_string())?;
    write_atomic(&game_dir(&config.game).join("settings.json"),&bytes)
}
fn https(url:&str)->bool{url.starts_with("https://")&&!url.chars().any(char::is_whitespace)}
pub fn website(entry:&AutoSplitter)->Option<String>{
    if let Some(url)=entry.website.as_ref().filter(|u|https(u)){return Some(url.clone());}
    // The Portal 2 registry entry has a releases URL but no Website.
    // Derive only the repository root of a recognized GitHub URL.
    for url in &entry.urls{
        let path=url.strip_prefix("https://github.com/").or_else(||url.strip_prefix("https://raw.githubusercontent.com/"));
        if let Some(path)=path{
            let mut parts=path.split('/');
            if let (Some(owner),Some(repo))=(parts.next(),parts.next()){
                let valid=|s:&str|!s.is_empty()&&s.bytes().all(|b|b.is_ascii_alphanumeric()||b"-_.".contains(&b))&&s!="."&&s!="..";
                if valid(owner)&&valid(repo){return Some(format!("https://github.com/{owner}/{repo}"));}
            }
        }
    }
    None
}
pub fn install(game:&str,entry:&AutoSplitter)->Result<Config,String>{
    let (source,format)=entry.download().ok_or("No supported HTTPS auto splitter is available for this game. LnxSplit supports WASM and compatible ASL scripts.")?;
    let agent=ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(10)).timeout_read(Duration::from_secs(30))
        .timeout(Duration::from_secs(90)).user_agent(concat!("LnxSplit/", env!("CARGO_PKG_VERSION"))).build();
    let response=agent.get(source).call().map_err(|e|format!("Download failed: {e}"))?;
    if !https(response.get_url()){return Err("The download redirected to an insecure URL.".into());}
    install_bytes(game,source.to_owned(),format.extension(),response.into_reader())
}

fn script_hash(bytes:&[u8])->u64{
    let mut hash=0xcbf29ce484222325u64;
    for &byte in bytes{hash^=u64::from(byte);hash=hash.wrapping_mul(0x100000001b3);}
    hash
}

fn install_bytes(game:&str,source:String,ext:&str,reader:impl Read)->Result<Config,String>{
    let limit=if ext=="asl"{asl::MAX_BYTES}else{64*1024*1024};
    let mut bytes=Vec::new();
    reader.take(limit as u64+1).read_to_end(&mut bytes).map_err(|err|err.to_string())?;
    if bytes.is_empty()||bytes.len()>limit{return Err("The auto splitter file is empty or exceeds its size limit.".into());}
    if ext=="wasm"&&!bytes.starts_with(b"\0asm\x01\0\0\0"){return Err("The download is not a WebAssembly module.".into());}
    // Keep the previous activated script intact when replacing a draft.
    let hash=script_hash(&bytes);
    let filename=format!("script-{hash:016x}.{ext}");
    let values=saved(game).filter(|config|config.filename.ends_with(&format!(".{ext}"))).map(|c|c.values).unwrap_or_default();
    write_atomic(&game_dir(game).join(&filename),&bytes)?;
    Ok(Config{game:game.to_owned(),source,filename,enabled:true,values})
}

struct Adapter{engine:Shared,game:String,enabled:Arc<AtomicBool>,last_reset:Option<std::time::Instant>}
impl Adapter{
    fn read_timer<T>(&self,f:impl FnOnce(&Timer)->T)->Option<T>{
        if !self.enabled.load(Ordering::Acquire){return None;}
        let e=self.engine.lock().ok()?;
        if self.enabled.load(Ordering::Acquire)&&!e.editing&&e.has_run&&catalog::same_name(e.timer.run().game_name(),&self.game){
            Some(f(&e.timer))
        }else{None}
    }
    fn with_timer(&self,f:impl FnOnce(&mut Timer)){
        if !self.enabled.load(Ordering::Acquire){return;}
        if let Ok(mut e)=self.engine.lock(){
            if self.enabled.load(Ordering::Acquire)&&!e.editing&&!e.reset_pending&&e.has_run&&catalog::same_name(e.timer.run().game_name(),&self.game){f(&mut e.timer);}
        }
    }
}
impl AsrTimer for Adapter{
    fn state(&self)->TimerState{
        if let Ok(e)=self.engine.lock(){
            if self.enabled.load(Ordering::Acquire)&&!e.editing&&e.has_run&&catalog::same_name(e.timer.run().game_name(),&self.game){
                return match e.timer.current_phase(){
                    TimerPhase::NotRunning=>TimerState::NotRunning,TimerPhase::Running=>TimerState::Running,
                    TimerPhase::Paused=>TimerState::Paused,TimerPhase::Ended=>TimerState::Ended,
                };
            }
        }
        TimerState::NotRunning
    }
    fn current_split_index(&self)->Option<usize>{
        self.read_timer(|t|t.current_split_index()).flatten()
    }
    fn segment_splitted(&self,idx:usize)->Option<bool>{
        self.read_timer(|t|{
            if idx>=t.current_split_index()?{return None;}
            let segment=t.run().segments().get(idx)?;
            let time=segment.split_time();
            Some(time.real_time.is_some()||time.game_time.is_some())
        }).flatten()
    }
    fn start(&mut self){self.with_timer(|t|{t.start();});}
    fn split(&mut self){self.with_timer(|t|{t.split();});}
    fn skip_split(&mut self){self.with_timer(|t|{t.skip_split();});}
    fn undo_split(&mut self){self.with_timer(|t|{t.undo_split();});}
    fn reset(&mut self){
        if !self.enabled.load(Ordering::Acquire){return;}
        if let Ok(mut e)=self.engine.lock(){
            if self.enabled.load(Ordering::Acquire)&&!e.editing&&e.has_run&&catalog::same_name(e.timer.run().game_name(),&self.game){
                // Suppress a burst of repeated reset requests from a script,
                // including immediately after dismissing the confirmation.
                let now=std::time::Instant::now();
                let recent=self.last_reset.replace(now).is_some_and(|last|now.duration_since(last)<std::time::Duration::from_millis(500));
                if !recent {crate::request_reset(&mut e);}
            }
        }
    }
    fn set_game_time(&mut self,time:livesplit_auto_splitting::time::Duration){self.with_timer(|t|{if !t.is_game_time_initialized(){t.initialize_game_time();}t.set_game_time(TimeSpan::from_seconds(time.as_seconds_f64()));});}
    fn pause_game_time(&mut self){self.with_timer(|t|{if !t.is_game_time_initialized(){t.initialize_game_time();}t.pause_game_time();});}
    fn resume_game_time(&mut self){self.with_timer(|t|{t.resume_game_time();});}
    fn set_variable(&mut self,key:&str,value:&str){self.with_timer(|t|{t.set_custom_variable(key,value);});}
    fn log_auto_splitter(&mut self,message:std::fmt::Arguments<'_>){eprintln!("[ASR] {message}");}
    fn log_runtime(&mut self,message:std::fmt::Arguments<'_>,_level:LogLevel){eprintln!("[ASR runtime] {message}");}
}
pub struct Worker{
    pub config:Config,status:Arc<Mutex<Status>>,enabled:Arc<AtomicBool>,stop:Arc<AtomicBool>,
    interrupt:Arc<Mutex<Option<InterruptHandle>>>,
}
impl Worker{
    pub fn status(&self)->Status{self.status.lock().map(|s|s.clone()).unwrap_or_default()}
    fn stop(&self){
        self.enabled.store(false,Ordering::Release);self.stop.store(true,Ordering::Release);
        if let Ok(handle)=self.interrupt.lock(){if let Some(handle)=handle.as_ref(){handle.interrupt();}}
    }
}
impl Drop for Worker{fn drop(&mut self){self.stop();}}
fn set_error(status:&Mutex<Status>,error:String){if let Ok(mut s)=status.lock(){s.error=Some(error);s.ready=false;}}

pub fn start(config:Config,engine:Shared)->Result<Arc<Worker>,String>{
    if !safe_filename(&config.filename){return Err("Invalid auto splitter filename.".into());}
    let path=game_dir(&config.game).join(&config.filename);
    if config.filename.ends_with(".asl"){
        let mut data=Vec::new();
        fs::File::open(&path).map_err(|err|err.to_string())?
            .take(asl::MAX_BYTES as u64+1).read_to_end(&mut data).map_err(|err|err.to_string())?;
        return start_asl(config,engine,&data);
    }
    if !config.filename.ends_with(".wasm"){return Err("Unsupported auto splitter format.".into());}
    if fs::metadata(&path).map_err(|e|e.to_string())?.len()>64*1024*1024{return Err("The local module is too large.".into());}
    let data=fs::read(path).map_err(|e|e.to_string())?;
    if !data.starts_with(b"\0asm\x01\0\0\0"){return Err("Invalid WebAssembly module.".into());}
    let status=Arc::new(Mutex::new(Status::default()));let enabled=Arc::new(AtomicBool::new(false));
    let stop=Arc::new(AtomicBool::new(false));let interrupt=Arc::new(Mutex::new(None::<InterruptHandle>));
    let tick=Arc::new(Mutex::new(None::<Instant>));let (ready_tx,ready_rx)=mpsc::channel();
    let worker=Arc::new(Worker{config:config.clone(),status:status.clone(),enabled:enabled.clone(),stop:stop.clone(),interrupt:interrupt.clone()});
    let watchdog_stop=stop.clone();let watchdog_tick=tick.clone();let watchdog_interrupt=interrupt.clone();let watchdog_status=status.clone();
    thread::spawn(move||{
        while !watchdog_stop.load(Ordering::Acquire){
            thread::sleep(Duration::from_millis(100));
            let expired=watchdog_tick.lock().ok().and_then(|s|*s).map(|t|t.elapsed()>Duration::from_secs(3)).unwrap_or(false);
            if expired{
                set_error(&watchdog_status,"Auto Splitter exceeded the runtime time limit.".into());
                watchdog_stop.store(true,Ordering::Release);
                if let Ok(handle)=watchdog_interrupt.lock(){if let Some(handle)=handle.as_ref(){handle.interrupt();}}
                break;
            }
        }
    });
    let values=config.values;let game=config.game;
    thread::spawn(move||{
        let mut store=SettingsMap::new();
        for (key,value) in values{store.insert(key.into(),SettingValue::Bool(value));}
        let adapter=Adapter{engine:engine.clone(),game,enabled,last_reset:None};
        let runtime=match Runtime::new(RuntimeConfig::default())
            .and_then(|runtime|runtime.compile(&data))
            .and_then(|module|module.instantiate(adapter,Some(store),None)){
            Ok(runtime)=>runtime,
            Err(e)=>{let msg=format!("Could not load WASM: {e:?}");set_error(&status,msg.clone());let _=ready_tx.send(Err(msg));stop.store(true,Ordering::Release);return;}
        };
        if let Ok(mut handle)=interrupt.lock(){*handle=Some(runtime.interrupt_handle());}
        let mut ready=Some(ready_tx);
        while !stop.load(Ordering::Acquire){
            if let Ok(mut t)=tick.lock(){*t=Some(Instant::now());}
            let result=runtime.lock().update();
            if let Ok(mut t)=tick.lock(){*t=None;}
            let delay=match result{
                Ok(())=>runtime.tick_rate(),
                Err(e)=>{
                    let msg=format!("Auto Splitter stopped: {e:?}");set_error(&status,msg.clone());
                    if let Some(sender)=ready.take(){let _=sender.send(Err(msg));}break;
                }
            };
            let map=runtime.settings_map();
            let settings=runtime.settings_widgets().iter().filter_map(|s|{
                match &s.kind{
                    WidgetKind::Bool{default_value}=>Some(Setting{
                        key:s.key.to_string(),description:s.description.to_string(),
                        value:map.get(&s.key).and_then(SettingValue::to_bool).unwrap_or(*default_value),
                        parent:None,tooltip:None,
                    }),
                    _=>None,
                }
            }).collect::<Vec<_>>();
            if let Ok(mut snapshot)=status.lock(){snapshot.ready=true;snapshot.settings=settings;}
            if let Some(sender)=ready.take(){let _=sender.send(Ok(()));}
            let until=Instant::now()+delay.max(Duration::from_millis(1)).min(Duration::from_secs(60));
            while !stop.load(Ordering::Acquire)&&Instant::now()<until{
                thread::sleep(until.saturating_duration_since(Instant::now()).min(Duration::from_millis(100)));
            }
        }
        stop.store(true,Ordering::Release);
        if let Ok(mut snapshot)=status.lock(){snapshot.ready=false;}
    });
    match ready_rx.recv_timeout(Duration::from_secs(60)){
        Ok(Ok(()))=>Ok(worker),Ok(Err(error))=>Err(error),
        Err(_)=>{worker.stop();Err("The auto splitter did not initialize in time.".into())}
    }
}

fn start_asl(config:Config,engine:Shared,data:&[u8])->Result<Arc<Worker>,String>{
    let snapshot=engine.lock().ok().filter(|engine|engine.has_run)
        .map(|engine|asl::TimerSnapshot::capture(&engine.timer));
    let mut runtime=asl::Runtime::new(data,&config,snapshot)
        .map_err(|error|format!("Could not load ASL for {}.\n{}\n{error}",config.game,config.source))?;
    let status=Arc::new(Mutex::new(Status{ready:true,error:None,settings:runtime.settings()}));
    let enabled=Arc::new(AtomicBool::new(false));
    let stop=Arc::new(AtomicBool::new(false));
    let worker=Arc::new(Worker{
        config:config.clone(),status:status.clone(),enabled:enabled.clone(),stop:stop.clone(),
        interrupt:Arc::new(Mutex::new(None)),
    });
    thread::spawn(move||{
        let mut adapter=Adapter{engine,game:config.game,enabled:enabled.clone(),last_reset:None};
        while !stop.load(Ordering::Acquire){
            // A draft is validated and exposes settings, but does not attach
            // or control the timer before the editor commits it.
            if !enabled.load(Ordering::Acquire){
                thread::sleep(Duration::from_millis(50));
                continue;
            }
            let delay=match runtime.tick(&mut adapter){
                Ok(asl::Tick::Idle)=>Duration::from_millis(100),
                Ok(asl::Tick::Waiting(warning))=>{
                    if let Ok(mut current)=status.lock(){current.error=Some(warning);}
                    Duration::from_millis(100)
                }
                Ok(asl::Tick::Updated)=>{
                    if let Ok(mut current)=status.lock(){current.error=runtime.notice().map(str::to_owned);}
                    runtime.delay()
                }
                Err(error)=>{
                    set_error(&status,error);
                    break;
                }
            };
            thread::sleep(delay);
        }
        if let Err(error)=runtime.shutdown(&mut adapter){
            if let Ok(mut current)=status.lock(){current.error.get_or_insert(error);}
        }
        stop.store(true,Ordering::Release);
        if let Ok(mut current)=status.lock(){current.ready=false;}
    });
    Ok(worker)
}

static CURRENT:OnceLock<Mutex<Option<Arc<Worker>>>>=OnceLock::new();
static REVISION:AtomicU64=AtomicU64::new(0);
fn current()->&'static Mutex<Option<Arc<Worker>>>{CURRENT.get_or_init(||Mutex::new(None))}
pub fn for_game(game:&str)->Option<Arc<Worker>>{
    current().lock().ok()?.as_ref().filter(|w|catalog::same_name(&w.config.game,game)).cloned()
}
fn replace(worker:Option<Arc<Worker>>){
    if let Ok(mut slot)=current().lock(){
        if let Some(old)=slot.take(){old.stop();}
        if let Some(w)=worker.as_ref(){w.enabled.store(true,Ordering::Release);}
        *slot=worker;
    }
}
pub fn commit(game:&str,staged:Option<Arc<Worker>>,disabled:bool)->Result<(),String>{
    REVISION.fetch_add(1,Ordering::AcqRel);
    if let Some(w)=staged{if !w.status().ready{return Err("The staged Auto Splitter stopped. Activate it again or cancel the editor.".into());}save(&w.config)?;replace(Some(w));}
    else if disabled{
        if let Some(w)=for_game(game){let mut config=w.config.clone();config.enabled=false;save(&config)?;}
        else if let Some(mut config)=saved(game){config.enabled=false;save(&config)?;}
        replace(None);
    }else if current().lock().ok().and_then(|slot|slot.as_ref().map(|w|!catalog::same_name(&w.config.game,game))).unwrap_or(false){
        replace(None);
    }
    Ok(())
}
// Closing a run stops the worker and invalidates any in-flight restoration,
// but retains the saved activation/settings for the next opening of that game.
pub fn unload(){
    REVISION.fetch_add(1,Ordering::AcqRel);
    replace(None);
}
// Only restore previously explicitly activated, locally installed files.
pub fn restore(engine:Shared,game:String){
    let revision=REVISION.fetch_add(1,Ordering::AcqRel)+1;
    if for_game(&game).map(|w|w.status().ready).unwrap_or(false){return;}
    replace(None);
    let Some(config)=saved(&game).filter(|c|c.enabled)else{return;};
    thread::spawn(move||{
        let result=start(config,engine.clone());
        if let Ok(w)=result{
            if REVISION.load(Ordering::Acquire)!=revision{return;}
            if let Ok(e)=engine.lock(){
                if REVISION.load(Ordering::Acquire)==revision&&!e.editing&&e.has_run&&catalog::same_name(e.timer.run().game_name(),&game){replace(Some(w));}
            }
        }
    });
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn wasm_settings_and_timer_share_real_engine(){
        let mut run=livesplit_core::Run::new();run.set_game_name("Example");run.push_segment(livesplit_core::Segment::new("Finish"));
        let engine=Arc::new(Mutex::new(crate::Engine{timer:Timer::new(run).unwrap(),has_run:true,editing:false,reset_pending:false,path:None,session:Default::default(),shortcuts:Vec::new(),app_settings:Default::default()}));
        let module=wat::parse_str(r#"(module
            (import "env" "timer_start" (func $start))
            ;; Regression: modern ASR modules require these host imports.
            (import "env" "process_get_memory_range_count" (func $ranges (param i64) (result i64)))
            (import "env" "process_get_memory_range_address" (func $address (param i64 i64) (result i64)))
            (import "env" "process_get_memory_range_size" (func $size (param i64 i64) (result i64)))
            (import "env" "process_get_memory_range_flags" (func $flags (param i64 i64) (result i64)))
            (import "env" "user_settings_add_bool" (func $setting (param i32 i32 i32 i32 i32) (result i32)))
            (memory (export "memory") 1) (data (i32.const 0) "startStart")
            (func (export "update") i32.const 0 i32.const 5 i32.const 5 i32.const 5 i32.const 1 call $setting if call $start end))"#).unwrap();
        let enabled=Arc::new(AtomicBool::new(false));
        let runtime=Runtime::new(RuntimeConfig::default()).unwrap();
        let compiled=runtime.compile(&module).unwrap();
        let runtime=compiled.instantiate(Adapter{engine:engine.clone(),game:"Example".into(),enabled:enabled.clone(),last_reset:None},Some(SettingsMap::new()),None).unwrap();
        runtime.lock().update().unwrap();assert_eq!(&*runtime.settings_widgets()[0].key,"start");
        assert_eq!(engine.lock().unwrap().timer.current_phase(),TimerPhase::NotRunning);
        enabled.store(true,Ordering::Release);runtime.lock().update().unwrap();
        assert_eq!(engine.lock().unwrap().timer.current_phase(),TimerPhase::Running);
    }
    #[test]fn segment_splitted_distinguishes_skipped_and_completed(){
        let mut run=livesplit_core::Run::new();
        run.set_game_name("Example");
        for name in ["Skipped","Completed","Finish"]{run.push_segment(livesplit_core::Segment::new(name));}
        let engine=Arc::new(Mutex::new(crate::Engine{timer:Timer::new(run).unwrap(),has_run:true,editing:false,reset_pending:false,path:None,session:Default::default(),shortcuts:Vec::new(),app_settings:Default::default()}));
        let mut adapter=Adapter{engine,game:"Example".into(),enabled:Arc::new(AtomicBool::new(true)),last_reset:None};
        assert_eq!(adapter.segment_splitted(0),None);
        adapter.start();
        adapter.skip_split();
        adapter.split();
        assert_eq!(adapter.segment_splitted(0),Some(false));
        assert_eq!(adapter.segment_splitted(1),Some(true));
        assert_eq!(adapter.segment_splitted(2),None);
    }
    #[test]
    #[ignore = "requires a published ASL host from npm run build:asl-host"]
    fn native_asl_controls_the_timer_with_saved_settings(){
        let mut run=livesplit_core::Run::new();
        run.set_game_name("Example");
        run.push_segment(livesplit_core::Segment::new("Finish"));
        let engine=Arc::new(Mutex::new(crate::Engine{
            timer:Timer::new(run).unwrap(),has_run:true,editing:false,reset_pending:false,
            path:None,session:Default::default(),shortcuts:Vec::new(),app_settings:Default::default(),
        }));
        let mut adapter=Adapter{
            engine:engine.clone(),game:"Example".into(),enabled:Arc::new(AtomicBool::new(false)),last_reset:None,
        };
        let executable=std::env::current_exe().unwrap();
        let process=executable.file_name().unwrap().to_str().unwrap();
        let marker=Box::new(1234i32);
        let address=std::ptr::from_ref(marker.as_ref()) as usize;
        let source=format!(r#"
            state("{process}") {{ }}
            startup {{
                settings.Add("start", false, "Start the timer");
                vars.splits = new Dictionary<int, bool> {{ {{ 0, true }} }};
                vars.canStart = (Func<bool>)(() => settings["start"]);
                timer.OnStart += (sender, args) => vars.started = true;
                vars.started = false;
            }}
            init {{ vars.pointer = new DeepPointer(new IntPtr({address}L)); }}
            start {{ return vars.canStart() && vars.pointer.Deref<int>(game) == 1234; }}
            split {{ return vars.started && vars.splits[timer.CurrentSplitIndex]; }}
            gameTime {{ return TimeSpan.FromSeconds(12); }}
        "#);
        let config=Config{
            game:"Example".into(),source:String::new(),filename:"script.asl".into(),enabled:true,
            values:BTreeMap::from([("start".into(),true)]),
        };
        let mut runtime=asl::Runtime::new(source.as_bytes(),&config,None).unwrap();
        assert!(runtime.settings()[0].value);
        assert_eq!(runtime.tick(&mut adapter).unwrap(),asl::Tick::Idle);
        assert_eq!(engine.lock().unwrap().timer.current_phase(),TimerPhase::NotRunning);
        adapter.enabled.store(true,Ordering::Release);
        assert_eq!(runtime.tick(&mut adapter).unwrap(),asl::Tick::Updated);
        assert_eq!(engine.lock().unwrap().timer.current_phase(),TimerPhase::Running);
        assert_eq!(runtime.tick(&mut adapter).unwrap(),asl::Tick::Updated);
        assert_eq!(engine.lock().unwrap().timer.current_phase(),TimerPhase::Ended);
        std::hint::black_box(marker);
    }
    #[test]fn variables_reach_the_timer_view(){
        let mut run=livesplit_core::Run::new();run.set_game_name("Example");run.push_segment(livesplit_core::Segment::new("Finish"));
        let engine=Arc::new(Mutex::new(crate::Engine{timer:Timer::new(run).unwrap(),has_run:true,editing:false,reset_pending:false,path:None,session:Default::default(),shortcuts:Vec::new(),app_settings:Default::default()}));
        let mut adapter=Adapter{engine:engine.clone(),game:"Example".into(),enabled:Arc::new(AtomicBool::new(true)),last_reset:None};
        adapter.set_variable("count","3");
        assert_eq!(crate::view(&engine.lock().unwrap()).custom_variables.get("count").map(String::as_str),Some("3"));
        adapter.set_variable("count","4");
        assert_eq!(crate::view(&engine.lock().unwrap()).custom_variables.get("count").map(String::as_str),Some("4"));
    }
    #[test]fn filenames_and_website(){
        assert!(safe_filename("script.wasm"));assert!(safe_filename("script-aabbcc.wasm"));assert!(!safe_filename("../script.wasm"));
        let entry=AutoSplitter{names:vec!["Example".into()],description:String::new(),kind:String::new(),script_type:String::new(),
            urls:vec!["https://github.com/a/b/releases/download/latest/test.wasm".into()],website:None};
        assert_eq!(website(&entry).as_deref(),Some("https://github.com/a/b"));
    }
}
