// Only remember a successfully opened/saved file. Never overwrite the split
// file itself on startup, and never remember an unsaved route.
use std::path::{Path,PathBuf};

fn path()->PathBuf{crate::app_settings::path().with_file_name("last-splits.json")}
fn read_from(path:&Path)->Result<Option<PathBuf>,String>{
    match std::fs::read(path){
        Ok(bytes)=>serde_json::from_slice::<Option<PathBuf>>(&bytes).map_err(|e|e.to_string()),
        Err(e) if e.kind()==std::io::ErrorKind::NotFound=>Ok(None),
        Err(e)=>Err(e.to_string())
    }
}
fn write_to(path:&Path,split:Option<&Path>)->Result<(),String>{
    let parent=path.parent().ok_or("Invalid configuration path")?;
    std::fs::create_dir_all(parent).map_err(|e|e.to_string())?;
    let tmp=path.with_extension(format!("{}.tmp",std::process::id()));
    std::fs::write(&tmp,serde_json::to_vec(&split).map_err(|e|e.to_string())?).map_err(|e|e.to_string())?;
    std::fs::rename(&tmp,path).map_err(|e|{let _=std::fs::remove_file(tmp);e.to_string()})
}
pub fn last()->Result<Option<PathBuf>,String>{read_from(&path())}
pub fn remember(split:Option<&Path>){
    if let Err(err)=write_to(&path(),split){eprintln!("Could not remember last splits: {err}");}
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn remembers_and_clears_only_the_current_file(){
        let dir=std::env::temp_dir().join(format!("lnxsplit-last-splits-test-{}",std::process::id()));
        let config=dir.join("last-splits.json");let route=dir.join("Portal 2 — Any%.lss");
        assert_eq!(read_from(&config).unwrap(),None);
        write_to(&config,Some(&route)).unwrap();
        assert_eq!(read_from(&config).unwrap(),Some(route));
        write_to(&config,None).unwrap();assert_eq!(read_from(&config).unwrap(),None);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
