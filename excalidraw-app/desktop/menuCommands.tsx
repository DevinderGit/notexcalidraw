/**
 * The desktop menu dispatcher (D-25).
 *
 * The native menu (D-24) owns the accelerators; this component is what turns
 * the commands it sends into editor actions. It runs inside the Excalidraw
 * provider, so the hooks resolve — and it renders nothing.
 *
 * Every command mirrors the behaviour of the in-app menu item it stands for:
 *
 * | Command | The in-app item |
 * | --- | --- |
 * | `file:open` | File ▸ Open — the overwrite confirmation, then load |
 * | `file:save` | File ▸ Save — save to the bound file, or Save As when there is none |
 * | `file:saveAs` | File ▸ Save to disk |
 * | `file:exportImage` | File ▸ Export image |
 * | `file:new` | File ▸ Clear canvas — the confirmation, then a fresh scene |
 */
import { useCallback, useEffect, useRef } from "react";

import { getSceneVersion } from "@excalidraw/element";
import {
  actionLoadScene,
  actionSaveFileToDisk,
  actionSaveToActiveFile,
} from "@excalidraw/excalidraw/actions/actionExport";
import { activeConfirmDialogAtom } from "@excalidraw/excalidraw/components/ActiveConfirmDialog";
import {
  useExcalidrawActionManager,
  useExcalidrawAppState,
  useExcalidrawElements,
  useExcalidrawSetAppState,
} from "@excalidraw/excalidraw/components/App";
import { openConfirmModal } from "@excalidraw/excalidraw/components/OverwriteConfirm/OverwriteConfirmState";
import Trans from "@excalidraw/excalidraw/components/Trans";
import { useSetAtom } from "@excalidraw/excalidraw/editor-jotai";
import { useI18n } from "@excalidraw/excalidraw/i18n";

import { DesktopCloseGuard } from "./closeGuard";
import { useDesktopFileLoader, whenDesktopAdapterReady } from "./fileLoader";
import { clearRecentFiles, syncRecentFilesToMain } from "./recentFiles";

import type { MenuCommandId } from "../../packages/desktop/src/shared/bridge-contract";

/**
 * How long the document state is allowed to lag behind the scene.
 */
const DOCUMENT_STATE_DEBOUNCE_MS = 500;

