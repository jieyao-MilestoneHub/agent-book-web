import { $, $$, readJson } from './dom';
import { empty, load, save, statuses, type Progress, type StationStatus } from '../lib/progress';

interface HomeData {
  status: Record<StationStatus, string>;
  stations: { num: number; name: string; teaser: string; playable: boolean; enter: string; again: string }[];
  allDone: string;
  next: string;
  sep: string;
}

export function initHome(): void {
  document.documentElement.classList.add('js');
  const data = readJson<HomeData>('home-data');
  if (!data) return;

  let progress = load();
  let undo: Progress | null = null;

  const render = () => {
    const st = statuses(progress, data.stations);
    const doneCount = Object.values(st).filter((s) => s === 'done').length;

    // 進度卡
    const count = $('[data-count]');
    if (count) count.textContent = String(doneCount);
    for (const li of $$('[data-bar]')) li.dataset.status = st[Number(li.dataset.bar)] ?? 'soon';
    const now = data.stations.find((s) => st[s.num] === 'now');
    const next = $('[data-next]');
    if (next) {
      next.replaceChildren();
      if (now) {
        const strong = document.createElement('strong');
        strong.textContent = now.name;
        next.append(data.next, strong, now.teaser ? `${data.sep}${now.teaser}` : '');
      } else next.textContent = data.allDone;
    }

    // 新詞
    let anyTerm = false;
    for (const row of $$('[data-term]')) {
      const on = progress.terms.includes(row.dataset.term ?? '');
      row.hidden = !on;
      anyTerm ||= on;
    }
    const emptyNote = $('[data-glossary-empty]');
    if (emptyNote) emptyNote.hidden = anyTerm;

    const hasProgress = doneCount > 0 || anyTerm || Object.keys(progress.levels).length > 0;
    const resetWrap = $('[data-reset-wrap]');
    if (resetWrap) resetWrap.hidden = !hasProgress && !undo;
    // 第一次來：右邊是「每一站怎麼走」；玩過之後：換成你的進度
    const firstVisit = $('[data-first-visit]');
    const returning = $('[data-returning]');
    if (firstVisit) firstVisit.hidden = hasProgress || Boolean(undo);
    if (returning) returning.hidden = !(hasProgress || undo);

    // 地圖
    for (const btn of $$<HTMLButtonElement>('[data-stop]')) {
      const s = st[Number(btn.dataset.stop)] ?? 'soon';
      btn.dataset.status = s;
      const label = $('[data-status-text]', btn);
      if (label) label.textContent = data.status[s];
    }
    for (const seg of $$('[data-seg]')) {
      const n = Number(seg.dataset.seg);
      // 第 n 段路是第 n 站往第 n+1 站；第 n 站走完就畫實線
      seg.dataset.walked = String(n >= 1 && st[n] === 'done');
    }

    // 按鈕文字：走過的站改成「再走一次」
    for (const a of $$<HTMLAnchorElement>('[data-cta]')) {
      const s = data.stations.find((x) => x.num === Number(a.dataset.cta));
      if (s) a.textContent = st[s.num] === 'done' ? s.again : s.enter;
    }
    const heroCta = $<HTMLAnchorElement>('[data-hero-cta]');
    if (heroCta && !now && heroCta.dataset.again) {
      const full = $('[data-cta-full]', heroCta);
      const short = $('[data-cta-short]', heroCta);
      if (full) full.textContent = heroCta.dataset.again;
      if (short && heroCta.dataset.againShort) short.textContent = heroCta.dataset.againShort;
    }

    // 進站前先想一題：上一站走完才出現，每次隨機抽一題
    for (const box of $$('[data-recall-from]')) {
      const from = Number(box.dataset.recallFrom);
      box.hidden = st[from] !== 'done';
      const items = $$('[data-recall-item]', box);
      if (!box.hidden && items.length && items.every((i) => i.hidden)) {
        const pick = Math.floor(Math.random() * items.length);
        items.forEach((item, i) => (item.hidden = i !== pick));
      }
    }
    return st;
  };

  const select = (num: number) => {
    for (const btn of $$<HTMLButtonElement>('[data-stop]'))
      btn.setAttribute('aria-pressed', String(Number(btn.dataset.stop) === num));
    for (const art of $$('[data-preview]')) art.hidden = Number(art.dataset.preview) !== num;
  };

  const st = render();
  // 預設選「下一站」：剛走完一站回來，直接看到下一站和那題回顧
  const params = new URLSearchParams(location.search);
  const asked = Number(params.get('station'));
  const lastDone = data.stations.filter((s) => st[s.num] === 'done').at(-1)?.num;
  const defaultSel =
    (asked >= 1 && asked <= 9 && asked) ||
    data.stations.find((s) => st[s.num] === 'now')?.num ||
    (lastDone ? Math.min(lastDone + 1, 9) : 2);
  select(defaultSel);

  for (const btn of $$<HTMLButtonElement>('[data-stop]'))
    btn.addEventListener('click', () => select(Number(btn.dataset.stop)));

  // 清除進度，可以復原
  const status = $('[data-reset-status]');
  const undoBtn = $<HTMLButtonElement>('[data-undo]');
  $('[data-reset]')?.addEventListener('click', () => {
    undo = progress;
    progress = empty();
    save(progress);
    if (status) status.textContent = status.dataset.done ?? '';
    if (undoBtn) undoBtn.hidden = false;
    render();
  });
  undoBtn?.addEventListener('click', () => {
    if (!undo) return;
    progress = undo;
    undo = null;
    save(progress);
    if (status) status.textContent = '';
    undoBtn.hidden = true;
    render();
  });

  // 從別的分頁回來時同步進度
  window.addEventListener('storage', () => {
    progress = load();
    render();
  });
}
