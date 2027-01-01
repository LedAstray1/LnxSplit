mod host;
mod process;

use super::{Adapter, AsrTimer, Config, Setting};
use livesplit_core::{Timer, TimerPhase, TimeSpan, TimingMethod};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::json;
use std::{collections::BTreeMap, time::Duration};

pub const MAX_BYTES: usize = 256 * 1024;
const ACTION_TIMEOUT: Duration = Duration::from_secs(2);
const INIT_TIMEOUT: Duration = Duration::from_secs(15);
type Result<T> = std::result::Result<T, String>;
type Sample = BTreeMap<String, Value>;

#[derive(Clone, Serialize)]
#[serde(untagged)]
enum Value {
    Bool(bool),
    Signed(i64),
    Unsigned(u64),
    Float(#[serde(serialize_with = "serialize_float")] f64),
    Text(String),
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

#[derive(Clone, Copy)]
enum FieldType { Bool, Signed(usize), Unsigned(usize), Float, Double, Text(usize) }

impl FieldType {
    fn default_value(self) -> Value {
        match self {
            Self::Bool => Value::Bool(false),
            Self::Signed(_) => Value::Signed(0),
            Self::Unsigned(_) => Value::Unsigned(0),
            Self::Float | Self::Double => Value::Float(0.0),
            Self::Text(_) => Value::Text(String::new()),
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
                let size = name.strip_prefix("string").and_then(|size| size.parse().ok())
                    .filter(|size| (1..=4096).contains(size))
                    .ok_or_else(|| serde::de::Error::custom(format!("Unsupported ASL field type: {name}.")))?;
                Self::Text(size)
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
}

#[derive(Deserialize)]
struct TimerCommand {
    name: String,
    seconds: Option<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ActionReply {
    version: String,
    refresh_rate: f64,
    notice: Option<String>,
    commands: Vec<TimerCommand>,
}

#[derive(Clone, Copy)]
struct TimerSnapshot {
    phase: TimerPhase,
    index: usize,
    timing_method: TimingMethod,
    real_time: Option<f64>,
    game_time: Option<f64>,
    loading_times: f64,
    game_time_initialized: bool,
    game_time_paused: bool,
}

impl TimerSnapshot {
    fn capture(timer: &Timer) -> Self {
        let snapshot = timer.snapshot();
        let time = snapshot.current_time();
        Self {
            phase: timer.current_phase(),
            index: timer.current_split_index().unwrap_or(0),
            timing_method: timer.current_timing_method(),
            real_time: time.real_time.map(|value| value.total_seconds()),
            game_time: time.game_time.map(|value| value.total_seconds()),
            loading_times: timer.loading_times().total_seconds(),
            game_time_initialized: timer.is_game_time_initialized(),
            game_time_paused: timer.is_game_time_paused(),
        }
    }
    fn phase_name(self) -> &'static str {
        match self.phase {
            TimerPhase::NotRunning => "NotRunning",
            TimerPhase::Running => "Running",
            TimerPhase::Paused => "Paused",
            TimerPhase::Ended => "Ended",
        }
    }
    fn wire(self) -> serde_json::Value {
        json!({
            "phase": self.phase_name(),
            "index": if self.phase == TimerPhase::NotRunning { -1 } else { self.index as i64 },
            "timingMethod": match self.timing_method { TimingMethod::RealTime => "RealTime", TimingMethod::GameTime => "GameTime" },
            "realTime": self.real_time, "gameTime": self.game_time, "loadingTimes": self.loading_times,
            "gameTimeInitialized": self.game_time_initialized, "gameTimePaused": self.game_time_paused,
        })
    }
}

struct Attached {
    process: process::Process,
    state: usize,
    last_sample: Option<Sample>,
}

pub(super) struct Runtime {
    host: host::Host,
    states: Vec<State>,
    settings: Vec<Setting>,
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
    pub(super) fn new(data: &[u8], config: &Config) -> Result<Self> {
        if data.len() > MAX_BYTES { return Err("ASL script exceeds 256 KiB.".into()); }
        let source = std::str::from_utf8(data).map_err(|_| "ASL scripts must be UTF-8.".to_owned())?;
        let mut host = host::Host::new()?;
        let loaded: Loaded = host.request(json!({
            "command": "load", "source": source, "settings": config.values,
        }), Duration::from_secs(15))?;
        if loaded.states.is_empty() || loaded.states.len() > 128 || loaded.states.iter().any(|state|
            state.fields.len() > 256 || state.fields.iter().any(|field| field.offsets.is_empty() || field.offsets.len() > 64)
        ) {
            return Err("ASL state descriptors exceed supported limits.".into());
        }
        Ok(Self {
            host, states: loaded.states, settings: loaded.settings, attached: None, last_timer: None,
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
        for command in reply.commands {
            match command.name.as_str() {
                "start" => timer.start(),
                "split" => timer.split(),
                "reset" => timer.reset(),
                "pause_game_time" => self.set_loading(true, timer),
                "resume_game_time" => self.set_loading(false, timer),
                "initialize_game_time" => timer.with_timer(|timer| {
                    if !timer.is_game_time_initialized() { timer.initialize_game_time(); }
                }),
                "deinitialize_game_time" => timer.with_timer(|timer| timer.deinitialize_game_time()),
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

    fn detach(&mut self, snapshot: Option<TimerSnapshot>, timer: &mut Adapter) -> Result<()> {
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
        let detached = self.detach(self.last_timer, timer);
        let stopped = self.host.request::<serde_json::Value>(json!({"command":"shutdown"}), ACTION_TIMEOUT);
        detached.and(stopped.map(|_| ()))
    }

    pub(super) fn tick(&mut self, timer: &mut Adapter) -> Result<Tick> {
        let Some(snapshot) = timer.read_timer(TimerSnapshot::capture) else { return Ok(Tick::Idle); };

        if self.attached.as_ref().is_some_and(|attached| !attached.process.alive()) {
            self.detach(Some(snapshot), timer)?;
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
            let initial = process.sample(&self.states[default], None).unwrap_or_default();
            let (modules, pointer_size) = process.module_info().unwrap_or_default();
            let reply: ActionReply = self.host.exchange(json!({
                "command": "init", "pid": process.pid(), "timer": snapshot.wire(),
                "state": default, "old": initial, "current": initial, "modules": modules,
                "pointerSize": if pointer_size == 4 { 4 } else { 8 },
            }), INIT_TIMEOUT, Some(&process))?;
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

        let previous = self.last_timer.replace(snapshot);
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
        let reply = self.host.exchange(json!({
            "command": "tick", "timer": snapshot.wire(), "state": attached.state, "event": event,
            "previousPhase": previous.map(TimerSnapshot::phase_name),
            "old": attached.last_sample.as_ref().unwrap_or(&sample), "current": sample,
        }), ACTION_TIMEOUT, Some(&attached.process))?;
        attached.last_sample = Some(sample);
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
}
