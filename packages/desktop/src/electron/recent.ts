/**
 * The recent-files mirror (D-28).
 *
 * The list itself belongs to the renderer — it lives in the app's
 * `localStorage`, beside the rest of the app state. The **native** Recent
 * submenu, on the other hand, is built by the main process, which cannot
 * read the renderer's storage.
 *
 * So the renderer hands its list over (`bridge.setRecentFiles`) and the main
 * process keeps a mirror of it, which is what the menu is built from.
 */
import type { DesktopRecentFile } from "../shared/bridge-contract";

/**
 * The mirrored list, newest first.
 *
 * It is a copy, not a reference: the renderer owns the list, and the main
 * process must not be able to change it.
 */
let recentFiles: DesktopRecentFile[] = [];

/**
 * Replaces the mirror with the renderer's list.
 */
export const setRecentFiles = (files: DesktopRecentFile[]): void => {
  recentFiles = files.map((file) => ({ ...file }));
};

/**
 * The mirrored list, newest first.
 */
export const getRecentFiles = (): DesktopRecentFile[] =>
  recentFiles.map((file) => ({ ...file }));

/**
 * Empties the mirror.
 *
 * The renderer owns the list, so this only clears what the main process
 * shows; the renderer clears its own copy when it hears the
 * `file:clearRecents` command.
 */
export const clearRecentFiles = (): void => {
  recentFiles = [];
};
