<img width="322" height="408" alt="image" src="https://github.com/user-attachments/assets/35e5dcf9-efe8-4d99-9981-51f7ce9d4a79" />

# LnxSplit

LnxSplit aims to bring the functionality of [LiveSplit](https://github.com/LiveSplit/LiveSplit) to Linux, using [livesplit-core](https://github.com/LiveSplit/livesplit-core).

It is an unofficial, early-stage implementation and does not yet have full feature parity with LiveSplit.

## Features

- Timing, splits, comparisons, personal bests and attempt history.
- LiveSplit `.lss` file support and a native splits editor.
- Customizable layouts and components, including timers, splits, graphs and world records.
- Import of supported LiveSplit `.lsl` layouts.
- WASM and ASL auto splitter support, including Game Time and load removal (game compatibility varies).
- Configurable global hotkeys and Always on Top on X11; XWayland support depends on the compositor.

### Not yet supported

- DLL auto splitters and ASL scripts that depend on unavailable Windows APIs or LiveSplit components.
- Native Wayland global hotkeys and Always on Top.
- Horizontal layouts and complete LiveSplit layout compatibility (export uses `.lnxl`).
- Gamepad hotkeys.

## ASL auto splitters

In **Edit Splits**, enter the game name and click **Activate**. LnxSplit downloads
the auto splitter from the LiveSplit catalog and prefers WASM when both formats
are available. The DEB, RPM and portable archive include the ASL host and its
.NET runtime. Press **OK** to let the auto splitter attach to the game and control
the timer.

The host uses Roslyn to compile ASL actions as C# and runs them as the current
user in a separate process. LnxSplit supplies timer state and read-only access
to the attached game, including pointer chains, signature scanning, and memory
watchers. Scripts can inspect run segments and comparisons, use `TimerModel`
to control the timer, and expose nested settings with tooltips. Compatibility
depends on the game build and the APIs the script uses. Interactive Windows
dialogs, the Windows clipboard, memory writes, and third-party LiveSplit
components currently require additional support.

For scripts that read game logs, the host translates Windows path separators
and resolves mapped drive letters using the attached game's Wine or Proton
prefix. Native Linux games can also use ASL when the script recognizes the
process and the game exposes the log format or memory state it expects.

## Installation

Download the appropriate x86_64 build from [Releases](../../releases).

**Debian / Ubuntu:**

```sh
sudo apt install ./*.deb
```

**Fedora / RPM-based distributions:**

```sh
sudo dnf install ./*.rpm
```

**Portable archive:**

```sh
tar -xzf LnxSplit-linux-x86_64.tar.gz
./lnxsplit
```

Keep the `asl-host/` directory beside `lnxsplit`.

## Build

Requirements: Rust stable (1.97 or newer), Node.js 20+ (CI uses 22), and
[Tauri 2 system dependencies](https://v2.tauri.app/start/prerequisites/).
Release builds also use the [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0)
to publish the self-contained ASL host.

On Fedora, install the SDK for a local build with ASL support.

```sh
sudo dnf install dotnet-sdk-10.0
dotnet --list-sdks
```

For other distributions, follow the [.NET installation instructions for Linux](https://learn.microsoft.com/en-us/dotnet/core/install/linux).

On Debian / Ubuntu:

```sh
sudo apt update
sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev libgtk-3-dev \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev \
  libx11-dev libxcb1-dev
npm install
```

Run from the project root:

| Format | Command | Output |
| --- | --- | --- |
| Portable | `npm run build:binary` (or `npm run build`) | `src-tauri/target/release/lnxsplit` and `src-tauri/target/release/asl-host/` |
| DEB | `npm run build:deb` | `src-tauri/target/release/bundle/deb/` |
| RPM | `npm run build:rpm` | `src-tauri/target/release/bundle/rpm/` |
| Timer binary only | `npm run build:core` | `src-tauri/target/release/lnxsplit` |

For packaging, install `patchelf` and, for RPM, `rpm` if needed.

`npm run dev` and `npm run build:core` work without the .NET SDK and keep WASM
support. Use `npm run dev:asl` to build the ASL host and start LnxSplit in one
command. Use `npm test` to run the JavaScript tests.

### GitHub Actions

Three independent, manually triggered workflows are available:

- **Build Linux Binary**
- **Build Linux DEB**
- **Build Linux RPM**

Go to **Actions**, select a workflow, and click **Run workflow**. The runner sets
up the .NET SDK and builds the package. Each workflow uploads its own build
files, MIT license and SHA-256 checksums. Builds do not run automatically on
push or pull request, and releases are published manually.

## License

LnxSplit is licensed under the [MIT License](LICENSE). Third-party dependencies
remain subject to their respective licenses.
