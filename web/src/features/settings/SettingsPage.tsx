/**
 * SettingsPage - Main settings management page.
 *
 * Provides tabbed interface for different settings domains:
 * - UI Preferences: Theme, console font size, layout defaults
 * - API Settings: Server auto-start, environment handling, refresh intervals (Admin only)
 * - Scheduled Jobs: View registered background jobs (Admin only)
 *
 * Story 29.2: the File Manager tab moved to the Game Server page Config Files.
 *
 * Story 6.4: Settings UI - AC6
 * Story 6.6: File Manager UI
 * Story 8.3: Job Configuration UI
 * Story UI-017: User preferences cookie persistence
 * Story 17.8: the tab list wraps on phones instead of widening the page
 * Story 22.5: API Settings is Admin only (Epic 22 ADR-12)
 *
 * The tab is in the URL (`?tab=api-settings`), so a reload or a link opens it. A key with one
 * tab only (Monitor) gets its panel without a tab list.
 */

import { Settings, Palette, Clock } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { UIPreferencesPanel } from './UIPreferencesPanel';
import { ApiSettingsPanel } from './ApiSettingsPanel';
import { ScheduledJobsPanel } from './ScheduledJobsPanel';
import { useIsAdmin } from '@/api/hooks/use-auth-me';

const DEFAULT_TAB = 'ui-preferences';
const ADMIN_TABS = ['api-settings', 'scheduled-jobs'];

/**
 * Settings page with tabbed navigation.
 *
 * Displays different settings domains in separate tabs:
 * - UI Preferences: Local appearance and behavior preferences
 * - API Settings: Operational configuration for the API server (Admin only)
 * - Scheduled Jobs: View registered background jobs (Admin only)
 */
export function SettingsPage() {
  const { isAdmin, isKnown, isError } = useIsAdmin();
  const [searchParams, setSearchParams] = useSearchParams();

  // An unknown tab, or one this key cannot see (yet, while its role loads), shows the default;
  // the URL is left as it is, so the tab opens once the role is known
  const requested = searchParams.get('tab') ?? DEFAULT_TAB;
  const tab = isAdmin && ADMIN_TABS.includes(requested) ? requested : DEFAULT_TAB;
  const setTab = (next: string) =>
    setSearchParams(
      (current) => {
        if (next === DEFAULT_TAB) current.delete('tab');
        else current.set('tab', next);
        return current;
      },
      { replace: true }
    );

  const hasOneTab = !isAdmin && (isKnown || isError);

  return (
    <div className="flex h-full flex-col gap-4" data-testid="settings-page">
      <h1 className="text-2xl font-bold">VSManager Settings</h1>
      {hasOneTab ? (
        <UIPreferencesPanel />
      ) : (
        <Tabs value={tab} onValueChange={setTab} className="flex-1 flex flex-col">
          {/* Story 17.8: never wider than the content; a second row stays inside the background */}
          <TabsList className="h-auto max-w-full flex-wrap">
            <TabsTrigger value="ui-preferences" data-testid="ui-preferences-tab">
              <Palette className="h-4 w-4" />
              UI Preferences
            </TabsTrigger>
            {isAdmin && (
              <TabsTrigger value="api-settings" data-testid="api-settings-tab">
                <Settings className="h-4 w-4" />
                API Settings
              </TabsTrigger>
            )}
            {isAdmin && (
              <TabsTrigger value="scheduled-jobs" data-testid="scheduled-jobs-tab">
                <Clock className="h-4 w-4" />
                Scheduled Jobs
              </TabsTrigger>
            )}
          </TabsList>

          <TabsContent value="ui-preferences" className="flex-1 mt-4">
            <UIPreferencesPanel />
          </TabsContent>

          {isAdmin && (
            <TabsContent value="api-settings" className="flex-1 mt-4">
              <ApiSettingsPanel />
            </TabsContent>
          )}

          {isAdmin && (
            <TabsContent value="scheduled-jobs" className="flex-1 mt-4">
              <ScheduledJobsPanel />
            </TabsContent>
          )}
        </Tabs>
      )}
    </div>
  );
}
