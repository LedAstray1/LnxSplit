mod host;
mod process;

use super::{Adapter, AsrTimer, Config, Setting};
use livesplit_core::{Time, Timer, TimerPhase, TimeSpan, TimingMethod};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::json;
use std::{borrow::Cow, collections::BTreeMap, time::Duration};

pub const MAX_BYTES: usize = 256 * 1024;
const ACTION_TIMEOUT: Duration = Duration::from_secs(2);
const INIT_TIMEOUT: Duration = Duration::from_secs(15);
const TICKS_PER_SECOND: f64 = 10_000_000.0;
type Result<T> = std::result::Result<T, String>;
type Sample = BTreeMap<String, Value>;

#[derive(Clone, Serialize)]
#[serde(untagged)]
enum Value {
    Null,
    Bool(bool),
    Signed(i64),
    Unsigned(u64),
    Float(#[serde(serialize_with = "serialize_float")] f64),
    Text(String),
    Bytes(Vec<u8>),
}

fn serialize_float<S: Serializer>(value: &f64, serializer: S) -> std::result::Result<S::Ok, S::Error> {
    // JSON numbers cannot represent these values. Keep them distinct from
    // missing fields so the ASL action still sees a float or double.
    if value.is_nan() {
        serializer.serialize_str("NaN")
    } else if *value == f64::INFINITY {
        serializer.serialize_str("Infinity")
    } else if *value == f64::NEG_INFINITY {
        serializer.serialize_str("-Infinity")
    } else {
        serializer.serialize_f64(*value)
    }
}

fn script_source(data: &[u8]) -> Result<Cow<'_, str>> {
    let utf16 = data.strip_prefix(&[0xff, 0xfe]).map(|text| (text, u16::from_le_bytes as fn([u8; 2]) -> u16))
        .or_else(|| data.strip_prefix(&[0xfe, 0xff]).map(|text| (text, u16::from_be_bytes as fn([u8; 2]) -> u16)));
    if let Some((text, read_unit)) = utf16 {
        if text.len() % 2 != 0 { return Err("Invalid UTF-16 ASL script.".into()); }
        let units = text.chunks_exact(2).map(|pair| read_unit([pair[0], pair[1]])).collect::<Vec<_>>();
        return String::from_utf16(&units).map(Cow::Owned).map_err(|_| "Invalid UTF-16 ASL script.".into());
    }
    let data = data.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(data);
    std::str::from_utf8(data).map(Cow::Borrowed).map_err(|_| "ASL scripts must be UTF-8 or UTF-16 with a byte order mark.".into())
}

#[derive(Clone, Copy)]
enum FieldType { Bool, Signed(usize), Unsigned(usize), Float, Double, Text(usize), Bytes(usize) }

impl FieldType {
    fn default_value(self) -> Value {
        match self {
            Self::Bool => Value::Bool(false),
            Self::Signed(_) => Value::Signed(0),
            Self::Unsigned(_) => Value::Unsigned(0),
            Self::Float | Self::Double => Value::Float(0.0),
            Self::Text(_) | Self::Bytes(_) => Value::Null,
        }
    }
}

impl<'de> Deserialize<'de> for FieldType {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> std::result::Result<Self, D::Error> {
        let name = String::deserialize(deserializer)?;
        Ok(match name.as_str() {
            "bool" => Self::Bool,
            "sbyte" => Self::Signed(1),
            "byte" => Self::Unsigned(1),
            "short" => Self::Signed(2),
            "ushort" => Self::Unsigned(2),
            "int" => Self::Signed(4),
            "uint" => Self::Unsigned(4),
            "long" => Self::Signed(8),
            "ulong" => Self::Unsigned(8),
            "float" => Self::Float,
            "double" => Self::Double,
            _ => {
                let (suffix, constructor) = name.strip_prefix("string").map(|size| (size, Self::Text as fn(usize) -> Self))
                    .or_else(|| name.strip_prefix("byte").map(|size| (size, Self::Bytes as fn(usize) -> Self)))
                    .ok_or_else(|| serde::de::Error::custom(format!("Unsupported ASL field type: {name}.")))?;
                let size = suffix.parse().ok()
                    .filter(|size| (1..=4096).contains(size))
                    .ok_or_else(|| serde::de::Error::custom(format!("Unsupported ASL field type: {name}.")))?;
                constructor(size)
            }
        })
    }
}

#[derive(Deserialize)]
struct Field {
    name: String,
    kind: FieldType,
    module: Option<String>,
    offsets: Vec<i64>,
}

