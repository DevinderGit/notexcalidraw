import { promises as fs } from "node:fs";
import path from "node:path";

import { app, BrowserWindow, dialog, ipcMain } from "electron";

import { handleRegistry } from "./handles";

import type { FileFilter, OpenResult } from "../../shared/bridge-contract";

/**
 * The file-system IPC (D-21).
 *
 * Three channels back the `fs` member of the frozen bridge contract:
 *
 * | Channel | Payload | Result |
 * | --- | --- | --- |
 * | `desktop:fs:open` | `{ filters, multiSelections }` | `OpenResult[]`, or `null` when the user cancelled |
 * | `desktop:fs:save` | `{ contents, filters, defaultPath, token }` | `{ path, name, token }`, or `{ canceled: true }` |
 * | `desktop:fs:readPath` | a path | `{ data, name, lastModifiedMs }` |
 *
 * **The bytes travel in their own call.** `open` answers with the metadata of
 * the picked files only; the contents are fetched with `readPath`. That keeps
 * the open response small, and it gives the open-with flow (D-26) and the
 * recent-files flow (D-28) the same read path.
 */

/**
 * The paths the renderer is allowed to read.
 *
 * The renderer may only read a file the user has picked in a dialog, or one
 * the app has been asked to open. Without this, `readPath` would be an
 * arbitrary-file-read primitive for the page.
 */
const authorisedPaths = new Set<string>();

/**
 * Authorises a path for reading.
 *
 * The dialogs authorise what they return on their own. D-26 (a file handed to
 * the app on the command line) and D-28 (a file picked from the recent
 * list) call this for the paths they introduce.
 */
export const authorisePath = (target: string): void => {
  if (target) {
    authorisedPaths.add(target);
  }
};

/**
 * The file types the Windows jump list shows.
 *
 * Only the formats the app can actually open belong there — a PNG export is
 * not a document.
 */
const RECENT_DOCUMENT_EXTENSIONS = new Set([".excalidraw", ".excalidrawlib"]);

/**
 * The documents **this app** has opened or saved, most recent first.
 *
 * The operating system keeps a recent-items list of its own, and on Windows
 * `app.getRecentDocuments()` reads *that* list — which is every file the
 * user has opened anywhere, not the app's own documents. The app therefore
 * keeps its own list, and D-28 makes it persistent (the in-app recents).
 */
const recentDocuments: string[] = [];

/**
 * The app's own recent documents, most recent first.
 */
export const getRecentDocuments = (): string[] => [...recentDocuments];

/**
 * Forgets the app's recent documents.
 */
export const clearRecentDocuments = (): void => {
  recentDocuments.length = 0;
};

/**
 * Adds the documents the user just worked with to the OS jump list and to
 * the app's own list.
 */
const addToRecentDocuments = (paths: string[]): void => {
  for (const target of paths) {
    if (RECENT_DOCUMENT_EXTENSIONS.has(path.extname(target).toLowerCase())) {
      app.addRecentDocument(target);

      const existing = recentDocuments.indexOf(target);

      if (existing !== -1) {
        recentDocuments.splice(existing, 1);
      }

      recentDocuments.unshift(target);
    }
  }
};

/**
 * The window a dialog should belong to.
 *
 * The request comes from a renderer, so its own window is the right parent;
 * the fallback covers a request that did not come from a window.
 */
const resolveWindow = (
  event: Electron.IpcMainInvokeEvent,
): BrowserWindow | null =>
  BrowserWindow.fromWebContents(event.sender) ??
  BrowserWindow.getAllWindows()[0] ??
  null;

/**
 * Validates the native filters.
 *
 * Electron throws on a malformed filter, so the shape is checked here — the
 * preload sanitises too, but the main process never trusts the renderer.
 */
const validateFilters = (value: unknown): FileFilter[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((filter) => {
    if (typeof filter !== "object" || filter === null) {
      return [];
    }

    const { name, extensions } = filter as Partial<FileFilter>;

    if (typeof name !== "string" || !name) {
      return [];
    }

    if (!Array.isArray(extensions)) {
      return [];
    }

    const clean = extensions.filter(
      (extension): extension is string =>
        typeof extension === "string" && extension.length > 0,
    );

    return clean.length ? [{ name, extensions: clean }] : [];
  });
};

