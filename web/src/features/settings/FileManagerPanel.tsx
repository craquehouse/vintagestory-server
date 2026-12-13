/**
 * FileManagerPanel component for browsing and viewing configuration files.
 *
 * Composes FileList and FileViewer in a split layout with selection state.
 * Uses hooks to fetch file list and content from the API.
 *
 * Story 6.6: File Manager UI - AC: 1, 2, 3, 4, 5
 * Story 9.7: Dynamic File Browser - Directory navigation
 * Story 16.7: File Browser Breadcrumbs - path segments replace the Back button
 * Story 19.1: a note for roles other than Admin, which see fewer folders (FR233)
 * Story 23.2: paths are lists of directory names, joined only by the API client (FR312)
 * Story 23.5: an Admin key edits a file while the game server is stopped; leaving a file
 * with unsaved changes asks first (FR319)
 *
 * The folder and the open file are in the URL (file-location.ts), so a reload, the browser's
 * Back button and a visit to the server controls come back to them.
 */

import { useCallback, useEffect, useId, useMemo, useState, useSyncExternalStore } from 'react';
import { useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ArrowLeft } from 'lucide-react';
import { cn } from '@/lib/utils';
import { FileList, type FileListItem } from '@/components/FileList';
import { FileSortControl } from '@/components/FileSortControl';
import { loadFileSort, saveFileSort, sortFileItems, type FileSort } from '@/lib/file-sort';
import { FileViewer } from '@/components/FileViewer';
import { PathBreadcrumb } from '@/components/PathBreadcrumb';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import { toConfigPath } from '@/api/config';
import {
  useConfigFiles,
  useConfigFileContent,
  useConfigDirectories,
} from '@/hooks/use-config-files';
import { useServerStatus } from '@/hooks/use-server-status';
import { queryKeys } from '@/api/query-keys';
import {
  clearDraft,
  getDraft,
  getDraftPaths,
  getStaleDraft,
  subscribeToDrafts,
} from './config-drafts';
import {
  ConfigFileEditor,
  EditFileButton,
  ServerNotStoppedNote,
  StaleDraftNotice,
} from './ConfigFileEditor';
import {
  fileLocationParams,
  parseFileLocation,
  rememberedFileLocation,
  rememberFileLocation,
  type FileLocation,
} from './file-location';
import { ConfirmDialog } from './ConfirmDialog';
import { ConfigHistoryPanel } from './ConfigHistoryPanel';
import { History } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** Label of the breadcrumb root: the serverdata directory the API lists (Story 16.7). */
const ROOT_LABEL = 'serverdata';

/** A selected file: the directory names it is in, and its name (Story 23.2). */
interface SelectedFile {
  directory: string[];
  name: string;
}

/** The selected file's path for display; the plain join when a name is invalid. */
function displayPath(file: SelectedFile): string {
  const segments = [...file.directory, file.name];
  try {
    return toConfigPath(segments);
  } catch {
    // The read refuses the same name and shows its error; the header still names the file
    return segments.join('/');
  }
}

/**
 * Props for the FileManagerPanel component.
 */
export interface FileManagerPanelProps {
  /**
   * Additional CSS class names.
   */
  className?: string;
}

/**
 * Panel for browsing and viewing configuration files.
 *
 * Displays a file list on the left and file viewer on the right; below `md` one at a time,
 * full width: the list, then the chosen file with a button back to the list.
 * Manages file selection state and data fetching.
 * Supports directory navigation (Story 9.7) with a breadcrumb of the current path
 * across the top of the panel (Story 16.7).
 *
 * @example
 * <FileManagerPanel />
 */