#[derive(Deserialize)]
struct State {
    process: String,
    version: Option<String>,
    fields: Vec<Field>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Loaded {
    states: Vec<State>,
    settings: Vec<Setting>,
    refresh_rate: f64,
    notice: Option<String>,
    #[serde(default)]
    commands: Vec<TimerCommand>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TimerCommand {
    name: String,
    seconds: Option<f64>,
    ticks: Option<i64>,
    index: Option<usize>,
    previous_index: Option<usize>,
    timing_method: Option<String>,
    comparison: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ActionReply {
    version: String,
    refresh_rate: f64,
    notice: Option<String>,
    action_error: Option<String>,
    commands: Vec<TimerCommand>,
}

#[derive(PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct SplitTimeSnapshot {
    real_time: Option<f64>,
    game_time: Option<f64>,
}

impl From<Time> for SplitTimeSnapshot {
    fn from(time: Time) -> Self {
        Self {
            real_time: time.real_time.map(|value| value.total_seconds()),
            game_time: time.game_time.map(|value| value.total_seconds()),
        }
    }
}

#[derive(PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct SegmentSnapshot {
    name: String,
    split_time: SplitTimeSnapshot,
    personal_best_split_time: SplitTimeSnapshot,
    best_segment_time: SplitTimeSnapshot,
    comparisons: BTreeMap<String, SplitTimeSnapshot>,
}

#[derive(PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct RunSnapshot {
    count: usize,
    offset_ticks: i64,
    game_name: String,
    category_name: String,
    attempt_count: u32,
    segments: Vec<SegmentSnapshot>,
}

pub(super) struct TimerSnapshot {
    phase: TimerPhase,
    index: usize,
    timing_method: TimingMethod,
    real_time: Option<f64>,
    game_time: Option<f64>,
    loading_times: f64,
    game_time_initialized: bool,
    game_time_paused: bool,
    comparison: String,
    run: RunSnapshot,
}

impl TimerSnapshot {
    pub(super) fn capture(timer: &Timer) -> Self {
        let snapshot = timer.snapshot();
        let time = snapshot.current_time();
        let index = timer.current_split_index();
        let run = timer.run();
        let names = run.comparisons().filter(|name| *name != "Personal Best").collect::<Vec<_>>();
        Self {
            phase: timer.current_phase(),
            index: index.unwrap_or(0),
            timing_method: timer.current_timing_method(),
            real_time: time.real_time.map(|value| value.total_seconds()),
            game_time: time.game_time.map(|value| value.total_seconds()),
            loading_times: timer.loading_times().total_seconds(),
            game_time_initialized: timer.is_game_time_initialized(),
            game_time_paused: timer.is_game_time_paused(),
            comparison: timer.current_comparison().to_owned(),
            run: RunSnapshot {
                count: run.segments().len(),
                offset_ticks: (run.offset().total_seconds() * TICKS_PER_SECOND).round() as i64,
                game_name: run.game_name().to_owned(),
                category_name: run.category_name().to_owned(),
                attempt_count: run.attempt_count(),
                segments: run.segments().iter().map(|segment| SegmentSnapshot {
                    name: segment.name().to_owned(),
                    split_time: segment.split_time().into(),
                    personal_best_split_time: segment.personal_best_split_time().into(),
                    best_segment_time: segment.best_segment_time().into(),
                    comparisons: names.iter().map(|&name| (name.to_owned(), SplitTimeSnapshot {
                        real_time: segment.comparison_timing_method(name, TimingMethod::RealTime)
                            .map(|value| value.total_seconds()),
                        game_time: segment.comparison_timing_method(name, TimingMethod::GameTime)
                            .map(|value| value.total_seconds()),
                    })).collect(),
                }).collect(),
            },
        }
    }
    fn phase_name(&self) -> &'static str {
        match self.phase {
            TimerPhase::NotRunning => "NotRunning",
            TimerPhase::Running => "Running",
            TimerPhase::Paused => "Paused",
            TimerPhase::Ended => "Ended",
        }
    }
    fn wire(&self) -> serde_json::Value {
        self.wire_since(None)
    }
    fn wire_since(&self, previous: Option<&Self>) -> serde_json::Value {
        let run = previous.is_none_or(|previous| self.run != previous.run).then_some(&self.run);
        json!({
            "phase": self.phase_name(),
            "index": if self.phase == TimerPhase::NotRunning { -1 } else { self.index as i64 },
            "timingMethod": match self.timing_method { TimingMethod::RealTime => "RealTime", TimingMethod::GameTime => "GameTime" },
            "realTime": self.real_time, "gameTime": self.game_time, "loadingTimes": self.loading_times,
            "gameTimeInitialized": self.game_time_initialized, "gameTimePaused": self.game_time_paused,
            "comparison": self.comparison,
            "run": run,
        })
    }
}

