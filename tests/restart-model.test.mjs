import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const read=path=>readFileSync(new URL(path,import.meta.url),"utf8");

test("development launcher uses embedded frontend assets, not a transient HTTP server",()=>{
 const pkg=JSON.parse(read("../package.json"));
 const config=JSON.parse(read("../src-tauri/tauri.conf.json"));
 assert.match(pkg.scripts.dev,/\btauri dev\b.*--no-dev-server\b/);
 assert.equal(config.build.devUrl,undefined);
 assert.equal(config.build.frontendDist,"../ui");
});

test("memory permission restart never automatically relaunches a dev-server-backed process",()=>{
 const source=read("../src-tauri/src/memory_access.rs");
 assert.match(source,/let dev_server=app\.config\(\)\.build\.dev_url\.is_some\(\)/);
 assert.match(source,/if dev_server\{"Close LnxSplit"\}else\{"Restart now"\}/);
 assert.match(source,/if dev_server\{app\.exit\(0\);\}else\{app\.request_restart\(\);\}/);
});
