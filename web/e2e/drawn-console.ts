import type { Page } from '@playwright/test';

/** A piece of console text in one style, as the browser shows it. */
export interface DrawnText {
  text: string;
  color: string;
  background: string;
  isBold: boolean;
  isItalic: boolean;
  isUnderlined: boolean;
}

/**
 * The rows xterm drew, each as its pieces. The colours are read from the page and not from the
 * terminal, because xterm changes a colour as it draws it (`minimumContrastRatio`).
 */
export async function drawnConsole(page: Page): Promise<DrawnText[][]> {
  return page.locator('.xterm-rows > div').evaluateAll((rows) => {
    const hex = (color: string) =>
      '#' +
      (color.match(/\d+/g) ?? [])
        .slice(0, 3)
        .map((channel) => Number(channel).toString(16).padStart(2, '0'))
        .join('');
    const isSeeThrough = (color: string) => /^rgba\(.*, 0\)$/.test(color);
    return rows.map((row) =>
      [...row.querySelectorAll('span')].map((span) => {
        let behind: Element = span;
        while (isSeeThrough(getComputedStyle(behind).backgroundColor) && behind.parentElement) {
          behind = behind.parentElement;
        }
        const style = getComputedStyle(span);
        return {
          text: span.textContent ?? '',
          color: hex(style.color),
          background: hex(getComputedStyle(behind).backgroundColor),
          isBold: Number(style.fontWeight) >= 600,
          isItalic: style.fontStyle === 'italic',
          isUnderlined: style.textDecorationLine === 'underline',
        };
      })
    );
  });
}
