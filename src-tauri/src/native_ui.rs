// Native GTK3 UI for Linux. No webview menu popup or nested menu event loop.
use super::{view, Shared, View};
use crate::recent_splits::{HistoryKind, Session};
use gtk::{gdk, glib, prelude::*};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::{cell::{Cell, RefCell}, path::PathBuf, rc::Rc};
use tauri::{AppHandle, Emitter, Manager};

thread_local! {
    static ACTIVE_MENU: RefCell<Option<gtk::Menu>> = RefCell::new(None);
    static FORM_OPEN: Cell<bool> = Cell::new(false);
}

#[derive(Clone, Serialize)]
struct MenuAction { id: String, value: Option<String> }

fn close_menu() {
    // Drop the borrow before popdown; GTK may synchronously emit deactivate.
    let old = ACTIVE_MENU.with(|slot| slot.borrow_mut().take());
    if let Some(menu) = old {
        // Explicit deactivation releases the GTK menu-shell grab before hiding.
        menu.deactivate();
        menu.popdown();
        if menu.attach_widget().is_some() { menu.detach(); }
    }
}
pub(crate) fn begin_modal_editor() -> bool {
    close_menu();
    FORM_OPEN.with(|f| !f.replace(true))
}
pub(crate) fn finish_modal_editor() {
    FORM_OPEN.with(|f| f.set(false));
}
fn forget_menu(menu: &gtk::Menu) {
    ACTIVE_MENU.with(|slot| {
        let mut slot = slot.borrow_mut();
        if slot.as_ref() == Some(menu) {
            let old=slot.take();
            glib::idle_add_local_once(move || { if let Some(m)=old { if m.attach_widget().is_some(){m.detach();} } });
        }
    });
}
fn dispatch(app: &AppHandle, id: &str, value: Option<String>) {
    let app = app.clone();
    let payload = MenuAction { id: id.into(), value };
    // Wait until GTK has completed its own menu activation / grab release.
    glib::idle_add_local_once(move || {
        close_menu();
        let _ = app.emit_to("main", "native-menu-action", payload);
    });
}
fn add(menu: &gtk::Menu, app: &AppHandle, label: &str, id: &str, value: Option<String>, enabled: bool, checked: Option<bool>) -> gtk::MenuItem {
    let item: gtk::MenuItem = if let Some(checked) = checked {
        let item = gtk::CheckMenuItem::with_label(label);
        item.set_active(checked);
        item.upcast()
    } else { gtk::MenuItem::with_label(label) };
    item.set_sensitive(enabled);
    let app = app.clone();
    let id = id.to_owned();
    item.connect_activate(move |_| dispatch(&app, &id, value.clone()));
    menu.append(&item);
    item.show();
    item
}
fn sep(menu: &gtk::Menu) {
    let separator = gtk::SeparatorMenuItem::new();
    menu.append(&separator);
    // Use the current menu text color, not a fixed light/dark color. Override
    // only separator painting so themes that hide the default line still show it.
    let fg = menu.style_context().color(gtk::StateFlags::NORMAL);
    let channel = |x:f64| (x.clamp(0.0,1.0)*255.0).round() as u8;
    let css = format!(
        "separator {{ background-image: none; background-color: rgba({},{},{},0.40); min-height: 1px; padding: 0; margin: 3px 6px; border-width: 0; box-shadow: none; }}",
        channel(fg.red()), channel(fg.green()), channel(fg.blue())
    );
    let provider=gtk::CssProvider::new();
    if provider.load_from_data(css.as_bytes()).is_ok() {
        separator.style_context().add_provider(&provider,gtk::STYLE_PROVIDER_PRIORITY_APPLICATION);
    }
    separator.show();
}
fn branch(menu: &gtk::Menu, label: &str, enabled: bool) -> gtk::Menu {
    let parent = gtk::MenuItem::with_label(label);
    parent.set_sensitive(enabled);
    let child = gtk::Menu::new();
    parent.set_submenu(Some(&child));
    menu.append(&parent);
    parent.show();
    child
}
fn file_menu(menu: &gtk::Menu, app: &AppHandle, session: &Session, kind: HistoryKind, enabled: bool) {
    let (label, open_action, history_kind) = match kind {
        HistoryKind::Splits => ("Open Splits", "open_splits", "splits"),
        HistoryKind::Layouts => ("Open Layout", "open_layout", "layouts"),
    };
    let open = branch(menu, label, enabled);
    let history = session.history(kind);
    for path in history {
        let Some(value) = path.to_str() else { continue; };
        let name = path.file_name().and_then(|name| name.to_str()).unwrap_or(value);
        let duplicates = history.iter().filter(|entry| entry.file_name() == path.file_name()).count() > 1;
        let label = if duplicates { value } else { name };
        let item = add(&open, app, label, open_action, Some(value.to_owned()), true, None);
        item.set_tooltip_text(Some(value));
    }
    if !open.children().is_empty() { sep(&open); }
    add(&open, app, "From file…", open_action, None, true, None);
    if matches!(kind, HistoryKind::Layouts) {
        add(&open, app, "Default", "default_layout", None, true, None);
    }
    add(&open, app, "Edit history…", "edit_file_history", Some(history_kind.into()), true, None);
}
fn build_menu(app: &AppHandle, v: &View, session: &Session) -> gtk::Menu {
    let menu = gtk::Menu::new();
    let active = v.phase != "NotRunning";
    let control = branch(&menu, "Control", true);
    for (label, id, enabled) in [
        ("Start / Split", "split", true),
        ("Reset", "reset", active),
        ("Pause / Resume", "pause", active && v.phase != "Ended"),
        ("Undo Split", "undo", v.index.unwrap_or(0) > 0),
        ("Skip Split", "skip", active && v.index.unwrap_or(0) < v.rows.len().saturating_sub(1)),
    ] { add(&control, app, label, "action", Some(id.into()), enabled, None); }
    let comparison = branch(&menu, "Compare Against", true);
    for name in &v.active_comparisons { add(&comparison, app, name, "compare", Some(name.clone()), true, Some(name == &v.comparison)); }
    let timing = branch(&menu, "Timing Method", true);
    for (label, method) in [("Real Time", "RealTime"), ("Game Time", "GameTime")] {
        add(&timing, app, label, "action", Some(method.into()), true, Some(v.method == method));
    }
    sep(&menu);
    add(&menu, app, "Edit Splits…", "edit_splits", None, !active, None);
    file_menu(&menu, app, session, HistoryKind::Splits, !active);
    add(&menu, app, "Save Splits", "save_splits", None, v.has_run, None);
    add(&menu, app, "Save Splits As…", "save_splits_as", None, v.has_run, None);
    add(&menu, app, "Close Splits", "close_splits", None, v.has_run && !active, None);
    sep(&menu);
    add(&menu, app, "Edit Layout…", "edit_layout", None, true, None);
    file_menu(&menu, app, session, HistoryKind::Layouts, true);
    add(&menu, app, "Save Layout", "save_layout", None, true, None);
    add(&menu, app, "Save Layout As…", "save_layout_as", None, true, None);
    sep(&menu);
    add(&menu, app, "Settings…", "settings", None, true, None);
    add(&menu, app, "Exit", "exit", None, true, None);
    menu
}
fn external_grab_lost(implicit: bool, transferred_within_app: bool) -> bool {
    !implicit && !transferred_within_app
}
fn prepare_popup(app: &AppHandle) -> Option<gtk::Menu> {
    if FORM_OPEN.with(Cell::get) { return None; }
    close_menu();
    let state = app.state::<Shared>();
    let (snapshot, session) = match state.lock() {
        Ok(engine) => (view(&engine), engine.session.clone()),
        Err(_) => return None,
    };
    let menu = build_menu(app, &snapshot, &session);
    menu.connect_deactivate(|m| forget_menu(m));
    menu.connect_hide(|m| forget_menu(m));
    menu.connect_grab_broken_event(|m, event| {
        // An implicit button grab or a grab handed to a submenu is normal.
        // Only a genuine external loss of this explicit grab warrants dismissal.
        if external_grab_lost(event.is_implicit(), event.grab_window().is_some()) {
            let old = m.clone();
            glib::idle_add_local_once(move || {
                let same = ACTIVE_MENU.with(|slot| slot.borrow().as_ref() == Some(&old));
                if same { close_menu(); }
            });
        }
        glib::Propagation::Proceed
    });
    ACTIVE_MENU.with(|slot| *slot.borrow_mut() = Some(menu.clone()));
    Some(menu)
}

