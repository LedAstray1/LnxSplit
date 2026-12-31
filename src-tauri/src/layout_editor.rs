// Native GTK layout editor, using an ordered document rather than visibility flags.
// A legacy component's XML is retained even when its renderer is not implemented.
use gtk::{glib, prelude::*};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{cell::{Cell,RefCell}, rc::Rc};
use tauri::{AppHandle, Emitter, Manager};

const MAX_COMPONENTS: usize = 128;
const AVAILABLE: &[(&str, &str)] = &[
    ("title", "Title"),
    ("splits", "Splits"),
    ("subsplits", "Subsplits"),
    ("timer", "Timer"),
    ("detailed", "Detailed Timer"),
    ("previous", "Previous Segment"),
    ("sum", "Sum of Best"),
    ("totalPlaytime", "Total Playtime"),
    ("worldRecord", "World Record"),
    ("graph", "Graph"),
    ("comparisonTime", "Comparison Time"),
    ("currentComparison", "Current Comparison"),
    ("delta", "Delta"),
    ("possibleTimeSave", "Possible Time Save"),
    ("runPrediction", "Run Prediction"),
    ("text", "Text"),
    ("separator", "Separator"),
    ("blank", "Blank Space"),
];

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutComponent {
    kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    legacy_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    legacy_xml: Option<String>,
    // Future component-specific configuration. Do not drop unknown fields
    // when reordering or editing a saved layout.
    #[serde(flatten)]
    extra: serde_json::Map<String, Value>,
}
impl LayoutComponent {
    fn new(kind: &str) -> Self {
        Self { kind: kind.into(), name: None, legacy_path: None, legacy_xml: None, extra: Default::default() }
    }
    pub(crate) fn kind(&self)->&str{&self.kind}
    pub(crate) fn settings(&self)->serde_json::Map<String,Value>{self.extra.get("settings").and_then(Value::as_object).cloned().unwrap_or_default()}
    pub(crate) fn set_settings(&mut self,values:serde_json::Map<String,Value>){self.extra.insert("settings".into(),Value::Object(values));}
    pub(crate) fn label(&self,current_comparison:&str) -> String {
        if self.kind=="runPrediction"{
            let settings=self.settings();
            let choice=settings.get("comparison").and_then(Value::as_str).unwrap_or("current");
            let comparison=if choice.is_empty()||choice=="current"{if current_comparison.is_empty(){"Personal Best"}else{current_comparison}}else{choice};
            return match comparison{
                "Personal Best"=>"Current Pace".into(),
                "Best Segments"=>"Best Possible Time".into(),
                "Average Segments"=>"Predicted Time".into(),
                "Worst Segments"=>"Worst Possible Time".into(),
                other=>format!("Current Pace ({})",other),
            };
        }
        if let Some((_, name)) = AVAILABLE.iter().find(|&&(kind, _)| kind == self.kind.as_str()) {
            name.to_string()
        } else {
            format!("{} (not supported yet)", self.name.as_deref().unwrap_or(&self.kind))
        }
    }
}

fn legacy_kind(path: &str) -> (&'static str, Option<&'static str>) {
    let file = path.rsplit(['/', '\\']).next().unwrap_or(path).to_ascii_lowercase();
    match file.as_str() {
        "livesplit.title.dll" => ("title", None),
        "livesplit.splits.dll" => ("splits", None),
        "livesplit.subsplits.dll" => ("subsplits", None),
        "livesplit.timer.dll" => ("timer", None),
        "livesplit.previoussegment.dll" => ("previous", None),
        "livesplit.sumofbest.dll" => ("sum", None),
        "livesplit.comparisontime.dll" => ("comparisonTime", None),
        "" | "livesplit.separator.dll" => ("separator", None),
        "livesplit.blankspace.dll" => ("blank", None),
        "livesplit.graph.dll" => ("graph", None),
        "livesplit.detailedtimer.dll" => ("detailed", None),
        "livesplit.currentcomparison.dll" => ("currentComparison", None),
        "livesplit.delta.dll" => ("delta", None),
        "livesplit.possibletimesave.dll" => ("possibleTimeSave", None),
        "livesplit.runprediction.dll" => ("runPrediction", None),
        "livesplit.text.dll" => ("text", None),
        "livesplit.totalplaytime.dll" => ("totalPlaytime", None),
        "livesplit.worldrecord.dll" => ("worldRecord", None),
        "pbchance.dll" => ("unsupported", Some("PB Chance")),
        _ => ("unsupported", None),
    }
}

// Parse the original .lsl structure, using the same DLL mapping as the
// livesplit-core legacy parser. Unlike that parser, retain unrecognized entries
// and the complete XML so later component/layout settings can be imported.
pub fn import_lsl(source: &str) -> Result<String, String> {
    let source = source.trim_start_matches('\u{feff}');
    let doc = roxmltree::Document::parse(source).map_err(|e| format!("Invalid LSL: {e}"))?;
    let root = doc.root_element();
    if !root.has_tag_name("Layout") { return Err("Not a LiveSplit layout (.lsl).".into()); }
    let components = root.children().find(|n| n.has_tag_name("Components")).ok_or("The layout has no Components element.")?;
    let mut result = Vec::new();
    for node in components.children().filter(|n| n.has_tag_name("Component")) {
        if result.len() >= MAX_COMPONENTS { return Err("Layout exceeds 128 components.".into()); }
        // A present but empty Path is LiveSplit's separator. A missing Path is
        // not a separator; preserve the unknown component instead.
        let path = node.children().find(|n| n.has_tag_name("Path"));
        let path_text = path.and_then(|n| n.text()).unwrap_or("").trim();
        let (kind, label) = if path.is_some() { legacy_kind(path_text) } else { ("unsupported", None) };
        let mut component = LayoutComponent::new(kind);
        if kind == "unsupported" {
            component.name = Some(label.map(str::to_owned).unwrap_or_else(|| {
                if path_text.is_empty() { "Unknown component".into() }
                else { path_text.rsplit(['/', '\\']).next().unwrap_or(path_text).into() }
            }));
        }
        component.legacy_path = path.map(|_| path_text.to_owned());
        component.legacy_xml = Some(source[node.range()].to_owned());
        result.push(component);
    }
    if result.is_empty() { return Err("The layout contains no components.".into()); }
    let mode = root.children().find(|n| n.has_tag_name("Mode")).and_then(|n| n.text()).unwrap_or("Vertical");
    let settings = root.children().find(|n| n.has_tag_name("Settings")).map(|n| source[n.range()].to_owned());
    serde_json::to_string(&json!({
        "version": 2,
        "components": result,
        "legacy": { "format": "lsl", "mode": mode, "settingsXml": settings,
            "source": source },
        "direction": "vertical"
    })).map_err(|e| e.to_string())
}

