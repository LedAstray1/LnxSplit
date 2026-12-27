// Layout helpers shared by the UI and regression tests.
export const COMPACT_SIZE = { width:256, height:56 };
export const RUN_SIZE = { width:320, height:420 };
export function splitRows(rows) {
  return { scrollable:rows.slice(0,-1), pinned:rows.at(-1)??null };
}
export function compactParts(parts) {
  let [main, fraction]=parts;
  main=main.replace(/^(−?)0:0?/, "$1");
  return [main, fraction];
}
export function componentsFor(settings, hasRun) {
  return {title:hasRun&&settings.title,splits:hasRun&&settings.splits,timer:!hasRun||settings.timer,previous:hasRun&&settings.previous,sum:hasRun&&settings.sum};
}


// The requested slot count is independent of how many splits a run contains.
// A header and a pinned-final separator are outside the row boxes.
export function splitAreaOverhead(c) {
  return (c.columnLabels?22:0)+(c.alwaysLast&&c.lockLast&&c.lastSeparator&&c.total>1?1:0);
}
export function splitAreaHeight(c) {
  return c.total*c.height+splitAreaOverhead(c);
}
export function splitCapacity(c,availableHeight,scale=1) {
  // Tolerance is one physical CSS pixel, not one scaled logical row.
  return Math.max(1,Math.min(c.total,Math.floor((availableHeight+1-splitAreaOverhead(c)*scale)/(c.height*scale))));
}
export function scaledPixels(logical,scale=1){return logical*scale;}
export function scaledPx(logical,scale=1){return scaledPixels(logical,scale)+"px";}
export function runLayoutHeight(components) {
  return Math.ceil(components.reduce((sum,c)=>sum+((c.kind==="splits"||c.kind==="subsplits")?splitAreaHeight(c.settings):c.height),0));
}

// Size belongs to the layout, not to the compact empty timer. Height is a
// scale of the natural component stack, so changing Total Splits still
// changes the window height and does not silently drop any of its rows.
export const SIZE_LIMITS=Object.freeze({minWidth:220,minHeight:44,maxWidth:32767,maxHeight:32767});
export function layoutGeometry(raw={}){
 const width=raw?.layoutWidth,scale=raw?.layoutScale;
 return {layoutWidth:Number.isFinite(width)?Math.round(Math.max(SIZE_LIMITS.minWidth,Math.min(SIZE_LIMITS.maxWidth,width))):null,
         layoutScale:Number.isFinite(scale)&&scale>0?Math.max(.001,Math.min(1024,scale)):1};
}
export function scaledLayoutHeight(natural,scale=1,screenHeight=0){
 const cap=Number.isFinite(screenHeight)&&screenHeight>=44?Math.min(32767,Math.floor(screenHeight)):32767;
 return Math.max(44,Math.min(cap,Math.round(natural*scale)));
}
export function sizeWithAspect(width,height,ratio,axis,limits=SIZE_LIMITS){
 const bound=(v,min,max)=>Math.max(min,Math.min(max,Math.round(v)));
 width=bound(width,limits.minWidth,limits.maxWidth);height=bound(height,limits.minHeight,limits.maxHeight);
 if(!(ratio>0&&Number.isFinite(ratio)))return {width,height};
 if(axis==="width"){
  width=bound(width,Math.max(limits.minWidth,Math.ceil(limits.minHeight*ratio)),Math.min(limits.maxWidth,Math.floor(limits.maxHeight*ratio)));
  height=bound(width/ratio,limits.minHeight,limits.maxHeight);
 }else{
  height=bound(height,Math.max(limits.minHeight,Math.ceil(limits.minWidth/ratio)),Math.min(limits.maxHeight,Math.floor(limits.maxWidth/ratio)));
  width=bound(height*ratio,limits.minWidth,limits.maxWidth);
 }
 return {width,height};
}
