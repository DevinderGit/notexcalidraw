/**
 * The recent-files list (D-28).
 *
 * The list is kept by the **renderer**: it lives in the app's `localStorage`,
 * beside the rest of the app state, and the editor's own file flows are what
 * fill it. This module holds the parts that do not care where the list is
 * stored — the least-recently-used bookkeeping and the (defensive) reading
 * of what was stored — plus the seam through which the app is told about a
 * file that was opened or saved.
 *
 * The native File ▸ Recent submenu is built by the **main** process, so the
 * renderer hands its list over (`bridge.setRecentFiles`) and the main
 * process mirrors it.
 */
import type { DesktopRecentFile } from "../shared/bridge-contract";

/**
 * How many documents the list holds.
 *
 * Ten is what a desktop application shows in its recent list; beyond that,
 * the oldest entries are of no use to anybody.
 */
export const MAX_RECENT_FILES = 10;

/**
 * A file the app opened or saved.
 */
export interface RecentFileCandidate {
  /** Absolute path on disk. */
  path: string;
  /** File name including extension. */
  name: string;
  /** Extension without a leading dot. */
  ext: string;
}

/**
 * Puts a file at the front of the list.
 *
 * The list is a least-recently-used list: the newest entry comes first, an
 * entry that is already in the list moves to the front instead of being
 * duplicated, and the oldest entries fall off the end.
 */
export const mergeRecentFile = (
  files: DesktopRecentFile[],
  file: DesktopRecentFile,
  max: number = MAX_RECENT_FILES,
): DesktopRecentFile[] => {
  const without = files.filter((entry) => entry.path !== file.path);

  return [file, ...without].slice(0, max);
};

/**
 * Reads the list out of storage.
 *
 * Anything that is not a well-formed entry is ignored: one corrupt entry
 * must not take the whole list down with it.
 */
export const parseRecentFiles = (raw: string | null): DesktopRecentFile[] => {
  if (!raw) {
    return [];
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    // The stored value is not JSON at all — there is nothing to recover.
    return [];
  }

  if (!Array.isArray(parsed)) {
    return [];
  }

  return parsed
    .flatMap((entry): DesktopRecentFile[] => {
      if (typeof entry !== "object" || entry === null) {
        return [];
      }

      const { path, name, ext, ts } = entry as Partial<DesktopRecentFile>;

      if (typeof path !== "string" || !path) {
        return [];
      }

      return [
        {
          path,
          name:
            typeof name === "string" && name
              ? name
              : path.split(/[\\/]/).pop() ?? path,
          ext: typeof ext === "string" ? ext : "",
          ts: typeof ts === "number" && Number.isFinite(ts) ? ts : 0,
        },
      ];
    })
    .slice(0, MAX_RECENT_FILES);
};

/**
 * Writes the list out for storage.
 */
export const serializeRecentFiles = (files: DesktopRecentFile[]): string =>
  JSON.stringify(files);

let recentFileRecorder: ((file: RecentFileCandidate) => void) | null = null;

/**
 * Registers the listener that is told about every file the app opens or
 * saves.
 *
 * The app registers it to keep the recent-files list; the desktop package
 * itself only knows that *something* opened or saved a file.
 */
export const setRecentFileRecorder = (
  recorder: ((file: RecentFileCandidate) => void) | null,
): void => {
  recentFileRecorder = recorder;
};

/**
 * Reports a file that was opened or saved.
 */
export const reportRecentFile = (file: RecentFileCandidate): void => {
  recentFileRecorder?.(file);
};