// Some WebKitGTK versions dispatch the DOM contextmenu without delivering
// button-press-event to the widget. Fall back to the same GTK lifecycle, not
// the Tauri/muda popup. The normal path uses the real GDK trigger event.
#[tauri::command]
pub fn native_popup_fallback(app: AppHandle, x: i32, y: i32) -> Result<(), String> {
    let handle = app.clone();
    app.run_on_main_thread(move || {
        if ACTIVE_MENU.with(|s| s.borrow().is_some()) { return; }
        let Some(window) = handle.get_webview_window("main") else { return; };
        let Ok(parent) = window.gtk_window() else { return; };
        let Some(gdk_window) = parent.window() else { return; };
        let Some(menu) = prepare_popup(&handle) else { return; };
        menu.set_attach_widget(Some(&parent));
        let rect = gdk::Rectangle::new(x, y, 1, 1);
        menu.popup_at_rect(&gdk_window, &rect, gdk::Gravity::NorthWest, gdk::Gravity::NorthWest, None);
    }).map_err(|e| e.to_string())
}

pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let Some(window) = app.get_webview_window("main") else { return Ok(()); };
    let parent = window.gtk_window()?;
    lock_timer_height(&parent,120,56);
    // Do not dismiss on focus-out: GTK's own native popup may temporarily
    // take keyboard focus from the parent. Its menu shell handles dismissal,
    // and a genuinely broken external grab is handled on the menu itself.
    parent.connect_unmap(|_| close_menu());
    let app = app.clone();
    window.with_webview(move |platform| {
        let widget = platform.inner();
        widget.add_events(gdk::EventMask::BUTTON_PRESS_MASK);
        widget.connect_button_press_event(move |widget, event| {
            if event.button() != 3 || event.event_type() != gdk::EventType::ButtonPress {
                // Any fresh click delivered to the underlying widget can recover
                // a previously dismissed popup without intercepting drag/resize.
                if event.button() == 1 { close_menu(); }
                return glib::Propagation::Proceed;
            }
            let Some(menu)=prepare_popup(&app) else { return glib::Propagation::Stop; };
            menu.set_attach_widget(Some(widget));
            // Only menu items have been shown. The popup call maps the menu.
            // The actual GDK press contains the Wayland seat, serial and device.
            // GTK handles popup positioning and submenus outside the timer.
            menu.popup_at_pointer(Some(event));
            glib::Propagation::Stop
        });
    })?;
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Field {
    key: String,
    label: String,
    kind: String,
    value: Value,
    #[serde(default)]
    default: Option<Value>,
    #[serde(default)]
    disabled: bool,
    min: Option<f64>,
    max: Option<f64>,
}
struct Control {
    key: String,
    get: Box<dyn Fn() -> Value>,
    set: Box<dyn Fn(&Value)>,
    default: Option<Value>,
}
fn label(text: &str) -> gtk::Label {
    let l = gtk::Label::new(Some(text)); l.set_xalign(0.0); l.set_line_wrap(true); l
}
fn set_color(button: &gtk::ColorButton, value: &Value) {
    if let Some(text) = value.as_str() {
        if let Ok(rgba) = gdk::RGBA::parse(text) { button.set_rgba(&rgba); }
    }
}
fn color_hex(rgba: gdk::RGBA) -> String {
    let n = |v:f64| (v.clamp(0.0,1.0)*255.0).round() as u8;
    format!("#{:02x}{:02x}{:02x}",n(rgba.red()),n(rgba.green()),n(rgba.blue()))
}
fn make_form(parent: &gtk::ApplicationWindow, title: &str, fields: Vec<Field>, reset: bool, send: futures_channel::oneshot::Sender<Option<Value>>) {
    let dialog = gtk::Dialog::builder().title(title).transient_for(parent).modal(true).destroy_with_parent(true).default_width(420).default_height(if fields.len()>8 {500} else {320}).build();
    dialog.add_button("Cancel", gtk::ResponseType::Cancel);
    if reset { dialog.add_button("Restore defaults", gtk::ResponseType::Other(1)); }
    dialog.add_button("OK", gtk::ResponseType::Ok);
    dialog.set_default_response(gtk::ResponseType::Ok);
    let scroll = gtk::ScrolledWindow::new(None::<&gtk::Adjustment>, None::<&gtk::Adjustment>);
    scroll.set_policy(gtk::PolicyType::Never, gtk::PolicyType::Automatic);
    scroll.set_vexpand(true);
    let body = gtk::Box::new(gtk::Orientation::Vertical, 8);
    body.set_border_width(14);
    scroll.add(&body);
    dialog.content_area().pack_start(&scroll,true,true,0);
    let mut controls = Vec::new();
    for field in fields {
        let (widget, get, set): (gtk::Widget, Box<dyn Fn()->Value>, Box<dyn Fn(&Value)>) = match field.kind.as_str() {
            "note" => { body.pack_start(&label(&field.label),false,false,2); continue; }
            "check" => {
                let w=gtk::CheckButton::with_label(&field.label);
                w.set_active(field.value.as_bool().unwrap_or(false));
                let a=w.clone(); let b=w.clone();
                (w.upcast(), Box::new(move||Value::Bool(a.is_active())), Box::new(move|v|b.set_active(v.as_bool().unwrap_or(false))))
            }
            "multiline" => {
                body.pack_start(&label(&field.label),false,false,0);
                let w=gtk::TextView::new(); w.set_wrap_mode(gtk::WrapMode::WordChar);
                let buffer=w.buffer().expect("text buffer");
                buffer.set_text(field.value.as_str().unwrap_or(""));
                let sc=gtk::ScrolledWindow::new(None::<&gtk::Adjustment>,None::<&gtk::Adjustment>);sc.set_min_content_height(115);sc.add(&w);
                let a=buffer.clone();let b=buffer.clone();
                (sc.upcast(),Box::new(move||Value::String(a.text(&a.start_iter(),&a.end_iter(),true).map(|s|s.to_string()).unwrap_or_default())),Box::new(move|v|b.set_text(v.as_str().unwrap_or(""))))
            }
            "color" => {
                let w=gtk::ColorButton::new();set_color(&w,&field.value);let a=w.clone();let b=w.clone();
                let row=gtk::Box::new(gtk::Orientation::Horizontal,8);row.pack_start(&label(&field.label),true,true,0);row.pack_end(&w,false,false,0);
                (row.upcast(),Box::new(move||Value::String(color_hex(a.rgba()))),Box::new(move|v|set_color(&b,v)))
            }
            "number" => {
                let w=gtk::SpinButton::with_range(field.min.unwrap_or(0.0),field.max.unwrap_or(100.0),1.0);w.set_value(field.value.as_f64().unwrap_or(0.0));
                let a=w.clone();let b=w.clone();let row=gtk::Box::new(gtk::Orientation::Horizontal,8);row.pack_start(&label(&field.label),true,true,0);row.pack_end(&w,false,false,0);
                (row.upcast(),Box::new(move||Value::from(a.value_as_int())),Box::new(move|v|b.set_value(v.as_f64().unwrap_or(0.0))))
            }
            _ => {
                body.pack_start(&label(&field.label),false,false,0);let w=gtk::Entry::new();w.set_text(field.value.as_str().unwrap_or(""));
                let a=w.clone();let b=w.clone();(w.upcast(),Box::new(move||Value::String(a.text().to_string())),Box::new(move|v|b.set_text(v.as_str().unwrap_or(""))))
            }
        };
        widget.set_sensitive(!field.disabled);
        body.pack_start(&widget,false,false,0);
        controls.push(Control{key:field.key,get,set,default:field.default});
    }
    let sender=Rc::new(RefCell::new(Some(send)));
    let response_sender=sender.clone();
    dialog.connect_response(move |d,response| {
        if response==gtk::ResponseType::Other(1) {
            for c in &controls {if let Some(v)=&c.default {(c.set)(v);}}
            return;
        }
        let result=if response==gtk::ResponseType::Ok {
            Some(Value::Object(controls.iter().map(|c|(c.key.clone(),(c.get)())).collect::<Map<String,Value>>()))
        } else {None};
        if let Some(send)=response_sender.borrow_mut().take(){let _=send.send(result);}
        d.hide();
        // Destroy after returning from the response signal.
        let d=d.clone();glib::idle_add_local_once(move||unsafe{d.destroy()});
    });
    dialog.connect_destroy(move |_| {
        FORM_OPEN.with(|f|f.set(false));
        if let Some(send)=sender.borrow_mut().take(){let _=send.send(None);}
    });
    dialog.show_all();
}

