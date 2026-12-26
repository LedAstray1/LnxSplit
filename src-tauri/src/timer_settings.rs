// Native settings notebook; the shared schema is supplied by the layout model.
// Changes preview immediately; the nested and outer dialogs remain transactional.
use gtk::{gdk, prelude::*};
use serde::Deserialize;
use serde_json::{Map, Value};
use std::{cell::RefCell, collections::HashMap, rc::Rc};
use crate::layout_editor::Preview;

#[derive(Clone, Deserialize)]
pub struct Group { label: String, fields: Vec<Field> }
#[derive(Clone, Deserialize)]
struct Field {
    key: String, label: String, kind: String, value: Value,
    #[serde(default)] options: Vec<(String,String)>,
    min: Option<f64>, max: Option<f64>,
    depends: Option<(String,Value)>,
}
pub type Schemas = HashMap<String,Vec<Group>>;
type Reader = Box<dyn Fn() -> Value>;
type Changed = Rc<dyn Fn(String,Value)>;
struct Control { key: String, get: Reader }
enum Trigger { Check(gtk::CheckButton), Combo(gtk::ComboBoxText) }
fn label(text:&str)->gtk::Label { let w=gtk::Label::new(Some(text));w.set_xalign(0.0);w }
fn color_hex(rgba:gdk::RGBA)->String {
    let n=|v:f64|(v.clamp(0.0,1.0)*255.0).round() as u8;
    format!("#{:02x}{:02x}{:02x}{:02x}",n(rgba.red()),n(rgba.green()),n(rgba.blue()),n(rgba.alpha()))
}
fn editable_page(groups:&[Group], settings:&Map<String,Value>, changed:Changed)->(gtk::ScrolledWindow,Vec<Control>) {
    let scroll=gtk::ScrolledWindow::new(None::<&gtk::Adjustment>,None::<&gtk::Adjustment>);
    scroll.set_policy(gtk::PolicyType::Never,gtk::PolicyType::Automatic);
    let body=gtk::Box::new(gtk::Orientation::Vertical,10);body.set_border_width(12);scroll.add(&body);
    let mut controls=Vec::new();
    let mut triggers=HashMap::<String,Trigger>::new();
    let mut dependencies=Vec::<(gtk::Widget,String,Value)>::new();
    for group in groups {
        let container=gtk::Box::new(gtk::Orientation::Vertical,7);
        if group.label.is_empty(){body.pack_start(&container,false,false,0);}
        else{
            let frame=gtk::Frame::new(Some(&group.label));container.set_border_width(9);
            frame.add(&container);body.pack_start(&frame,false,false,0);
        }
        for field in &group.fields{
            let value=settings.get(&field.key).unwrap_or(&field.value);
            let row=gtk::Box::new(gtk::Orientation::Horizontal,12);
            let (widget,get):(gtk::Widget,Reader)=match field.kind.as_str(){
                "check"=>{
                    let w=gtk::CheckButton::with_label(&field.label);
                    w.set_active(value.as_bool().unwrap_or(false));
                    triggers.insert(field.key.clone(),Trigger::Check(w.clone()));
                    let a=w.clone();(w.upcast(),Box::new(move||Value::Bool(a.is_active())))
                },
                "select"=>{
                    let w=gtk::ComboBoxText::new();
                    for (v,l) in &field.options{w.append(Some(v),l);}
                    let v=value.as_str().unwrap_or("");
                    if !field.options.iter().any(|(key,_)|key==v){w.append(Some(v),v);}
                    w.set_active_id(Some(v));w.set_hexpand(true);
                    triggers.insert(field.key.clone(),Trigger::Combo(w.clone()));
                    let a=w.clone();(w.upcast(),Box::new(move||Value::String(a.active_id().map(|s|s.to_string()).unwrap_or_default())))
                },
                "slider"=>{
                    let w=gtk::Scale::with_range(gtk::Orientation::Horizontal,field.min.unwrap_or(0.0),field.max.unwrap_or(100.0),1.0);
                    w.set_value(value.as_f64().unwrap_or(0.0));w.set_draw_value(true);w.set_digits(0);w.set_hexpand(true);
                    let a=w.clone();(w.upcast(),Box::new(move||Value::from(a.value().round() as i64)))
                },
                "color"=>{
                    let w=gtk::ColorButton::new();gtk::prelude::ColorChooserExt::set_use_alpha(&w,true);
                    if let Some(v)=value.as_str(){
                        if v.starts_with('#')&&v.len()==9&&v.as_bytes().iter().skip(1).all(u8::is_ascii_hexdigit){
                            let n=|i:usize|u8::from_str_radix(&v[i..i+2],16).unwrap_or(0) as f64/255.0;
                            w.set_rgba(&gdk::RGBA::new(n(1),n(3),n(5),n(7)));
                        }else if let Ok(c)=gdk::RGBA::parse(v){w.set_rgba(&c);}
                    }
                    let a=w.clone();(w.upcast(),Box::new(move||Value::String(color_hex(a.rgba()))))
                },
                "font"=>{
                    let w=gtk::FontButton::new();w.set_font(value.as_str().unwrap_or("Sans 10"));w.set_hexpand(true);
                    let a=w.clone();(w.upcast(),Box::new(move||Value::String(a.font().map(|s|s.to_string()).unwrap_or_else(||"Sans 10".into()))))
                },
                _=>continue,
            };
            // Connect after setting the initial value. Every user adjustment
            // updates just this component in the nested draft, including
            // each intermediate slider value rather than only the final one.
            let changed=changed.clone();let key=field.key.clone();
            if let Some(w)=widget.downcast_ref::<gtk::CheckButton>(){
                w.connect_toggled(move|w|changed(key.clone(),Value::Bool(w.is_active())));
            }else if let Some(w)=widget.downcast_ref::<gtk::ComboBoxText>(){
                w.connect_changed(move|w|{if let Some(v)=w.active_id(){changed(key.clone(),Value::String(v.to_string()));}});
            }else if let Some(w)=widget.downcast_ref::<gtk::Scale>(){
                w.connect_value_changed(move|w|changed(key.clone(),Value::from(w.value().round() as i64)));
            }else if let Some(w)=widget.downcast_ref::<gtk::ColorButton>(){
                w.connect_color_set(move|w|changed(key.clone(),Value::String(color_hex(w.rgba()))));
            }else if let Some(w)=widget.downcast_ref::<gtk::FontButton>(){
                w.connect_font_set(move|w|{if let Some(v)=w.font(){changed(key.clone(),Value::String(v.to_string()));}});
            }
            if field.kind!="check"{
                let l=label(&field.label);l.set_size_request(165,-1);row.pack_start(&l,false,false,0);
            }
            let expand=matches!(field.kind.as_str(),"select"|"slider"|"font");
            row.pack_start(&widget,expand,expand,0);container.pack_start(&row,false,false,0);
            if let Some((key,v))=&field.depends{dependencies.push((row.upcast(),key.clone(),v.clone()));}
            controls.push(Control{key:field.key.clone(),get});
        }
    }
    for (target,key,expected) in dependencies{
        match triggers.get(&key){
            Some(Trigger::Check(w))=>{
                let desired=expected.as_bool().unwrap_or(false);
                target.set_sensitive(w.is_active()==desired);
                let t=target.downgrade();w.connect_toggled(move|w|{if let Some(t)=t.upgrade(){t.set_sensitive(w.is_active()==desired);}});
            },
            Some(Trigger::Combo(w))=>{
                let expected=expected.as_str().unwrap_or("").to_owned();
                let enabled=move|w:&gtk::ComboBoxText|{
                    let v=w.active_id();let v=v.as_deref().unwrap_or("");
                    match expected.as_str(){"gradient"=>v=="vertical"||v=="horizontal","!transparent"=>v!="transparent",_=>v==expected.as_str()}
                };
                target.set_sensitive(enabled(w));let t=target.downgrade();
                w.connect_changed(move|w|{if let Some(t)=t.upgrade(){t.set_sensitive(enabled(w));}});
            },
            _=>{},
        }
    }
    (scroll,controls)
}

