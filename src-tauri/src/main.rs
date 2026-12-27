mod native_ui;
mod splits_editor;
mod layout_editor;
mod timer_settings;
mod catalog;
mod catalog_ui;
mod autosplitter;
mod autosplitter_ui;
use livesplit_core::{Run, Segment, Timer, TimerPhase, TimingMethod, TimeSpan};
use serde::{Deserialize,Serialize};
use std::{path::PathBuf, sync::{Arc, Mutex}};
use tauri::{Manager, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

struct Engine {
    timer: Timer,
    has_run: bool,
    editing: bool,
    path: Option<PathBuf>,
    shortcuts: Vec<(Shortcut, String)>,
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
        graphs: Vec::new(),
        game: run.game_name().into(),
        category: run.category_name().into(),
        metadata: serde_json::json!({
            "region":run.metadata().region_name(),
            "platform":run.metadata().platform_name(),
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
fn act(timer: &mut Timer, action: &str) -> Result<(), String> {
    match action {
        "split" => timer.split_or_start(),
        "reset" => timer.reset(true),
        "discard" => timer.reset(false),
        "undo" => timer.undo_split(),
        "skip" => timer.skip_split(),
        "pause" => timer.toggle_pause(),
        "RealTime" => timer.set_current_timing_method(TimingMethod::RealTime),
        "GameTime" => timer.set_current_timing_method(TimingMethod::GameTime),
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
    act(&mut e.timer, &name)?;
    Ok(view(&e))
}
#[tauri::command]
fn compare(engine: State<'_, Shared>, name: String) -> Result<View, String> {
    let mut e = engine.lock().map_err(|e| e.to_string())?;
    e.timer.set_current_comparison(name.as_str()).map_err(|_| "Comparison not found".to_string())?;
    Ok(view(&e))
}
fn safe_to_replace(e: &Engine) -> Result<(), String> {
    if e.editing { return Err("The splits editor is already open.".into()); }
    if e.timer.current_phase() != TimerPhase::NotRunning {
        Err("Reset the current attempt before changing splits.".into())
    } else { Ok(()) }
}
#[tauri::command]
fn load_splits(engine: State<'_, Shared>, xml: String) -> Result<View, String> {
    let run = livesplit_core::run::parser::livesplit::parse(&xml).map_err(|e| format!("Invalid LSS: {e:?}"))?;
    let mut e = engine.lock().map_err(|e| e.to_string())?;
    safe_to_replace(&e)?;
    e.timer = Timer::new(run).map_err(|_| "A run must include at least one split".to_string())?;
    e.has_run = true;
    e.path = None;
    let result=view(&e);let game=e.timer.run().game_name().to_owned();drop(e);
    autosplitter::restore(engine.inner().clone(),game);
    Ok(result)
}
#[tauri::command]
async fn open_splits(engine: State<'_, Shared>) -> Result<Option<View>, String> {
    let Some(file) = rfd::AsyncFileDialog::new().add_filter("LiveSplit splits", &["lss"]).pick_file().await else { return Ok(None); };
    let path = file.path().to_path_buf();
    let xml = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let run = livesplit_core::run::parser::livesplit::parse(&xml).map_err(|e| format!("Invalid LSS: {e:?}"))?;
    let mut e = engine.lock().map_err(|e| e.to_string())?;
    safe_to_replace(&e)?;
    e.timer = Timer::new(run).map_err(|_| "A run must include at least one split".to_string())?;
    e.has_run = true;
    e.path = Some(path);
    let result=view(&e);let game=e.timer.run().game_name().to_owned();drop(e);
    autosplitter::restore(engine.inner().clone(),game);
    Ok(Some(result))
}
#[tauri::command]
async fn save_splits(engine: State<'_, Shared>, save_as: bool) -> Result<Option<View>, String> {
    let existing = engine.lock().map_err(|e| e.to_string())?.path.clone();
    let path = if !save_as && existing.is_some() { existing.unwrap() } else {
        let Some(file) = rfd::AsyncFileDialog::new().add_filter("LiveSplit splits", &["lss"]).set_file_name("splits.lss").save_file().await else { return Ok(None); };
        file.path().to_path_buf()
    };
    let mut e = engine.lock().map_err(|e| e.to_string())?;
    let mut xml = String::new();
    livesplit_core::run::saver::livesplit::save_timer(&e.timer, &mut xml).map_err(|err| format!("{err:?}"))?;
    // Stage the write beside the target so a failed write doesn't truncate the splits.
    let mut tmp = path.clone(); tmp.set_extension(format!("lss.{}.tmp", std::process::id()));
    std::fs::write(&tmp, xml).map_err(|err| err.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|err| err.to_string())?;
    e.path = Some(path);
    e.timer.mark_as_unmodified();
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
fn new_run(engine: State<'_, Shared>, game: String, category: String, names: Vec<String>) -> Result<View, String> {
    if names.is_empty() || names.iter().any(|n| n.trim().is_empty()) { return Err("Every split needs a name.".into()); }
    let mut e = engine.lock().map_err(|e| e.to_string())?;
    safe_to_replace(&e)?;
    let mut run = Run::new();
    run.set_game_name(game); run.set_category_name(category);
    for name in names { run.push_segment(Segment::new(name)); }
    e.timer = Timer::new(run).map_err(|_| "Invalid run".to_string())?;
    e.has_run = true;
    e.path = None;let result=view(&e);let game=e.timer.run().game_name().to_owned();drop(e);
    autosplitter::restore(engine.inner().clone(),game);
    Ok(result)
}
#[tauri::command]
fn global_hotkeys(app: tauri::AppHandle, engine: State<'_, Shared>, enabled: bool) -> Result<String, String> {
    if is_wayland() {
        return if enabled { Err("Global hotkeys are not implemented for native Wayland yet. Use local shortcuts.".into()) } else { Ok("Local hotkeys".into()) };
    }
    let mut e = engine.lock().map_err(|e| e.to_string())?;
    let api = app.global_shortcut();
    api.unregister_all().map_err(|err| err.to_string())?;
    e.shortcuts.clear();
    if !enabled { return Ok("Local hotkeys".into()); }
    for (key, action) in [("F8", "split"), ("F9", "reset"), ("F10", "undo"), ("F11", "skip"), ("F7", "pause")] {
        let shortcut: Shortcut = key.parse().map_err(|err| format!("{err:?}"))?;
        if let Err(err) = api.register(shortcut.clone()) {
            let _ = api.unregister_all(); e.shortcuts.clear();
            return Err(format!("Couldn't register {key}: {err}"));
        }
        e.shortcuts.push((shortcut, action.into()));
    }
    Ok("Global hotkeys registered".into())
}
#[tauri::command]
async fn open_layout() -> Result<Option<String>, String> {
    let Some(file) = rfd::AsyncFileDialog::new().add_filter("Timer layouts", &["lsl", "json"]).pick_file().await else { return Ok(None); };
    if std::fs::metadata(file.path()).map_err(|e| e.to_string())?.len() > 8 * 1024 * 1024 {
        return Err("Layout file exceeds 8 MiB.".into());
    }
    let text = std::fs::read_to_string(file.path()).map_err(|e| e.to_string())?;
    let text = text.trim_start_matches('\u{feff}');
    if text.trim_start().starts_with('<') { layout_editor::import_lsl(text).map(Some) }
    else { Ok(Some(text.to_owned())) }
}
#[tauri::command]
async fn save_layout(json: String) -> Result<bool, String> {
    let Some(file) = rfd::AsyncFileDialog::new().add_filter("Timer layout", &["json"]).set_file_name("layout.json").save_file().await else { return Ok(false); };
    std::fs::write(file.path(), json).map_err(|e| e.to_string())?;
    Ok(true)
}
fn is_wayland() -> bool {
    std::env::var("XDG_SESSION_TYPE").unwrap_or_default().eq_ignore_ascii_case("wayland") || std::env::var_os("WAYLAND_DISPLAY").is_some()
}
fn main() {
    let mut run = Run::new();
    run.set_game_name("New Run");
    run.push_segment(Segment::new("Finish"));
    let engine = Arc::new(Mutex::new(Engine { timer: Timer::new(run).expect("valid initial run"), has_run: false, editing: false, path: None, shortcuts: Vec::new() }));
    let mut builder = tauri::Builder::default().manage(engine);
    if !is_wayland() {
        builder = builder.plugin(tauri_plugin_global_shortcut::Builder::new().with_handler(|app, shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                if let Ok(mut e) = app.state::<Shared>().lock() {
                    if e.editing { return; }
                    if let Some(name) = e.shortcuts.iter().find(|(s, _)| s == shortcut).map(|(_, name)| name.clone()) {
                        let _ = act(&mut e.timer, &name);
                    }
                }
            }
        }).build());
    }
    builder.setup(|app| { native_ui::install(app.handle())?; Ok(()) }).invoke_handler(tauri::generate_handler![catalog::speedrun_get, state, segment_icon, game_icon, action, compare, load_splits, open_splits, save_splits, edit_splits, new_run, global_hotkeys, open_layout, save_layout, native_ui::native_form, native_ui::native_menu_top, native_ui::native_popup_fallback, splits_editor::open_splits_editor, layout_editor::open_layout_editor, layout_editor::apply_layout_window, layout_editor::system_font])
        .run(tauri::generate_context!())
        .expect("error launching timer");
}

#[cfg(test)]
mod tests {
    use super::*;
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
        act(&mut timer, "reset").unwrap();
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
        let mut e=Engine{timer:Timer::new(run).unwrap(),has_run:true,editing:false,path:None,shortcuts:Vec::new()};
        assert_eq!(view(&e).finished_runs,0);
        assert_eq!(view(&e).extended_categories[0],"Any%");
        act(&mut e.timer,"split").unwrap();act(&mut e.timer,"split").unwrap();
        assert_eq!(view(&e).finished_runs,1);
        act(&mut e.timer,"reset").unwrap();assert_eq!(view(&e).finished_runs,1);
    }
    #[test]
    fn lss_roundtrip() {
        let run = livesplit_core::run::parser::livesplit::parse(include_str!("../../examples/demo.lss")).unwrap();
        assert_eq!(run.segments().len(), 3);
        let mut xml = String::new();
        livesplit_core::run::saver::livesplit::save_run(&run, &mut xml).unwrap();
        let roundtrip = livesplit_core::run::parser::livesplit::parse(&xml).unwrap();
        assert_eq!(roundtrip.game_name(), run.game_name());
        assert_eq!(roundtrip.segments().len(), 3);
    }
}