fn selected(tree: &gtk::TreeView) -> Option<i32> {
    let (model, iter) = tree.selection().selected()?;
    model.path(&iter)?.indices().first().copied()
}
fn select(tree: &gtk::TreeView, index: i32) {
    if index < 0 { return; }
    let path = gtk::TreePath::from_indicesv(&[index]);
    tree.selection().select_path(&path);
    tree.scroll_to_cell(Some(&path), None::<&gtk::TreeViewColumn>, false, 0.0, 0.0);
}
fn append(store: &gtk::ListStore, at: i32, component: &LayoutComponent,current_comparison:&str) {
    let iter = store.insert(at);
    store.set_value(&iter, 0, &component.label(current_comparison).to_value());
    store.set_value(&iter, 1, &serde_json::to_string(component).unwrap_or_default().to_value());
}
fn read_store(store: &gtk::ListStore) -> Result<Vec<LayoutComponent>, String> {
    let mut entries = Vec::new();
    for i in 0..store.iter_n_children(None) {
        let iter = store.iter_nth_child(None, i).ok_or("Invalid layout row.")?;
        let data = store.value(&iter, 1).get::<String>().map_err(|e| e.to_string())?;
        entries.push(serde_json::from_str(&data).map_err(|e| e.to_string())?);
    }
    Ok(entries)
}
fn sync_buttons(tree: &gtk::TreeView, store: &gtk::ListStore, add: &gtk::MenuButton, remove: &gtk::Button, up: &gtk::Button, down: &gtk::Button) {
    let count = store.iter_n_children(None);
    let row = selected(tree);
    add.set_sensitive(count < MAX_COMPONENTS as i32);
    remove.set_sensitive(row.is_some() && count > 1);
    up.set_sensitive(row.map(|i| i > 0).unwrap_or(false));
    down.set_sensitive(row.map(|i| i + 1 < count).unwrap_or(false));
}
fn move_row(tree: &gtk::TreeView, store: &gtk::ListStore, step: i32) {
    let Some(row) = selected(tree) else { return; };
    let next = row + step;
    if next < 0 || next >= store.iter_n_children(None) { return; }
    if let (Some(a), Some(b)) = (store.iter_nth_child(None, row), store.iter_nth_child(None, next)) {
        store.swap(&a, &b);
        select(tree, next);
    }
}
fn small_button(label: &str, tooltip: &str) -> gtk::Button {
    let button = gtk::Button::with_label(label);
    button.set_tooltip_text(Some(tooltip));
    button.set_size_request(36, 36);
    button
}

pub(crate) type GlobalSettings = serde_json::Map<String,Value>;
pub(crate) type Preview = Rc<dyn Fn(&[LayoutComponent],&GlobalSettings)>;
#[derive(Clone,Serialize,Deserialize)]
pub struct LayoutDraft { components:Vec<LayoutComponent>, global:GlobalSettings }
#[tauri::command]
pub async fn system_font(app:AppHandle)->Result<String,String>{
    let (send,receive)=futures_channel::oneshot::channel();
    app.run_on_main_thread(move||{
        let name=gtk::Settings::default().map(|s|s.property::<String>("gtk-font-name")).unwrap_or_else(||"Sans 10".to_owned());
        // Pango knows the boundary between a multi-word font family and its
        // optional style/size suffix. Return only the family, never the GTK
        // description as a CSS font-family.
        let desc=gtk::pango::FontDescription::from_string(&name);
        let family=desc.family().map(|f|f.to_string()).unwrap_or_else(||"system-ui".to_owned());
        let _=send.send(family);
    }).map_err(|e|e.to_string())?;
    receive.await.map_err(|_|"Unable to read GTK system font".to_owned())
}

#[derive(Clone,Serialize)]
struct LayoutPreview {
    session: u32,
    revision: u64,
    components: Vec<LayoutComponent>,
    global: GlobalSettings,
}

// Native GTK resizing is performed on the GTK thread itself. WebView IPC
// window commands can wait until the nested GTK modal loop has closed.
#[derive(Clone,Default,Deserialize)]
#[serde(rename_all="camelCase")]
pub struct PreviewGeometry {
    enabled: bool,
    screen_height: i32,
    #[serde(default)] screen_width: i32,
    heights: std::collections::HashMap<String,i32>,
    #[serde(default)] title: Option<TitleGeometry>,
}
#[derive(Clone,Debug,Deserialize)]
#[serde(rename_all="camelCase")]
struct TitleGeometry{has_icon:bool,categories:[bool;8]}
fn layout_font_pt(global:&GlobalSettings,role:&str,default:f64,max:f64)->f64{
    let system=global.get("useSystemFonts").and_then(Value::as_bool).unwrap_or(false);
    let size_key=format!("{}{}",role,if system{"SystemSize"}else{"FontSize"});
    let font_key=format!("{}Font",role);
    let pt=global.get(&size_key).and_then(Value::as_f64)
        .or_else(||if system{None}else{global.get(&font_key).and_then(Value::as_str).and_then(|v|v.split_whitespace().last()).and_then(|n|n.parse::<f64>().ok())});
    pt.filter(|n|n.is_finite()).unwrap_or(default).clamp(6.0,max)
}
const LAYOUT_TEXT_LINE_HEIGHT: f64 = 1.25;

