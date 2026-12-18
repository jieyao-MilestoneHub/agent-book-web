/**
 * 網站對外的連結。
 *
 * 表單、檢核表、訂閱頁這三條會帶 utm_source=website，週日記數字時才分得出報名是從網站來的。
 * 不放在網站上的：Portaly 早鳥商品頁（1/12 開賣前會顯示售完）、LINE 討論群（只放在表單感謝頁和歡迎信）、讀墨書目（還是草稿）。
 */
const withUtm = (url: string): string => `${url}${url.includes('?') ? '&' : '?'}utm_source=website`;

/**
 * 電子書開賣了沒有。還沒開賣時，網站上只留早鳥表單一個主要按鈕，「購買電子書」先不出現，
 * 免得讀者點進去看到售完或空的商品頁。開賣那天改成 true。
 */
export const SALE_OPEN = false;

export const SITE_LINKS = {
  // 讓人留下聯絡方式
  earlyBird: withUtm('https://tally.so/r/WJRKQj'),
  checklist: withUtm('https://joelagentmap.substack.com/p/ai-20'),
  subscribe: withUtm('https://joelagentmap.substack.com/subscribe'),
  // 購買電子書：Portaly 個人頁（1/12 開賣後，首頁可以把它換成主按鈕）
  buy: 'https://portaly.cc/agentmap',
  // 社群
  threads: 'https://www.threads.com/@joelagentmap',
  instagram: 'https://www.instagram.com/joelagentmap/',
  facebook: 'https://www.facebook.com/profile.php?id=61596871132633',
  // 長文
  vocus: 'https://vocus.cc/salon/agentmap',
  dcard: 'https://www.dcard.tw/@joelagentmap',
  medium: 'https://medium.com/@yhocotw31016',
  blog: 'https://blog.convilyn.com/',
  // 讀者聯絡
  email: 'support@convilyn.com',
  repository: 'https://github.com/jieyao-MilestoneHub/agent-book-web',
} as const;
