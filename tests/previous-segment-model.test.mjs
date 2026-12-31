import test from "node:test";
import assert from "node:assert/strict";
import {previousSegment,previousSegmentSettings,previousSegmentSchema,previousSegmentHeight,legacyPreviousSegmentFromValues} from "../ui/previous-segment-model.js";
import {segmentComparisonText,fieldEnabled,fieldVisible} from "../ui/timer-model.js";
import {deltaComponent,deltaSettings} from "../ui/delta-model.js";
import {possibleTimeSave,possibleTimeSaveSettings} from "../ui/possible-time-save-model.js";
import {PreviewEngine} from "../ui/preview-engine.js";
import {normalizeLayout,componentLabel} from "../ui/layout-model.js";
import {createLayoutEditSession} from "../ui/layout-edit-session.js";
test("idle metrics and detailed timer comparison values are empty before start and after reset",()=>{
 const e=new PreviewEngine(()=>0);e.newRun("Game","Category",["A"]);Object.assign(e.rows[0],{target:30,best:20});
 const idle=()=>{
  const v=e.state();assert.equal(previousSegment(v,previousSegmentSettings()).text,"");
  assert.equal(deltaComponent(v,deltaSettings()).text,"");
  assert.equal(possibleTimeSave(v,possibleTimeSaveSettings()).text,"");
  assert.equal(segmentComparisonText(30,v.phase,"2"),"");
 };
 idle();e.action("split");
 assert.equal(segmentComparisonText(30,e.state().phase,"2"),"30.00");
 assert.equal(possibleTimeSave(e.state(),possibleTimeSaveSettings()).text,"10.00");
 e.action("discard");idle();
});
test("previous segment measures interval gains, optional possible save, and live losses",()=>{
 let now=0;const e=new PreviewEngine(()=>now);e.newRun("Game","Category",["A","B","C"]);
 [20,45,70].forEach((target,i)=>Object.assign(e.rows[i],{target,best:[18,21,23][i]}));
 const c=previousSegmentSettings({showPossibleTimeSave:true,possibleTimeSaveAccuracy:"2"});
 const get=()=>previousSegment(e.state(),c);
 e.action("split");now=18;e.action("split");
 assert.equal(get().text,"−2.0 / 2.00");assert.equal(get().gold,true);
 now=44;assert.equal(get().label,"Live Segment");assert.equal(get().text,"+1.0 / 4.00");assert.equal(get().gold,false);
 e.action("split");assert.equal(get().label,"Previous Segment");assert.equal(get().text,"+1.0 / 4.00");
 now=67;e.action("split");assert.equal(get().text,"−2.0 / 2.00");
});
test("previous segment follows selected method, handles skipped intervals and missing data",()=>{
 const row=(actual,target,best)=>({times:{gameTime:{actual,best,comparisons:{PB:{split:target},Custom:{split:target+2}}}}});
 const v={phase:"Ended",method:"GameTime",comparison:"PB",rows:[row(20,22,18),row(null,40,16),row(55,60,20)]};
 const c=previousSegmentSettings({showPossibleTimeSave:true});
 const result=previousSegment(v,c);
 assert.equal(result.value,-3);assert.equal(result.save,2);assert.equal(result.gold,false);
 assert.equal(previousSegment(v,previousSegmentSettings({comparison:"Missing"})).text,"—");
 assert.equal(previousSegment(v,previousSegmentSettings({comparison:"Custom"})).value,-3);
});
test("previous segment settings import and preview independently",()=>{
 const fields=previousSegmentSchema(["Custom"]).flatMap(g=>g.fields),get=k=>fields.find(f=>f.key===k);
 assert.ok(get("comparison").options.some(([k])=>k==="Custom"));
 assert.equal(fieldVisible(get("backgroundColor2"),previousSegmentSettings({backgroundMode:"vertical"})),true);
 assert.equal(fieldEnabled(get("possibleTimeSaveAccuracy"),previousSegmentSettings()),false);
 assert.equal(fieldEnabled(get("possibleTimeSaveAccuracy"),previousSegmentSettings({showPossibleTimeSave:true})),true);
 assert.equal(previousSegmentHeight(previousSegmentSettings({twoRows:true})),48);
 const l=normalizeLayout({components:[{kind:"previous"},{kind:"previous",settings:{twoRows:true,comparison:"Custom"}}]});
 assert.equal(componentLabel(l.components[0]),"Previous Segment");assert.equal(l.components[0].settings.twoRows,false);
 assert.deepEqual(normalizeLayout(JSON.parse(JSON.stringify(l))),l);
 let displayed;const edit=createLayoutEditSession(l,(layout,persist)=>{displayed={layout,persist};});
 edit.preview([{kind:"previous",settings:{showPossibleTimeSave:true}}]);
 assert.equal(displayed.layout.components[0].settings.showPossibleTimeSave,true);edit.finish();assert.equal(displayed.layout,l);
 assert.deepEqual(legacyPreviousSegmentFromValues({BackgroundGradient:"Vertical",BackgroundColor:"FF112233",Comparison:"Current Comparison",Display2Rows:"True",OverrideTextColor:"True",TextColor:"FFFFFFFF",DropDecimals:"True",DeltaAccuracy:"Tenths",ShowPossibleTimeSave:"True",PossibleTimeSaveAccuracy:"Hundredths"}),{
  backgroundMode:"vertical",backgroundColor:"#112233FF",comparison:"current",twoRows:true,overrideTextColor:true,textColor:"#FFFFFFFF",dropDecimals:true,deltaAccuracy:"1",showPossibleTimeSave:true,possibleTimeSaveAccuracy:"2"
 });
});

test("Previous Segment reserves full line height for larger system fonts",()=>{
 const layout={useSystemFonts:true,textSystemSize:27,timesSystemSize:18};
 const settings=previousSegmentSettings({},layout);
 assert.equal(previousSegmentHeight(settings,layout),53);
 assert.equal(previousSegmentHeight({...settings,twoRows:true},layout),83);
});
