import test from "node:test";
import assert from "node:assert/strict";
import {createLayoutEditSession,layoutSettingsTabs,defaultLayoutDraft} from "../ui/layout-edit-session.js";
import {normalizeLayout} from "../ui/layout-model.js";

const original=()=>normalizeLayout({base:"#171717",components:[{kind:"title"},{kind:"timer",settings:{height:72}},{kind:"splits"}]});
const track=()=>{const events=[];return {events,display:(layout,persist)=>events.push({layout,persist})};};
test("outer preview never persists; Cancel restores the exact original",()=>{
 const saved=original(),{events,display}=track();
 const session=createLayoutEditSession(saved,display,5);
 assert.equal(session.accept({session:5,revision:1,components:[{kind:"timer",settings:{height:99}},{kind:"detailed"}]}),true);
 assert.equal(events[0].layout.components[0].settings.height,99);
 assert.equal(events[0].persist,false);assert.equal(events[0].layout.base,"#171717");
 assert.equal(saved.components[1].settings.height,72);
 session.finish(null);
 assert.equal(events[1].layout,saved);assert.equal(events[1].persist,false);
 assert.equal(session.accept({session:5,revision:2,components:[{kind:"timer"}]}),false);
 assert.equal(events.length,2);
});
test("nested Cancel restores the outer draft, outer OK commits just once",()=>{
 const saved=original(),{events,display}=track();
 const session=createLayoutEditSession(saved,display,7);
 const outer=[...saved.components,{kind:"detailed"}];
 const nested=outer.map((c,i)=>i===1?{...c,settings:{...c.settings,height:130}}:c);
 session.preview(outer);
 session.preview(nested);
 assert.equal(events.at(-1).layout.components[1].settings.height,130);
 session.preview(outer);
 assert.equal(events.at(-1).layout.components[1].settings.height,72);
 assert.equal(events.at(-1).layout.components.length,4);
 assert.ok(events.every(e=>!e.persist));
 session.finish(outer);session.finish();
 assert.equal(events.filter(e=>e.persist).length,1);
 assert.equal(events.at(-1).layout.components.length,4);
 assert.equal(events.at(-1).layout.components[1].settings.height,72);
});
test("session and revision filters reject late or out-of-order native events",()=>{
 const {events,display}=track(),s=createLayoutEditSession(original(),display,9);
 assert.equal(s.accept({session:8,revision:500,components:[{kind:"timer"}]}),false);
 assert.equal(s.accept({session:9,revision:3,components:[{kind:"detailed"}]}),true);
 assert.equal(s.accept({session:9,revision:2,components:[{kind:"timer"}]}),false);
 assert.equal(s.accept({session:9,revision:3,components:[{kind:"timer"}]}),false);
 assert.equal(s.accept({session:9,revision:4,components:[]}),false);
 assert.equal(events.length,1);
 s.finish([{kind:"timer"}]);
 assert.equal(events.at(-1).persist,true);
 assert.equal(events.at(-1).layout.components[0].kind,"timer");
});
test("tabs include global page and every ordered instance, even unavailable settings",()=>{
 const components=[{kind:"splits"},{kind:"timer"},{kind:"unsupported",name:"Graph"},{kind:"timer"},{kind:"detailed"}];
 assert.deepEqual(layoutSettingsTabs(components),[
  {index:-1,label:"Layout"},{index:0,label:"Splits"},{index:1,label:"Timer"},
  {index:2,label:"Graph (not supported yet)"},{index:3,label:"Timer"},{index:4,label:"Detailed Timer"}
 ]);
});
test("Set Size previews and nested cancel do not persist geometry; outer OK saves it",()=>{
 const saved=normalizeLayout({...original(),layoutWidth:320,layoutScale:1}),{events,display}=track();
 const session=createLayoutEditSession(saved,display,11),components=saved.components;
 session.accept({session:11,revision:1,components,global:{layoutWidth:400,layoutScale:1.5}});
 assert.equal(events.at(-1).layout.layoutWidth,400);assert.equal(events.at(-1).layout.layoutScale,1.5);
 session.accept({session:11,revision:2,components,global:{layoutWidth:320,layoutScale:1}});
 assert.equal(events.at(-1).layout.layoutWidth,320);assert.equal(events.at(-1).persist,false);
 session.finish({components,global:{layoutWidth:450,layoutScale:0.8}});
 assert.equal(events.at(-1).layout.layoutWidth,450);assert.equal(events.at(-1).layout.layoutScale,0.8);assert.equal(events.at(-1).persist,true);
 const second=createLayoutEditSession(saved,display);
 second.preview({components,global:{layoutWidth:420,layoutScale:2}});
 second.finish(null);
 assert.equal(events.at(-1).layout,saved);
});


test("restore default clears imported metadata and changes only the current draft until OK",()=>{
 const saved=normalizeLayout({...original(),layoutWidth:490,layoutScale:2,useSystemFonts:false,legacy:{format:"lsl",source:"<Layout/>"}});
 const defaults=defaultLayoutDraft(),{events,display}=track();
 const canceled=createLayoutEditSession(saved,display);
 canceled.preview(defaults);
 assert.deepEqual(events.at(-1).layout,normalizeLayout());assert.equal(events.at(-1).persist,false);
 canceled.finish();
 assert.equal(events.at(-1).layout,saved);assert.equal(events.at(-1).persist,false);
 const confirmed=createLayoutEditSession(saved,display);
 confirmed.preview(defaults);confirmed.finish(defaults);
 assert.deepEqual(events.at(-1).layout,normalizeLayout());assert.equal(events.at(-1).persist,true);
});
