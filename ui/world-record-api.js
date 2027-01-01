// Public Speedrun.com v1 API. The desktop uses a bounded native HTTP request;
// the browser preview uses the same resolver and cache with ordinary fetch.
const norm=x=>String(x??"").trim().toLowerCase();
const id=x=>typeof x==="string"&&/^[a-z0-9]+$/i.test(x);
const named=(rows,name,getName=row=>row.name)=>rows.find(row=>id(row.id)&&(norm(getName(row))===norm(name)||norm(row.id)===norm(name)));
const asList=x=>Array.isArray(x)?x:[];
const choices=(rows,name)=>named(asList(rows),name);
export function worldRecordQuery(view,c){
 if(!view?.hasRun||!view.game?.trim()||!view.category?.trim())return null;
 const meta=view.metadata??{};
 return {game:view.game.trim(),category:view.category.trim(),region:c.filterRegion?meta.region?.trim()||"":"",
  platform:c.filterPlatform?meta.platform?.trim()||"":"",filterVariables:!!c.filterVariables,filterSubcategories:!!c.filterSubcategories,
  variables:c.filterVariables||c.filterSubcategories?Object.fromEntries(Object.entries(meta.variables??{}).filter(([k,v])=>k.trim()&&typeof v==="string"&&v.trim()).sort(([a],[b])=>a.localeCompare(b))):{},timing:c.timing??"default"};
}
export function leaderboardFilters(query,game,variables){
 const params={top:"1",embed:"players"};
 const method=query.timing==="default"?"":query.timing;
 if(method)params.timing=method;
 for(const key of ["region","platform"]){
  if(!query[key])continue;
  const row=choices(game[key+"s"]?.data,query[key]);
  if(!row)return null; // Never silently broaden a selected filter.
  params[key]=row.id;
 }
 for(const v of asList(variables)){
  if(!id(v.id)||!["global","full-game",undefined].includes(v.scope?.type))continue;
  if(v["is-subcategory"]?!query.filterSubcategories:!query.filterVariables)continue;
  const entry=Object.entries(query.variables).find(([name])=>norm(name)===norm(v.name)||norm(name)===norm(v.id));
  if(!entry)continue; // No selection recorded in the splits.
  const value=Object.entries(v.values?.values??{}).find(([key,item])=>id(key)&&(norm(key)===norm(entry[1])||norm(item.label)===norm(entry[1])));
  if(!value)return null;
  params["var-"+v.id]=value[0];
 }
 return params;
}
// Embedded players are a flat list for the whole leaderboard. Resolve only
// participants of the selected run, preserving their order (including guests).
export function recordAuthors(board,run){
 const players=new Map(asList(board?.players?.data).filter(p=>id(p.id)).map(p=>[p.id,p]));
 return asList(run?.players).map(p=>{
  const name=p.rel==="guest"?p.name:p.names?.international??players.get(p.id)?.names?.international??p.name;
  return typeof name==="string"&&name.trim()?name.trim():"Unknown player";
 });
}
export function recordFromLeaderboard(board,ruleset,requestedTiming){
 const method=board?.timing|| (requestedTiming==="default"?ruleset?.["default-time"]:requestedTiming);
 const key=["realtime","realtime_noloads","ingame"].includes(method)?method:"primary";
 const entry=asList(board?.runs).find(x=>x.place===1);
 const seconds=entry?.run?.times?.[key+"_t"];
 if(typeof seconds!=="number"||!Number.isFinite(seconds)||seconds<=0)return null;
 return {seconds,milliseconds:ruleset?.["show-milliseconds"]===true,authors:recordAuthors(board,entry.run)};
}
async function findCategory(gameName,categoryName,get){
 // Exact names (or IDs) only; returning a record for a similar game is worse
 // than returning no record. Search by name first, as in the splits editor.
 const games=asList(await get("games",{name:gameName,max:"100"}));
 const game=named(games,gameName,g=>g.names?.international)||games.find(g=>id(g.id)&&(norm(g.abbreviation)===norm(gameName)||norm(g.names?.japanese)===norm(gameName)));
 if(!game)return null;
 const categories=asList(await get("games/"+game.id+"/categories",{max:"200"}));
 const category=named(categories.filter(c=>c.type==="per-game"),categoryName);
 return category?{game,category}:null;
}

export async function fetchWorldRecord(query,get){
 const match=await findCategory(query.game,query.category,get);
 if(!match)return null;
 const {game:gameMatch,category}=match,gid=gameMatch.id;
 const embeds=[query.platform?"platforms":"",query.region?"regions":""].filter(Boolean).join(",");
 const game=embeds?await get("games/"+gid,{embed:embeds}):gameMatch;
 const variables=Object.keys(query.variables).length&&(query.filterVariables||query.filterSubcategories)?await get("categories/"+category.id+"/variables",{max:"200"}):[];
 const params=leaderboardFilters(query,game,variables);
 if(!params)return null;
 const board=await get("leaderboards/"+gid+"/category/"+category.id,params);
 return recordFromLeaderboard(board,game.ruleset,query.timing);
}
// Deduplicate catalog and leaderboard requests. Geometry / color changes
// never trigger HTTP. Each key keeps its own result so a late response for
// any previous run/filter cannot replace the current record.
export function createWorldRecordCache(get,{now=Date.now,delay=250}={}){
 const records=new Map(),requests=new Map(),categoryVariables=new Map();
 const trim=map=>{while(map.size>64)map.delete(map.keys().next().value);};
 function cachedGet(path,params){
  const key=JSON.stringify([path,params]),old=requests.get(key);
  if(old&&old.until>now())return old.promise;
  const item={until:Infinity,promise:null};
  item.promise=Promise.resolve().then(()=>get(path,params)).then(data=>{item.until=now()+(path.startsWith("leaderboards/")?300000:3600000);return data;},e=>{if(requests.get(key)===item)requests.delete(key);throw e;});
  requests.set(key,item);trim(requests);return item.promise;
 }
 return {
  lookupCategoryVariables(game,category){
   if(!game?.trim()||!category?.trim())return null;
   const key=JSON.stringify([norm(game),norm(category)]),old=categoryVariables.get(key);
   if(old&&old.until>now())return old.scope;
   const item={until:Infinity,scope:old?.scope??null};
   categoryVariables.set(key,item);trim(categoryVariables);
   const load=async()=>{
    const match=await findCategory(game.trim(),category.trim(),cachedGet);
    if(!match)return null;
    const categoryId=match.category.id;
    return {categoryId,variables:asList(await cachedGet("categories/"+categoryId+"/variables",{max:"200"}))};
   };
   load().then(scope=>{item.scope=scope;item.until=now()+3600000;},()=>{item.until=now()+60000;});
   return item.scope;
  },
  lookup(query){
   if(!query)return null;
   const key=JSON.stringify(query),old=records.get(key);
   if(old&&old.until>now())return old.record;
   const item={until:Infinity,record:old?.record??null};
   records.set(key,item);trim(records);
   const start=()=>fetchWorldRecord(query,cachedGet).then(result=>{item.record=result;item.until=now()+300000;},()=>{item.until=now()+60000;});
   if(delay>0)setTimeout(start,delay);else start();
   return item.record;
  }
 };
}
export async function browserSpeedrunGet(path,params){
 const url=new URL("https://www.speedrun.com/api/v1/"+path);
 for(const [k,v] of Object.entries(params))url.searchParams.set(k,v);
 const response=await fetch(url,{signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw Error("Speedrun.com: "+response.status);
 const body=await response.json();
 if(!Object.hasOwn(body,"data"))throw Error("Invalid leaderboard response");
 return body.data;
}
