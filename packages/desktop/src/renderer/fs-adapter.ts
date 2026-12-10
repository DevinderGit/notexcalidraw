/**
 * The renderer-side Electron filesystem adapter (D-20).
 *
 * It implements the `FileSystemAdapter` seam (PU §5.4) on top of the desktop
 * bridge, so that **every** file flow in the editor — opening a scene,
 * saving it, exporting a PNG or an SVG, importing and exporting a library,
 * inserting an image — goes through a native dialog and the main process's
 * `fs`, instead of the browser's File System Access API.
 *
 * The adapter is deliberately dumb: it owns no file logic. It maps the
 * editor's vocabulary (MIME-type keys, scene names, blobs) onto the bridge's
 * vocabulary (native filters, byte arrays, opaque tokens) and back.
 */
import { IMAGE_MIME_TYPES, MIME_TYPES } from "@excalidraw/common";

import { blobToArrayBuffer } from "@excalidraw/excalidraw/data/blob";

import type {
  FileSystemAdapter,
  OpenOptions,
  SaveOptions,
} from "@excalidraw/excalidraw/data/filesystem";

import {
  directoryOf,
  extensionFamily,
  joinPath,
  LAST_DIRECTORY_STORAGE_KEY,
  parseLastDirectories,
  serializeLastDirectories,
} from "./last-directory";
import { reportRecentFile } from "./recent-files";

import type {
  DesktopBridge,
  FileFilter,
  OpenResult,
} from "../shared/bridge-contract";

/**
 * The file-extension to put in a native filter, per MIME-type key.
 *
 * `MIME_TYPES` is keyed by extension, with two exceptions that are *not*
 * file extensions but upstream's names for "a scene embedded in a PNG/SVG" —
 * those files are named `*.excalidraw.png` / `*.excalidraw.svg`, so the
 * extension the file dialog must offer is `png` / `svg`.
 */
const FILE_EXTENSION_BY_MIME_KEY: Record<string, string> = {
  excalidraw: "excalidraw",
  excalidrawlib: "excalidrawlib",
  "excalidraw.png": "png",
  "excalidraw.svg": "svg",
  ...Object.fromEntries(Object.keys(IMAGE_MIME_TYPES).map((key) => [key, key])),
};

/**
 * The filters a scene open/save offers.
 *
 * `.excalidraw` is the scene itself; PNG and SVG are the scene-embedded
 * variants (`*.excalidraw.png`, `*.excalidraw.svg`), which are ordinary
 * PNG/SVG files as far as the dialog is concerned.
 */
export const SCENE_FILE_FILTERS: FileFilter[] = [
  { name: "Excalidraw files", extensions: ["excalidraw"] },
  { name: "PNG", extensions: ["png"] },
  { name: "SVG", extensions: ["svg"] },
  { name: "All files", extensions: ["*"] },
];

/**
 * The filters an image open offers — the image types the editor can insert.
 */
export const IMAGE_FILE_FILTERS: FileFilter[] = [
  {
    name: "Images",
    extensions: [
      ...Object.keys(IMAGE_MIME_TYPES).flatMap((key) =>
        key === "jpg" ? ["jpg", "jpeg"] : [key],
      ),
    ],
  },
  { name: "All files", extensions: ["*"] },
];

/**
 * The extension of a path, without the dot.
 *
 * Windows paths use backslashes, so the separator is handled both ways.
 */
