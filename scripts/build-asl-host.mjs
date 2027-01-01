import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
  const script = `state("smoke") { float wipe : +0; double clock : 8;; byte3 magic : 16 }
    startup {
      IRun run = timer.Run;
      ISegment opening = run.First();
      if (run.GameName != "Smoke" || opening.Name != "Opening" ||
          opening["Average Segments"].RealTime != TimeSpan.FromSeconds(4))
        throw new InvalidOperationException("Startup did not get the run");
      var flags = new Dictionary<string, bool> { { "ready", true } };
      Func<bool> enabled = () => flags["ready"];
      settings.Add("group", false);
      settings.Add("smoke", enabled(), parent: "group");
      settings.SetToolTip("smoke", "Nested setting");
      vars.ticks = 0;
      vars.initAttempts = 0;
    }
    init {
      if (++vars.initAttempts == 1)
        throw new InvalidOperationException("Module still loading");
      var module = game.MainModule;
      var scanner = new SignatureScanner(game, module.BaseAddress, 5);
      var signature = new SigScanTarget(1, "AA ?? CC");
      vars.ready = module.ModuleName == "smoke" && module.FileName == "/smoke"
        && module.BaseAddress.ToInt64() == 0x123456789L && module.ModuleMemorySize == 0x2000
        && module.EntryPointAddress == module.BaseAddress + 128
        && scanner.Scan(signature) == module.BaseAddress + 3
        && game.ReadValue(module.BaseAddress + 5, typeof(int), out var marker) && (int)marker == 1234
        && timer.Run.Count == 4 && timer.Run.Offset == TimeSpan.FromSeconds(-1)
        && settings.ContainsKey("smoke") && !settings["smoke"] && !settings["missing"];
      var watcher = new MemoryWatcher<byte>(module.BaseAddress + 5) { Name = "byte" };
      vars.changes = 0;
      var watchers = new MemoryWatcherList { watcher };
      watchers.OnWatcherDataChanged += changed => { if (changed == watcher) vars.changes++; };
      vars.watchers = watchers;
    }
    update { throw new InvalidOperationException("The later update must replace this one"); }
    update {
      if (old.clock == 10.0) {
        timer.CurrentTimingMethod = TimingMethod.GameTime;
        throw new InvalidOperationException("Sample unavailable");
      }
      if (!float.IsNaN(current.wipe) || !float.IsNegativeInfinity(old.wipe)
          || !double.IsPositiveInfinity(current.clock) || old.clock != 12.25
          || !((byte[])current.magic).SequenceEqual(new byte[] { 4, 0, 2 }))
        throw new InvalidOperationException("Incorrect state value");
      current.counter = ++vars.ticks;
      ((MemoryWatcherList)vars.watchers).UpdateAll(game);
    }
    start {
      if (!vars.ready || old.counter != 1 || current.counter != 2 || vars.changes != 1)
        return false;
      timer.Run.Offset = TimeSpan.FromSeconds(-51.32);
      return true
    }
    split {
      if (timer.CurrentSplit?.Name != "Opening") throw new InvalidOperationException("Incorrect split");
      timer.CurrentTimingMethod = TimingMethod.GameTime;
      timer.CurrentSplitIndex += 2;
      if (timer.CurrentSplit?.Name != "Third") throw new InvalidOperationException("Incorrect split after jump");
      new TimerModel { CurrentState = timer }.Pause();
      return false;
    }`;
  const noTime = { realTime: null, gameTime: null };
  const state = {
    state: 0, old: { wipe: "-Infinity", clock: 12.25 }, current: { wipe: "NaN", clock: "Infinity", magic: [4, 0, 2] },
    timer: {
      phase: "NotRunning", index: -1, timingMethod: "RealTime",
      realTime: null, gameTime: null, loadingTimes: 0,
      gameTimeInitialized: false, gameTimePaused: false,
      comparison: "Average Segments",
      run: {
        count: 4, offsetTicks: -10_000_000, gameName: "Smoke", categoryName: "Test", attemptCount: 1,
        segments: ["Opening", "Second", "Third", "Finish"].map(name => ({
          name, splitTime: noTime, personalBestSplitTime: noTime, bestSegmentTime: noTime,
          comparisons: { "Average Segments": { realTime: 4, gameTime: null } },
        })),
      },
    },
  };
  const init = {
    command: "init", ...state, pid: process.pid, pointerSize: 8,
    modules: [{ name: "smoke", fileName: "/smoke", baseAddress: 0x123456789, memorySize: 0x2000, entryPoint: 0x123456809 }],
  };
  const requests = [
    { command: "load", source: script, settings: {}, timer: state.timer },
    init,
    init,
    { data: Buffer.from([0, 0, 0xaa, 0x10, 0xcc]).toString("base64") },
    { data: Buffer.from([0xd2, 4, 0, 0]).toString("base64") },
    { command: "tick", ...state, old: { ...state.old, clock: 10 } },
    { command: "tick", ...state },
    { data: Buffer.from([1]).toString("base64") },
    { command: "tick", ...state },
    { data: Buffer.from([2]).toString("base64") },
    { command: "tick", ...state, timer: { ...state.timer, phase: "Running", index: 0, run: null } },
    { data: Buffer.from([2]).toString("base64") },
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
  const [loaded, retryInit, scan, markerRead, initialized, missedTick, firstRead, firstTick, secondRead, tick, thirdRead, running, closed] =
    response.trim().split("\n").map(line => JSON.parse(line));
  const nestedSetting = loaded?.settings?.find(setting => setting.key === "smoke");
  if (loaded?.error || loaded?.states?.[0]?.process !== "smoke" ||
      nestedSetting?.value !== true || nestedSetting.parent !== "group" || nestedSetting.tooltip !== "Nested setting" ||
      !loaded.settings.some(setting => setting.key === "asl.start") ||
      loaded.settings.some(setting => setting.key === "asl.reset") ||
      retryInit?.actionError !== "ASL init: Module still loading" || retryInit.commands?.length !== 0 ||
      scan?.read?.address !== 0x123456789 || scan.read.size !== 5 ||
      markerRead?.read?.address !== 0x12345678e || markerRead.read.size !== 4 ||
      !initialized || initialized.error ||
      missedTick?.actionError !== "ASL update: Sample unavailable" || missedTick.commands?.length !== 0 ||
      [firstRead, secondRead, thirdRead].some(read => read?.read?.address !== 0x12345678e || read.read.size !== 1) ||
      firstTick?.error || firstTick?.commands?.length !== 0 ||
      tick?.error || tick?.commands?.[0]?.name !== "set_run_offset" || tick.commands[0].ticks !== -513_200_000 ||
      tick.commands[1]?.name !== "start" ||
      running?.error || running?.commands?.[0]?.name !== "set_timing_method" ||
      running.commands[0].timingMethod !== "GameTime" || running.commands[1]?.name !== "set_split_index" ||
      running.commands[1].previousIndex !== 0 || running.commands[1].index !== 2 ||
      running.commands[2]?.name !== "pause" ||
      !closed || closed.error) {
    throw new Error(`ASL host smoke test failed: ${response}`);
  }
  verifyPaths(executable);
  verifyGameCube(executable);
}

