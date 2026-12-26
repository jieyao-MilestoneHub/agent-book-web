/** 記進候選清單之前，程式再遮一次個資。 */
import { describe, expect, it } from 'vitest';
import { maskPii, MAX_QUESTION_CHARS } from '../../../worker/src/faq';

describe('maskPii', () => {
  it.each([
    ['我的信箱是 amy.lin+shop@example.com.tw，可以寄確認信嗎？', '我的信箱是 〔信箱〕，可以寄確認信嗎？'],
    ['電話 0912-345-678 聯絡我', '電話 〔電話〕 聯絡我'],
    ['電話 0912 345 678 聯絡我', '電話 〔電話〕 聯絡我'],
    ['打 +886 2 2345 6789 找我', '打 〔電話〕 找我'],
    ['手機 0912345678', '手機 〔數字〕'],
    ['卡號 4111111111111111 可以退刷嗎', '卡號 〔數字〕 可以退刷嗎'],
    ['會員編號 123456 的訂單', '會員編號 〔數字〕 的訂單'],
  ])('%s', (input, expected) => {
    expect(maskPii(input)).toBe(expected);
  });

  it('訂單編號留著，短的數字（金額、天數、尺寸）不動', () => {
    expect(maskPii('QY2611110146 的鞋子 24 號，滿 NT$990 免運，7 天內可以退嗎？')).toBe(
      'QY2611110146 的鞋子 24 號，滿 NT$990 免運，7 天內可以退嗎？',
    );
    expect(maskPii('11 月 19 日以前')).toBe('11 月 19 日以前');
  });

  it('退換貨單號裡的數字會被遮掉（只有訂單編號例外）', () => {
    expect(maskPii('R1117001 退款多少')).toBe('R〔數字〕 退款多少');
  });

  it('壓掉多餘的空白，太長就截斷', () => {
    expect(maskPii('  運費\n\n怎麼算？  ')).toBe('運費 怎麼算？');
    expect(maskPii('問'.repeat(500))).toHaveLength(MAX_QUESTION_CHARS);
  });
});
