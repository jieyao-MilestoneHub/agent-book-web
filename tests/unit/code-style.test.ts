/**
 * 程式碼規範裡能直接檢查的部分（docs/code-style.md）。範圍是智能客服的程式：書的程式移植、Worker、視窗和過程區塊。
 * 判斷類的規則（命名好不好、函式是不是只做一件事）檢查不到，靠審查。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../..', import.meta.url));

const walk = (dir: string): string[] =>
  readdirSync(join(root, dir)).flatMap((name) => {
    const path = `${dir}/${name}`;
    return statSync(join(root, path)).isDirectory() ? walk(path) : [path];
  });

const sources = [
  ...walk('src/lib/assistant'),
  ...walk('worker/src'),
  ...walk('src/scripts').filter((p) => /^src\/scripts\/assistant/.test(p)),
]
  .filter((p) => p.endsWith('.ts'))
  .map((path) => ({ path, text: readFileSync(join(root, path), 'utf8') }));

/** 拿掉註解，只看會執行的程式。 */
const code = (text: string): string =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n');

const offenders = (test: (file: { path: string; text: string }) => boolean): string[] =>
  sources.filter(test).map((f) => relative(root, join(root, f.path)).replaceAll('\\', '/'));

/** 新檔案的行數上限。 */
const MAX_LINES = 400;
/**
 * 規則訂下來時已經超過上限的檔案。這張清單只能變短：拆開之後就從這裡拿掉，不能再加新的。
 * fixtures.ts 是範例資料，不是邏輯。
 */
const LONG_FILES = new Set([
  'src/lib/assistant/fixtures.ts',
  'src/lib/assistant/graph.ts',
  'src/lib/assistant/shop.ts',
  'src/scripts/assistant-trace/view-trace.ts',
]);
/** 規則訂下來時已經有 `as unknown as` 的檔案，各一處。同樣只能變短。 */
const DOUBLE_CASTS = new Set(['src/lib/assistant/graph.ts', 'worker/src/index.ts']);

describe('程式碼規範：智能客服', () => {
  it('找得到要檢查的檔案', () => {
    expect(sources.length).toBeGreaterThan(30);
  });

  it('每個檔案開頭都有一段說明', () => {
    // 至少要有一行寫了字的說明，不是空的註解
    expect(offenders(({ text }) => !/^\/\*\*\s*\n? ?\*? ?\S/.test(text))).toEqual([]);
  });

  it('不用 any、@ts-ignore、@ts-expect-error、eslint-disable', () => {
    expect(
      offenders(
        ({ text }) =>
          /@ts-ignore|@ts-expect-error|eslint-disable/.test(text) ||
          /(:|<|as|,)\s*any\b(?!\w)/.test(code(text)),
      ),
    ).toEqual([]);
  });

  it('不留 TODO、FIXME、XXX、HACK', () => {
    expect(offenders(({ text }) => /\b(TODO|FIXME|XXX|HACK)\b/.test(text))).toEqual([]);
  });

  it('`as unknown as` 只在清單裡的檔案，各一處', () => {
    const count = (text: string) => code(text).match(/\bas unknown as\b/g)?.length ?? 0;
    expect(offenders(({ path, text }) => count(text) > (DOUBLE_CASTS.has(path) ? 1 : 0))).toEqual([]);
  });

  it(`新檔案不超過 ${MAX_LINES} 行`, () => {
    expect(
      offenders(({ path, text }) => !LONG_FILES.has(path) && text.split('\n').length > MAX_LINES),
    ).toEqual([]);
  });

  it('超過上限的清單裡沒有已經拆好或刪掉的檔案', () => {
    const stale = [...LONG_FILES].filter((path) => {
      const file = sources.find((f) => f.path === path);
      return !file || file.text.split('\n').length <= MAX_LINES;
    });
    expect(stale).toEqual([]);
  });

  it('catch 不是空的：吞掉錯誤要寫一行為什麼', () => {
    expect(offenders(({ text }) => /catch\s*(\([^)]*\))?\s*\{\s*\}/.test(text))).toEqual([]);
  });
});
