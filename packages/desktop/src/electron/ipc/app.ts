import { ipcMain, nativeTheme, BrowserWindow } from "electron";

import { applyDocumentState } from "../windows";
import { setDocumentDirty } from "../close-guard";
import { getRecentFiles, setRecentFiles } from "../recent";
import { refreshApplicationMenu } from "../menu";
import { openExternalUrl } from "../security";
import { takeStartupFiles } from "../argv";

import type {
  DesktopRecentFile,
  DesktopTheme,
} from "../../shared/bridge-contract";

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

/**
 * The recent files, as they arrive from the renderer.
 *
 * The renderer is sandboxed, so nothing it sends is taken at face value: a
 * malformed entry is dropped rather than shown in the menu.
 */
const sanitizeRecentFiles = (value: unknown): DesktopRecentFile[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((entry): DesktopRecentFile[] => {
    if (typeof entry !== "object" || entry === null) {
      return [];
    }

    const file = entry as Partial<DesktopRecentFile>;

    if (typeof file.path !== "string" || !file.path) {
      return [];
    }

    return [
      {
        path: file.path,
        name: typeof file.name === "string" ? file.name : file.path,
        ext: typeof file.ext === "string" ? file.ext : "",
        ts:
          typeof file.ts === "number" && Number.isFinite(file.ts) ? file.ts : 0,
      },
    ];
  });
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

  // The recent files (D-28). The list itself belongs to the renderer; the
  // main process keeps a mirror of it, because the native Recent submenu is
  // built here.
  ipcMain.handle("desktop:menu:recent", () => {
    return getRecentFiles();
  });

  ipcMain.on("desktop:menu:recent:set", (event, files: unknown) => {
    const win = BrowserWindow.fromWebContents(event.sender);

    if (!win) {
      return;
    }

    setRecentFiles(sanitizeRecentFiles(files));

    // The Recent submenu is built from the mirror, so the menu has to be
    // rebuilt whenever the list changes.
    refreshApplicationMenu(win);
  });
};