fn placeholder()->gtk::Box {
    let body=gtk::Box::new(gtk::Orientation::Vertical,0);
    body.set_border_width(14);
    let text=label("Settings are not implemented yet.");
    text.set_sensitive(false);
    body.pack_start(&text,false,false,0);
    body
}

pub fn edit(parent:&gtk::Dialog, entries:&mut [super::layout_editor::LayoutComponent], schemas:&Schemas, selected:Option<usize>, preview:Preview)->bool{
    let dialog=gtk::Dialog::builder().title("Layout Settings").transient_for(parent).modal(true)
        .destroy_with_parent(true).default_width(570).default_height(720).resizable(true).build();
    dialog.add_button("Cancel",gtk::ResponseType::Cancel);
    dialog.add_button("OK",gtk::ResponseType::Ok);dialog.set_default_response(gtk::ResponseType::Ok);
    let tabs=gtk::Notebook::new();tabs.set_scrollable(true);
    // One real notebook page per component, in exactly the layout order;
    // duplicates and unsupported imported components remain separate pages.
    tabs.append_page(&placeholder(),Some(&gtk::Label::new(Some("Layout"))));
    let draft=Rc::new(RefCell::new(entries.to_vec()));
    let mut pages=Vec::new();let mut initial=0;
    for (index,entry) in entries.iter().enumerate(){
        let name=gtk::Label::new(Some(&entry.label()));
        let tab=if let Some(groups)=schemas.get(entry.kind()){
            let values=entry.settings();
            let changed:Changed={
                let draft=draft.clone();let p=preview.clone();
                Rc::new(move|key,value|{
                    let mut draft=draft.borrow_mut();
                    let mut settings=draft[index].settings();
                    settings.insert(key,value);
                    draft[index].set_settings(settings);
                    p(&draft);
                })
            };
            let (page,controls)=editable_page(groups,&values,changed);
            pages.push((index,controls));
            tabs.append_page(&page,Some(&name))
        }else{tabs.append_page(&placeholder(),Some(&name))};
        if selected==Some(index){initial=tab;}
    }
    dialog.content_area().pack_start(&tabs,true,true,0);
    dialog.show_all();tabs.set_current_page(Some(initial));
    let accepted=dialog.run()==gtk::ResponseType::Ok;
    if accepted{
        for (index,controls) in pages{
            let mut values=entries[index].settings();
            for c in controls{values.insert(c.key,(c.get)());}
            entries[index].set_settings(values);
        }
    }
    dialog.hide();unsafe{dialog.destroy()};accepted
}
