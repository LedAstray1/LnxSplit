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
export function splitCapacity(c,availableHeight) {
  return Math.max(1,Math.min(c.total,Math.floor((availableHeight-splitAreaOverhead(c)+0.01)/c.height)));
}
export function runLayoutHeight(components) {
  return Math.ceil(components.reduce((sum,c)=>sum+((c.kind==="splits"||c.kind==="subsplits")?splitAreaHeight(c.settings):c.height),0));
}
