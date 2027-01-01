// Native GTK splits editor. The livesplit-core Run Editor is the sole source
// of truth; a clone is edited and is committed only when the user presses OK.
use crate::{safe_to_replace, view, Shared, View, catalog_ui::{CatalogUi,Picker}};
use gtk::{gdk, gdk_pixbuf, glib, prelude::*};
use livesplit_core::{Run, Segment, TimeSpan, TimingMethod, run::Editor, settings::Image as RunImage};
use std::{cell::{Cell, RefCell}, collections::BTreeMap, rc::Rc};
use tauri::{AppHandle, Manager, State};
use futures_channel::oneshot;

mod additional_info;

#[derive(Clone)]
enum Column { Icon, Name, Split, Segment, Best, Comparison(String) }

impl Column{
    fn at(index:usize,e:&Editor)->Option<Self>{
        match index{
            0=>Some(Self::Icon),1=>Some(Self::Name),2=>Some(Self::Split),
            3=>Some(Self::Segment),4=>Some(Self::Best),
            _=>e.custom_comparisons().iter().filter(|name|name.as_str()!="Personal Best")
                .nth(index-5).cloned().map(Self::Comparison),
        }
    }
    fn clear(&self,e:&mut Editor){
        let mut segment=e.active_segment();
        match self{
            Self::Icon=>segment.remove_icon(),
            Self::Name=>segment.set_name(""),
            Self::Split=>segment.set_split_time(None),
            Self::Segment=>segment.set_segment_time(None),
            Self::Best=>segment.set_best_segment_time(None),
            Self::Comparison(name)=>segment.set_comparison_time(name,None),
        }
    }
}

// GtkTreeSelection selects rows, not cells. Keep cell selection separate from
// the core editor's segment selection; the last row is the active cell.
#[derive(Clone, Debug, PartialEq, Eq)]
struct CellSelection {
    column: usize,
    rows: Vec<usize>,
    anchor: usize,
}
impl Default for CellSelection {
    fn default()->Self{Self{column:0,rows:vec![0],anchor:0}}
}
impl CellSelection {
    fn choose(&mut self,row:usize,column:usize,extend:bool,toggle:bool){
        if self.column!=column||(!extend&&!toggle){
            self.column=column;self.rows=vec![row];self.anchor=row;
        }else if extend{
            self.rows=(self.anchor.min(row)..=self.anchor.max(row)).filter(|&i|i!=row).collect();
            self.rows.push(row);
        }else{
            if let Some(pos)=self.rows.iter().position(|&i|i==row){
                if self.rows.len()>1{self.rows.remove(pos);}
            }else{self.rows.push(row);}
            self.anchor=*self.rows.last().unwrap_or(&row);
        }
    }
    fn contains(&self,row:usize,column:usize)->bool{
        self.column==column&&self.rows.contains(&row)
    }
    fn active(&self)->Option<usize>{self.rows.last().copied()}
}
fn tab_cell(row:usize,column:usize,last_row:usize,last_column:usize,backward:bool)->(usize,usize){
    if backward{
        if row>0{(row-1,column)}
        else{(last_row,if column>0{column-1}else{last_column})}
    }else if row<last_row{(row+1,column)}
    else{(0,if column<last_column{column+1}else{0})}
}

fn tab_direction(event:&gdk::EventKey)->Option<bool>{
    use gdk::{keys::constants as key, ModifierType as Mod};
    if event.state().intersects(Mod::CONTROL_MASK|Mod::MOD1_MASK|Mod::SUPER_MASK|Mod::META_MASK){return None;}
    match event.keyval(){
        key::Tab|key::KP_Tab=>Some(event.state().contains(Mod::SHIFT_MASK)),
        key::ISO_Left_Tab=>Some(true),
        _=>None,
    }
}

// Clipboard rows are read in visual order, independently of the active row.
fn ordered_rows(selection:&CellSelection,len:usize)->Vec<usize>{
    let mut rows:Vec<_>=selection.rows.iter().copied().filter(|&i|i<len).collect();
    rows.sort_unstable();rows.dedup();rows
}
fn paste_rows(selection:&CellSelection,len:usize,count:usize)->Result<Vec<usize>,String>{
    let rows=ordered_rows(selection,len);
    if rows.is_empty()||count==0{return Ok(Vec::new());}
    if count==1||count==rows.len(){return Ok(rows);}
    if rows.len()==1{
        let start=rows[0];
        if count<=len-start{return Ok((start..start+count).collect());}
        return Err("The pasted cells would extend beyond the last segment.".into());
    }
    Err("Select one starting cell or the same number of cells as the clipboard.".into())
}
fn clipboard_lines(text:&str)->Vec<&str>{
    // A final line ending terminates the last value, not another row.
    if text.is_empty(){vec![""]}else{text.split_terminator('\n').map(|line|line.strip_suffix('\r').unwrap_or(line)).collect()}
}
fn selected_text(tree:&gtk::TreeView,selection:&CellSelection)->Option<String>{
    let model=tree.model()?;
    let mut lines=Vec::new();
    for row in ordered_rows(selection,model.iter_n_children(None).max(0) as usize){
        let iter=model.iter(&path_for(row))?;
        let value=model.value(&iter,selection.column as i32).get::<String>().ok()?;
        lines.push(value);
    }
    if lines.is_empty(){return None;}
    // A final delimiter preserves an empty last cell on multi-row copy.
    if lines.len()==1{lines.pop()}else{Some(lines.join("\n")+"\n")}
}
enum PasteValue { Name(String), Time(Option<TimeSpan>), Icon(RunImage) }
fn prepare_text_paste(column:&Column,selection:&CellSelection,len:usize,text:&str)->Result<Vec<(usize,PasteValue)>,String>{
    let lines=clipboard_lines(text);
    let rows=paste_rows(selection,len,lines.len())?;
    rows.into_iter().enumerate().map(|(i,row)|{
        let text=lines[if lines.len()==1{0}else{i}];
        let value=match column{
            Column::Name=>PasteValue::Name(text.to_owned()),
            Column::Icon=>return Err("Select a name or time cell to paste text.".into()),
            _=>{
                let text=text.trim();
                let value=if matches!(text,"—"|"–"|"-"){None}else{
                    TimeSpan::parse_opt(&text.replace('−',"-")).map_err(|_|format!("Invalid time in clipboard: {text}"))?
                };
                PasteValue::Time(value)
            }
        };
        Ok((row,value))
    }).collect()
}
fn apply_paste(e:&mut Editor,column:&Column,values:Vec<(usize,PasteValue)>){
    let mut rows=Vec::new();
    for (row,value) in values{
        if row>=e.run().segments().len(){continue;}
        e.select_only(row);rows.push(row);
        let mut segment=e.active_segment();
        match (column,value){
            (Column::Name,PasteValue::Name(text))=>segment.set_name(text.as_str()),
            (Column::Split,PasteValue::Time(time))=>segment.set_split_time(time),
            (Column::Segment,PasteValue::Time(time))=>segment.set_segment_time(time),
            (Column::Best,PasteValue::Time(time))=>segment.set_best_segment_time(time),
            (Column::Comparison(name),PasteValue::Time(time))=>segment.set_comparison_time(name,time),
            (Column::Icon,PasteValue::Icon(image)) if image.is_empty()=>segment.remove_icon(),
            (Column::Icon,PasteValue::Icon(image))=>segment.set_icon(image),
            _=>{}
        }
    }
    if let Some((&first,rest))=rows.split_first(){
        e.select_only(first);for &row in rest{e.select_additionally(row);}
    }
}
fn has_best_history(e:&Editor,method:TimingMethod,rows:&[usize])->bool{
    rows.iter().any(|&i|e.run().segments().get(i).map(|segment|
        segment.segment_history().iter().any(|(_,time)|time[method].is_some())
    ).unwrap_or(false))
}
// Clear only the selected column; use core setters so dependent segment/split
// times and comparisons remain consistent, and preserve the row selection.
fn clear_cells(e:&mut Editor,method:TimingMethod,selection:&CellSelection){
    if e.selected_timing_method()!=method{return;}
    let Some(column)=Column::at(selection.column,e)else{return;};
    let rows:Vec<_>=selection.rows.iter().copied().filter(|&i|i<e.run().segments().len()).collect();
    for &i in &rows{
        e.select_only(i);
        column.clear(e);
    }
    if let Some((&first,rest))=rows.split_first(){
        e.select_only(first);
        for &i in rest{e.select_additionally(i);}
    }
}
thread_local! {
    static ACTIVE_EDITOR: RefCell<Option<Rc<Ui>>> = RefCell::new(None);
    static ICON_MENU: RefCell<Option<gtk::Menu>> = RefCell::new(None);
}
struct Ui {
    editor: RefCell<Option<Editor>>,
    variable_drafts: RefCell<VariableDrafts>,
    dialog: gtk::Dialog,
    real: gtk::TreeView,
    game: gtk::TreeView,
    updating: Cell<bool>,
    edit_at_end: Cell<bool>,
    tab_after_edit: Cell<Option<bool>>,
    selection: RefCell<CellSelection>,
    game_name: gtk::Entry,
    category: gtk::Entry,
    offset: gtk::Entry,
    attempts: gtk::Entry,
    icon: gtk::Image,
    up: gtk::Button,
    down: gtk::Button,
    remove: gtk::Button,
    toolbar: gtk::Box,
    catalog: Rc<CatalogUi>,
}

