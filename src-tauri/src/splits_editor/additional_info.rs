use super::{Ui, add_field, label};
use crate::{catalog::{self, GameDetails, RunVariable}, catalog_ui::{ChoicePicker, background}};
use gtk::{glib, pango, prelude::*};
use pulldown_cmark::{Event, HeadingLevel, Options, Parser, Tag, TagEnd};
use std::{cell::{Cell, RefCell}, collections::HashMap, rc::{Rc, Weak}};

struct Info {
    ui: Weak<Ui>,
    rules: gtk::Label,
    region: Rc<ChoicePicker>,
    platform: Rc<ChoicePicker>,
    emulator: gtk::CheckButton,
    platform_column: gtk::Grid,
    variable_widgets: RefCell<Vec<(gtk::Label, Rc<ChoicePicker>)>>,
    active: Cell<bool>,
    updating: Cell<bool>,
    details: RefCell<HashMap<String, Option<Result<GameDetails, String>>>>,
}

pub(super) fn add_page(notebook: &gtk::Notebook, ui: &Rc<Ui>) {
    let form = gtk::Box::new(gtk::Orientation::Vertical, 8);
    form.set_border_width(14);

    let rules = label("");
    rules.set_yalign(0.0);
    rules.set_line_wrap(true);
    rules.set_line_wrap_mode(pango::WrapMode::WordChar);
    rules.set_max_width_chars(80);
    rules.set_selectable(true);
    rules.set_margin_start(8);
    rules.set_margin_end(8);
    rules.set_margin_top(6);
    rules.set_margin_bottom(6);
    let rules_box = gtk::ScrolledWindow::new(None::<&gtk::Adjustment>, None::<&gtk::Adjustment>);
    rules_box.set_policy(gtk::PolicyType::Never, gtk::PolicyType::Automatic);
    rules_box.set_min_content_height(56);
    rules_box.add(&rules);
    let rules_frame = gtk::Frame::new(None);
    rules_frame.set_shadow_type(gtk::ShadowType::In);
    let style = rules_frame.style_context();
    style.add_class("lnxsplit-rules");
    let border = gtk::CssProvider::new();
    if border.load_from_data(b"frame.lnxsplit-rules > border { border: 1px solid alpha(currentColor, 0.42); border-radius: 3px; }").is_ok() {
        style.add_provider(&border, gtk::STYLE_PROVIDER_PRIORITY_APPLICATION);
    }
    rules_frame.add(&rules_box);
    form.pack_start(&label("Rules"), false, false, 0);

    let panes = gtk::Paned::new(gtk::Orientation::Vertical);
    panes.set_vexpand(true);
    panes.set_wide_handle(true);
    panes.set_tooltip_text(Some("Drag the divider to resize the rules area"));
    panes.pack1(&rules_frame, false, false);
    panes.set_position(110);
    form.pack_start(&panes, true, true, 0);

    let columns = gtk::Box::new(gtk::Orientation::Horizontal, 18);
    columns.set_homogeneous(true);
    columns.set_margin_top(4);
    let metadata = gtk::ScrolledWindow::new(None::<&gtk::Adjustment>, None::<&gtk::Adjustment>);
    metadata.set_policy(gtk::PolicyType::Never, gtk::PolicyType::Automatic);
    metadata.set_min_content_height(70);
    metadata.add(&columns);
    panes.pack2(&metadata, true, false);
    let region_column = metadata_grid();
    let platform_column = metadata_grid();
    columns.pack_start(&region_column, true, true, 0);
    columns.pack_start(&platform_column, true, true, 0);
    let region = ChoicePicker::new(true);
    let platform = ChoicePicker::new(true);
    let emulator = gtk::CheckButton::with_label("Uses Emulator");
    add_field(&region_column, "Region", region.widget(), 0, 0);
    region_column.attach(&emulator, 0, 1, 2, 1);
    add_field(&platform_column, "Platform", platform.widget(), 0, 0);
    let info = Rc::new(Info {
        ui: Rc::downgrade(ui), rules, region, platform, emulator, platform_column,
        variable_widgets: RefCell::new(Vec::new()),
        active: Cell::new(false), updating: Cell::new(false), details: RefCell::new(HashMap::new()),
    });
    for (combo, platform) in [(&info.region, false), (&info.platform, true)] {
        let weak = Rc::downgrade(&info);
        combo.entry().connect_changed(move |entry| {
            let Some(info) = weak.upgrade() else { return; };
            if info.updating.get() { return; }
            let Some(ui) = info.ui.upgrade() else { return; };
            let mut editor = ui.editor.borrow_mut();
            if let Some(editor) = editor.as_mut() {
                let text = entry.text();
                if platform { editor.set_platform_name(text.as_str()); }
                else { editor.set_region_name(text.as_str()); }
            }
        });
    }
    let weak = Rc::downgrade(&info);
    info.emulator.connect_toggled(move |button| {
        let Some(info) = weak.upgrade() else { return; };
        if info.updating.get() { return; }
        let Some(ui) = info.ui.upgrade() else { return; };
        let mut editor = ui.editor.borrow_mut();
        if let Some(editor) = editor.as_mut() {
            editor.set_emulator_usage(button.is_active());
        }
    });
    let weak = Rc::downgrade(&info);
    ui.catalog.connect_context_changed(move || {
        if let Some(info) = weak.upgrade() { info.refresh(); }
    });
    let page_index = notebook.append_page(&form, Some(&label("Additional Info")));
    notebook.connect_switch_page(move |_, _, index| {
        info.active.set(index == page_index);
        if info.active.get() {
            info.details.borrow_mut().retain(|_, result| !matches!(result, Some(Err(_))));
            info.refresh();
        }
    });
}

