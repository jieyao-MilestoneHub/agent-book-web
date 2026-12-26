/**
 * 透視窗：每則回答下方的收據列與過程、視窗底部的花費列。trace 線負責。
 * 只吃事件：事件是真模型還是固定規則產生的，這裡不知道，也不需要知道。
 *
 *   第 0 層  收據列：參考了哪些內容、花費、秒數，收起來剛好一行
 *   第 1 層  走過的路：每一步一列，誰做的、做了什麼、花了多久和多少錢
 *   第 2 層  這一步的全部細節：送進去和拿回來的原文、token、書裡的程式
 */
import type { CreateTraceKit } from '../lib/assistant/contract';
import { loadStrings } from './assistant-trace/load';
import { createMountTrace } from './assistant-trace/mount-trace';
import { createMountLedger } from './assistant-trace/view-ledger';

export const createTraceKit: CreateTraceKit = async (locale) => {
  const strings = await loadStrings(locale);
  return { mountTrace: createMountTrace(strings, locale), mountLedger: createMountLedger(strings) };
};