export const DesktopMenuCommands: React.FC = () => {
  const { t } = useI18n();

  const actionManager = useExcalidrawActionManager();
  const setAppState = useExcalidrawSetAppState();
  const elements = useExcalidrawElements();
  const appState = useExcalidrawAppState();
  const setActiveConfirmDialog = useSetAtom(activeConfirmDialogAtom);

  /** The same flow as the in-app "Open" item (DefaultItems.LoadScene). */
  const handleOpen = useCallback(async () => {
    if (
      !elements.length ||
      (await openConfirmModal({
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
      // The editor's open action goes through the filesystem adapter, so it
      // must not run before the adapter is in place.
      await whenDesktopAdapterReady();

      actionManager.executeAction(actionLoadScene);
    }
  }, [actionManager, elements, t]);

  /** Save to the bound file, or ask where to put it when there is none. */
  const handleSave = useCallback(async () => {
    // The editor's save action goes through the filesystem adapter, so it
    // must not run before the adapter is in place.
    await whenDesktopAdapterReady();

    if (actionManager.isActionEnabled(actionSaveToActiveFile)) {
      actionManager.executeAction(actionSaveToActiveFile);
    } else {
      actionManager.executeAction(actionSaveFileToDisk);
    }
  }, [actionManager]);

  /** The same flow as the in-app "Save to disk" item. */
  const handleSaveAs = useCallback(async () => {
    await whenDesktopAdapterReady();

    actionManager.executeAction(actionSaveFileToDisk);
  }, [actionManager]);

  /** The same flow as the in-app "Export image" item. */
  const handleExportImage = useCallback(() => {
    setAppState({ openDialog: { name: "imageExport" } });
  }, [setAppState]);

  /** The same flow as the in-app "Clear canvas" item. */
  const handleNew = useCallback(() => {
    setActiveConfirmDialog("clearCanvas");
  }, [setActiveConfirmDialog]);

  /**
   * The command handler, kept in a ref so that the bridge subscription does
   * not have to be torn down and rebuilt on every edit.
   */
  const handlerRef = useRef<(command: MenuCommandId) => void>(() => {});

  handlerRef.current = (command: MenuCommandId) => {
    switch (command) {
      case "file:open":
        void handleOpen();
        break;
      case "file:save":
        void handleSave();
        break;
      case "file:saveAs":
        void handleSaveAs();
        break;
      case "file:exportImage":
        handleExportImage();
        break;
      case "file:new":
        handleNew();
        break;
      case "file:clearRecents":
        // The recent files (D-28). The main process has already emptied its
        // mirror; the list itself belongs to the renderer.
        clearRecentFiles();
        break;
      default:
        // `help:about` is answered by the main process with a native box.
        break;
    }
  };

  useEffect(() => {
    const bridge = window.excalidrawDesktop;

    if (!bridge) {
      return;
    }

    return bridge.onMenuCommand((command) => {
      handlerRef.current(command);
    });
  }, []);

  /**
   * The recent files (D-28).
   *
   * The list belongs to the renderer — it lives in the app's `localStorage` —
   * but the native Recent submenu is built by the main process, so the list
   * is handed over as soon as the app is up.
   */
  useEffect(() => {
    syncRecentFilesToMain();
  }, []);

  /**
   * Opens a file the operating system handed the app (D-26), or one the user
   * picked from the recent files (D-28).
   *
   * A scene goes through the editor's *own* open action, so it gets the same
   * confirmation, the same file handle and the same embedded images as a scene
   * opened from the menu. A library is imported into the library, the way the
   * library menu does it.
   */
  const openDesktopPath = useDesktopFileLoader();

  /**
   * The files the app was launched with, and the ones a second instance
   * sends (D-26).
   *
   * The subscription is set up once: the files the app was started with are
   * pulled **once**, and the handler is kept in a ref so that a re-render
   * cannot tear the pull down before it resolves.
   */
  const openPathRef = useRef(openDesktopPath);

  openPathRef.current = openDesktopPath;

  useEffect(() => {
    const bridge = window.excalidrawDesktop;

    if (!bridge) {
      return;
    }

    const openPaths = async (paths: string[]) => {
      for (const path of paths) {
        await openPathRef.current(path);
      }
    };

    const unsubscribe = bridge.onOpenFiles((paths) => {
      void openPaths(paths);
    });

    // The files the app was started with — a double-clicked scene.
    void bridge.getStartupFiles().then((paths) => {
      void openPaths(paths);
    });

    return unsubscribe;
  }, []);

  /**
   * The document state the window title shows.
   *
   * The document is *dirty* when the scene differs from the baseline: the
   * scene the editor was given when it finished loading, or the scene that
   * was last written to a file. The scene version is the version counter the
   * editor keeps for exactly this purpose, and a change of the bound file
   * means the document was just saved.
   */
  const sceneVersion = getSceneVersion(elements);
  const fileHandle = appState.fileHandle;
  const name = appState.name || null;

  const savedVersionRef = useRef<number | null>(null);
  const lastHandleRef = useRef<unknown>(undefined);

  /**
   * Whether the document has unsaved changes.
   *
   * The close guard (D-27) reads it when the user closes the window, so it
   * is kept in a ref rather than in the render: the answer has to be the one
   * that is true *now*, not the one that was true when the component last
   * rendered.
   */
  const dirtyRef = useRef(false);

  /** What was last reported to the main process. */
  const reportedRef = useRef<{ name: string | null; dirty: boolean } | null>(
    null,
  );

  useEffect(() => {
    if (appState.isLoading) {
      // The editor is still restoring the scene it was given: the first
      // render happens before that scene is in place. The scene that is
      // about to arrive is not an edit, so there is nothing to compare and
      // nothing to report.
      return;
    }

    if (savedVersionRef.current === null) {
      // The scene the editor was given is in place now. This is the baseline
      // the document is compared against — everything that happens after it
      // is an edit.
      savedVersionRef.current = sceneVersion;
      lastHandleRef.current = fileHandle;
    } else if (fileHandle !== lastHandleRef.current) {
      // The document was written to a file, or a file was opened: what is
      // on screen is what is on disk.
      lastHandleRef.current = fileHandle;
      savedVersionRef.current = sceneVersion;
    }

    const dirty = savedVersionRef.current !== sceneVersion;

    dirtyRef.current = dirty;

    const report = () => {
      reportedRef.current = { name, dirty };

      window.excalidrawDesktop?.setDocumentState({ name, dirty });
    };

    const reported = reportedRef.current;

    if (!reported || reported.dirty !== dirty) {
      // The dirty flag decides whether the window may close without asking,
      // so a change of that flag is reported **at once**.
      //
      // A debounced report would be wrong here: the debounce timer is reset
      // by every scene change, so while a drawing is in progress the flag
      // would never be reported at all — and the main process would go on
      // believing that a document which is being drawn is still clean. The
      // close prompt would then never appear (D-27).
      report();

      return;
    }

    // The rest of the state — the document name — changes rarely, so it may
    // wait for the debounce.
    const timer = setTimeout(report, DOCUMENT_STATE_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
    };
    // The bound file is a dependency of its own: a save does not change the
    // scene, but it does change whether the document is dirty. The loading
    // state is one too: it is when the scene the editor was given lands.
  }, [name, sceneVersion, fileHandle, appState.isLoading]);

  /** Whether the document has unsaved changes — read on demand. */
  const isDirty = useCallback(() => dirtyRef.current, []);

  // The close guard (D-27). It asks the user what to do when the window is
  // closed with unsaved changes, and it saves the document itself when the
  // answer is "save" — the editor's action manager lives here, in the
  // renderer, and the save has to be *awaited* before the window may go.
  return <DesktopCloseGuard isDirty={isDirty} save={handleSave} />;
};
