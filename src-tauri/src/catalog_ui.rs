// Editable native selectors. Requests run off-thread, and stale results are ignored.
use crate::catalog::{self,AutoSplitter,Category,Game};
use gtk::{gdk,glib,prelude::*};
use std::{cell::{Cell,RefCell},rc::Rc,sync::{Arc,mpsc},time::Duration,collections::HashMap};

const NO_AUTO:&str="There is no Auto Splitter available for this game.";

pub(crate) fn background<T:Send+'static>(work:impl FnOnce()->T+Send+'static,done:impl FnOnce(T)+'static){
    let (send,recv)=mpsc::channel();
    std::thread::spawn(move||{let _=send.send(work());});
    let mut done=Some(done);
    glib::timeout_add_local(Duration::from_millis(50),move||match recv.try_recv(){
        Ok(result)=>{if let Some(done)=done.take(){done(result);}glib::ControlFlow::Break},
        Err(mpsc::TryRecvError::Empty)=>glib::ControlFlow::Continue,
        Err(mpsc::TryRecvError::Disconnected)=>glib::ControlFlow::Break,
    });
}

pub struct Picker{
    pub widget:gtk::Box,
    entry:gtk::Entry,
    arrow:gtk::Button,
    pop:gtk::Popover,
    list:gtk::ListBox,
    scroll:gtk::ScrolledWindow,
    status:gtk::Label,
}
impl Picker{
    pub fn new(entry:&gtk::Entry)->Self{
        let widget=gtk::Box::new(gtk::Orientation::Horizontal,0);
        widget.style_context().add_class("linked");widget.set_hexpand(true);
        widget.pack_start(entry,true,true,0);
        let arrow=gtk::Button::from_icon_name(Some("pan-down-symbolic"),gtk::IconSize::Button);
        arrow.set_tooltip_text(Some("Show suggestions"));
        widget.pack_start(&arrow,false,false,0);
        let pop=gtk::Popover::new(Some(&widget));pop.set_position(gtk::PositionType::Bottom);pop.set_modal(false);pop.set_no_show_all(true);
        let content=gtk::Box::new(gtk::Orientation::Vertical,4);content.set_border_width(4);
        let status=gtk::Label::new(None);status.set_xalign(0.0);status.set_margin_start(6);status.set_margin_end(6);
        let list=gtk::ListBox::new();list.set_selection_mode(gtk::SelectionMode::Single);list.set_activate_on_single_click(true);
        let scroll=gtk::ScrolledWindow::new(None::<&gtk::Adjustment>,None::<&gtk::Adjustment>);
        scroll.set_policy(gtk::PolicyType::Never,gtk::PolicyType::Automatic);scroll.set_max_content_height(260);scroll.set_propagate_natural_height(true);
        scroll.add(&list);content.pack_start(&status,false,false,4);content.pack_start(&scroll,true,true,0);
        pop.add(&content);content.show_all();scroll.hide();
        Self{widget,entry:entry.clone(),arrow,pop,list,scroll,status}
    }
    fn show(&self){
        self.pop.set_size_request(self.widget.allocated_width().max(260),-1);
        if !self.pop.is_visible(){self.pop.popup();}
    }
    fn hide(&self){if self.pop.is_visible(){self.pop.popdown();}}
    fn clear(&self){for row in self.list.children(){self.list.remove(&row);}}
    fn message(&self,s:&str){
        self.clear();self.status.set_text(s);self.status.show();self.scroll.hide();
    }
    fn rows(&self,items:impl Iterator<Item=String>,empty:&str){
        self.clear();let mut count=0;
        for item in items{
            let row=gtk::ListBoxRow::new();
            let label=gtk::Label::new(Some(&item));label.set_xalign(0.0);
            label.set_margin_start(7);label.set_margin_end(7);label.set_margin_top(5);label.set_margin_bottom(5);
            row.add(&label);self.list.add(&row);row.show_all();count+=1;
        }
        if count==0{self.status.set_text(empty);self.status.show();self.scroll.hide();}
        else{self.status.hide();self.scroll.show();}
    }
    fn contains(&self,focus:&gtk::Widget)->bool{
        focus==self.entry.upcast_ref::<gtk::Widget>()||focus==self.arrow.upcast_ref::<gtk::Widget>()||
            focus.is_ancestor(&self.widget)||focus.is_ancestor(&self.pop)
    }
    fn keyboard(&self,event:&gdk::EventKey)->glib::Propagation{
        if event.keyval()==gdk::keys::constants::Escape && self.pop.is_visible(){
            self.hide();return glib::Propagation::Stop;
        }
        if event.keyval()==gdk::keys::constants::Down && self.pop.is_visible(){
            if let Some(row)=self.list.row_at_index(0){self.list.select_row(Some(&row));row.grab_focus();return glib::Propagation::Stop;}
        }
        glib::Propagation::Proceed
    }
}

