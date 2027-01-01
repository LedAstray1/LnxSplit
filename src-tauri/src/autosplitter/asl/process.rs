use super::{Field, FieldType, Sample, State, Value};
use serde::Serialize;
use std::{collections::BTreeMap, fs::{self, File}, io,
    os::unix::{ffi::OsStrExt, fs::{FileExt, MetadataExt}}, path::{Path, PathBuf}};

pub(super) struct Process {
    dir: PathBuf,
    inode: u64,
    memory: File,
    executable: String,
    pointer_size: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Module {
    name: String,
    file_name: String,
    base_address: u64,
    memory_size: u64,
    entry_point: u64,
}

struct PeLayout {
    pointer_size: usize,
    image_size: u64,
    entry_point: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct MemoryPage {
    base_address: u64,
    region_size: u64,
    file_offset: u64,
    permissions: String,
    path: String,
}

fn memory_page(line: &str) -> Option<MemoryPage> {
    let mut fields = line.splitn(6, ' ');
    let (start, end) = fields.next()?.split_once('-')?;
    let start = u64::from_str_radix(start, 16).ok()?;
    let end = u64::from_str_radix(end, 16).ok()?;
    let permissions = fields.next()?;
    if permissions.len() != 4 { return None; }
    let file_offset = u64::from_str_radix(fields.next()?, 16).ok()?;
    fields.next()?; // device
    fields.next()?; // inode
    let path = fields.next().unwrap_or_default().trim_start().trim_end_matches(" (deleted)");
    Some(MemoryPage {
        base_address: start, region_size: end.checked_sub(start)?, file_offset,
        permissions: permissions.to_owned(), path: path.to_owned(),
    })
}

fn basename(path: &str) -> &str { path.rsplit(['/', '\\']).next().unwrap_or(path) }

fn same_name(path: &str, expected: &str) -> bool {
    let name = basename(path).to_ascii_lowercase();
    let expected = expected.to_ascii_lowercase();
    name.trim_end_matches(".exe") == expected.trim_end_matches(".exe")
}

fn matches_state(path: &str, expected: &str) -> bool {
    if expected.eq_ignore_ascii_case("Dolphin") {
        let name = basename(path);
        return name == "Dolphin" || name.eq_ignore_ascii_case("dolphin.exe") ||
            name.eq_ignore_ascii_case("dolphin-emu");
    }
    same_name(path, expected)
}

// Honor the Linux process access checks and only open matching game processes
// owned by the same user. The handle is read-only.
pub(super) fn find(states: &[State]) -> io::Result<Option<(Process, usize)>> {
    let uid = fs::metadata("/proc/self")?.uid();
    let mut denied = None;
    for entry in fs::read_dir("/proc")?.flatten() {
        if entry.file_name().to_str().is_none_or(|name| name.parse::<u32>().is_err()) { continue; }
        let dir = entry.path();
        let Ok(metadata) = fs::metadata(&dir) else { continue; };
        if metadata.uid() != uid { continue; }
        let exe = fs::read_link(dir.join("exe")).ok();
        let argv = fs::read(dir.join("cmdline")).ok();
        let program = argv.as_deref().and_then(|bytes| bytes.split(|&b| b == 0).next())
            .and_then(|name| std::str::from_utf8(name).ok());
        let exe_name = exe.as_ref().and_then(|path| path.file_name()).and_then(|name| name.to_str());
        let Some((index, name)) = states.iter().enumerate().find_map(|(index, state)| {
            [program, exe_name].into_iter().flatten().find(|name| matches_state(name, &state.process))
                .map(|name| (index, name))
        }) else { continue; };
        let memory = match File::open(dir.join("mem")) {
            Ok(memory) => memory,
            Err(error) => { denied = Some(error); continue; }
        };
        let mut elf = [0; 5];
        let pointer_size = if File::open(dir.join("exe")).and_then(|file| file.read_exact_at(&mut elf, 0)).is_ok()
            && elf == *b"\x7fELF\x01" { 4 } else { 8 };
        return Ok(Some((Process {
            dir, inode: metadata.ino(), memory, executable: basename(name).to_ascii_lowercase(), pointer_size,
        }, index)));
    }
    if let Some(error) = denied { Err(error) } else { Ok(None) }
}

fn modules(maps: &str) -> BTreeMap<String, Module> {
    let mut modules: BTreeMap<String, Module> = BTreeMap::new();
    for line in maps.lines() {
        let mut parts = line.split_whitespace();
        let (Some(range), Some(_permissions), Some(offset)) = (parts.next(), parts.next(), parts.next()) else { continue; };
        // File names may contain spaces.
        let Some(path_start) = line.find('/') else { continue; };
        let path = line[path_start..].trim_end_matches(" (deleted)");
        let Some((start, end)) = range.split_once('-') else { continue; };
        let (Ok(start), Ok(end), Ok(offset)) =
            (u64::from_str_radix(start, 16), u64::from_str_radix(end, 16), u64::from_str_radix(offset, 16))
            else { continue; };
        let Some(base) = start.checked_sub(offset) else { continue; };
        let Some(name) = Path::new(path).file_name().and_then(|name| name.to_str()) else { continue; };
        let module = modules.entry(name.to_ascii_lowercase()).or_insert_with(|| Module {
            name: name.to_owned(), file_name: path.to_owned(), base_address: base,
            memory_size: end.saturating_sub(base), entry_point: 0,
        });
        if module.file_name == path {
            let high = module.base_address.saturating_add(module.memory_size).max(end);
            module.base_address = module.base_address.min(base);
            module.memory_size = high - module.base_address;
        }
    }
    modules
}

impl Process {
    pub(super) fn pid(&self) -> u32 {
        self.dir.file_name().and_then(|name| name.to_str()).and_then(|name| name.parse().ok()).unwrap()
    }

