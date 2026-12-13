/**
 * WCAG 2.1 AA contrast of the theme tokens in index.css, in both themes:
 * 4.5:1 for text (1.4.3) and 3:1 for the outlines of controls (1.4.11).
 */

import { describe, expect, it } from 'vitest';
import { blend, contrast, token } from '@/test/contrast';

const AA_TEXT = 4.5;
const AA_NON_TEXT = 3;

describe('contrast', () => {
  it('matches the WCAG reference values', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
    expect(blend('#000000', '#ffffff', 0.2)).toBe('#cccccc');
  });
});

describe.each(['light', 'dark'] as const)('%s theme contrast', (mode) => {
  const t = (name: string) => token(mode, name);

  it.each([
    ['foreground', 'background'],
    ['card-foreground', 'card'],
    ['popover-foreground', 'popover'],
    ['primary-foreground', 'primary'],
    ['secondary-foreground', 'secondary'],
    ['accent-foreground', 'accent'],
    ['destructive-foreground', 'destructive'],
    ['success-foreground', 'success'],
    ['warning-foreground', 'warning'],
    ['sidebar-foreground', 'sidebar'],
    ['sidebar-accent-foreground', 'sidebar-accent'],
    ['sidebar-primary', 'sidebar-accent'],
    ['primary-text', 'accent'],
    ['destructive-text', 'accent'],
    ['destructive-text', 'popover'],
    ['chart-2', 'card'],
    ['chart-3', 'card'],
  ])('%s is readable on %s', (text, surface) => {
    expect(contrast(t(text), t(surface))).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it.each(['background', 'card', 'sidebar', 'muted', 'popover', 'accent'])(
    'muted-foreground is readable on %s',
    (surface) => {
      expect(contrast(t('muted-foreground'), t(surface))).toBeGreaterThanOrEqual(AA_TEXT);
    }
  );

  it.each(['success', 'warning', 'destructive', 'primary'])(
    '%s text is readable on a page, a card and the tints of badges and banners',
    (name) => {
      const text = t(`${name}-text`);
      for (const surface of ['background', 'card', 'sidebar'].map(t)) {
        for (const alpha of [0, 0.1, 0.2]) {
          const ratio = contrast(text, blend(t(name), surface, alpha));
          expect(ratio, `${name} at ${alpha} on ${surface}`).toBeGreaterThanOrEqual(AA_TEXT);
        }
      }
    }
  );

  it('a focused destructive menu item is readable', () => {
    const focused = blend(t('destructive'), t('popover'), 0.1);
    expect(contrast(t('destructive-text'), focused)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it.each(['primary', 'destructive'])('a hovered %s button is readable', (name) => {
    for (const surface of ['background', 'card'].map(t)) {
      const hovered = blend(t(name), surface, 0.9);
      expect(contrast(t(`${name}-foreground`), hovered)).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });

  it.each(['key', 'string', 'number', 'boolean', 'null'])(
    'JSON %s colour is readable on a card',
    (name) => {
      expect(contrast(t(`json-${name}`), t('card'))).toBeGreaterThanOrEqual(AA_TEXT);
    }
  );

  it.each(['background', 'card'])('control outlines and focus rings show on %s', (surface) => {
    expect(contrast(t('input'), t(surface))).toBeGreaterThanOrEqual(AA_NON_TEXT);
    expect(contrast(t('ring'), t(surface))).toBeGreaterThanOrEqual(AA_NON_TEXT);
  });

  it('the thumb of an unchecked switch shows on its track', () => {
    const thumb = t(mode === 'light' ? 'background' : 'foreground');
    expect(contrast(thumb, t('input'))).toBeGreaterThanOrEqual(AA_NON_TEXT);
  });

  it('popovers are lighter than the page they float over', () => {
    expect(contrast(t('popover'), '#000000')).toBeGreaterThan(contrast(t('background'), '#000000'));
  });
});