struct Attached {
    process: process::Process,
    state: usize,
    last_sample: Option<Sample>,
}

fn set_run_offset(timer: &mut Timer, ticks: i64) {
    if timer.current_phase() != TimerPhase::NotRunning { return; }
    let seconds = ticks as f64 / TICKS_PER_SECOND;
    if seconds.abs() > 315_576_000.0 { return; }
    let offset = TimeSpan::from_seconds(seconds);
    if timer.run().offset() == offset { return; }
    if let Ok(mut editor) = livesplit_core::RunEditor::new(timer.run().clone()) {
        editor.set_offset(offset);
        let _ = timer.set_run(editor.close());
    }
}

fn set_split_index(timer: &mut Timer, expected: usize, requested: usize) {
    if !matches!(timer.current_phase(), TimerPhase::Running | TimerPhase::Paused)
        || timer.current_split_index() != Some(expected)
        || requested >= timer.run().segments().len() {
        return;
    }
    if requested >= expected {
        for _ in expected..requested { timer.skip_split(); }
    } else {
        for _ in requested..expected { timer.undo_split(); }
    }
}

pub(super) struct Runtime {
    host: host::Host,
    states: Vec<State>,
    settings: Vec<Setting>,
    startup_commands: Vec<TimerCommand>,
    attached: Option<Attached>,
    last_timer: Option<TimerSnapshot>,
    refresh_rate: f64,
    loading: bool,
    notice: Option<String>,
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Tick {
    Idle,
    Waiting(String),
    Updated,
}

impl Runtime {
    pub(super) fn new(data: &[u8], config: &Config, snapshot: Option<TimerSnapshot>) -> Result<Self> {
        if data.len() > MAX_BYTES { return Err("ASL script exceeds 256 KiB.".into()); }
        let source = script_source(data)?;
        let mut host = host::Host::new()?;
        let loaded: Loaded = host.request(json!({
            "command": "load", "source": source, "settings": config.values,
            "timer": snapshot.as_ref().map(TimerSnapshot::wire),
        }), Duration::from_secs(15))?;
        if loaded.states.len() > 128 || loaded.states.iter().any(|state|
            state.fields.len() > 256 || state.fields.iter().any(|field| field.offsets.is_empty() || field.offsets.len() > 64)
        ) {
            return Err("ASL state descriptors exceed supported limits.".into());
        }
        Ok(Self {
            host, states: loaded.states, settings: loaded.settings, attached: None, last_timer: None,
            startup_commands: loaded.commands,
            refresh_rate: loaded.refresh_rate, loading: false, notice: loaded.notice,
        })
    }

    pub(super) fn settings(&self) -> Vec<Setting> { self.settings.clone() }

    pub(super) fn notice(&self) -> Option<&str> { self.notice.as_deref() }

    pub(super) fn delay(&self) -> Duration {
        Duration::from_secs_f64(1.0 / self.refresh_rate.clamp(1.0, 300.0))
    }

    fn set_loading(&mut self, paused: bool, timer: &mut Adapter) {
        if paused {
            timer.pause_game_time();
        } else {
            timer.with_timer(|timer| {
                if !timer.is_game_time_initialized() { timer.initialize_game_time(); }
                timer.resume_game_time();
            });
        }
        self.loading = paused;
    }

    fn apply(&mut self, reply: ActionReply, timer: &mut Adapter) {
        self.refresh_rate = reply.refresh_rate;
        if reply.notice.is_some() { self.notice = reply.notice; }
        self.apply_commands(reply.commands, timer);
    }

