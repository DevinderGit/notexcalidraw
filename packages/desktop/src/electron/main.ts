/**
 * Electron main process.
 *
 * `process.argv` contract — consumed by **D-26** (open-with / file associations):
 *
 *   - **Packaged** (`app.isPackaged === true`): `argv[0]` is the path of the
 *     installed executable. Any file to open follows it, possibly after
 *     Chromium or app flags.
 *   - **Development** (`electron . <file>`): `argv[0]` is the Electron binary
 *     and `argv[1]` is the app directory (`.`); file paths to open follow.
 *
 * D-26 adds `collectFilesFromArgv()` to filter the arguments down to the
 * supported extensions (PU §4.8), and forwards them to the already-running
 * instance through the `second-instance` event.
 */
import { app, BrowserWindow } from "electron";

import {
  registerAppProtocol,
  registerAppSchemePrivileges,
  resolveWebappRoot,
} from "./protocol";
import { registerAppIpcHandlers } from "./ipc/app";
import { authorisePath, registerFsIpcHandlers } from "./ipc/fs";
import { collectFilesFromArgv, setStartupFiles } from "./argv";
import { installCloseGuard, registerCloseGuardIpc } from "./close-guard";
import { installApplicationMenu } from "./menu";
import { applyPermissionPolicy } from "./security";
import { createMainWindow } from "./windows";

// Chromium reads the privileged-scheme list while the browser process starts
// up, so this has to happen at module top level — before `app.whenReady()`.
// A late registration would be silently ignored and `app://` would not be a
// standard, secure origin.
registerAppSchemePrivileges();

/**
 * Only one instance of the app may run at a time. A second launch focuses the
 * existing window instead of starting a second copy. D-26 additionally
 * forwards the second launch's file arguments to the running window.
 */
const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    const [win] = BrowserWindow.getAllWindows();

    // A second launch with a file open hands it to the running window
    // (D-26), the same way a double-clicked file does.
    const files = collectFilesFromArgv(argv);

    if (win) {
      if (files.length) {
        // The files came from the operating system, so the renderer may
        // read them.
        files.forEach((file) => authorisePath(file));

        win.webContents.send("desktop:open-files", files);
      }

      if (win.isMinimized()) {
        win.restore();
      }

      win.focus();
    }
  });

  app.whenReady().then(() => {
    // `protocol.handle` is only available once the browser process is up.
    registerAppProtocol(resolveWebappRoot());
    registerAppIpcHandlers();
    registerFsIpcHandlers();
    registerCloseGuardIpc();
    applyPermissionPolicy();
    const win = createMainWindow();

    // The close guard (D-27). It is installed before anything can close the
    // window, so that a document with unsaved changes is never lost.
    installCloseGuard(win);

    // The files the app was launched with — a double-clicked `.excalidraw`
    // (D-26). The renderer picks them up once, at boot.
    const launched = collectFilesFromArgv(process.argv);

    // The files came from the operating system, so the renderer may read
    // them.
    launched.forEach((file) => authorisePath(file));

    setStartupFiles(launched);

    // The native menu (D-24). It is the app's single dispatch path for the
    // commands it owns: a menu accelerator is handled by the menu, so the
    // editor's own in-page shortcuts for those keys are replaced by menu
    // items that reach the renderer as commands (D-25).
    installApplicationMenu(win);
  });

  app.on("window-all-closed", () => {
    // v1.0 has no macOS menu-bar residency: closing the last window quits.
    app.quit();
  });
}
