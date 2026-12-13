import { Link } from 'react-router';

/** Shown next to change controls while the game server is not running (Epic 27 ADR-9 decision 4). */
export function NeedsRunningNote({ id, testId }: { id: string; testId: string }) {
  return (
    <p id={id} className="text-sm text-muted-foreground" data-testid={testId}>
      Changes need the server to be running.{' '}
      <Link to="/" className="underline underline-offset-2 hover:text-foreground">
        Go to the server controls
      </Link>
    </p>
  );
}
