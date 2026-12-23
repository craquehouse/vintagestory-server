// @vitest-environment node
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const CLI = path.join(import.meta.dirname, 'node_modules/@playwright/test/cli.js');

/** The tests Playwright would run, one line each. It opens no browser and no page. */
function listed(specs: string, ...args: string[]): string[] {
  const output = execFileSync(
    process.execPath,
    [CLI, 'test', '--list', '--reporter=list', ...args],
    {
      cwd: import.meta.dirname,
      env: { ...process.env, E2E_SPECS: specs, FORCE_COLOR: '0' },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  return output.split('\n').filter((line) => /^ +\[chromium/.test(line));
}

const inLayoutSpec = (line: string) => line.includes('] › layout-widths.spec.ts:');

// CI runs the untagged tests in two jobs (Story 37.5): a test in neither would never run
describe('the parts of the E2E tests', { timeout: 60_000 }, () => {
  it('hold every test once', () => {
    const all = listed('');
    const layout = listed('layout');
    const rest = listed('rest');

    expect(all.length).toBeGreaterThan(0);
    expect(new Set(all).size).toBe(all.length);
    expect([...layout, ...rest].sort()).toEqual([...all].sort());
    expect(layout).toEqual(all.filter(inLayoutSpec));
    expect(layout.some((line) => line.includes('[chromium] '))).toBe(true);
    expect(layout.some((line) => line.includes('[chromium-wide-font] '))).toBe(true);
  });

  it("are narrowed down by a developer's own arguments, never widened", () => {
    const args = ['layout-widths', 'mods-navigation', '--grep', 'phone|tab'];
    const all = listed('', ...args);
    const layout = listed('layout', ...args);
    const rest = listed('rest', ...args);

    expect(layout.length).toBeGreaterThan(0);
    expect(layout).toEqual(all.filter(inLayoutSpec));
    expect(rest.length).toBeGreaterThan(0);
    expect(rest).toEqual(all.filter((line) => !inLayoutSpec(line)));
  });

  it('refuse a name that is neither', () => {
    expect(() => listed('layuot')).toThrow(/E2E_SPECS must be layout or rest/);
  });
});
