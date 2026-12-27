import test from "node:test";
import assert from "node:assert/strict";
import {existsSync,readFileSync} from "node:fs";
const read=path=>readFileSync(new URL(path,import.meta.url),"utf8");

test("release scripts target all three Linux package formats and retain the single standard layout",()=>{
 const pkg=JSON.parse(read("../package.json"));
 const config=JSON.parse(read("../src-tauri/tauri.conf.json"));
 for(const format of ["appimage","deb","rpm"]){
  assert.ok(config.bundle.targets.includes(format));
  assert.equal(pkg.scripts["build:"+format],"tauri build --bundles "+format);
 }
 assert.equal(pkg.scripts["build:linux"],"tauri build --bundles appimage,deb,rpm");
 assert.equal(existsSync(new URL("../examples",import.meta.url)),false);
 assert.equal(JSON.parse(read("../default-layout.lnxl")).format,"lnxl");
 assert.doesNotMatch(read("../src-tauri/src/main.rs"),/examples\/demo\.lss/);
});

test("Linux package workflow runs manually and collects all three bundles",()=>{
 const workflow=read("../.github/workflows/build-linux.yml");
 assert.match(workflow,/^on:\s*\n\s+workflow_dispatch:/m);
 assert.doesNotMatch(workflow,/^\s+(push|pull_request|schedule):/m);
 assert.match(workflow,/runs-on: ubuntu-22\.04/);
 assert.match(workflow,/npm run build:linux/);
 assert.match(workflow,/for ext in AppImage deb rpm/);
 assert.match(workflow,/sha256sum/);
});

test("AppImage cannot attempt persistent file capability authorization",()=>{
 const source=read("../src-tauri/src/memory_access.rs");
 assert.match(source,/fn appimage_session\(\)->bool/);
 assert.match(source,/if appimage_session\(\)\{return Err\(APPIMAGE_LIMITATION.into\(\)\);\}/);
 assert.match(source,/if appimage_session\(\)\{\s*check.set_sensitive\(false\)/);
});