#[tauri::command]
pub async fn native_form(app: AppHandle, title: String, fields: Vec<Field>, reset: bool) -> Result<Option<Value>, String> {
    let (send, receive)=futures_channel::oneshot::channel();
    let handle=app.clone();
    app.run_on_main_thread(move||{
        close_menu();
        let Some(window)=handle.get_webview_window("main") else{let _=send.send(None);return;};
        let Ok(parent)=window.gtk_window() else{let _=send.send(None);return;};
        if FORM_OPEN.with(|f|f.replace(true)){let _=send.send(None);return;}
        make_form(&parent,&title,fields,reset,send);
    }).map_err(|e|e.to_string())?;
    receive.await.map_err(|_|"Native dialog closed unexpectedly".into())
}


pub(crate) async fn edit_file_history(app: AppHandle, kind: HistoryKind, history: Vec<PathBuf>) -> Result<Option<Vec<PathBuf>>, String> {
    let (send, receive) = futures_channel::oneshot::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let Some(window) = handle.get_webview_window("main") else { let _ = send.send(None); return; };
        let Ok(parent) = window.gtk_window() else { let _ = send.send(None); return; };
        if !begin_modal_editor() { let _ = send.send(None); return; }

        let dialog = gtk::Dialog::with_buttons(
            Some("Edit History"), Some(&parent),
            gtk::DialogFlags::MODAL | gtk::DialogFlags::DESTROY_WITH_PARENT,
            &[("Cancel", gtk::ResponseType::Cancel), ("OK", gtk::ResponseType::Ok)],
        );
        dialog.set_default_size(540, 270);
        dialog.set_default_response(gtk::ResponseType::Ok);
        let content = dialog.content_area();
        content.set_border_width(12);
        content.set_spacing(8);

        let store = gtk::ListStore::new(&[String::static_type(), u32::static_type()]);
        for (index, path) in history.iter().enumerate() {
            let row = store.append();
            let display_path = path.to_string_lossy();
            store.set_value(&row, 0, &display_path.as_ref().to_value());
            store.set_value(&row, 1, &(index as u32).to_value());
        }
        let tree = gtk::TreeView::with_model(&store);
        tree.set_headers_visible(false);
        tree.set_enable_search(false);
        tree.set_tooltip_column(0);
        let selection = tree.selection();
        selection.set_mode(gtk::SelectionMode::Multiple);

        let text = gtk::CellRendererText::new();
        text.set_ellipsize(gtk::pango::EllipsizeMode::Middle);
        text.set_xpad(8);
        text.set_ypad(5);
        let column = gtk::TreeViewColumn::new();
        gtk::prelude::TreeViewColumnExt::pack_start(&column, &text, true);
        gtk::prelude::TreeViewColumnExt::add_attribute(&column, &text, "text", 0);
        tree.append_column(&column);

        let scroll = gtk::ScrolledWindow::new(None::<&gtk::Adjustment>, None::<&gtk::Adjustment>);
        scroll.set_shadow_type(gtk::ShadowType::In);
        scroll.set_policy(gtk::PolicyType::Never, gtk::PolicyType::Automatic);
        scroll.add(&tree);

        let placeholder = label(match kind {
            HistoryKind::Splits => "No recent splits",
            HistoryKind::Layouts => "No recent layouts",
        });
        placeholder.set_margin_start(8);
        placeholder.set_margin_top(8);
        placeholder.set_halign(gtk::Align::Start);
        placeholder.set_valign(gtk::Align::Start);
        let panel = gtk::Overlay::new();
        panel.add(&scroll);
        panel.add_overlay(&placeholder);
        panel.set_overlay_pass_through(&placeholder, true);
        placeholder.set_no_show_all(true);
        placeholder.set_visible(history.is_empty());
        content.pack_start(&panel, true, true, 0);

        let remove = gtk::Button::with_label("Remove Selected");
        remove.set_sensitive(false);
        remove.set_halign(gtk::Align::End);
        content.pack_start(&remove, false, false, 0);
        selection.connect_changed({
            let remove = remove.downgrade();
            move |selection| {
                if let Some(remove) = remove.upgrade() {
                    remove.set_sensitive(selection.count_selected_rows() > 0);
                }
            }
        });

        let removed = Rc::new(RefCell::new(Vec::new()));
        remove.connect_clicked({
            let removed = removed.clone();
            move |_| {
                let (paths, _) = selection.selected_rows();
                // Remove from the bottom so earlier tree paths keep their row indices.
                for path in paths.iter().rev() {
                    let Some(row) = store.iter(path) else { continue; };
                    let index = store.value(&row, 1).get::<u32>().expect("history row index");
                    removed.borrow_mut().push(history[index as usize].clone());
                    store.remove(&row);
                }
                placeholder.set_visible(store.iter_first().is_none());
            }
        });

        let sender = Rc::new(RefCell::new(Some(send)));
        let response_sender = sender.clone();
        dialog.connect_response(move |dialog, response| {
            let removed = (response == gtk::ResponseType::Ok)
                .then(|| std::mem::take(&mut *removed.borrow_mut()));
            if let Some(send) = response_sender.borrow_mut().take() { let _ = send.send(removed); }
            dialog.hide();
            let dialog = dialog.clone();
            glib::idle_add_local_once(move || unsafe { dialog.destroy() });
        });
        dialog.connect_destroy(move |_| {
            finish_modal_editor();
            if let Some(send) = sender.borrow_mut().take() { let _ = send.send(None); }
        });
        dialog.show_all();
        dialog.present();
    }).map_err(|err| err.to_string())?;
    receive.await.map_err(|_| "History editor closed unexpectedly.".into())
}