fn metadata_grid() -> gtk::Grid {
    let grid = gtk::Grid::new();
    grid.set_column_spacing(10);
    grid.set_row_spacing(6);
    grid.set_hexpand(true);
    grid.set_valign(gtk::Align::Start);
    grid
}

impl Info {
    fn refresh(self: &Rc<Self>) {
        if !self.active.get() { return; }
        let Some(ui) = self.ui.upgrade() else { return; };
        let game = ui.catalog.selected_game();
        if let Some(game) = &game {
            if !self.details.borrow().contains_key(&game.id) {
                let id = game.id.clone();
                self.details.borrow_mut().insert(id.clone(), None);
                let key = id.clone();
                let weak = Rc::downgrade(self);
                background(move || catalog::game_details(&id), move |result| {
                    if let Some(info) = weak.upgrade() {
                        info.details.borrow_mut().insert(key, Some(result));
                        info.refresh();
                    }
                });
            }
        }

        let cache = self.details.borrow();
        let details = game.as_ref().and_then(|game| cache.get(&game.id));
        let choices = details.and_then(|result| result.as_ref()).and_then(|result| result.as_ref().ok());
        let category = ui.catalog.selected_category();
        let editor = ui.editor.borrow();
        let Some(editor) = editor.as_ref() else { return; };
        let metadata = editor.run().metadata();
        self.updating.set(true);
        self.region.set_choices(choices.into_iter().flat_map(|game| game.regions.iter().cloned()), metadata.region_name());
        self.platform.set_choices(choices.into_iter().flat_map(|game| game.platforms.iter().cloned()), metadata.platform_name());
        self.emulator.set_active(metadata.uses_emulator());
        for (caption, picker) in self.variable_widgets.borrow_mut().drain(..) {
            self.platform_column.remove(&caption);
            self.platform_column.remove(picker.widget());
        }

        if let Some(choices) = choices {
            let category_id = category.as_ref().map(|category| category.id.as_str());
            let variables = choices.variables.iter()
                .filter(|variable| variable.category.as_deref().is_none_or(|id| Some(id) == category_id));
            for (row, variable) in variables.enumerate() {
                let saved = metadata.speedrun_com_variables()
                    .find(|(name, _)| *name == variable.name.as_str()).map_or("", |(_, value)| value);
                self.add_variable(variable, row as i32 + 1, saved);
            }
        }
        self.platform_column.show_all();
        self.updating.set(false);
        self.update_rules(&ui, category.as_ref(), choices, matches!(details, Some(None)));
    }

