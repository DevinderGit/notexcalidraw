/**
 * The frozen `DesktopBridge` contract (PU §5.3).
 *
 * This file is the **single source of truth** for the interface between the
 * Electron main process and the renderer. It is imported by both processes:
 * the preload script implements it, and renderer-side code consumes it.
 *
 * ## Frozen
 *
 * The contract is **frozen from D-10 onward**. New capabilities are *added*,
 * never reshaped — an existing member's name, signature, or semantics do not
 * change. This is what lets renderer code rely on it without version
 * gymnastics.
 *
 * ## Transport mapping
 *
 * | Contract member | Channel |
 * | --- | --- |
 * | `fs.open` / `fs.save` / `fs.readPath` | `desktop:fs:open` / `desktop:fs:save` / `desktop:fs:readPath` (invoke) |
 * | `onMenuCommand` | `desktop:menu` (main → renderer push) |
 * | `openExternal` | `desktop:shell:openExternal` (invoke) |
 * | `setDocumentState` | `desktop:app:documentState` (invoke) |
 * | `onConfirmClose` | `desktop:app:confirmClose` (main → renderer push) + `desktop:app:confirmClose:response` (back) |
 * | `onOpenFiles` | `desktop:open-files` (main → renderer push) |
 * | `getStartupFiles` | `desktop:app:startupFiles` (invoke) |
 * | `getRecentFiles` | `desktop:menu:recent` (invoke) |
 *
 * ## Contract properties
 *
 * - **Cancel is a value, not an exception.** `open`/`save` resolving to `null`
 *   means the user cancelled; the adapter layer translates that into the benign
 *   abort-error shape upstream already treats as cancel.
 * - **Opaque tokens, not paths.** The renderer never learns absolute file paths
 *   as *authority*; it receives opaque tokens whose path mapping lives in a
 *   main-process `HandleRegistry`. Paths do cross the bridge as *data* (for
 *   recents and labels), but privileged writes always resolve through main.
 * - **Push channels are evented.** Menu commands, open-with deliveries and
 *   close negotiation are main → renderer pushes with unsubscribe functions,
 *   shaped for React `useEffect` lifecycles.
 */

/**
 * A native file dialog filter. Mirrors Electron's `dialog.FileFilter` shape,
 * but is defined here so the renderer does not depend on Electron's types.
 */
export interface FileFilter {
  /** Human-readable filter name, e.g. `"Excalidraw files"`. */
  name: string;
  /** Extensions without a leading dot, e.g. `["excalidraw"]`. */
  extensions: string[];
}

/** A file the user picked in a native open dialog. */
export interface OpenResult {
  /** Absolute path on disk. */
  path: string;
  /** File name including extension. */
  name: string;
  /** Extension without a leading dot. */
  ext: string;
  /** Last modification time, in epoch milliseconds. */
  lastModifiedMs: number;
  /** Size in bytes. */
  size: number;
}

/**
 * Opaque handle to a file the main process has write access to. The renderer
 * passes it back to `fs.save` to overwrite the file silently, without a
 * dialog. It carries no authority of its own.
 */
export type DesktopFileHandleToken = string;

/** The outcome of a native save. */
export interface SaveResult {
  /** Absolute path that was written. */
  path: string;
  /** File name including extension. */
  name: string;
  /** Token to pass back to `fs.save` for a silent overwrite. */
  token: DesktopFileHandleToken;
}

/** A recently opened document, as shown in the native Recent submenu. */
export interface DesktopRecentFile {
  path: string;
  name: string;
  ext: string;
  /** Epoch milliseconds of the last open/save. */
  ts: number;
}

/**
 * Commands the native application menu can dispatch into the renderer.
 *
 * `file:clearRecents` was added in D-24, when the native menu grew its
 * "Clear Recent Files" entry. PU §5.3 permits *additions* — no existing
 * member's name, signature or semantics changed.
 */
export type MenuCommandId =
  | "file:new"
  | "file:open"
  | "file:save"
  | "file:saveAs"
  | "file:exportImage"
  | "file:clearRecents"
  | "help:about";

/**
 * The renderer's colour theme, mirrored into the native chrome so the Windows
 * title bar matches the app (PU §5.7).
 */
export type DesktopTheme = "light" | "dark" | "system";

/**
 * The bridge exposed on `window.excalidrawDesktop`.
 */
export interface DesktopBridge {
  /** static identity */
  readonly isDesktop: true;
  readonly platform: "win32" | "darwin" | "linux";
  readonly appVersion: string;
  /** file system */
  fs: {
    /**
     * Opens files in a native dialog.
     *
     * The result carries the picked files' **metadata only** — the bytes
     * travel in a separate `readPath` call. That keeps the open response
     * small, and it gives the open-with flow (D-26) and the recent-files
     * flow (D-28) the same read path.
     */
    open(opts: {
      filters: FileFilter[];
      multiSelections?: boolean;
    }): Promise<OpenResult[] | null>; // null = user cancelled
    save(opts: {
      contents: Uint8Array;
      filters: FileFilter[];
      defaultPath?: string;
      /** existing handle → overwrite silently (true Save) */
      token?: string;
    }): Promise<SaveResult | null>;
    /**
     * Reads a file the user picked (or the app was asked to open).
     *
     * The main process refuses paths it has not authorised, so this cannot be
     * used to read arbitrary files off the disk.
     *
     * The result carries the **token** of the file: the main process minted
     * one for every path it let the renderer read, and handing it back with
     * the next save overwrites that file in place, with no dialog (D-26).
     */
    readPath(path: string): Promise<{
      data: Uint8Array;
      name: string;
      lastModifiedMs: number;
      token?: string;
    }>;
  };
  /** native menu → renderer command dispatch */
  onMenuCommand(handler: (command: MenuCommandId) => void): () => void;
  /** shell */
  openExternal(url: string): void; // main allowlists https: only
  /** window state */
  setDocumentState(state: { name: string | null; dirty: boolean }): void;
  /**
   * Mirror the renderer's colour theme into the native chrome (D-11).
   *
   * Added after the contract was frozen in D-10. PU §5.3 permits *additions* —
   * "new capabilities are added, never reshaped" — and no existing member is
   * changed by this one.
   */
  setTheme(theme: DesktopTheme): void;
  /** close-flow negotiation (D-27) */
  onConfirmClose(
    handler: () => Promise<"save" | "discard" | "cancel">,
  ): () => void;
  /** open-with delivery, running instance: main → renderer push (second-instance argv) */
  onOpenFiles(handler: (paths: string[]) => void): () => void;
  /** open-with delivery, cold start: renderer pulls once during bootstrap (D-26) */
  getStartupFiles(): Promise<string[]>;
  /**
   * The recent files, as the main process has them (D-24/D-28).
   *
   * The list itself belongs to the renderer; the main process mirrors it (see
   * `setRecentFiles`), because the native Recent submenu is built there.
   */
  getRecentFiles(): Promise<DesktopRecentFile[]>;
  /**
   * Hands the renderer's recent-files list to the main process (D-28).
   *
   * Added after the contract was frozen in D-10. PU §5.3 permits *additions* —
   * "new capabilities are added, never reshaped" — and no existing member is
   * changed by this one.
   *
   * The recent files are kept by the renderer (they live in the app's
   * `localStorage`, beside the rest of the app state), but the **native**
   * Recent submenu is built by the main process — so the renderer hands its
   * list over, and the main process mirrors it.
   */
  setRecentFiles(files: DesktopRecentFile[]): void;
}
