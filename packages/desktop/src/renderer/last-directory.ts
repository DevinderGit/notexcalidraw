/**
 * The last-used directory (D-29).
 *
 * A save dialog that opens in the wrong folder is the one piece of friction
 * that makes a desktop application feel like a web page. The app therefore
 * remembers where the user last saved each kind of file, and offers that
 * folder the next time.
 *
 * The memory is per **extension family**: scenes, libraries and images are
 * remembered separately, because they are usually saved in different places
 * — a drawing in a project folder, its exports next to the screenshot, the
 * library with the rest of the assets.
 */

/**
 * Where the directories are remembered.
 *
 * The key is the literal the task names; the app's other storage keys live
 * in `app_constants.ts`, but that file is upstream code and this one is not
 * (TaskList.md §0.3).
 */
export const LAST_DIRECTORY_STORAGE_KEY = "excalidraw-desktop-lastDir";

/**
 * The families the directories are remembered for.
 *
 * The editor's own extensions are the MIME-type keys, and two of them are
 * not file extensions at all but upstream's names for "a scene embedded in a
 * PNG/SVG" — those files are ordinary images as far as a folder is
 * concerned.
 */
const EXTENSION_FAMILY: Record<string, string> = {
  excalidraw: "excalidraw",
  excalidrawlib: "excalidrawlib",
  "excalidraw.png": "png",
  "excalidraw.svg": "svg",
};

/**
 * The family a file extension belongs to.
 *
 * An unknown extension is its own family — a directory is remembered for it
 * too, which is what the user would expect.
 */
export const extensionFamily = (extension: string): string => {
  const normalized = extension.replace(/^\./, "").toLowerCase();

  return EXTENSION_FAMILY[normalized] ?? normalized;
};

/**
 * The folder a path is in.
 *
 * Windows paths use backslashes, so both separators are handled.
 */
export const directoryOf = (path: string): string => {
  const separator = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));

  return separator > 0 ? path.slice(0, separator) : "";
};

/**
 * Puts a file name into a folder.
 *
 * The separator follows the platform: the renderer does not know it, but the
 * bridge does.
 */
export const joinPath = (
  directory: string,
  fileName: string,
  platform: string,
): string => {
  if (!directory) {
    return fileName;
  }

  const separator = platform === "win32" ? "\\" : "/";

  return directory.endsWith(separator)
    ? `${directory}${fileName}`
    : `${directory}${separator}${fileName}`;
};

/**
 * The remembered directories.
 *
 * A stored value that is not a map of strings is ignored — a corrupt entry
 * must not take the feature down with it.
 */
export const parseLastDirectories = (
  raw: string | null,
): Record<string, string> => {
  if (!raw) {
    return {};
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return {};
  }

  return Object.entries(parsed as Record<string, unknown>).reduce(
    (directories, [family, directory]) => {
      if (typeof directory === "string" && directory) {
        directories[family] = directory;
      }

      return directories;
    },
    {} as Record<string, string>,
  );
};

/**
 * Writes the remembered directories out.
 */
export const serializeLastDirectories = (
  directories: Record<string, string>,
): string => JSON.stringify(directories);
