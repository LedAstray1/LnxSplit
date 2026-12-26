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
