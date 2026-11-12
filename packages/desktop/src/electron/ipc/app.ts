import { ipcMain, nativeTheme, BrowserWindow } from "electron";

import { applyDocumentState } from "../windows";
import { setDocumentDirty } from "../close-guard";
import { openExternalUrl } from "../security";
import { takeStartupFiles } from "../argv";

import type { DesktopTheme } from "../../shared/bridge-contract";

/**
 * App-level IPC handlers — the ones that drive the native chrome rather than
 * the file system (the `desktop:fs:*` family lands in D-21).
 */

/**
 * Applies the renderer's document state to the window title.
 *
 * The dirty state is reported by the renderer (D-25) and is reflected with a
 * leading bullet, so the user can see there are unsaved changes.
 */
export const applyTheme = (theme: unknown): void => {
  const value: DesktopTheme =
    theme === "dark" || theme === "light" || theme === "system"
      ? theme
      : "system";

  nativeTheme.themeSource = value;
};

export const registerAppIpcHandlers = (): void => {
  ipcMain.handle("desktop:app:documentState", (event, state) => {
    const win = BrowserWindow.fromWebContents(event.sender);

    if (!win) {
      return;
    }

    const dirty = state?.dirty === true;

    applyDocumentState(win, {
      name: typeof state?.name === "string" ? state.name : null,
      dirty,
    });

    // The close guard (D-27) needs the same flag: it decides whether the
    // window may close without asking the user first.
    setDocumentDirty(win, dirty);
  });

  ipcMain.handle("desktop:app:theme", (_event, theme) => {
    applyTheme(theme);
  });

  // The files the app was launched with (D-26). The renderer pulls them
  // once, at boot; after that they are gone.
  ipcMain.handle("desktop:app:startupFiles", () => {
    return takeStartupFiles();
  });

  // The renderer may only ask the operating system to open a link; the
  // allowlist is applied here, in the main process.
  ipcMain.handle("desktop:shell:openExternal", (_event, url) => {
    void openExternalUrl(typeof url === "string" ? url : "");
  });
};
