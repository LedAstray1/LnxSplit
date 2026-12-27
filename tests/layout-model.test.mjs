import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {normalizeLayout,visibleComponents,moveComponent,componentLabel} from "../ui/layout-model.js";
test("legacy JSON migrates enabled components in original order",()=>{
 const layout=normalizeLayout({title:false,previous:false,base:"#111111",timerSize:48});
 assert.deepEqual(layout.components.map(c=>c.kind),["splits","timer","sum"]);
 assert.equal(layout.base,"#111111");assert.equal(layout.timerSize,48);
 assert.equal(layout.version,2);
});
test("ordered components preserve duplicates and unknown settings through save",()=>{
 const entries=[{kind:"timer",legacyXml:"<Timer/>",settings:{size:72}},{kind:"unsupported",name:"Example",legacyPath:"ThirdParty.Example.dll"},{kind:"timer",settings:{size:42}}];
 const layout=normalizeLayout({components:entries,legacy:{mode:"Horizontal",source:"<Layout/>"}});
 assert.equal(layout.components[0].settings.size,72);assert.equal(layout.components[2].settings.size,42);assert.deepEqual(layout.components[1],entries[1]);assert.equal(layout.components[0].legacyXml,entries[0].legacyXml);
 assert.deepEqual(normalizeLayout(JSON.parse(JSON.stringify(layout))),layout);
 assert.equal(layout.direction,"vertical");assert.equal(layout.legacy.mode,"Horizontal");
 assert.equal(componentLabel(entries[1]),"Example (not supported yet)");
 assert.deepEqual(visibleComponents(layout,true),[layout.components[0],layout.components[2]]);
});
test("move preserves metadata and cannot move out of range",()=>{
 const entries=[{kind:"timer",settings:{size:40}},{kind:"title"},{kind:"splits"}];
 assert.deepEqual(moveComponent(entries,0,2),[entries[1],entries[2],entries[0]]);
 assert.deepEqual(moveComponent(entries,0,-1),entries);
 assert.deepEqual(moveComponent(entries,1,0),[entries[1],entries[0],entries[2]]);
 assert.equal(entries[0].kind,"timer");
});
test("compact startup and all-unsupported fallback retain usable timer",()=>{
 const layout=normalizeLayout({components:[{kind:"unsupported",name:"Example"}]});
 assert.deepEqual(visibleComponents(layout,false),[{kind:"timer"}]);
 assert.deepEqual(visibleComponents(layout,true),[{kind:"timer"}]);
 assert.deepEqual(normalizeLayout({components:[]}).components.map(c=>c.kind),["timer"]);
});

test("fresh or reset layout uses Subsplits and transparent list backgrounds",()=>{
 const fresh=normalizeLayout({});
 assert.deepEqual(fresh.components.map(c=>c.kind),["title","subsplits","timer","previous"]);
 assert.equal(fresh.attempts,false);
 assert.equal(fresh.components[1].settings.total,8);
 assert.equal(fresh.components[1].settings.backgroundMode,"transparent");
 const added=normalizeLayout({components:[{kind:"splits"},{kind:"subsplits"}]});
 assert.equal(added.components[0].settings.total,10);
 assert.ok(added.components.every(c=>c.settings.backgroundMode==="transparent"));
 const saved=normalizeLayout({components:[{kind:"splits",settings:{backgroundMode:"alternating",total:16}}]});
 assert.equal(saved.components[0].kind,"splits");
 assert.equal(saved.components[0].settings.backgroundMode,"alternating");
 assert.equal(saved.components[0].settings.total,16);
});

test("explicitly saved attempt count and information components remain enabled",()=>{
 const saved=normalizeLayout({attempts:true,components:[{kind:"title"},{kind:"sum"},{kind:"previous"},{kind:"timer"}]});
 assert.equal(saved.attempts,true);
 assert.deepEqual(saved.components.map(c=>c.kind),["title","sum","previous","timer"]);
});

import {serializeLayout,LAYOUT_EXTENSION} from "../ui/layout-model.js";
test("native .lnxl documents round-trip layout geometry, fonts and components",()=>{
 const layout=normalizeLayout({layoutWidth:480,layoutScale:1.75,textFontSize:12,components:[{kind:"subsplits"},{kind:"timer"},{kind:"text",settings:{leftText:"Example"}}]});
 const file=JSON.parse(serializeLayout({...layout,alwaysOnTop:true}));
 assert.equal(LAYOUT_EXTENSION,"lnxl");
 assert.equal(file.format,"lnxl");assert.equal(file.version,2);assert.equal("alwaysOnTop" in file,false);
 assert.deepEqual(normalizeLayout(file),layout);
});


test("fresh layout serializes exactly like the bundled user-supplied layout",()=>{
 const example=JSON.parse(readFileSync(new URL("../default-layout.lnxl",import.meta.url),"utf8"));
 const fresh=normalizeLayout();
 assert.deepEqual(JSON.parse(serializeLayout(fresh)),example);
 assert.equal(fresh.layoutWidth,322);assert.equal(fresh.layoutScale,1);assert.equal(fresh.useSystemFonts,true);
 assert.deepEqual(visibleComponents(fresh,false),[{kind:"timer"}]);
 // Loading an explicitly saved older document does not replace it.
 const saved=normalizeLayout({components:[{kind:"timer"}],base:"#123456",useSystemFonts:false,layoutWidth:400});
 assert.equal(saved.base,"#123456");assert.equal(saved.useSystemFonts,false);assert.equal(saved.layoutWidth,400);
 assert.deepEqual(saved.components.map(c=>c.kind),["timer"]);
});