export function FileManagerPanel({ className }: FileManagerPanelProps) {
  const [wordWrap, setWordWrap] = useState(false);
  // The URL is the source of truth for the folder (Story 23.2: a list of names, [] = root)
  // and the file open in it
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useMemo(() => parseFileLocation(searchParams), [searchParams]);
  const currentDirectory = location.directory;
  const selectedFile = useMemo<SelectedFile | null>(
    () => (location.file === null ? null : { directory: location.directory, name: location.file }),
    [location]
  );
  const openLocation = (next: FileLocation) => setSearchParams(fileLocationParams(next));

  // Opened without a place (the Config Files link): go back to the last one. Declared before
  // the effect that remembers, which would replace it with the root.
  useEffect(() => {
    const remembered = rememberedFileLocation();
    const isRoot = currentDirectory.length === 0 && location.file === null;
    if (isRoot && remembered.toString() !== '') {
      setSearchParams(remembered, { replace: true });
    }
    // On mount only: later the root is a place the user chose
  }, []);
  useEffect(() => rememberFileLocation(location), [location]);

  const draftPaths = useSyncExternalStore(subscribeToDrafts, getDraftPaths);

  // Story 19.1 (FR233): roles other than Admin are shown fewer folders by the API. Hidden
  // while the role is loading or could not be loaded (role undefined).
  const { isAdmin, isKnown } = useIsAdmin();
  const showAdminNote = isKnown && !isAdmin;

  // Story 29.1: the order, remembered in this browser
  const [sort, setSort] = useState<FileSort>(loadFileSort);
  const changeSort = (next: FileSort) => {
    setSort(next);
    saveFileSort(next);
  };

  // Fetch directories for the current path (Story 9.7 - nested directory support)
  const {
    data: directoriesData,
    isLoading: isLoadingDirectories,
    error: directoriesError,
    refetch: refetchDirectories,
  } = useConfigDirectories(currentDirectory);

  // Fetch file list (with directory support - Story 9.7)
  const {
    data: filesData,
    isLoading: isLoadingFiles,
    error: filesError,
  } = useConfigFiles(currentDirectory);

  // Fetch selected file content
  const {
    data: contentData,
    isLoading: isLoadingContent,
    error: contentError,
  } = useConfigFileContent(selectedFile ? [...selectedFile.directory, selectedFile.name] : null);

  // Combine directories and files into items list
  const items = useMemo<FileListItem[]>(() => {
    const result: FileListItem[] = [];

    // Show directories at any level (Story 9.7 - nested directory support)
    if (directoriesData?.data?.directories) {
      // Filter hidden directories by default
      const visibleDirs = directoriesData.data.directories.filter((d) => !d.startsWith('.'));
      const times = directoriesData.data.modified ?? {};
      for (const dir of visibleDirs) {
        result.push({ name: dir, type: 'directory', modified: times[dir] });
      }
    }

    // Add files
    if (filesData?.data?.files) {
      const times = filesData.data.modified ?? {};
      for (const file of filesData.data.files) {
        result.push({
          name: file,
          type: 'file',
          modified: times[file],
          hasDraft: draftPaths.has(displayPath({ directory: currentDirectory, name: file })),
        });
      }
    }

    // Story 29.1: the chosen order, folders first (Epic 29 ADR-2)
    return sortFileItems(result, sort);
  }, [directoriesData, filesData, sort, draftPaths, currentDirectory]);

  // Story 23.5: editing (Epic 23 ADR-5)
  const queryClient = useQueryClient();
  const { data: statusData } = useServerStatus();
  const serverState = statusData?.data?.state;
  const serverStopped =
    serverState === 'installed' || serverState === 'not_installed' || serverState === 'error';
  // The text and version the edit started from: a refetch while editing does not move them
  const [editBase, setEditBase] = useState<{ text: string; version: string } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);
  // Story 23.7: the history panel replaces the viewer while open
  const [showingHistory, setShowingHistory] = useState(false);
  const serverNoteId = useId();
  const editing = editBase !== null;
  const selectedPath = selectedFile ? displayPath(selectedFile) : null;

  const stopEditing = () => {
    setEditBase(null);
    setDirty(false);
    setShowingHistory(false);
  };

  // Another file, also by the browser's Back button, ends the edit and the history view in
  // the same render: the editor never shows one file's text under another's path. Unsaved
  // text is kept as a draft.
  const [shownPath, setShownPath] = useState(selectedPath);
  if (shownPath !== selectedPath) {
    setShownPath(selectedPath);
    setPendingAction(null);
    stopEditing();
  }

  /** Run a navigation, asking first when the editor has unsaved changes. */
  const guard = (action: () => void) => {
    if (editing && dirty) {
      setPendingAction(() => action);
      return;
    }
    action();
  };

  const handleDirtyChange = useCallback((next: boolean) => setDirty(next), []);

  // Handle file selection
  const handleSelectFile = (filename: string) => {
    if (selectedFile?.name === filename) return;
    guard(() => openLocation({ directory: currentDirectory, file: filename }));
  };

  // Handle directory navigation (Story 9.7 - nested directory support)
  const handleSelectDirectory = (dirname: string) => {
    guard(() => openLocation({ directory: [...currentDirectory, dirname], file: null }));
  };

  // Breadcrumb navigation to the root ([]) or an ancestor of the current path (Story 16.7)
  const handleNavigate = (segments: string[]) => {
    guard(() => openLocation({ directory: segments, file: null }));
  };

  const breadcrumb = (
    <PathBreadcrumb
      segments={currentDirectory}
      rootLabel={ROOT_LABEL}
      onNavigate={handleNavigate}
    />
  );

  // The Edit button: Admin, a read with the text and a version (Story 23.5)
  const readText = contentData?.data?.text;
  const readVersion = contentData?.data?.version;
  const editAction =
    isAdmin && selectedPath && typeof readText === 'string' && typeof readVersion === 'string' ? (
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 md:min-h-8"
          onClick={() => setShowingHistory(true)}
          data-testid="file-viewer-history"
        >
          <History className="h-4 w-4" aria-hidden="true" />
          History
        </Button>
        <EditFileButton
          disabled={!serverStopped}
          resume={getDraft(selectedPath, readVersion) !== undefined}
          describedBy={serverStopped ? undefined : serverNoteId}
          onClick={() => setEditBase({ text: readText, version: readVersion })}
        />
      </div>
    ) : null;
  const editNote =
    isAdmin && selectedPath && typeof readText === 'string' && !serverStopped && !editing ? (
      <div className="border-b px-3 py-1.5">
        <ServerNotStoppedNote id={serverNoteId} />
      </div>
    ) : null;

  // The file changed on disk since an edit of it was left unsaved
  const staleDraftNotice =
    !editing && selectedPath && getStaleDraft(selectedPath, readVersion) ? (
      <StaleDraftNotice onDiscard={() => clearDraft(selectedPath)}>
        They are kept: choose Edit to load them.
      </StaleDraftNotice>
    ) : null;

  // Combined loading state
  const isLoading = isLoadingFiles || isLoadingDirectories;

  // Error state for file list
  if (filesError) {
    return (
      <div className={className} data-testid="file-manager-error">
        {/* Keep the breadcrumb so a failed subdirectory is not a dead end (Story 16.7) */}
        {currentDirectory.length > 0 && <div className="mb-2 px-1">{breadcrumb}</div>}
        <div className="flex items-center gap-2 rounded-lg border border-destructive/50 bg-destructive/10 p-4">
          <AlertCircle className="h-5 w-5 text-destructive" />
          <div>
            <p className="font-medium text-destructive">Failed to load files</p>
            <p className="text-sm text-muted-foreground">
              {filesError.message || 'Unable to load configuration files'}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn('flex h-[500px] flex-col rounded-lg border bg-card', className)}
      data-testid="file-manager-panel"
    >
      {/* Current path across the panel (Story 16.7) */}
      <div className="min-w-0 border-b px-3 py-2" data-testid="file-manager-breadcrumb-bar">
        {breadcrumb}
      </div>

      {showAdminNote && (
        <p
          data-testid="file-manager-admin-note"
          className="border-b px-3 py-1.5 text-xs text-muted-foreground"
        >
          Some folders are only shown to Admin keys.
        </p>
      )}

      {editNote}
      {staleDraftNotice}

      <div className="flex min-h-0 flex-1">
        {/* File List - Left Side; on phones, hidden while a file is open */}
        <div
          className={cn(
            'w-full flex-col md:flex md:w-56 md:shrink-0 md:border-r',
            selectedFile ? 'hidden' : 'flex'
          )}
          data-testid="file-manager-list-pane"
        >
          <div className="border-b px-2 py-2">
            <FileSortControl value={sort} onChange={changeSort} />
          </div>
          {directoriesError && (
            <div
              role="alert"
              className="border-b px-3 py-2 text-xs text-destructive"
              data-testid="file-manager-directories-error"
            >
              <p className="wrap-anywhere">
                Folders could not be loaded: {directoriesError.message || 'unknown error'}
              </p>
              <button
                type="button"
                className="min-h-11 underline underline-offset-2 md:min-h-0"
                onClick={() => void refetchDirectories()}
                data-testid="file-manager-directories-retry"
              >
                Try again
              </button>
            </div>
          )}
          <FileList
            items={items}
            selectedFile={location.file}
            isLoading={isLoading}
            onSelectFile={handleSelectFile}
            onSelectDirectory={handleSelectDirectory}
            className="flex-1 overflow-auto"
          />
        </div>

        {/* File Viewer - Right Side; the editor replaces it while editing (Story 23.5) */}
        <div
          className={cn('min-w-0 flex-1 flex-col md:flex', selectedFile ? 'flex' : 'hidden')}
          data-testid="file-manager-viewer-pane"
        >
          <div className="border-b px-2 md:hidden">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-11"
              onClick={() => handleNavigate(currentDirectory)}
              data-testid="file-manager-show-list"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              All files
            </Button>
          </div>
          <div className="min-h-0 flex-1">
            {editing && selectedFile && selectedPath ? (
              <ConfigFileEditor
                path={[...selectedFile.directory, selectedFile.name]}
                displayPath={selectedPath}
                initialText={editBase.text}
                version={editBase.version}
                draft={getDraft(selectedPath, editBase.version)?.text}
                staleDraft={getStaleDraft(selectedPath, editBase.version)?.text}
                serverStopped={serverStopped}
                wordWrap={wordWrap}
                onWordWrapChange={setWordWrap}
                onDone={stopEditing}
                onDirtyChange={handleDirtyChange}
                onRequestCancel={() => setPendingAction(() => () => {})}
                onReload={() => {
                  stopEditing();
                  void queryClient.invalidateQueries({
                    queryKey: queryKeys.config.file(selectedPath),
                  });
                }}
              />
            ) : showingHistory &&
              selectedFile &&
              selectedPath &&
              typeof readText === 'string' &&
              typeof readVersion === 'string' ? (
              <ConfigHistoryPanel
                path={[...selectedFile.directory, selectedFile.name]}
                displayPath={selectedPath}
                currentText={readText}
                currentVersion={readVersion}
                serverStopped={serverStopped}
                wordWrap={wordWrap}
                onClose={() => setShowingHistory(false)}
              />
            ) : (
              <FileViewer
                filename={selectedPath}
                content={contentData?.data?.content ?? null}
                isLoading={isLoadingContent}
                error={contentError?.message ?? null}
                wordWrap={wordWrap}
                onWordWrapChange={setWordWrap}
                parseError={contentData?.data?.parseError ?? null}
                text={contentData?.data?.text}
                actions={editAction}
                className="h-full"
              />
            )}
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={pendingAction !== null}
        title="Discard your changes?"
        description={`Discard your changes to ${selectedPath ?? 'this file'}?`}
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => {
          const action = pendingAction;
          setPendingAction(null);
          if (selectedPath) clearDraft(selectedPath);
          stopEditing();
          action?.();
        }}
        onCancel={() => setPendingAction(null)}
        data-testid="config-editor-discard-dialog"
      />
    </div>
  );
}