#[cfg(test)]
mod popup_tests {
    use super::external_grab_lost;
    #[test]
    fn only_external_explicit_grab_loss_dismisses_menu() {
        assert!(!external_grab_lost(true, false)); // button release
        assert!(!external_grab_lost(false, true)); // parent / submenu grab transfer
        assert!(!external_grab_lost(true, true));
        assert!(external_grab_lost(false, false)); // external interruption
    }
}

// Display the reset confirmation using the current desktop GTK theme.
pub(crate) async fn reset_question(app: AppHandle) -> Result<Option<crate::ResetChoice>, String> {
    timer_question(app,"Update Times?","You have beaten some of your best times.\nDo you want to update them?","Yes","No").await
}
pub(crate) async fn save_splits_question(app: AppHandle) -> Result<Option<crate::ResetChoice>, String> {
    timer_question(app, "Save Splits?", "Your splits have unsaved changes.\nDo you want to save them now?", "Yes", "No").await
}

#[tauri::command]
pub async fn save_layout_question(app: AppHandle) -> Result<Option<&'static str>, String> {
    Ok(timer_question(app, "Save Layout?", "Your layout has unsaved changes.\nDo you want to save it now?", "Yes", "No").await?.map(|choice| {
        match choice {
            crate::ResetChoice::Yes => "save",
            crate::ResetChoice::No => "discard",
            crate::ResetChoice::Cancel => "cancel",
        }
    }))
}