    pub(super) fn alive(&self) -> bool {
        fs::metadata(&self.dir).is_ok_and(|metadata| metadata.ino() == self.inode)
            && fs::read_to_string(self.dir.join("stat")).is_ok_and(|stat| {
                stat.rsplit_once(") ").is_some_and(|(_, fields)| !fields.starts_with(['Z', 'X']))
            })
    }

    pub(super) fn read_at(&self, address: u64, size: usize) -> io::Result<Vec<u8>> {
        let mut bytes = vec![0; size];
        self.memory.read_exact_at(&mut bytes, address)?;
        Ok(bytes)
    }

    pub(super) fn memory_pages(&self) -> io::Result<Vec<MemoryPage>> {
        let maps = fs::read_to_string(self.dir.join("maps"))?;
        Ok(maps.lines().filter_map(memory_page).collect())
    }

    pub(super) fn module_info(&self) -> io::Result<(Vec<Module>, usize)> {
        let mut modules: Vec<_> = modules(&fs::read_to_string(self.dir.join("maps"))?).into_values().collect();
        modules.sort_by_key(|module| (!same_name(&module.name, &self.executable), module.base_address));
        let mut pointer_size = self.pointer_size;
        for module in &mut modules {
            if let Some(image) = self.pe_layout(module.base_address) {
                if same_name(&module.name, &self.executable) {
                    pointer_size = image.pointer_size;
                }
                if image.image_size > 0 {
                    module.memory_size = image.image_size;
                }
                module.entry_point = image.entry_point;
            }
        }
        Ok((modules, pointer_size))
    }

    pub(super) fn wine_prefix(&self, modules: &[Module]) -> Option<PathBuf> {
        let image = modules.first()?;
        if !same_name(&image.name, &self.executable) || !image.name.to_ascii_lowercase().ends_with(".exe") {
            return None;
        }
        let environment = fs::read(self.dir.join("environ")).unwrap_or_default();
        let path_from_env = |key: &[u8]| environment.split(|&byte| byte == 0)
            .find_map(|field| field.strip_prefix(key))
            .map(|bytes| Path::new(std::ffi::OsStr::from_bytes(bytes)))
            .filter(|path| path.is_absolute());
        [
            path_from_env(b"WINEPREFIX=").map(Path::to_path_buf),
            path_from_env(b"STEAM_COMPAT_DATA_PATH=").map(|path| path.join("pfx")),
            Path::new(&image.file_name).ancestors()
                .find(|path| path.file_name().is_some_and(|name| name == "drive_c"))
                .and_then(Path::parent).map(Path::to_path_buf),
            path_from_env(b"HOME=").map(|path| path.join(".wine")),
        ].into_iter().flatten()
            .find(|prefix| prefix.join("drive_c").is_dir() || prefix.join("dosdevices").is_dir())
    }

    // A Wine loader's ELF class may differ from the game's PE pointer width.
    fn pe_layout(&self, base: u64) -> Option<PeLayout> {
        let mut dos = [0; 64];
        self.memory.read_exact_at(&mut dos, base).ok()?;
        if !dos.starts_with(b"MZ") { return None; }
        let offset = u64::from(u32::from_le_bytes(dos[60..64].try_into().unwrap()));
        if offset >= 1024 * 1024 { return None; }
        let mut pe = [0; 84];
        self.memory.read_exact_at(&mut pe, base.checked_add(offset)?).ok()?;
        let optional_size = u16::from_le_bytes(pe[20..22].try_into().unwrap());
        if !pe.starts_with(b"PE\0\0") || optional_size < 60 { return None; }
        let pointer_size = match u16::from_le_bytes(pe[24..26].try_into().unwrap()) {
            0x10b => 4,
            0x20b => 8,
            _ => return None,
        };
        let image_size = u64::from(u32::from_le_bytes(pe[80..84].try_into().unwrap()));
        let entry_offset = u64::from(u32::from_le_bytes(pe[40..44].try_into().unwrap()));
        let entry_point = if entry_offset == 0 || entry_offset >= image_size { 0 } else { base.checked_add(entry_offset)? };
        Some(PeLayout { pointer_size, image_size, entry_point })
    }