function verifyGameCube(executable) {
  const script = `state("Dolphin") {}
    startup {
      var helper = Assembly.Load(File.ReadAllBytes("Components/emu-help-v2")).GetType("GCN");
      vars.helper = Activator.CreateInstance(helper, args: false);
    }
    init {
      if (game.ProcessName != "Dolphin" ||
          game.MemoryPages().Single().Type != MemPageType.MEM_PRIVATE ||
          game.MemoryPages(all: true).Count(page => page.Type == MemPageType.MEM_MAPPED) != 1)
        throw new Exception("Incorrect emulator process name or memory mappings");
      vars.helper.Load = (Func<dynamic, bool>)(emu => {
        emu.Make<ushort>("marker", 0x80000020);
        return true;
      });
    }
    start {
      vars.helper.Update();
      return vars.helper["marker"].Current == 0x1234;
    }
    shutdown { vars.helper.Dispose(); }`;
  const state = {
    state: 0, old: {}, current: {},
    timer: {
      phase: "NotRunning", index: -1, timingMethod: "RealTime", realTime: null,
      gameTime: null, loadingTimes: 0, gameTimeInitialized: false, gameTimePaused: false,
    },
  };
  const pages = { pages: [
    { baseAddress: 4096, regionSize: 4096, fileOffset: 0, permissions: "rw-p", path: "[heap]" },
    { baseAddress: 0x10000000, regionSize: 24 * 1024 * 1024, fileOffset: 0, permissions: "rw-s", path: "/dev/shm/dolphin-emu.42" },
    { baseAddress: 0x30000000, regionSize: 4096, fileOffset: 0, permissions: "r-xp", path: "/usr/lib/libexample.so" },
  ] };
  const requests = [
    { command: "load", source: script, settings: {} },
    { command: "init", ...state, pid: process.pid, pointerSize: 8, modules: [
      { name: "dolphin-emu", fileName: "/usr/bin/dolphin-emu", baseAddress: 4096, memorySize: 4096 },
    ] },
    pages,
    pages,
    { command: "tick", ...state },
    pages,
    { data: Buffer.from([0x12, 0x34]).toString("base64") },
    { command: "shutdown" },
  ];
  const response = run(executable, [], {
    cwd: dirname(executable), encoding: "utf8", timeout: 30_000,
    input: requests.map(request => JSON.stringify(request)).join("\n") + "\n",
  });
  const replies = response.trim().split("\n").map(line => JSON.parse(line));
  const [, privatePages, allPages, , dolphinPages, read, tick] = replies;
  if (replies.length !== requests.length || replies.some(reply => reply.error || reply.actionError) ||
      !privatePages?.memoryPages || !allPages?.memoryPages || !dolphinPages?.memoryPages ||
      read?.read?.address !== 0x10000020 || read.read.size !== 2 || tick?.commands?.[0]?.name !== "start") {
    throw new Error(`ASL memory page smoke test failed: ${response}`);
  }
}

