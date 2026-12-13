/**
 * Config Files page (Story 29.2, Epic 29 ADR-3): the file manager, among the Game Server
 * pages instead of a VSManager tab.
 *
 * Shown whether or not a game server is installed, as the tab was: the files are the
 * manager's server data. The folder and the open file are in the URL and reopened next time;
 * an unsaved edit is kept by config-drafts and offered again when the file is opened.
 */

import { FileManagerPanel } from '@/features/settings/FileManagerPanel';
import { PAGE_CONTENT_WIDTH } from '@/components/layout/content-width';

export function FilesPage() {
  return (
    <div className="h-full overflow-auto" data-testid="files-page">
      <div className={PAGE_CONTENT_WIDTH}>
        <h1 className="mb-6 text-2xl font-bold">Config Files</h1>
        {/* The page's height below the title, and never less than the tab's 500px */}
        <FileManagerPanel className="h-[max(500px,calc(100dvh-12rem))]" />
      </div>
    </div>
  );
}
