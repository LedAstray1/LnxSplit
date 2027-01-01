import test from "node:test";
import assert from "node:assert/strict";
import {existsSync,readFileSync,readdirSync} from "node:fs";
const read=path=>readFileSync(new URL(path,import.meta.url),"utf8");

test("release scripts build the standalone binary, DEB and RPM independently",()=>{
 const pkg=JSON.parse(read("../package.json"));
 const config=JSON.parse(read("../src-tauri/tauri.conf.json"));
 assert.deepEqual(config.bundle.targets,["deb","rpm"]);
 for(const format of ["deb","rpm"]){
  assert.equal(pkg.scripts["build:"+format],"tauri build --bundles "+format+" --config src-tauri/tauri.asl.conf.json");
 }
 assert.equal(pkg.scripts["build:binary"],"tauri build --no-bundle --config src-tauri/tauri.asl.conf.json");
 assert.equal(pkg.scripts.build,pkg.scripts["build:binary"]);
 assert.equal(pkg.scripts["build:core"],"tauri build --no-bundle");
 assert.equal(pkg.scripts["dev:asl"],"npm run build:asl-host && npm run dev");
 assert.equal(pkg.scripts["build:appimage"],undefined);
 assert.equal(pkg.scripts["build:linux"],undefined);
 assert.equal(existsSync(new URL("../examples",import.meta.url)),false);
 assert.equal(JSON.parse(read("../default-layout.lnxl")).format,"lnxl");
 assert.doesNotMatch(read("../src-tauri/src/main.rs"),/examples\/demo\.lss/);
});

test("each Linux build workflow is manual and collects its own output",()=>{
 const dir=new URL("../.github/workflows/",import.meta.url);
 assert.deepEqual(readdirSync(dir).sort(),["build-binary.yml","build-deb.yml","build-rpm.yml"]);
 for(const format of ["binary","deb","rpm"]){
  const workflow=read("../.github/workflows/build-"+format+".yml");
  assert.match(workflow,/^on:\s*\n\s+workflow_dispatch:/m);
  assert.doesNotMatch(workflow,/^\s+(push|pull_request|schedule):/m);
  assert.match(workflow,/runs-on: ubuntu-22\.04/);
  assert.ok(workflow.includes("run: npm run build:"+format));
  assert.ok(workflow.includes("name: LnxSplit-linux-x86_64-"+format));
  assert.ok(workflow.includes("sha256sum"));
  assert.ok(workflow.includes("cp LICENSE release/"));
  assert.ok(workflow.includes("if-no-files-found: error"));
  assert.ok(workflow.includes("actions/setup-dotnet@"));
  assert.ok(workflow.includes("build-asl-host.mjs --verify"));
  assert.ok(workflow.includes(format==="binary" ? "test -x src-tauri/target/release/lnxsplit" : "bundle/"+format));
  assert.doesNotMatch(workflow,/appimage|libfuse/i);
 }
});

test("the ASL host is a self-contained package resource",()=>{
 const overlay=JSON.parse(read("../src-tauri/tauri.asl.conf.json"));
 assert.equal(overlay.build.beforeBuildCommand,"npm run build:asl-host");
 assert.deepEqual(overlay.bundle.resources,{"target/asl-host/":"asl-host/"});
 const publisher=read("../scripts/build-asl-host.mjs");
 assert.match(publisher,/"--self-contained", "true"/);
 const binary=read("../.github/workflows/build-binary.yml");
 assert.match(binary,/tar .*lnxsplit asl-host LICENSE/);
 const launcher=read("../src-tauri/src/autosplitter/asl/host.rs");
 assert.match(launcher,/Command::new\(path\)/);
 assert.doesNotMatch(launcher,/ureq|sdk_command/);
});

test("MIT license is declared in manifests and README",()=>{
 const pkg=JSON.parse(read("../package.json"));
 const config=JSON.parse(read("../src-tauri/tauri.conf.json"));
 assert.equal(pkg.license,"MIT");
 assert.equal(config.bundle.license,"MIT");
 assert.equal(config.bundle.licenseFile,"../LICENSE");
 assert.match(read("../src-tauri/Cargo.toml"),/^license = "MIT"$/m);
 assert.match(read("../LICENSE"),/^MIT License\n/);
 assert.match(read("../LICENSE"),/Permission is hereby granted/);
 assert.match(read("../README.md"),/\[MIT License\]\(LICENSE\)/);
});

test("AppImage cannot attempt persistent file capability authorization",()=>{
 const source=read("../src-tauri/src/memory_access.rs");
 assert.match(source,/fn appimage_session\(\)->bool/);
 assert.match(source,/if appimage_session\(\)\{return Err\(APPIMAGE_LIMITATION.into\(\)\);\}/);
 assert.match(source,/if appimage_session\(\)\{\s*check.set_sensitive\(false\)/);
});
