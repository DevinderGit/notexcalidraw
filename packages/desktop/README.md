# `@excalidraw/desktop`

The Electron shell for the **Excalidraw Desktop** app — a Windows-first desktop build of the upstream Excalidraw whiteboard editor.

This workspace holds everything we build: the Electron main process, the preload bridge, the IPC layer, the renderer-side filesystem adapter, and the electron-builder packaging configuration. The editor itself is **not** here — it is the upstream `excalidraw-app` workspace, running unmodified inside the shell.

> **Companion documents**
>
> - [`docs/getting-started.md`](./docs/getting-started.md) — prerequisites, setup, the dev loop, the packaged build, and troubleshooting. **Start here.**
> - [`UPSTREAM.md`](./UPSTREAM.md) — the pinned upstream commit, branch model, and the monthly rebase procedure. Read this before syncing with upstream.
> - [`docs/ProjectUnderstanding.md`](../../docs/ProjectUnderstanding.md) — _PU_: the comprehension layer. Source architecture, target architecture, decision records, scope matrix, risk register.
> - [`docs/TaskList.md`](../../docs/TaskList.md) — the executable plan (40 tasks, `D-01`…`D-40`). Normative; wins over PU on any contradiction.

---

## 1. Status

| Task | Status | Notes |
| --- | --- | --- |
| D-01 Fork, remotes, branch model | ✅ done | `desktop-v1` based on pinned commit `ed10ac7d` |
| D-02 Baseline green-state verification | ✅ done | Windows + Node 22.23.4: all suites green (2,448 tests) |
| D-03 This README | ✅ done | — |
| D-04 CI baseline workflow | ✅ done | `.github/workflows/ci-desktop.yml` — green on first push to `desktop-v1` |
| D-05 Desktop dev-docs entry | ✅ done | [`docs/getting-started.md`](./docs/getting-started.md) |
| D-06 Scaffold `packages/desktop` workspace | ✅ done | Workspace, pinned deps (Electron 45.0.0), `yarn.lock` updated |
| D-07 Electron build pipeline (esbuild → CJS) | ✅ done | `build:electron` / `watch:electron` → `dist/electron/*.cjs` |
| D-08 Main process skeleton | ✅ done | `windows.ts` security posture, single-instance lock |
| D-09 `app://` privileged scheme | ✅ done | `protocol.ts` — editor now renders at `app://excalidraw` |
| D-10 Preload bridge + frozen contract | ✅ done | `window.excalidrawDesktop` live in the page |
| D-11 Window chrome (title, bounds, theme) | ✅ done | Title reflects the document; geometry persists |
| D-12 Navigation & window-open hardening | ✅ done | External links go to the OS; no new windows |
| D-13 Dev orchestration (Vite HMR + Electron) | ✅ done | `yarn desktop:dev` — editor with hot reload |
| D-14 Desktop build mode (env + Vite config) | ✅ done | `yarn desktop:build` — webapp build with no service worker |
| D-15 Service-worker suppression at runtime | ✅ done | Desktop app registers no service worker |
| D-16 Desktop bootstrap + export source | ✅ done | Exported files keep the upstream `source` |
| D-17 Cloud-feature & Excalidraw+ UI gating | ✅ done | Collab, share and Plus UI hidden in desktop |
| D-18 Offline/asset-origin audit | ✅ done | Zero runtime CDN dependencies; the editor boots and works with no network ([§11](#11-offline--asset-origin-audit-d18)) |
| D-19 `FileSystemAdapter` seam | ✅ done | Every file flow now runs through one injectable seam ([§5.2](#52-the-filesystemadapter-injection-seam-decision-record)) |
| D-20 `ElectronFileSystemAdapter` | ✅ done | The renderer-side adapter over the bridge, with unit tests |
| D-21 Main-process fs IPC | ✅ done | Native dialogs, the opaque handle registry, the jump list |
| D-22 `DesktopFileHandle` duck-typing | ✅ done | The handle satisfies every upstream consumer of `appState.fileHandle` |
| D-23 Adapter wired at boot | ✅ done | The desktop app's file flows all go through native dialogs |
| D-24 Native application menu | ✅ done | File / Edit / View / Help, with the file commands dispatched to the renderer |
| D-25 Menu-command dispatch | ✅ done | The menu's commands drive the editor, and the title follows the document |
| D-26 Open-with integration | ✅ done | A file the shell hands the app is opened and bound to it |

The shell is functional: it boots a window, serves the editor over `app://excalidraw`, and exposes the bridge to the page. What is still missing is the desktop _behaviour_ — the native menu, native file dialogs and file associations all land in Phase 3.

## 2. Prerequisites

| Tool | Version | Notes |
| --- | --- | --- |
| Node | **22.23.4** (LTS) | Provisioned via nvm-windows 2.0.1 (shim mode). Node 24 is out of scope. |
| Yarn | **1.22.22** (Yarn Classic) | The root `packageManager` field is authoritative — do **not** migrate to Yarn Berry. |
| Windows build host | Windows 10/11 x64 | Required for the packaging tasks (D-30…D-35). |

> **PATH caveat on this host.** `node` must resolve through the nvm shim, because the machine PATH still contains the pre-existing `C:\Program Files\nodejs` (Node 24) and Windows appends the _user_ PATH _after_ the _machine_ PATH. Prefix build commands with:
>
> ```bash
> export PATH="/c/Users/User/AppData/Local/Author Software/nvm/.shim:$PATH"
> ```
>
> Full details in [`UPSTREAM.md` §6.1](./UPSTREAM.md#61-recorded-toolchain-versions--baseline-verification-note).

### 2.1 Pinned workspace dependencies

`packages/desktop/package.json` pins every devDependency **exactly** — no `^` or `~`. The Electron version in particular must never drift silently: rendering parity with excalidraw.com depends on tracking current Chromium (PU §5.2, §6.1).

| Package | Version | Why |
| --- | --- | --- |
| `electron` | `45.0.0` | The shell. Project floor is `^38`; we track current stable. Requires Node ≥ 22.12.0. |
| `electron-builder` | `26.18.0` | NSIS per-user packaging (D-30…D-35) |
| `esbuild` | `0.25.12` | Bundles main + preload to CommonJS (D-07) |
| `concurrently` | `10.0.6` | Runs Vite + Electron side by side (D-13) |
| `cross-env` | `10.1.0` | Cross-platform env vars in the npm scripts (D-13, D-14) |
| `wait-on` | `9.5.1` | Waits for the Vite dev server before launching Electron (D-13) |
| `@playwright/test` | `1.64.1` | `_electron` end-to-end suite (D-37) |
| `png2icons` | `2.0.1` | Icon pipeline (D-31) |

Re-pinning Electron is a deliberate act, not a routine bump — it changes the bundled Chromium and therefore the parity assumption the whole project rests on.

### 2.2 Electron 45 no longer installs its binary automatically

Up to Electron 44 the `electron` package downloaded its platform binary in a `postinstall` hook. **Electron 45 removed that hook** — the package publishes no install script at all, and the binary is fetched by an explicit `install-electron` command.

Without a countermeasure, `yarn install` leaves `node_modules/electron` without a `dist/`, and `require("electron")` throws _"Electron failed to install correctly"_. The workspace therefore re-adds the hook itself:

```json
"scripts": {
  "install:electron": "install-electron",
  "postinstall": "install-electron || echo '[desktop] electron binary unavailable - run: yarn workspace @excalidraw/desktop install:electron'"
}
```

The `||` fallback keeps `yarn install` from failing outright when the machine is offline — the desktop workspace is not needed to run the upstream test suites. The install is idempotent: Electron's installer exits immediately if the binary is already present and matching.

**Integrity.** The downloaded zip is verified by Electron's own installer against `checksums.json`, which is published **inside the npm package** — not fetched from the download host. A mirror therefore cannot serve a tampered binary without failing the install.

> **Mirror note (this host).** GitHub's release-asset CDN is throttled to ~20 KB/s from this network, which makes the 151 MB Electron binary take ~2 hours. Set `ELECTRON_MIRROR=https://cdn.npmmirror.com/binaries/electron/` to download it at ~640 KB/s instead. The binary served that way was verified byte-identical to GitHub's official release (`sha256 ae53887a23bb640369c93dbd38c408a2af5c0deb86f2fa76c6c244cb444b7f47`).

## 3. Repository layout

Desktop-owned code lives in two places. Everything else is upstream and shared.

```
packages/desktop/                     ← this workspace (all new desktop code)
  src/electron/main.ts                main process entry point              (D-07 → D-08)
  src/electron/preload.ts             contextBridge preload                (D-07 → D-10)
  src/electron/windows.ts             main window + security posture       (D-08)
  src/electron/protocol.ts            the `app://` protocol handler         (D-09)
  src/electron/ipc/app.ts             desktop:app:* handlers (title, theme) (D-11)
  src/electron/ipc/fs.ts              desktop:fs:* handlers (dialogs, bytes) (D-21)
  src/electron/ipc/handles.ts         the opaque handle registry              (D-21)
  src/electron/security.ts            navigation + permission policy          (D-12)
  src/electron/menu.ts                the native application menu            (D-24)
  src/electron/                       menu.ts,
                                      ipc/fs.ts                   (lands in D-21…D-24)
  scripts/build-electron.mjs          esbuild bundler (main + preload)     (D-07)
  src/shared/bridge-contract.ts       the frozen DesktopBridge contract    (D-10)
  src/renderer/global.d.ts            Window type augmentation             (D-10)
  src/renderer/fs-adapter.ts          the Electron filesystem adapter      (D-20)
  src/renderer/                       renderer-side modules               (D-20)
  build/                              icons + electron-builder assets      (D-30…D-32)
  dist/electron/                      build output (gitignored)
  electron-builder.yml                packaging config                     (D-30)
  UPSTREAM.md                         pin + sync policy                    (D-01)
  docs/                               dev docs                             (D-05)

excalidraw-app/desktop/               ← renderer-side bootstrap glue       (D-16)
  bootstrap.ts                        desktop-only boot module
  config.ts                           IS_DESKTOP flag                    (D-17)
  woff2-local-plugin.ts               local-font build plugin              (D-18)
  menuCommands.tsx                    native menu → ActionManager          (D-25)
```

### The menu dispatcher (D-25)

`menuCommands.tsx` is mounted from `excalidraw-app/components/AppMainMenu.tsx` — the one place inside the editor where the Excalidraw provider is available, so the action manager and the app state resolve. It renders nothing; it turns the native menu's commands into editor actions, mirroring the in-app menu items exactly:

| Command | What happens |
| --- | --- |
| `file:open` | the overwrite confirmation (when the scene is not empty), then load |
| `file:save` | save to the bound file, or ask for a location when there is none |
| `file:saveAs` | ask for a location and write the scene |
| `file:exportImage` | open the image export dialog |
| `file:new` | the clear-canvas confirmation, then a fresh scene |

It also reports the document state to the main process, which is what puts the `•` in the window title: the document is _dirty_ when the scene differs from the one that was last written to a file.

### Opening a file the shell hands over (D-26)

`argv.ts` collects the files the app was launched with: Windows passes the path of a double-clicked file, so the arguments are filtered by extension and by existence — the executable, the app directory in development and any flags are left alone. The files reach the renderer two ways: `getStartupFiles()` when the app boots, and `onOpenFiles()` when a second instance hands its file to the running window.

A scene is opened through the **editor's own** open action, so it gets the same confirmation, the same embedded images and the same file handle as a scene opened from the menu; a library file is imported into the library. The handle carries the token the main process minted for the file, which is what makes the next `Ctrl+S` overwrite that file in place — with no dialog.

`bootstrap.ts` registers the Electron filesystem adapter (D-23), which is why it reaches into `packages/desktop/src/renderer/fs-adapter.ts` — the adapter is desktop-owned code, and the app is the only thing that installs it. The web build never runs the module, so it keeps the browser's own file handling.

## 4. Development commands

All commands are run from the **monorepo root** unless stated otherwise. Commands marked _lands in D-NN_ do not exist yet — they are placeholders for what the task will add.

### Available now

| Command | What it does |
| --- | --- |
| `yarn install` | Install the workspace tree. Expect workspaces hoisting into `node_modules/@excalidraw/*`. |
| `yarn test:typecheck` | `tsc` — type-check the whole monorepo. |
| `yarn test:code` | `eslint --max-warnings=0 --ext .js,.ts,.tsx .` — lint. Warnings are failures. |
| `yarn test:app --watch=false` | Vitest — the upstream suite, the project's regression oracle. |
| `yarn test:all` | All four of the above, plus `test:other` (Prettier). |
| `yarn workspace @excalidraw/desktop build:electron` | Bundle the Electron main + preload to `packages/desktop/dist/electron/*.cjs`. |
| `yarn workspace @excalidraw/desktop watch:electron` | Same, rebuilding on every source change. |
| `yarn desktop:dev` | **The dev loop.** Vite (desktop mode, port 3001) + esbuild watch + Electron, all in one command. |
| `yarn desktop:build:web` | Build the webapp in desktop mode → `excalidraw-app/build/` (no service worker, no sitemap). |
| `yarn desktop:build` | `desktop:build:web` + `build:electron` — the full desktop build. |

### Lands as the phases progress

| Command | Task | What it does |
| --- | --- | --- |
| `yarn --cwd excalidraw-app dev:vite` | D-14 | Vite dev server in `desktop` mode on port 3001 (HMR). |
| `yarn desktop:dist` | D-33 | Full packaging graph → `packages/desktop/release/*.exe` (NSIS installer). |
| `yarn workspace @excalidraw/desktop dist:win` | D-33 | `electron-builder --win` on its own. |

### Continuous integration

`.github/workflows/ci-desktop.yml` gates `desktop-v1` on every push and pull request. It runs on `ubuntu-latest` with Node 22 and a Yarn cache, then executes the same three gates as the local DoD: `yarn test:typecheck`, `yarn test:code`, `yarn test:app --watch=false`. The upstream Vitest suite is the regression oracle — a red run means upstream behaviour was broken.

One upstream test is known to be flaky under load; see [`UPSTREAM.md` §7.1](./UPSTREAM.md#71-known-flaky-upstream-test--mermaidtoexcalidraw).

## 5. Architecture decision records

Reproduced from PU §5.2, §5.4 and §5.5 — the three decisions that shape the whole integration; everything else follows from them. The prose is verbatim; the embedded code blocks are re-wrapped by the repository's Prettier configuration, so they are semantically identical to PU's but not byte-identical. **PU is the source of truth** — if the two ever disagree, PU wins.

### 5.1 Serving model — the `app://` privileged protocol (decision record)

> **Implementation.** `src/electron/protocol.ts`. The renderer origin is `app://excalidraw`; the handler resolves every request inside the webapp root and rejects anything that escapes it. Verified behaviour (D-09):
>
> | Request | Result |
> | --- | --- |
> | `app://excalidraw/index.html` | `200`, `text/html; charset=utf-8` |
> | every local asset referenced by `index.html` | `200`, correct content type |
> | `app://excalidraw/%2e%2e%2f%2e%2e%2fetc/passwd` | `403 Forbidden` |
> | `app://excalidraw/../../Windows/win.ini` (backslash) | `404` — stays inside the root |
> | `app://evil.example.com/index.html` | `403 Forbidden` |
> | `app://excalidraw/definitely-missing.js` | `404 Not found` |
> | `app://excalidraw/some/deep/route` (no extension) | `200` — SPA fallback to `index.html` |

> **Decision:** serve the Vite build from a privileged custom scheme `app://excalidraw/` rather than `file://` or a bundled localhost HTTP server.
>
> - **Why not `file://`:** breaks fetch/XHR semantics, cookies, and origin-based APIs. Excalidraw's collab/Firebase/library code assumes a standard origin; network-dependent features degrade unpredictably under opaque origins.
> - **Why not localhost HTTP:** port collisions, firewall prompts on Windows, and an always-on HTTP server inside a desktop app is attack surface plus operational noise.
> - **Why `app://` works:** registered via `protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } }])` **at main.ts module top-level — it must precede `app.whenReady()`**. Served via `protocol.handle("app", …)` streaming files from the packaged webapp directory with a full MIME map and an `index.html` fallback. Because the scheme is _standard_, the renderer gets a real origin (`app://excalidraw`), so `window.location` hash state, localStorage, IndexedDB, and fetch all behave exactly as on the web.
> - **Hardening:** path traversal probes (`app://excalidraw/../../etc/passwd`) are rejected via `path.normalize` + prefix checks (D-09 acceptance test), and a CSP response header is injected via `onHeadersReceived` on `app://` responses (D-40).
> - **Dev mode:** `loadURL("http://localhost:3001")` — the existing Vite dev server — preserving HMR; the protocol handler engages only when `app.isPackaged` or `ELECTRON_RENDERER_URL` is unset.

### 5.2 The `FileSystemAdapter` injection seam (decision record)

> Upstream `data/filesystem.ts` wraps `browser-fs-access`. Task D-19 refactors it into a seam with **behavior-preserving default**:
>
> ```ts
> export interface FileSystemAdapter {
>   open(opts: OpenOptions): Promise<File | File[]>; // mirrors current fileOpen contract
>   save(
>     blob: Blob | Promise<Blob>,
>     opts: SaveOptions,
>   ): Promise<FileSystemFileHandle | null>; // mirrors current fileSave return
> }
> let adapter: FileSystemAdapter | null = null;
> export const registerFileSystemAdapter = (a: FileSystemAdapter) => {
>   adapter = a;
> };
> export const fileOpen = async (opts) =>
>   adapter ? adapter.open(opts) : legacyFileOpen(opts);
> export const fileSave = async (blob, opts) =>
>   adapter ? adapter.save(blob, opts) : legacyFileSave(blob, opts);
> ```
>
> Key properties:
>
> - The existing `browser-fs-access` implementations remain as private `legacyFileOpen`/ `legacyFileSave` — **zero behavior change when no adapter is registered**, asserted by the full upstream Vitest suite staying green.
> - Existing call-site signatures (`data/json.ts`, `data/index.ts`, image-file open in `components/App.tsx`) do not change at all.
> - The Electron adapter (`packages/desktop/src/renderer/fs-adapter.ts`, task D-20) maps `MIME_TYPES`-derived extension filters to native `FileFilter`s, reconstructs `File` objects (correct `name`/`type`/`lastModified`) from `bridge.fs.readPath` byte payloads, and attaches desktop handle metadata via a `WeakMap<File, HandleMeta>` to satisfy the `loadFromBlob → fileHandle` flows.

> **Implementation (D-19).** The seam lives in `packages/excalidraw/data/filesystem.ts` and is exported from the package index as `registerFileSystemAdapter`, `FileSystemAdapter` and `DesktopFileHandleLike`. With no adapter registered, `fileOpen` / `fileSave` run the unchanged `browser-fs-access` path; with one registered, they route through it. Verified: the upstream Vitest suite stays green (2 448 tests), the production **web** build still saves, opens and exports (in a browser window with no preload), and a stub adapter registered at runtime receives every open and save.
>
> **Implementation (D-20).** The adapter lives in `packages/desktop/src/renderer/fs-adapter.ts` and maps the editor's vocabulary onto the bridge's: MIME-type keys → native `FileFilter`s, a picked file → a `File` with the right `name` / `type` / `lastModified`, a blob → the byte array `fs.save` expects. A cancelled dialog becomes the `AbortError` upstream already treats as a cancellation. The file the editor is given carries a duck-typed desktop handle on its `handle` property — the same property the browser's own file API uses, which is how `loadSceneOrLibraryFromBlob` learns which document a scene is bound to. Its unit tests (22 of them) live next to it in `fs-adapter.test.ts`.

### 5.3 `DesktopFileHandle` — duck-typing for `appState.fileHandle`

> The adapter returns a handle-shaped object — `{ kind: "file", name, isFile: true, isDesktopHandle: true, token }` — that satisfies every upstream consumer of `appState.fileHandle` _structurally_, without editing `types.ts`:
>
> - The truthiness gate in `actionSaveToActiveFile` (L261 `!!appState.fileHandle`) passes, enabling Ctrl+S.
> - Re-save flows (`saveAsJSON(…, fileHandle)`) hand the handle back to `fileSave`; the adapter intercepts, sees `token`, and the main process writes through the registered path — **silent overwrite, no dialog** (true desktop Save semantics).
> - `isImageFileHandle()` branching for image-export-then-resave flows never calls `getFile()` on desktop handles (the adapter intercepts first) — asserted in code comments and tests (D-22).
> - Token→path mappings live only in main-process memory; cross-session persistence comes from the recent-files store (D-28), and re-issued handles per session are by design (a new session re-binds via open/save/open-with).
>
> **Implementation (D-22).** The shape lives in `packages/excalidraw/data/filesystem.ts` as `DesktopFileHandleLike` and is exported from the package index. It carries **no** `getFile`, `createReader`, `queryPermission` or `requestPermission` — upstream never asks the handle it holds for any of them (the editor's single `getFile()` call is in the web-only `launchQueue` path, which the desktop app does not have), so the adapter intercepts the save before any of that could happen and the "silent overwrite" depends on the main process rather than on the browser's File System Access implementation. `packages/desktop/src/renderer/desktop-file-handle.test.ts` pins the conformance against the real upstream consumers (`getFileHandleType`, `isImageFileHandle`), and the end-to-end flow was verified in the dev shell: "Save to disk" writes the file, the next `Ctrl+S` overwrites it **with no dialog**, and `Ctrl+S` on a PNG bound to the document takes the resave-through-handle branch without throwing.

## 6. Security posture

The renderer runs a full editor that renders **user-supplied hyperlinks on canvas elements**, so the navigation policy is closed off in the main process (never in the renderer, which can only ask). See `src/electron/security.ts`.

| Policy | Behaviour |
| --- | --- |
| `window.open()` | **Never** creates an Electron window. An `https:` link is handed to the operating system's browser; anything else is dropped. |
| Off-origin navigation | `will-navigate` is denied for anything that is not `app://excalidraw/…` (or the dev server's origin). |
| External URL allowlist | `https:` only — `http:`, `file:`, `javascript:` and malformed URLs are refused. |
| Capability requests | Everything is denied except `clipboard-sanitized-write` and `fullscreen`. |
| Service worker | None in the desktop app — suppressed at build time (no worker is generated) _and_ at runtime (the registration call is skipped when the desktop bridge is present). The web build keeps registering it. |
| File reads | The renderer may only read a file the user picked in a dialog, or one the app was asked to open. `desktop:fs:readPath` refuses every other path, so it is not an arbitrary-file-read primitive. |
| File writes | The renderer never learns a path as _authority_: a saved file is addressed by an opaque 16-byte token that the main process minted, and a save with a known token overwrites that file silently. |
| Analytics | None. The upstream HTML template loads a legacy Simple Analytics script whenever Vite's `PROD` flag is set — and `vite build` sets that for every mode. The desktop build forces it off (`PROD: false` in the HTML plugin's injected data). The web build is unchanged. |

Verified behaviour (D-12): clicking an `https:` hyperlink opened the OS browser and created **zero** new Electron windows; `window.open("https://…")` was denied as a window; `location.href = "https://…"` left the renderer on `app://excalidraw/index.html`; geolocation and camera requests were denied silently, with no prompt.

### 6.1 The native menu and the keyboard (D-24)

The menu is the app's **single dispatch path** for the commands it owns: a menu accelerator is handled by the native menu, so the page never sees `Ctrl+S` or `Ctrl+O`, and those keys reach the editor as _commands_ instead (D-25 dispatches them to the ActionManager). The **Edit** menu is the exception — the standard roles are there with their accelerators _explicitly cleared_, so the canvas keeps its own undo, copy, paste and select-all, while the menu items still work for the app's text fields.

| Menu | Accelerator | Reaches the editor as |
| --- | --- | --- |
| File ▸ New | `Ctrl+N` | `file:new` |
| File ▸ Open… | `Ctrl+O` | `file:open` |
| File ▸ Save | `Ctrl+S` | `file:save` |
| File ▸ Save As… | `Ctrl+Shift+S` | `file:saveAs` |
| File ▸ Export Image… | `Ctrl+Shift+E` | `file:exportImage` |
| File ▸ Clear Recent Files | — | `file:clearRecents` |
| File ▸ Recent Documents | — | an open-with delivery (`desktop:open-files`) |
| Help ▸ About Excalidraw | — | `help:about`, plus a native message box |
| Edit ▸ undo / redo / cut / copy / paste / select all | **none** | the canvas keeps them |

Two details worth knowing: the **Recent Documents** submenu lists the documents _this app_ has opened or saved — on Windows, `app.getRecentDocuments()` reads the operating system's own recent-items list, which holds every file the user has opened in any program, so the app keeps its own list instead. And the **View** zoom roles keep their accelerators (`Ctrl+plus`, `Ctrl+minus`, `Ctrl+0`), which zoom the whole window rather than the canvas — the accessibility trade-off the plan asks for.

## 7. Diff-surface budget

Upstream code under `packages/*` and `excalidraw-app/*` is a **shared asset with upstream**. Only these seven files may be modified, and only in the way the referencing task prescribes. This table is also the rebase-conflict checklist during upstream syncs — see [`UPSTREAM.md` §5](./UPSTREAM.md#5-rebase-conflict-checklist).

| File | Sanctioned modification | Task |
| --- | --- | --- |
| `packages/excalidraw/data/filesystem.ts` | Introduce injectable `FileSystemAdapter` seam, default behavior unchanged | D-19 |
| `packages/excalidraw/index.tsx` | Re-export `registerFileSystemAdapter` + adapter types | D-19 |
| `excalidraw-app/index.tsx` | Runtime-guard `registerSW()`; conditional desktop bootstrap import | D-15, D-16 |
| `excalidraw-app/vite.config.mts` | Mode-aware plugin config (desktop mode) | D-14 |
| `excalidraw-app/App.tsx` | Minimal `IS_DESKTOP`-gated conditionals (collab UI toggle, Plus UI gating) | D-17 |
| `excalidraw-app/components/AppMainMenu.tsx` | Mount desktop menu-command handler | D-25 |
| `excalidraw-app/app_constants.ts` | Add desktop-only storage key constant | D-28 |

Anything else under `excalidraw-app/` or `packages/` requires a **new** desktop-owned module (e.g. `excalidraw-app/desktop/**`, `packages/desktop/**`) instead of editing shared files. New files are unrestricted. Root-level files (`package.json`, `vitest.config.mts`, `.env.desktop`, `.github/workflows/*`) are outside the budget but still tracked in the rebase checklist.

## 8. Scope of v1.0

**In:** native open/save dialogs, `.excalidraw` / `.excalidrawlib` file associations, silent re-save (true desktop Save semantics), recent files, Windows jump list, NSIS per-user installer.

**Inherited unmodified from upstream:** the whole editor (canvas, tools, text, frames, laser, stats, command palette), localStorage + IndexedDB persistence, PNG/SVG/clipboard export, library browsing.

**Deliberately off in desktop builds:** service worker / PWA, Sentry, analytics, live collaboration UI, share-link UI, Excalidraw+ promo/export UI.

Live collaboration can be re-enabled with `VITE_APP_DESKTOP_ENABLE_COLLAB=true`, but it should stay off until collab room links stop being minted from `window.location.origin` (which is `app://excalidraw` under the app scheme — a link no browser peer can open).

**Out of scope:** auto-update, system tray, `excalidraw://` deep links, multi-window, macOS/Linux targets, code signing (scaffolding only, D-34).

## 9. Contribution rules

1. One task (`D-NN`) at a time, in numeric order within a phase; phases run 0 → 5.
2. Never start a task whose `Depends` are not complete and checked off.
3. Keep the upstream Vitest suite green after **every** task — it is the regression oracle.
4. Keep diffs surgical. Every changed line in a shared upstream file is a future rebase conflict.
5. Ask before implementing; wait for confirmation.
6. Update `docs/TaskList.md` only after the implementation is verified by a human — check off ACs, and add no commentary, timestamps or history.

## 10. Where the app stores things

| What | Where | Notes |
| --- | --- | --- |
| Window geometry | `window-state.json` in the Electron `userData` dir | Written on close, restored on launch, and discarded if the saved position is no longer on a connected display. |
| Scene, UI state, theme | `localStorage` in the renderer | Inherited from upstream — Chromium's profile, i.e. `%APPDATA%/Excalidraw` in a packaged build. |
| Binary files (images) | IndexedDB `files-db` | Inherited from upstream. |

## 11. Offline & asset-origin audit (D-18)

The desktop build has to work with **no network at all** — a drawing app that phones a CDN for its fonts is not a desktop app. This section is the audit that proves it, and it is re-run whenever the build pipeline changes.

### 11.1 How the audit is run

1. **Static** — every absolute `https://` in `excalidraw-app/build/` (sourcemaps excluded) is listed and classified as _fetched at runtime_ or _inert_.
2. **Runtime** — the packaged app is booted over `app://excalidraw` with every request that is not served from the app's own origin (or the local disk) **cancelled** by the session's `webRequest` handler. The resulting request log is the evidence: it lists everything the app tried to reach.

### 11.2 The audit list

| URL / host | Where | Fetched at runtime? | Verdict |
| --- | --- | --- | --- |
| `https://excalidraw.nyc3.cdn.digitaloceanspaces.com/oss/fonts/…` | `@font-face` in `assets/index-*.css` | **was** — on every page load | **Removed (D-18).** The desktop build ships the fonts itself; the local fallback the upstream rewrite left behind did not even exist in the output. |
| `https://fonts.googleapis.com`, `https://fonts.gstatic.com` | `<link rel="preconnect">` in `index.html` | connection only — no resource | **Removed (D-18).** |
| `https://esm.sh/@excalidraw/excalidraw/dist/prod/…` | upstream's last-resort font fallback (`packages/excalidraw/fonts/ExcalidrawFontFace.ts`) | only if the local `app://` font fetch fails | **Residual** — the file is outside the diff-surface budget (§0.3), so the reference stays. It is never reached: every family is present in the build, and the runtime log shows no `esm.sh` request. |
| `https://excalidraw.com/og-image-3.png`, `og:url`, `twitter:url`, `twitter:image`, `<link rel="canonical">` | `<meta>` / `<link>` in `index.html` | **no** — meta and canonical links are never fetched by the browser | Inert. |
| `https://plus.excalidraw.com/…`, `https://docs.excalidraw.com/…`, `https://libraries.excalidraw.com` | `<a href>` in the help dialog and the library publish note | no — a user click, which the main process hands to the OS browser | Inert. |
| `https://firebasestorage.googleapis.com/…`, `https://securetoken.google.com/…` | inside the Firebase SDK | only on collab / library publish | Unreachable: `--mode desktop` loads `.env.desktop` only, which sets no `VITE_APP_FIREBASE_CONFIG`, and the collab UI is off (D-17). |
| `https://7bfc…@sentry.io/5179260` | Sentry DSN | no — the DSN is only set when `location.hostname` is `excalidraw.com`, `staging.excalidraw.com` or `*.vercel.app`; the desktop hostname is `excalidraw`, so `dsn` is `undefined` | Never initialised. The string is still in the bundle — it lives in an upstream file outside the diff-surface budget. |
| `https://github.com`, `https://chevrotain.io`, `https://react.dev`, `https://socket.io`, `https://firebase.google.com`, `https://jquery.org`, `https://mermaid.js.org`, `https://langium.org`, … | licence headers and documentation links inside bundled dependencies | no | Inert. |
| `https://youtube.com`, `https://vimeo.com`, `https://giphy.com`, `https://reddit.com`, `https://drive.google.com`, `https://figma.com`, `https://link.excalidraw.com`, … | allow-lists of hosts a canvas element may link to | no — string comparisons | Inert. |

**Result: zero runtime CDN dependencies for the core editor and for file I/O.** The emitted stylesheet contains no absolute URL at all, and all 230 font references in the bundle are local (`/fonts/<family>/…`).

### 11.3 What the desktop build ships locally

| Asset | Where in the build | Notes |
| --- | --- | --- |
| Assistant — the UI font, 4 weights | `fonts/Assistant/Assistant-{Regular,Medium,SemiBold,Bold}.woff2` | referenced from `assets/index-*.css` |
| Excalifont, Nunito, ComicShanns, Lilita, Xiaolai, Virgil, Cascadia, Liberation | `fonts/<family>/…` | loaded by `ExcalidrawFontFace` through `window.EXCALIDRAW_ASSET_PATH` |
| 56 locale bundles | `assets/locales/<lang>.json-<hash>.js` | lazily imported, local |
| Editor bundles | `assets/*.js` | local |

`window.EXCALIDRAW_ASSET_PATH` is `window.origin` (`app://excalidraw`) in the desktop build, because the desktop build forces `PROD=false` (D-14) — that is what makes the canvas fonts resolve locally.

Two build changes make this hold:

- the desktop build does **not** install upstream's `woff2BrowserPlugin`, which rewrites `fonts.css` so that every `@font-face` points at a CDN _first_ — the stylesheet keeps its upstream local-only form instead;
- `excalidraw-app/desktop/woff2-local-plugin.ts` strips the two font-CDN `<link rel="preconnect">` tags from the emitted HTML and **fails the build** if a font-CDN URL ever reaches the output, so the guarantee cannot regress silently.

### 11.4 The offline boot exercise

The packaged app was booted over `app://excalidraw` with every non-local request cancelled. All sixteen checks passed:

| Check | Result |
| --- | --- |
| The editor loads over `app://excalidraw`, with a canvas and the right title | pass |
| No service worker is registered | pass — `getRegistrations()` rejects with `InvalidStateError` under `app://`, so the container is unusable and no worker can exist |
| Drawing a rectangle creates an element | pass |
| Typing text creates a text element | pass |
| Pasting a local image inserts an image element | pass |
| Every font family loads from the local build | pass — Assistant, Excalifont, Nunito and Virgil all resolve |
| No registered font face points at a CDN | pass |
| Save-to-file writes a `.excalidraw` scene to disk | pass — 3 200 bytes, `type: "excalidraw"` |
| Open-from-file restores the scene that was written | pass |
| The library panel and its file menu are reachable | pass |
| A local `.excalidrawlib` file is imported into the library | pass |
| The library is written back out as a `.excalidrawlib` file | pass — 1 056 bytes |
| The app's keyboard shortcuts are reachable | pass |
| **The app made no request outside its own origin** | **pass — 26 requests, 0 external** |
| The app requested its fonts from the local build | pass — `app://excalidraw/fonts/…` |

The whole request log was 26 requests: 13 to `app://excalidraw` (the document, four JS chunks, the stylesheet and seven font files) and 13 `file://` reads that the protocol handler performs itself while serving them. **Not one request left the machine.**

Three caveats, for the record:

- **The OS file pickers cannot be automated.** The exercise replaced `showOpenFilePicker` / `showSaveFilePicker` in the renderer with handles backed by real bytes — the same shape the native adapter (D-20) will have. Everything after the picker (the read, the parse, the scene restore, the byte-for-byte write) is the real upstream path.
- **Electron 45 exposes the File System Access API.** Upstream's `browser-fs-access` therefore takes its _modern_ path in the desktop app. PU §4.6 assumes the API is unavailable under Electron; that is not accurate for Electron 45 — both `showOpenFilePicker` and `showSaveFilePicker` are functions in the renderer. It is not a usable substitute for a desktop app either: the picker needs a _trusted_ user gesture (called without one it rejects with `AbortError: The user aborted a request.`), and it yields a web `FileSystemFileHandle` rather than a path — which is exactly what D-19…D-23 replace with native dialogs.
- **The app pauses its persistence while the page is hidden** (`LocalData.isSavePaused()`), so the exercise brings the window to the front first — otherwise the scene assertions would be vacuous.

### 11.5 What still needs a network

Only the cloud features, and they are unreachable or hidden in the desktop build: live collaboration (UI off, D-17), share links (UI off, D-17), the Excalidraw+ library backend, the AI text-to-diagram backend, and the library publish flow. `--mode desktop` loads `.env.desktop` only, so none of them has an endpoint configured; the ones that remain reachable fail with upstream's own error states rather than breaking the editor.

## 12. Related documents

| Document | Contents |
| --- | --- |
| [`UPSTREAM.md`](./UPSTREAM.md) | Pinned commit, branch model, release-line topology, sync procedure, rebase checklist, toolchain + baseline results |
| [`docs/ProjectUnderstanding.md`](../../docs/ProjectUnderstanding.md) | PU — source/target architecture, decision digest, scope matrix, risk register, glossary, traceability matrix |
| [`docs/TaskList.md`](../../docs/TaskList.md) | The 40-task plan, dependencies, acceptance criteria, diff-surface budget, backlog |
| [`docs/getting-started.md`](./docs/getting-started.md) | Prerequisites, first-time setup, test suite, dev-loop and packaged-build walkthroughs, troubleshooting |