fn metric_height(two_rows:bool,text:f64,value:f64)->i32{
    let size=if two_rows{text+value}else{text.max(value)};
    ((size*LAYOUT_TEXT_LINE_HEIGHT+8.0).ceil() as i32).max(if two_rows{48}else{28})
}
fn timer_font_scale(global:&GlobalSettings)->f64{
    layout_font_pt(global,"timer",36.0,72.0)*4.0/3.0/48.0
}
fn natural_preview_height(entries:&[LayoutComponent],geometry:&PreviewGeometry,global:&GlobalSettings)->i32{
    if !entries.iter().any(|c|AVAILABLE.iter().any(|(kind,_)|*kind==c.kind())){return (72.0*timer_font_scale(global).max(1.0)).ceil() as i32;}
    let mut height=0;
    let text=layout_font_pt(global,"text",12.0,30.0)*4.0/3.0;
    let time=layout_font_pt(global,"times",12.0,30.0)*4.0/3.0;
    for component in entries{
        let s=component.settings();
        let n=|key:&str,default:i32,min:i32,max:i32| s.get(key).and_then(Value::as_i64).unwrap_or(i64::from(default)).clamp(i64::from(min),i64::from(max)) as i32;
        let b=|key:&str,default:bool|s.get(key).and_then(Value::as_bool).unwrap_or(default);
        height+=match component.kind(){
            "splits"|"subsplits"=>{
                let total=n("total",if component.kind()=="subsplits"{8}else{10},1,200);let row=n("height",32,16,100);
                let header=if b("columnLabels",false){22}else{0};
                let separator=if total>1&&b("alwaysLast",true)&&b("lockLast",true)&&b("lastSeparator",true){1}else{0};
                let font_size=if b("twoRows",false){text+time}else{text.max(time)};
                let row=row.max((font_size*LAYOUT_TEXT_LINE_HEIGHT+2.0).ceil() as i32);
                total*row+header+separator
            },
            "previous"|"sum"|"comparisonTime"|"delta"|"possibleTimeSave"|"runPrediction"|"totalPlaytime"=>metric_height(b("twoRows",false),text,time),
            "title"=>{
                if let Some(title)=geometry.title.as_ref(){
                    let inherited=layout_font_pt(global,"text",12.0,30.0)*4.0/3.0;
                    let size=if b("overrideFont",false){s.get("font").and_then(Value::as_str).and_then(|f|f.split_whitespace().last()).and_then(|n|n.parse::<f64>().ok()).filter(|n|n.is_finite()).unwrap_or(12.0).mul_add(4.0/3.0,0.0).clamp(8.0,96.0)}else{inherited};
                    let mask=(b("showRegion",false) as usize)|((b("showPlatform",false) as usize)*2)|((b("showVariables",true) as usize)*4);
                    let game=b("showGame",true);let category=b("showCategory",true)&&title.categories[mask];
                    let lines=if b("singleLine",false){(game||category) as usize}else{game as usize+category as usize};
                    let icon=if b("showIcon",true)&&title.has_icon{36.0}else{0.0_f64};
                    ((lines as f64*size*LAYOUT_TEXT_LINE_HEIGHT+if lines>1{2.0}else{0.0}).max(size).max(icon)+10.0).ceil().max(28.0) as i32
                }else{geometry.heights.get("title").copied().unwrap_or(50)}
            },
            "text"=>{
                let inherited=layout_font_pt(global,"text",12.0,30.0)*4.0/3.0;
                let font=|side:&str|if b(&format!("{}OverrideFont",side),false){
                    s.get(&format!("{}Font",side)).and_then(Value::as_str).and_then(|f|f.split_whitespace().last()).and_then(|n|n.parse::<f64>().ok()).filter(|n|n.is_finite()).unwrap_or(12.0).mul_add(4.0/3.0,0.0).clamp(8.0,96.0)
                }else{inherited};
                metric_height(b("twoRows",false),font("left"),font("right"))
            },
            "graph"=>n("height",120,24,400),
            "currentComparison"|"worldRecord"=>metric_height(b("twoRows",false),text,text),
            "timer"=>(f64::from(n("height",72,30,180))*timer_font_scale(global).max(1.0)).ceil() as i32,
            "detailed"=>{
                let height=f64::from(n("height",120,65,260));
                let scale=timer_font_scale(global);
                let segment_ratio=f64::from(n("segmentSize",45,20,75))/100.0;
                let main_clock=((height-22.0)*(1.0-segment_ratio)).max(25.0)*scale*1.08;
                let segment_clock=((height-22.0)*segment_ratio).max(16.0)*scale*1.08;
                let font_size=|key:&str| s.get(key).and_then(Value::as_str)
                    .map(|font| font.split_whitespace().last().and_then(|pt|pt.parse::<f64>().ok())
                        .filter(|pt|pt.is_finite()).unwrap_or(12.0))
                    .unwrap_or(10.0).mul_add(4.0/3.0,0.0).clamp(8.0,96.0);
                let name=if b("showName",false){font_size("nameFont")*LAYOUT_TEXT_LINE_HEIGHT}else{0.0};
                let icon=if b("displayIcon",false){f64::from(n("iconSize",45,16,100))}else{0.0};
                let comparison=font_size("labelFont").max(font_size("timeFont"))*LAYOUT_TEXT_LINE_HEIGHT;
                let comparisons=if b("hideSecond",false){comparison}else{2.0*comparison+2.0};
                (height*scale.max(1.0)).max(name.max(icon).max(main_clock)+comparisons.max(segment_clock)+13.0).ceil() as i32
            },
            other=>geometry.heights.get(other).copied().unwrap_or(match other{"title"=>50,"separator"=>1,"blank"=>12,_=>0}).clamp(0,300),
        };
    }
    height.max(44)
}
fn layout_width(global:&GlobalSettings)->Option<i32>{
    global.get("layoutWidth").and_then(Value::as_i64).map(|v|v.clamp(220,32767) as i32)
}
fn layout_scale(global:&GlobalSettings)->f64{
    global.get("layoutScale").and_then(Value::as_f64).filter(|v|v.is_finite()&&*v>0.0).unwrap_or(1.0).clamp(0.001,1024.0)
}
fn max_height(geometry:&PreviewGeometry)->i32{if geometry.screen_height>=44{geometry.screen_height.min(32767)}else{32767}}
fn max_width(geometry:&PreviewGeometry)->i32{if geometry.screen_width>=220{geometry.screen_width.min(32767)}else{32767}}
fn scaled_height(natural:i32,scale:f64,limit:i32)->i32{(f64::from(natural)*scale).round().clamp(44.0,f64::from(limit)) as i32}
fn preview_height(entries:&[LayoutComponent],geometry:&PreviewGeometry,global:&GlobalSettings)->Option<i32>{
    geometry.enabled.then(||scaled_height(natural_preview_height(entries,geometry,global),layout_scale(global),max_height(geometry)))
}
fn aspect_size(width:i32,height:i32,ratio:f64,width_changed:bool,max_w:i32,max_h:i32)->(i32,i32){
    let width=width.clamp(220,max_w);let height=height.clamp(44,max_h);
    if !ratio.is_finite()||ratio<=0.0{return (width,height);}
    if width_changed{
        let low=220.max((44.0*ratio).ceil() as i32).min(max_w);
        let high=max_w.min((f64::from(max_h)*ratio).floor() as i32).max(low);
        let w=width.clamp(low,high);
        (w,(f64::from(w)/ratio).round().clamp(44.0,f64::from(max_h)) as i32)
    }else{
        let low=44.max((220.0/ratio).ceil() as i32).min(max_h);
        let high=max_h.min((f64::from(max_w)/ratio).floor() as i32).max(low);
        let h=height.clamp(low,high);
        ((f64::from(h)*ratio).round().clamp(220.0,f64::from(max_w)) as i32,h)
    }
}
fn make_preview(app:AppHandle,session:u32,parent:&gtk::ApplicationWindow,original:&[LayoutComponent],original_global:&GlobalSettings,geometry:PreviewGeometry)->Preview {
    let revision=Cell::new(0u64);
    let baseline=parent.size();
    let last=Cell::new((baseline.0,preview_height(original,&geometry,original_global).unwrap_or(baseline.1)));
    let parent=parent.downgrade();
    Rc::new(move|entries,global|{
        let next=revision.get()+1;revision.set(next);
        if let Some(height)=preview_height(entries,&geometry,global){
            if let Some(parent)=parent.upgrade(){
                let width=layout_width(global).unwrap_or_else(||parent.size().0);
                let size=(width,height);
                if size!=last.replace(size){crate::native_ui::resize_timer(&parent,width,height,220);}
            }
        }
        let _=app.emit_to("main","layout-preview",LayoutPreview{
            session,revision:next,components:entries.to_vec(),global:global.clone(),
        });
    })
}

