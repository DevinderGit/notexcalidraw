/**
 * Loading a file the app was handed (D-26, D-28).
 *
 * The same path is used wherever a file arrives from outside the editor:
 * the operating system handing the app a double-clicked file (D-26), and the
 * recent-files list (D-28). Keeping it in one place means the confirmation,
 * the file handle and the error handling are the same in both.
 */
import { useCallback } from "react";

import { MIME_TYPES } from "@excalidraw/common";
import { actionLoadScene } from "@excalidraw/excalidraw/actions/actionExport";
import {
  useApp,
  useExcalidrawActionManager,
  useExcalidrawAppState,
  useExcalidrawElements,
  useExcalidrawSetAppState,
} from "@excalidraw/excalidraw/components/App";
import { openConfirmModal } from "@excalidraw/excalidraw/components/OverwriteConfirm/OverwriteConfirmState";
import Trans from "@excalidraw/excalidraw/components/Trans";
import { useI18n } from "@excalidraw/excalidraw/i18n";
import { loadSceneOrLibraryFromBlob } from "@excalidraw/excalidraw/index";

import {
  queueDesktopFile,
  readDesktopFile,
} from "../../packages/desktop/src/renderer/fs-adapter";

/**
 * Waits for the desktop bootstrap to have registered the Electron filesystem
 * adapter.
 *
 * The app entry point (`excalidraw-app/index.tsx`) loads the bootstrap
 * through a **dynamic** import, so it can land *after* the editor has already
 * mounted — in the Vite dev server it reliably does, because the dev build
 * resolves the whole `@excalidraw/excalidraw` module graph on demand.
 *
 * Until the adapter is registered, every file flow falls back to the
 * browser's own picker (`data/filesystem.ts` takes the legacy path when no
 * adapter is registered). The browser picker needs a trusted user gesture,
 * and a native-menu command arrives over IPC — which is not a user gesture —
 * so the flow fails with a `SecurityError`. It fails *silently*, because
 * upstream treats an aborted open as a cancellation.
 *
 * Importing the bootstrap module here waits for that same registration: the
 * module registry hands back the very import the entry point started, and the
 * adapter is registered synchronously when the module is evaluated.
 *
 * A bootstrap that cannot be loaded is reported and then let through — the
 * file flow fails on the browser path, which is a clearer failure than
 * waiting forever.
 */
export const whenDesktopAdapterReady = async (): Promise<void> => {
  try {
    await import("./bootstrap");
  } catch (error) {
    console.error("[desktop] the desktop bootstrap could not be loaded", error);
  }
};

/**
 * Loads a file into the editor.
 *
 * The file is read through the desktop bridge, so the main process decides
 * whether the app may read it — a file the user picked, or one the operating
 * system handed the app.
 */
export const useDesktopFileLoader = (): ((path: string) => Promise<void>) => {
  const { t } = useI18n();

  const actionManager = useExcalidrawActionManager();
  const setAppState = useExcalidrawSetAppState();
  const elements = useExcalidrawElements();
  const appState = useExcalidrawAppState();
  const app = useApp();

  return useCallback(
    async (path: string) => {
      const bridge = window.excalidrawDesktop;

      if (!bridge) {
        return;
      }

      try {
        // The desktop bootstrap registers the Electron filesystem adapter
        // through a dynamic import, which can land after the editor has
        // mounted. The editor's own open action goes through the adapter, so
        // until it is registered the action would fall through to the
        // browser's file picker — which needs a user gesture and fails
        // silently.
        await whenDesktopAdapterReady();

        const file = await readDesktopFile(bridge, path);

        const loaded = await loadSceneOrLibraryFromBlob(
          file,
          appState,
          elements,
        );

        if (loaded.type === MIME_TYPES.excalidrawlib) {
          await app.library.updateLibrary({
            libraryItems: file,
            merge: true,
            openLibraryMenu: true,
          });

          return;
        }

        if (
          elements.length &&
          !(await openConfirmModal({
            title: t("overwriteConfirm.modal.loadFromFile.title"),
            actionLabel: t("overwriteConfirm.modal.loadFromFile.button"),
            color: "warning",
            description: (
              <Trans
                i18nKey="overwriteConfirm.modal.loadFromFile.description"
                bold={(text) => <strong>{text}</strong>}
                br={() => <br />}
              />
            ),
          }))
        ) {
          return;
        }

        // The editor's own action does the loading — the file is queued so
        // the open flow picks it up instead of showing a dialog.
        queueDesktopFile(file);

        actionManager.executeAction(actionLoadScene);
      } catch (error) {
        // The file could not be read: it was moved, renamed or deleted since
        // it was picked (D-28 — a recent file whose drive is not connected
        // any more).
        //
        // The entry is **kept** in the recent files: the file may well be
        // there again when the drive comes back.
        console.error("[desktop] the file could not be opened", error);

        setAppState({
          toast: {
            message:
              "This file could not be opened. It may have been moved or deleted.",
            duration: 5000,
          },
        });
      }
    },
    [actionManager, app, appState, elements, setAppState, t],
  );
};
