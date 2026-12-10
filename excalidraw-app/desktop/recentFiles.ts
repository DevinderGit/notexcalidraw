/**
 * The recent-files store (D-28).
 *
 * The list of documents the app opened or saved lives in the app's
 * `localStorage`, beside the rest of the app state — so it survives a
 * restart, the way a desktop application's recent list does.
 *
 * The editor's file flows are what fill it: the Electron filesystem adapter
 * reports every file it opens or saves, and this module turns those reports
 * into the list.
 *
 * The **native** File ▸ Recent submenu is built by the main process, which
 * cannot read the renderer's storage — so the list is handed over
 * (`bridge.setRecentFiles`) and the main process mirrors it.
 */
import { STORAGE_KEYS } from "../app_constants";

import {
  mergeRecentFile,
  parseRecentFiles,
  serializeRecentFiles,
  setRecentFileRecorder,
} from "../../packages/desktop/src/renderer/recent-files";

import type { DesktopRecentFile } from "../../packages/desktop/src/shared/bridge-contract";

/**
 * The extensions the list holds.
 *
 * Only the formats the editor can open back as a document — an exported PNG
 * is not a document, and the operating system's own recent list does not
 * carry it either.
 */
const DOCUMENT_EXTENSIONS = new Set(["excalidraw", "excalidrawlib"]);

/**
 * The listeners that are told when the list changes.
 *
 * The in-app recent list (D-28) re-renders from them.
 */
const listeners = new Set<() => void>();

const notify = (): void => {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch (error) {
      console.error("[desktop] a recent-files listener failed", error);
    }
  });
};

/**
 * The list, as it is stored.
 */
export const getRecentFiles = (): DesktopRecentFile[] =>
  parseRecentFiles(
    localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_DESKTOP_RECENT_FILES),
  );

/**
 * Writes the list and hands it to the main process.
 */
const store = (files: DesktopRecentFile[]): void => {
  try {
    localStorage.setItem(
      STORAGE_KEYS.LOCAL_STORAGE_DESKTOP_RECENT_FILES,
      serializeRecentFiles(files),
    );
  } catch (error) {
    // The list is a convenience: a storage that refuses to take it must not
    // take the app down with it.
    console.error("[desktop] the recent files could not be stored", error);
  }

  window.excalidrawDesktop?.setRecentFiles(files);

  notify();
};

/**
 * Adds a document to the list.
 *
 * The list is a least-recently-used list: the newest document comes first,
 * a document that is already in the list moves to the front, and the oldest
 * ones fall off the end.
 */
export const addRecentFile = (file: {
  path: string;
  name: string;
  ext: string;
}): void => {
  // The extension arrives in two shapes — with the dot from the file the
  // operating system handed the app, without it from the open dialog — so
  // it is normalised here.
  const ext = file.ext.replace(/^\./, "").toLowerCase();

  if (!file.path || !DOCUMENT_EXTENSIONS.has(ext)) {
    return;
  }

  store(
    mergeRecentFile(getRecentFiles(), {
      path: file.path,
      name: file.name,
      ext,
      ts: Date.now(),
    }),
  );
};

/**
 * Empties the list.
 */
export const clearRecentFiles = (): void => {
  store([]);
};

/**
 * Hands the stored list to the main process.
 *
 * The native Recent submenu is built there, and it is built long before the
 * renderer has opened anything — so the list is offered as soon as the
 * desktop code is up.
 */
export const syncRecentFilesToMain = (): void => {
  window.excalidrawDesktop?.setRecentFiles(getRecentFiles());
};

/**
 * Subscribes to the list changing.
 */
export const onRecentFilesChanged = (listener: () => void): (() => void) => {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
};

/**
 * Starts recording the files the app opens and saves.
 *
 * The Electron filesystem adapter is the one that knows: every file flow of
 * the editor goes through it.
 */
export const startRecordingRecentFiles = (): void => {
  setRecentFileRecorder(addRecentFile);
};
