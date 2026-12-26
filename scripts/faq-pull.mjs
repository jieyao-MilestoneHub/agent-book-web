// 把 Worker 記下的常見問題候選清單拉回來，寫進 src/content/zh-hant/faq.json 的 draft（草稿）。
//
//   ASSISTANT_API=https://<worker 的網址> ADMIN_TOKEN=<管理金鑰> npm run faq:pull
//
// 草稿只是候選：人看過、寫好回答、搬進 reviewed 之後才會進本書導覽的知識庫。
// 提交前 draft 要清空（tests/unit/assistant/kb.test.ts 會檢查），已審的清單不會被這支腳本動到。
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const api = (process.env.ASSISTANT_API ?? '').replace(/\/+$/, '');
const token = process.env.ADMIN_TOKEN ?? '';
if (!api || !token) {
  console.error('請設定環境變數 ASSISTANT_API（Worker 的網址）和 ADMIN_TOKEN（管理金鑰）。');
  process.exit(1);
}

const response = await fetch(`${api}/admin/faq`, { headers: { authorization: `Bearer ${token}` } });
if (!response.ok) {
  console.error(
    `拉不到候選清單：HTTP ${response.status}${response.status === 401 ? '（管理金鑰不對）' : ''}`,
  );
  process.exit(1);
}
const { items } = await response.json();
if (!Array.isArray(items)) {
  console.error('回來的內容不是候選清單。');
  process.exit(1);
}

const file = fileURLToPath(new URL('../src/content/zh-hant/faq.json', import.meta.url));
const faq = JSON.parse(readFileSync(file, 'utf8'));
const reviewed = new Set((faq.reviewed ?? []).map((item) => item.question));

// 同一個問法在不同語系各有一筆：加總次數，問得多的排前面；已經審過的不再列
const merged = new Map();
for (const item of items) {
  if (typeof item?.question !== 'string' || reviewed.has(item.question)) continue;
  const key = `${item.role}\u0000${item.question}`;
  const row = merged.get(key) ?? {
    question: item.question,
    role: item.role,
    count: 0,
    locales: [],
    firstDay: item.firstDay,
    lastDay: item.lastDay,
  };
  row.count += Number(item.count) || 0;
  if (!row.locales.includes(item.locale)) row.locales.push(item.locale);
  if (item.firstDay < row.firstDay) row.firstDay = item.firstDay;
  if (item.lastDay > row.lastDay) row.lastDay = item.lastDay;
  merged.set(key, row);
}
const draft = [...merged.values()].sort((a, b) => b.count - a.count || a.question.localeCompare(b.question));

writeFileSync(file, `${JSON.stringify({ reviewed: faq.reviewed ?? [], draft }, null, 2)}\n`);
console.log(`寫進 ${draft.length} 筆草稿：src/content/zh-hant/faq.json`);
console.log('看過之後，把要收的搬進 reviewed（寫上 answer），清空 draft，再跑 npm run gen:zh-hans。');
