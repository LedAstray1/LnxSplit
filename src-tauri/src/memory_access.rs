// File capability applies on the next exec, not to the already running process.
// Never run the timer as root or change the machine-wide ptrace policy.
use gtk::{glib,prelude::*};
use tauri::{AppHandle,Manager};
use std::sync::atomic::{AtomicBool,Ordering};
use std::{cell::Cell,path::{Path,PathBuf},process::{Command,Stdio},rc::Rc};

const PTRACE:u64=1<<19;
pub fn effective()->bool{
    std::fs::read_to_string("/proc/self/status").ok().is_some_and(|s|s.lines().find_map(|line|line.strip_prefix("CapEff:")).and_then(|hex|u64::from_str_radix(hex.trim(),16).ok()).is_some_and(|caps|caps&PTRACE!=0))
}
fn system_tool(name:&str)->Option<PathBuf>{
    ["/usr/sbin","/usr/bin","/sbin","/bin"].iter().map(|dir|Path::new(dir).join(name)).find(|p|p.is_file())
}
fn executable()->Result<PathBuf,String>{
    std::env::current_exe().and_then(std::fs::canonicalize).map_err(|e|format!("Cannot locate the running LnxSplit executable: {e}"))
}
fn capabilities(exe:&Path)->Result<String,String>{
    let getcap=system_tool("getcap").ok_or("getcap is missing. Install your distribution's libcap tools.")?;
    let output=Command::new(getcap).arg(exe).output().map_err(|e|e.to_string())?;
    if !output.status.success(){return Err(String::from_utf8_lossy(&output.stderr).trim().to_owned());}
    let text=String::from_utf8_lossy(&output.stdout);
    if text.trim().is_empty(){return Ok(String::new());}
    let path=exe.to_string_lossy();
    text.trim_end().strip_prefix(&*path).map(|s|s.trim().to_ascii_lowercase()).ok_or("Could not read file capabilities.".into())
}
fn has_ptrace(caps:&str)->bool{
    caps.split_whitespace().any(|group|{
        let Some((names,flags))=group.split_once('=')else{return false;};
        names.split(',').any(|name|name=="cap_sys_ptrace")&&flags.contains('e')&&flags.contains('p')
    })
}
fn only_ptrace(caps:&str)->bool{
    caps.is_empty()||caps.split_once('=').is_some_and(|(name,flags)|name=="cap_sys_ptrace"&&!flags.is_empty()&&flags.bytes().all(|b|b"eip".contains(&b)))
}
fn file_enabled()->Result<bool,String>{Ok(has_ptrace(&capabilities(&executable()?)?))}
fn shell_quote(path:&Path)->String{format!("'{}'",path.to_string_lossy().replace('\'',"'\"'\"'"))}
fn manual(exe:&Path,enable:bool)->String{
    format!("sudo setcap {} {}",if enable{"CAP_SYS_PTRACE=+eip"}else{"-r"},shell_quote(exe))
}
fn appimage_session()->bool{
    std::env::var_os("APPIMAGE").is_some_and(|value|!value.is_empty())
}
const APPIMAGE_LIMITATION:&str="Read-memory permission is unavailable in AppImage. Install the DEB or RPM package, or use a regular build.";
fn change(enable:bool)->Result<(),String>{
    // The executable inside an AppImage is mounted read-only (or temporarily
    // extracted). Granting file capabilities there cannot survive a restart.
    if appimage_session(){return Err(APPIMAGE_LIMITATION.into());}
    let exe=executable()?;
    let caps=capabilities(&exe)?;
    if !only_ptrace(&caps){
        return Err("The executable has other file capabilities. LnxSplit will not overwrite them; ask your system administrator to adjust CAP_SYS_PTRACE separately.".into());
    }
    if (enable&&has_ptrace(&caps))||(!enable&&caps.is_empty()){return Ok(());}
    let hint=manual(&exe,enable);
    let setcap=system_tool("setcap").ok_or_else(||format!("setcap is missing. Install your distribution's libcap tools, then run:\n{hint}"))?;
    let pkexec=system_tool("pkexec").ok_or_else(||format!("No graphical administrator authorization is available. Run in a terminal:\n{hint}"))?;
    // No shell, no PATH lookup for the elevated command, and only this executable is affected.
    let output=Command::new(pkexec).arg(setcap).arg(if enable{"CAP_SYS_PTRACE=+eip"}else{"-r"}).arg(&exe)
        .stdin(Stdio::null()).output().map_err(|e|format!("Authorization failed: {e}\nYou can run in a terminal:\n{hint}"))?;
    if !output.status.success(){
        let error=String::from_utf8_lossy(&output.stderr);
        return Err(format!("Permission was not changed. {}\nYou can run in a terminal:\n{hint}",error.trim()));
    }
    if file_enabled()?!=enable{return Err("The file capability could not be verified. Check the executable and filesystem.".into());}
    Ok(())
}
static RESTART_REQUESTED:AtomicBool=AtomicBool::new(false);
pub fn restarting()->bool{RESTART_REQUESTED.load(Ordering::Acquire)}
fn restart_needed(installed:bool,running:bool)->bool{installed!=running}
fn restart_dialog(parent:&gtk::Dialog,app:&AppHandle){
    let dialog=gtk::MessageDialog::new(Some(parent),gtk::DialogFlags::MODAL|gtk::DialogFlags::DESTROY_WITH_PARENT,
        gtk::MessageType::Question,gtk::ButtonsType::None,"Restart LnxSplit to apply changes.");
    dialog.set_title("Restart LnxSplit");
    // Settings drafts are not committed by a restart. In particular, warn
    // before closing an active attempt or an editor with potentially unsaved splits.
    let may_lose_work=app.state::<crate::Shared>().lock().map(|e|e.editing||
        (e.has_run&&(e.path.is_none()||e.timer.run().has_been_modified()||e.timer.current_phase()!=livesplit_core::TimerPhase::NotRunning))).unwrap_or(true);
    // A dev URL may be backed by the CLI's temporary HTTP server. Tauri
    // restarting the binary does not restart that server, so never relaunch
    // a server-backed binary into a dead or unrelated localhost endpoint.
    let dev_server=app.config().build.dev_url.is_some();
    let mut notes=Vec::new();
    if dev_server{notes.push("This development build uses a temporary web server. Close LnxSplit and launch it with npm run dev (tauri dev --no-dev-server).");}
    if may_lose_work{notes.push("Unsaved changes or an active attempt will be lost. Choose Restart later to keep working.");}
    if !notes.is_empty(){dialog.set_secondary_text(Some(&notes.join("\n\n")));}
    let later=dialog.add_button("Restart later",gtk::ResponseType::No);
    later.style_context().remove_class("suggested-action");
    let now=dialog.add_button(if dev_server{"Close LnxSplit"}else{"Restart now"},gtk::ResponseType::Yes);
    now.style_context().add_class("suggested-action");
    dialog.set_default_response(gtk::ResponseType::Yes);
    let choice=dialog.run();unsafe{dialog.destroy()};
    if choice==gtk::ResponseType::Yes{
        RESTART_REQUESTED.store(true,Ordering::Release);
        // Unwind the native dialog (including its nested GTK loop), then ask
        // Tauri for a real restart so RunEvent::Exit runs and clears the
        // XWayland recovery marker before the next process starts.
        parent.response(gtk::ResponseType::Cancel);
        let app=app.clone();glib::idle_add_local_once(move||{
            if dev_server{app.exit(0);}else{app.request_restart();}
        });
    }
}
fn label(text:&str)->gtk::Label{
    let l=gtk::Label::new(Some(text));l.set_xalign(0.0);l.set_line_wrap(true);l.set_selectable(true);l
}
// The same OS-backed checkbox is used in the main Settings and in the focused
// Settings dialog opened from Edit Splits. Changes are applied immediately
// after explicit system authorization, independent of other settings drafts.
pub fn section(parent:&gtk::Dialog,highlight:bool,app:AppHandle)->(gtk::Frame,gtk::CheckButton){
    let frame=gtk::Frame::new(Some("Auto Splitting"));
    let body=gtk::Box::new(gtk::Orientation::Vertical,6);body.set_border_width(10);frame.add(&body);
    let state=file_enabled();
    let installed=state.as_ref().copied().unwrap_or_else(|_|effective());
    let check=gtk::CheckButton::with_label("Allow LnxSplit to read memory");check.set_active(installed);
    body.pack_start(&check,false,false,0);
    body.pack_start(&label("Required for auto splitters that read game memory. Administrator authorization is required."),false,false,0);
    if appimage_session(){
        check.set_sensitive(false);
        check.set_tooltip_text(Some(APPIMAGE_LIMITATION));
        body.pack_start(&label(APPIMAGE_LIMITATION),false,false,0);
        return (frame,check);
    }
    let status=label("");
    status.set_no_show_all(true);status.hide();
    body.pack_start(&status,false,false,0);
    let verified=Rc::new(Cell::new(installed));let updating=Rc::new(Cell::new(false));
    let old=verified.clone();let guard=updating.clone();let parent=parent.downgrade();
    check.connect_toggled(move|w|{
        if guard.get(){return;}
        let enable=w.is_active();
        w.set_sensitive(false);status.set_text("Waiting for administrator authorization…");status.show();
        let weak=w.downgrade();let status=status.downgrade();let old=old.clone();let guard=guard.clone();let parent=parent.clone();let app=app.clone();
        crate::catalog_ui::background(move||change(enable),move|result|{
            let Some(w)=weak.upgrade()else{return;};
            let installed=file_enabled().unwrap_or_else(|_|old.get());
            old.set(installed);guard.set(true);w.set_active(installed);guard.set(false);w.set_sensitive(true);
            if let Some(status)=status.upgrade(){status.hide();}
            if let Some(parent)=parent.upgrade(){
                match result{
                    Ok(()) if restart_needed(installed,effective())=>restart_dialog(&parent,&app),
                    Ok(())=>{},
                    Err(error)=>{
                        let d=gtk::MessageDialog::new(Some(&parent),gtk::DialogFlags::MODAL|gtk::DialogFlags::DESTROY_WITH_PARENT,gtk::MessageType::Warning,gtk::ButtonsType::Ok,&error);
                        d.run();unsafe{d.destroy()};
                    }
                }
            }
        });
    });
    let provider=gtk::CssProvider::new();
    if provider.load_from_data(b"checkbutton.lnxsplit-jump-target { background-color: alpha(@theme_selected_bg_color, 0.25); }").is_ok(){
        check.style_context().add_provider(&provider,gtk::STYLE_PROVIDER_PRIORITY_APPLICATION);
    }
    if highlight{check.style_context().add_class("lnxsplit-jump-target");}
    check.connect_focus_out_event(|w,_|{w.style_context().remove_class("lnxsplit-jump-target");glib::Propagation::Proceed});
    (frame,check)
}
pub fn open_settings(parent:&gtk::Dialog,app:AppHandle){
    let d=gtk::Dialog::with_buttons(Some("Settings — Auto Splitting"),Some(parent),gtk::DialogFlags::MODAL|gtk::DialogFlags::DESTROY_WITH_PARENT,&[("Close",gtk::ResponseType::Close)]);
    d.set_default_width(510);
    let (section,check)=section(&d,true,app);section.set_margin_start(12);section.set_margin_end(12);section.set_margin_top(12);section.set_margin_bottom(12);
    d.content_area().pack_start(&section,true,true,0);d.show_all();check.grab_focus();d.run();unsafe{d.destroy()};
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn restart_is_needed_only_when_live_and_file_permissions_differ(){
        assert!(restart_needed(true,false));assert!(restart_needed(false,true));
        assert!(!restart_needed(true,true));assert!(!restart_needed(false,false));
    }
    #[test]fn capability_flags_are_verified(){
        assert!(has_ptrace("cap_sys_ptrace=eip"));assert!(has_ptrace("cap_sys_ptrace=ep"));
        assert!(!has_ptrace("cap_sys_ptrace=p"));assert!(!has_ptrace("cap_net_admin=ep"));
        assert!(only_ptrace("cap_sys_ptrace=eip"));assert!(only_ptrace(""));
        assert!(!only_ptrace("cap_net_admin=ep cap_sys_ptrace=eip"));assert!(!only_ptrace("cap_net_admin,cap_sys_ptrace=ep"));
    }
}
