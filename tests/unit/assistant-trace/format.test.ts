import { describe, expect, it } from 'vitest';
import en from '../../../src/content/en/assistant-trace.json';
import zh from '../../../src/content/zh-hant/assistant-trace.json';
import {
  count,
  millis,
  percent,
  secs,
  secsDiff,
  secsNumber,
  share,
  usd,
  usdCap,
  usdCents,
} from '../../../src/scripts/assistant-trace/format';

describe('金額', () => {
  it('不用錢寫 US$0', () => {
    expect(usd(0)).toBe('US$0');
  });
  it('不到一分錢固定四位小數，看得出每一步的差別', () => {
    expect(usd(0.0031)).toBe('US$0.0031');
    expect(usd(0.0004)).toBe('US$0.0004');
    expect(usd(0.001)).toBe('US$0.0010');
  });
  it('一分錢以上去掉尾端的 0，至少留兩位', () => {
    expect(usd(0.012)).toBe('US$0.012');
    expect(usd(0.37)).toBe('US$0.37');
    expect(usd(0.3731)).toBe('US$0.3731');
    expect(usd(1)).toBe('US$1.00');
  });
  it('非常小的金額不會變成 0', () => {
    expect(usd(0.00002)).toBe('US$0.00002');
  });
  it('上限寫兩位小數', () => {
    expect(usdCap(1)).toBe('1.00');
    expect(usdCap(0.5)).toBe('0.50');
  });
});

describe('秒數', () => {
  it('不到 1 秒兩位小數，1 秒以上一位', () => {
    expect(secsNumber(0)).toBe('0.00');
    expect(secsNumber(8)).toBe('0.01');
    expect(secsNumber(910)).toBe('0.91');
    expect(secsNumber(4204)).toBe('4.2');
    expect(secsNumber(12995)).toBe('13.0');
  });
  it('單位照頁面的語言', () => {
    expect(secs(zh, 4204)).toBe('4.2 秒');
    expect(secs(en, 4204)).toBe('4.2 s');
    expect(millis(zh, 2740)).toBe('2,740 毫秒');
    expect(millis(en, 2740)).toBe('2,740 ms');
  });
});

describe('花費列和合計用的寫法', () => {
  it('額度只寫到分', () => {
    expect(usdCents(0.3731)).toBe('US$0.37');
    expect(usdCents(0.9912)).toBe('US$0.99');
    expect(usdCents(0)).toBe('US$0.00');
  });
  it('兩個時間的差用秒寫到小數三位，不並排兩個毫秒數', () => {
    expect(secsDiff(zh, 8)).toBe('0.008 秒');
    expect(secsDiff(zh, -5)).toBe('0.005 秒');
    expect(secsDiff(en, 8)).toBe('0.008 s');
  });
  it('百分比四捨五入到整數', () => {
    expect(percent(0.0024 / 0.0072)).toBe('33');
    expect(percent(1)).toBe('100');
  });
});

describe('數量與比例', () => {
  it('token 加千分位', () => {
    expect(count(2737)).toBe('2,737');
  });
  it('比例在 0 到 1 之間，合計是 0 時不除', () => {
    expect(share(2740, 4204)).toBeCloseTo(0.6518, 3);
    expect(share(5, 0)).toBe(0);
    expect(share(0, 10)).toBe(0);
    expect(share(20, 10)).toBe(1);
  });
});
