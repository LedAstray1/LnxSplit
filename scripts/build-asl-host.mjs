import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const tauri = fileURLToPath(new URL("../src-tauri/", import.meta.url));
const project = join(tauri, "asl-host");
const target = join(tauri, "target");
const output = join(target, "asl-host");

function run(executable, args, options = {}) {
  const result = spawnSync(executable, args, options);
  if (executable === "dotnet" && result.error?.code === "ENOENT") {
    throw new Error("Install the .NET 10 SDK on the build machine to publish the ASL host.");
  }
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(result.stderr?.trim() || `${executable} exited with status ${result.status}`);
  }
  return result.stdout;
}

function verifyHost(executable) {
  const script = `state("smoke") { float wipe : 0; double clock : 8; }
    startup {
      var flags = new Dictionary<string, bool> { { "ready", true } };
      Func<bool> enabled = () => flags["ready"];
      settings.Add("smoke", enabled());
      vars.ticks = 0;
    }
    init {
      var module = game.MainModule;
      var scanner = new SignatureScanner(game, module.BaseAddress, 5);
      var signature = new SigScanTarget(1, "AA ?? CC");
      vars.ready = module.ModuleName == "smoke" && module.FileName == "/smoke"
        && module.BaseAddress.ToInt64() == 0x123456789L && module.ModuleMemorySize == 0x2000
        && scanner.Scan(signature) == module.BaseAddress + 3;
    }
    update {
      if (!float.IsNaN(current.wipe) || !float.IsNegativeInfinity(old.wipe)
          || !double.IsPositiveInfinity(current.clock) || old.clock != 12.25)
        throw new InvalidOperationException("Incorrect floating-point state");
      current.counter = ++vars.ticks;
    }
    start { return vars.ready && old.counter == 1 && current.counter == 2; }`;
  const state = {
    state: 0, old: { wipe: "-Infinity", clock: 12.25 }, current: { wipe: "NaN", clock: "Infinity" },
    timer: {
      phase: "NotRunning", index: -1, timingMethod: "RealTime",
      realTime: null, gameTime: null, loadingTimes: 0,
      gameTimeInitialized: false, gameTimePaused: false,
    },
  };
  const requests = [
    { command: "load", source: script, settings: {} },
    {
      command: "init", ...state, pid: process.pid, pointerSize: 8,
      modules: [{ name: "smoke", fileName: "/smoke", baseAddress: 0x123456789, memorySize: 0x2000 }],
    },
    { data: Buffer.from([0, 0, 0xaa, 0x10, 0xcc]).toString("base64") },
    { command: "tick", ...state },
    { command: "tick", ...state },
    { command: "shutdown" },
  ].map(request => JSON.stringify(request)).join("\n") + "\n";
  const response = run(executable, [], {
    cwd: dirname(executable),
    encoding: "utf8",
    timeout: 30_000,
    input: requests,
    env: {
      ...process.env,
      DOTNET_ROOT: "/missing-dotnet-runtime",
      DOTNET_ROOT_X64: "/missing-dotnet-runtime",
      DOTNET_ROOT_ARM64: "/missing-dotnet-runtime",
    },
  });
  const [loaded, scan, initialized, firstTick, tick, closed] = response.trim().split("\n").map(line => JSON.parse(line));
  if (loaded?.error || loaded?.states?.[0]?.process !== "smoke" ||
      loaded?.settings?.[0]?.key !== "smoke" || loaded.settings[0].value !== true ||
      scan?.read?.address !== 0x123456789 || scan.read.size !== 5 ||
      !initialized || initialized.error ||
      firstTick?.error || firstTick?.commands?.length !== 0 ||
      tick?.error || tick?.commands?.[0]?.name !== "start" ||
      !closed || closed.error) {
    throw new Error(`ASL host smoke test failed: ${response}`);
  }
}

function publish() {
  const arch = process.env.TAURI_ENV_ARCH || process.arch;
  const rid = { x64: "linux-x64", x86_64: "linux-x64", arm64: "linux-arm64", aarch64: "linux-arm64" }[arch];
  if (process.platform !== "linux" || !rid) throw new Error(`Unsupported ASL host build target: ${process.platform}/${arch}`);

  const sdk = run("dotnet", ["--version"], { cwd: project, encoding: "utf8" }).trim();
  if (!sdk.startsWith("10.")) throw new Error("Building LnxSplit releases requires the .NET 10 SDK.");
  const sdkList = run("dotnet", ["--list-sdks"], { cwd: project, encoding: "utf8" });
  const sdkDirectory = sdkList.split("\n").find(line => line.startsWith(`${sdk} [`))?.match(/\[(.*)\]/)?.[1];
  if (!sdkDirectory) throw new Error("Could not locate the .NET SDK distribution notices.");

  mkdirSync(target, { recursive: true });
  const stage = mkdtempSync(join(target, ".asl-host-"));
  try {
    run("dotnet", [
      "publish", join(project, "AslHost.csproj"),
      "--configuration", "Release", "--runtime", rid, "--self-contained", "true",
      "--output", stage, "--source", "https://api.nuget.org/v3/index.json",
      "--disable-build-servers",
    ], { cwd: project, stdio: "inherit" });

    const noticeDirectories = [
      dirname(sdkDirectory), "/usr/share/licenses/dotnet-sdk-10.0", "/usr/share/licenses/dotnet-host",
    ].filter(directory => existsSync(directory));
    for (const name of ["license.txt", "thirdpartynotices.txt"]) {
      let file;
      for (const directory of noticeDirectories) {
        const match = readdirSync(directory).find(item => item.toLowerCase() === name);
        if (match) {
          file = join(directory, match);
          break;
        }
      }
      if (!file) throw new Error(`The .NET SDK distribution is missing ${name}.`);
      copyFileSync(file, join(stage, `dotnet-${name}`));
    }
    if (rid === `linux-${process.arch}`) verifyHost(join(stage, "AslHost"));
    rmSync(output, { recursive: true, force: true });
    renameSync(stage, output);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

try {
  if (process.argv[2] === "--verify" && process.argv[3]) {
    verifyHost(resolve(process.argv[3]));
  } else if (process.argv.length === 2) {
    publish();
  } else {
    throw new Error("Usage: node scripts/build-asl-host.mjs [--verify path/to/AslHost]");
  }
} catch (error) {
  console.error(`ASL host: ${error.message}`);
  process.exitCode = 1;
}