async fn timer_question(app:AppHandle,title:&'static str,message:&'static str,yes:&'static str,no:&'static str)->Result<Option<crate::ResetChoice>,String>{
    use crate::ResetChoice;
    let (send, receive) = futures_channel::oneshot::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let Some(window) = handle.get_webview_window("main") else { let _ = send.send(Some(ResetChoice::Cancel)); return; };
        let Ok(parent) = window.gtk_window() else { let _ = send.send(Some(ResetChoice::Cancel)); return; };
        if !begin_modal_editor() { let _ = send.send(None); return; }
        let dialog = gtk::MessageDialog::new(
            Some(&parent), gtk::DialogFlags::MODAL | gtk::DialogFlags::DESTROY_WITH_PARENT,
            gtk::MessageType::Question, gtk::ButtonsType::None,
            message,
        );
        dialog.set_title(title);
        dialog.add_button(yes, gtk::ResponseType::Yes);
        dialog.add_button(no, gtk::ResponseType::No);
        dialog.add_button("Cancel", gtk::ResponseType::Cancel);
        dialog.set_default_response(gtk::ResponseType::Yes);
        let sender = Rc::new(RefCell::new(Some(send)));
        let response_sender = sender.clone();
        dialog.connect_response(move |d, response| {
            let choice = match response {
                gtk::ResponseType::Yes => ResetChoice::Yes,
                gtk::ResponseType::No => ResetChoice::No,
                _ => ResetChoice::Cancel,
            };
            let response = response_sender.borrow_mut().take();
            d.hide();
            let d = d.clone();
            glib::idle_add_local_once(move || {
                // Release the modal slot before the next warning or file chooser.
                unsafe { d.destroy() };
                if let Some(send) = response { let _ = send.send(Some(choice)); }
            });
        });
        dialog.connect_destroy(move |_| {
            finish_modal_editor();
            if let Some(send) = sender.borrow_mut().take() { let _ = send.send(Some(ResetChoice::Cancel)); }
        });
        dialog.show_all();
        dialog.present();
    }).map_err(|e| e.to_string())?;
    receive.await.map_err(|_| "Confirmation closed unexpectedly".into())
}

