/**
 * WCAG 2.1 contrast, and the theme tokens of index.css, for tests.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

type Rgb = [number, number, number];

function toRgb(hex: string): Rgb {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`not a #rrggbb colour: ${hex}`);
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
}

/** `color` at `alpha` over `backdrop`: what Tailwind's `bg-x/20` looks like on a surface. */
export function blend(color: string, backdrop: string, alpha: number): string {
  const under = toRgb(backdrop);
  const mixed = toRgb(color).map((value, i) => Math.round(value * alpha + under[i] * (1 - alpha)));
  return `#${mixed.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}

function luminance(hex: string): number {
  const [r, g, b] = toRgb(hex).map((value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The WCAG contrast ratio of two colours, from 1 to 21. */
export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const css = readFileSync(path.resolve(import.meta.dirname, '../styles/index.css'), 'utf8');

/** A theme token's value in index.css, with `var(--other)` followed. */
export function token(mode: 'light' | 'dark', name: string): string {
  const selector = mode === 'light' ? ':root' : '.dark';
  const start = css.indexOf(`\n${selector} {`);
  const block = css.slice(start, css.indexOf('\n}', start));
  const value = new RegExp(`\\n\\s*--${name}:\\s*([^;]+);`).exec(block)?.[1];
  if (start < 0 || value === undefined) throw new Error(`no --${name} in ${selector}`);
  const reference = /^var\(--([\w-]+)\)$/.exec(value);
  return reference ? token(mode, reference[1]) : value;
}
