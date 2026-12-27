import test from "node:test";
import assert from "node:assert/strict";
import {currentComparison,currentComparisonSchema,currentComparisonSettings,currentComparisonHeight,legacyCurrentComparisonFromValues} from "../ui/current-comparison-model.js";
import {normalizeLayout,componentLabel,COMPONENT_GROUPS,visibleComponents} from "../ui/layout-model.js";
import {PreviewEngine} from "../ui/preview-engine.js";
import {fieldEnabled,fieldVisible} from "../ui/timer-model.js";
import {layoutSettingsTabs,createLayoutEditSession} from "../ui/layout-edit-session.js";
import {runLayoutHeight} from "../ui/window-model.js";

test("Current Comparison follows the engine's current selection, including custom comparisons",()=>{
 const e=new PreviewEngine(()=>0);
 e.newRun("Game","Category",["A","B"]);
 assert.deepEqual(currentComparison(e.state()),{label:"Comparing Against",text:"Personal Best"});
 e.compare("Best Segments");
 assert.equal(currentComparison(e.state()).text,"Best Segments");
 assert.equal(currentComparison({...e.state(),comparison:"Custom goal"}).text,"Custom goal");
 assert.equal(currentComparison({}).text,"—");
});
test("background controls and independent color overrides respect their dependencies",()=>{
 const fields=currentComparisonSchema({base:"#123456",text:"#abcdef"}).flatMap(g=>g.fields),by=k=>fields.find(f=>f.key===k);
 const cfg=raw=>currentComparisonSettings(raw,{base:"#123456",text:"#abcdef"});
 assert.deepEqual(fields.filter(f=>f.inlineGroup).map(f=>f.key),["backgroundColor","backgroundColor2","backgroundMode"]);
 assert.equal(fieldVisible(by("backgroundColor"),cfg()),false);
 assert.equal(fieldVisible(by("backgroundColor2"),cfg({backgroundMode:"plain"})),false);
 assert.equal(fieldVisible(by("backgroundColor2"),cfg({backgroundMode:"vertical"})),true);
 assert.equal(fieldEnabled(by("labelColor"),cfg()),false);
 assert.equal(fieldEnabled(by("labelColor"),cfg({overrideLabelColor:true})),true);
 assert.equal(fieldEnabled(by("comparisonColor"),cfg({overrideLabelColor:true})),false);
 assert.equal(cfg().labelColor,"#abcdef");
 assert.equal(cfg({comparisonColor:"invalid"}).comparisonColor,"#abcdef");
});
test("both labels use the Layout text font and two rows update window height",()=>{
 const layout=normalizeLayout({useSystemFonts:true,textSystemSize:24,timesSystemSize:30});
 assert.equal(currentComparisonHeight(currentComparisonSettings({}),layout),44);
 assert.equal(currentComparisonHeight(currentComparisonSettings({twoRows:true}),layout),79);
 assert.equal(currentComparisonHeight(currentComparisonSettings({}),normalizeLayout({useSystemFonts:true,textSystemSize:24,timesSystemSize:10})),44);
 assert.equal(runLayoutHeight([{kind:"timer",height:72},{kind:"currentComparison",height:79}]),151);
});
test("component is optional, repeatable, independently configurable and transactional",()=>{
 assert.equal(normalizeLayout().components.some(c=>c.kind==="currentComparison"),false);
 const layout=normalizeLayout({components:[{kind:"currentComparison",settings:{twoRows:true}},{kind:"currentComparison",settings:{overrideComparisonColor:true,comparisonColor:"#abcdef"}}]});
 assert.deepEqual(normalizeLayout(JSON.parse(JSON.stringify(layout))),layout);
 assert.equal(layout.components[0].settings.overrideComparisonColor,false);
 assert.equal(layout.components[1].settings.twoRows,false);
 assert.equal(componentLabel(layout.components[0]),"Current Comparison");
 assert.ok(COMPONENT_GROUPS.find(([name])=>name==="Information")[1].includes("currentComparison"));
 assert.equal(layoutSettingsTabs(layout.components)[1].label,"Current Comparison");
 assert.equal(visibleComponents(layout,false)[0].kind,"timer");
 let displayed;const edit=createLayoutEditSession(layout,(l,persist)=>{displayed={l,persist};});
 edit.preview([{kind:"currentComparison",settings:{twoRows:false}}]);
 assert.equal(displayed.l.components[0].settings.twoRows,false);
 assert.equal(displayed.persist,false);
 edit.finish();assert.equal(displayed.l,layout);
});
test("recognize legacy DLL and load colors, layout and override flags",()=>{
 const l=normalizeLayout({components:[{kind:"unsupported",legacyPath:"Components\\LiveSplit.CurrentComparison.dll"}]});
 assert.equal(l.components[0].kind,"currentComparison");
 assert.deepEqual(legacyCurrentComparisonFromValues({BackgroundGradient:"Horizontal",BackgroundColor:"FF123456",BackgroundColor2:"80000000",Display2Rows:"True",OverrideLabelColor:"True",LabelColor:"FFEEEEEE",OverrideComparisonColor:"True",ComparisonColor:"FF00FF00"}),{
  backgroundMode:"horizontal",backgroundColor:"#123456FF",backgroundColor2:"#00000080",twoRows:true,overrideLabelColor:true,labelColor:"#EEEEEEFF",overrideComparisonColor:true,comparisonColor:"#00FF00FF"
 });
});
