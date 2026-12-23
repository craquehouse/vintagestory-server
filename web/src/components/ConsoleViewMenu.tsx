import { ChevronDown } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { usePreferences } from '@/contexts/PreferencesContext';

/** Keep the menu open after a choice, to see the effect or change another option. */
const keepOpen = (event: Event) => event.preventDefault();

/**
 * The console toolbar's "View" menu (Epic 35 ADR-3 and ADR-4): how the lines are shown, one checkbox
 * item for each option. The options are preferences, which the UI preferences page shows too.
 */
export function ConsoleViewMenu() {
  const { preferences, setConsoleLevelColors, setConsoleMarkup } = usePreferences();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 gap-1 px-2 text-xs"
          data-testid="console-view-menu"
        >
          View
          <ChevronDown className="h-3 w-3 opacity-50" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuCheckboxItem
          checked={preferences.consoleLevelColors}
          onCheckedChange={setConsoleLevelColors}
          onSelect={keepOpen}
        >
          Colour lines by level
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={preferences.consoleMarkup}
          onCheckedChange={setConsoleMarkup}
          onSelect={keepOpen}
        >
          Show markup as styling
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