function verifyPaths(executable) {
  const fixture = mkdtempSync(join(tmpdir(), "lnxsplit-asl-paths-"));
  try {
    const nativeGame = join(fixture, "Native Game");
    const prefix = join(fixture, "compatdata", "pfx");
    mkdirSync(join(nativeGame, "log"), { recursive: true });
    mkdirSync(join(prefix, "drive_c", "Game", "log"), { recursive: true });
    mkdirSync(join(prefix, "dosdevices"));
    symlinkSync(nativeGame, join(prefix, "dosdevices", "d:"));
    writeFileSync(join(nativeGame, "log", "Example.log"), "native");
    writeFileSync(join(prefix, "drive_c", "Game", "log", "Run.log"), "proton");
    const script = String.raw`state("example") {}
      init {
        var gameDir = Path.GetDirectoryName(game.MainModule.FileName);
        var bin = gameDir.LastIndexOf("\\Bin");
        if (bin < 0) throw new Exception("Could not find the executable directory");
        dynamic log = gameDir.Substring(0, bin) + "\\Log\\" + game.ProcessName + ".log";
        if (!File.Exists(log)) throw new Exception("Could not find the installed game's log");
        using var native = new StreamReader(new FileStream((string)log, FileMode.Open, FileAccess.Read));
        if (native.ReadToEnd() != "native") throw new Exception("Could not read the installed game's log");
        if (game.MainModule.FileName.EndsWith(".exe")) {
          using var proton = new StreamReader(@"C:\GAME\Log\run.log");
          if (proton.ReadToEnd() != "proton" || File.ReadAllText(@"D:\Log\Example.log") != "native")
            throw new Exception("Could not read the logs through Wine drive mappings");
        }
      }`;
    const timer = {
      phase: "NotRunning", index: -1, timingMethod: "RealTime",
      realTime: null, gameTime: null, loadingTimes: 0,
      gameTimeInitialized: false, gameTimePaused: false,
    };
    const init = (name, winePrefix) => ({
      command: "init", pid: process.pid, pointerSize: 8, timer, state: 0, old: {}, current: {}, winePrefix,
      modules: [{ name, fileName: join(nativeGame, "bin", "x64", name), baseAddress: 4096, memorySize: 4096 }],
    });
    const requests = [
      { command: "load", source: script, settings: {} },
      init("Example", null),
      { command: "exit", timer },
      init("Example.exe", prefix),
      { command: "shutdown" },
    ];
    const response = run(executable, [], {
      cwd: dirname(executable), encoding: "utf8", timeout: 30_000,
      input: requests.map(request => JSON.stringify(request)).join("\n") + "\n",
    });
    const replies = response.trim().split("\n").map(line => JSON.parse(line));
    if (replies.length !== requests.length || replies.some(reply => reply.error || reply.actionError)) {
      throw new Error(`ASL path smoke test failed: ${response}`);
    }
  } finally {
    rmSync(fixture, { recursive: true, force: true });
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
