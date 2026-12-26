mod native_ui;
mod splits_editor;
mod layout_editor;
mod catalog;
mod catalog_ui;
mod autosplitter;
mod autosplitter_ui;
use livesplit_core::{Run, Segment, Timer, TimerPhase, TimingMethod, TimeSpan};
use serde::Serialize;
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
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct View {
    has_run: bool,
    game: String,
    category: String,
    attempts: u32,
    time: Option<f64>,
    index: Option<usize>,
    phase: String,
    method: String,
    comparison: String,
    comparisons: Vec<String>,
    rows: Vec<Row>,
    path: Option<String>,
}
fn seconds(t: Option<TimeSpan>) -> Option<f64> { t.map(|v| v.total_seconds()) }
fn view(engine: &Engine) -> View {
    let t = &engine.timer;
    let snap = t.snapshot();
    let run = t.run();
    let m = t.current_timing_method();
    let comparison = t.current_comparison();
    View {
        has_run: engine.has_run,
        game: run.game_name().into(),
        category: run.category_name().into(),
        attempts: run.attempt_count(),
        time: seconds(snap.current_time()[m]),
        index: t.current_split_index(),
        phase: format!("{:?}", t.current_phase()),
        method: if m == TimingMethod::RealTime { "RealTime".into() } else { "GameTime".into() },
        comparison: comparison.into(),
        comparisons: run.comparisons().map(|s| s.to_string()).collect(),
        rows: run.segments().iter().map(|s| Row {
            name: s.name().into(),
            target: seconds(s.comparison_timing_method(comparison, m)),
            actual: seconds(s.split_time()[m]),
            best: seconds(s.best_segment_time()[m]),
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
#[tauri::command]
fn state(engine: State<'_, Shared>) -> Result<View, String> {
    Ok(view(&*engine.lock().map_err(|e| e.to_string())?))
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
    builder.setup(|app| { native_ui::install(app.handle())?; Ok(()) }).invoke_handler(tauri::generate_handler![state, action, compare, load_splits, open_splits, save_splits, edit_splits, new_run, global_hotkeys, open_layout, save_layout, native_ui::native_form, native_ui::native_menu_top, native_ui::native_popup_fallback, splits_editor::open_splits_editor, layout_editor::open_layout_editor])
        .run(tauri::generate_context!())
        .expect("error launching timer");
}

#[cfg(test)]
mod tests {
    use super::*;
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
