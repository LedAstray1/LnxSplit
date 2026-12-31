use livesplit_core::TimingMethod;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

const MAX_RECENT_FILES: usize = 7;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum HistoryKind {
    Splits,
    Layouts,
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Session {
    pub last: Option<PathBuf>,
    pub layout_path: Option<PathBuf>,
    history: Vec<PathBuf>,
    layout_history: Vec<PathBuf>,
    pub timing_method: Option<TimingMethod>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum SavedSession {
    Session(Session),
    Last(Option<PathBuf>),
}

fn path() -> PathBuf {
    crate::app_settings::path().with_file_name("last-splits.json")
}

impl Session {
    pub fn load() -> Result<Self, String> {
        Self::read_from(&path())
    }

    fn read_from(path: &Path) -> Result<Self, String> {
        let bytes = match std::fs::read(path) {
            Ok(bytes) => bytes,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(Self::default()),
            Err(err) => return Err(err.to_string()),
        };
        match serde_json::from_slice(&bytes).map_err(|err| err.to_string())? {
            SavedSession::Session(session) => Ok(session),
            SavedSession::Last(last) => Ok(Self {
                history: last.iter().cloned().collect(),
                last,
                ..Self::default()
            }),
        }
    }

    pub fn save(&self) -> Result<(), String> {
        self.write_to(&path())
    }

    fn write_to(&self, path: &Path) -> Result<(), String> {
        let parent = path.parent().ok_or("Invalid configuration path")?;
        std::fs::create_dir_all(parent).map_err(|err| err.to_string())?;
        let temp = path.with_extension(format!("{}.tmp", std::process::id()));
        let bytes = serde_json::to_vec(self).map_err(|err| err.to_string())?;
        std::fs::write(&temp, bytes).map_err(|err| err.to_string())?;
        std::fs::rename(&temp, path).map_err(|err| {
            let _ = std::fs::remove_file(temp);
            err.to_string()
        })
    }

    pub fn history(&self, kind: HistoryKind) -> &[PathBuf] {
        match kind {
            HistoryKind::Splits => &self.history,
            HistoryKind::Layouts => &self.layout_history,
        }
    }

    fn history_mut(&mut self, kind: HistoryKind) -> &mut Vec<PathBuf> {
        match kind {
            HistoryKind::Splits => &mut self.history,
            HistoryKind::Layouts => &mut self.layout_history,
        }
    }

    pub fn add_to_history(&mut self, kind: HistoryKind, path: &Path) {
        if path.to_str().is_none() { return; }
        let history = self.history_mut(kind);
        history.retain(|recent| recent.as_path() != path);
        history.insert(0, path.to_owned());
        history.truncate(MAX_RECENT_FILES);
    }

    pub fn remove_from_history(&mut self, kind: HistoryKind, removed: &[PathBuf]) -> bool {
        let history = self.history_mut(kind);
        let before = history.len();
        history.retain(|path| !removed.contains(path));
        history.len() != before
    }

    pub fn remember(&mut self, path: Option<&Path>) {
        self.last = path.filter(|path| path.to_str().is_some()).map(Path::to_owned);
        if let Err(err) = self.save() {
            eprintln!("Could not remember last splits: {err}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn history_keeps_seven_unique_paths_in_open_order() {
        let mut session = Session::default();
        let paths: Vec<_> = (0..8).map(|i| PathBuf::from(format!("{i}.lss"))).collect();
        for path in &paths {
            session.add_to_history(HistoryKind::Splits, path);
        }
        assert_eq!(session.history.len(), 7);
        assert_eq!(session.history[0], paths[7]);
        assert!(!session.history.contains(&paths[0]));

        session.add_to_history(HistoryKind::Splits, &paths[3]);
        assert_eq!(session.history.len(), 7);
        assert_eq!(session.history[0], paths[3]);
        assert!(!session.history[1..].contains(&paths[3]));
    }

    #[test]
    fn round_trips_session_and_loads_legacy_last_file() {
        let dir = std::env::temp_dir().join(format!("lnxsplit-session-test-{}", std::process::id()));
        let config = dir.join("last-splits.json");
        let route = dir.join("Portal 2 — Any%.lss");
        assert!(Session::read_from(&config).unwrap().last.is_none());
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(&config, b"null").unwrap();
        assert!(Session::read_from(&config).unwrap().history.is_empty());
        std::fs::write(&config, serde_json::to_vec(&route).unwrap()).unwrap();
        let mut session = Session::read_from(&config).unwrap();
        assert_eq!(session.last.as_ref(), Some(&route));
        assert_eq!(session.history, [route.clone()]);
        assert!(session.timing_method.is_none());

        let layout = dir.join("Minimal.lnxl");
        session.add_to_history(HistoryKind::Layouts, &layout);
        session.layout_path = Some(layout.clone());
        session.last = None;
        session.timing_method = Some(TimingMethod::GameTime);
        session.write_to(&config).unwrap();
        let mut restored = Session::read_from(&config).unwrap();
        assert!(restored.last.is_none());
        assert_eq!(restored.history, [route.clone()]);
        assert_eq!(restored.history(HistoryKind::Layouts), &[layout.clone()]);
        assert_eq!(restored.layout_path.as_ref(), Some(&layout));
        assert!(restored.remove_from_history(HistoryKind::Layouts, &[layout.clone()]));
        assert_eq!(restored.layout_path, Some(layout));
        assert!(restored.history(HistoryKind::Layouts).is_empty());
        assert_eq!(restored.history(HistoryKind::Splits), &[route]);
        assert_eq!(restored.timing_method, Some(TimingMethod::GameTime));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