    fn add_variable(self: &Rc<Self>, variable: &RunVariable, row: i32, saved: &str) {
        let picker = ChoicePicker::new(false);
        let mut values: Vec<_> = variable.values.iter().map(|value| value.label.clone()).collect();
        if !saved.is_empty() && !values.iter().any(|value| value == saved) { values.push(saved.to_owned()); }
        picker.set_choices(values, saved);
        let caption = label(&variable.name);
        caption.set_line_wrap(true);
        caption.set_max_width_chars(22);
        self.platform_column.attach(&caption, 0, row, 1, 1);
        self.platform_column.attach(picker.widget(), 1, row, 1, 1);
        let name = variable.name.clone();
        let weak = Rc::downgrade(self);
        picker.entry().connect_changed(move |entry| {
            let Some(info) = weak.upgrade() else { return; };
            if info.updating.get() { return; }
            let Some(ui) = info.ui.upgrade() else { return; };
            let value = entry.text();
            if let Some(editor) = ui.editor.borrow_mut().as_mut() {
                if value.is_empty() { editor.remove_speedrun_com_variable(&name); }
                else { editor.set_speedrun_com_variable(name.as_str(), value.as_str()); }
            }
            let cache = info.details.borrow();
            let game = ui.catalog.selected_game();
            let details = game.as_ref().and_then(|game| cache.get(&game.id))
                .and_then(|result| result.as_ref()).and_then(|result| result.as_ref().ok());
            info.update_rules(&ui, ui.catalog.selected_category().as_ref(), details, false);
        });
        self.variable_widgets.borrow_mut().push((caption, picker));
    }

    fn update_rules(&self, ui: &Ui, category: Option<&catalog::Category>, game: Option<&GameDetails>, loading: bool) {
        let mut rules = Vec::new();
        if let Some(category) = category {
            if !category.rules.trim().is_empty() { rules.push(category.rules.trim()); }
        }
        let editor = ui.editor.borrow();
        if let (Some(game), Some(editor)) = (game, editor.as_ref()) {
            let category_id = category.map(|category| category.id.as_str());
            for (name, selected) in editor.run().metadata().speedrun_com_variables() {
                let value = game.variables.iter().find(|variable| variable.name == name &&
                    variable.category.as_deref().is_none_or(|id| Some(id) == category_id))
                    .and_then(|variable| variable.values.iter().find(|value| value.label.as_str() == selected.as_str()));
                if let Some(value) = value.filter(|value| !value.rules.trim().is_empty()) {
                    rules.push(value.rules.trim());
                }
            }
        }
        if rules.is_empty() {
            self.rules.set_text(if loading { "Loading rules…" } else { "No rules available." });
        } else {
            self.rules.set_markup(&rules_markup(&rules.join("\n\n")));
        }
    }
}

