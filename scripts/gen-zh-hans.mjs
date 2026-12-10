#!/usr/bin/env node
// 從繁體中文內容產生簡體中文內容。
// 先用 OpenCC 做逐字轉換（tw → cn），再套用下面人工挑過的詞彙表。
// 不用 OpenCC 的整套詞彙轉換：它會把「資料」轉成「数据」、「透視窗」轉成「透窗口」，意思跑掉。
// 只轉字串值，不動 JSON 的鍵。產生後請人工校對一次，再提交。用法：npm run gen:zh-hans
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as OpenCC from 'opencc-js';

const root = fileURLToPath(new URL('../src/content/', import.meta.url));
const convert = OpenCC.Converter({ from: 'tw', to: 'cn' });

// 大陸慣用的說法。順序有意義：長的詞先換。
const KEEP = [
  ['程式码', '代码'],
  ['原始码', '源代码'],
  ['程式', '程序'],
  ['连结', '链接'],
  ['快取', '缓存'],
  ['回圈', '循环'],
  ['释出', '发布'],
  ['开启', '打开'],
  ['回馈', '反馈'],
  ['设定', '设置'],
  ['「', '“'],
  ['」', '”'],
  ['『', '‘'],
  ['』', '’'],
];

const walk = (value) => {
  if (typeof value === 'string') {
    let out = convert(value);
    for (const [from, to] of KEEP) out = out.replaceAll(from, to);
    return out;
  }
  if (Array.isArray(value)) return value.map(walk);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v)]));
  }
  return value;
};

for (const file of await readdir(`${root}zh-hant`)) {
  if (!file.endsWith('.json')) continue;
  const source = JSON.parse(await readFile(`${root}zh-hant/${file}`, 'utf8'));
  await writeFile(`${root}zh-hans/${file}`, `${JSON.stringify(walk(source), null, 2)}\n`);
  console.log(`zh-hans/${file}`);
}
