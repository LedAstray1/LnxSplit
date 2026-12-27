// Native settings notebook; the shared schema is supplied by the layout model.
// Changes preview immediately; the nested and outer dialogs remain transactional.
use gtk::{gdk, prelude::*};
use serde::Deserialize;
use serde_json::{Map, Value};
use std::{cell::RefCell, collections::HashMap, rc::Rc};
use crate::layout_editor::{Preview,GlobalSettings};

#[derive(Clone, Deserialize)]
pub struct Group { label: String, fields: Vec<Field>, #[serde(default)] columns: Option<usize> }
#[derive(Clone, Deserialize)]
struct Field {
    key: String, label: String, kind: String, value: Value,
    #[serde(default)] options: Vec<(String,String)>,
    min: Option<f64>, max: Option<f64>,
    #[serde(default)] disabled: bool,
    #[serde(default,rename="columnOptions")] column_options: ColumnOptions,
    depends: Option<(String,Value)>,
    #[serde(default,rename="dependsAll")] depends_all: Vec<(String,Value)>,
    #[serde(default,rename="inlineGroup")] inline_group: Option<String>,
    #[serde(default,rename="fontFaceOnly")] font_face_only: bool,
    #[serde(default,rename="visibleWhen")] visible_when: Option<(String,Value)>,
    #[serde(default,rename="rowVisibleWhen")] row_visible_when: Option<(String,Value)>,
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
fn columns_editor(field:&Field,value:&Value,changed:Changed)->(gtk::Widget,Reader){
    let root=gtk::Box::new(gtk::Orientation::Vertical,8);
    let data=Rc::new(RefCell::new(value.as_array().cloned().unwrap_or_default()));
    rebuild_columns(&root,&data,&field.column_options,&field.key,&changed);
    let a=data.clone();
    (root.upcast(),Box::new(move||Value::Array(a.borrow().clone())))
}
type ColumnOptions=HashMap<String,Vec<(String,String)>>;
fn rebuild_columns(root:&gtk::Box,data:&Rc<RefCell<Vec<Value>>>,options:&ColumnOptions,key:&str,changed:&Changed){
    for child in root.children(){root.remove(&child);}
    let add=gtk::Button::with_label("Add Column");
    let len=data.borrow().len();add.set_sensitive(len<16);
    root.pack_start(&add,false,false,0);
    {
        let root=root.downgrade();let data=data.clone();let options=options.clone();let key=key.to_owned();let changed=changed.clone();
        add.connect_clicked(move |_|{
            if data.borrow().len()>=16{return;}
            data.borrow_mut().push(serde_json::json!({"name":"Time","type":"split","comparison":"current","method":"current"}));
            changed(key.clone(),Value::Array(data.borrow().clone()));
            if let Some(root)=root.upgrade(){rebuild_columns(&root,&data,&options,&key,&changed);}
        });
    }
    let snapshot=data.borrow().clone();
    for (index,column) in snapshot.iter().enumerate(){
        let frame=gtk::Frame::new(Some(&format!("Column: {}",column["name"].as_str().unwrap_or("Time"))));
        let body=gtk::Box::new(gtk::Orientation::Vertical,6);body.set_border_width(8);frame.add(&body);
        for (prop,title) in [("name","Name"),("type","Column Type"),("comparison","Comparison"),("method","Timing Method")]{
            let row=gtk::Box::new(gtk::Orientation::Horizontal,8);let l=label(title);l.set_size_request(125,-1);row.pack_start(&l,false,false,0);
            let data=data.clone();let changed=changed.clone();let key=key.to_owned();
            if prop=="name"{
                let entry=gtk::Entry::new();entry.set_text(column[prop].as_str().unwrap_or(""));entry.set_max_length(100);
                let frame=frame.downgrade();
                entry.connect_changed(move |w|{
                    let name=w.text().to_string();
                    if let Some(c)=data.borrow_mut().get_mut(index){c[prop]=Value::String(name.clone());}
                    if let Some(frame)=frame.upgrade(){frame.set_label(Some(&format!("Column: {}",name)));}
                    changed(key.clone(),Value::Array(data.borrow().clone()));
                });
                row.pack_start(&entry,true,true,0);
            }else{
                let combo=gtk::ComboBoxText::new();
                let value=column[prop].as_str().unwrap_or("");
                if let Some(choices)=options.get(prop){for (k,l) in choices{combo.append(Some(k),l);}if !choices.iter().any(|(k,_)|k==value){combo.append(Some(value),value);}}
                combo.set_active_id(Some(value));
                combo.connect_changed(move |w|{
                    if let Some(v)=w.active_id(){
                        if let Some(c)=data.borrow_mut().get_mut(index){c[prop]=Value::String(v.to_string());}
                        changed(key.clone(),Value::Array(data.borrow().clone()));
                    }
                });
                row.pack_start(&combo,true,true,0);
            }
            body.pack_start(&row,false,false,0);
        }
        let buttons=gtk::Box::new(gtk::Orientation::Horizontal,6);
        for (title,action,sensitive) in [("Move Up",-1,index>0),("Move Down",1,index+1<len),("Remove Column",0,true)]{
            let button=gtk::Button::with_label(title);button.set_sensitive(sensitive);
            let root=root.downgrade();let data=data.clone();let changed=changed.clone();let options=options.clone();let key=key.to_owned();
            button.connect_clicked(move |_|{
                {let mut cols=data.borrow_mut();if index>=cols.len(){return;}match action{
                    -1 if index>0=>cols.swap(index,index-1),
                    1 if index+1<cols.len()=>cols.swap(index,index+1),
                    0=>{cols.remove(index);},_=>return
                }}
                changed(key.clone(),Value::Array(data.borrow().clone()));
                if let Some(root)=root.upgrade(){rebuild_columns(&root,&data,&options,&key,&changed);}
            });
            buttons.pack_start(&button,true,true,0);
        }
        body.pack_start(&buttons,false,false,0);root.pack_start(&frame,false,false,0);
    }
    root.show_all();
}
fn set_dependency(target:&gtk::Widget,enabled:bool,hide:bool){
    if hide{
        target.set_no_show_all(!enabled);
        if enabled{target.show_all();}else{target.hide();}
    }else{target.set_sensitive(enabled);}
}
fn editable_page(groups:&[Group], settings:&Map<String,Value>, changed:Changed)->(gtk::ScrolledWindow,Vec<Control>) {
    let scroll=gtk::ScrolledWindow::new(None::<&gtk::Adjustment>,None::<&gtk::Adjustment>);
    scroll.set_policy(gtk::PolicyType::Never,gtk::PolicyType::Automatic);
    let body=gtk::Box::new(gtk::Orientation::Vertical,10);body.set_border_width(12);scroll.add(&body);
    let mut controls=Vec::new();
    let mut triggers=HashMap::<String,Trigger>::new();
    let mut dependencies=Vec::<(gtk::Widget,String,Value,bool)>::new();
    let mut all_dependencies=Vec::<(gtk::Widget,Vec<(String,Value)>)>::new();
    for group in groups {
        let container=gtk::Box::new(gtk::Orientation::Vertical,7);
        if group.label.is_empty(){body.pack_start(&container,false,false,0);}
        else{
            let frame=gtk::Frame::new(Some(&group.label));container.set_border_width(9);
            frame.add(&container);body.pack_start(&frame,false,false,0);
        }
        let mut inline_rows=HashMap::<String,gtk::Box>::new();
        let columns=group.columns.unwrap_or(1).clamp(1,2);
        // Paired settings share actual grid rows, not two independent vertical
        // stacks. Long GTK theme labels cannot push a swatch out of alignment.
        let grid=if columns==2{
            let grid=gtk::Grid::new();grid.set_column_spacing(18);grid.set_row_spacing(7);grid.set_column_homogeneous(true);
            grid.set_hexpand(true);container.pack_start(&grid,false,false,0);Some(grid)
        }else{None};
        for (index,field) in group.fields.iter().enumerate(){
            if field.kind=="hint"{
                let hint=label(&field.label);hint.set_line_wrap(true);hint.set_max_width_chars(60);
                container.pack_start(&hint,false,false,0);continue;
            }
            let value=settings.get(&field.key).unwrap_or(&field.value);
            let row=if let Some(name)=&field.inline_group{
                inline_rows.entry(name.clone()).or_insert_with(||{
                    let row=gtk::Box::new(gtk::Orientation::Horizontal,6);
                    let l=label(&format!("{}:",name));l.set_size_request(165,-1);
                    row.pack_start(&l,false,false,0);
                    container.pack_start(&row,false,false,0);
                    row
                }).clone()
            }else{gtk::Box::new(gtk::Orientation::Horizontal,12)};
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
                "columns"=>columns_editor(field,value,changed.clone()),
                "text"=>{
                    let w=gtk::Entry::new();w.set_max_length(200);w.set_text(value.as_str().unwrap_or(""));w.set_hexpand(true);
                    let a=w.clone();(w.upcast(),Box::new(move||Value::String(gtk::prelude::EntryExt::text(&a).to_string())))
                },
                "number"=>{
                    let w=gtk::SpinButton::with_range(field.min.unwrap_or(0.0),field.max.unwrap_or(100.0),1.0);
                    w.set_value(value.as_f64().unwrap_or(0.0));w.set_numeric(true);w.set_digits(0);
                    let a=w.clone();let min=field.min.unwrap_or(0.0) as i32;let max=field.max.unwrap_or(100.0) as i32;
                    (w.upcast(),Box::new(move||Value::from(gtk::prelude::EntryExt::text(&a).parse::<i32>().ok().filter(|n|*n>=min&&*n<=max).unwrap_or_else(||a.value_as_int()))))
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
                    let w=gtk::FontButton::new();
                    if field.font_face_only {
                        // Global fonts have a separate spin button for size.
                        // Limit the native chooser to family and style.
                        w.set_property("show-size",false);
                        w.set_property("level",gtk::FontChooserLevel::STYLE);
                    }
                    w.set_font(value.as_str().unwrap_or("Sans 10"));w.set_hexpand(true);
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
            }else if let Some(w)=widget.downcast_ref::<gtk::SpinButton>(){
                // GTK only commits the adjustment on focus-out/Enter when
                // typing; listen to the entry itself as well for live preview.
                let min=field.min.unwrap_or(0.0) as i32;let max=field.max.unwrap_or(100.0) as i32;
                let c=changed.clone();let k=key.clone();
                gtk::prelude::EditableSignals::connect_changed(w,move|w|{
                    if let Ok(n)=gtk::prelude::EntryExt::text(w).parse::<i32>(){if n>=min&&n<=max{c(k.clone(),Value::from(n));}}
                });
                w.connect_value_changed(move|w|changed(key.clone(),Value::from(w.value_as_int())));
            }else if let Some(w)=widget.downcast_ref::<gtk::Entry>(){
                gtk::prelude::EditableSignals::connect_changed(w,move|w|changed(key.clone(),Value::String(gtk::prelude::EntryExt::text(w).to_string())));
            }else if let Some(w)=widget.downcast_ref::<gtk::Scale>(){
                w.connect_value_changed(move|w|changed(key.clone(),Value::from(w.value().round() as i64)));
            }else if let Some(w)=widget.downcast_ref::<gtk::ColorButton>(){
                w.connect_color_set(move|w|changed(key.clone(),Value::String(color_hex(w.rgba()))));
            }else if let Some(w)=widget.downcast_ref::<gtk::FontButton>(){
                w.connect_font_set(move|w|{if let Some(v)=w.font(){changed(key.clone(),Value::String(v.to_string()));}});
            }
            if field.inline_group.is_none()&&field.kind!="check"&&field.kind!="columns"{
                let l=label(&field.label);
                if columns==2{l.set_line_wrap(true);l.set_max_width_chars(24);l.set_hexpand(true);row.pack_start(&l,true,true,0);}
                else{l.set_size_request(165,-1);row.pack_start(&l,false,false,0);}
            }
            let compact_number=field.kind=="number"&&field.inline_group.is_some();
            if compact_number{widget.set_size_request(70,-1);}
            let expand=!compact_number&&matches!(field.kind.as_str(),"select"|"slider"|"font"|"columns"|"number"|"text");
            if columns==2&&field.kind=="color"{
                widget.set_size_request(40,-1);
                row.pack_end(&widget,false,false,0);
            }else{row.pack_start(&widget,expand,expand,0);}
            if field.inline_group.is_none(){
                if let Some(grid)=&grid{row.set_hexpand(true);grid.attach(&row,(index%2) as i32,(index/2) as i32,1,1);}
                else{container.pack_start(&row,false,false,0);}
            }
            if let Some((key,v))=&field.depends{
                let target=if field.inline_group.is_some(){widget.clone()}else{row.clone().upcast()};
                dependencies.push((target,key.clone(),v.clone(),false));
            }
            if !field.depends_all.is_empty(){
                let target=if field.inline_group.is_some(){widget.clone()}else{row.clone().upcast()};
                all_dependencies.push((target,field.depends_all.clone()));
            }
            if let Some((key,v))=&field.row_visible_when{dependencies.push((row.clone().upcast(),key.clone(),v.clone(),true));}
            if let Some((key,v))=&field.visible_when{
                let target=if field.inline_group.is_some(){widget.clone()}else{row.clone().upcast()};
                dependencies.push((target,key.clone(),v.clone(),true));
            }
            if field.disabled{row.set_sensitive(false);}
            controls.push(Control{key:field.key.clone(),get});
        }
    }
    for (target,key,expected,hide) in dependencies{
        match triggers.get(&key){
            Some(Trigger::Check(w))=>{
                let desired=expected.as_bool().unwrap_or(false);
                set_dependency(&target,w.is_active()==desired,hide);
                let t=target.downgrade();w.connect_toggled(move|w|{if let Some(t)=t.upgrade(){set_dependency(&t,w.is_active()==desired,hide);}});
            },
            Some(Trigger::Combo(w))=>{
                let expected=expected.as_str().unwrap_or("").to_owned();
                let enabled=move|w:&gtk::ComboBoxText|{
                    let v=w.active_id();let v=v.as_deref().unwrap_or("");
                    match expected.as_str(){"two-colors"=>v=="alternating"||v=="vertical"||v=="horizontal","gradient"=>v=="vertical"||v=="horizontal","!transparent"=>v!="transparent",_=>v==expected.as_str()}
                };
                set_dependency(&target,enabled(w),hide);let t=target.downgrade();
                w.connect_changed(move|w|{if let Some(t)=t.upgrade(){set_dependency(&t,enabled(w),hide);}});
            },
            _=>{},
        }
    }
    // A text field can depend on two checkboxes. Re-evaluate both whenever
    // either changes, preserving the user's stored text while disabled.
    for (target,conditions) in all_dependencies{
        let checks:Vec<_>=conditions.iter().filter_map(|(key,value)|match triggers.get(key){
            Some(Trigger::Check(w))=>Some((w.downgrade(),value.as_bool().unwrap_or(false))),
            _=>None,
        }).collect();
        if checks.len()!=conditions.len(){target.set_sensitive(false);continue;}
        let t=target.downgrade();
        let watched=checks.clone();
        let update=Rc::new(move||{
            if let Some(t)=t.upgrade(){t.set_sensitive(watched.iter().all(|(w,expected)|w.upgrade().map(|w|w.is_active()==*expected).unwrap_or(false)));}
        });
        update();
        for (w,_) in checks{if let Some(w)=w.upgrade(){let update=update.clone();w.connect_toggled(move |_|update());}}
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

pub fn edit(parent:&gtk::Dialog, entries:&mut [super::layout_editor::LayoutComponent], global:&mut GlobalSettings, schemas:&Schemas, selected:Option<usize>, preview:Preview,current_comparison:&str)->bool{
    let dialog=gtk::Dialog::builder().title("Layout Settings").transient_for(parent).modal(true)
        .destroy_with_parent(true).default_width(570).default_height(720).resizable(true).build();
    dialog.add_button("Cancel",gtk::ResponseType::Cancel);
    dialog.add_button("OK",gtk::ResponseType::Ok);dialog.set_default_response(gtk::ResponseType::Ok);
    let tabs=gtk::Notebook::new();tabs.set_scrollable(true);
    // One real notebook page per component, in exactly the layout order;
    // duplicates and unsupported imported components remain separate pages.
    let draft=Rc::new(RefCell::new(entries.to_vec()));
    let global_draft=Rc::new(RefCell::new(global.clone()));
    let mut global_controls=Vec::new();
    if let Some(groups)=schemas.get("layout"){
        let changed:Changed={
            let draft=draft.clone();let g=global_draft.clone();let p=preview.clone();
            Rc::new(move|key,value|{
                let mut values=g.borrow_mut();
                if values.get(&key)==Some(&value){return;}
                values.insert(key,value);
                p(&draft.borrow(),&values);
            })
        };
        let (page,controls)=editable_page(groups,global,changed);
        global_controls=controls;
        tabs.append_page(&page,Some(&gtk::Label::new(Some("Layout"))));
    }else{tabs.append_page(&placeholder(),Some(&gtk::Label::new(Some("Layout"))));}
    let mut pages=Vec::new();let mut initial=0;
    for (index,entry) in entries.iter().enumerate(){
        let name=gtk::Label::new(Some(&entry.label(current_comparison)));
        let tab=if let Some(groups)=schemas.get(entry.kind()){
            let values=entry.settings();
            let changed:Changed={
                let draft=draft.clone();let p=preview.clone();let g=global_draft.clone();let name=name.downgrade();let current=current_comparison.to_owned();
                Rc::new(move|key,value|{
                    let mut draft=draft.borrow_mut();
                    let mut settings=draft[index].settings();
                    if settings.get(&key)==Some(&value){return;}
                    settings.insert(key,value);
                    draft[index].set_settings(settings);
                    if let Some(name)=name.upgrade(){name.set_text(&draft[index].label(&current));}
                    p(&draft,&g.borrow());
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
        for c in global_controls{global.insert(c.key,(c.get)());}
        for (index,controls) in pages{
            let mut values=entries[index].settings();
            for c in controls{values.insert(c.key,(c.get)());}
            entries[index].set_settings(values);
        }
    }
    dialog.hide();unsafe{dialog.destroy()};accepted
}