/**
 * The bytes to write.
 *
 * Anything that is not a byte array becomes an empty file rather than
 * something the main process has to guess about.
 */
const toBytes = (value: unknown): Uint8Array => {
  if (value instanceof Uint8Array) {
    return value;
  }

  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }

  return new Uint8Array();
};

/**
 * Registers the file-system channels.
 */
export const registerFsIpcHandlers = (): void => {
  ipcMain.handle(
    "desktop:fs:open",
    async (
      event,
      payload: { filters?: unknown; multiSelections?: unknown },
    ) => {
      const win = resolveWindow(event);

      const filters = validateFilters(payload?.filters);

      const multiSelections = payload?.multiSelections === true;

      const result = await dialog.showOpenDialog(win as BrowserWindow, {
        properties: multiSelections
          ? (["openFile", "multiSelections"] as const)
          : (["openFile"] as const),
        filters,
      });

      if (result.canceled || result.filePaths.length === 0) {
        // the user dismissed the dialog
        return null;
      }

      const files: OpenResult[] = [];

      for (const target of result.filePaths) {
        const stat = await fs.stat(target);

        files.push({
          path: target,
          name: path.basename(target),
          ext: path.extname(target).replace(/^\./, ""),
          lastModifiedMs: stat.mtimeMs,
          size: stat.size,
        });

        authorisePath(target);
      }

      addToRecentDocuments(result.filePaths);

      return files;
    },
  );

  ipcMain.handle(
    "desktop:fs:save",
    async (
      event,
      payload: {
        contents?: unknown;
        filters?: unknown;
        defaultPath?: unknown;
        token?: unknown;
      },
    ) => {
      const win = resolveWindow(event);

      const contents = toBytes(payload?.contents);

      const filters = validateFilters(payload?.filters);

      const defaultPath =
        typeof payload?.defaultPath === "string" && payload.defaultPath
          ? payload.defaultPath
          : undefined;

      const token =
        typeof payload?.token === "string" && payload.token
          ? payload.token
          : undefined;

      // A known token means "the document is already bound to a file" — write
      // straight to it, with no dialog. That is the desktop save semantics.
      let target = token ? handleRegistry.resolve(token) : undefined;

      let handleToken = token;

      if (!target) {
        const result = await dialog.showSaveDialog(win as BrowserWindow, {
          defaultPath,
          filters,
        });

        if (result.canceled || !result.filePath) {
          // the user dismissed the dialog
          return { canceled: true };
        }

        target = result.filePath;
      }

      // Path-extension sanity: the editor asks for `<name>.<extension>`, so a
      // location the user typed without an extension gets one (upstream's
      // `fileSave` names its files the same way).
      const extension = defaultPath ? path.extname(defaultPath) : "";

      if (extension && !path.extname(target)) {
        target = `${target}${extension}`;
      }

      await fs.writeFile(target, contents);

      authorisePath(target);

      if (!handleToken) {
        handleToken = handleRegistry.register(target);
      }

      addToRecentDocuments([target]);

      return {
        canceled: false,
        path: target,
        name: path.basename(target),
        token: handleToken,
      };
    },
  );

  ipcMain.handle("desktop:fs:readPath", async (_event, target: unknown) => {
    if (typeof target !== "string" || !target) {
      throw new Error("desktop:fs:readPath — a path is required");
    }

    if (!authorisedPaths.has(target)) {
      throw new Error(
        `desktop:fs:readPath — the path was not opened by the user: ${target}`,
      );
    }

    const data = await fs.readFile(target);

    const stat = await fs.stat(target);

    // The path was authorised to be read, so the document can be bound to
    // it: the token lets the next save overwrite the file in place, with no
    // dialog (D-26).
    const token = handleRegistry.register(target);

    return {
      data: new Uint8Array(data),
      name: path.basename(target),
      lastModifiedMs: stat.mtimeMs,
      token,
    };
  });
};
