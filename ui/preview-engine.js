import {previewExtendedCategory} from "./title-model.js";
// Browser-only prototype engine, never used by the Tauri app.
export class PreviewEngine {
  constructor(now = () => performance.now()/1000) { this.now=now; this.newRun("","",["Finish"]); this.hasRun=false; }
  newRun(game, category, names) { if(!names.length||names.some(n=>!n.trim()))throw Error("Every split needs a name.");this.hasRun=true;this.resetPending=false;this.warnReset??=true;this.simpleSum??=false;this.customVariables={};this.metadata={};this.finishedRuns=0;this.historyPlaytime=0;this.gameIcon=null;this.game=game;this.category=category;this.rows=names.map(name=>({name,target:null,actual:null,best:null}));this.attempts=0;this.phase="NotRunning";this.index=null;this.elapsed=0;this.offset=0;this.method="RealTime";this.comparison="Personal Best";return this.state();}
  closeRun(){if(this.phase!=="NotRunning")throw Error("Reset the current attempt before closing splits.");this.newRun("","",["Finish"]);this.hasRun=false;return this.state();}
  current() { return this.elapsed+(this.phase==="Running"?this.now()-this.started:0); }
  attemptPlaytime(){return this.phase==="NotRunning"?0:Math.max(0,this.current()-this.offset);}
  comparisonTarget(index,method,comparison=this.comparison){
    const gt=method==="GameTime";
    if(comparison==="Best Segments"){
      const bests=this.rows.slice(0,index+1).map(r=>gt?r.gameBest:r.best);
      return bests.every(v=>v!=null)?bests.reduce((sum,v)=>sum+v,0):null;
    }
    return gt?this.rows[index].gameTarget??null:this.rows[index].target;
  }
  compare(name){
    if(!["Personal Best","Best Segments"].includes(name))throw Error("Comparison not found");
    this.comparison=name;
    return this.state();
  }
  state(){
    const i=Math.min(this.rows.length-1,this.index??0),segment=this.rows[i];
    const prev=this.rows.slice(0,i).findLast(r=>r.actual!=null);
    const previousTarget=i===0?0:this.rows[i-1].target;
    const previousGameTarget=i===0?0:this.rows[i-1].gameTarget??null;
    const time=this.current(),target=this.comparisonTarget(i,"RealTime");
    // Same two-color reduction of the core Timer's semantic state.
    const pace=this.phase==="Paused"?"paused":this.phase==="Ended"||this.phase==="Running"&&time>=0?target==null||time<target?"ahead":"behind":"neutral";
    const timerDetails={
      realTime:{time,segmentTime:time-(prev?.actual??0),pace,comparisons:{"Personal Best":segment.target!=null&&previousTarget!=null?segment.target-previousTarget:null,"Best Segments":segment.best}},
      gameTime:{time:null,segmentTime:null,pace:"neutral",comparisons:{"Personal Best":segment.gameTarget!=null&&previousGameTarget!=null?segment.gameTarget-previousGameTarget:null,"Best Segments":segment.gameBest??null}},
      segmentName:segment.name,segmentIndex:i,segmentIconId:null
    };
    return {hasRun:this.hasRun,simpleSum:this.simpleSum,resetPending:this.resetPending,game:this.game,category:this.category,attempts:this.attempts,totalPlaytime:this.historyPlaytime+this.attemptPlaytime(),finishedRuns:this.finishedRuns+(this.phase==="Ended"?1:0),gameIcon:this.gameIcon,metadata:this.metadata,extendedCategories:Array.from({length:8},(_,mask)=>previewExtendedCategory(this.category,this.metadata,mask)),time:this.method==="GameTime"?null:time,timerDetails,customVariables:{...this.customVariables},phase:this.phase,index:this.index,method:this.method,comparison:this.comparison,comparisons:["Personal Best","Best Segments"],rows:this.rows.map((r,index)=>{const data=method=>{const gt=method==="GameTime",target=this.comparisonTarget(index,method,"Personal Best"),prev=index?this.comparisonTarget(index-1,method,"Personal Best"):0,best=gt?r.gameBest??null:r.best;return {actual:gt?null:r.actual,best,comparisons:{"Personal Best":{split:target,segment:target!=null&&prev!=null?target-prev:null},"Best Segments":{split:this.comparisonTarget(index,method,"Best Segments"),segment:best}}};};return {...r,times:{realTime:data("RealTime"),gameTime:data("GameTime")},target:this.comparisonTarget(index,this.method),actual:this.method==="GameTime"?null:r.actual,best:this.method==="GameTime"?r.gameBest??null:r.best};}),path:null};
  }
  segmentTime(index){
    const actual=this.rows[index].actual,prev=this.rows.slice(0,index).findLast(r=>r.actual!=null)?.actual??0;
    return actual==null||prev==null?null:actual-prev;
  }
  hasNewBestTimes(){
    return this.rows.some((r,i)=>{const t=this.segmentTime(i);return t!=null&&(r.best==null||t<r.best);})||
      this.phase==="Ended"&&this.rows.at(-1).actual!=null&&(this.rows.at(-1).target==null||this.rows.at(-1).actual<this.rows.at(-1).target);
  }
  resolveReset(choice){
    if(!this.resetPending)return this.state();
    this.resetPending=false;
    if(choice==="yes")this.commitReset(true);
    else if(choice==="no")this.commitReset(false);
    return this.state();
  }
  commitReset(save){
    if(this.phase==="NotRunning")return;
    if(save){
      this.historyPlaytime+=this.attemptPlaytime();
      this.rows.forEach((r,i)=>{const t=this.segmentTime(i);if(t!=null&&(r.best==null||t<r.best))r.best=t;});
      if(this.phase==="Ended"){this.finishedRuns++;const end=this.rows.at(-1);if(end.target===null||end.actual<end.target)this.rows.forEach(r=>r.target=r.actual);}
    }
    this.rows.forEach(r=>r.actual=null);this.index=null;this.elapsed=this.offset;this.phase="NotRunning";
  }
  action(name) {
    if(this.resetPending)return this.state();
    if(name==="split") {
      if(this.phase==="NotRunning"){this.index=0;this.attempts++;this.elapsed=this.offset;this.started=this.now();this.phase="Running";}
      else if(this.phase==="Running"){this.rows[this.index].actual=this.current();this.index++;if(this.index===this.rows.length){this.elapsed=this.current();this.phase="Ended";}}
    } else if(name==="reset"||name==="discard"){
      if(name==="reset"&&this.warnReset&&this.hasRun&&this.phase!=="NotRunning"&&this.hasNewBestTimes())this.resetPending=true;
      else this.commitReset(name==="reset");
    } else if(name==="pause"){
      if(this.phase==="Running"){this.elapsed=this.current();this.phase="Paused";}else if(this.phase==="Paused"){this.started=this.now();this.phase="Running";}
    } else if(name==="undo"&&this.index>0){if(this.phase==="Ended"){this.started=this.now();this.phase="Running";}this.index--;this.rows[this.index].actual=null;
    } else if(name==="skip"&&this.phase==="Running"&&this.index<this.rows.length-1){this.index++;}
    else if(name==="RealTime"||name==="GameTime"){this.method=name;}
    return this.state();
  }
  edit(game,category,names){
    if(this.phase!=="NotRunning")throw Error("Reset the current attempt first.");
    if(names.length!==this.rows.length||names.some(n=>!n.trim()))throw Error("Invalid split names.");
    const normalized=value=>value.trim().toLowerCase();
    if(normalized(game)!==normalized(this.game)||normalized(category)!==normalized(this.category))this.metadata={...this.metadata,variables:{}};
    this.game=game;this.category=category;this.rows.forEach((r,i)=>r.name=names[i]);return this.state();
  }
}
export function timeParts(t) { if(t==null||!Number.isFinite(t))return ["—",""];const sign=t<0?"−":"";const n=Math.floor(Math.abs(t)*100+1e-6),s=Math.floor(n/100),h=Math.floor(s/3600),m=Math.floor(s%3600/60);return [sign+(h?h+":"+String(m).padStart(2,"0"):m)+":"+String(s%60).padStart(2,"0"),"."+String(n%100).padStart(2,"0")]; }
export function formatTime(t, decimals=true){const [a,b]=timeParts(t);return a+(decimals?b:"");}
export function delta(t){return t==null||!Number.isFinite(t)?"—":(t<0?"−":"+")+formatTime(Math.abs(t));}
export function parseTime(text){if(!text?.trim())return null;const m=text.trim().match(/^(-)?(?:(\d+)\.)?(\d+):(\d+):(\d+(?:\.\d+)?)$/);if(!m)return null;return (m[1]?-1:1)*((Number(m[2]||0)*24+Number(m[3]))*3600+Number(m[4])*60+Number(m[5]));}
