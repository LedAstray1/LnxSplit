<img width="322" height="408" alt="image" src="https://github.com/user-attachments/assets/35e5dcf9-efe8-4d99-9981-51f7ce9d4a79" />

# LnxSplit

LnxSplit aims to bring the functionality of [LiveSplit](https://github.com/LiveSplit/LiveSplit) to Linux, using [livesplit-core](https://github.com/LiveSplit/livesplit-core).

It is an unofficial, early-stage implementation and does not yet have full feature parity with LiveSplit.

## Features

- Timing, splits, comparisons, personal bests and attempt history.
- LiveSplit `.lss` file support and a native splits editor.
- Customizable layouts and components, including timers, splits, graphs and world records.
- Import of supported LiveSplit `.lsl` layouts.
- WASM auto splitter support, including Game Time and load removal (game compatibility varies).
- Configurable global hotkeys and Always on Top on X11; XWayland support depends on the compositor.

### Not yet supported

- ASL and DLL auto splitters.
- Native Wayland global hotkeys and Always on Top.
- Horizontal layouts and complete LiveSplit layout compatibility (export uses `.lnxl`).
- Gamepad hotkeys.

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

**Standalone binary:**

```sh
chmod +x lnxsplit
./lnxsplit
```


## Build

Requirements: Rust stable (1.97 or newer), Node.js 20+ (CI uses 22), and
[Tauri 2 system dependencies](https://v2.tauri.app/start/prerequisites/).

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
| Binary | `npm run build:binary` (or `npm run build`) | `src-tauri/target/release/lnxsplit` |
| DEB | `npm run build:deb` | `src-tauri/target/release/bundle/deb/` |
| RPM | `npm run build:rpm` | `src-tauri/target/release/bundle/rpm/` |

For packaging, install `patchelf` and, for RPM, `rpm` if needed.

Use `npm run dev` for development and `npm test` to run the JavaScript tests.

### GitHub Actions

Three independent, manually triggered workflows are available:

- **Build Linux Binary**
- **Build Linux DEB**
- **Build Linux RPM**

Go to **Actions**, select a workflow, and click **Run workflow**. Each workflow
uploads its own build files, MIT license and SHA-256 checksums. Builds do not
run automatically on push or pull request, and releases are published manually.

## License

LnxSplit is licensed under the [MIT License](LICENSE). Third-party dependencies
remain subject to their respective licenses.
