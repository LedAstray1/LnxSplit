import test from "node:test";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import {comparisonTimeHeight} from "../ui/comparison-time-model.js";
import {globalLayoutSettings,globalLayoutSchema,layoutOpacity,fontProperties,systemFontCss,layoutFont,timerFontScale,glyphEffects,GLOBAL_DEFAULTS,deltaColor,shouldIgnoreMouse} from "../ui/global-layout-model.js";
import {normalizeLayout} from "../ui/layout-model.js";
import {createLayoutEditSession} from "../ui/layout-edit-session.js";
import {fieldVisible,fieldEnabled,timerClockColor} from "../ui/timer-model.js";
test("Layout settings are complete, validated, and persist with custom fonts and colors",()=>{
 const raw={base:"#123456",backgroundMode:"vertical",base2:"#654321",textFont:"Noto Sans Italic 13",timesFont:"DejaVu Sans Bold 14",opacity:73,showBestSegments:false,alwaysOnTop:true,ignoreMouse:true,thinSeparators:"#12345678"};
 const l=normalizeLayout(raw);
 for(const [k,v] of Object.entries(raw))assert.equal(l[k],v);
 assert.deepEqual(normalizeLayout(JSON.parse(JSON.stringify(l))),l);
 assert.equal(globalLayoutSettings({opacity:0}).opacity,10);
 assert.equal(globalLayoutSettings({opacity:1000}).opacity,100);
 assert.equal(globalLayoutSettings({base:"red"}).base,"#202020");
 assert.deepEqual(fontProperties("Noto Sans Italic 13"),{family:"Noto Sans",weight:400,style:"italic",size:13*4/3});
 assert.equal(fontProperties("DejaVu Sans Bold 14").weight,700);
 assert.equal(fontProperties("Sans Bold 12").family,"sans-serif");
 assert.ok(comparisonTimeHeight({twoRows:false},{textFont:"Sans 24",timesFont:"Sans Bold 24"})>28);
 assert.ok(comparisonTimeHeight({twoRows:true},{textFont:"Sans 24",timesFont:"Sans Bold 24"})>48);
});
test("global background only offers solid and gradient; old image settings are discarded",()=>{
 const fields=globalLayoutSchema().flatMap(g=>g.fields),f=k=>fields.find(x=>x.key===k);
 assert.deepEqual(f("backgroundMode").options.map(([key])=>key),["plain","vertical","horizontal"]);
 for(const [mode,second] of [["plain",false],["vertical",true],["horizontal",true]]){
  const v=globalLayoutSettings({backgroundMode:mode});
  assert.equal(fieldVisible(f("base"),v),true);
  assert.equal(fieldVisible(f("base2"),v),second);
 }
 const l=normalizeLayout({backgroundMode:"image",backgroundImage:"data:image/png;base64,YQ==",imageOpacity:10,imageBlur:5});
 assert.equal(l.backgroundMode,"plain");
 for(const k of ["backgroundImage","imageOpacity","imageBlur"]){assert.equal(f(k),undefined);assert.equal(Object.hasOwn(l,k),false);}
});
test("opacity values map directly to a single normalized alpha",()=>{
 for(const [opacity,alpha] of [[10,.1],[25,.25],[50,.5],[75,.75],[100,1],[0,.1],[999,1]])assert.equal(layoutOpacity(globalLayoutSettings({opacity})),alpha);
 const original=normalizeLayout({opacity:100}),frames=[];
 const s=createLayoutEditSession(original,(layout,persist)=>frames.push([layoutOpacity(layout),persist]));
 s.preview({components:original.components,global:{opacity:10}});
 s.finish({components:original.components,global:{opacity:10}});
 assert.deepEqual(frames,[[.1,false],[.1,true]]);
 const canceled=createLayoutEditSession(original,(layout,persist)=>frames.push([layoutOpacity(layout),persist]));
 canceled.preview({components:original.components,global:{opacity:50}});canceled.finish();
 assert.deepEqual(frames.slice(-2),[[.5,false],[1,false]]);
});
test("old redundant default fills become inherited, explicitly customized fills remain",()=>{
 const l=normalizeLayout({base:"#222222",components:[{kind:"timer",settings:{backgroundMode:"plain",backgroundColor:"#222222"}},{kind:"comparisonTime",settings:{backgroundMode:"plain",backgroundColor:"#123456",overrideTimeColor:true,timeColor:"#abcdef"}}]});
 assert.equal(l.components[0].settings.backgroundMode,"transparent");
 assert.equal(l.components[1].settings.backgroundMode,"plain");
 assert.equal(l.components[1].settings.timeColor,"#abcdef");
 const s=normalizeLayout({...l,base:"#123456"});
 assert.equal(s.components[1].settings.backgroundMode,"plain");
 assert.equal(normalizeLayout({}).components.find(c=>c.kind==="timer").settings.backgroundMode,"transparent");
});
test("global and component drafts preview together; cancel and commit restore exact values",()=>{
 const orig=normalizeLayout({base:"#202020",components:[{kind:"timer"}]});
 const events=[],session=createLayoutEditSession(orig,(layout,persist)=>events.push({layout,persist}),1);
 const components=[{kind:"comparisonTime",settings:{twoRows:true}}],global={base:"#333333",timesFont:"Sans Bold 14",alwaysOnTop:true};
 assert.equal(session.accept({session:1,revision:1,components,global}),true);
 assert.equal(events.at(-1).layout.base,"#333333");assert.equal(events.at(-1).layout.components[0].kind,"comparisonTime");assert.equal(events.at(-1).persist,false);
 session.finish(null);assert.equal(events.at(-1).layout,orig);
 const next=createLayoutEditSession(orig,(layout,persist)=>events.push({layout,persist}));
 next.finish({components,global});assert.equal(events.at(-1).persist,true);assert.equal(events.at(-1).layout.alwaysOnTop,true);
});
test("semantic colors respect trend, gold display and explicit component overrides",()=>{
 const l=globalLayoutSettings();
 assert.equal(deltaColor(0,1,l),"var(--behind)");
 assert.equal(deltaColor(-0,-1,l),"var(--ahead)");
 assert.equal(deltaColor(0.0001,null,l),"var(--behind)");
 assert.equal(deltaColor(-0.0001,null,l),"var(--ahead)");
 assert.equal(deltaColor(null,0,l),"");
 assert.equal(deltaColor(-3,-1,l),"var(--ahead)");
 assert.equal(deltaColor(-1,-3,l),"var(--aheadLosing)");
 assert.equal(deltaColor(1,3,l),"var(--behindGaining)");
 assert.equal(deltaColor(3,1,l),"var(--behind)");
 assert.equal(deltaColor(-1,-3,l,true),"var(--bestSegment)");
 assert.equal(deltaColor(-1,-3,{...l,rainbowBest:true},true),"var(--rainbow-gold)");
 assert.equal(deltaColor(-1,-3,{...l,showBestSegments:false},true),"var(--aheadLosing)");
 assert.equal(timerClockColor({},"personalBest","Ended"),"var(--personalBest)");
 assert.equal(timerClockColor({},"aheadLosing","Running"),"var(--aheadLosing)");
 assert.equal(timerClockColor({overrideColor:true,timerColor:"#ffffff"},"behindGaining","Running"),"#ffffff");
});
test("mouse passthrough is only active during an unfocused running attempt outside editors",()=>{
 const l={ignoreMouse:true};
 assert.equal(shouldIgnoreMouse(l,{phase:"Running"},false),true);
 assert.equal(shouldIgnoreMouse(l,{phase:"Running"},true),false);
 assert.equal(shouldIgnoreMouse(l,{phase:"Paused"},false),false);
 assert.equal(shouldIgnoreMouse(l,{phase:"Running"},false,true),false);
 assert.equal(shouldIgnoreMouse({ignoreMouse:false},{phase:"Running"},false),false);
});