    pub(super) fn sample(&self, state: &State, previous: Option<&Sample>) -> io::Result<Sample> {
        if state.fields.is_empty() { return Ok(BTreeMap::new()); }
        let modules = modules(&fs::read_to_string(self.dir.join("maps"))?);
        let main = modules.get(&self.executable).or_else(|| modules.values().find(|module| same_name(&module.name, &self.executable)))
            .map(|module| module.base_address);
        let pointer_size = main.and_then(|base| self.pe_layout(base))
            .map_or(self.pointer_size, |image| image.pointer_size);
        state.fields.iter().map(|field| {
            let base = field.module.as_ref().filter(|name| !name.is_empty())
                .map_or(main, |name| modules.get(&basename(name).to_ascii_lowercase()).map(|module| module.base_address));
            // Modules and pointers may disappear independently. Keep the last
            // readable value for that field while sampling the rest normally.
            let value = base.and_then(|base| self.read_field(field, base, pointer_size).ok())
                .or_else(|| previous.and_then(|sample| sample.get(&field.name)).cloned())
                .unwrap_or_else(|| field.kind.default_value());
            Ok((field.name.clone(), value))
        }).collect()
    }

    fn read_field(&self, field: &Field, mut base: u64, pointer_size: usize) -> io::Result<Value> {
        let invalid = || io::Error::new(io::ErrorKind::InvalidData, "invalid state pointer");
        let (&last, offsets) = field.offsets.split_last().ok_or_else(invalid)?;
        let mut pointer = [0; 8];
        for &offset in offsets {
            self.memory.read_exact_at(&mut pointer[..pointer_size], base.checked_add_signed(offset).ok_or_else(invalid)?)?;
            base = u64::from_le_bytes(pointer);
            if base == 0 { return Err(invalid()); }
        }
        let address = base.checked_add_signed(last).ok_or_else(invalid)?;
        let size = match field.kind {
            FieldType::Bool => 1,
            FieldType::Signed(size) | FieldType::Unsigned(size) | FieldType::Text(size) | FieldType::Bytes(size) => size,
            FieldType::Float => 4, FieldType::Double => 8,
        };
        if matches!(field.kind, FieldType::Text(_) | FieldType::Bytes(_)) {
            let data = self.read_at(address, size)?;
            if matches!(field.kind, FieldType::Bytes(_)) {
                return Ok(Value::Bytes(data));
            }
            if data.get(1) == Some(&0) {
                let utf16 = data.chunks_exact(2)
                    .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
                    .take_while(|&unit| unit != 0)
                    .collect::<Vec<_>>();
                return Ok(Value::Text(String::from_utf16_lossy(&utf16)));
            }
            let end = data.iter().position(|&b| b == 0).unwrap_or(size);
            return Ok(Value::Text(String::from_utf8_lossy(&data[..end]).into_owned()));
        }
        let mut bytes = [0; 8];
        self.memory.read_exact_at(&mut bytes[..size], address)?;
        Ok(match field.kind {
            FieldType::Bool => Value::Bool(bytes[0] != 0),
            FieldType::Signed(_) => {
                let shift = (8 - size) * 8;
                Value::Signed((i64::from_le_bytes(bytes) << shift) >> shift)
            }
            FieldType::Unsigned(_) => Value::Unsigned(u64::from_le_bytes(bytes)),
            FieldType::Float => Value::Float(f64::from(f32::from_le_bytes(bytes[..4].try_into().unwrap()))),
            FieldType::Double => Value::Float(f64::from_le_bytes(bytes)),
            FieldType::Text(_) | FieldType::Bytes(_) => unreachable!(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn module_bases_and_process_names() {
        let maps = "00012000-00013000 r-xp 00002000 00:00 3 /games/With Space/Game.exe\n\
                    00010000-00011000 r--p 00000000 00:00 3 /games/With Space/Game.exe";
        let modules = modules(maps);
        assert_eq!(modules["game.exe"].base_address, 0x10000);
        assert_eq!(modules["game.exe"].memory_size, 0x3000);
        assert!(same_name("C:\\Games\\GAME.EXE", "game"));
        assert!(!same_name("game-helper.exe", "game"));
        assert!(matches_state("/usr/bin/dolphin-emu", "Dolphin"));
        assert!(!matches_state("/usr/bin/dolphin", "Dolphin"));
    }

    #[test]
    fn parses_dolphin_shared_memory_maps() {
        let page = memory_page("7f001000-80801000 rw-s 00000000 00:17 733    /dev/shm/dolphin-emu.42 (deleted)").unwrap();
        assert_eq!(page.base_address, 0x7f001000);
        assert_eq!(page.region_size, 24 * 1024 * 1024);
        assert_eq!(page.file_offset, 0);
        assert_eq!(page.permissions, "rw-s");
        assert_eq!(page.path, "/dev/shm/dolphin-emu.42");
    }
}