pub(crate) struct ChoicePicker {
    widget: gtk::Box,
    entry: gtk::Entry,
    menu: gtk::Menu,
}

impl ChoicePicker {
    pub(crate) fn new(editable: bool) -> Rc<Self> {
        let entry = gtk::Entry::new();
        entry.set_editable(editable);
        entry.set_hexpand(true);
        let widget = gtk::Box::new(gtk::Orientation::Horizontal, 0);
        widget.style_context().add_class("linked");
        widget.set_hexpand(true);
        let arrow = gtk::Button::from_icon_name(Some("pan-down-symbolic"), gtk::IconSize::Button);
        arrow.set_tooltip_text(Some("Show choices"));
        widget.pack_start(&entry, true, true, 0);
        widget.pack_start(&arrow, false, false, 0);
        let choices = Rc::new(Self { widget, entry, menu: gtk::Menu::new() });
        choices.menu.set_attach_widget(Some(&choices.widget));
        let weak = Rc::downgrade(&choices);
        arrow.connect_button_press_event(move |_, event| {
            if event.button() == 1 {
                if let Some(choices) = weak.upgrade() {
                    choices.show(Some(event));
                    return glib::Propagation::Stop;
                }
            }
            glib::Propagation::Proceed
        });
        let weak = Rc::downgrade(&choices);
        arrow.connect_clicked(move |_| {
            if let Some(choices) = weak.upgrade() { choices.show(None); }
        });
        let weak = Rc::downgrade(&choices);
        choices.entry.connect_key_press_event(move |_, event| {
            if event.keyval() == gdk::keys::constants::Down {
                if let Some(choices) = weak.upgrade() {
                    choices.show(Some(event));
                    choices.menu.select_first(true);
                    return glib::Propagation::Stop;
                }
            }
            glib::Propagation::Proceed
        });
        choices
    }

    fn show(&self, event: Option<&gdk::Event>) {
        self.menu.set_size_request(self.widget.allocated_width(), -1);
        self.menu.popup_at_widget(&self.widget, gdk::Gravity::SouthWest, gdk::Gravity::NorthWest, event);
    }

    pub(crate) fn widget(&self) -> &gtk::Box { &self.widget }
    pub(crate) fn entry(&self) -> &gtk::Entry { &self.entry }

    pub(crate) fn set_choices(&self, values: impl IntoIterator<Item = String>, selected: &str) {
        self.menu.popdown();
        for item in self.menu.children() { self.menu.remove(&item); }
        for value in std::iter::once(String::new()).chain(values) {
            let item = gtk::MenuItem::with_label(if value.is_empty() { "None" } else { &value });
            let entry = self.entry.downgrade();
            item.connect_activate(move |_| {
                if let Some(entry) = entry.upgrade() { entry.set_text(&value); }
            });
            self.menu.append(&item);
        }
        self.menu.show_all();
        if self.entry().text().as_str() != selected { self.entry().set_text(selected); }
    }
}