type VariableDrafts = BTreeMap<(String, String), Vec<(String, String)>>;

fn set_run_identity(editor:&mut Editor,drafts:&mut VariableDrafts,game:&str,category:&str){
    let key=|game:&str,category:&str|(game.trim().to_lowercase(),category.trim().to_lowercase());
    let previous=key(editor.run().game_name(),editor.run().category_name());
    let next=key(game,category);
    let changed=previous!=next;
    if changed {
        let values:Vec<_>=editor.run().metadata().speedrun_com_variables()
            .map(|(name,value)|(name.to_string(),value.to_string())).collect();
        for (name,_) in &values { editor.remove_speedrun_com_variable(name); }
        if !values.is_empty(){drafts.insert(previous,values);}
    }
    if editor.run().game_name()!=game{editor.set_game_name(game);}
    if editor.run().category_name()!=category{editor.set_category_name(category);}
    if !changed{return;}
    if let Some(values)=drafts.remove(&next) {
        for (name,value) in values { editor.set_speedrun_com_variable(name,value); }
    }
}
fn label(text: &str) -> gtk::Label {
    let l=gtk::Label::new(Some(text)); l.set_xalign(0.0); l
}
fn entry(text: &str) -> gtk::Entry {
    let e=gtk::Entry::new(); e.set_text(text); e.set_hexpand(true); e
}
fn add_field(grid: &gtk::Grid, name: &str, widget: &impl IsA<gtk::Widget>, row: i32, col: i32) {
    grid.attach(&label(name),col,row,1,1); grid.attach(widget,col+1,row,1,1);
}
fn dialog_message(parent: &gtk::Dialog, kind: gtk::MessageType, buttons: gtk::ButtonsType, message: &str) -> gtk::ResponseType {
    let d=gtk::MessageDialog::new(Some(parent),gtk::DialogFlags::MODAL | gtk::DialogFlags::DESTROY_WITH_PARENT,kind,buttons,message);
    let answer=d.run();
    unsafe{d.destroy()};
    answer
}
fn error(ui:&Ui, text:&str) { dialog_message(&ui.dialog,gtk::MessageType::Error,gtk::ButtonsType::Ok,text); }
fn confirm(ui:&Ui,text:&str)->bool {dialog_message(&ui.dialog,gtk::MessageType::Question,gtk::ButtonsType::YesNo,text)==gtk::ResponseType::Yes}
fn ask_text(ui:&Ui,title:&str,initial:&str)->Option<String> {
    let d=gtk::Dialog::builder().title(title).transient_for(&ui.dialog).modal(true).destroy_with_parent(true).default_width(350).build();
    d.add_button("Cancel",gtk::ResponseType::Cancel); d.add_button("OK",gtk::ResponseType::Ok);
    d.set_default_response(gtk::ResponseType::Ok);
    let e=entry(initial);e.set_activates_default(true);e.set_margin_start(12);e.set_margin_end(12);e.set_margin_top(12);e.set_margin_bottom(12);
    d.content_area().pack_start(&e,true,true,0);d.show_all();
    let response=d.run();let name=e.text().trim().to_string();unsafe{d.destroy()};
    (response==gtk::ResponseType::Ok&&!name.is_empty()).then_some(name)
}
fn file(ui:&Ui,title:&str,pattern:&str)->Option<std::path::PathBuf>{
    let d=gtk::FileChooserDialog::with_buttons(Some(title),Some(&ui.dialog),gtk::FileChooserAction::Open,&[("Cancel",gtk::ResponseType::Cancel),("Open",gtk::ResponseType::Accept)]);
    let filter=gtk::FileFilter::new();filter.set_name(Some(if pattern=="*.lss"{"LiveSplit splits"}else{"Image files"}));
    if pattern=="*.lss"{filter.add_pattern(pattern);}else{
        // GPatternSpec is case-sensitive; include all case combinations for
        // the five supported extensions, including mixed-case filenames.
        for extension in ["bmp","jpg","gif","jpeg","png"]{
            for mask in 0..(1usize << extension.len()){
                let suffix:String=extension.bytes().enumerate().map(|(i,b)| {
                    if mask & (1 << i)!=0{b.to_ascii_uppercase() as char}else{b as char}
                }).collect();
                filter.add_pattern(&format!("*.{suffix}"));
            }
        }
    }
    d.add_filter(filter);
    let response=d.run();let path=if response==gtk::ResponseType::Accept{d.filename()}else{None};unsafe{d.destroy()};path
}
fn original_pixbuf(image:&RunImage)->Option<gdk_pixbuf::Pixbuf>{
    if image.is_empty(){return None;}
    let loader=gdk_pixbuf::PixbufLoader::new();
    if loader.write(image.data()).is_err(){let _=loader.close();return None;}
    if loader.close().is_err(){return None;}
    loader.pixbuf()
}
fn pixbuf(image:&RunImage,size:i32)->Option<gdk_pixbuf::Pixbuf>{
    let p=original_pixbuf(image)?;let w=p.width().max(1);let h=p.height().max(1);
    let factor=(size as f64/w.max(h) as f64).min(1.0);
    p.scale_simple((w as f64*factor).round().max(1.0) as i32,(h as f64*factor).round().max(1.0) as i32,gdk_pixbuf::InterpType::Bilinear)
}
fn read_image(ui:&Ui)->Option<RunImage>{
    let path=file(ui,"Choose an icon","images")?;
    match std::fs::read(path){
        Ok(bytes) if bytes.len()<=16*1024*1024=>{
            let image=RunImage::new(&bytes);
            if pixbuf(&image,32).is_some(){Some(image)}else{error(ui,"The selected file is not a supported image.");None}
        }
        _=>{error(ui,"Could not read the image (maximum size: 16 MiB).");None}
    }
}
// None denotes the game icon; otherwise a segment at the clicked row.
type IconTarget=Option<(TimingMethod,usize)>;
fn change_icon(ui:&Rc<Ui>,target:IconTarget,image:Option<RunImage>){
    ui.mutate(|e|match target{
        None=>match image{Some(image)=>e.set_game_icon(image),None=>e.remove_game_icon()},
        Some((method,index))=>{
            if index>=e.run().segments().len(){return;}
            e.select_timing_method(method);e.select_only(index);
            match image{Some(image)=>e.active_segment().set_icon(image),None=>e.active_segment().remove_icon()}
        }
    });
}
fn close_icon_menu(){
    let old=ICON_MENU.with(|m|m.borrow_mut().take());
    if let Some(menu)=old{menu.popdown();if menu.attach_widget().is_some(){menu.detach();}}
}
fn icon_menu(ui:&Rc<Ui>,widget:&impl IsA<gtk::Widget>,event:&gdk::EventButton,target:IconTarget){
    close_icon_menu();
    let menu=gtk::Menu::new();
    let has_icon={
        let slot=ui.editor.borrow();let Some(e)=slot.as_ref()else{return;};
        match target{
            None=>!e.game_icon().is_empty(),
            Some((_,i))=>e.run().segments().get(i).map(|s|!s.icon().is_empty()).unwrap_or(false),
        }
    };
    let set=gtk::MenuItem::with_label("Set Icon");let remove=gtk::MenuItem::with_label("Remove Icon");
    remove.set_sensitive(has_icon);
    let weak=Rc::downgrade(ui);
    set.connect_activate(move|_|{
        let weak=weak.clone();glib::idle_add_local_once(move||{if let Some(ui)=weak.upgrade(){if let Some(image)=read_image(&ui){change_icon(&ui,target,Some(image));}}});
    });
    let weak=Rc::downgrade(ui);
    remove.connect_activate(move|_|{if let Some(ui)=weak.upgrade(){change_icon(&ui,target,None);}});
    menu.append(&set);menu.append(&remove);set.show();remove.show();
    menu.set_attach_widget(Some(widget));
    menu.connect_deactivate(|menu|{
        ICON_MENU.with(|slot|{
            if slot.borrow().as_ref()==Some(menu){
                let old=slot.borrow_mut().take();
                glib::idle_add_local_once(move||{if let Some(m)=old{if m.attach_widget().is_some(){m.detach();}}});
            }
        });
    });
    ICON_MENU.with(|slot|*slot.borrow_mut()=Some(menu.clone()));
    menu.popup_at_pointer(Some(event));
}
fn tree()->gtk::TreeView{
    let t=gtk::TreeView::new();t.set_headers_visible(true);t.set_grid_lines(gtk::TreeViewGridLines::Both);
    t.set_activate_on_single_click(false);
    t.set_enable_search(false);t.selection().set_mode(gtk::SelectionMode::None);t.set_hexpand(true);t.set_vexpand(true);
    // GTK3 paints its grid with the top border color of the treeview style.
    // Keep the native background, but make the grid visible
    // even in themes whose default grid color matches the background.
    let provider=gtk::CssProvider::new();
    let css=b"treeview.view { -GtkTreeView-grid-line-width: 1; -GtkTreeView-grid-line-pattern: ''; border-top-color: alpha(currentColor, 0.36); outline-style: none; outline-width: 0px; outline-color: transparent; } treeview.view:focus { outline-style: none; outline-width: 0px; outline-color: transparent; }";
    if provider.load_from_data(css).is_ok(){
        t.style_context().add_provider(&provider,gtk::STYLE_PROVIDER_PRIORITY_APPLICATION);
    }
    t

}
fn scrolled(t:&gtk::TreeView)->gtk::ScrolledWindow{
    let s=gtk::ScrolledWindow::new(None::<&gtk::Adjustment>,None::<&gtk::Adjustment>);
    s.set_policy(gtk::PolicyType::Automatic,gtk::PolicyType::Automatic);s.set_hexpand(true);s.set_vexpand(true);s.add(t);s
}
fn row_index(path:&gtk::TreePath)->Option<usize>{path.indices().first().and_then(|i|usize::try_from(*i).ok())}
fn path_for(index:usize)->gtk::TreePath{gtk::TreePath::from_indicesv(&[index as i32])}
// Use theme selection colors only on the chosen cell(s), not the row.
fn bind_cell(ui:&Rc<Ui>,tree:&gtk::TreeView,column:&gtk::TreeViewColumn,renderer:&impl IsA<gtk::CellRenderer>,index:i32){
    let weak=Rc::downgrade(ui);let tree=tree.downgrade();
    gtk::prelude::TreeViewColumnExt::set_cell_data_func(column,renderer,Some(Box::new(move|_,cell,model,iter|{
        let value=model.value(iter,index);
        if let Some(text)=cell.downcast_ref::<gtk::CellRendererText>(){
            let value=value.get::<String>().unwrap_or_default();
            text.set_text(Some(&value));
        }else if let Some(icon)=cell.downcast_ref::<gtk::CellRendererPixbuf>(){
            let value=value.get::<Option<gdk_pixbuf::Pixbuf>>().ok().flatten();
            icon.set_pixbuf(value.as_ref());
        }
        let selected=model.path(iter).as_ref().and_then(row_index).map(|row|{
            weak.upgrade().map(|ui|ui.selection.borrow().contains(row,index as usize)).unwrap_or(false)
        }).unwrap_or(false);
        if let (true,Some(tree))=(selected,tree.upgrade()){
            let context=tree.style_context();
            let normal=context.color(gtk::StateFlags::NORMAL);
            let (bg,fg)=match (context.lookup_color("theme_selected_bg_color"),context.lookup_color("theme_selected_fg_color")){
                (Some(bg),Some(fg)) if bg.alpha()>0.0=>(bg,fg),
                _=>{let mut bg=normal;bg.set_alpha(0.22);(bg,context.color(gtk::StateFlags::NORMAL))}
            };
            cell.set_cell_background_rgba(Some(&bg));
            cell.set_cell_background_set(true);
            if let Some(text)=cell.downcast_ref::<gtk::CellRendererText>(){
                text.set_foreground_rgba(Some(&fg));text.set_foreground_set(true);
            }
        }else{
            cell.set_cell_background_set(false);
            if let Some(text)=cell.downcast_ref::<gtk::CellRendererText>(){text.set_foreground_set(false);}
        }
    })));
}
fn make_text_column(ui:&Rc<Ui>,tree:&gtk::TreeView,title:&str,index:i32,kind:Column,method:TimingMethod){
    let renderer=gtk::CellRendererText::new();
    // Only a double click or F2 starts inline editing.
    renderer.set_editable(false);
    renderer.set_xalign(if matches!(&kind,Column::Name){0.0}else{1.0});
    renderer.set_xpad(8);
    let column=gtk::TreeViewColumn::new();column.set_title(title);column.set_resizable(true);
    column.set_min_width(if matches!(&kind,Column::Name){180}else{100});
    if matches!(&kind,Column::Name){column.set_expand(true);}
    gtk::prelude::TreeViewColumnExt::pack_start(&column,&renderer,true);bind_cell(ui,tree,&column,&renderer,index);
    let weak=Rc::downgrade(ui);
    renderer.connect_editing_started(move|_,editable,_|{
        let Some(ui)=weak.upgrade()else{return;};
        let at_end=ui.edit_at_end.replace(false);
        let Some(entry)=editable.downcast_ref::<gtk::Entry>()else{return;};
        if at_end{
            let entry=entry.downgrade();
            // GTK focuses and selects the entry after editing-started.
            glib::idle_add_local_once(move||{
                if let Some(entry)=entry.upgrade().filter(|entry|entry.has_focus()){
                    let end=entry.text().chars().count() as i32;
                    entry.set_position(end);
                    entry.select_region(end,end);
                }
            });
        }
        let weak=Rc::downgrade(&ui);
        entry.connect_key_press_event(move|entry,event|{
            let Some(backward)=tab_direction(event)else{return glib::Propagation::Proceed;};
            let Some(ui)=weak.upgrade()else{return glib::Propagation::Proceed;};
            ui.tab_after_edit.set(Some(backward));
            entry.editing_done();
            entry.remove_widget();
            ui.tab_after_edit.set(None);
            glib::Propagation::Stop
        });
    });
    let weak=Rc::downgrade(ui);
    renderer.connect_edited(move|_,path,text|{
        let Some(ui)=weak.upgrade()else{return;};
        let Some(i)=row_index(&path)else{return;};
        let tab=ui.tab_after_edit.take();
        if matches!(&kind,Column::Best)&&text.trim().is_empty(){
            let has_history=ui.editor.borrow().as_ref().map(|e|has_best_history(e,method,&[i])).unwrap_or(false);
            if has_history&&!confirm(&ui,"Clearing Best Segment can remove segment history entries. If a Personal Best time exists, the best time may be restored from it. Continue?"){
                glib::idle_add_local_once(move||ui.refresh_table(false,true));return;
            }
        }
        let result={
            let mut slot=ui.editor.borrow_mut();let Some(e)=slot.as_mut()else{return;};
            if i>=e.run().segments().len(){return;}
            e.select_timing_method(method);e.select_only(i);
            if text.trim().is_empty(){
                kind.clear(e);
                Ok(())
            }else{
            let mut segment=e.active_segment();
            match &kind{
                Column::Icon=>Ok(()),
                Column::Name=>{segment.set_name(text);Ok(())},
                Column::Split=>segment.parse_and_set_split_time(text.trim()).map_err(|_|"Invalid split time.".to_string()),
                Column::Segment=>segment.parse_and_set_segment_time(text.trim()).map_err(|_|"Invalid segment time.".to_string()),
                Column::Best=>segment.parse_and_set_best_segment_time(text.trim()).map_err(|_|"Invalid best segment time.".to_string()),
                Column::Comparison(name)=>segment.parse_and_set_comparison_time(name,text.trim()).map_err(|_|"Invalid comparison time.".to_string()),
            }
            }
        };
        let tab=match result{
            Ok(())=>tab,
            Err(msg)=>{error(&ui,&msg);None}
        };
        // Update the current model after GTK removes the entry. Replacing
        // the model would reset the viewport, even if the row is still selected.
        glib::idle_add_local_once(move||{
            ui.refresh_table(false,true);
            if let Some(backward)=tab{
                ui.select_tab_cell(ui.active_tree(method),method,i,index as usize,backward);
            }
        });
    });
    tree.append_column(&column);
}
impl Ui {
    fn active_tree(&self,method:TimingMethod)->&gtk::TreeView{if method==TimingMethod::RealTime{&self.real}else{&self.game}}
    fn sync_buttons(&self){
        let slot=self.editor.borrow();let Some(e)=slot.as_ref()else{return;};
        self.up.set_sensitive(e.can_move_segments_up());self.down.set_sensitive(e.can_move_segments_down());self.remove.set_sensitive(e.can_remove_segments());
    }
    fn select_cell(&self,t:&gtk::TreeView,method:TimingMethod,row:usize,column:usize,extend:bool,toggle:bool){
        if self.updating.get(){return;}
        let active={
            let mut slot=self.editor.borrow_mut();let Some(e)=slot.as_mut()else{return;};
            if e.selected_timing_method()!=method||row>=e.run().segments().len(){return;}
            let mut selection=self.selection.borrow_mut();
            selection.choose(row,column,extend,toggle);
            let mut selected=selection.rows.iter().copied();
            if let Some(first)=selected.next(){e.select_only(first);for i in selected{e.select_additionally(i);}}
            selection.active()
        };
        if let (Some(row),Some(column))=(active,t.columns().get(column)){
            // set_cursor emits cursor-changed synchronously. Do not reselect
            // here or Ctrl/Shift selections would collapse to a single cell.
            self.updating.set(true);
            t.set_cursor(&path_for(row),Some(column),false);
            self.updating.set(false);
            t.scroll_to_cell(Some(&path_for(row)),Some(column),false,0.0,0.0);
        }
        t.queue_draw();self.sync_buttons();
    }
    fn start_cell_edit(&self,tree:&gtk::TreeView,row:usize,index:usize,at_end:bool){
        let Some(column)=tree.column(index as i32)else{return;};
        let Some(renderer)=gtk::prelude::CellLayoutExt::cells(&column).into_iter().next()
            .and_then(|cell|cell.downcast::<gtk::CellRendererText>().ok())else{return;};
        self.edit_at_end.set(at_end);
        renderer.set_editable(true);
        tree.set_cursor_on_cell(&path_for(row),Some(&column),Some(&renderer),true);
        renderer.set_editable(false);
        self.edit_at_end.set(false);
    }
    fn select_tab_cell(&self,tree:&gtk::TreeView,method:TimingMethod,row:usize,column:usize,backward:bool){
        let row_count=tree.model().map(|model|model.iter_n_children(None)).unwrap_or(0);
        let column_count=tree.columns().len();
        if row_count<1||column_count==0{return;}
        let (row,column)=tab_cell(row,column,row_count as usize-1,column_count-1,backward);
        tree.grab_focus();
        self.select_cell(tree,method,row,column,false,false);
    }
    fn refresh(self:&Rc<Self>,scroll_to_active:bool){
        self.refresh_table(scroll_to_active,false);
    }
    fn refresh_table(self:&Rc<Self>,scroll_to_active:bool,reuse_model:bool){
        if self.updating.replace(true){return;}
        let (state,icons,game_icon)={
            let mut slot=self.editor.borrow_mut();let Some(e)=slot.as_mut()else{self.updating.set(false);return;};
            let state=e.state();
            let icons=e.run().segments().iter().map(|s|pixbuf(s.icon(),24)).collect::<Vec<_>>();
            (state,icons,pixbuf(e.game_icon(),80))
        };
        let method=state.timing_method;let t=self.active_tree(method);
        let comparisons=state.comparison_names.iter().enumerate().filter(|(_,name)|name.as_str()!="Personal Best").map(|(i,n)|(i,n.clone())).collect::<Vec<_>>();
        // Column zero is the native pixel buffer; names and times are strings.
        let mut types=vec![gdk_pixbuf::Pixbuf::static_type()];types.extend(std::iter::repeat(String::static_type()).take(4+comparisons.len()));
        let existing=t.model().and_then(|model|model.downcast::<gtk::ListStore>().ok())
            .filter(|store|reuse_model&&store.n_columns()==types.len() as i32
                &&store.iter_n_children(None)==state.segments.len() as i32);
        let rebuild=existing.is_none();
        let store=existing.unwrap_or_else(||gtk::ListStore::new(&types));
        for (i,row) in state.segments.iter().enumerate(){
            let iter=if rebuild{store.append()}else{store.iter_nth_child(None,i as i32).expect("existing split row")};
            if rebuild{
                let pic=icons.get(i).cloned().flatten();
                store.set_value(&iter,0,&pic.to_value());
            }
            for (j,text) in [&row.name,&row.split_time,&row.segment_time,&row.best_segment_time].iter().enumerate(){store.set_value(&iter,(j+1) as u32,&text.as_str().to_value());}
            for (j,(original,_)) in comparisons.iter().enumerate(){
                let time=row.comparison_times.get(*original).map(String::as_str).unwrap_or("");
                store.set_value(&iter,(j+5) as u32,&time.to_value());
            }
        }
        if rebuild{
            for c in t.columns(){t.remove_column(&c);}
            t.set_model(Some(&store));
            let cell=gtk::CellRendererPixbuf::new();let c=gtk::TreeViewColumn::new();c.set_title("Icon");c.set_min_width(54);gtk::prelude::TreeViewColumnExt::pack_start(&c,&cell,true);bind_cell(self,t,&c,&cell,0);t.append_column(&c);
            make_text_column(self,t,"Segment Name",1,Column::Name,method);
            make_text_column(self,t,"Split Time",2,Column::Split,method);
            make_text_column(self,t,"Segment Time",3,Column::Segment,method);
            make_text_column(self,t,"Best Segment",4,Column::Best,method);
            for (j,(_,name)) in comparisons.iter().enumerate(){make_text_column(self,t,name,(j+5)as i32,Column::Comparison(name.clone()),method);}
        }
        let (active,column)={
            let mut selection=self.selection.borrow_mut();
            let old_active=selection.active();
            let mut selected:Vec<_>=state.segments.iter().enumerate().filter_map(|(i,row)|row.selected.is_selected_or_active().then_some(i)).collect();
            if let Some(i)=old_active.and_then(|i|selected.iter().position(|&row|row==i)){
                let row=selected.remove(i);selected.push(row);
            }
            selection.rows=selected;
            selection.column=selection.column.min(t.columns().len().saturating_sub(1));
            if !selection.rows.contains(&selection.anchor){selection.anchor=selection.active().unwrap_or(0);}
            (selection.active(),selection.column)
        };
        if rebuild||scroll_to_active{
            if let (Some(row),Some(column))=(active,t.columns().get(column)){
                t.set_cursor(&path_for(row),Some(column),false);
                if scroll_to_active{t.scroll_to_cell(Some(&path_for(row)),Some(column),false,0.0,0.0);}
            }
        }
        t.queue_draw();
        if let Some(p)=game_icon{self.icon.set_from_pixbuf(Some(&p));}else{self.icon.set_from_icon_name(Some("image-x-generic"),gtk::IconSize::Dialog);}

        self.updating.set(false);self.sync_buttons();
    }
    fn mutate<F:FnOnce(&mut Editor)>(self:&Rc<Self>,f:F){
        {let mut slot=self.editor.borrow_mut();if let Some(e)=slot.as_mut(){f(e);}}
        self.refresh(true);
    }
    fn copy_cells(&self,tree:&gtk::TreeView,method:TimingMethod,selection:&CellSelection){
        let clipboard=gtk::Clipboard::get(&gdk::SELECTION_CLIPBOARD);
        if selection.column!=0{
            if let Some(text)=selected_text(tree,selection){clipboard.set_text(&text);}
            return;
        }
        let slot=self.editor.borrow();let Some(e)=slot.as_ref()else{return;};
        if e.selected_timing_method()!=method{return;}
        let images:Vec<_>=ordered_rows(selection,e.run().segments().len()).into_iter()
            .map(|i|e.run().segments()[i].icon()).collect();
        if images.is_empty(){return;}
        if images.len()==1{
            if let Some(picture)=original_pixbuf(images[0]){
                clipboard.set_image(&picture);return;
            }
        }
        // A multi-image selection (including empty cells) has no standard
        // image clipboard MIME representation; preserve it losslessly.
        let data:Vec<_>=images.iter().map(|image|image.data()).collect();
        if let Ok(json)=serde_json::to_string(&data){clipboard.set_text(&format!("lnxsplit-icons-v1:\n{json}"));}
    }
    fn paste_text_cells(self:&Rc<Self>,method:TimingMethod,selection:&CellSelection,text:&str){
        let prepared={
            let slot=self.editor.borrow();let Some(e)=slot.as_ref()else{return;};
            if e.selected_timing_method()!=method{return;}
            let Some(column)=Column::at(selection.column,e)else{return;};
            prepare_text_paste(&column,selection,e.run().segments().len(),text).map(|v|{
                let cleared:Vec<_>=v.iter().filter_map(|(row,value)|matches!(value,PasteValue::Time(None)).then_some(*row)).collect();
                let warn=matches!(&column,Column::Best)&&has_best_history(e,method,&cleared);
                (column,v,warn)
            })
        };
        match prepared{
            Ok((column,values,warn))=>{
                if warn&&!confirm(self,"Clearing Best Segment can remove segment history entries. If a Personal Best time exists, the best time may be restored from it. Continue?"){return;}
                self.mutate(|e|if e.selected_timing_method()==method{apply_paste(e,&column,values);});
            }
            Err(message)=>error(self,&message)
        }
    }
    fn paste_icons(self:&Rc<Self>,method:TimingMethod,selection:&CellSelection,images:Vec<Vec<u8>>){
        if images.is_empty(){return;}
        let prepared={
            let slot=self.editor.borrow();let Some(e)=slot.as_ref()else{return;};
            if e.selected_timing_method()!=method{return;}
            paste_rows(selection,e.run().segments().len(),images.len()).and_then(|rows|{
                let images=images.into_iter().map(|data|{
                    if data.len()>16*1024*1024{return Err("Clipboard image exceeds 16 MiB.".to_owned());}
                    let image=RunImage::new(&data);
                    if !data.is_empty()&&original_pixbuf(&image).is_none(){return Err("Invalid image in clipboard.".to_owned());}
                    Ok(image)
                }).collect::<Result<Vec<_>,String>>()?;
                Ok(rows.into_iter().enumerate().map(|(i,row)|{
                    (row,PasteValue::Icon(images[if images.len()==1{0}else{i}].clone()))
                }).collect::<Vec<_>>())
            })
        };
        match prepared{
            Ok(values)=>self.mutate(|e|if e.selected_timing_method()==method{apply_paste(e,&Column::Icon,values);}),
            Err(message)=>error(self,&message)
        }
    }
    fn paste_cells(self:&Rc<Self>,method:TimingMethod,selection:CellSelection){
        let clipboard=gtk::Clipboard::get(&gdk::SELECTION_CLIPBOARD);
        let weak=Rc::downgrade(self);
        // The GTK request is asynchronous: do not retain the editor or
        // mutate a different selection if the user changed tabs/cells.
        clipboard.request_text(move|clipboard,text|{
            let Some(ui)=weak.upgrade()else{return;};
            if *ui.selection.borrow()!=selection{return;}
            if selection.column!=0{
                if let Some(text)=text{
                    if !text.starts_with("lnxsplit-icons-v1:\n"){ui.paste_text_cells(method,&selection,text);}
                }
                return;
            }
            if let Some(json)=text.and_then(|s|s.strip_prefix("lnxsplit-icons-v1:\n")){
                match serde_json::from_str::<Vec<Vec<u8>>>(json){
                    Ok(images)=>ui.paste_icons(method,&selection,images),
                    Err(_)=>error(&ui,"Invalid icon data in clipboard.")
                }
                return;
            }
            let weak=Rc::downgrade(&ui);
            clipboard.request_image(move|_,image|{
                let Some(ui)=weak.upgrade()else{return;};
                if *ui.selection.borrow()!=selection{return;}
                if let Some(image)=image{
                    match image.save_to_bufferv("png",&[]){
                        Ok(bytes)=>ui.paste_icons(method,&selection,vec![bytes]),
                        Err(_)=>error(&ui,"Could not read the clipboard image.")
                    }
                }
            });
        });
    }
    fn clean(self:&Rc<Self>){
        let mut found=0;let mut removed=0;
        self.updating.set(true);
        {
            let mut slot=self.editor.borrow_mut();let Some(e)=slot.as_mut()else{self.updating.set(false);return;};
            let mut cleaner=e.clean_sum_of_best();
            while let Some(potential)=cleaner.next_potential_clean_up(){
                found+=1;let question=format!("{}\n\nRemove this entry from the segment history?",potential);
                let cleanup=potential.into();
                let d=gtk::MessageDialog::new(Some(&self.dialog),gtk::DialogFlags::MODAL|gtk::DialogFlags::DESTROY_WITH_PARENT,gtk::MessageType::Question,gtk::ButtonsType::None,&question);
                d.add_button("Cancel",gtk::ResponseType::Cancel);d.add_button("Keep",gtk::ResponseType::No);d.add_button("Remove",gtk::ResponseType::Yes);
                let result=d.run();unsafe{d.destroy()};
                match result{gtk::ResponseType::Yes=>{cleaner.apply(cleanup);removed+=1;},gtk::ResponseType::No=>{},_=>break}
            }
        }
        self.updating.set(false);self.refresh(false);
        let msg=if found==0{"No potential issues were found.".into()}else{format!("Removed {removed} history entries.")};
        dialog_message(&self.dialog,gtk::MessageType::Info,gtk::ButtonsType::Ok,&msg);
    }
    fn commit_fields(&self)->Result<(),String>{
        let mut slot=self.editor.borrow_mut();let e=slot.as_mut().ok_or("Editor is closed.")?;
        e.parse_and_set_offset(self.offset.text().trim()).map_err(|_|"Invalid start timer value.".to_string())?;
        e.parse_and_set_attempt_count(self.attempts.text().trim()).map_err(|_|"Attempt count must be a non-negative integer.".to_string())?;
        Ok(())
    }
}
fn connect_button<F:Fn(&Rc<Ui>)+'static>(button:&gtk::Button,ui:&Rc<Ui>,f:F){
    let weak=Rc::downgrade(ui);button.connect_clicked(move|_|{if let Some(ui)=weak.upgrade(){f(&ui);}});
}
fn make_button(box_:&gtk::Box,text:&str)->gtk::Button{
    let b=gtk::Button::with_label(text);box_.pack_start(&b,false,false,0);b
}
fn popup_choices(parent:&gtk::Button,ui:&Rc<Ui>,actions:Vec<(&str,Box<dyn Fn(&Rc<Ui>)>)>){
    // A native GtkPopover is appropriate here (the editor has plenty of room).
    // It does not use the timer's context-menu lifecycle.
    let popover=gtk::Popover::new(Some(parent));let list=gtk::Box::new(gtk::Orientation::Vertical,4);list.set_border_width(5);popover.add(&list);
    for (text,action) in actions{
        let item=gtk::Button::with_label(text);item.set_relief(gtk::ReliefStyle::None);list.pack_start(&item,false,false,0);
        let weak=Rc::downgrade(ui);let p=popover.downgrade();item.connect_clicked(move|_|{if let Some(p)=p.upgrade(){p.popdown();}if let Some(ui)=weak.upgrade(){action(&ui);}});
    }
    // GTK keeps the popover attached to its relative widget while it is visible.
    popover.connect_closed(|p|{let p=p.clone();glib::idle_add_local_once(move||unsafe{p.destroy()});});
    popover.show_all();popover.popup();
}
fn build(parent:&gtk::ApplicationWindow,mut editor:Editor,send:oneshot::Sender<Option<Run>>,engine:Shared,app:AppHandle){
    let state=editor.state();
    let dialog=gtk::Dialog::builder().title("Splits Editor").transient_for(parent).modal(true).destroy_with_parent(true).default_width(900).default_height(580).resizable(true).build();
    dialog.add_button("Cancel",gtk::ResponseType::Cancel);dialog.add_button("OK",gtk::ResponseType::Ok);
    let root=gtk::Box::new(gtk::Orientation::Vertical,10);root.set_border_width(12);
    dialog.content_area().pack_start(&root,true,true,0);
    // Native metadata form, with game artwork to the left of the fields.
    let meta=gtk::Box::new(gtk::Orientation::Horizontal,14);root.pack_start(&meta,false,false,0);
    let icon=gtk::Image::new();icon.set_size_request(80,80);let icon_button=gtk::Button::new();icon_button.add(&icon);icon_button.set_tooltip_text(Some("Choose game icon"));
    icon_button.set_valign(gtk::Align::Start);meta.pack_start(&icon_button,false,false,0);
    let grid=gtk::Grid::new();grid.set_row_spacing(6);grid.set_column_spacing(10);grid.set_hexpand(true);meta.pack_start(&grid,true,true,0);
    let game_name=entry(&state.game);let category=entry(&state.category);let offset=entry(&state.offset);let attempts=entry(&state.attempts.to_string());
    let game_picker=Picker::new(&game_name);let category_picker=Picker::new(&category);
    grid.attach(&label("Game Name"),0,0,1,1);grid.attach(&game_picker.widget,1,0,3,1);
    grid.attach(&label("Run Category"),0,1,1,1);grid.attach(&category_picker.widget,1,1,3,1);
    add_field(&grid,"Start Timer at",&offset,2,0);add_field(&grid,"Attempts",&attempts,2,2);
    let auto_panel=crate::autosplitter_ui::Panel::new(&dialog,engine,app);
    grid.attach(&auto_panel.widget,0,3,4,1);
    let catalog=CatalogUi::connect(&dialog,game_picker,category_picker,auto_panel);
    let body=gtk::Box::new(gtk::Orientation::Horizontal,10);body.set_vexpand(true);root.pack_start(&body,true,true,0);
    let toolbar=gtk::Box::new(gtk::Orientation::Vertical,5);toolbar.set_valign(gtk::Align::Start);body.pack_start(&toolbar,false,false,0);
    let above=make_button(&toolbar,"Insert Above");let below=make_button(&toolbar,"Insert Below");let remove=make_button(&toolbar,"Remove Segment");
    let up=make_button(&toolbar,"Move Up");let down=make_button(&toolbar,"Move Down");
    toolbar.pack_start(&gtk::Separator::new(gtk::Orientation::Horizontal),false,false,3);
    let add_comparison=make_button(&toolbar,"Add Comparison…");let import=make_button(&toolbar,"Import Comparison…");
    let manage=make_button(&toolbar,"Manage Comparisons…");
    let other=make_button(&toolbar,"Other…");
    let notebook=gtk::Notebook::new();notebook.set_hexpand(true);notebook.set_vexpand(true);body.pack_start(&notebook,true,true,0);
    let real=tree();let game=tree();
    notebook.append_page(&scrolled(&real),Some(&label("Real Time")));
    notebook.append_page(&scrolled(&game),Some(&label("Game Time")));
    let ui=Rc::new(Ui{editor:RefCell::new(Some(editor)),variable_drafts:RefCell::new(BTreeMap::new()),dialog:dialog.clone(),real,game,updating:Cell::new(false),edit_at_end:Cell::new(false),tab_after_edit:Cell::new(None),selection:RefCell::new(CellSelection::default()),game_name,category,offset,attempts,icon,up,down,remove,toolbar,catalog:catalog.clone()});
    additional_info::add_page(&notebook,&ui);
    // Set up every binding with weak UI references. The response handler
    // retains the editor until the window has been closed or cancelled.
    for (tree,method) in [(&ui.real,TimingMethod::RealTime),(&ui.game,TimingMethod::GameTime)]{
        let weak=Rc::downgrade(&ui);
        tree.connect_cursor_changed(move|tree|{
            let Some(ui)=weak.upgrade()else{return;};
            if ui.updating.get(){return;}
            let (path,column)=gtk::prelude::TreeViewExt::cursor(tree);
            if let (Some(row),Some(column))=(path.as_ref().and_then(row_index),column){
                if let Some(index)=tree.columns().iter().position(|c|c==&column){
                    let unchanged={let selected=ui.selection.borrow();selected.active()==Some(row)&&selected.column==index};
                    if !unchanged{ui.select_cell(tree,method,row,index,false,false);}
                }
            }
        });
        let weak=Rc::downgrade(&ui);
        tree.connect_button_press_event(move|tree,event|{
            let double=event.button()==1 && event.event_type()==gdk::EventType::DoubleButtonPress;
            let left=event.button()==1 && event.event_type()==gdk::EventType::ButtonPress;
            let right=event.button()==3 && event.event_type()==gdk::EventType::ButtonPress;
            if (!left&&!double&&!right)||event.window()!=tree.bin_window(){return glib::Propagation::Proceed;}
            let (x,y)=event.position();
            let Some((Some(path),Some(column),_,_))=tree.path_at_pos(x as i32,y as i32)else{return glib::Propagation::Proceed;};
            let Some(ui)=weak.upgrade()else{return glib::Propagation::Proceed;};
            let Some(row)=row_index(&path)else{return glib::Propagation::Proceed;};
            let Some(index)=tree.columns().iter().position(|c|c==&column)else{return glib::Propagation::Proceed;};
            tree.grab_focus();
            ui.select_cell(tree,method,row,index,left&&event.state().contains(gdk::ModifierType::SHIFT_MASK),left&&event.state().contains(gdk::ModifierType::CONTROL_MASK));
            if left{return glib::Propagation::Stop;}
            if index==0{
                if right{icon_menu(&ui,tree,event,Some((method,row)));}
                else{glib::idle_add_local_once(move||{if let Some(icon)=read_image(&ui){change_icon(&ui,Some((method,row)),Some(icon));}});}
            }else if double{
                ui.start_cell_edit(tree,row,index,false);
            }else{return glib::Propagation::Proceed;}
            glib::Propagation::Stop
        });
        let weak=Rc::downgrade(&ui);
        tree.connect_key_press_event(move|tree,event|{
            use gdk::keys::constants as key;
            if !tree.has_focus(){return glib::Propagation::Proceed;}
            let Some(ui)=weak.upgrade()else{return glib::Propagation::Proceed;};
            let selection=ui.selection.borrow().clone();
            if event.state().contains(gdk::ModifierType::CONTROL_MASK)&&
                !event.state().intersects(gdk::ModifierType::MOD1_MASK|gdk::ModifierType::SUPER_MASK|gdk::ModifierType::META_MASK){
                match event.keyval(){
                    key::c|key::C=>{ui.copy_cells(tree,method,&selection);return glib::Propagation::Stop;}
                    key::v|key::V=>{ui.paste_cells(method,selection);return glib::Propagation::Stop;}
                    _=>{}
                }
            }
            if event.keyval()==key::Delete{
                // This handler is only active when the table itself has focus;
                // Delete inside an inline GtkEntry still edits its text normally.
                if selection.column==4{
                    let has_history=ui.editor.borrow().as_ref().map(|e|has_best_history(e,method,&selection.rows)).unwrap_or(false);
                    if has_history&&!confirm(&ui,"Clearing Best Segment can remove segment history entries. If a Personal Best time exists, the best time may be restored from it. Continue?"){
                        return glib::Propagation::Stop;
                    }
                }
                ui.mutate(|e|clear_cells(e,method,&selection));
                return glib::Propagation::Stop;
            }
            let Some(active)=selection.active()else{return glib::Propagation::Proceed;};
            if let Some(backward)=tab_direction(event){
                ui.select_tab_cell(tree,method,active,selection.column,backward);
                return glib::Propagation::Stop;
            }
            if event.keyval()==key::F2{
                if selection.column>0{
                    ui.select_cell(tree,method,active,selection.column,false,false);
                    ui.start_cell_edit(tree,active,selection.column,true);
                }
                return glib::Propagation::Stop;
            }
            let last_row=ui.editor.borrow().as_ref().map(|e|e.run().segments().len().saturating_sub(1)).unwrap_or(0);
            let last_column=tree.columns().len().saturating_sub(1);
            let (row,column)=match event.keyval(){
                key::Up=>(active.saturating_sub(1),selection.column),
                key::Down=>((active+1).min(last_row),selection.column),
                key::Left=>(active,selection.column.saturating_sub(1)),
                key::Right=>(active,(selection.column+1).min(last_column)),
                _=>return glib::Propagation::Proceed,
            };
            ui.select_cell(tree,method,row,column,event.state().contains(gdk::ModifierType::SHIFT_MASK),false);
            glib::Propagation::Stop
        });
    }
    let weak=Rc::downgrade(&ui);notebook.connect_switch_page(move|_,_,page|{
        if let Some(ui)=weak.upgrade(){
            let timings=page<2;ui.toolbar.set_sensitive(timings);
            if timings{{let mut slot=ui.editor.borrow_mut();if let Some(e)=slot.as_mut(){e.select_timing_method(if page==0{TimingMethod::RealTime}else{TimingMethod::GameTime});}}ui.refresh(false);}
        }
    });
    for (widget,kind) in [(&ui.game_name,0),(&ui.category,1),(&ui.offset,2),(&ui.attempts,3)]{
        let weak=Rc::downgrade(&ui);widget.connect_changed(move|entry|{
            let Some(ui)=weak.upgrade()else{return;};if ui.updating.get(){return;}
            let mut slot=ui.editor.borrow_mut();let Some(e)=slot.as_mut()else{return;};let s=entry.text();
            match kind{
                0|1=>set_run_identity(e,&mut ui.variable_drafts.borrow_mut(),ui.game_name.text().as_str(),ui.category.text().as_str()),
                2=>{let _=e.parse_and_set_offset(s.trim());},
                _=>{let _=e.parse_and_set_attempt_count(s.trim());}
            }
        });
    }
    connect_button(&above,&ui,|ui|ui.mutate(|e|{e.insert_segment_above();e.active_segment().set_name("New Segment");}));
    connect_button(&below,&ui,|ui|ui.mutate(|e|{e.insert_segment_below();e.active_segment().set_name("New Segment");}));
    connect_button(&ui.remove,&ui,|ui|ui.mutate(|e|e.remove_segments()));
    connect_button(&ui.up,&ui,|ui|ui.mutate(|e|e.move_segments_up()));
    connect_button(&ui.down,&ui,|ui|ui.mutate(|e|e.move_segments_down()));
    connect_button(&icon_button,&ui,|ui|{if let Some(icon)=read_image(ui){ui.mutate(|e|e.set_game_icon(icon));}});
    let weak=Rc::downgrade(&ui);
    icon_button.connect_button_press_event(move|widget,event|{
        if event.button()==3&&event.event_type()==gdk::EventType::ButtonPress{
            if let Some(ui)=weak.upgrade(){icon_menu(&ui,widget,event,None);}
            glib::Propagation::Stop
        }else{glib::Propagation::Proceed}
    });
    connect_button(&add_comparison,&ui,|ui|{
        if let Some(name)=ask_text(ui,"Add Comparison",""){
            let result={ui.editor.borrow_mut().as_mut().unwrap().add_comparison(name)};
            if result.is_err(){error(ui,"Comparison name is invalid or already in use.");}else{ui.refresh(false);}
        }
    });
    connect_button(&import,&ui,|ui|{
        let Some(path)=file(ui,"Import Comparison","*.lss")else{return;};
        let run=match std::fs::read_to_string(path).map_err(|e|e.to_string()).and_then(|s|livesplit_core::run::parser::livesplit::parse(&s).map_err(|e|format!("{e:?}"))){Ok(run)=>run,Err(e)=>{error(ui,&format!("Could not open splits: {e}"));return;}};
        let Some(name)=ask_text(ui,"Import Comparison",run.category_name())else{return;};
        let result=ui.editor.borrow_mut().as_mut().unwrap().import_comparison(&run,&name);
        if result.is_err(){error(ui,"Comparison name is invalid or already in use.");}else{ui.refresh(false);}
    });
    connect_button(&manage,&ui,|ui|{
        let names=ui.editor.borrow().as_ref().unwrap().custom_comparisons().iter().filter(|n|n.as_str()!="Personal Best").cloned().collect::<Vec<_>>();
        if names.is_empty(){dialog_message(&ui.dialog,gtk::MessageType::Info,gtk::ButtonsType::Ok,"No custom comparisons yet.");return;}
        let d=gtk::Dialog::builder().title("Manage Comparisons").modal(true).transient_for(&ui.dialog).default_width(360).build();
        d.add_button("Close",gtk::ResponseType::Cancel);d.add_button("Rename…",gtk::ResponseType::Other(1));d.add_button("Remove",gtk::ResponseType::Other(2));
        let combo=gtk::ComboBoxText::new();for n in &names{combo.append_text(n);}combo.set_active(Some(0));d.content_area().pack_start(&combo,false,false,10);d.show_all();
        let answer=d.run();let chosen=combo.active_text().map(|s|s.to_string());unsafe{d.destroy()};
        if let Some(name)=chosen{match answer{
            gtk::ResponseType::Other(1)=>{if let Some(new)=ask_text(ui,"Rename Comparison",&name){let result=ui.editor.borrow_mut().as_mut().unwrap().rename_comparison(&name,&new);if result.is_err(){error(ui,"Comparison name is invalid or already in use.");}else{ui.refresh(false);}}},
            gtk::ResponseType::Other(2)=>{if confirm(ui,&format!("Remove comparison \"{name}\"?")){ui.mutate(|e|e.remove_comparison(&name));}},
            _=>{}
        }}
    });
    let weak=Rc::downgrade(&ui);other.connect_clicked(move|button|{if let Some(ui)=weak.upgrade(){popup_choices(button,&ui,vec![
        ("Clear History",Box::new(|ui|{if confirm(ui,"Clear all attempt and segment history? Personal Best and best segment times will remain."){ui.mutate(|e|e.clear_history());}})),
        ("Clear Times",Box::new(|ui|{if confirm(ui,"Clear all times, attempt history, attempt count, custom comparisons and run ID?"){ui.mutate(|e|e.clear_times());ui.attempts.set_text("0");}})),
        ("Clean Sum of Best",Box::new(|ui|ui.clean())),
    ]);}});
    let sender=Rc::new(RefCell::new(Some(send)));let response_sender=sender.clone();let response_ui=Rc::downgrade(&ui);
    ACTIVE_EDITOR.with(|active|*active.borrow_mut()=Some(ui.clone()));
    dialog.connect_response(move|d,response|{
        if response_sender.borrow().is_none(){return;}
        let Some(response_ui)=response_ui.upgrade()else{return;};
        let result=if response==gtk::ResponseType::Ok {
            if let Err(msg)=response_ui.commit_fields(){error(&response_ui,&msg);return;}
            if let Err(msg)=response_ui.catalog.auto_panel.commit(){error(&response_ui,&msg);return;}
            response_ui.editor.borrow_mut().take().map(Editor::close)
        }else{response_ui.editor.borrow_mut().take();None};
        if let Some(send)=response_sender.borrow_mut().take(){let _=send.send(result);}
        d.hide();let d=d.clone();glib::idle_add_local_once(move||unsafe{d.destroy()});
    });
    dialog.connect_destroy(move |_|{
        close_icon_menu();
        crate::native_ui::finish_modal_editor();
        ACTIVE_EDITOR.with(|active|{active.borrow_mut().take();});
        if let Some(send)=sender.borrow_mut().take(){let _=send.send(None);}
    });
    dialog.show_all();
    notebook.set_current_page(Some(if state.timing_method==TimingMethod::GameTime{1}else{0}));
    ui.refresh(false);
    catalog.start();
}
#[tauri::command]
pub async fn open_splits_editor(app:AppHandle,engine:State<'_,Shared>)->Result<Option<View>,String>{
    let editor={
        let mut e=engine.lock().map_err(|e|e.to_string())?;safe_to_replace(&e)?;
        let mut run=if e.has_run{e.timer.run().clone()}else{let mut r=Run::new();r.push_segment(Segment::new("Finish"));r};
        // Empty names are valid for game/category, but keep a valid initial segment.
        if run.segments().is_empty(){run.push_segment(Segment::new("Finish"));}
        let mut editor=Editor::new(run).map_err(|_|"Unable to open splits editor.".to_string())?;
        editor.select_timing_method(e.timer.current_timing_method());
        e.editing=true;editor
    };
    let (send,receive)=oneshot::channel();let handle=app.clone();let shared=engine.inner().clone();
    let scheduled=app.run_on_main_thread(move||{
        let Some(win)=handle.get_webview_window("main")else{let _=send.send(None);return;};
        let Ok(parent)=win.gtk_window()else{let _=send.send(None);return;};
        if !crate::native_ui::begin_modal_editor(){let _=send.send(None);return;}
        build(&parent,editor,send,shared,handle.clone());
    });
    let result=if let Err(e)=scheduled{Err(e.to_string())}else{receive.await.map_err(|_|"Splits editor closed unexpectedly.".to_string())};
    let mut e=engine.lock().map_err(|e|e.to_string())?;e.editing=false;
    let Some(run)=result?else{return Ok(None);};
    safe_to_replace(&e)?;
    let method=e.timer.current_timing_method();let comparison=e.timer.current_comparison().to_string();
    e.timer.set_run(run).map_err(|_|"Invalid run.".to_string())?;
    e.timer.set_current_timing_method(method);
    if e.timer.set_current_comparison(comparison.as_str()).is_err(){let _=e.timer.set_current_comparison("Personal Best");}
    if !e.has_run{e.path=None;e.session.remember(None);}e.has_run=true;
    let result=view(&e);let game=e.timer.run().game_name().to_owned();drop(e);
    crate::autosplitter::restore(engine.inner().clone(),game);
    Ok(Some(result))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cell_selection_is_column_specific(){
        let mut selected=CellSelection::default();
        selected.choose(2,3,false,false);
        assert!(selected.contains(2,3));
        assert!(!selected.contains(2,0));
        assert!(!selected.contains(1,3));
        assert_ne!(selected.column,0);
        selected.choose(3,0,false,false);
        assert_eq!(selected.active(),Some(3));
        assert_eq!(selected.column,0);
        selected.choose(5,0,true,false);
        assert_eq!(selected.rows,vec![3,4,5]);
        assert_eq!(selected.active(),Some(5));
        selected.choose(4,0,false,true);
        assert_eq!(selected.rows,vec![3,5]);
        selected.choose(1,2,false,true);
        assert_eq!(selected.rows,vec![1]);
        assert_ne!(selected.column,0);
    }
    #[test]
    fn tab_traverses_down_each_column_and_wraps_at_the_table_edges(){
        let forward=[(0,0),(1,0),(2,0),(0,1),(1,1),(2,1),(0,2),(1,2),(2,2)];
        for (index,&(row,column)) in forward.iter().enumerate(){
            assert_eq!(tab_cell(row,column,2,2,false),forward[(index+1)%forward.len()]);
            assert_eq!(tab_cell(row,column,2,2,true),forward[(index+forward.len()-1)%forward.len()]);
        }
        assert_eq!(tab_cell(0,0,0,1,false),(0,1));
        assert_eq!(tab_cell(0,0,0,0,true),(0,0));
    }

    #[test]
    fn category_drafts_do_not_inherit_variables_from_another_context(){
        let mut run=Run::new();
        run.set_game_name("Portal 2");
        run.set_category_name("Single Player");
        run.push_segment(Segment::new("Finish"));
        let mut editor=Editor::new(run).unwrap();
        let mut drafts=VariableDrafts::new();
        editor.set_speedrun_com_variable("No SLA","Yes");
        set_run_identity(&mut editor,&mut drafts,"Portal 2","Cooperative Game");
        assert!(editor.run().metadata().speedrun_com_variables().next().is_none());
        editor.set_speedrun_com_variable("Cooperative Category","All Main Courses");
        set_run_identity(&mut editor,&mut drafts,"Other Game","Cooperative Game");
        assert!(editor.run().metadata().speedrun_com_variables().next().is_none());
        set_run_identity(&mut editor,&mut drafts,"Portal 2","Single Player");
        let values:Vec<_>=editor.run().metadata().speedrun_com_variables()
            .map(|(name,value)|(name.to_string(),value.to_string())).collect();
        assert_eq!(values,vec![("No SLA".to_owned(),"Yes".to_owned())]);
    }

    #[test]
    fn clipboard_rows_are_ordered_and_preserve_empty_cells(){
        let mut selection=CellSelection::default();
        selection.choose(4,1,false,false);selection.choose(2,1,false,true);
        assert_eq!(ordered_rows(&selection,6),vec![2,4]);
        assert_eq!(paste_rows(&selection,6,1).unwrap(),vec![2,4]);
        assert_eq!(paste_rows(&selection,6,2).unwrap(),vec![2,4]);
        assert!(paste_rows(&selection,6,3).is_err());
        selection.choose(2,1,false,false);
        assert_eq!(paste_rows(&selection,6,3).unwrap(),vec![2,3,4]);
        assert!(paste_rows(&selection,6,5).is_err());
        assert_eq!(clipboard_lines("A\r\nB\r\n"),vec!["A","B"]);
        assert_eq!(clipboard_lines("A\n\n"),vec!["A",""]);
        assert_eq!(clipboard_lines(""),vec![""]);
    }
    #[test]
    fn clipboard_paste_uses_core_and_validates_entire_batch(){
        let mut run=Run::new();
        for name in ["A","B","C"]{run.push_segment(Segment::new(name));}
        let mut e=Editor::new(run).unwrap();
        let mut selection=CellSelection::default();selection.choose(0,1,false,false);
        let values=prepare_text_paste(&Column::Name,&selection,3,"First\nSecond\n").unwrap();
        apply_paste(&mut e,&Column::Name,values);
        assert_eq!(e.run().segments()[0].name(),"First");
        assert_eq!(e.run().segments()[1].name(),"Second");
        assert_eq!(e.run().segments()[2].name(),"C");
        selection.choose(0,2,false,false);
        assert!(prepare_text_paste(&Column::Split,&selection,3,"10.123\ninvalid").is_err());
        assert!(e.run().segments()[0].split_time()[TimingMethod::RealTime].is_none());
        let values=prepare_text_paste(&Column::Split,&selection,3,"10.123\n20.456").unwrap();
        apply_paste(&mut e,&Column::Split,values);
        assert_eq!(e.run().segments()[0].split_time()[TimingMethod::RealTime],TimeSpan::parse_opt("10.123").unwrap());
        assert_eq!(e.run().segments()[1].split_time()[TimingMethod::RealTime],TimeSpan::parse_opt("20.456").unwrap());
        selection.choose(0,1,false,false);selection.choose(2,1,true,false);
        let values=prepare_text_paste(&Column::Name,&selection,3,"Same").unwrap();
        apply_paste(&mut e,&Column::Name,values);
        assert!(e.run().segments().iter().all(|s|s.name()=="Same"));
    }
    #[test]
    fn clear_cells_removes_names_and_times_in_selected_column_only(){
        let mut run=Run::new();
        run.push_segment(Segment::new("A"));run.push_segment(Segment::new("B"));
        let mut e=Editor::new(run).unwrap();
        e.add_comparison("Target").unwrap();
        e.select_timing_method(TimingMethod::RealTime);
        e.select_only(0);
        e.active_segment().parse_and_set_split_time("0:10").unwrap();
        e.active_segment().parse_and_set_best_segment_time("0:08").unwrap();
        e.active_segment().parse_and_set_comparison_time("Target","0:12").unwrap();
        e.select_only(1);
        e.active_segment().parse_and_set_split_time("0:20").unwrap();
        e.active_segment().parse_and_set_best_segment_time("0:09").unwrap();
        e.select_timing_method(TimingMethod::GameTime);
        e.select_only(0);
        e.active_segment().parse_and_set_best_segment_time("0:07").unwrap();
        e.select_timing_method(TimingMethod::RealTime);
        let mut selection=CellSelection::default();
        selection.choose(0,5,false,false);
        clear_cells(&mut e,TimingMethod::RealTime,&selection);
        assert!(e.active_segment().comparison_time("Target").is_none());
        assert!(e.active_segment().split_time().is_some());
        selection.choose(0,4,false,false);
        clear_cells(&mut e,TimingMethod::RealTime,&selection);
        // Core restores the best from a still-existing personal best split.
        let pb=e.active_segment().split_time();
        assert_eq!(e.active_segment().best_segment_time(),pb);
        e.select_timing_method(TimingMethod::GameTime);
        assert!(e.active_segment().best_segment_time().is_some());
        e.select_timing_method(TimingMethod::RealTime);
        selection.choose(0,3,false,false);
        clear_cells(&mut e,TimingMethod::RealTime,&selection);
        assert!(e.active_segment().segment_time().is_none());
        selection.choose(0,4,false,false);
        clear_cells(&mut e,TimingMethod::RealTime,&selection);
        assert!(e.active_segment().best_segment_time().is_none());
        selection.choose(1,2,false,false);
        clear_cells(&mut e,TimingMethod::RealTime,&selection);
        assert!(e.active_segment().split_time().is_none());
        selection.choose(0,1,false,false);
        selection.choose(1,1,true,false);
        clear_cells(&mut e,TimingMethod::RealTime,&selection);
        assert_eq!(e.run().segments().len(),2);
        assert_eq!(e.run().segments()[0].name(),"");
        assert_eq!(e.run().segments()[1].name(),"");
    }
    #[test]
    fn deleting_segment_icon_preserves_other_icons_and_names(){
        let mut run=Run::new();
        run.push_segment(Segment::new("A"));run.push_segment(Segment::new("B"));
        let mut editor=Editor::new(run).unwrap();
        editor.select_only(0);editor.active_segment().set_icon(RunImage::new(&[1,2,3]));
        editor.select_only(1);editor.active_segment().set_icon(RunImage::new(&[4,5,6]));
        let selection=CellSelection::default();
        let method=editor.selected_timing_method();
        clear_cells(&mut editor,method,&selection);
        assert!(editor.run().segments()[0].icon().is_empty());
        assert!(!editor.run().segments()[1].icon().is_empty());
        assert_eq!(editor.run().segments()[0].name(),"A");
        assert_eq!(editor.run().segments().len(),2);
    }
    #[test]
    fn core_editor_insert_move_edit_and_cancel() {
        let mut run=Run::new();run.push_segment(Segment::new("A"));run.push_segment(Segment::new("B"));
        let mut e=Editor::new(run.clone()).unwrap();e.select_only(0);e.insert_segment_below();e.active_segment().set_name("Middle");
        e.active_segment().parse_and_set_split_time("0:12.345").unwrap();e.move_segments_down();
        let edited=e.close();
        assert_eq!(edited.segments().len(),3);assert_eq!(edited.segments()[2].name(),"Middle");
        assert_eq!(run.segments().len(),2); // original was not mutated
    }
    #[test]
    fn core_editor_clear_times_and_comparisons() {
        let mut run=Run::new();run.push_segment(Segment::new("A"));
        let mut e=Editor::new(run).unwrap();e.add_comparison("Target").unwrap();e.active_segment().parse_and_set_split_time("1:23.456").unwrap();e.set_attempt_count(12);
        e.clear_times();assert_eq!(e.attempt_count(),0);assert!(e.active_segment().split_time().is_none());assert!(!e.custom_comparisons().iter().any(|name|name=="Target"));
    }
}
