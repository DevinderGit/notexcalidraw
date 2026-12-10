/**
 * The recent files, in the app's own menu (D-28).
 *
 * The native File ▸ Recent submenu is the desktop's own menu; this is the
 * same list in the editor's menu, so that the documents the app worked on
 * are one click away from where the user is.
 *
 * The list belongs to the renderer (it lives in the app's `localStorage`),
 * and clicking an entry loads the file through the same path the operating
 * system uses when it hands the app a file (D-26).
 */
import { useCallback, useEffect, useState } from "react";

import { MainMenu } from "@excalidraw/excalidraw/index";

import { useDesktopFileLoader } from "./fileLoader";
import { getRecentFiles, onRecentFilesChanged } from "./recentFiles";

import type { DesktopRecentFile } from "../../packages/desktop/src/shared/bridge-contract";

/**
 * How long ago a document was opened, in words.
 *
 * The browser's own locale is used, so the entry reads the way the rest of
 * the app does.
 */
const relativeTime = (ts: number): string => {
  const formatter = new Intl.RelativeTimeFormat(undefined, {
    numeric: "auto",
  });

  const minutes = Math.round((ts - Date.now()) / 60000);

  if (Math.abs(minutes) < 60) {
    return formatter.format(minutes, "minute");
  }

  const hours = Math.round(minutes / 60);

  if (Math.abs(hours) < 24) {
    return formatter.format(hours, "hour");
  }

  return formatter.format(Math.round(hours / 24), "day");
};

export const DesktopRecentFiles: React.FC = () => {
  const [files, setFiles] = useState<DesktopRecentFile[]>([]);

  const loadFile = useDesktopFileLoader();

  useEffect(() => {
    const update = () => setFiles(getRecentFiles());

    update();

    return onRecentFilesChanged(update);
  }, []);

  const open = useCallback(
    (path: string) => {
      void loadFile(path);
    },
    [loadFile],
  );

  if (!files.length) {
    return null;
  }

  return (
    <MainMenu.Group title="Recent files" className="desktop-recent-files">
      {files.map((file) => (
        <MainMenu.Item
          key={file.path}
          onSelect={() => open(file.path)}
          title={file.path}
        >
          {file.name} · {relativeTime(file.ts)}
        </MainMenu.Item>
      ))}
    </MainMenu.Group>
  );
};
