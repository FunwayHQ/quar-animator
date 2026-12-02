/**
 * Every custom property the app reads is defined somewhere: in a stylesheet,
 * or set by a component. An undefined one makes its whole declaration fall
 * away silently (a slider thumb with no colour, a monospace field in the UI
 * font), as `--color-primary` did in the onion skin and symbol panels; read
 * with a fallback, it always takes the fallback, whatever the theme.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SRC = join(__dirname, '..');

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return filesUnder(path);
    return /\.(css|tsx?)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('custom properties', () => {
  it('each one read is defined', () => {
    const defined = new Set<string>();
    const read = new Map<string, string[]>();
    for (const file of filesUnder(SRC)) {
      const text = readFileSync(file, 'utf8');
      // Declared in a stylesheet or a style object, or set from code
      for (const m of text.matchAll(/(--[\w-]+)\s*:/g)) defined.add(m[1]!);
      for (const m of text.matchAll(/['"`](--[\w-]+)['"`]/g)) defined.add(m[1]!);
      for (const m of text.matchAll(/var\(\s*(--[\w-]+)\s*[,)]/g)) {
        read.set(m[1]!, [...(read.get(m[1]!) ?? []), file.slice(SRC.length + 1)]);
      }
    }
    const undefinedOnes = [...read]
      .filter(([name]) => !defined.has(name))
      .map(([name, files]) => `${name} in ${[...new Set(files)].join(', ')}`);
    expect(undefinedOnes).toEqual([]);
  });

  it('the old primary colour names follow the theme’s accent', () => {
    const globals = readFileSync(join(SRC, 'styles/globals.css'), 'utf8');
    expect(globals).toMatch(/--color-primary:\s*var\(--color-accent-primary\)/);
    expect(globals).toMatch(/--color-primary-hover:\s*var\(--color-accent-primary-hover\)/);
  });
});