export const extensionOf = (path: string): string => {
  const name = path.split(/[\\/]/).pop() ?? path;
  const dot = name.lastIndexOf(".");

  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

/**
 * The MIME type of a file, from its extension.
 *
 * Falls back to a binary type for extensions the editor does not know, which
 * is what the browser would do with an unknown file.
 */
export const mimeFromExtension = (ext: string): string => {
  const normalized = ext.replace(/^\./, "").toLowerCase();

  if (normalized === "jpeg") {
    return MIME_TYPES.jpg;
  }

  const known = MIME_TYPES as Record<string, string | undefined>;

  return known[normalized] ?? MIME_TYPES.binary;
};

/**
 * The filters for an open dialog.
 *
 * With no extension requested, the editor is opening a *scene* — upstream is
 * deliberately permissive there ("Be over-permissive until
 * https://bugs.webkit.org/show_bug.cgi?id=34442 gets resolved. Else, iOS users
 * cannot open `.excalidraw` files"), so the scene filters are offered.
 */
export const buildOpenFilters = (extensions?: string[]): FileFilter[] => {
  if (!extensions?.length) {
    return SCENE_FILE_FILTERS;
  }

  const mapped = extensions
    .map((key) => FILE_EXTENSION_BY_MIME_KEY[key])
    .filter((extension): extension is string => !!extension);

  if (!mapped.length) {
    return SCENE_FILE_FILTERS;
  }

  const isImageOnly = extensions.every((key) => key in IMAGE_MIME_TYPES);

  return [
    {
      name: isImageOnly ? "Images" : "Files",
      extensions: mapped.flatMap((extension) =>
        extension === "jpg" ? ["jpg", "jpeg"] : [extension],
      ),
    },
    { name: "All files", extensions: ["*"] },
  ];
};

/**
 * The filters for a save dialog.
 *
 * A scene save offers the scene formats; a PNG/SVG export offers only its own
 * format, so the user cannot save a PNG as something else by accident.
 */
export const buildSaveFilters = (extension: string): FileFilter[] => {
  switch (extension) {
    case "png":
    case "excalidraw.png":
      return [
        { name: "PNG", extensions: ["png"] },
        { name: "All files", extensions: ["*"] },
      ];
    case "svg":
    case "excalidraw.svg":
      return [
        { name: "SVG", extensions: ["svg"] },
        { name: "All files", extensions: ["*"] },
      ];
    case "excalidrawlib":
      return [
        { name: "Excalidraw library files", extensions: ["excalidrawlib"] },
        { name: "All files", extensions: ["*"] },
      ];
    default:
      return SCENE_FILE_FILTERS;
  }
};

/**
 * The cancellation error the browser's own file API raises when the user
 * dismisses the dialog.
 *
 * Upstream treats an `AbortError` as a benign cancellation — it shows no
 * toast and logs no error — so the adapter must raise exactly this shape.
 */
export const createCancelError = (): DOMException =>
  new DOMException("The user aborted a request.", "AbortError");

/**
 * What the adapter remembers about a file it handed to the editor.
 *
 * The editor copies the `handle` property off the file it is given (see
 * `loadSceneOrLibraryFromBlob`), and `normalizeFile` recreates the file for
 * `.excalidraw`/`.excalidrawlib` — which is why the metadata is also kept
 * here, keyed by the file itself.
 */
export interface HandleMeta {
  /** Absolute path on disk, as data (never as authority). */
  path: string;
  /** File name including extension. */
  name: string;
  /** Extension without a leading dot. */
  ext: string;
  /** Main-process handle token, when the document is bound to a file. */
  token: string;
}

const handleMeta = new WeakMap<File, HandleMeta>();

/**
 * The metadata the adapter recorded for a file, if any.
 */
export const getHandleMeta = (file: File): HandleMeta | undefined =>
  handleMeta.get(file);

const isDesktopHandle = (
  handle: unknown,
): handle is {
  kind: "file";
  name: string;
  isFile: true;
  isDesktopHandle: true;
  token: string;
} =>
  !!handle &&
  typeof handle === "object" &&
  (handle as { isDesktopHandle?: unknown }).isDesktopHandle === true;

/**
 * The token of a desktop handle, or an empty string when the document is not
 * bound to a file (or the handle is the browser's own).
 */
const tokenOf = (handle: unknown): string =>
  isDesktopHandle(handle) ? handle.token : "";

/**
 * Builds the desktop handle the editor treats as "the file this document is
 * bound to".
 */
const createDesktopHandle = (
  name: string,
  token: string,
): FileSystemFileHandle =>
  ({
    kind: "file",
    name,
    isFile: true,
    isDesktopHandle: true,
    token,
  } as unknown as FileSystemFileHandle);

const getBridge = (): DesktopBridge => {
  const bridge = window.excalidrawDesktop;

  if (!bridge) {
    throw new Error(
      "[desktop] the Electron filesystem adapter needs the desktop bridge",
    );
  }

  return bridge;
};

/**
 * The folder the user last saved this kind of file in (D-29).
 */
const lastDirectoryFor = (extension: string): string => {
  try {
    const directories = parseLastDirectories(
      localStorage.getItem(LAST_DIRECTORY_STORAGE_KEY),
    );

    return directories[extensionFamily(extension)] ?? "";
  } catch {
    // A storage that refuses to be read must not break the save.
    return "";
  }
};

/**
 * Remembers the folder a file was just written to (D-29).
 */
const rememberLastDirectory = (extension: string, path: string): void => {
  const directory = directoryOf(path);

  if (!directory) {
    return;
  }

  try {
    const directories = parseLastDirectories(
      localStorage.getItem(LAST_DIRECTORY_STORAGE_KEY),
    );

    directories[extensionFamily(extension)] = directory;

    localStorage.setItem(
      LAST_DIRECTORY_STORAGE_KEY,
      serializeLastDirectories(directories),
    );
  } catch (error) {
    // The directory memory is a convenience, not a promise.
    console.error("[desktop] the last directory could not be stored", error);
  }
};

/**
 * Reconstructs the `File` the editor expects from a picked file.
 *
 * The `name`, the MIME type and the modification time all come from the
 * file on disk, so the editor sees exactly what it would have seen in the
 * browser.
 */
export const fileFromOpenResult = (
  result: OpenResult,
  data: Uint8Array,
  lastModifiedMs: number,
): File => {
  // `slice()` copies into a plain ArrayBuffer, which is what `File` accepts.
  const file = new File([data.slice()], result.name, {
    type: mimeFromExtension(result.ext),
    lastModified: lastModifiedMs,
  });

  return file;
};

/**
 * Attaches the desktop handle to a file.
 *
 * The editor reads `file.handle` to learn which document a scene is bound to
 * (`loadSceneOrLibraryFromBlob`), so the desktop handle goes there. The
 * handle carries the main-process token, which is what lets the next save
 * overwrite the file in place, with no dialog.
 */
const attachDesktopHandle = (file: File, meta: HandleMeta): File => {
  handleMeta.set(file, meta);

  Object.defineProperty(file, "handle", {
    value: createDesktopHandle(meta.name, meta.token),
    configurable: true,
  });

  Object.defineProperty(file, "__desktopToken", {
    value: meta.token,
    configurable: true,
  });

  return file;
};

/**
 * Reads a file the app already knows about — one the operating system
 * handed it, or one the user picked (D-26).
 *
 * The result is a `File` the editor can load, with the desktop handle
 * attached, so the document that comes out of it is bound to the file on
 * disk.
 */
export const readDesktopFile = async (
  bridge: DesktopBridge,
  path: string,
): Promise<File> => {
  const { data, name, lastModifiedMs, token } = await bridge.fs.readPath(path);

  const extension = name.slice(name.lastIndexOf("."));

  return attachDesktopHandle(
    fileFromOpenResult(
      {
        path,
        name,
        ext: extension.startsWith(".") ? extension.slice(1) : extension,
        lastModifiedMs,
        size: data.length,
      },
      data,
      lastModifiedMs,
    ),
    { path, name, ext: extension, token: token ?? "" },
  );
};

/**
 * How a save ended.
 */
export interface SaveOutcome {
  /** Whether the file was actually written. */
  saved: boolean;
  /**
   * The sequence number of the save, assigned when the save **started**.
   *
   * The number is what lets a listener tell its own save from another one:
   * a save that was already in flight when the listener armed carries a
   * lower number, so it cannot be mistaken for the save it is waiting for.
   */
  seq: number;
}

/** The number of the last save that started. */
let saveSeq = 0;

const saveOutcomeListeners = new Set<(outcome: SaveOutcome) => void>();

/**
 * The sequence number of the last save that started.
 *
 * Read this *before* starting a save, then wait for the outcome with the
 * higher number — see {@link onSaveOutcome}.
 */
export const getSaveSeq = (): number => saveSeq;

/**
 * Subscribes to the outcome of every save.
 *
 * The close flow (D-27) needs to know that the file has really been written
 * before the window may go. The editor's save action is fire-and-forget —
 * `executeAction` does not await it — so the write is observed here, where it
 * actually happens.
 */
export const onSaveOutcome = (
  listener: (outcome: SaveOutcome) => void,
): (() => void) => {
  saveOutcomeListeners.add(listener);

  return () => {
    saveOutcomeListeners.delete(listener);
  };
};

/**
 * Announces how a save ended.
 */
const publishSaveOutcome = (outcome: SaveOutcome): void => {
  saveOutcomeListeners.forEach((listener) => {
    try {
      listener(outcome);
    } catch (error) {
      // A broken listener must not break the save.
      console.error("[desktop] a save-outcome listener failed", error);
    }
  });
};

/**
 * A file the app should open next, instead of asking the user for one.
 *
 * The operating system can hand the app a file (a double-clicked scene, D-26).
 * Queuing it lets the *editor's own* open flow deal with it — the same action,
 * the same confirmation, the same file handle — instead of the shell
 * re-implementing the scene loading.
 */
let queuedFile: File | null = null;

/**
 * Queues a file for the next open.
 */
export const queueDesktopFile = (file: File): void => {
  queuedFile = file;
};

/**
 * Creates the adapter that takes over every file flow of the editor.
 *
 * The bridge is a parameter so the adapter can be exercised without a
 * running Electron app; by default it is the one the preload exposed.
 */
export const createElectronFileSystemAdapter = (
  bridge: DesktopBridge = getBridge(),
): FileSystemAdapter => ({
  open: async (opts: OpenOptions): Promise<File | File[]> => {
    if (queuedFile) {
      const file = queuedFile;

      queuedFile = null;

      // The file was handed to the app by the operating system (D-26), so it
      // belongs in the recent files just as much as one the user picked.
      const meta = getHandleMeta(file);

      if (meta) {
        reportRecentFile({ path: meta.path, name: meta.name, ext: meta.ext });
      }

      return opts.multiple ? [file] : file;
    }

    const results = await bridge.fs.open({
      filters: buildOpenFilters(opts.extensions),
      multiSelections: !!opts.multiple,
    });

    if (results === null) {
      // the user dismissed the dialog
      throw createCancelError();
    }

    const files: File[] = [];

    for (const result of results) {
      const { data, lastModifiedMs, token } = await bridge.fs.readPath(
        result.path,
      );

      reportRecentFile({
        path: result.path,
        name: result.name,
        ext: result.ext,
      });

      files.push(
        attachDesktopHandle(fileFromOpenResult(result, data, lastModifiedMs), {
          path: result.path,
          name: result.name,
          ext: result.ext,
          token: token ?? "",
        }),
      );
    }

    return opts.multiple ? files : files[0];
  },

  save: async (
    blob: Blob | Promise<Blob>,
    opts: SaveOptions,
  ): Promise<FileSystemFileHandle | null> => {
    // The number is claimed before the first `await`, so the order of the
    // numbers is the order in which the saves started.
    const seq = ++saveSeq;

    try {
      // upstream's own helper: it prefers `Blob.arrayBuffer()` and falls back
      // to a `FileReader`, so it works in every environment the editor runs in.
      const contents = new Uint8Array(await blobToArrayBuffer(await blob));

      const fileName = `${opts.name}.${opts.extension}`;

      const result = await bridge.fs.save({
        contents,
        filters: buildSaveFilters(opts.extension),
        // The dialog opens where the user last saved this kind of file
        // (D-29), with the name the editor asked for.
        defaultPath: joinPath(
          lastDirectoryFor(opts.extension),
          fileName,
          bridge.platform,
        ),
        // an existing handle means "overwrite this file silently"
        token: tokenOf(opts.fileHandle) || undefined,
      });

      if (result === null) {
        // the user dismissed the dialog
        throw createCancelError();
      }

      rememberLastDirectory(opts.extension, result.path);

      reportRecentFile({
        path: result.path,
        name: result.name,
        ext: extensionOf(result.path),
      });

      publishSaveOutcome({ saved: true, seq });

      return createDesktopHandle(result.name, result.token);
    } catch (error) {
      // The save did not happen: the user dismissed the dialog, or the write
      // failed. Either way there is nothing on disk to close over.
      publishSaveOutcome({ saved: false, seq });

      throw error;
    }
  },
});
