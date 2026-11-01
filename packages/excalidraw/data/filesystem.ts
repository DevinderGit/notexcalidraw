import {
  fileOpen as _fileOpen,
  fileSave as _fileSave,
  supported as nativeFileSystemSupported,
} from "browser-fs-access";

import { MIME_TYPES } from "@excalidraw/common";

import { normalizeFile } from "./blob";

type FILE_EXTENSION = Exclude<keyof typeof MIME_TYPES, "binary">;

/**
 * The options `fileOpen` takes — and the ones an adapter is handed.
 *
 * `extensions` are MIME-type keys (as in `MIME_TYPES`), not dotted
 * extensions; the adapter maps them to whatever its host platform needs.
 */
export type OpenOptions = {
  extensions?: FILE_EXTENSION[];
  description: string;
  multiple?: boolean;
};

/**
 * The options `fileSave` takes — and the ones an adapter is handed.
 *
 * `fileHandle` is the handle of the document the scene is currently bound to
 * (if any); an adapter that can re-save in place uses it to overwrite the
 * file silently, without asking the user for a location again.
 */
export type SaveOptions = {
  /** supply without the extension */
  name: string;
  /** file extension */
  extension: FILE_EXTENSION;
  mimeTypes?: string[];
  description: string;
  /** existing FileSystemFileHandle */
  fileHandle?: FileSystemFileHandle | null;
};

/**
 * The shape of the handle a desktop adapter returns (PU §5.5).
 *
 * It stands in for a `FileSystemFileHandle` without being one: the renderer
 * only ever asks the handle for its `name` and whether it is set, so the
 * duck-typed shape satisfies every consumer of `appState.fileHandle`
 * structurally, and no upstream type has to widen.
 *
 * **No reader, no permissions.** Upstream never calls `getFile()` on the
 * handle it holds — the one `getFile()` call in the editor is in the
 * web-only `launchQueue` path, which the desktop app does not have — and it
 * never asks a handle for `queryPermission` / `requestPermission` /
 * `createReader` either. The adapter intercepts the save before any of that
 * could happen, which is why the shape carries none of those members.
 */
export type DesktopFileHandleLike = {
  kind: "file";
  name: string;
  isFile: true;
  isDesktopHandle: true;
  token: string;
  /** a desktop handle has no reader — and must never grow one */
  createReader?: never;
};

/**
 * The seam every file flow in the editor funnels through (PU §5.4).
 *
 * `open` resolves with a single `File`, or with an array of them when
 * `opts.multiple` is set; `save` resolves with the handle of the file that
 * was written, or `null` when the user cancelled.
 *
 * An adapter must **reject with an `AbortError`** when the user cancels an
 * open — that is the shape `browser-fs-access` uses, and upstream already
 * treats it as a benign cancellation.
 */
export interface FileSystemAdapter {
  open(opts: OpenOptions): Promise<File | File[]>;
  save(
    blob: Blob | Promise<Blob>,
    opts: SaveOptions,
  ): Promise<FileSystemFileHandle | null>;
}

/**
 * The registered adapter, if any.
 *
 * With no adapter registered, every file flow keeps running through
 * `browser-fs-access` exactly as it did before this seam existed.
 */
let adapter: FileSystemAdapter | null = null;

/**
 * Registers the adapter that takes over every file flow (PU §5.4).
 *
 * The desktop app registers an Electron-backed adapter at boot (D-23); the web
 * app never registers one, and keeps the browser behaviour.
 */
export const registerFileSystemAdapter = (a: FileSystemAdapter) => {
  adapter = a;
};

/**
 * The browser implementation, unchanged.
 */
const legacyFileOpen = async <M extends boolean | undefined = false>(opts: {
  extensions?: FILE_EXTENSION[];
  description: string;
  multiple?: M;
}): Promise<M extends false | undefined ? File : File[]> => {
  // an unsafe TS hack, alas not much we can do AFAIK
  type RetType = M extends false | undefined ? File : File[];

  const mimeTypes = opts.extensions?.reduce((mimeTypes, type) => {
    mimeTypes.push(MIME_TYPES[type]);

    return mimeTypes;
  }, [] as string[]);

  const extensions = opts.extensions?.reduce((acc, ext) => {
    if (ext === "jpg") {
      return acc.concat(".jpg", ".jpeg");
    }
    return acc.concat(`.${ext}`);
  }, [] as string[]);

  const files = await _fileOpen({
    description: opts.description,
    extensions,
    mimeTypes,
    multiple: opts.multiple ?? false,
  });

  if (Array.isArray(files)) {
    return (await Promise.all(
      files.map((file) => normalizeFile(file)),
    )) as RetType;
  }
  return (await normalizeFile(files)) as RetType;
};

/**
 * The browser implementation, unchanged.
 */
const legacyFileSave = (blob: Blob | Promise<Blob>, opts: SaveOptions) => {
  return _fileSave(
    blob,
    {
      fileName: `${opts.name}.${opts.extension}`,
      description: opts.description,
      extensions: [`.${opts.extension}`],
      mimeTypes: opts.mimeTypes,
    },
    opts.fileHandle,
    false,
  );
};

export const fileOpen = async <M extends boolean | undefined = false>(opts: {
  extensions?: FILE_EXTENSION[];
  description: string;
  multiple?: M;
}): Promise<M extends false | undefined ? File : File[]> => {
  // an unsafe TS hack, alas not much we can do AFAIK
  type RetType = M extends false | undefined ? File : File[];

  if (!adapter) {
    return legacyFileOpen(opts);
  }

  const result = await adapter.open({
    extensions: opts.extensions,
    description: opts.description,
    multiple: opts.multiple ?? false,
  });

  const files = Array.isArray(result) ? result : [result];

  const normalized = await Promise.all(
    files.map(async (file) => {
      const handle = (file as { handle?: unknown }).handle;

      const normalizedFile = await normalizeFile(file);

      // `normalizeFile` recreates the file for `.excalidraw` /
      // `.excalidrawlib`, which drops the `handle` property the editor reads
      // to learn which document a scene is bound to
      // (`loadSceneOrLibraryFromBlob`). The browser path has always lost it
      // there; the adapter path must not, or an opened scene would never be
      // bound to its file.
      if (handle && !(normalizedFile as { handle?: unknown }).handle) {
        Object.defineProperty(normalizedFile, "handle", {
          value: handle,
          configurable: true,
        });
      }

      return normalizedFile;
    }),
  );

  if (opts.multiple) {
    return normalized as RetType;
  }

  const [file] = normalized;

  if (!file) {
    // an adapter that yields nothing for a single-file request is
    // cancelling, and upstream expects that to look like an abort
    throw new DOMException("The user aborted a request.", "AbortError");
  }

  return file as RetType;
};

export const fileSave = (blob: Blob | Promise<Blob>, opts: SaveOptions) => {
  if (adapter) {
    return adapter.save(blob, opts);
  }

  return legacyFileSave(blob, opts);
};

export { nativeFileSystemSupported };
