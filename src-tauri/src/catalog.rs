// Network catalog access; never runs on GTK's main thread.
use std::{io::Read, sync::{Arc, Mutex, OnceLock}, time::{Duration, Instant}};
use serde_json::Value;

const GAMES_API:&str="https://www.speedrun.com/api/v1/games";
const AUTOSPLITTER_XML:&str="https://raw.githubusercontent.com/LiveSplit/LiveSplit.AutoSplitters/master/LiveSplit.AutoSplitters.xml";
const LIMIT:usize=8*1024*1024;
#[derive(Clone,Debug,PartialEq,Eq)]
pub struct Game { pub id:String,pub name:String }
#[derive(Clone)]
pub struct Category { pub id:String,pub name:String,pub rules:String }

pub struct GameDetails {
    pub regions:Vec<String>,
    pub platforms:Vec<String>,
    pub variables:Vec<RunVariable>,
}

pub struct RunVariable {
    pub name:String,
    pub category:Option<String>,
    pub values:Vec<VariableValue>,
}
impl RunVariable {
    pub fn applies_to(&self,category:Option<&str>)->bool{
        self.category.as_deref().is_none_or(|id|Some(id)==category)
    }
}

pub struct VariableValue { pub label:String,pub rules:String }
#[derive(Clone,Debug,PartialEq,Eq)]
pub struct AutoSplitter { pub names:Vec<String>,pub description:String,pub kind:String,pub script_type:String,pub urls:Vec<String>,pub website:Option<String> }

#[derive(Clone,Copy,Debug,PartialEq,Eq,PartialOrd,Ord)]
pub enum SplitterFormat { Asl, Wasm }

impl SplitterFormat {
    pub fn extension(self)->&'static str{
        match self { Self::Asl=>"asl",Self::Wasm=>"wasm" }
    }
}

impl AutoSplitter {
    pub fn download(&self)->Option<(&str,SplitterFormat)>{
        let declared=if self.script_type.eq_ignore_ascii_case("AutoSplittingRuntime"){
            Some(SplitterFormat::Wasm)
        }else if self.kind.eq_ignore_ascii_case("Script"){
            Some(SplitterFormat::Asl)
        }else{None};
        self.urls.iter().rev().filter_map(|url|{
            let address=url.strip_prefix("https://")?;
            if address.is_empty()||address.chars().any(char::is_whitespace){return None;}
            let path=address.split(['?','#']).next()?.split_once('/')?.1;
            let filename=path.rsplit('/').next()?;
            if filename.is_empty(){return None;}
            let (format,explicit)=match filename.rsplit_once('.'){
                Some((_,ext)) if ext.eq_ignore_ascii_case("wasm")=>(SplitterFormat::Wasm,true),
                Some((_,ext)) if ext.eq_ignore_ascii_case("asl")=>(SplitterFormat::Asl,true),
                None=>(declared?,false),
                _=>return None,
            };
            Some((url.as_str(),format,explicit))
        }).max_by_key(|(_,format,explicit)|(*format,*explicit))
            .map(|(url,format,_)|(url,format))
    }
}

fn agent()->&'static ureq::Agent{
    static AGENT:OnceLock<ureq::Agent>=OnceLock::new();
    AGENT.get_or_init(||ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(5))
        .timeout_read(Duration::from_secs(10))
        .timeout_write(Duration::from_secs(5))
        .user_agent(concat!("LnxSplit/", env!("CARGO_PKG_VERSION"))).build())
}
fn body(request:ureq::Request)->Result<String,String>{
    let response=request.call().map_err(|e|e.to_string())?;
    let mut bytes=Vec::new();
    response.into_reader().take((LIMIT+1) as u64).read_to_end(&mut bytes).map_err(|e|e.to_string())?;
    if bytes.len()>LIMIT{return Err("Catalog response is too large.".into());}
    String::from_utf8(bytes).map_err(|e|e.to_string())
}
fn data(response:&str)->Result<Vec<Value>,String>{
    let value:Value=serde_json::from_str(response).map_err(|e|e.to_string())?;
    value.get("data").and_then(Value::as_array).cloned().ok_or_else(||"Unexpected catalog response.".into())
}
pub fn games(query:&str)->Result<Vec<Game>,String>{
    let mut request=agent().get(GAMES_API).query("max","50");
    if !query.trim().is_empty(){request=request.query("name",query.trim());}
    let response=body(request)?;
    let mut games:Vec<Game>=data(&response)?.iter().filter_map(|row|Some(Game{
        id:row.get("id")?.as_str()?.to_owned(),
        name:row.get("names")?.get("international")?.as_str()?.to_owned(),
    })).filter(|g|!g.id.is_empty()&&!g.name.is_empty()).collect();
    games.sort_by_key(|g|!same_name(&g.name,query));
    Ok(games)
}
fn game_url(game_id:&str)->Result<String,String>{
    if game_id.is_empty()||game_id.len()>32||!game_id.bytes().all(|b|b.is_ascii_alphanumeric()){
        return Err("Invalid game ID.".into());
    }
    Ok(format!("{GAMES_API}/{game_id}"))
}

