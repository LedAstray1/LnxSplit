// Native GTK splits editor. The livesplit-core Run Editor is the sole source
// of truth; a clone is edited and is committed only when the user presses OK.
use crate::{safe_to_replace, view, Shared, View, catalog_ui::{CatalogUi,Picker}};
use gtk::{gdk, gdk_pixbuf, glib, prelude::*};
use livesplit_core::{Run, Segment, TimingMethod, run::Editor, settings::Image as RunImage};
use std::{cell::{Cell, RefCell}, rc::Rc};
use tauri::{AppHandle, Manager, State};
use futures_channel::oneshot;

#[derive(Clone)]
enum Column { Name, Split, Segment, Best, Comparison(String) }
thread_local! {
    static ACTIVE_EDITOR: RefCell<Option<Rc<Ui>>> = RefCell::new(None);
    static ICON_MENU: RefCell<Option<gtk::Menu>> = RefCell::new(None);
}
struct Ui {
    editor: RefCell<Option<Editor>>,
    dialog: gtk::Dialog,
    real: gtk::TreeView,
    game: gtk::TreeView,
    updating: Cell<bool>,
    game_name: gtk::Entry,
    category: gtk::Entry,
    offset: gtk::Entry,
    attempts: gtk::Entry,
    icon: gtk::Image,
    run_id: gtk::Entry,
    up: gtk::Button,
    down: gtk::Button,
    remove: gtk::Button,
    toolbar: gtk::Box,
    _catalog: Rc<CatalogUi>,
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
fn pixbuf(image:&RunImage,size:i32)->Option<gdk_pixbuf::Pixbuf>{
    if image.is_empty(){return None;}
    let loader=gdk_pixbuf::PixbufLoader::new();
    if loader.write(image.data()).is_err(){let _=loader.close();return None;}
    if loader.close().is_err(){return None;}
    let p=loader.pixbuf()?;let w=p.width().max(1);let h=p.height().max(1);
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
    t.set_enable_search(false);t.selection().set_mode(gtk::SelectionMode::Multiple);t.set_hexpand(true);t.set_vexpand(true);
    // GTK3 paints its grid with the top border color of the treeview style.
    // Keep the native background and selection, but make the grid visible
    // even in themes whose default grid color matches the background.
    let provider=gtk::CssProvider::new();
    let css=b"treeview.view { -GtkTreeView-grid-line-width: 1; -GtkTreeView-grid-line-pattern: ''; border-top-color: alpha(currentColor, 0.36); }";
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
fn make_text_column(ui:&Rc<Ui>,tree:&gtk::TreeView,title:&str,index:i32,kind:Column,method:TimingMethod){
    let renderer=gtk::CellRendererText::new();
    // Activation is exclusively controlled by the double-click handler below.
    renderer.set_editable(false);
    renderer.set_xalign(if matches!(&kind,Column::Name){0.0}else{1.0});
    renderer.set_xpad(8);
    let column=gtk::TreeViewColumn::new();column.set_title(title);column.set_resizable(true);
    column.set_min_width(if matches!(&kind,Column::Name){180}else{100});
    if matches!(&kind,Column::Name){column.set_expand(true);}
    gtk::prelude::TreeViewColumnExt::pack_start(&column,&renderer,true);gtk::prelude::TreeViewColumnExt::add_attribute(&column,&renderer,"text",index);
    let weak=Rc::downgrade(ui);
    renderer.connect_edited(move|_,path,text|{
        let Some(ui)=weak.upgrade()else{return;};
        let Some(i)=row_index(&path)else{return;};
        let result={
            let mut slot=ui.editor.borrow_mut();let Some(e)=slot.as_mut()else{return;};
            if i>=e.run().segments().len(){return;}
            e.select_timing_method(method);e.select_only(i);
            let mut segment=e.active_segment();
            match &kind{
                Column::Name=>{if text.trim().is_empty(){Err("A segment name cannot be empty.".into())}else{segment.set_name(text);Ok(())}},
                Column::Split=>segment.parse_and_set_split_time(text.trim()).map_err(|_|"Invalid split time.".to_string()),
                Column::Segment=>segment.parse_and_set_segment_time(text.trim()).map_err(|_|"Invalid segment time.".to_string()),
                Column::Best=>segment.parse_and_set_best_segment_time(text.trim()).map_err(|_|"Invalid best segment time.".to_string()),
                Column::Comparison(name)=>segment.parse_and_set_comparison_time(name,text.trim()).map_err(|_|"Invalid comparison time.".to_string()),
            }
        };
        if let Err(msg)=result{error(&ui,&msg);}
        // Rebuild after GTK has completed the inline-edit signal.
        glib::idle_add_local_once(move||ui.refresh(true));
    });
    tree.append_column(&column);
}
impl Ui {
    fn active_tree(&self,method:TimingMethod)->&gtk::TreeView{if method==TimingMethod::RealTime{&self.real}else{&self.game}}
    fn sync_buttons(&self){
        let slot=self.editor.borrow();let Some(e)=slot.as_ref()else{return;};
        self.up.set_sensitive(e.can_move_segments_up());self.down.set_sensitive(e.can_move_segments_down());self.remove.set_sensitive(e.can_remove_segments());
    }
    fn sync_selection(&self,t:&gtk::TreeView,method:TimingMethod){
        if self.updating.get(){return;}
        let (paths,_)=t.selection().selected_rows();
        let mut selected=paths.iter().filter_map(row_index).collect::<Vec<_>>();
        if selected.is_empty(){self.remove.set_sensitive(false);self.up.set_sensitive(false);self.down.set_sensitive(false);return;}
        // Prefer the cursor as active segment when it is among the selected rows.
        let cursor=gtk::prelude::TreeViewExt::cursor(t).0.as_ref().and_then(row_index);
        if let Some(i)=cursor{if let Some(p)=selected.iter().position(|x|*x==i){selected.remove(p);selected.push(i);}}
        {
            let mut slot=self.editor.borrow_mut();let Some(e)=slot.as_mut()else{return;};
            if e.selected_timing_method()!=method{return;}
            selected.retain(|i|*i<e.run().segments().len());
            if let Some((&first,rest))=selected.split_first(){e.select_only(first);for &i in rest{e.select_additionally(i);}}
        }
        self.sync_buttons();
    }
    fn refresh(self:&Rc<Self>,scroll_to_active:bool){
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
        let store=gtk::ListStore::new(&types);
        for (i,row) in state.segments.iter().enumerate(){
            let iter=store.append();
            let pic=icons.get(i).cloned().flatten();
            store.set_value(&iter,0,&pic.to_value());
            for (j,text) in [&row.name,&row.split_time,&row.segment_time,&row.best_segment_time].iter().enumerate(){store.set_value(&iter,(j+1) as u32,&text.as_str().to_value());}
            for (j,(original,_)) in comparisons.iter().enumerate(){
                let time=row.comparison_times.get(*original).map(String::as_str).unwrap_or("");
                store.set_value(&iter,(j+5) as u32,&time.to_value());
            }
        }
        for c in t.columns(){t.remove_column(&c);}
        t.set_model(Some(&store));
        let cell=gtk::CellRendererPixbuf::new();let c=gtk::TreeViewColumn::new();c.set_title("Icon");c.set_min_width(54);gtk::prelude::TreeViewColumnExt::pack_start(&c,&cell,true);gtk::prelude::TreeViewColumnExt::add_attribute(&c,&cell,"pixbuf",0);t.append_column(&c);
        make_text_column(self,t,"Segment Name",1,Column::Name,method);
        make_text_column(self,t,"Split Time",2,Column::Split,method);
        make_text_column(self,t,"Segment Time",3,Column::Segment,method);
        make_text_column(self,t,"Best Segment",4,Column::Best,method);
        for (j,(_,name)) in comparisons.iter().enumerate(){make_text_column(self,t,name,(j+5)as i32,Column::Comparison(name.clone()),method);}
        let selection=t.selection();selection.unselect_all();
        let mut active=None;
        for (i,row) in state.segments.iter().enumerate(){
            if row.selected.is_selected_or_active(){selection.select_path(&path_for(i));active=Some(i);}
        }
        if scroll_to_active{if let Some(i)=active{t.scroll_to_cell(Some(&path_for(i)),None::<&gtk::TreeViewColumn>,false,0.0,0.0);}}
        if let Some(p)=game_icon{self.icon.set_from_pixbuf(Some(&p));}else{self.icon.set_from_icon_name(Some("image-x-generic"),gtk::IconSize::Dialog);}

        let meta=serde_json::to_value(&state.metadata).unwrap_or_default();
        self.run_id.set_text(meta.get("run_id").and_then(|x|x.as_str()).unwrap_or(""));
        self.updating.set(false);self.sync_buttons();
    }
    fn mutate<F:FnOnce(&mut Editor)>(self:&Rc<Self>,f:F){
        {let mut slot=self.editor.borrow_mut();if let Some(e)=slot.as_mut(){f(e);}}
        self.refresh(true);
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
fn build(parent:&gtk::ApplicationWindow,mut editor:Editor,send:oneshot::Sender<Option<Run>>,engine:Shared){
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
    let auto_panel=crate::autosplitter_ui::Panel::new(&dialog,engine);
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
    let info=gtk::Grid::new();info.set_border_width(14);info.set_row_spacing(10);info.set_column_spacing(10);
    let metadata=serde_json::to_value(&state.metadata).unwrap_or_default();
    let string=|k:&str|metadata.get(k).and_then(|v|v.as_str()).unwrap_or("");
    let platform=entry(string("platform_name"));let region=entry(string("region_name"));let run_id=entry(string("run_id"));
    let emulator=gtk::CheckButton::with_label("Emulator");emulator.set_active(metadata.get("uses_emulator").and_then(|v|v.as_bool()).unwrap_or(false));
    add_field(&info,"Platform",&platform,0,0);add_field(&info,"Region",&region,1,0);add_field(&info,"Speedrun.com Run ID",&run_id,2,0);info.attach(&emulator,1,3,1,1);
    notebook.append_page(&info,Some(&label("Additional Info")));
    let ui=Rc::new(Ui{editor:RefCell::new(Some(editor)),dialog:dialog.clone(),real,game,updating:Cell::new(false),game_name,category,offset,attempts,icon,run_id,up,down,remove,toolbar,_catalog:catalog.clone()});
    // Set up every binding with weak UI references. The response handler
    // retains the editor until the window has been closed or cancelled.
    for (tree,method) in [(&ui.real,TimingMethod::RealTime),(&ui.game,TimingMethod::GameTime)]{
        let weak=Rc::downgrade(&ui);let t=tree.downgrade();tree.selection().connect_changed(move|_|{if let (Some(ui),Some(t))=(weak.upgrade(),t.upgrade()){ui.sync_selection(&t,method);}});
        let weak=Rc::downgrade(&ui);
        tree.connect_button_press_event(move|tree,event|{
            let double=event.button()==1 && event.event_type()==gdk::EventType::DoubleButtonPress;
            let right=event.button()==3 && event.event_type()==gdk::EventType::ButtonPress;
            if (!double&&!right)||event.window()!=tree.bin_window(){return glib::Propagation::Proceed;}
            let (x,y)=event.position();
            let Some((Some(path),Some(column),_,_))=tree.path_at_pos(x as i32,y as i32)else{return glib::Propagation::Proceed;};
            let Some(ui)=weak.upgrade()else{return glib::Propagation::Proceed;};
            let Some(index)=row_index(&path)else{return glib::Propagation::Proceed;};
            if let Some(renderer)=gtk::prelude::CellLayoutExt::cells(&column).into_iter().next(){
                if renderer.is::<gtk::CellRendererPixbuf>(){
                    if right{icon_menu(&ui,tree,event,Some((method,index)));}
                    else{glib::idle_add_local_once(move||{if let Some(icon)=read_image(&ui){change_icon(&ui,Some((method,index)),Some(icon));}});}
                }else if double{
                    if let Ok(text)=renderer.downcast::<gtk::CellRendererText>(){
                        text.set_editable(true);tree.set_cursor_on_cell(&path,Some(&column),Some(&text),true);text.set_editable(false);
                    }
                }else{return glib::Propagation::Proceed;}
            }
            glib::Propagation::Stop
        });
    }
    let weak=Rc::downgrade(&ui);notebook.connect_switch_page(move|_,_,page|{
        if let Some(ui)=weak.upgrade(){
            let timings=page<2;ui.toolbar.set_sensitive(timings);
            if timings{{let mut slot=ui.editor.borrow_mut();if let Some(e)=slot.as_mut(){e.select_timing_method(if page==0{TimingMethod::RealTime}else{TimingMethod::GameTime});}}ui.refresh(false);}
        }
    });
    for (widget,kind) in [(&ui.game_name,0),(&ui.category,1),(&ui.offset,2),(&ui.attempts,3),(&platform,4),(&region,5),(&ui.run_id,6)]{
        let weak=Rc::downgrade(&ui);widget.connect_changed(move|entry|{
            let Some(ui)=weak.upgrade()else{return;};if ui.updating.get(){return;}
            let mut slot=ui.editor.borrow_mut();let Some(e)=slot.as_mut()else{return;};let s=entry.text();
            match kind{0=>e.set_game_name(s.as_str()),1=>e.set_category_name(s.as_str()),2=>{let _=e.parse_and_set_offset(s.trim());},3=>{let _=e.parse_and_set_attempt_count(s.trim());},4=>e.set_platform_name(s.as_str()),5=>e.set_region_name(s.as_str()),_=>e.set_run_id(s.as_str())}
        });
    }
    let weak=Rc::downgrade(&ui);emulator.connect_toggled(move|b|{if let Some(ui)=weak.upgrade(){if let Some(e)=ui.editor.borrow_mut().as_mut(){e.set_emulator_usage(b.is_active());}}});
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
            if let Err(msg)=response_ui._catalog.auto_panel.commit(){error(&response_ui,&msg);return;}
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
        build(&parent,editor,send,shared);
    });
    let result=if let Err(e)=scheduled{Err(e.to_string())}else{receive.await.map_err(|_|"Splits editor closed unexpectedly.".to_string())};
    let mut e=engine.lock().map_err(|e|e.to_string())?;e.editing=false;
    let Some(run)=result?else{return Ok(None);};
    safe_to_replace(&e)?;
    let method=e.timer.current_timing_method();let comparison=e.timer.current_comparison().to_string();
    e.timer.set_run(run).map_err(|_|"Invalid run.".to_string())?;
    e.timer.set_current_timing_method(method);
    if e.timer.set_current_comparison(comparison.as_str()).is_err(){let _=e.timer.set_current_comparison("Personal Best");}
    if !e.has_run{e.path=None;}e.has_run=true;
    let result=view(&e);let game=e.timer.run().game_name().to_owned();drop(e);
    crate::autosplitter::restore(engine.inner().clone(),game);
    Ok(Some(result))
}

#[cfg(test)]
mod tests {
    use super::*;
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
