// GTK controls for a staged auto splitter activation. The running timer
// is not changed until Splits Editor is accepted.
use crate::{autosplitter::{self,Worker},catalog::{self,AutoSplitter},Shared};
use gtk::{glib,gio,prelude::*};
use std::{cell::{Cell,RefCell},rc::Rc,sync::Arc};
pub struct Panel{
    pub widget:gtk::Box, label:gtk::Label, activate:gtk::Button, settings:gtk::Button, website:gtk::Button,
    dialog:gtk::Dialog,engine:Shared,game:RefCell<String>,entry:RefCell<Option<AutoSplitter>>,
    description:RefCell<String>,draft:RefCell<Option<Arc<Worker>>>,disabled:Cell<bool>,
    busy:Cell<bool>,revision:Cell<u64>,notice:RefCell<Option<String>>,
}
impl Panel{
    pub fn new(dialog:&gtk::Dialog,engine:Shared)->Rc<Self>{
        let widget=gtk::Box::new(gtk::Orientation::Horizontal,6);
        let label=gtk::Label::new(Some("There is no Auto Splitter available for this game."));
        label.set_line_wrap(true);label.set_xalign(0.0);label.set_hexpand(true);
        let activate=gtk::Button::with_label("Activate");let settings=gtk::Button::with_label("Settings");let website=gtk::Button::with_label("Website");
        website.set_no_show_all(true);website.hide();
        widget.pack_start(&label,true,true,0);widget.pack_start(&activate,false,false,0);widget.pack_start(&settings,false,false,0);widget.pack_start(&website,false,false,0);
        let panel=Rc::new(Self{widget,label,activate,settings,website,dialog:dialog.clone(),engine,game:RefCell::new(String::new()),entry:RefCell::new(None),
            description:RefCell::new("There is no Auto Splitter available for this game.".into()),draft:RefCell::new(None),disabled:Cell::new(false),busy:Cell::new(false),revision:Cell::new(0),notice:RefCell::new(None)});
        let weak=Rc::downgrade(&panel);
        panel.activate.connect_clicked(move|_|{if let Some(p)=weak.upgrade(){p.activate_clicked();}});
        let weak=Rc::downgrade(&panel);
        panel.settings.connect_clicked(move|_|{if let Some(p)=weak.upgrade(){p.settings_clicked();}});
        let weak=Rc::downgrade(&panel);
        panel.website.connect_clicked(move|_|{if let Some(p)=weak.upgrade(){
            let url=p.entry.borrow().as_ref().and_then(autosplitter::website);
            if let Some(url)=url{if let Err(e)=gio::AppInfo::launch_default_for_uri(&url,None::<&gio::AppLaunchContext>){p.message(&format!("Could not open Website: {e}"));}}
        }});
        let weak=Rc::downgrade(&panel);
        glib::timeout_add_local(std::time::Duration::from_millis(500),move||{
            if let Some(p)=weak.upgrade(){p.refresh();glib::ControlFlow::Continue}else{glib::ControlFlow::Break}
        });
        panel.refresh();panel
    }
    pub fn update(&self,game:&str,entry:Option<AutoSplitter>,description:&str){
        if !catalog::same_name(&self.game.borrow(),game){
            self.revision.set(self.revision.get()+1);self.draft.borrow_mut().take();self.disabled.set(false);self.busy.set(false);self.notice.borrow_mut().take();
        }
        *self.game.borrow_mut()=game.to_owned();*self.entry.borrow_mut()=entry;*self.description.borrow_mut()=description.to_owned();self.refresh();
    }
    fn worker(&self)->Option<Arc<Worker>>{
        if self.disabled.get(){return None;}
        self.draft.borrow().clone().or_else(||autosplitter::for_game(&self.game.borrow()))
    }
    fn refresh(&self){
        let worker=self.worker();let state=worker.as_ref().map(|w|w.status());
        let active=state.as_ref().map(|s|s.ready).unwrap_or(false);
        let has_entry=self.entry.borrow().is_some();
        let busy=self.busy.get();
        self.activate.set_label(if busy{"Loading…"}else if active{"Deactivate"}else{"Activate"});
        self.activate.set_sensitive(!busy&&(has_entry||active));
        self.settings.set_sensitive(!busy&&active);
        self.website.set_visible(self.entry.borrow().as_ref().and_then(autosplitter::website).is_some());
        let notice=self.notice.borrow();
        let description=self.description.borrow();
        let error=state.as_ref().and_then(|s|s.error.as_deref());
        let text=notice.as_deref().or(error).unwrap_or(description.as_str());
        self.label.set_text(text);
        let tooltip=worker.as_ref().map(|w|format!("{}\nSettings are applied to the timer when you press OK.",w.config.source));
        self.label.set_tooltip_text(tooltip.as_deref());
    }
    fn message(&self,text:&str){
        let d=gtk::MessageDialog::new(Some(&self.dialog),gtk::DialogFlags::MODAL|gtk::DialogFlags::DESTROY_WITH_PARENT,
            gtk::MessageType::Info,gtk::ButtonsType::Ok,text);
        d.run();unsafe{d.destroy()};
    }
    fn begin(self:&Rc<Self>,work:impl FnOnce()->Result<Arc<Worker>,String>+Send+'static){
        self.busy.set(true);self.notice.borrow_mut().take();self.refresh();
        let revision=self.revision.get()+1;self.revision.set(revision);
        let weak=Rc::downgrade(self);
        crate::catalog_ui::background(work,move|result|{
            if let Some(p)=weak.upgrade(){
                if p.revision.get()!=revision{return;}
                p.busy.set(false);
                match result{
                    Ok(worker)=>{*p.draft.borrow_mut()=Some(worker);p.disabled.set(false);},
                    Err(error)=>{*p.notice.borrow_mut()=Some(error.clone());p.message(&error);}
                }
                p.refresh();
            }
        });
    }
    fn activate_clicked(self:&Rc<Self>){
        if self.busy.get(){return;}
        if self.worker().map(|w|w.status().ready).unwrap_or(false){
            self.draft.borrow_mut().take();self.disabled.set(true);self.notice.borrow_mut().take();self.refresh();return;
        }
        let Some(entry)=self.entry.borrow().clone()else{return;};
        let game=self.game.borrow().clone();let engine=self.engine.clone();
        self.begin(move||{let config=autosplitter::install(&game,&entry)?;autosplitter::start(config,engine)});
    }
    fn settings_clicked(self:&Rc<Self>){
        let Some(worker)=self.worker()else{return;};
        let snapshot=worker.status();
        let d=gtk::Dialog::builder().title("Auto Splitter Settings").transient_for(&self.dialog).modal(true)
            .destroy_with_parent(true).default_width(460).default_height(360).build();
        d.add_button("Cancel",gtk::ResponseType::Cancel);d.add_button("OK",gtk::ResponseType::Ok);
        let content=gtk::Box::new(gtk::Orientation::Vertical,6);content.set_border_width(12);
        let scroll=gtk::ScrolledWindow::new(None::<&gtk::Adjustment>,None::<&gtk::Adjustment>);scroll.set_policy(gtk::PolicyType::Automatic,gtk::PolicyType::Automatic);
        scroll.set_vexpand(true);scroll.add(&content);d.content_area().pack_start(&scroll,true,true,0);
        let mut checks=Vec::new();
        if snapshot.settings.is_empty(){
            let label=gtk::Label::new(Some("This auto splitter has not registered any settings yet. If it registers settings after attaching to the game, start the game and reopen Settings."));
            label.set_line_wrap(true);label.set_xalign(0.0);content.pack_start(&label,false,false,0);
        }
        for setting in &snapshot.settings{
            let check=gtk::CheckButton::with_label(if setting.description.is_empty(){&setting.key}else{&setting.description});
            check.set_active(setting.value);check.set_tooltip_text(Some(&setting.key));content.pack_start(&check,false,false,0);
            checks.push((setting.key.clone(),setting.value,check));
        }
        d.show_all();let response=d.run();
        let mut config=worker.config.clone();let mut changed=false;
        if response==gtk::ResponseType::Ok{for (key,old,check) in checks{if check.is_active()!=old{config.values.insert(key,check.is_active());changed=true;}}}
        unsafe{d.destroy()};
        if changed{let engine=self.engine.clone();self.begin(move||autosplitter::start(config,engine));}
    }
    pub fn commit(&self)->Result<(),String>{
        if self.busy.get(){return Err("Wait for the auto splitter to finish loading, or press Cancel.".into());}
        let draft=self.draft.borrow().clone();autosplitter::commit(&self.game.borrow(),draft,self.disabled.get())?;
        self.draft.borrow_mut().take();Ok(())
    }
}