pub fn categories(game_id:&str)->Result<Vec<Category>,String>{
    let url=format!("{}/categories",game_url(game_id)?);
    let mut result=Vec::new();
    for row in data(&body(agent().get(&url))?)?{
        if row.get("type").and_then(Value::as_str)!=Some("per-game"){continue;}
        if let (Some(id),Some(name))=(row["id"].as_str(),row["name"].as_str()){
            if !name.is_empty()&&!result.iter().any(|c:&Category|c.name==name){
                result.push(Category{id:id.into(),name:name.into(),rules:row["rules"].as_str().unwrap_or_default().into()});
            }
        }
    }
    Ok(result)
}

fn embedded<'a>(game:&'a Value,key:&str)->impl Iterator<Item=&'a Value>{
    game[key]["data"].as_array().into_iter().flatten()
}

pub fn game_details(game_id:&str)->Result<GameDetails,String>{
    let response=body(agent().get(&game_url(game_id)?).query("embed","regions,platforms,variables"))?;
    let value:Value=serde_json::from_str(&response).map_err(|e|e.to_string())?;
    let game=value.get("data").filter(|game|game.is_object()).ok_or("Unexpected game details.")?;
    let names=|key:&str|embedded(game,key).filter_map(|item|item["name"].as_str().map(str::to_owned)).collect();
    let variables=embedded(game,"variables").filter_map(|item|{
        if !matches!(item["scope"]["type"].as_str(),None|Some("global"|"full-game")){return None;}
        let name=item["name"].as_str()?.to_owned();
        let mut values:Vec<_>=item["values"]["values"].as_object()?.values().filter_map(|value|{
            Some(VariableValue{label:value["label"].as_str()?.into(),rules:value["rules"].as_str().unwrap_or_default().into()})
        }).collect();
        values.sort_by(|a,b|a.label.cmp(&b.label));
        (!name.is_empty()&&!values.is_empty()).then(||RunVariable{
            name,category:item["category"].as_str().map(str::to_owned),values,
        })
    }).collect();
    Ok(GameDetails{regions:names("regions"),platforms:names("platforms"),variables})
}
// Restricted read-only requests for the World Record resolver, never an
// arbitrary URL proxy. All actual network IO runs off the GTK/timer thread.
fn valid_speedrun_path(path:&str)->bool{
    let id=|s:&str| !s.is_empty()&&s.len()<=32&&s.bytes().all(|b|b.is_ascii_alphanumeric());
    let parts:Vec<_>=path.split('/').collect();
    match parts.as_slice(){
        ["games"]=>true,
        ["games",game]=>id(game),
        ["games",game,"categories"]=>id(game),
        ["categories",category,"variables"]=>id(category),
        ["leaderboards",game,"category",category]=>id(game)&&id(category),
        _=>false,
    }
}
#[tauri::command]
pub async fn speedrun_get(path:String,params:std::collections::BTreeMap<String,String>)->Result<Value,String>{
    if !valid_speedrun_path(&path)||params.len()>64||params.iter().any(|(k,v)|k.len()>64||v.len()>300||
        !(matches!(k.as_str(),"name"|"max"|"top"|"embed"|"region"|"platform"|"timing")||k.strip_prefix("var-").is_some_and(|s|!s.is_empty()&&s.bytes().all(|b|b.is_ascii_alphanumeric())))){
        return Err("Invalid Speedrun.com request.".into());
    }
    tauri::async_runtime::spawn_blocking(move||{
        let mut request=agent().get(&format!("https://www.speedrun.com/api/v1/{path}"));
        for (k,v) in params{request=request.query(&k,&v);}
        let response:Value=serde_json::from_str(&body(request)?).map_err(|e|e.to_string())?;
        response.get("data").cloned().ok_or_else(||"Unexpected Speedrun.com response.".to_owned())
    }).await.map_err(|e|e.to_string())?
}
pub fn same_name(a:&str,b:&str)->bool{a.trim().to_lowercase()==b.trim().to_lowercase()}
pub fn parse_registry(xml:&str)->Result<Vec<AutoSplitter>,String>{
    let doc=roxmltree::Document::parse(xml).map_err(|e|e.to_string())?;
    let root=doc.root_element();
    if !root.has_tag_name("AutoSplitters"){return Err("Unexpected Auto Splitter catalog.".into());}
    let mut result=Vec::new();
    for node in root.children().filter(|n|n.has_tag_name("AutoSplitter")){
        let val=|tag:&str| node.children().find(|n|n.has_tag_name(tag)).and_then(|n|n.text()).unwrap_or("").trim().to_owned();
        let names:Vec<String>=node.children().filter(|n|n.has_tag_name("Games"))
            .flat_map(|n|n.children().filter(|child|child.has_tag_name("Game")))
            .filter_map(|n|n.text()).map(str::trim).filter(|s|!s.is_empty()).map(str::to_owned).collect();
        let urls:Vec<String>=node.children().filter(|n|n.has_tag_name("URLs"))
            .flat_map(|n|n.children().filter(|child|child.has_tag_name("URL")))
            .filter_map(|n|n.text()).map(str::trim).filter(|s|!s.is_empty()).map(str::to_owned).collect();
        let kind=val("Type");
        let script_type=val("ScriptType");
        let description=val("Description");
        let website=val("Website");
        let website=(!website.is_empty()).then_some(website);
        if !names.is_empty(){result.push(AutoSplitter{names,description,kind,script_type,urls,website});}
    }
    if result.is_empty(){return Err("Auto Splitter catalog is empty.".into());}
    Ok(result)
}
pub fn registry()->Result<Arc<Vec<AutoSplitter>>,String>{
    static CACHE:OnceLock<Mutex<Option<(Instant,Arc<Vec<AutoSplitter>>)>>> = OnceLock::new();
    let cache=CACHE.get_or_init(||Mutex::new(None));
    // Serializes concurrent downloads, and caches successful lookups for an hour.
    let mut slot=cache.lock().map_err(|e|e.to_string())?;
    if let Some((when,data))=slot.as_ref(){if when.elapsed()<Duration::from_secs(3600){return Ok(data.clone());}}
    match body(agent().get(AUTOSPLITTER_XML)).and_then(|xml|parse_registry(&xml)){
        Ok(entries)=>{let entries=Arc::new(entries);*slot=Some((Instant::now(),entries.clone()));Ok(entries)}
        Err(error)=>slot.as_ref().map(|(_,data)|data.clone()).ok_or(error),
    }
}
pub fn autosplitter<'a>(entries:&'a [AutoSplitter],name:&str)->Option<&'a AutoSplitter>{
    // A game can be listed by several splitters. Prefer portable ASR/WASM
    // over legacy Windows ASL when both are available.
    entries.iter().filter(|e|e.names.iter().any(|n|same_name(n,name)))
        .max_by_key(|entry| entry.download().map(|(_,format)|format))
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn world_record_requests_are_limited_to_public_api_routes(){
        for path in ["games","games/game1","games/game1/categories","categories/cat1/variables","leaderboards/game1/category/cat1"]{
            assert!(valid_speedrun_path(path),"{path}");
        }
        for path in ["https://example.com","games/../runs","games/a?b=c","/games","runs","leaderboards/game1/category/","games/a%2fb"]{
            assert!(!valid_speedrun_path(path),"{path}");
        }
    }
    #[test]
    fn finds_alias_and_prefers_wasm(){
        let xml=r#"<AutoSplitters><AutoSplitter><Games><Game>Example</Game></Games><Description>Legacy</Description><URLs><URL>https://example.org/test.asl</URL></URLs></AutoSplitter><AutoSplitter><Games><Game>Example</Game><Game>Alias</Game></Games><Description>A &amp; B</Description><ScriptType>AutoSplittingRuntime</ScriptType><URLs><URL>https://example.org/test.wasm</URL></URLs></AutoSplitter></AutoSplitters>"#;
        let entries=parse_registry(xml).unwrap();
        assert_eq!(autosplitter(&entries," example ").unwrap().description,"A & B");
        assert!(autosplitter(&entries,"Alias").is_some());
        assert!(autosplitter(&entries,"missing").is_none());
        assert!(parse_registry("<foo/>").is_err());
    }
    #[test]
    fn uses_catalog_format_for_downloads_without_extensions(){
        let xml=r#"<AutoSplitters>
            <AutoSplitter><Games><Game>Example</Game></Games><Type>Component</Type>
                <URLs><URL>https://example.org/legacy.dll</URL></URLs></AutoSplitter>
            <AutoSplitter><Games><Game>Example</Game></Games><Type>Script</Type>
                <URLs><URL>https://example.org/raw</URL><URL>https://example.org/helper</URL></URLs></AutoSplitter>
            <AutoSplitter><Games><Game>Other</Game></Games><Type>Script</Type><ScriptType>AutoSplittingRuntime</ScriptType>
                <URLs><URL>https://example.org/latest</URL></URLs></AutoSplitter>
        </AutoSplitters>"#;
        let entries=parse_registry(xml).unwrap();
        assert_eq!(autosplitter(&entries,"Example").unwrap().download(),Some(("https://example.org/raw",SplitterFormat::Asl)));
        assert_eq!(autosplitter(&entries,"Other").unwrap().download(),Some(("https://example.org/latest",SplitterFormat::Wasm)));
        let mut entry=entries[1].clone();
        entry.urls.push("https://example.org/test.WASM?download=1".into());
        assert_eq!(entry.download(),Some(("https://example.org/test.WASM?download=1",SplitterFormat::Wasm)));
    }
}
