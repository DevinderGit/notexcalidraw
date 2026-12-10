/**
 * Desktop bootstrap.
 *
 * This module is loaded **only inside the Electron shell**: `index.tsx` guards the
 * dynamic import with `window.excalidrawDesktop?.isDesktop`. In a web build the
 * import never runs, and Vite keeps the module in a separate chunk that is never
 * fetched — so the web bundle's critical path is unchanged.
 */
import { registerFileSystemAdapter } from "@excalidraw/excalidraw";

import { createElectronFileSystemAdapter } from "../../packages/desktop/src/renderer/fs-adapter";

import { startRecordingRecentFiles } from "./recentFiles";

/**
 * The `source` written into exported `.excalidraw` files.
 *
 * Excalidraw stamps `window.EXCALIDRAW_EXPORT_SOURCE || window.location.origin`
 * into every export. Left alone, the desktop app would stamp its own origin
 * (`app://excalidraw`), which upstream consumers do not understand. Keeping the
 * upstream source makes exported files interoperable with excalidraw.com (PU §5.4).
 */
const UPSTREAM_EXPORT_SOURCE = "https://excalidraw.com";

export const bootstrapDesktop = () => {
  window.EXCALIDRAW_EXPORT_SOURCE = UPSTREAM_EXPORT_SOURCE;

  // Take over every file flow — open, save, PNG/SVG export, library
  // import/export, image insertion — with the Electron adapter, so they all
  // go through a native dialog and the main process's `fs` instead of the
  // browser's File System Access API (PU §5.4, D-19…D-21).
  //
  // Registered synchronously, before the first paint: the editor cannot open
  // a file before it mounts, but a registration that lands late would let the
  // first file action slip through to the browser path.
  registerFileSystemAdapter(createElectronFileSystemAdapter());

  // The feature detect: this line is printed only when the desktop adapter
  // is in place. A web build never runs this module, so the line's absence
  // is the proof that the web app keeps the browser behaviour.
  console.info("[desktop] the Electron filesystem adapter is registered");

  // D-25: install the native-menu command listener and the document-state
  // reporter (document name + dirty flag → the window title).

  // D-27: the close-flow confirmation handler is installed by the editor
  // itself — `desktop/closeGuard.tsx`, mounted inside the Excalidraw
  // provider by `desktop/menuCommands.tsx`. It cannot be installed here: the
  // handler has to reach the editor's actions, because answering "save" means
  // saving the document, and the save has to be awaited before the window may
  // close.

  // D-28: start recording the files the app opens and saves, so that the
  // recent-files list fills itself. Every file flow of the editor goes
  // through the Electron adapter, so the adapter is what reports them.
  startRecordingRecentFiles();
};

bootstrapDesktop();
