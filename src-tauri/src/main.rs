mod native_ui;
mod app_settings;
mod splits_editor;
mod layout_editor;
mod timer_settings;
mod catalog;
mod catalog_ui;
mod autosplitter;
mod autosplitter_ui;
mod memory_access;
mod recent_splits;
use recent_splits::HistoryKind;
use livesplit_core::{Run, Segment, Timer, TimerPhase, TimingMethod, TimeSpan};
use serde::{Deserialize,Serialize};
use std::{path::PathBuf, sync::{Arc, Mutex}};
use tauri::{Emitter, Manager, State};
use tauri_plugin_global_shortcut::{Shortcut, ShortcutState};

struct Engine {
    timer: Timer,
    has_run: bool,
    editing: bool,
    reset_pending: bool,
    path: Option<PathBuf>,
    session: recent_splits::Session,
    shortcuts: Vec<(Shortcut, String)>,
    app_settings: app_settings::RuntimeSettings,
}
impl Engine {
    fn replace_timer(&mut self, mut timer: Timer) {
        timer.set_current_timing_method(self.timer.current_timing_method());
        self.timer = timer;
    }

    fn splits_have_unsaved_changes(&self) -> bool {
        self.has_run && (self.path.is_none()
            || self.timer.run().has_been_modified()
            || self.timer.current_phase() != TimerPhase::NotRunning)
    }
}
type Shared = Arc<Mutex<Engine>>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Row {
    name: String,
    target: Option<f64>,
    actual: Option<f64>,
    best: Option<f64>,
    icon_id: Option<usize>,
    times: RowTimes,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RowTimes { real_time: RowMethod, game_time: RowMethod }
#[derive(Serialize)]
struct RowMethod { actual: Option<f64>, best: Option<f64>, comparisons: std::collections::BTreeMap<String, RowComparison> }
#[derive(Serialize)]
struct RowComparison { split: Option<f64>, segment: Option<f64> }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TimerDetail {
    time: Option<f64>,
    segment_time: Option<f64>,
    pace: &'static str,
    comparisons: std::collections::BTreeMap<String,Option<f64>>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TimerDetails {
    real_time: TimerDetail,
    game_time: TimerDetail,
    segment_name: String,
    segment_icon_id: Option<usize>,
    segment_index: usize,
}
#[derive(Clone,Deserialize,Serialize)]
#[serde(rename_all = "camelCase")]
struct GraphRequest {
    comparison: String,
    live_graph: bool,
    flip_graph: bool,
    show_best_segments: bool,
}
#[derive(Serialize)]
struct GraphFrame {
    settings: GraphRequest,
    state: livesplit_core::component::graph::State,
}
fn graph_frames(timer:&Timer,requests:Vec<GraphRequest>)->Vec<GraphFrame>{
    use livesplit_core::{component::graph,GeneralLayoutSettings};
    let snapshot=timer.snapshot();
    let layout=GeneralLayoutSettings::default();
    requests.into_iter().take(128).map(|settings|{
        let component=graph::Component::with_settings(graph::Settings{
            comparison_override:if settings.comparison=="current"||settings.comparison.len()>200{None}else{Some(settings.comparison.clone())},
            live_graph:settings.live_graph,
            flip_graph:settings.flip_graph,
            show_best_segments:settings.show_best_segments,
            ..Default::default()
        });
        let state=component.state(&snapshot,&layout);
        GraphFrame{settings,state}
    }).collect()
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct View {
    has_run: bool,
    reset_pending: bool,
    graphs: Vec<GraphFrame>,
    game: String,
    category: String,
    metadata: serde_json::Value,
    attempts: u32,
    finished_runs: usize,
    total_playtime: f64,
    game_icon_id: Option<usize>,
    extended_categories: [String;8],
    time: Option<f64>,
    timer_details: TimerDetails,
    index: Option<usize>,
    phase: String,
    method: String,
    comparison: String,
    comparisons: Vec<String>,
    active_comparisons: Vec<String>,
    simple_sum: bool,
    global_hotkeys: bool,
    comparison_labels: std::collections::BTreeMap<String,String>,
    custom_variables: std::collections::BTreeMap<String,String>,
    rows: Vec<Row>,
    path: Option<String>,
}
fn seconds(t: Option<TimeSpan>) -> Option<f64> { t.map(|v| v.total_seconds()) }
// Use livesplit-core's Timer component semantics rather than the last
// completed split delta. Both timing methods are evaluated independently.
fn timer_pace(snapshot:&livesplit_core::timing::Snapshot<'_>,method:TimingMethod)->&'static str{
    use livesplit_core::{component::timer, settings::SemanticColor, GeneralLayoutSettings};
    if snapshot.current_time()[method].is_none(){return "neutral";}
    let component=timer::Component::with_settings(timer::Settings{
        timing_method:Some(method), ..Default::default()
    });
    match component.state(snapshot,&GeneralLayoutSettings::default()).semantic_color {
        SemanticColor::AheadGainingTime=>"ahead",
        SemanticColor::AheadLosingTime=>"aheadLosing",
        SemanticColor::BehindGainingTime=>"behindGaining",
        SemanticColor::BehindLosingTime=>"behind",
        SemanticColor::PersonalBest=>"personalBest",
        SemanticColor::BestSegment=>"bestSegment",
        SemanticColor::Paused=>"paused",
        _=>"neutral",
    }
}
fn view(engine: &Engine) -> View {
    let t = &engine.timer;
    let snap = t.snapshot();
    let run = t.run();
    let m = t.current_timing_method();
    let comparison = t.current_comparison();
    let index=t.current_split_index().unwrap_or(0).min(run.segments().len().saturating_sub(1));
    let names:Vec<String>=run.comparisons().map(|s|s.to_string()).collect();
    let detail=|method:TimingMethod|{
        use livesplit_core::analysis::state_helper::{live_segment_time,comparison_single_segment_time};
        let time=seconds(snap.current_time()[method]);
        let segment_time=if t.current_phase()==TimerPhase::NotRunning {time} else {seconds(live_segment_time(&snap,index,method))};
        let pace=timer_pace(&snap,method);
        let comparisons=names.iter().map(|name|(name.clone(),seconds(comparison_single_segment_time(run,index,name,method)))).collect();
        TimerDetail{time,segment_time,pace,comparisons}
    };
    let segment=&run.segments()[index];
    let timer_details=TimerDetails{
        real_time:detail(TimingMethod::RealTime),game_time:detail(TimingMethod::GameTime),
        segment_name:segment.name().into(),segment_icon_id:if segment.icon().is_empty(){None}else{Some(segment.icon().id())},segment_index:index
    };
    View {
        has_run: engine.has_run,
        reset_pending: engine.reset_pending,
        graphs: Vec::new(),
        game: run.game_name().into(),
        category: run.category_name().into(),
        metadata: serde_json::json!({
            "region":run.metadata().region_name(),
            "platform":run.metadata().platform_name(),
            "usesEmulator":run.metadata().uses_emulator(),
            "variables":run.metadata().speedrun_com_variables().map(|(name,value)|(name.to_string(),value.to_string())).collect::<std::collections::BTreeMap<String,String>>(),
        }),
        attempts: run.attempt_count(),
        total_playtime: livesplit_core::analysis::total_playtime::calculate(t).total_seconds(),
        finished_runs: run.attempt_history().iter().filter(|attempt|{
            let time=attempt.time();
            time.real_time.is_some()||time.game_time.is_some()
        }).count()+(t.current_phase()==TimerPhase::Ended) as usize,
        game_icon_id: if run.game_icon().is_empty(){None}else{Some(run.game_icon().id())},
        extended_categories: std::array::from_fn(|mask|run.extended_category_name(mask&1!=0,mask&2!=0,mask&4!=0).to_string()),
        time: seconds(snap.current_time()[m]),
        timer_details,
        index: t.current_split_index(),
        phase: format!("{:?}", t.current_phase()),
        method: if m == TimingMethod::RealTime { "RealTime".into() } else { "GameTime".into() },
        comparison: comparison.into(),
        comparison_labels:names.iter().map(|name|(name.clone(),livesplit_core::comparison::shorten(name).to_owned())).collect(),
        comparisons: names.clone(),
        active_comparisons: app_settings::active_comparisons(engine),
        simple_sum: engine.app_settings.prefs.simple_sum,
        global_hotkeys: engine.app_settings.global_active,
        custom_variables: run.metadata().custom_variables().into_iter().map(|(name, variable)|(name.to_string(),variable.value.clone())).collect(),
        rows: run.segments().iter().enumerate().map(|(i,s)| {
          let data=|method:TimingMethod| RowMethod {
            actual:seconds(s.split_time()[method]), best:seconds(s.best_segment_time()[method]),
            comparisons:names.iter().map(|name|(name.clone(),RowComparison {
              split:seconds(s.comparison_timing_method(name,method)),
              segment:seconds(livesplit_core::analysis::state_helper::comparison_single_segment_time(run,i,name,method)),
            })).collect(),
          };
          Row {
            name: s.name().into(),
            target: seconds(s.comparison_timing_method(comparison, m)),
            actual: seconds(s.split_time()[m]),
            best: seconds(s.best_segment_time()[m]),
            icon_id:if s.icon().is_empty(){None}else{Some(s.icon().id())},
            times:RowTimes{real_time:data(TimingMethod::RealTime),game_time:data(TimingMethod::GameTime)},
          }
        }).collect(),
        path: engine.path.as_ref().map(|p| p.to_string_lossy().into_owned()),
    }
}
// Simulate the commit on an isolated copy. The core itself decides which
// segment records and PBs qualify, including skipped splits and both clocks.
fn has_new_best_times(timer: &Timer) -> bool {
    if timer.current_phase() == TimerPhase::NotRunning { return false; }
    let committed = (*timer).clone().into_run(true);
    timer.run().segments().iter().zip(committed.segments()).any(|(old, new)| {
        [TimingMethod::RealTime, TimingMethod::GameTime].into_iter().any(|m| {
            let faster = |before: Option<TimeSpan>, after: Option<TimeSpan>| {
                after.is_some_and(|time| before.map_or(true, |previous| time < previous))
            };
            faster(old.best_segment_time()[m], new.best_segment_time()[m]) ||
                (timer.current_phase() == TimerPhase::Ended &&
                 faster(old.personal_best_split_time()[m], new.personal_best_split_time()[m]))
        })
    })
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ResetChoice { Yes, No, Cancel }

fn request_reset(e: &mut Engine) {
    if e.editing || e.reset_pending || e.timer.current_phase() == TimerPhase::NotRunning { return; }
    if e.has_run && e.app_settings.prefs.warn_reset && has_new_best_times(&e.timer) { e.reset_pending = true; }
    else { e.timer.reset(true); }
}
fn resolve_reset(e: &mut Engine, choice: ResetChoice) {
    if !e.reset_pending { return; }
    e.reset_pending = false;
    match choice {
        ResetChoice::Yes => e.timer.reset(true),
        ResetChoice::No => e.timer.reset(false),
        ResetChoice::Cancel => {}
    }
}
fn control(e: &mut Engine, name: &str) -> Result<(), String> {
    if e.reset_pending { return Ok(()); }
    match name {
        "reset"=>{request_reset(e);Ok(())},
        "previous_comparison"=>{app_settings::cycle_comparison(e,false);Ok(())},
        "next_comparison"=>{app_settings::cycle_comparison(e,true);Ok(())},
        "RealTime" | "GameTime" => {
            let mut session = e.session.clone();
            let method = if name == "GameTime" { TimingMethod::GameTime } else { TimingMethod::RealTime };
            session.timing_method = Some(method);
            session.save()?;
            e.session = session;
            e.timer.set_current_timing_method(method);
            Ok(())
        }
        _=>act(&mut e.timer,name)
    }
}
#[tauri::command]
async fn confirm_reset(app: tauri::AppHandle, engine: State<'_, Shared>) -> Result<Option<View>, String> {
    if !engine.lock().map_err(|e|e.to_string())?.reset_pending { return Ok(None); }
    // No engine lock is held while the GTK question is open.
    let choice = native_ui::reset_question(app).await;
    let mut e = engine.lock().map_err(|e|e.to_string())?;
    match choice {
        Ok(Some(choice)) => { resolve_reset(&mut e, choice); Ok(Some(view(&e))) }
        Ok(None) => Ok(None), // another native modal is open: retry on the next poll
        Err(err) => { resolve_reset(&mut e, ResetChoice::Cancel); Err(err) }
    }
}
fn act(timer: &mut Timer, action: &str) -> Result<(), String> {
    match action {
        "split" => timer.split_or_start(),
        "discard" => timer.reset(false),
        "undo" => timer.undo_split(),
        "skip" => timer.skip_split(),
        "pause" => timer.toggle_pause(),
        _ => return Err("Unknown command".into()),
    }
    Ok(())
}
// Fetch only when the active segment icon changes; avoid encoding icons in the 25 Hz state loop.
#[tauri::command]
fn segment_icon(engine: State<'_,Shared>,index:usize,id:usize)->Result<Option<String>,String>{
    let e=engine.lock().map_err(|e|e.to_string())?;
    let Some(segment)=e.timer.run().segments().get(index)else{return Ok(None);};
    let icon=segment.icon();
    if icon.is_empty()||icon.id()!=id{return Ok(None);}
    Ok(image_data_url(icon.data()))
}
fn image_data_url(data:&[u8])->Option<String>{
    let mime=if data.starts_with(b"\x89PNG\r\n\x1a\n"){"image/png"}
        else if data.starts_with(b"\xff\xd8"){"image/jpeg"}
        else if data.starts_with(b"GIF8"){"image/gif"}
        else if data.starts_with(b"BM"){"image/bmp"}
        else if data.starts_with(b"RIFF")&&data.get(8..12)==Some(&b"WEBP"[..]){"image/webp"}
        else{return None;};
    Some(format!("data:{};base64,{}",mime,gtk::glib::base64_encode(data)))
}
#[tauri::command]
fn game_icon(engine:State<'_,Shared>,id:usize)->Result<Option<String>,String>{
    let e=engine.lock().map_err(|e|e.to_string())?;
    let icon=e.timer.run().game_icon();
    if icon.is_empty()||icon.id()!=id{return Ok(None);}
    Ok(image_data_url(icon.data()))
}
#[tauri::command]
fn state(engine: State<'_, Shared>,graphs:Option<Vec<GraphRequest>>) -> Result<View, String> {
    let engine=engine.lock().map_err(|e|e.to_string())?;
    let mut result=view(&engine);
    if engine.has_run{
        if let Some(requests)=graphs{if !requests.is_empty(){result.graphs=graph_frames(&engine.timer,requests);}}
    }
    Ok(result)
}
#[tauri::command]
fn action(engine: State<'_, Shared>, name: String) -> Result<View, String> {
    let mut e = engine.lock().map_err(|e| e.to_string())?;
    if e.editing { return Err("Close the splits editor before controlling the timer.".into()); }
    control(&mut e, &name)?;
    Ok(view(&e))
}
#[tauri::command]
fn compare(engine: State<'_, Shared>, name: String) -> Result<View, String> {
    let mut e = engine.lock().map_err(|e| e.to_string())?;
    if e.reset_pending { return Ok(view(&e)); }
    e.timer.set_current_comparison(name.as_str()).map_err(|_| "Comparison not found".to_string())?;
    Ok(view(&e))
}
fn safe_to_replace(e: &Engine) -> Result<(), String> {
    if e.editing { return Err("The splits editor is already open.".into()); }
    if e.timer.current_phase() != TimerPhase::NotRunning {
        Err("Reset the current attempt before changing splits.".into())
    } else { Ok(()) }
}
// Hold off hotkeys and auto splitters until the caller saves, cancels, or
// replaces the run. Keep the mutex free while the dialog is open.
struct SplitsSaveGuard<'a>(&'a Shared);

impl<'a> SplitsSaveGuard<'a> {
    fn begin(engine: &'a Shared, replacing: bool) -> Result<Self, String> {
        let mut e = engine.lock().map_err(|err| err.to_string())?;
        if replacing {
            safe_to_replace(&e)?;
        }
        if e.editing || e.app_settings.editing || e.reset_pending {
            return Err("Finish the open editor or confirmation first.".into());
        }
        e.editing = true;
        Ok(Self(engine))
    }

    async fn confirm(&self, app: tauri::AppHandle) -> Result<bool, String> {
        let dirty = {
            let e = self.0.lock().map_err(|err| err.to_string())?;
            e.splits_have_unsaved_changes()
        };
        if !dirty { return Ok(true); }
        match native_ui::save_splits_question(app).await? {
            Some(ResetChoice::Yes) => Ok(save_current_splits(self.0, false).await?.is_some()),
            Some(ResetChoice::No) => Ok(true),
            _ => Ok(false),
        }
    }
}

impl Drop for SplitsSaveGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut e) = self.0.lock() {
            e.editing = false;
        }
    }
}

#[tauri::command]
async fn confirm_quit(app: tauri::AppHandle, engine: State<'_, Shared>) -> Result<bool, String> {
    let guard = SplitsSaveGuard::begin(engine.inner(), false)?;
    guard.confirm(app).await
}

#[tauri::command]
fn quit(app: tauri::AppHandle) {
    app.exit(0);
}

#[tauri::command]
async fn load_splits(app: tauri::AppHandle, engine: State<'_, Shared>, xml: String) -> Result<Option<View>, String> {
    let run = livesplit_core::run::parser::livesplit::parse(&xml).map_err(|err| format!("Invalid LSS: {err:?}"))?;
    let timer = Timer::new(run).map_err(|_| "A run must include at least one split".to_string())?;
    replace_splits(app, engine.inner(), timer, None).await
}

#[tauri::command]
async fn open_splits(app: tauri::AppHandle, engine: State<'_, Shared>, recent_path: Option<PathBuf>) -> Result<Option<View>, String> {
    let path = if let Some(path) = recent_path {
        if !engine.lock().map_err(|err| err.to_string())?.session.history(HistoryKind::Splits).contains(&path) {
            return Err("This file is no longer in the splits history.".into());
        }
        path
    } else {
        let Some(file) = rfd::AsyncFileDialog::new().add_filter("LiveSplit splits", &["lss"]).pick_file().await else { return Ok(None); };
        file.path().to_path_buf()
    };
    let timer = timer_from_file(&path).map_err(|err| format!("Could not open {}: {err}", path.display()))?;
    replace_splits(app, engine.inner(), timer, Some(path)).await
}

async fn replace_splits(app: tauri::AppHandle, engine: &Shared, timer: Timer, path: Option<PathBuf>) -> Result<Option<View>, String> {
    let guard = SplitsSaveGuard::begin(engine, true)?;
    if !guard.confirm(app).await? { return Ok(None); }
    let (result, game) = {
        let mut e = engine.lock().map_err(|err| err.to_string())?;
        // Saving before reopening the same file may have updated it on disk.
        let timer = match path.as_ref() {
            Some(path) if e.path.as_ref() == Some(path) => timer_from_file(path)
                .map_err(|err| format!("Could not reopen {}: {err}", path.display()))?,
            _ => timer,
        };
        e.replace_timer(timer);
        e.has_run = true;
        if let Some(path) = &path {
            e.session.add_to_history(HistoryKind::Splits, path);
        }
        e.session.remember(path.as_deref());
        e.path = path;
        (view(&e), e.timer.run().game_name().to_owned())
    };
    drop(guard);
    autosplitter::restore(engine.clone(), game);
    Ok(Some(result))
}

#[tauri::command]
async fn edit_file_history(app: tauri::AppHandle, engine: State<'_, Shared>, kind: HistoryKind) -> Result<(), String> {
    let history = engine.lock().map_err(|err| err.to_string())?.session.history(kind).to_vec();
    let Some(removed) = native_ui::edit_file_history(app, kind, history).await? else { return Ok(()); };
    let mut e = engine.lock().map_err(|err| err.to_string())?;
    let mut session = e.session.clone();
    if session.remove_from_history(kind, &removed) {
        session.save()?;
        e.session = session;
    }
    Ok(())
}
#[tauri::command]
async fn save_splits(engine: State<'_, Shared>, save_as: bool) -> Result<Option<View>, String> {
    save_current_splits(engine.inner(),save_as).await
}
async fn save_current_splits(engine:&Shared,save_as:bool)->Result<Option<View>,String>{
    let existing = engine.lock().map_err(|e| e.to_string())?.path.clone();
    let path = if !save_as && existing.is_some() { existing.unwrap() } else {
        let Some(file) = rfd::AsyncFileDialog::new().add_filter("LiveSplit splits", &["lss"]).set_file_name("splits.lss").save_file().await else { return Ok(None); };
        file.path().to_path_buf()
    };
    let mut e = engine.lock().map_err(|e| e.to_string())?;
    if e.reset_pending { return Err("Answer the Update Times question first.".into()); }
    let mut xml = String::new();
    livesplit_core::run::saver::livesplit::save_timer(&e.timer, &mut xml).map_err(|err| format!("{err:?}"))?;
    write_saved_file(&path, xml.as_bytes())?;
    e.session.remember(Some(&path));
    e.path = Some(path);
    e.timer.mark_as_unmodified();
    Ok(Some(view(&e)))
}
// A livesplit-core timer always needs at least one internal segment.
// has_run=false keeps this placeholder out of the user's compact layout.
fn empty_timer()->Timer{
    let mut run=Run::new();run.push_segment(Segment::new("Finish"));
    Timer::new(run).expect("valid empty timer")
}
fn clear_loaded_run(e:&mut Engine){
    e.replace_timer(empty_timer());e.has_run=false;e.path=None;e.reset_pending=false;
}
#[tauri::command]
async fn close_splits(app: tauri::AppHandle, engine: State<'_, Shared>) -> Result<Option<View>, String> {
    let guard = SplitsSaveGuard::begin(engine.inner(), true)?;
    if !guard.confirm(app).await? { return Ok(None); }
    let mut e = engine.lock().map_err(|err| err.to_string())?;
    if !e.has_run { return Ok(None); }
    clear_loaded_run(&mut e);
    e.session.remember(None);
    autosplitter::unload();
    Ok(Some(view(&e)))
}
#[tauri::command]
fn edit_splits(engine: State<'_, Shared>, game: String, category: String, names: Vec<String>) -> Result<View, String> {
    if names.is_empty() || names.iter().any(|n| n.trim().is_empty()) { return Err("Every split needs a name.".into()); }
    let mut e = engine.lock().map_err(|e| e.to_string())?;
    safe_to_replace(&e)?;
    let mut run = e.timer.run().clone();
    // Preserve segment history when editing names only. Structural changes are
    // deliberately made through New Run until the core Run Editor is integrated.
    if run.segments().len() != names.len() { return Err("To replace the route, enable Replace route in Edit Splits. Save existing splits first.".into()); }
    run.set_game_name(game);
    run.set_category_name(category);
    for (s, name) in run.segments_mut().iter_mut().zip(names) { s.set_name(name); }
    e.timer.set_run(run).map_err(|_| "Invalid run".to_string())?;
    e.has_run = true;
    let result=view(&e);let game=e.timer.run().game_name().to_owned();drop(e);
    autosplitter::restore(engine.inner().clone(),game);
    Ok(result)
}
#[tauri::command]
async fn new_run(app: tauri::AppHandle, engine: State<'_, Shared>, game: String, category: String, names: Vec<String>) -> Result<Option<View>, String> {
    if names.is_empty() || names.iter().any(|n| n.trim().is_empty()) { return Err("Every split needs a name.".into()); }
    let mut run = Run::new();
    run.set_game_name(game);
    run.set_category_name(category);
    for name in names { run.push_segment(Segment::new(name)); }
    let timer = Timer::new(run).map_err(|_| "Invalid run".to_string())?;
    replace_splits(app, engine.inner(), timer, None).await
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenedLayout {
    json: String,
    save_path: Option<PathBuf>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SavedLayout {
    save_path: Option<PathBuf>,
}

#[tauri::command]
async fn open_layout(engine: State<'_, Shared>, recent_path: Option<PathBuf>) -> Result<Option<OpenedLayout>, String> {
    let path = if let Some(path) = recent_path {
        if !engine.lock().map_err(|err| err.to_string())?.session.history(HistoryKind::Layouts).contains(&path) {
            return Err("This file is no longer in the layout history.".into());
        }
        path
    } else {
        let Some(file) = rfd::AsyncFileDialog::new().add_filter("Timer layouts", &["lnxl", "lsl", "json"]).pick_file().await else { return Ok(None); };
        file.path().to_path_buf()
    };
    let layout = read_layout(&path).map_err(|err| format!("Could not open {}: {err}", path.display()))?;
    let mut e = engine.lock().map_err(|err| err.to_string())?;
    e.session.add_to_history(HistoryKind::Layouts, &path);
    e.session.layout_path = layout.save_path.clone();
    if let Err(err) = e.session.save() {
        eprintln!("Could not remember layout: {err}");
    }
    Ok(Some(layout))
}

fn read_layout(path: &std::path::Path) -> Result<OpenedLayout, String> {
    if std::fs::metadata(path).map_err(|err| err.to_string())?.len() > 8 * 1024 * 1024 {
        return Err("Layout file exceeds 8 MiB.".into());
    }
    let text = std::fs::read_to_string(path).map_err(|err| err.to_string())?;
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    if text.trim_start().starts_with('<') {
        return Ok(OpenedLayout { json: layout_editor::import_lsl(text)?, save_path: None });
    }
    serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(text)
        .map_err(|err| format!("Invalid layout: {err}"))?;
    let compatible = path.extension().and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("lnxl") || ext.eq_ignore_ascii_case("json"));
    let save_path = (compatible && path.to_str().is_some()).then(|| path.to_path_buf());
    Ok(OpenedLayout { json: text.to_owned(), save_path })
}

#[tauri::command]
async fn save_layout(engine: State<'_, Shared>, json: String, expected_path: Option<PathBuf>, save_as: bool) -> Result<Option<SavedLayout>, String> {
    let current = engine.lock().map_err(|err| err.to_string())?.session.layout_path.clone();
    // Reuse the path only when it belongs to the layout still shown in the webview.
    let direct = !save_as && expected_path.is_some() && expected_path == current;
    let path = match expected_path {
        Some(path) if direct => path,
        _ => {
            let Some(file) = rfd::AsyncFileDialog::new().add_filter("LnxSplit layout", &["lnxl"]).set_file_name("layout.lnxl").save_file().await else { return Ok(None); };
            let mut path = file.path().to_path_buf();
            if !path.extension().and_then(|ext| ext.to_str()).is_some_and(|ext| ext.eq_ignore_ascii_case("lnxl")) {
                let mut name = path.into_os_string();
                name.push(".lnxl");
                path = PathBuf::from(name);
                // The chooser has not confirmed overwriting this adjusted filename.
                if path.exists() { return Err("Select the existing .lnxl file explicitly to overwrite it.".into()); }
            }
            path
        }
    };
    let mut e = engine.lock().map_err(|err| err.to_string())?;
    if direct && e.session.layout_path.as_ref() != Some(&path) {
        return Err("The active layout changed before it could be saved.".into());
    }
    write_saved_file(&path, json.as_bytes()).map_err(|err| format!("Could not save {}: {err}", path.display()))?;
    let save_path = path.to_str().map(PathBuf::from);
    e.session.layout_path = save_path.clone();
    if let Err(err) = e.session.save() {
        eprintln!("Could not remember layout path: {err}");
    }
    Ok(Some(SavedLayout { save_path }))
}

fn write_saved_file(path: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    // Stage the document beside its target so a failed write leaves the old copy intact.
    let mut name = path.as_os_str().to_os_string();
    name.push(format!(".{}.tmp", std::process::id()));
    let temporary = PathBuf::from(name);
    let result = std::fs::write(&temporary, bytes).and_then(|()| std::fs::rename(&temporary, path));
    if result.is_err() {
        let _ = std::fs::remove_file(temporary);
    }
    result.map_err(|err| err.to_string())
}

fn timer_from_file(path:&std::path::Path)->Result<Timer,String>{
    let xml=std::fs::read_to_string(path).map_err(|e|e.to_string())?;
    let run=livesplit_core::run::parser::livesplit::parse(&xml).map_err(|e|format!("Invalid LSS: {e:?}"))?;
    let mut timer=Timer::new(run).map_err(|_|"A run must include at least one split".to_string())?;
    timer.mark_as_unmodified();
    Ok(timer)
}
fn main() {
    let mut prefs=app_settings::load();
    let launch=app_settings::prepare_backend(&mut prefs);
    let native_wayland=launch.native_wayland;
    let mut app_settings=app_settings::RuntimeSettings::new(prefs);
    app_settings.startup_warning=launch.warning.clone();
    let session = recent_splits::Session::load().unwrap_or_else(|err| {
        let text = app_settings.startup_warning.get_or_insert_with(String::new);
        if !text.is_empty() { text.push(' '); }
        text.push_str(&format!("Could not read last splits: {err}"));
        recent_splits::Session::default()
    });
    let (mut timer, path) = if let Some(path) = &session.last {
        match timer_from_file(path) {
            Ok(timer) => (timer, Some(path.clone())),
            Err(err) => {
                let warning = format!("Could not reopen last splits ({}): {err}", path.display());
                eprintln!("{warning}");
                let text = app_settings.startup_warning.get_or_insert_with(String::new);
                if !text.is_empty() { text.push(' '); }
                text.push_str(&warning);
                (empty_timer(), None)
            }
        }
    } else {
        (empty_timer(), None)
    };
    if let Some(method) = session.timing_method {
        timer.set_current_timing_method(method);
    }
    let game=path.as_ref().map(|_|timer.run().game_name().to_owned());
    let engine = Arc::new(Mutex::new(Engine { timer, has_run: path.is_some(), editing: false, reset_pending: false, path, session, shortcuts: Vec::new(), app_settings }));
    let startup_engine=engine.clone();
    let mut builder = tauri::Builder::default().manage(engine);
    if !native_wayland {
        builder = builder.plugin(tauri_plugin_global_shortcut::Builder::new().with_handler(|app, shortcut, event| {
            if event.state() == ShortcutState::Pressed { app_settings::global_press(app,shortcut); }
        }).build());
    }
    builder.on_window_event(|window, event| {
        if window.label() == "main" {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.emit("request-quit", ());
            }
        }
    }).setup(move |app| {
        if let Ok(path)=app.path().resource_dir(){autosplitter::set_resource_dir(path);}
        // Select the native visual before creating GTK / WebKit surfaces.
        // Changing CSS opacity after creation cannot fix an ARGB X11 window.
        let wayland=app_settings::actual_wayland();
        let mut config=app.config().app.windows.iter().find(|w|w.label=="main")
            .expect("main window config").clone();
        config.transparent=wayland;
        config.background_color=Some(tauri::window::Color(0,0,0,if wayland{0}else{255}));
        let window=tauri::WebviewWindowBuilder::from_config(app,&config)?;
        let window=if wayland{window}else{
            window.initialization_script("window.__LNXSPLIT_OPAQUE_WINDOW__ = true;")
        };
        window.build()?;
        native_ui::install(app.handle())?;
        if let Some(game)=game.clone(){autosplitter::restore(startup_engine.clone(),game);}
        Ok(())
    }).invoke_handler(tauri::generate_handler![catalog::speedrun_get, state, segment_icon, game_icon, action, confirm_reset, confirm_quit, quit, compare, load_splits, open_splits, edit_file_history, save_splits, close_splits, edit_splits, new_run, app_settings::settings_init, app_settings::open_app_settings, app_settings::local_hotkey, native_ui::set_timer_size, open_layout, save_layout, native_ui::save_layout_question, native_ui::native_form, native_ui::native_popup_fallback, splits_editor::open_splits_editor, layout_editor::open_layout_editor, layout_editor::system_font])
        .build(tauri::generate_context!())
        .expect("error launching timer")
        .run(move |_,event|{if matches!(event,tauri::RunEvent::Exit){launch.finish();}});
}

#[cfg(test)]
mod tests {
    use super::*;
    // Parser fixture is test-only, not shipped as a sample run.
    const TEST_LSS: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<Run version="1.7.0">
  <GameIcon />
  <GameName>Example Speedrun</GameName>
  <CategoryName>Any%</CategoryName>
  <LayoutPath />
  <Metadata><Run id="" /><Platform usesEmulator="False" /><Region /><Variables /></Metadata>
  <Offset>00:00:00</Offset>
  <AttemptCount>0</AttemptCount>
  <AttemptHistory />
  <Segments>
    <Segment><Name>Start</Name><Icon /><SplitTimes><SplitTime name="Personal Best"><RealTime>00:00:12.0000000</RealTime></SplitTime></SplitTimes><BestSegmentTime><RealTime>00:00:11.0000000</RealTime></BestSegmentTime><SegmentHistory /></Segment>
    <Segment><Name>Middle</Name><Icon /><SplitTimes><SplitTime name="Personal Best"><RealTime>00:00:25.0000000</RealTime></SplitTime></SplitTimes><BestSegmentTime><RealTime>00:00:12.0000000</RealTime></BestSegmentTime><SegmentHistory /></Segment>
    <Segment><Name>Finish</Name><Icon /><SplitTimes><SplitTime name="Personal Best"><RealTime>00:00:40.0000000</RealTime></SplitTime></SplitTimes><BestSegmentTime><RealTime>00:00:14.0000000</RealTime></BestSegmentTime><SegmentHistory /></Segment>
  </Segments>
  <AutoSplitterSettings />
</Run>"#;
    #[test]
    fn restores_saved_split_file_without_starting_attempt(){
        let dir=std::env::temp_dir().join(format!("lnxsplit-restore-test-{}",std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let path=dir.join("run.lss");
        std::fs::write(&path,TEST_LSS).unwrap();
        let timer=timer_from_file(&path).unwrap();
        assert_eq!(timer.current_phase(),TimerPhase::NotRunning);
        assert!(!timer.run().segments().is_empty());
        assert!(!timer.run().has_been_modified());
        assert!(timer_from_file(&path.with_extension("missing")).is_err());
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }
    #[test]
    fn opened_layout_keeps_a_save_path_only_for_native_json() {
        let dir = std::env::temp_dir().join(format!("lnxsplit-layout-path-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let native = dir.join("Custom Layout.lnxl");
        std::fs::write(&native, "{}").unwrap();
        assert_eq!(read_layout(&native).unwrap().save_path, Some(native.clone()));

        let json = dir.join("Other Layout.json");
        std::fs::write(&json, "{}").unwrap();
        assert_eq!(read_layout(&json).unwrap().save_path, Some(json));

        // Imported XML must never be replaced by native JSON, even if renamed.
        std::fs::write(&native, "<Layout><Components><Component><Path/></Component></Components></Layout>").unwrap();
        assert!(read_layout(&native).unwrap().save_path.is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn split_save_guard_distinguishes_saved_splits_and_releases_the_timer() {
        let engine = Arc::new(Mutex::new(Engine {
            timer: empty_timer(),
            has_run: false,
            editing: false,
            reset_pending: false,
            path: None,
            session: Default::default(),
            shortcuts: Vec::new(),
            app_settings: Default::default(),
        }));
        {
            let mut e = engine.lock().unwrap();
            assert!(!e.splits_have_unsaved_changes());
            e.has_run = true;
            assert!(e.splits_have_unsaved_changes());
            e.path = Some(PathBuf::from("splits.lss"));
            e.timer.mark_as_unmodified();
            assert!(!e.splits_have_unsaved_changes());
            e.timer.split_or_start();
            assert!(e.splits_have_unsaved_changes());
        }
        assert!(SplitsSaveGuard::begin(&engine, true).is_err());
        let guard = SplitsSaveGuard::begin(&engine, false).unwrap();
        assert!(engine.lock().unwrap().editing);
        assert!(SplitsSaveGuard::begin(&engine, false).is_err());
        drop(guard);
        assert!(!engine.lock().unwrap().editing);
    }

    #[test]
    fn changing_routes_preserves_the_selected_timing_method() {
        let mut engine = Engine {
            timer: empty_timer(),
            has_run: false,
            editing: false,
            reset_pending: false,
            path: None,
            session: Default::default(),
            shortcuts: Vec::new(),
            app_settings: Default::default(),
        };
        engine.timer.set_current_timing_method(TimingMethod::GameTime);
        let run = livesplit_core::run::parser::livesplit::parse(TEST_LSS).unwrap();
        engine.replace_timer(Timer::new(run).unwrap());
        assert_eq!(engine.timer.current_timing_method(), TimingMethod::GameTime);
        clear_loaded_run(&mut engine);
        assert_eq!(engine.timer.current_timing_method(), TimingMethod::GameTime);
    }

    #[test]
    fn graph_frames_use_core_state_for_each_requested_comparison(){
        let mut run=Run::new();run.push_segment(Segment::new("Finish"));
        let timer=Timer::new(run).unwrap();
        let request=|flip_graph|GraphRequest{comparison:"current".into(),live_graph:true,flip_graph,show_best_segments:false};
        let frames=graph_frames(&timer,vec![request(false),request(true)]);
        assert_eq!(frames.len(),2);
        assert!(!frames[0].state.is_flipped);
        assert!(frames[1].state.is_flipped);
        assert!(!frames[0].state.points.is_empty());
        let serialized=serde_json::to_value(&frames).unwrap();
        assert_eq!(serialized[0]["settings"]["liveGraph"],true);
        assert!(serialized[0]["state"]["points"].is_array());
    }
    #[test]
    fn timer_advances_and_resets() {
        let mut run = Run::new();
        run.push_segment(Segment::new("A"));
        run.push_segment(Segment::new("B"));
        let mut timer = Timer::new(run).unwrap();
        act(&mut timer, "split").unwrap();
        assert_eq!(timer.current_split_index(), Some(0));
        act(&mut timer, "split").unwrap();
        assert_eq!(timer.current_split_index(), Some(1));
        act(&mut timer, "undo").unwrap();
        assert_eq!(timer.current_split_index(), Some(0));
        timer.reset(true);
        assert_eq!(timer.current_phase(), TimerPhase::NotRunning);
    }
    #[test]
    fn timer_pace_changes_during_first_segment_without_splitting() {
        let mut segment=Segment::new("Finish");
        let mut pb=livesplit_core::Time::new();
        pb.game_time=Some(TimeSpan::from_seconds(10.0));
        segment.set_personal_best_split_time(pb);
        let mut run=Run::new();run.push_segment(segment);
        let mut t=Timer::new(run).unwrap();
        act(&mut t,"split").unwrap();
        t.initialize_game_time();t.pause_game_time();
        t.set_game_time(TimeSpan::from_seconds(7.0));
        assert_eq!(timer_pace(&t.snapshot(),TimingMethod::GameTime),"ahead");
        t.set_game_time(TimeSpan::from_seconds(11.0));
        assert_eq!(timer_pace(&t.snapshot(),TimingMethod::GameTime),"behind");
        assert_eq!(t.current_split_index(),Some(0));
    }
    #[test]
    fn title_view_counts_completed_runs_and_extended_categories(){
        let mut run=Run::new();run.set_game_name("Example");run.set_category_name("Any%");run.push_segment(Segment::new("Finish"));
        let mut e=Engine{timer:Timer::new(run).unwrap(),has_run:true,editing:false,reset_pending:false,path:None,session:Default::default(),shortcuts:Vec::new(),app_settings:Default::default()};
        assert_eq!(view(&e).finished_runs,0);
        assert_eq!(view(&e).extended_categories[0],"Any%");
        act(&mut e.timer,"split").unwrap();act(&mut e.timer,"split").unwrap();
        assert_eq!(view(&e).finished_runs,1);
        e.timer.reset(true);assert_eq!(view(&e).finished_runs,1);
    }
    #[test]
    fn reset_confirmation_preserves_records_until_the_answer() {
        let mut run=Run::new();
        run.push_segment(Segment::new("A"));
        run.push_segment(Segment::new("B"));
        let mut e=Engine{timer:Timer::new(run).unwrap(),has_run:true,editing:false,reset_pending:false,path:None,session:Default::default(),shortcuts:Vec::new(),app_settings:Default::default()};
        control(&mut e,"split").unwrap();
        e.timer.initialize_game_time();e.timer.pause_game_time();
        e.timer.set_game_time(TimeSpan::from_seconds(8.0));
        control(&mut e,"split").unwrap();
        control(&mut e,"reset").unwrap();
        assert!(e.reset_pending);
        assert!(e.timer.run().segments()[0].best_segment_time().game_time.is_none());
        control(&mut e,"split").unwrap();
        assert_eq!(e.timer.current_split_index(),Some(1));
        resolve_reset(&mut e,ResetChoice::Cancel);
        assert_eq!(e.timer.current_phase(),TimerPhase::Running);
        assert!(!e.reset_pending);
        control(&mut e,"reset").unwrap();
        resolve_reset(&mut e,ResetChoice::No);
        assert_eq!(e.timer.current_phase(),TimerPhase::NotRunning);
        assert!(e.timer.run().segments()[0].best_segment_time().game_time.is_none());
        control(&mut e,"split").unwrap();
        e.timer.initialize_game_time();e.timer.pause_game_time();
        e.timer.set_game_time(TimeSpan::from_seconds(7.0));
        control(&mut e,"split").unwrap();
        e.timer.set_game_time(TimeSpan::from_seconds(12.0));
        control(&mut e,"split").unwrap();
        control(&mut e,"reset").unwrap();
        assert!(e.reset_pending);
        resolve_reset(&mut e,ResetChoice::Yes);
        assert_eq!(e.timer.current_phase(),TimerPhase::NotRunning);
        assert_eq!(e.timer.run().segments()[0].best_segment_time().game_time,Some(TimeSpan::from_seconds(7.0)));
        assert_eq!(e.timer.run().segments()[1].personal_best_split_time().game_time,Some(TimeSpan::from_seconds(12.0)));
        control(&mut e,"split").unwrap();
        control(&mut e,"reset").unwrap();
        assert!(!e.reset_pending);
        assert_eq!(e.timer.current_phase(),TimerPhase::NotRunning);
    }
    #[test]
    fn lss_roundtrip() {
        let run = livesplit_core::run::parser::livesplit::parse(TEST_LSS).unwrap();
        assert_eq!(run.segments().len(), 3);
        let mut xml = String::new();
        livesplit_core::run::saver::livesplit::save_run(&run, &mut xml).unwrap();
        let roundtrip = livesplit_core::run::parser::livesplit::parse(&xml).unwrap();
        assert_eq!(roundtrip.game_name(), run.game_name());
        assert_eq!(roundtrip.segments().len(), 3);
    }
}
