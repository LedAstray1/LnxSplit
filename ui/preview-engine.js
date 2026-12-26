// Browser-only prototype engine, never used by the Tauri app.
export class PreviewEngine {
  constructor(now = () => performance.now()/1000) { this.now=now; this.newRun("","",["Finish"]); this.hasRun=false; }
  newRun(game, category, names) { if(!names.length||names.some(n=>!n.trim()))throw Error("Every split needs a name.");this.hasRun=true;this.game=game;this.category=category;this.rows=names.map(name=>({name,target:null,actual:null,best:null}));this.attempts=0;this.phase="NotRunning";this.index=null;this.elapsed=0;this.offset=0;this.method="RealTime";this.comparison="Personal Best";return this.state();}
  current() { return this.elapsed+(this.phase==="Running"?this.now()-this.started:0); }
  state(){ return {hasRun:this.hasRun,game:this.game,category:this.category,attempts:this.attempts,time:this.method==="GameTime"?null:this.current(),phase:this.phase,index:this.index,method:this.method,comparison:this.comparison,comparisons:["Personal Best"],rows:this.rows.map(r=>({...r,target:this.method==="GameTime"?r.gameTarget??null:r.target,actual:this.method==="GameTime"?null:r.actual,best:this.method==="GameTime"?null:r.best})),path:null}; }
  action(name) {
    if(name==="split") {
      if(this.phase==="NotRunning"){this.index=0;this.attempts++;this.elapsed=this.offset;this.started=this.now();this.phase="Running";}
      else if(this.phase==="Running"){this.rows[this.index].actual=this.current();this.index++;if(this.index===this.rows.length){this.elapsed=this.current();this.phase="Ended";}}
    } else if(name==="reset"||name==="discard"){
      if(name==="reset"&&this.phase==="Ended"){const end=this.rows.at(-1);if(end.target===null||end.actual<end.target){this.rows.forEach(r=>r.target=r.actual);}}
      this.rows.forEach(r=>r.actual=null);this.index=null;this.elapsed=this.offset;this.phase="NotRunning";
    } else if(name==="pause"){
      if(this.phase==="Running"){this.elapsed=this.current();this.phase="Paused";}else if(this.phase==="Paused"){this.started=this.now();this.phase="Running";}
    } else if(name==="undo"&&this.index>0){if(this.phase==="Ended"){this.started=this.now();this.phase="Running";}this.index--;this.rows[this.index].actual=null;
    } else if(name==="skip"&&this.phase==="Running"&&this.index<this.rows.length-1){this.index++;}
    else if(name==="RealTime"||name==="GameTime"){this.method=name;}
    return this.state();
  }
  edit(game,category,names){if(this.phase!=="NotRunning")throw Error("Reset the current attempt first.");if(names.length!==this.rows.length||names.some(n=>!n.trim()))throw Error("Invalid split names.");this.game=game;this.category=category;this.rows.forEach((r,i)=>r.name=names[i]);return this.state();}
}
export function timeParts(t) { if(t==null||!Number.isFinite(t))return ["—",""];const sign=t<0?"−":"";const n=Math.floor(Math.abs(t)*100+1e-6),s=Math.floor(n/100),h=Math.floor(s/3600),m=Math.floor(s%3600/60);return [sign+(h?h+":"+String(m).padStart(2,"0"):m)+":"+String(s%60).padStart(2,"0"),"."+String(n%100).padStart(2,"0")]; }
export function formatTime(t, decimals=true){const [a,b]=timeParts(t);return a+(decimals?b:"");}
export function delta(t){return t==null||!Number.isFinite(t)?"—":(t<0?"−":"+")+formatTime(Math.abs(t));}
export function parseTime(text){if(!text?.trim())return null;const m=text.trim().match(/^(-)?(?:(\d+)\.)?(\d+):(\d+):(\d+(?:\.\d+)?)$/);if(!m)return null;return (m[1]?-1:1)*((Number(m[2]||0)*24+Number(m[3]))*3600+Number(m[4])*60+Number(m[5]));}