    fn apply_commands(&mut self, commands: Vec<TimerCommand>, timer: &mut Adapter) {
        for command in commands {
            match command.name.as_str() {
                "start" => timer.start(),
                "split" => timer.split(),
                "skip_split" => timer.skip_split(),
                "undo_split" => timer.undo_split(),
                "reset" => timer.reset(),
                "discard_run" => timer.with_timer(|timer| { timer.reset(false); }),
                "pause" => timer.with_timer(|timer| {
                    if timer.current_phase() == TimerPhase::Running { timer.toggle_pause(); }
                }),
                "resume" => timer.with_timer(|timer| {
                    if timer.current_phase() == TimerPhase::Paused { timer.toggle_pause(); }
                }),
                "set_comparison" => {
                    if let Some(comparison) = command.comparison {
                        timer.with_timer(|timer| { let _ = timer.set_current_comparison(comparison.as_str()); });
                    }
                }
                "pause_game_time" => self.set_loading(true, timer),
                "resume_game_time" => self.set_loading(false, timer),
                "initialize_game_time" => timer.with_timer(|timer| {
                    if !timer.is_game_time_initialized() { timer.initialize_game_time(); }
                }),
                "deinitialize_game_time" => timer.with_timer(|timer| timer.deinitialize_game_time()),
                "set_run_offset" => {
                    if let Some(ticks) = command.ticks {
                        timer.with_timer(|timer| set_run_offset(timer, ticks));
                    }
                }
                "set_split_index" => {
                    if let (Some(expected), Some(index)) = (command.previous_index, command.index) {
                        timer.with_timer(|timer| set_split_index(timer, expected, index));
                    }
                }
                "set_timing_method" => {
                    let method = match command.timing_method.as_deref() {
                        Some("RealTime") => TimingMethod::RealTime,
                        Some("GameTime") => TimingMethod::GameTime,
                        _ => continue,
                    };
                    timer.with_timer(|timer| timer.set_current_timing_method(method));
                }
                "set_game_time" | "set_loading_times" => if let Some(seconds) = command.seconds
                    .filter(|value| value.is_finite() && value.abs() <= 315_576_000.0) {
                    timer.with_timer(|timer| {
                        let time = TimeSpan::from_seconds(seconds);
                        if command.name == "set_game_time" {
                            if !timer.is_game_time_initialized() { timer.initialize_game_time(); }
                            timer.set_game_time(time);
                        } else {
                            timer.set_loading_times(time);
                        }
                    });
                },
                _ => {}
            }
        }
    }

    fn detach(&mut self, snapshot: Option<&TimerSnapshot>, timer: &mut Adapter) -> Result<()> {
        if self.attached.take().is_some() {
            if self.loading { self.set_loading(false, timer); }
            let reply = self.host.request(json!({
                "command": "exit", "timer": snapshot.map(TimerSnapshot::wire),
            }), ACTION_TIMEOUT)?;
            self.apply(reply, timer);
        }
        Ok(())
    }

    pub(super) fn shutdown(&mut self, timer: &mut Adapter) -> Result<()> {
        let snapshot = self.last_timer.take();
        let detached = self.detach(snapshot.as_ref(), timer);
        let stopped = self.host.request::<serde_json::Value>(json!({"command":"shutdown"}), ACTION_TIMEOUT);
        detached.and(stopped.map(|_| ()))
    }

