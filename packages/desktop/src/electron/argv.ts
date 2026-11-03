import { existsSync } from "node:fs";
import path from "node:path";

/**
 * The file types the app can open (PU §4.8).
 *
 * The scene formats and the images a scene can be embedded in. A file the
 * app cannot make sense of is left alone rather than opened and rejected.
 */
export const OPENABLE_EXTENSIONS = new Set([
  ".excalidraw",
  ".excalidrawlib",
  ".png",
  ".svg",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".bmp",
  ".ico",
  ".avif",
  ".jfif",
]);

/**
 * The files the app was launched with (D-26).
 *
 * Windows passes the path of a double-clicked file to the app. The argument
 * list also carries the executable, and — in development — the app directory,
 * plus whatever flags the shell or Electron added, so the arguments are
 * filtered by extension *and* by existence.
 */
export const collectFilesFromArgv = (argv: string[]): string[] => {
  const files: string[] = [];

  // argv[0] is the executable (the Electron binary in development).
  for (const entry of argv.slice(1)) {
    if (!entry || entry.startsWith("-")) {
      continue;
    }

    const extension = path.extname(entry).toLowerCase();

    if (!OPENABLE_EXTENSIONS.has(extension)) {
      continue;
    }

    if (!existsSync(entry)) {
      continue;
    }

    const resolved = path.resolve(entry);

    if (!files.includes(resolved)) {
      files.push(resolved);
    }
  }

  return files;
};

/**
 * The files the app was started with, waiting to be picked up.
 *
 * The renderer pulls them once, at boot (the `desktop:app:startupFiles`
 * channel). After that they are gone — a reload must not reopen them.
 */
let startupFiles: string[] = [];

/**
 * Records the files the app was launched with.
 */
export const setStartupFiles = (files: string[]): void => {
  startupFiles = files;
};

/**
 * The files the app was launched with, and forgets them.
 */
export const takeStartupFiles = (): string[] => {
  const files = startupFiles;

  startupFiles = [];

  return files;
};
