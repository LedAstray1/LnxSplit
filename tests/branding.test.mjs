import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=path=>readFileSync(new URL(path,import.meta.url));

test("application and binary use LnxSplit branding without changing the persisted app identity",()=>{
 const config=JSON.parse(read("../src-tauri/tauri.conf.json"));
 const pkg=JSON.parse(read("../package.json"));
 assert.equal(config.productName,"LnxSplit");
 assert.equal(config.app.windows[0].title,"LnxSplit");
 assert.equal(config.identifier,"io.github.livesplitlinux.timer");
 assert.equal(pkg.name,"lnxsplit");
 assert.match(read("../src-tauri/Cargo.toml").toString(),/^name = "lnxsplit"$/m);
 assert.match(read("../ui/index.html").toString(),/<title>LnxSplit<\/title>/);
});

test("the bundled window and package icons are valid square RGBA PNGs and the SVG is preserved",()=>{
 const config=JSON.parse(read("../src-tauri/tauri.conf.json"));
 const icons=Object.entries({"icons/32x32.png":32,"icons/128x128.png":128,"icons/128x128@2x.png":256,"icons/icon.png":512});
 for(const [file,size] of icons){
  assert.ok(config.bundle.icon.includes(file));
  const png=read("../src-tauri/"+file);
  assert.equal(png.subarray(0,8).toString("hex"),"89504e470d0a1a0a");
  assert.equal(png.readUInt32BE(16),size);assert.equal(png.readUInt32BE(20),size);
  assert.equal(png[25],6); // RGBA
 }
 assert.deepEqual(read("../src-tauri/icons/icon.svg"),read("../ui/icon.svg"));
});