test("native Wayland uses transparency, X11 and XWayland use an opaque surface",()=>{
 const config=JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json",import.meta.url),"utf8"));
 const window=config.app.windows.find(w=>w.label==="main");
 assert.equal(window.create,false);
 assert.equal(window.transparent,true);assert.equal(window.backgroundColor,"#00000000");
 const main=readFileSync(new URL("../src-tauri/src/main.rs",import.meta.url),"utf8");
 assert.match(main,/config\.transparent=wayland/);
 assert.match(main,/Color\(0,0,0,if wayland\{0\}else\{255\}\)/);
 assert.match(main,/WebviewWindowBuilder::from_config\(app,&config\)/);
 assert.match(main,/initialization_script\("window\.__LNXSPLIT_OPAQUE_WINDOW__ = true;"\)/);
 const stored=globalLayoutSettings({opacity:25});
 assert.equal(layoutOpacity(stored,true),1);
 assert.equal(layoutOpacity(stored,false),.25);
 assert.equal(stored.opacity,25);
 assert.equal(globalLayoutSchema(true).flatMap(g=>g.fields).find(f=>f.key==="opacity").disabled,true);
 assert.equal(globalLayoutSchema(false).flatMap(g=>g.fields).find(f=>f.key==="opacity").disabled,false);
 const css=readFileSync(new URL("../ui/style.css",import.meta.url),"utf8");
 assert.match(css,/html,body\{[^}]*background:transparent/);
 assert.match(css,/#timer-window:is\(\.drop-shadows,\.text-outlines\)[^}]*filter:var\(--text-filters,none\)/);
 assert.doesNotMatch(css,/-webkit-text-stroke:/);
 const js=readFileSync(new URL("../ui/app.js",import.meta.url),"utf8");
 assert.match(js,/el\.style\.opacity=String\(layoutOpacity\(settings,opaqueWindow\)\)/);
 const native=readFileSync(new URL("../src-tauri/src/layout_editor.rs",import.meta.url),"utf8");
 assert.doesNotMatch(native,/set_opacity\(/);
});

test("screenshot semantic palette upgrades old untouched values, not custom or imported values",()=>{
 const expected={bestSegment:"#d8af1f",ahead:"#00cc36",aheadLosing:"#52cc73",behindGaining:"#cc5c52",behind:"#cc1200",notRunning:"#acacac",personalBest:"#16a6ff",paused:"#7a7a7a"};
 for(const [key,value] of Object.entries(expected))assert.equal(normalizeLayout()[key],value+"ff");
 const l=normalizeLayout({styleVersion:1,ahead:"#76D39AFF",behind:"#112233",bestSegment:"#d6b53b"});
 assert.equal(l.ahead,expected.ahead);assert.equal(l.bestSegment,expected.bestSegment);assert.equal(l.behind,"#112233");
 assert.equal(normalizeLayout({styleVersion:2,ahead:"#76d39a"}).ahead,"#76d39a");
 assert.equal(normalizeLayout({styleVersion:1,legacy:{settingsXml:"<Settings/>"},ahead:"#76d39a"}).ahead,"#76d39a");
});
test("system font mode hides family pickers, applies independent styles and sizes, retains custom font choices",()=>{
 const fields=globalLayoutSchema().flatMap(g=>g.fields),get=k=>fields.find(f=>f.key===k);
 const custom=normalizeLayout({timerFont:"Tahoma Bold 36",timesFont:"DejaVu Sans Bold 14",textFont:"Noto Sans Italic 13"});
 assert.equal(custom.useSystemFonts,false);
 assert.equal(custom.textSystemStyle,"italic");assert.equal(custom.textSystemSize,13);
 assert.equal(custom.timesSystemStyle,"bold");assert.equal(custom.timesSystemSize,14);
 const system=normalizeLayout({...custom,useSystemFonts:true,timerSystemStyle:"boldItalic",timerSystemSize:48,textSystemStyle:"medium",textSystemSize:20});
 assert.equal(fieldVisible(get("timerFont"),system),false);
 assert.equal(fieldVisible(get("timerSystemStyle"),system),true);
 assert.equal(fieldVisible(get("timerSystemStyle"),custom),false);
 assert.deepEqual(layoutFont(system,"timer","Inter"),{family:"Inter",weight:700,style:"italic",size:64});
 assert.deepEqual(layoutFont(system,"text","Inter"),{family:"Inter",weight:500,style:"normal",size:20*4/3});
 assert.equal(timerFontScale(system),64/48);
 assert.equal(layoutFont({...system,useSystemFonts:false},"timer","Inter").family,"Tahoma");
 assert.equal(system.timesFont,"DejaVu Sans Bold 14");
 assert.ok(comparisonTimeHeight({twoRows:true},system)>comparisonTimeHeight({twoRows:true},custom));
 assert.deepEqual(normalizeLayout(JSON.parse(JSON.stringify(system))),system);
});
test("glyph shadows are offset and outline is outside the original fill, independent of shadows",()=>{
 assert.deepEqual(glyphEffects({...GLOBAL_DEFAULTS,dropShadows:false,textOutlines:"#00000000"}),{color:"#000000",alpha:0,filter:"none"});
 const s=glyphEffects({...GLOBAL_DEFAULTS,dropShadows:true,textOutlines:"#ffffff80"});
 assert.equal(s.color,"#ffffff");assert.equal(s.alpha,128/255);assert.equal(s.filter,"url(#layout-text-outline) drop-shadow(2px 3px 1px var(--shadows))");
 assert.equal(glyphEffects({...GLOBAL_DEFAULTS,dropShadows:false,textOutlines:"#ffffff"}).filter,"url(#layout-text-outline)");
 const html=readFileSync(new URL("../ui/index.html",import.meta.url),"utf8");
 assert.match(html,/in="coloredOutline" in2="SourceAlpha" operator="out"/);
 assert.match(html,/<feMergeNode in="outsideOnly"\/><feMergeNode in="SourceGraphic"\/>/);
});

test("custom font sizes migrate from descriptions and are independently adjustable in the same row",()=>{
 const custom=normalizeLayout({timerFont:"Tahoma Bold 36",timesFont:"DejaVu Sans Bold 14",textFont:"Noto Sans Italic 13"});
 assert.equal(custom.timerFontSize,36);assert.equal(custom.timesFontSize,14);assert.equal(custom.textFontSize,13);
 const fields=globalLayoutSchema().flatMap(g=>g.fields),get=k=>fields.find(f=>f.key===k);
 assert.equal(get("timerFont").inlineGroup,get("timerFontSize").inlineGroup);
 assert.equal(get("timerFont").fontFaceOnly,true);
 assert.equal(fieldVisible(get("timerFontSize"),custom),true);
 assert.equal(fieldVisible(get("timerSystemSize"),custom),false);
 const resized=normalizeLayout({...custom,timerFontSize:48,timesFontSize:24,textFontSize:24});
 assert.equal(layoutFont(resized,"timer").size,64);
 assert.equal(layoutFont(resized,"text").family,"Noto Sans");
 assert.equal(comparisonTimeHeight({twoRows:true},resized),79);
 assert.equal(layoutFont({...resized,useSystemFonts:true},"timer").size,48);
 assert.equal(layoutFont({...resized,useSystemFonts:false,timerFont:"Other Regular 10"},"timer").size,64);
 assert.deepEqual(normalizeLayout(JSON.parse(JSON.stringify(resized))),resized);
});


test("Pango family names produce valid CSS and keep independent selected styles",()=>{
 assert.equal(systemFontCss("Noto Sans,"),'"Noto Sans", system-ui, sans-serif');
 assert.equal(systemFontCss("Sans"),"sans-serif, system-ui");
 assert.equal(systemFontCss("IBM Plex Sans, DejaVu Sans"),'"IBM Plex Sans", "DejaVu Sans", system-ui, sans-serif');
 assert.equal(systemFontCss(""),"system-ui, sans-serif");
 const fresh=normalizeLayout();
 const css=systemFontCss("Noto Sans");
 for(const role of ["timer","times","text"])assert.equal(layoutFont(fresh,role,css).family,css);
 assert.equal(layoutFont(fresh,"timer",css).weight,700);
 assert.equal(layoutFont(fresh,"text",css).weight,400);
});
