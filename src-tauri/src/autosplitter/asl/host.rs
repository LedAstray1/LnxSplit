use super::{process::Process, super::ASL_RESOURCE_DIR};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde::de::DeserializeOwned;
use serde_json::Value;
use std::{
    io::{BufRead, BufReader, Read, Write}, path::PathBuf,
    process::{Child, Command, Stdio},
    sync::mpsc::{self, RecvTimeoutError},
    thread, time::{Duration, Instant},
};

fn executable() -> Result<PathBuf, String> {
    const HOST: &str = "asl-host/AslHost";
    let installed = ASL_RESOURCE_DIR.get().map(|directory| directory.join(HOST));
    let adjacent = std::env::current_exe().ok()
        .and_then(|path| path.parent().map(|directory| directory.join(HOST)));
    let candidates = installed.into_iter().chain(adjacent);
    #[cfg(debug_assertions)]
    let candidates = candidates.chain([PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target").join(HOST)]);
    candidates.filter(|path| path.is_absolute()).find(|path| path.is_file()).ok_or_else(|| {
        if cfg!(debug_assertions) {
            "The ASL host is missing. Run npm run dev:asl, or build the host with npm run build:asl-host.".into()
        } else {
            "The bundled ASL host is missing. Reinstall LnxSplit or extract the complete portable archive.".into()
        }
    })
}

type Reply = Result<Vec<u8>, String>;

pub(super) struct Host {
    child: Child,
    requests: mpsc::Sender<Vec<u8>>,
    replies: mpsc::Receiver<Reply>,
    broken: bool,
}

impl Host {
    pub(super) fn new() -> Result<Self, String> {
        let path = executable()?;
        let mut child = Command::new(path).stdin(Stdio::piped()).stdout(Stdio::piped())
            .stderr(Stdio::inherit()).spawn().map_err(|error| format!("Could not launch the ASL host: {error}"))?;
        let mut input = child.stdin.take().expect("piped input");
        let mut output = BufReader::new(child.stdout.take().expect("piped output"));
        let (requests, messages) = mpsc::channel::<Vec<u8>>();
        let (responses, replies) = mpsc::channel();
        thread::spawn(move || {
            for message in messages {
                let response = (|| {
                    input.write_all(&message).and_then(|_| input.write_all(b"\n"))
                        .map_err(|error| format!("Could not send an ASL message: {error}"))?;
                    let mut bytes = Vec::new();
                    output.by_ref().take(1024 * 1024).read_until(b'\n', &mut bytes)
                        .map_err(|error| format!("Could not read the ASL host response: {error}"))?;
                    if bytes.last() != Some(&b'\n') { return Err("The ASL host exited or sent an incomplete response.".into()); }
                    Ok(bytes)
                })();
                let failed = response.is_err();
                if responses.send(response).is_err() || failed { break; }
            }
        });
        Ok(Self { child, requests, replies, broken: false })
    }

    pub(super) fn request<T: DeserializeOwned>(&mut self, command: Value, timeout: Duration) -> Result<T, String> {
        self.exchange(command, timeout, None)
    }

    pub(super) fn exchange<T: DeserializeOwned>(&mut self, command: Value, timeout: Duration, process: Option<&Process>) -> Result<T, String> {
        let until = Instant::now() + timeout;
        self.send(command)?;
        loop {
            let value = self.receive(until.saturating_duration_since(Instant::now()))?;
            if let Some(read) = value.get("read") {
                let result = (|| {
                    let process = process.ok_or("No game process is attached.")?;
                    let address = read.get("address").and_then(Value::as_u64).ok_or("Invalid game address.")?;
                    let size = read.get("size").and_then(Value::as_u64).filter(|size| *size <= 65536)
                        .ok_or("Invalid game read size.")?;
                    process.read_at(address, size as usize).map_err(|_| "Could not read game memory.")
                })();
                self.send(match result {
                    Ok(data) if read.get("encoding").and_then(Value::as_str) == Some("base64") =>
                        serde_json::json!({"data": STANDARD.encode(data)}),
                    Ok(data) => serde_json::json!({"data": data}),
                    Err(error) => serde_json::json!({"error": error}),
                })?;
            } else if value.get("memoryPages").and_then(Value::as_bool) == Some(true) {
                let reply = match process.map(Process::memory_pages) {
                    Some(Ok(pages)) => serde_json::json!({ "pages": pages }),
                    _ => serde_json::json!({ "error": "Could not read game memory mappings." }),
                };
                self.send(reply)?;
            } else {
                if let Some(error) = value.get("error").and_then(Value::as_str) { return Err(error.to_owned()); }
                return serde_json::from_value(value).map_err(|error| format!("Invalid ASL host response: {error}"));
            }
        }
    }

    fn send(&self, command: Value) -> Result<(), String> {
        if self.broken { return Err("The ASL host has stopped.".into()); }
        let bytes = serde_json::to_vec(&command).map_err(|error| error.to_string())?;
        self.requests.send(bytes).map_err(|_| "The ASL host has stopped.".into())
    }

    fn receive(&mut self, timeout: Duration) -> Result<Value, String> {
        let reply = match self.replies.recv_timeout(timeout) {
            Ok(Ok(reply)) => reply,
            result => {
                self.broken = true;
                let _ = self.child.kill();
                return Err(match result {
                    Err(RecvTimeoutError::Timeout) => "The ASL host exceeded its time limit.".into(),
                    Ok(Err(error)) => error,
                    _ => "The ASL host has stopped.".into(),
                });
            }
        };
        serde_json::from_slice(&reply).map_err(|error| format!("Invalid ASL host response: {error}"))
    }
}

impl Drop for Host {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
