// Hand-checked equivalents. Keep every source ID and its independent history.
const equivalents = new Map();
for (const group of [
  ['zju-lkj-006', 'zju-lkj-088'],
  ['zju-lkj-059', 'zju-lkj-089', 'zju-xht-hw7-09'],
  ['zju-lkj-062', 'zju-xht-hw7-06'],
  ['zju-lkj-063', 'zju-xht-hw7-08'],
]) for (const id of group) equivalents.set(id, group[0]);

export function uniquePractice(questions) {
  const seen = new Set();
  return questions.filter(q => {
    const key = equivalents.get(q.id) || q.id;
    if (q.unavailable || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export const kinds = { choice: '单选', tf: '判断', blank: '填空', calc: '计算', other: '综合' };
export function questionKind(raw, options) {
  if (raw.sourceType?.startsWith('多空选择')) return 'blank';
  if (options.length === 2 && ['true', 'false'].every(s => options.some(o => o.text.toLowerCase() === s))) return 'tf';
  return raw.optionsHtml?.length ? 'choice' : 'other';
}

// 24–25 秋冬回忆卷第 25 题。仅补显示条件，不改变原始题目哈希。
export function completeStem(id, html) {
  // 独立练习时补回相邻题共用的图和作业原有的五个输入。
  if (id === 'cn-4-080') return html.replace('In the figure for the preceding question', 'In the network below') +
    '<img alt="Network topology" loading="lazy" src="../vendor/kaoyan-408-networks/assets/ch4/quiz-4.2-q79.webp">';
  if (id === 'zju-hjs-hw5-03') return html +
    '<ol type="a"><li>135.46.63.10</li><li>135.46.57.14</li><li>135.46.52.2</li><li>192.53.40.7</li><li>192.53.56.7</li></ol>';
  if (id === 'zju-lkj-039') return html.replace('222.101.10.32', '202.101.10.32');
  if (id === 'zju-lkj-069') return html.replace('The purpose of is', 'The purpose of ______ is');
  if (id === 'zju-past-2526-07') return html.replace('per hop', 'per hop over two hops');
  if (id === 'zju-past-2122-01') return '<p>Name one limited-contention protocol.</p>';
  if (id === 'zju-past-2122-03') return '<p>List the standard textbook methods of assigning VLAN membership. Is a TCP port number one of them?</p>';
  if (id === 'zju-past-2425-12') return '<p>Under MACA, may X transmit after hearing an RTS but no CTS? Explain the timing.</p>';
  if (id === 'zju-hjs-hw5-08') return html.replace('which subnet mask is possible?', 'which listed subnet mask has the longest valid prefix?');
  if (id === 'zju-lkj-052') return html.replace('if the next six transmission bursts are all successful?', 'at the start of the sixth burst after the timeout, assuming successful delivery and doubling capped at the slow-start threshold?');
  if (id === 'zju-lkj-092') return html.replace('How long does it take before the receiving buffer of B is full?', 'how many milliseconds elapse through the end of the RTT in which B’s buffer fills? Assume an initial window of 1 MSS.');
  if (['zju-lkj-062', 'zju-xht-hw7-06'].includes(id)) return html.replace('<p>', '<p>Assume HTTP/1.1. ');
  if (id !== 'zju-past-2425-13') return html;
  return html.replace('in the source', 'below') +
    '<table><thead><tr><th>Station</th><th>Chip sequence</th></tr></thead><tbody>' +
    ['00011011','00101110','01011100','01000010'].map((code, i) =>
      `<tr><th scope="row">${'ABCD'[i]}</th><td><code>${code}</code></td></tr>`).join('') + '</tbody></table>';
}

// Previews only. The question card always shows the complete shared context.
export function questionPreview(id, stem) {
  if (/^zju-lkj22-hw2-06[a-g]$/.test(id)) return stem.split(/\([1-7]\)\s+/).at(-1).split(' (Protocol numbers')[0];
  const match = /^zju-lkj-(\d+)$/.exec(id);
  const n = Number(match?.[1]);
  if (n >= 71 && n <= 74) {
    const delay = n % 2 ? 'Transmission' : 'Propagation';
    return `${delay} delay · ${n < 73 ? '10⁷ bits, 100 kbps' : '10³ bits, 1 Gbps'}`;
  }
  if (n === 75) return 'Compare transmission and propagation delays in the two cases.';
  if (n >= 53 && n <= 56) return stem.replace(/^.*?100 and 220\.\s*/, '');
  if (n >= 76 && n <= 83) return stem.replace(/^.*?answer this question\.\s*/, '');
  return stem;
}

const labels = {
  '2::码分复用（CDM / CDMA）与正交内积解码': 'CDMA 正交解码',
  '3::海明距离与海明码（Hamming Distance & Hamming Code）': '海明距离与海明码',
  '4::IPv4 数据报分片（Fragmentation）与 RFC 791 黄金公式': 'IPv4 分片与重组',
  '5::高频熟知端口号与承载协议速查表（必背！）': '熟知端口号与承载协议',
  '2::常用技术': '信道复用技术', '4::典型应用': 'ICMP 应用（Ping 与 Traceroute）',
  '2::基本概念': '物理层基础', '3::三个问题': '组帧、透明传输与差错检测',
  '3::工作状态': 'PPP 工作状态', '3::帧格式': 'PPP 帧格式',
  '5::概述': '传输层概述', '5::两个重要协议': 'TCP 与 UDP',
  '4::数据报首部': 'IPv6 数据报首部', '3::MAC 帧': '802.11 MAC 帧',
};
export function topicLabel(ch, topic) {
  return labels[`${ch}::${topic}`] || topic;
}

export function filterCatalog(questions, state, getStatus, isStarred) {
  const terms = state.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return questions.filter(q => {
    if (state.pool && state.pool !== (q.isZjuBank ? 'zju' : 'core')) return false;
    if (state.ch && q.noteChapter !== Number(state.ch)) return false;
    if (state.kind && q.kind !== state.kind) return false;
    if (state.review && q.reviewStatus !== state.review) return false;
    if (state.status === 'starred' ? !isStarred(q.id) : state.status && getStatus(q) !== state.status) return false;
    return terms.every(t => q.searchHaystack.includes(t));
  });
}