// The content determines height. Geometry hints also prevent compositor / WM
// keyboard or border resize gestures from changing it manually.
pub(crate) fn lock_timer_height(parent:&gtk::ApplicationWindow,min_width:i32,height:i32){
    let height=height.max(44);
    let geometry=gdk::Geometry::new(min_width,height,32767,height,0,0,1,1,0.0,0.0,gdk::Gravity::NorthWest);
    parent.set_geometry_hints(None::<&gtk::Widget>,Some(&geometry),gdk::WindowHints::MIN_SIZE|gdk::WindowHints::MAX_SIZE);
}
pub(crate) fn resize_timer(parent:&gtk::ApplicationWindow,width:i32,height:i32,min_width:i32){
    lock_timer_height(parent,min_width,height);
    parent.resize(width.max(min_width),height.max(44));
}
#[tauri::command]
pub async fn set_timer_size(app:AppHandle,width:i32,height:i32,min_width:i32)->Result<(),String>{
    let(send,recv)=futures_channel::oneshot::channel();
    let handle=app.clone();
    app.run_on_main_thread(move||{
        let result=handle.get_webview_window("main").ok_or_else(||"Timer window not found".to_string())
            .and_then(|w|w.gtk_window().map_err(|e|e.to_string()))
            .map(|parent|resize_timer(&parent,width.clamp(120,32767),height.clamp(44,32767),min_width.clamp(120,220)));
        let _=send.send(result);
    }).map_err(|e|e.to_string())?;
    recv.await.map_err(|_|"Could not update timer geometry".to_string())?
}