// Render Markdown through GTK markup so links and text selection still use
// the native label. HTML from remote rules is displayed as literal text.
fn rules_markup(rules: &str) -> String {
    let mut markup = String::new();
    let mut link = None;
    let mut code_block = false;
    let mut lists = Vec::new();

    for event in Parser::new_ext(rules, Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS) {
        match event {
            Event::Start(Tag::Heading { level, .. }) => {
                let size = match level {
                    HeadingLevel::H1 => "x-large",
                    HeadingLevel::H2 => "large",
                    _ => "medium",
                };
                markup.push_str(&format!("<span size=\"{size}\" weight=\"bold\">"));
            }
            Event::End(TagEnd::Heading(_)) => markup.push_str("</span>\n\n"),
            Event::Start(Tag::Strong) => markup.push_str("<b>"),
            Event::End(TagEnd::Strong) => markup.push_str("</b>"),
            Event::Start(Tag::Emphasis) => markup.push_str("<i>"),
            Event::End(TagEnd::Emphasis) => markup.push_str("</i>"),
            Event::Start(Tag::Strikethrough) => markup.push_str("<s>"),
            Event::End(TagEnd::Strikethrough) => markup.push_str("</s>"),
            Event::Start(Tag::Link { dest_url, .. }) => {
                let allowed = dest_url.starts_with("https://") || dest_url.starts_with("http://");
                if allowed { open_link(&mut markup, &dest_url); }
                link = Some(allowed);
            }
            Event::End(TagEnd::Link) => {
                if link.take() == Some(true) { markup.push_str("</a>"); }
            }
            Event::Start(Tag::CodeBlock(_)) => {
                code_block = true;
                markup.push_str("<tt>");
            }
            Event::End(TagEnd::CodeBlock) => {
                markup.push_str("</tt>\n\n");
                code_block = false;
            }
            Event::Code(text) => {
                markup.push_str("<tt>");
                markup.push_str(&glib::markup_escape_text(&text));
                markup.push_str("</tt>");
            }
            Event::Start(Tag::BlockQuote(_)) => markup.push_str("<i>› "),
            Event::End(TagEnd::BlockQuote(_)) => markup.push_str("</i>"),
            Event::Start(Tag::List(start)) => {
                if !lists.is_empty() && !markup.ends_with('\n') { markup.push('\n'); }
                lists.push(start);
            }
            Event::Start(Tag::Item) => {
                markup.push_str(&"    ".repeat(lists.len().saturating_sub(1)));
                if let Some(Some(number)) = lists.last_mut() {
                    markup.push_str(&format!("{number}. "));
                    *number = number.saturating_add(1);
                } else {
                    markup.push_str("• ");
                }
            }
            Event::End(TagEnd::Item) if !markup.ends_with('\n') => markup.push('\n'),
            Event::End(TagEnd::List(_)) => {
                lists.pop();
                if lists.is_empty() { markup.push('\n'); }
            }
            Event::TaskListMarker(checked) => markup.push_str(if checked { "☑ " } else { "☐ " }),
            Event::End(TagEnd::Paragraph) => markup.push_str(if lists.is_empty() { "\n\n" } else { "\n" }),
            Event::SoftBreak | Event::HardBreak => markup.push('\n'),
            Event::Rule => markup.push_str("────────\n\n"),
            Event::Text(text) if link.is_none() && !code_block => linkify(&mut markup, &text),
            Event::Text(text) | Event::Html(text) | Event::InlineHtml(text) => {
                markup.push_str(&glib::markup_escape_text(&text));
            }
            _ => {}
        }
    }
    markup.truncate(markup.trim_end().len());
    markup
}

fn open_link(markup: &mut String, url: &str) {
    markup.push_str(&format!("<a href=\"{}\">", glib::markup_escape_text(url)));
}

fn linkify(markup: &mut String, mut text: &str) {
    while let Some(start) = text.find("https://").into_iter().chain(text.find("http://")).min() {
        let link = &text[start..];
        let end = link.find(|c: char| c.is_whitespace() || matches!(c, ')' | '<' | '>' | '"' | ']')).unwrap_or(link.len());
        let url = link[..end].trim_end_matches(['.', ',', ';']);
        markup.push_str(&glib::markup_escape_text(&text[..start]));
        open_link(markup, url);
        markup.push_str(&glib::markup_escape_text(url));
        markup.push_str("</a>");
        text = &link[url.len()..];
    }
    markup.push_str(&glib::markup_escape_text(text));
}

#[cfg(test)]
mod tests {
    use super::rules_markup;

    #[test]
    fn formats_rules_without_interpreting_remote_html() {
        let rendered = rules_markup(
            "# Rules\n\n1. **Required** and *recommended*\n2. `https://example.com/code`\n\n\
             [Read **more**](https://example.com/rules) or https://example.com/details.\n\n\
             <script>alert(1)</script>\n\n[Bad link](javascript:alert%281%29)",
        );
        assert!(rendered.contains("<span size=\"x-large\" weight=\"bold\">Rules</span>"));
        assert!(rendered.contains("1. <b>Required</b> and <i>recommended</i>"));
        assert!(rendered.contains("<tt>https://example.com/code</tt>"));
        assert!(rendered.contains("<a href=\"https://example.com/rules\">Read <b>more</b></a>"));
        assert!(rendered.contains("<a href=\"https://example.com/details\">https://example.com/details</a>."));
        assert!(rendered.contains("&lt;script&gt;"));
        assert!(!rendered.contains("href=\"javascript:"));
    }
}
