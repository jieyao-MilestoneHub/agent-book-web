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
  ['设定', '设置'],
  ['预设', '默认'],
  ['呼叫', '调用'],
  ['资讯', '信息'],
  ['帐单', '账单'],
  ['帐号', '账号'],
  ['追踪', '关注'],
  ['品质', '质量'],
  ['讯息', '消息'],
  ['范例', '示例'],
  ['介面', '界面'],
  ['登入', '登录'],
  ['支援', '支持'],
  // 「资料」指可以被读取、外泄的数据时才改；指店里文件、找资料时照旧
  ['训练资料', '训练数据'],
  ['私人资料', '个人数据'],
  ['顾客资料', '顾客数据'],
  ['订单资料', '订单数据'],
  ['改资料', '改数据'],
  ['把资料带出去', '把数据带出去'],
  ['资料外泄', '数据泄露'],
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
