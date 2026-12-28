/**
 * 照關鍵字找資料（BM25）。移植自書的 ch_06/code/retrieval.py（只用 BM25 的那條路）
 * 與它用的 rank_bm25.BM25Okapi：算式、參數、運算順序都照原樣，分數才對得上 tests/fixtures/assistant/bm25.json。
 */

/** 書的 tok()：英數（含 - 和 $）整串當一個詞；中文每兩個字一組，只有一個字就單獨一組。 */
export const tok = (text: string): string[] => {
  const toks: string[] = text.match(/[A-Za-z0-9\-$]+/g) ?? [];
  for (const run of text.match(/[\u4e00-\u9fff]+/g) ?? []) {
    if (run.length === 1) toks.push(run);
    else for (let i = 0; i < run.length - 1; i += 1) toks.push(run.slice(i, i + 2));
  }
  return toks;
};

export interface Fragment {
  name: string;
  text: string;
}

export interface Ranked extends Fragment {
  score: number;
}

export interface Retriever {
  readonly fragments: readonly Fragment[];
  /** 每一段的 BM25 分數，順序同 fragments。 */
  scores(question: string): number[];
  /** 全部片段照分數由高到低排（同分照原本的順序）。 */
  ranking(question: string): Ranked[];
  /** 書的 Retriever.top：分數大於 0 的前 k 段。 */
  top(question: string, k?: number): Ranked[];
}

export const K = 2;

/** rank_bm25.BM25Okapi，k1=1.5、b=0.75、epsilon=0.25。 */
export const createRetriever = (
  fragments: readonly Fragment[],
  { k1 = 1.5, b = 0.75, epsilon = 0.25 }: { k1?: number; b?: number; epsilon?: number } = {},
): Retriever => {
  const docFreqs: Map<string, number>[] = [];
  const docLen: number[] = [];
  const nd = new Map<string, number>();
  let total = 0;
  for (const { text } of fragments) {
    const words = tok(text);
    docLen.push(words.length);
    total += words.length;
    const freq = new Map<string, number>();
    for (const w of words) freq.set(w, (freq.get(w) ?? 0) + 1);
    docFreqs.push(freq);
    for (const w of freq.keys()) nd.set(w, (nd.get(w) ?? 0) + 1);
  }
  const size = fragments.length;
  const avgdl = size ? total / size : 0;

  // 太常見的詞 idf 會是負的：改成 epsilon × 平均 idf
  const idf = new Map<string, number>();
  const negative: string[] = [];
  let idfSum = 0;
  for (const [word, freq] of nd) {
    const value = Math.log(size - freq + 0.5) - Math.log(freq + 0.5);
    idf.set(word, value);
    idfSum += value;
    if (value < 0) negative.push(word);
  }
  const eps = idf.size ? epsilon * (idfSum / idf.size) : 0;
  for (const word of negative) idf.set(word, eps);

  const scores = (question: string): number[] => {
    const out = new Array<number>(size).fill(0);
    for (const q of tok(question)) {
      const weight = idf.get(q) ?? 0;
      for (let i = 0; i < size; i += 1) {
        const qf = docFreqs[i]?.get(q) ?? 0;
        out[i] =
          (out[i] ?? 0) + weight * ((qf * (k1 + 1)) / (qf + k1 * (1 - b + (b * (docLen[i] ?? 0)) / avgdl)));
      }
    }
    return out;
  };

  const ranking = (question: string): Ranked[] => {
    const s = scores(question);
    return fragments
      .map((f, i) => ({ name: f.name, text: f.text, score: s[i] ?? 0 }))
      .sort((x, y) => y.score - x.score);
  };

  return {
    fragments,
    scores,
    ranking,
    top: (question, k = K) =>
      ranking(question)
        .filter((r) => r.score > 0)
        .slice(0, k),
  };
};