    pub(super) fn tick(&mut self, timer: &mut Adapter) -> Result<Tick> {
        if !self.startup_commands.is_empty() {
            if timer.read_timer(|_| ()).is_none() { return Ok(Tick::Idle); }
            let commands = std::mem::take(&mut self.startup_commands);
            self.apply_commands(commands, timer);
        }
        if self.states.is_empty() { return Ok(Tick::Updated); }
        let Some(snapshot) = timer.read_timer(TimerSnapshot::capture) else { return Ok(Tick::Idle); };

        if self.attached.as_ref().is_some_and(|attached| !attached.process.alive()) {
            self.detach(Some(&snapshot), timer)?;
            self.last_timer = None;
        }
        if self.attached.is_none() {
            let (process, index) = match process::find(&self.states) {
                Ok(Some(pair)) => pair,
                Ok(None) => return Ok(Tick::Waiting("Waiting for the ASL game process…".into())),
                Err(error) => return Ok(Tick::Waiting(format!("Could not read the ASL game process: {error}"))),
            };
            let name = &self.states[index].process;
            let default = self.states.iter().position(|state| state.process.eq_ignore_ascii_case(name)
                && state.version.is_none()).unwrap_or(index);
            let initial = process.sample(&self.states[default], None).unwrap_or_else(|_| {
                self.states[default].fields.iter().map(|field|
                    (field.name.clone(), field.kind.default_value())).collect()
            });
            let (modules, pointer_size) = process.module_info().unwrap_or_default();
            let wine_prefix = process.wine_prefix(&modules);
            let wine_prefix = wine_prefix.as_deref().and_then(std::path::Path::to_str);
            let reply: ActionReply = self.host.exchange(json!({
                "command": "init", "pid": process.pid(), "timer": snapshot.wire(),
                "state": default, "old": initial, "current": initial, "modules": modules,
                "pointerSize": if pointer_size == 4 { 4 } else { 8 },
                "winePrefix": wine_prefix,
            }), INIT_TIMEOUT, Some(&process))?;
            if let Some(error) = reply.action_error {
                return Ok(Tick::Waiting(error));
            }
            let state = self.states.iter().position(|state| state.process.eq_ignore_ascii_case(name)
                && state.version.as_deref() == Some(reply.version.as_str())).unwrap_or(default);
            self.apply(reply, timer);
            self.attached = Some(Attached { process, state, last_sample: None });
        }
        let attached = self.attached.as_mut().unwrap();
        let sample = match attached.process.sample(&self.states[attached.state], attached.last_sample.as_ref()) {
            Ok(sample) => sample,
            Err(error) => {
                attached.last_sample = None;
                return Ok(Tick::Waiting(format!("Waiting for ASL state: {error}")));
            }
        };

        let previous = self.last_timer.as_ref();
        let event = previous.and_then(|previous| {
            if previous.phase == TimerPhase::NotRunning && snapshot.phase == TimerPhase::Running {
                Some("onStart")
            } else if snapshot.phase == TimerPhase::NotRunning && previous.phase != TimerPhase::NotRunning {
                Some("onReset")
            } else if (snapshot.index > previous.index && timer.segment_splitted(snapshot.index - 1) == Some(true))
                || (previous.phase != TimerPhase::Ended && snapshot.phase == TimerPhase::Ended) {
                Some("onSplit")
            } else { None }
        });
        let reply: ActionReply = self.host.exchange(json!({
            "command": "tick", "timer": snapshot.wire_since(previous), "state": attached.state, "event": event,
            "previousPhase": previous.map(TimerSnapshot::phase_name),
            "old": attached.last_sample.as_ref().unwrap_or(&sample), "current": sample,
        }), ACTION_TIMEOUT, Some(&attached.process))?;
        self.last_timer = Some(snapshot);
        attached.last_sample = Some(sample);
        if let Some(error) = reply.action_error {
            return Ok(Tick::Waiting(error));
        }
        self.apply(reply, timer);
        Ok(Tick::Updated)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fields_keep_csharp_numeric_types_and_values() {
        let value: FieldType = serde_json::from_str("\"uint\"").unwrap();
        assert!(matches!(value, FieldType::Unsigned(4)));
        assert_eq!(serde_json::to_string(&Value::Unsigned(u64::MAX)).unwrap(), u64::MAX.to_string());
        assert!(serde_json::from_str::<FieldType>("\"string4097\"").is_err());
    }

    #[test]
    fn asl_source_accepts_utf8_and_utf16_with_byte_order_marks() {
        assert_eq!(script_source(&[0xef, 0xbb, 0xbf, b'a']).unwrap(), "a");
        assert_eq!(script_source(&[0xff, 0xfe, b'a', 0]).unwrap(), "a");
        assert_eq!(script_source(&[0xfe, 0xff, 0, b'a']).unwrap(), "a");
        assert!(script_source(&[0xff, 0xfe, 0]).is_err());
    }

    #[test]
    fn non_finite_memory_values_survive_the_asl_protocol() {
        let sample = Sample::from([
            ("wipe".into(), Value::Float(f64::NAN)),
            ("positive".into(), Value::Float(f64::INFINITY)),
            ("negative".into(), Value::Float(f64::NEG_INFINITY)),
            ("finite".into(), Value::Float(12.25)),
        ]);
        assert_eq!(json!({"current": sample}), json!({"current": {
            "wipe": "NaN", "positive": "Infinity", "negative": "-Infinity", "finite": 12.25,
        }}));
    }

    #[test]
    fn run_offset_applies_before_start_and_split_navigation_stays_in_bounds() {
        let mut run = livesplit_core::Run::new();
        for name in ["One", "Two", "Three", "Finish"] {
            run.push_segment(livesplit_core::Segment::new(name));
        }
        let mut timer = Timer::new(run).unwrap();
        set_run_offset(&mut timer, -513_200_000);
        assert_eq!(TimerSnapshot::capture(&timer).offset_ticks, -513_200_000);
        assert!(timer.run().has_been_modified());
        timer.start();
        set_run_offset(&mut timer, 0);
        assert_eq!(TimerSnapshot::capture(&timer).offset_ticks, -513_200_000);

        set_split_index(&mut timer, 0, 2);
        assert_eq!(timer.current_split_index(), Some(2));
        assert!(timer.run().segments()[0].split_time().real_time.is_none());
        set_split_index(&mut timer, 0, 1);
        set_split_index(&mut timer, 2, 4);
        assert_eq!(timer.current_split_index(), Some(2));
        set_split_index(&mut timer, 2, 1);
        assert_eq!(timer.current_split_index(), Some(1));
    }
}
