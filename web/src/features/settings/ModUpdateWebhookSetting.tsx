/**
 * ModUpdateWebhookSetting - Set or clear the webhook for mod update alerts (Story 14.6).
 *
 * The URL is a secret: the API reports only whether one is configured, so the field
 * is never prefilled and shows only "Configured" or "Not configured". Enter saves; Clear
 * asks first, since the cleared URL cannot be shown again.
 */

import { useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useSetModUpdateWebhook } from '@/hooks/use-api-settings';

interface ModUpdateWebhookSettingProps {
  /** Whether a webhook is configured */
  configured: boolean;
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== '';
  } catch {
    return false;
  }
}

export function ModUpdateWebhookSetting({ configured }: ModUpdateWebhookSettingProps) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isClearOpen, setIsClearOpen] = useState(false);
  const { mutate, isPending } = useSetModUpdateWebhook();

  const save = (value: string | null) => {
    mutate(value, {
      onSuccess: () => {
        setUrl('');
        setIsClearOpen(false);
        toast.success(value ? 'Webhook saved' : 'Webhook removed');
      },
      onError: (err) => {
        toast.error('Update failed', { description: err.message });
      },
    });
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const value = url.trim();
    if (isPending || value === '') return;
    if (!isHttpUrl(value)) {
      setError('Enter an http or https URL');
      return;
    }
    setError(null);
    save(value);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <label htmlFor="mod_update_webhook_url" className="text-sm font-medium text-foreground">
          Webhook URL
        </label>
        <span
          id="mod_update_webhook_url-status"
          className="text-sm text-muted-foreground"
          data-testid="mod-update-webhook-status"
        >
          {configured ? 'Configured' : 'Not configured'}
        </span>
        {isPending && <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />}
      </div>
      {/* noValidate: the check above gives the message, not the browser's popup */}
      <form className="flex flex-wrap gap-2" onSubmit={handleSubmit} noValidate>
        <Input
          id="mod_update_webhook_url"
          type="url"
          autoComplete="off"
          spellCheck={false}
          placeholder={
            configured ? 'Enter a new URL to replace it' : 'https://discord.com/api/webhooks/…'
          }
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            setError(null);
          }}
          aria-invalid={error !== null}
          aria-describedby="mod_update_webhook_url-status mod_update_webhook_url-desc"
          className="min-w-0 flex-1"
          data-testid="mod-update-webhook-input"
        />
        <Button
          type="submit"
          disabled={isPending || url.trim() === ''}
          data-testid="mod-update-webhook-save"
        >
          Save
        </Button>
        {configured && (
          <Button
            type="button"
            variant="outline"
            onClick={() => setIsClearOpen(true)}
            disabled={isPending}
            data-testid="mod-update-webhook-clear"
          >
            Clear
          </Button>
        )}
      </form>
      {error && (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}
      <p id="mod_update_webhook_url-desc" className="text-xs text-muted-foreground">
        Sends one message when a mod update becomes available. Discord webhooks are supported. The
        URL is stored on the server and never shown again.
      </p>
      {/* As the other dialogs: it stays open until the request answers */}
      <AlertDialog
        open={isClearOpen}
        onOpenChange={(open) => !open && !isPending && setIsClearOpen(false)}
      >
        <AlertDialogContent data-testid="mod-update-webhook-clear-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Clear the webhook URL?</AlertDialogTitle>
            <AlertDialogDescription>
              Mod update alerts will stop. The URL is never shown again, so you need to enter it
              again to turn them back on.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isPending} data-testid="mod-update-webhook-clear-cancel">
              Cancel
            </AlertDialogCancel>
            {/* A plain button, not AlertDialogAction, which would close the dialog on click */}
            <Button
              variant="destructive"
              onClick={() => save(null)}
              disabled={isPending}
              data-testid="mod-update-webhook-clear-confirm"
            >
              {isPending ? 'Clearing...' : 'Clear'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