pub struct CatalogUi{
    game:Picker, category:Picker, pub auto_panel:Rc<crate::autosplitter_ui::Panel>,
    game_seq:Cell<u64>, category_seq:Cell<u64>,
    games:RefCell<Vec<Game>>, categories:RefCell<Vec<Category>>, shown_categories:RefCell<Vec<String>>,
    selected:RefCell<Option<Game>>,
    applying_game:Cell<bool>, applying_category:Cell<bool>,
    categories_pending:Cell<bool>, categories_failed:Cell<bool>,
    game_cache:RefCell<HashMap<String,Vec<Game>>>,
    cat_cache:RefCell<HashMap<String,Vec<Category>>>,
    registry:RefCell<Option<Result<Arc<Vec<AutoSplitter>>,String>>>,
    context_changed:RefCell<Option<Box<dyn Fn()>>>,
}
impl CatalogUi{
    pub fn connect(dialog:&gtk::Dialog,game:Picker,category:Picker,auto_panel:Rc<crate::autosplitter_ui::Panel>)->Rc<Self>{
        let ui=Rc::new(Self{game,category,auto_panel,game_seq:Cell::new(0),category_seq:Cell::new(0),
            games:RefCell::new(Vec::new()),categories:RefCell::new(Vec::new()),shown_categories:RefCell::new(Vec::new()),
            selected:RefCell::new(None),applying_game:Cell::new(false),applying_category:Cell::new(false),
            categories_pending:Cell::new(false),categories_failed:Cell::new(false),
            game_cache:RefCell::new(HashMap::new()),cat_cache:RefCell::new(HashMap::new()),registry:RefCell::new(None),
            context_changed:RefCell::new(None)});
        let weak=Rc::downgrade(&ui);
        ui.game.entry.connect_changed(move|_|{if let Some(ui)=weak.upgrade(){
            if ui.applying_game.get(){return;}
            ui.invalidate_game();
            ui.update_auto();
            ui.queue_games(ui.game.entry.has_focus(),true);
        }});
        let weak=Rc::downgrade(&ui);
        ui.game.arrow.connect_clicked(move|_|{if let Some(ui)=weak.upgrade(){
            if ui.game.pop.is_visible(){ui.game.hide();}else{
                ui.category.hide();ui.queue_games(true,false);
            }
        }});
        let weak=Rc::downgrade(&ui);
        ui.game.list.connect_row_activated(move|_,row|{if let Some(ui)=weak.upgrade(){
            let picked=ui.games.borrow().get(row.index() as usize).cloned();
            if let Some(game)=picked{ui.choose_game(game);}
        }});
        let weak=Rc::downgrade(&ui);
        ui.category.entry.connect_changed(move|_|{if let Some(ui)=weak.upgrade(){
            if !ui.applying_category.get()&&ui.selected.borrow().is_some(){
                ui.show_categories(false);
                if ui.category.entry.has_focus(){ui.game.hide();ui.category.show();}
            }
            ui.notify_context();
        }});
        let weak=Rc::downgrade(&ui);
        ui.category.arrow.connect_clicked(move|_|{if let Some(ui)=weak.upgrade(){
            if ui.category.pop.is_visible(){ui.category.hide();return;}
            ui.game.hide();ui.show_categories(true);ui.category.show();
            if ui.categories_failed.get(){
                let game=ui.selected.borrow().clone();
                if let Some(game)=game{ui.fetch_categories(game);}
            }
        }});
        let weak=Rc::downgrade(&ui);
        ui.category.list.connect_row_activated(move|_,row|{if let Some(ui)=weak.upgrade(){
            let name=ui.shown_categories.borrow().get(row.index() as usize).cloned();
            if let Some(name)=name{
                ui.applying_category.set(true);ui.category.entry.set_text(&name);ui.applying_category.set(false);
                ui.category.hide();
            }
        }});
        let weak=Rc::downgrade(&ui);
        dialog.connect_set_focus(move|_,focus|{if let Some(ui)=weak.upgrade(){
            // Non-modal suggestions must close when the user moves to a
            // different editor control, without interfering with typing.
            if let Some(f)=focus{
                if !ui.game.contains(f){ui.game.hide();}
                if !ui.category.contains(f){ui.category.hide();}
            }
        }});
        for (picker,is_game) in [(&ui.game,true),(&ui.category,false)]{
            let weak=Rc::downgrade(&ui);
            picker.entry.connect_key_press_event(move|_,event|{
                if let Some(ui)=weak.upgrade(){let p=if is_game{&ui.game}else{&ui.category};return p.keyboard(event);}
                glib::Propagation::Proceed
            });
        }
        let weak=Rc::downgrade(&ui);
        dialog.connect_focus_out_event(move|_,_|{if let Some(ui)=weak.upgrade(){ui.game.hide();ui.category.hide();}glib::Propagation::Proceed});
        ui
    }
    pub fn start(self:&Rc<Self>){
        self.update_auto();
        let weak=Rc::downgrade(self);
        background(catalog::registry,move|result|{if let Some(ui)=weak.upgrade(){*ui.registry.borrow_mut()=Some(result);ui.update_auto();}});
        if !self.game.entry.text().trim().is_empty(){self.queue_games(false,false);}
    }
    pub fn connect_context_changed(&self,handler:impl Fn()+'static){
        *self.context_changed.borrow_mut()=Some(Box::new(handler));
    }
    pub fn selected_game(&self)->Option<Game>{self.selected.borrow().clone()}
    pub fn selected_category(&self)->Option<Category>{
        let name=self.category.entry.text();
        self.categories.borrow().iter().find(|category|catalog::same_name(&category.name,name.as_str())).cloned()
    }
    fn notify_context(&self){
        if let Some(handler)=self.context_changed.borrow().as_ref(){handler();}
    }
    fn invalidate_game(&self){
        self.selected.borrow_mut().take();self.category_seq.set(self.category_seq.get()+1);
        self.categories.borrow_mut().clear();self.shown_categories.borrow_mut().clear();
        self.categories_pending.set(false);self.categories_failed.set(false);
        self.category.message("Choose a game first.");self.category.hide();
        self.notify_context();
    }
    fn queue_games(self:&Rc<Self>,show:bool,debounce:bool){
        let seq=self.game_seq.get()+1;self.game_seq.set(seq);
        let query=self.game.entry.text().trim().to_string();
        self.games.borrow_mut().clear();self.game.message("Searching Speedrun.com…");
        if show{self.game.show();}
        let weak=Rc::downgrade(self);
        let run=move||{if let Some(ui)=weak.upgrade(){
            if ui.game_seq.get()!=seq{return;}
            let cached=ui.game_cache.borrow().get(&query.to_lowercase()).cloned();
            if let Some(games)=cached{ui.apply_games(seq,Ok(games));return;}
            let weak=Rc::downgrade(&ui);
            let key=query.to_lowercase();
            background(move||catalog::games(&query),move|result|{if let Some(ui)=weak.upgrade(){
                if let Ok(games)=&result{ui.game_cache.borrow_mut().insert(key,games.clone());}
                ui.apply_games(seq,result);
            }});
        }};
        if debounce{glib::timeout_add_local_once(Duration::from_millis(400),run);}else{run();}
    }
    fn apply_games(self:&Rc<Self>,seq:u64,result:Result<Vec<Game>,String>){
        if self.game_seq.get()!=seq{return;}
        match result{
            Ok(games)=>{
                let query=self.game.entry.text();
                let exact=games.iter().find(|g|catalog::same_name(&g.name,query.as_str())).cloned();
                self.game.rows(games.iter().map(|g|g.name.clone()),"No matching games.");
                *self.games.borrow_mut()=games;
                // Resolve existing LSS names automatically without rewriting them.
                if let Some(game)=exact{
                    let same=self.selected.borrow().as_ref().map(|g|g.id==game.id).unwrap_or(false);
                    if !same{*self.selected.borrow_mut()=Some(game.clone());self.fetch_categories(game);}
                }
            },
            Err(_)=>{self.games.borrow_mut().clear();self.game.message("Could not reach Speedrun.com. Click the arrow to retry.");}
        }
    }
    fn choose_game(self:&Rc<Self>,game:Game){
        self.game_seq.set(self.game_seq.get()+1);self.invalidate_game();
        self.applying_game.set(true);self.game.entry.set_text(&game.name);self.applying_game.set(false);
        self.game.hide();*self.selected.borrow_mut()=Some(game.clone());self.update_auto();self.fetch_categories(game);
    }
    fn fetch_categories(self:&Rc<Self>,game:Game){
        let seq=self.category_seq.get()+1;self.category_seq.set(seq);
        self.categories_pending.set(true);self.categories_failed.set(false);
        self.category.message("Loading categories…");
        self.notify_context();
        let cached=self.cat_cache.borrow().get(&game.id).cloned();
        if let Some(categories)=cached{self.apply_categories(seq,Ok(categories));return;}
        let weak=Rc::downgrade(self);let id=game.id;let key=id.clone();
        background(move||catalog::categories(&id),move|result|{if let Some(ui)=weak.upgrade(){
            if let Ok(categories)=&result{ui.cat_cache.borrow_mut().insert(key,categories.clone());}
            ui.apply_categories(seq,result);
        }});
    }
    fn apply_categories(&self,seq:u64,result:Result<Vec<Category>,String>){
        if self.category_seq.get()!=seq{return;}
        self.categories_pending.set(false);
        match result{
            Ok(categories)=>{*self.categories.borrow_mut()=categories;self.categories_failed.set(false);self.show_categories(true);},
            Err(_)=>{self.categories_failed.set(true);self.category.message("Could not load categories. Click the arrow to retry.");}
        }
        self.notify_context();
    }
    fn show_categories(&self,all:bool){
        if self.selected.borrow().is_none(){self.category.message("Choose a game first.");return;}
        if self.categories_pending.get(){self.category.message("Loading categories…");return;}
        if self.categories_failed.get(){self.category.message("Could not load categories. Click the arrow to retry.");return;}
        let query=self.category.entry.text().to_lowercase();
        let shown:Vec<String>=self.categories.borrow().iter()
            .filter(|category|all||category.name.to_lowercase().contains(&query))
            .map(|category|category.name.clone()).collect();
        self.category.rows(shown.iter().cloned(),"No matching categories.");
        *self.shown_categories.borrow_mut()=shown;
    }
    fn update_auto(&self){
        let name=self.game.entry.text();
        if name.trim().is_empty(){self.auto_panel.update(name.as_str(),None,NO_AUTO);return;}
        let registry=self.registry.borrow();
        match registry.as_ref(){
            None=>self.auto_panel.update(name.as_str(),None,"Checking for an Auto Splitter…"),
            Some(Err(_))=>self.auto_panel.update(name.as_str(),None,"Could not check Auto Splitter availability."),
            Some(Ok(entries))=>{
                if let Some(entry)=catalog::autosplitter(entries,name.as_str()){
                    self.auto_panel.update(name.as_str(),Some(entry.clone()),if entry.description.is_empty(){"Auto Splitter available."}else{&entry.description});
                }else{self.auto_panel.update(name.as_str(),None,NO_AUTO);}
            }
        }
    }
}