// Size is an independent draft, so both this dialog and the outer Layout
// Editor can roll back live previews without touching persisted settings.
fn set_size_dialog(parent:&gtk::Dialog,entries:&[LayoutComponent],global:&mut GlobalSettings,geometry:&PreviewGeometry,preview:Preview){
    let original=global.clone();
    let natural=natural_preview_height(entries,geometry,&original);
    let max_w=max_width(geometry);let max_h=max_height(geometry);
    let initial_width=layout_width(&original).unwrap_or(320).clamp(220,max_w);
    let initial_height=scaled_height(natural,layout_scale(&original),max_h);
    let d=gtk::Dialog::with_buttons(Some("Set Layout Size"),Some(parent),gtk::DialogFlags::MODAL|gtk::DialogFlags::DESTROY_WITH_PARENT,
        &[("Cancel",gtk::ResponseType::Cancel),("OK",gtk::ResponseType::Ok)]);
    d.set_default_response(gtk::ResponseType::Ok);
    let grid=gtk::Grid::new();grid.set_row_spacing(8);grid.set_column_spacing(12);grid.set_border_width(12);
    let width=gtk::SpinButton::with_range(220.0,f64::from(max_w),1.0);width.set_value(f64::from(initial_width));width.set_numeric(true);
    let height=gtk::SpinButton::with_range(44.0,f64::from(max_h),1.0);height.set_value(f64::from(initial_height));height.set_numeric(true);
    for (row,name,spin) in [(0,"Width:",&width),(1,"Height:",&height)]{
        let label=gtk::Label::new(Some(name));label.set_xalign(0.0);grid.attach(&label,0,row,1,1);
        spin.set_hexpand(true);grid.attach(spin,1,row,1,1);
    }
    let keep=gtk::CheckButton::with_label("Keep Aspect Ratio");grid.attach(&keep,0,2,2,1);
    d.content_area().pack_start(&grid,true,true,0);
    let initial_scale=layout_scale(&original);
    let ratio=Rc::new(Cell::new(f64::from(initial_width)/f64::from(initial_height)));
    let guard=Rc::new(Cell::new(false));let draft=Rc::new(RefCell::new(original.clone()));
    {
        let ratio=ratio.clone();let w=width.clone();let h=height.clone();
        keep.connect_toggled(move|check|{if check.is_active(){ratio.set(w.value()/h.value());}});
    }
    let publish:Rc<dyn Fn(bool)>={
        let w=width.downgrade();let h=height.downgrade();let keep=keep.downgrade();let draft=draft.clone();
        let entries=entries.to_vec();let preview=preview.clone();let guard=guard.clone();let ratio=ratio.clone();
        Rc::new(move|width_changed|{
            if guard.replace(true){return;}
            let (Some(w),Some(h),Some(keep))=(w.upgrade(),h.upgrade(),keep.upgrade())else{guard.set(false);return;};
            let (mut width,mut height)=(w.value_as_int(),h.value_as_int());
            if keep.is_active(){
                (width,height)=aspect_size(width,height,ratio.get(),width_changed,max_w,max_h);
                w.set_value(f64::from(width));h.set_value(f64::from(height));
            }
            guard.set(false);
            let mut g=draft.borrow_mut();
            g.insert("layoutWidth".into(),json!(width));
            g.insert("layoutScale".into(),json!(if height==initial_height{initial_scale}else{f64::from(height)/f64::from(natural)}));
            preview(&entries,&g);
        })
    };
    {let publish=publish.clone();width.connect_value_changed(move |_|publish(true));}
    {let publish=publish.clone();height.connect_value_changed(move |_|publish(false));}
    d.show_all();width.grab_focus();
    let result=d.run();
    if result==gtk::ResponseType::Ok{
        width.update();height.update();
        *global=draft.borrow().clone();
    }else{preview(entries,&original);}
    unsafe{d.destroy()};
}
fn make_editor(parent: &gtk::ApplicationWindow, entries: Vec<LayoutComponent>, global:GlobalSettings, defaults:LayoutDraft, schemas: crate::timer_settings::Schemas, current_comparison:String, preview:Preview, geometry:PreviewGeometry, send: futures_channel::oneshot::Sender<Option<LayoutDraft>>) {
    let dialog = gtk::Dialog::builder().title("Layout Editor").transient_for(parent).modal(true)
        .destroy_with_parent(true).default_width(550).default_height(350).resizable(true).build();
    let body = gtk::Box::new(gtk::Orientation::Vertical, 12);
    body.set_border_width(12);
    dialog.content_area().pack_start(&body, true, true, 0);
    let row = gtk::Box::new(gtk::Orientation::Horizontal, 10);
    row.set_vexpand(true);
    body.pack_start(&row, true, true, 0);
    let tools = gtk::Box::new(gtk::Orientation::Vertical, 6);
    tools.set_valign(gtk::Align::Fill);
    row.pack_start(&tools, false, false, 0);

    let add = gtk::MenuButton::new();
    add.set_label("+");
    add.set_tooltip_text(Some("Add component"));
    add.set_size_request(36, 36);
    let remove = small_button("−", "Remove component");
    let up = small_button("↑", "Move up");
    let down = small_button("↓", "Move down");
    tools.pack_start(&add, false, false, 0);
    for button in [&remove, &up, &down] { tools.pack_start(button, false, false, 0); }
    let restore = gtk::Button::from_icon_name(Some("edit-undo-symbolic"),gtk::IconSize::Button);
    restore.set_tooltip_text(Some("Restore default layout"));
    restore.set_size_request(36,36);
    tools.pack_end(&restore,false,false,0);

    let store = gtk::ListStore::new(&[String::static_type(), String::static_type()]);
    for (i, component) in entries.iter().enumerate() { append(&store, i as i32, component,&current_comparison); }
    let tree = gtk::TreeView::with_model(&store);
    tree.set_headers_visible(false);
    tree.set_enable_search(false);
    tree.set_reorderable(true); // GTK ListStore DnD, moving entire rows (including XML/settings).
    tree.selection().set_mode(gtk::SelectionMode::Single);
    let text = gtk::CellRendererText::new();
    text.set_xpad(8); text.set_ypad(4);
    let column = gtk::TreeViewColumn::new();
    gtk::prelude::TreeViewColumnExt::pack_start(&column, &text, true);
    gtk::prelude::TreeViewColumnExt::add_attribute(&column, &text, "text", 0);
    tree.append_column(&column);
    let scroll = gtk::ScrolledWindow::new(None::<&gtk::Adjustment>, None::<&gtk::Adjustment>);
    scroll.set_policy(gtk::PolicyType::Never, gtk::PolicyType::Automatic);
    scroll.set_shadow_type(gtk::ShadowType::In);
    scroll.set_hexpand(true); scroll.set_vexpand(true); scroll.add(&tree);
    row.pack_start(&scroll, true, true, 0);

    // GTK inserts a row before filling its two columns. Wait until the model
    // is consistent; coalesce insert/delete/drag signals into one preview.
    // The settings notebook owns the preview while it is open.
    let global=Rc::new(RefCell::new(global));
    let suspended=Rc::new(Cell::new(false));
    let closed=Rc::new(Cell::new(false));
    let schedule_preview:Rc<dyn Fn()>={
        let s=store.downgrade();let preview=preview.clone();let global=global.clone();
        let suspended=suspended.clone();let closed=closed.clone();
        let queued=Rc::new(Cell::new(false));
        Rc::new(move||{
            if closed.get()||suspended.get()||queued.replace(true){return;}
            let s=s.clone();let p=preview.clone();let global=global.clone();let suspended=suspended.clone();let closed=closed.clone();let queued=queued.clone();
            glib::idle_add_local_once(move||{
                queued.set(false);
                if closed.get()||suspended.get(){return;}
                if let Some(s)=s.upgrade(){
                    if let Ok(entries)=read_store(&s){if !entries.is_empty(){p(&entries,&global.borrow());}}
                }
            });
        })
    };
    let p=schedule_preview.clone();store.connect_row_inserted(move|_,_,_|p());
    let p=schedule_preview.clone();store.connect_row_changed(move|_,_,_|p());
    let p=schedule_preview.clone();store.connect_row_deleted(move|_,_|p());
    let p=schedule_preview.clone();tree.connect_drag_end(move|_,_|p());

    // Only offered components are currently renderable. The plus menu is native GTK.
    let menu = gtk::Menu::new();
    for (category,kinds) in [
        ("Timer", &["detailed","timer"][..]), ("List", &["splits","subsplits"][..]),
        ("Information", &["comparisonTime","currentComparison","delta","possibleTimeSave","previous","runPrediction","sum","text","title","totalPlaytime","worldRecord"][..]), ("Media", &["graph"][..]),
        ("Control", &[][..]), ("Other", &["separator","blank"][..])
    ] {
        let parent=gtk::MenuItem::with_label(category);
        parent.set_sensitive(!kinds.is_empty());
        let sub=gtk::Menu::new();
        for &kind in kinds {
            let name=AVAILABLE.iter().find(|&&(k,_)|k==kind).map(|&(_,n)|n).unwrap_or(kind);
            let item=gtk::MenuItem::with_label(name);
            let t=tree.clone();let s=store.clone();let current=current_comparison.clone();
            item.connect_activate(move |_| {
                if s.iter_n_children(None)>=MAX_COMPONENTS as i32{return;}
                let i=s.iter_n_children(None);
                append(&s,i,&LayoutComponent::new(kind),&current);select(&t,i);
            });
            sub.append(&item);
        }
        parent.set_submenu(Some(&sub));menu.append(&parent);
    }
    menu.append(&gtk::SeparatorMenuItem::new());
    let more=gtk::MenuItem::with_label("Download More…");more.set_sensitive(false);menu.append(&more);
    menu.show_all(); add.set_popup(Some(&menu));

    // Use weak tree references in model signals to avoid widget/model cycles.
    let update: Rc<dyn Fn()> = {
        let t = tree.downgrade(); let s = store.downgrade();
        let a = add.downgrade(); let r = remove.downgrade(); let u = up.downgrade(); let d = down.downgrade();
        Rc::new(move || {
            if let (Some(t), Some(s), Some(a), Some(r), Some(u), Some(d)) = (t.upgrade(), s.upgrade(), a.upgrade(), r.upgrade(), u.upgrade(), d.upgrade()) {
                sync_buttons(&t, &s, &a, &r, &u, &d);
            }
        })
    };
    let update_selection = update.clone();
    tree.selection().connect_changed(move |_| update_selection());
    let update_insert = update.clone();
    store.connect_row_inserted(move |_, _, _| update_insert());
    let update_delete = update.clone();
    store.connect_row_deleted(move |_, _| update_delete());
    let update_drag = update.clone();
    tree.connect_drag_end(move |_, _| update_drag());

    let t = tree.clone(); let s = store.clone(); let u = update.clone();
    remove.connect_clicked(move |_| {
        if s.iter_n_children(None) <= 1 { return; }
        if let Some(i) = selected(&t) {
            if let Some(iter) = s.iter_nth_child(None, i) {
                s.remove(&iter);
                select(&t, i.min(s.iter_n_children(None) - 1));
                u();
            }
        }
    });
    let t = tree.clone(); let s = store.clone(); let u = update.clone();
    let p=schedule_preview.clone();up.connect_clicked(move |_| { move_row(&t, &s, -1); u(); p(); });
    let t = tree.clone(); let s = store.clone(); let u = update.clone();
    let p=schedule_preview.clone();down.connect_clicked(move |_| { move_row(&t, &s, 1); u(); p(); });

    {
        let parent=dialog.downgrade();let s=store.clone();let t=tree.clone();
        let g=global.clone();let p=preview.clone();let suspended=suspended.clone();
        let update=update.clone();let current=current_comparison.clone();
        restore.connect_clicked(move |_|{
            let Some(parent)=parent.upgrade()else{return;};
            let confirm=gtk::MessageDialog::new(Some(&parent),gtk::DialogFlags::MODAL|gtk::DialogFlags::DESTROY_WITH_PARENT,
                gtk::MessageType::Question,gtk::ButtonsType::None,"Restore default layout?");
            let no=confirm.add_button("No",gtk::ResponseType::No);
            no.style_context().remove_class("suggested-action");
            let yes=confirm.add_button("Yes",gtk::ResponseType::Yes);
            yes.style_context().add_class("suggested-action");
            confirm.set_default_response(gtk::ResponseType::Yes);
            let response=confirm.run();unsafe{confirm.destroy()};
            if response!=gtk::ResponseType::Yes{return;}
            // Replace the outer draft as one operation, preserving the saved
            // original until the editor's OK button is clicked.
            suspended.set(true);
            *g.borrow_mut()=defaults.global.clone();
            s.clear();
            for (i,c) in defaults.components.iter().enumerate(){append(&s,i as i32,c,&current);}
            select(&t,0);update();
            suspended.set(false);
            p(&defaults.components,&g.borrow());
        });
    }

    let footer = gtk::Box::new(gtk::Orientation::Horizontal, 8);
    let layout = gtk::Button::with_label("Layout");
    let size = gtk::Button::with_label("Set Size");
    let vertical = gtk::RadioButton::with_label("Vertical");
    let horizontal = gtk::RadioButton::with_label_from_widget(&vertical, "Horizontal");
    vertical.set_active(true);
    horizontal.set_sensitive(false);
    {
        let d=dialog.downgrade();let s=store.clone();let g=global.clone();let p=preview.clone();let geometry=geometry.clone();let suspended=suspended.clone();
        size.connect_clicked(move |_|{
            let Some(d)=d.upgrade()else{return;};let Ok(entries)=read_store(&s)else{return;};
            suspended.set(true);
            let mut values=g.borrow().clone();
            set_size_dialog(&d,&entries,&mut values,&geometry,p.clone());
            *g.borrow_mut()=values;
            suspended.set(false);
        });
    }
    let schemas=Rc::new(schemas);
    let edit:Rc<dyn Fn(Option<usize>)>={
        let d=dialog.downgrade();let s=store.clone();let schemas=schemas.clone();let p=preview.clone();let suspended=suspended.clone();let global=global.clone();let current=current_comparison.clone();
        Rc::new(move|index|{
            let Some(d)=d.upgrade()else{return;};
            let Ok(mut entries)=read_store(&s)else{return;};
            suspended.set(true);
            p(&entries,&global.borrow());
            let mut local_global=global.borrow().clone();
            if crate::timer_settings::edit(&d,&mut entries,&mut local_global,&schemas,index,p.clone(),&current){
                *global.borrow_mut()=local_global;
                for (i,c) in entries.iter().enumerate(){if let Some(iter)=s.iter_nth_child(None,i as i32){
                    s.set_value(&iter,1,&serde_json::to_string(c).unwrap_or_default().to_value());
                    s.set_value(&iter,0,&c.label(&current).to_value());
                }}
            }
            suspended.set(false);
            // The notebook may have been cancelled: restore the outer draft,
            // not the original saved layout, until the outer editor closes.
            p(&entries,&global.borrow());
        })
    };
    let e=edit.clone();layout.connect_clicked(move |_|e(None));
    let e=edit.clone();tree.connect_row_activated(move|_,path,_|e(path.indices().first().and_then(|i|usize::try_from(*i).ok())));
    footer.pack_start(&layout, false, false, 0);
    footer.pack_start(&size, false, false, 0);
    footer.pack_start(&horizontal, false, false, 0);
    footer.pack_start(&vertical, false, false, 0);
    let ok = gtk::Button::with_label("OK");
    let cancel = gtk::Button::with_label("Cancel");
    footer.pack_end(&cancel, false, false, 0);
    footer.pack_end(&ok, false, false, 0);
    body.pack_start(&footer, false, false, 0);
    let d = dialog.downgrade(); ok.connect_clicked(move |_| { if let Some(d) = d.upgrade() { d.response(gtk::ResponseType::Ok); } });
    let d = dialog.downgrade(); cancel.connect_clicked(move |_| { if let Some(d) = d.upgrade() { d.response(gtk::ResponseType::Cancel); } });

    let original_size=parent.size();
    let original_min_width=if geometry.enabled{220}else{120};
    let original_parent=parent.downgrade();
    let sender = Rc::new(RefCell::new(Some(send)));
    let response_sender = sender.clone();
    let c=closed.clone();let g=global.clone();
    dialog.connect_response(move |d, response| {
        let result = if response == gtk::ResponseType::Ok {
            match read_store(&store) {
                Ok(entries) if !entries.is_empty() => Some(LayoutDraft{components:entries,global:g.borrow().clone()}),
                _ => return,
            }
        } else { None };
        c.set(true);
        if result.is_none(){if let Some(p)=original_parent.upgrade(){crate::native_ui::resize_timer(&p,original_size.0,original_size.1,original_min_width);}}
        if let Some(send) = response_sender.borrow_mut().take() { let _ = send.send(result); }
        d.hide();
        let d = d.clone(); glib::idle_add_local_once(move || unsafe { d.destroy() });
    });
    let restore_parent=parent.downgrade();
    dialog.connect_destroy(move |_| {
        if !closed.get(){if let Some(p)=restore_parent.upgrade(){crate::native_ui::resize_timer(&p,original_size.0,original_size.1,original_min_width);}}
        closed.set(true);
        crate::native_ui::finish_modal_editor();
        if let Some(send) = sender.borrow_mut().take() { let _ = send.send(None); }
    });
    dialog.show_all();
    select(&tree, 0);
    update();
    tree.grab_focus();
}
#[tauri::command]
pub async fn open_layout_editor(app: AppHandle, components: Vec<LayoutComponent>, global:GlobalSettings, default_layout:LayoutDraft, schemas: crate::timer_settings::Schemas, session:u32, geometry:Option<PreviewGeometry>,current_comparison:Option<String>) -> Result<Option<LayoutDraft>, String> {
    if components.is_empty() || components.len() > MAX_COMPONENTS || default_layout.components.is_empty() || default_layout.components.len()>MAX_COMPONENTS { return Err("Choose between 1 and 128 layout components.".into()); }
    let (send, receive) = futures_channel::oneshot::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let Some(window) = handle.get_webview_window("main") else { let _ = send.send(None); return; };
        let Ok(parent) = window.gtk_window() else { let _ = send.send(None); return; };
        if !crate::native_ui::begin_modal_editor() { let _ = send.send(None); return; }
        let geometry=geometry.unwrap_or_default();
        let preview=make_preview(handle.clone(),session,&parent,&components,&global,geometry.clone());
        make_editor(&parent, components, global, default_layout, schemas, current_comparison.unwrap_or_else(||"Personal Best".into()),preview, geometry, send);
    }).map_err(|e| e.to_string())?;
    receive.await.map_err(|_| "Layout Editor closed unexpectedly.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn set_size_scaling_keeps_layout_height_automatic(){
        let geometry=PreviewGeometry{enabled:true,screen_height:1080,screen_width:1920,..Default::default()};
        let mut entries=vec![LayoutComponent::new("subsplits"),LayoutComponent::new("timer")];
        let mut global=GlobalSettings::new();
        let natural=natural_preview_height(&entries,&geometry,&global);
        global.insert("layoutWidth".into(),json!(322));
        global.insert("layoutScale".into(),json!(727.0/f64::from(natural)));
        assert_eq!(layout_width(&global),Some(322));
        assert_eq!(preview_height(&entries,&geometry,&global),Some(727));
        entries[0].set_settings([("total".into(),json!(6))].into_iter().collect());
        assert_eq!(preview_height(&entries,&geometry,&global),Some(scaled_height(natural-64,layout_scale(&global),1080)));
        assert_eq!(aspect_size(500,800,0.5,true,1000,1200),(500,1000));
        assert_eq!(aspect_size(400,200,0.5,false,1000,1200),(220,440));
        assert_eq!(aspect_size(900,800,0.5,true,1000,1200),(600,1200));
    }
    #[test]
    fn legacy_import_preserves_order_duplicates_settings_and_unknown_entries() {
        let xml = r#"<Layout version="1.8"><Mode>Horizontal</Mode><Settings><TextColor>FFFFFFFF</TextColor></Settings><Components>
          <Component><Path>LiveSplit.Timer.dll</Path><Settings><TimerHeight>50</TimerHeight></Settings></Component>
          <Component><Path>LiveSplit.Graph.dll</Path><Settings><Test>1</Test></Settings></Component>
          <Component><Path></Path><Settings/></Component>
          <Component><Path>LiveSplit.Timer.dll</Path><Settings><TimerHeight>70</TimerHeight></Settings></Component>
          <Component><Path>ThirdParty.Example.dll</Path></Component>
          <Component><Path>LiveSplit.DetailedTimer.dll</Path><Settings><Height>120</Height></Settings></Component>
        </Components></Layout>"#;
        let result: Value = serde_json::from_str(&import_lsl(xml).unwrap()).unwrap();
        assert_eq!(result["components"][0]["kind"], "timer");
        assert_eq!(result["components"][1]["kind"], "graph");
        assert_eq!(result["components"][4]["kind"], "unsupported");
        assert_eq!(result["components"][2]["kind"], "separator");
        assert_eq!(result["components"][3]["kind"], "timer");
        assert_eq!(result["components"][4]["legacyPath"], "ThirdParty.Example.dll");
        assert_eq!(result["components"][5]["kind"], "detailed");
        assert!(result["components"][3]["legacyXml"].as_str().unwrap().contains("70"));
        assert_eq!(result["legacy"]["mode"], "Horizontal");
        assert_eq!(result["direction"], "vertical");
        assert_eq!(result["legacy"]["source"], xml);
        assert!(import_lsl("<Run/>").is_err());
        assert!(import_lsl("<Layout><Components/></Layout>").is_err());
    }
    #[test]
    fn splits_and_subsplits_have_distinct_legacy_kinds() {
        assert_eq!(legacy_kind("Components/LiveSplit.SubSplits.dll").0,"subsplits");
        assert_eq!(legacy_kind("Components/LiveSplit.Splits.dll").0,"splits");
    }
    #[test]
    fn comparison_time_import_and_height() {
        assert_eq!(legacy_kind("Components/LiveSplit.ComparisonTime.dll").0,"comparisonTime");
        let geometry=PreviewGeometry{enabled:true,screen_height:1080,screen_width:1920,heights:Default::default(),title:None};
        let mut entries=vec![LayoutComponent::new("timer"),LayoutComponent::new("comparisonTime")];
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(72+28));
        entries[1].set_settings(json!({"twoRows":true}).as_object().unwrap().clone());
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(72+48));
    }
    #[test]
    fn current_comparison_import_and_height() {
        assert_eq!(legacy_kind("Components/LiveSplit.CurrentComparison.dll").0,"currentComparison");
        let geometry=PreviewGeometry{enabled:true,screen_height:1080,screen_width:1920,heights:Default::default(),title:None};
        let mut entries=vec![LayoutComponent::new("timer"),LayoutComponent::new("currentComparison")];
        let global=json!({"useSystemFonts":true,"textSystemSize":24,"timesSystemSize":30}).as_object().unwrap().clone();
        assert_eq!(preview_height(&entries,&geometry,&global),Some(72+48));
        entries[1].set_settings(json!({"twoRows":true}).as_object().unwrap().clone());
        assert_eq!(preview_height(&entries,&geometry,&global),Some(72+88));
    }
    #[test]
    fn delta_import_and_height() {
        assert_eq!(legacy_kind("Components/LiveSplit.Delta.dll").0,"delta");
        let geometry=PreviewGeometry{enabled:true,screen_height:1080,screen_width:1920,heights:Default::default(),title:None};
        let mut entries=vec![LayoutComponent::new("timer"),LayoutComponent::new("delta")];
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(100));
        entries[1].set_settings(json!({"twoRows":true}).as_object().unwrap().clone());
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(120));
    }
    #[test]
    fn possible_time_save_import_and_height() {
        assert_eq!(legacy_kind("Components/LiveSplit.PossibleTimeSave.dll").0,"possibleTimeSave");
        let geometry=PreviewGeometry{enabled:true,screen_height:1080,screen_width:1920,heights:Default::default(),title:None};
        let mut entries=vec![LayoutComponent::new("timer"),LayoutComponent::new("possibleTimeSave")];
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(100));
        entries[1].set_settings(json!({"twoRows":true}).as_object().unwrap().clone());
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(120));
    }
    #[test]
    fn previous_segment_and_separate_custom_font_sizes() {
        assert_eq!(legacy_kind("Components/LiveSplit.PreviousSegment.dll").0,"previous");
        let geometry=PreviewGeometry{enabled:true,screen_height:1080,screen_width:1920,heights:Default::default(),title:None};
        let mut entries=vec![LayoutComponent::new("timer"),LayoutComponent::new("previous")];
        let global=json!({"timerFont":"Sans Bold 36","timerFontSize":48,"textFont":"Sans 12","textFontSize":24,"timesFontSize":24}).as_object().unwrap().clone();
        assert_eq!(preview_height(&entries,&geometry,&global),Some(96+48));
        entries[1].set_settings(json!({"twoRows":true}).as_object().unwrap().clone());
        assert_eq!(preview_height(&entries,&geometry,&global),Some(96+88));
    }
    #[test]
    fn run_prediction_import_dynamic_name_and_height() {
        assert_eq!(legacy_kind("Components/LiveSplit.RunPrediction.dll").0,"runPrediction");
        let geometry=PreviewGeometry{enabled:true,screen_height:1080,screen_width:1920,heights:Default::default(),title:None};
        let mut entries=vec![LayoutComponent::new("timer"),LayoutComponent::new("runPrediction")];
        assert_eq!(entries[1].label("Personal Best"),"Current Pace");
        assert_eq!(entries[1].label("Best Segments"),"Best Possible Time");
        assert_eq!(entries[1].label("Average Segments"),"Predicted Time");
        assert_eq!(entries[1].label("Worst Segments"),"Worst Possible Time");
        assert_eq!(entries[1].label("Median Segments"),"Current Pace (Median Segments)");
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(100));
        entries[1].set_settings(json!({"twoRows":true,"comparison":"Balanced PB"}).as_object().unwrap().clone());
        assert_eq!(entries[1].label("Personal Best"),"Current Pace (Balanced PB)");
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(120));
    }
    #[test]
    fn text_import_and_font_height(){
        assert_eq!(legacy_kind("Components/LiveSplit.Text.dll").0,"text");
        let geometry=PreviewGeometry{enabled:true,screen_height:1080,screen_width:1920,heights:Default::default(),title:None};
        let mut entries=vec![LayoutComponent::new("timer"),LayoutComponent::new("text")];
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(100));
        entries[1].set_settings(json!({"twoRows":true,"leftOverrideFont":true,"leftFont":"Sans Bold 24"}).as_object().unwrap().clone());
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(72+68));
    }
    #[test]
    fn sum_of_best_import_and_live_height() {
        assert_eq!(legacy_kind("Components/LiveSplit.SumOfBest.dll").0,"sum");
        let geometry=PreviewGeometry{enabled:true,screen_height:1080,screen_width:1920,heights:Default::default(),title:None};
        let mut entries=vec![LayoutComponent::new("sum")];
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(44));
        entries[0].set_settings(json!({"twoRows":true}).as_object().unwrap().clone());
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(48));
        let global=json!({"textFontSize":24,"timesFontSize":24}).as_object().unwrap().clone();
        assert_eq!(preview_height(&entries,&geometry,&global),Some(88));
    }
    #[test]
    fn graph_import_and_live_height(){
        assert_eq!(legacy_kind("Components/LiveSplit.Graph.dll").0,"graph");
        let geometry=PreviewGeometry{enabled:true,screen_height:1080,screen_width:1920,heights:Default::default(),title:None};
        let mut entries=vec![LayoutComponent::new("graph")];
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(120));
        entries[0].set_settings(json!({"height":150}).as_object().unwrap().clone());
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(150));
    }
    #[test]
    fn world_record_import_and_live_height(){
        assert_eq!(legacy_kind("Components/LiveSplit.WorldRecord.dll").0,"worldRecord");
        let geometry=PreviewGeometry{enabled:true,screen_height:1080,screen_width:1920,heights:Default::default(),title:None};
        let mut entries=vec![LayoutComponent::new("worldRecord")];
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(44));
        entries[0].set_settings(json!({"twoRows":true}).as_object().unwrap().clone());
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(48));
        let global=json!({"textFontSize":12,"timesFontSize":30}).as_object().unwrap().clone();
        assert_eq!(preview_height(&entries,&geometry,&global),Some(48));
    }
    #[test]
    fn total_playtime_import_and_live_height(){
        assert_eq!(legacy_kind("Components/LiveSplit.TotalPlaytime.dll").0,"totalPlaytime");
        let geometry=PreviewGeometry{enabled:true,screen_height:1080,screen_width:1920,heights:Default::default(),title:None};
        let mut entries=vec![LayoutComponent::new("totalPlaytime")];
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(44));
        entries[0].set_settings(json!({"twoRows":true}).as_object().unwrap().clone());
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(48));
    }
    #[test]
    fn title_height_tracks_lines_font_and_icon(){
        let geometry=PreviewGeometry{enabled:true,screen_height:1080,screen_width:1920,heights:Default::default(),title:Some(TitleGeometry{has_icon:true,categories:[true;8]})};
        let mut entries=vec![LayoutComponent::new("timer"),LayoutComponent::new("title")];
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(72+52));
        entries[1].set_settings(json!({"singleLine":true}).as_object().unwrap().clone());
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(72+46));
        entries[1].set_settings(json!({"singleLine":true,"showIcon":false}).as_object().unwrap().clone());
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(72+30));
    }
    #[test]
    fn native_preview_reserves_requested_rows_and_fixed_components() {
        let geometry=PreviewGeometry{enabled:true,screen_height:1080,screen_width:1920,heights:[("title".to_string(),50)].into_iter().collect(),title:None};
        let mut entries=vec![LayoutComponent::new("title"),LayoutComponent::new("subsplits"),LayoutComponent::new("timer")];
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(50+8*32+1+72));
        entries[1].set_settings(json!({"total":12,"height":32,"columnLabels":true}).as_object().unwrap().clone());
        assert_eq!(preview_height(&entries,&geometry,&GlobalSettings::new()),Some(50+12*32+22+1+72));
        assert_eq!(preview_height(&entries,&PreviewGeometry{enabled:false,..geometry},&GlobalSettings::new()),None);
    }

}
