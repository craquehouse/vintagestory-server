/**
 * The Installed tab's "Import modpack…" button and its dialog (Story 34.6, Epic 34 ADR-5
 * decisions 3 and 5): every role previews a pack; the dialog lets only an Admin import.
 * One component, so the tab gains one line.
 */

import { useState } from 'react';
import { PackageOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import { ImportModpackDialog } from './ImportModpackDialog';

export function ImportModpackButton() {
  const { isAdmin } = useIsAdmin();
  const [isOpen, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="max-lg:h-11"
        onClick={() => setOpen(true)}
        data-testid="mods-import-modpack"
      >
        <PackageOpen className="mr-2 h-4 w-4" />
        {isAdmin ? 'Import modpack…' : 'Preview modpack…'}
      </Button>
      <ImportModpackDialog open={isOpen} onOpenChange={setOpen} />
    </>
  );
}
