#!/usr/bin/env node
// 在本機跑瀏覽器測試：建置、開預覽、跑 Playwright、關掉自己開的預覽，一個指令做完。
//
//   npm run e2e:local -- --port 4333 tests/e2e/assistant-trace-receipt.spec.ts
//   npm run e2e:local -- --port 4333 --no-build -g "收據列"
//
// 為什麼不直接跑 npx playwright test：在 Windows 上，Playwright 自己開的預覽在測試跑完後不會結束，
// 指令會卡住，留下一個佔著連接埠的程序。這支腳本自己管預覽，結束時一定關掉。
// 幾個 worktree 同時開發時，各用各的 --port，並用 --workers 限制同時開幾個瀏覽器（預設 3），
// 才不會互相搶 CPU 而逾時。--port 和 --workers 以外的參數原樣交給 Playwright。
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const take = (name, fallback) => {
  const i = args.indexOf(name);
  if (i < 0) return fallback;
  const [, value] = args.splice(i, 2);
  return value;
};
const flag = (name) => {
  const i = args.indexOf(name);
  if (i >= 0) args.splice(i, 1);
  return i >= 0;
};

const port = Number(take('--port', process.env.E2E_PORT ?? 4322));
const workers = take('--workers', process.env.E2E_WORKERS ?? '3');
const skipBuild = flag('--no-build');
const url = `http://localhost:${port}/`;
const env = { ...process.env, PUBLIC_ASSISTANT_E2E: '1', E2E_PORT: String(port) };
const win = process.platform === 'win32';
// Windows 上 npx 是 .cmd，要透過 shell 才跑得起來
const run = (cmd, argv, options = {}) =>
  spawn(cmd, argv, { cwd: root, env, stdio: 'inherit', shell: win, ...options });
const wait = (child) => new Promise((resolve) => child.on('exit', (code) => resolve(code ?? 1)));
const up = async () => {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(2000) })).ok;
  } catch {
    return false;
  }
};

if (await up()) {
  console.error(`連接埠 ${port} 已經有東西在跑。換一個 --port，或先關掉那個程序。`);
  process.exit(1);
}
if (!skipBuild && (await wait(run('npx', ['astro', 'build']))) !== 0) process.exit(1);

const preview = run('npx', ['astro', 'preview', '--port', String(port), '--ignore-lock'], {
  stdio: 'ignore',
});
const stopPreview = () => {
  if (preview.exitCode !== null) return;
  // shell 開的程序底下還有 node：Windows 要連子程序一起關
  // 用完整路徑：Git Bash 的 PATH 不一定有 System32
  if (win)
    spawnSync(
      `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\taskkill.exe`,
      ['/PID', String(preview.pid), '/T', '/F'],
      {
        stdio: 'ignore',
      },
    );
  else preview.kill('SIGTERM');
};
process.on('SIGINT', () => {
  stopPreview();
  process.exit(130);
});

let code = 1;
try {
  let ready = false;
  for (let i = 0; i < 60 && !ready; i += 1) {
    ready = await up();
    if (!ready) await new Promise((r) => setTimeout(r, 500));
  }
  if (!ready) throw new Error(`預覽沒有在 ${url} 起來`);
  code = await wait(run('npx', ['playwright', 'test', `--workers=${workers}`, ...args]));
} catch (error) {
  console.error(String(error));
} finally {
  stopPreview();
}
process.exit(code);
