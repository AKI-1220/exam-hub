import { SUBJECTS, LEVELS } from './score.js';

const ALIAS = { 'toán': 'Toán', 'lý': 'Vật lý', 'vật lí': 'Vật lý', 'lí': 'Vật lý', 'hóa': 'Hóa học', 'hoá': 'Hóa học', 'hoá học': 'Hóa học', 'sinh': 'Sinh học', 'sử': 'Lịch sử', 'địa': 'Địa lí', 'địa lý': 'Địa lí' };
const findSubject = v => SUBJECTS.find(s => s.toLowerCase() === v.toLowerCase()) || ALIAS[v.toLowerCase()];

export function parse(text) {
  const questions = [], errors = [];
  let subject = '', chapter = '', level = '', set = '', cur = null;

  const finish = () => {
    if (!cur) return;
    const { line, type, body, options, stars, tf, short, why } = cur;
    const bad = msg => errors.push(`Dòng ${line}: ${msg}`);
    const q = { subject: cur.subject, chapter: cur.chapter, level: cur.level, type, q: body.join('\n').trim(), why: why.join('\n').trim() };
    if (cur.set) q.set = cur.set;
    if (cur.img) q.img = cur.img;
    cur = null;
    if (!q.subject) return bad('thiếu dòng "Môn:" hoặc tên môn chưa đúng.');
    if (!q.chapter) return bad('thiếu dòng "Chương:".');
    if (!q.q) return bad('câu hỏi đang trống.');
    if (type === 'mc') {
      if (options.length !== 4) return bad('câu [TN] cần đủ 4 phương án A, B, C, D.');
      if (stars.length !== 1) return bad('câu [TN] cần đúng một dấu * ở đáp án đúng.');
      q.o = options; q.a = stars[0];
    } else if (type === 'tf') {
      if (tf.length !== 4) return bad('câu [DS] cần đủ 4 ý a), b), c), d), mỗi ý kết thúc bằng | Đ hoặc | S.');
      q.statements = tf.map(x => x[0]); q.a = tf.map(x => x[1]);
    } else {
      if (!short) return bad('câu [TLN] thiếu dòng "Đáp án:".');
      q.a = short;
      // Đáp án không phải số thì lúc làm bài mở bàn phím chữ
      if (!/^[-−]?\d+([.,]\d+)?$/.test(short.replace(/\s/g, ''))) q.abc = true;
    }
    questions.push(q);
  };

  String(text).normalize('NFC').split(/\r?\n/).forEach((raw, i) => {
    const s = raw.trim();
    let m;
    if ((m = s.match(/^Môn\s*:\s*(.*)$/i))) { finish(); subject = findSubject(m[1].trim()) || ''; if (!subject) errors.push(`Dòng ${i + 1}: không nhận ra môn "${m[1]}".`); return; }
    if ((m = s.match(/^Đề\s*:\s*(.*)$/i))) { finish(); set = m[1].trim(); return; }
    if ((m = s.match(/^Chương\s*:\s*(.*)$/i))) { finish(); chapter = m[1].trim(); return; }
    if ((m = s.match(/^Mức độ\s*:\s*(.*)$/i))) { finish(); level = LEVELS.find(l => l.toLowerCase() === m[1].trim().toLowerCase()) || ''; return; }
    if ((m = s.match(/^\[(TN|DS|ĐS|TLN)\]\s*(.*)$/i))) {
      finish();
      const tag = m[1].toUpperCase();
      cur = { line: i + 1, subject, chapter, level, set, img: '', type: tag === 'TN' ? 'mc' : tag === 'TLN' ? 'short' : 'tf', body: m[2] ? [m[2]] : [], options: [], stars: [], tf: [], short: '', why: [], inWhy: false };
      return;
    }
    if (!s) return;
    if (!cur) { errors.push(`Dòng ${i + 1}: nội dung nằm ngoài câu hỏi (thiếu [TN], [DS] hoặc [TLN]).`); return; }
    if ((m = s.match(/^Hình\s*:\s*(img:[\w-]+|(?:https?:|data:image\/)\S+|\S+\.(?:png|jpe?g|gif|svg|webp))$/i))) { cur.img = m[1]; return; }
    if ((m = s.match(/^Giải\s*:\s*(.*)$/i))) { cur.inWhy = true; if (m[1]) cur.why.push(m[1]); return; }
    if (cur.inWhy) { cur.why.push(s); return; }
    if (cur.type === 'mc' && (m = s.match(/^(\*)?\s*([A-D])[.)]\s*(.*)$/)) && 'ABCD'.indexOf(m[2]) === cur.options.length) {
      if (m[1]) cur.stars.push(cur.options.length);
      cur.options.push(m[3]); return;
    }
    if (cur.type === 'tf' && (m = s.match(/^[a-d][.)]\s*(.*)\|\s*(Đúng|Sai|Đ|Ð|S)\s*$/i))) {
      cur.tf.push([m[1].trim(), !/^s/i.test(m[2])]); return;
    }
    if (cur.type === 'short' && (m = s.match(/^Đáp án\s*:\s*(.*)$/i))) { cur.short = m[1].trim(); return; }
    if (cur.type === 'mc' && cur.options.length) cur.options[cur.options.length - 1] += '\n' + s;
    else cur.body.push(s);
  });
  finish();
  return { questions, errors };
}

// full: ghi cả dòng trống, để nối nhiều câu thành một file mà câu sau không nhận nhầm mức độ, đề của câu trước
export function serialize(q, full = false) {
  const out = [`Môn: ${q.subject}`, `Chương: ${q.chapter}`];
  if (q.level || full) out.push(`Mức độ: ${q.level || ''}`.trim());
  if (q.set || full) out.push(`Đề: ${q.set || ''}`.trim());
  out.push('', `[${q.type === 'mc' ? 'TN' : q.type === 'tf' ? 'DS' : 'TLN'}] ${q.q}`);
  if (q.img) out.push(`Hình: ${q.img}`);
  if (q.type === 'mc') q.o.forEach((o, i) => out.push(`${q.a === i ? '*' : ''}${'ABCD'[i]}. ${o}`));
  if (q.type === 'tf') q.statements.forEach((t, i) => out.push(`${'abcd'[i]}) ${t} | ${q.a[i] ? 'Đ' : 'S'}`));
  if (q.type === 'short') out.push(`Đáp án: ${q.a}`);
  if (q.why) out.push(`Giải: ${q.why}`);
  return out.join('\n');
}
