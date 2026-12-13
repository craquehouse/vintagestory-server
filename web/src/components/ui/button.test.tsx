import { describe, expect, it } from 'vitest';
import { badgeVariants } from './badge';
import { buttonVariants } from './button';

describe('destructive button and badge', () => {
  // The dark text of the dark theme is readable only on the full colour (7:1), not on a
  // 60% tint of it (3.4:1), so the two must not be combined
  it.each([
    ['button', buttonVariants({ variant: 'destructive' })],
    ['badge', badgeVariants({ variant: 'destructive' })],
  ])('the %s uses the foreground token on the full colour', (_name, className) => {
    const classes = className.split(' ');
    expect(classes).toEqual(
      expect.arrayContaining(['bg-destructive', 'text-destructive-foreground'])
    );
    expect(classes).not.toContain('text-white');
    expect(classes).not.toContain('dark:bg-destructive/60');
  });
});
