import test from "node:test";
import assert from "node:assert/strict";
import {normalizeLayout,visibleComponents,moveComponent,componentLabel} from "../ui/layout-model.js";
test("legacy JSON migrates enabled components in original order",()=>{
 const layout=normalizeLayout({title:false,previous:false,base:"#111111",timerSize:48});
 assert.deepEqual(layout.components.map(c=>c.kind),["splits","timer","sum"]);
 assert.equal(layout.base,"#111111");assert.equal(layout.timerSize,48);
 assert.equal(layout.version,2);
});
test("ordered components preserve duplicates and unknown settings through save",()=>{
 const entries=[{kind:"timer",legacyXml:"<Timer/>",settings:{size:72}},{kind:"unsupported",name:"Graph",legacyPath:"LiveSplit.Graph.dll"},{kind:"timer",settings:{size:42}}];
 const layout=normalizeLayout({components:entries,legacy:{mode:"Horizontal",source:"<Layout/>"}});
 assert.equal(layout.components[0].settings.size,72);assert.equal(layout.components[2].settings.size,42);assert.deepEqual(layout.components[1],entries[1]);assert.equal(layout.components[0].legacyXml,entries[0].legacyXml);
 assert.deepEqual(normalizeLayout(JSON.parse(JSON.stringify(layout))),layout);
 assert.equal(layout.direction,"vertical");assert.equal(layout.legacy.mode,"Horizontal");
 assert.equal(componentLabel(entries[1]),"Graph (not supported yet)");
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
 const layout=normalizeLayout({components:[{kind:"unsupported",name:"Graph"}]});
 assert.deepEqual(visibleComponents(layout,false),[{kind:"timer"}]);
 assert.deepEqual(visibleComponents(layout,true),[{kind:"timer"}]);
 assert.deepEqual(normalizeLayout({components:[]}).components.map(c=>c.kind),["timer"]);
});
