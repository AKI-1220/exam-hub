export const SUBJECTS = ['Toán', 'Vật lý', 'Hóa học', 'Sinh học', 'Tiếng Anh'];
export const LEVELS = ['Nhận biết', 'Thông hiểu', 'Vận dụng'];
export const TYPES = ['mc', 'tf', 'short'];
// Cấu trúc đề THPT từ 2025
export const FORMAT = {
  'Toán': { minutes: 90, mc: 12, tf: 4, short: 6 },
  'Vật lý': { minutes: 50, mc: 18, tf: 4, short: 6 },
  'Hóa học': { minutes: 50, mc: 18, tf: 4, short: 6 },
  'Sinh học': { minutes: 50, mc: 18, tf: 4, short: 6 },
  'Tiếng Anh': { minutes: 50, mc: 40, tf: 0, short: 0 }
};
// 6 chương lớp 12 trước, sau đó là các chương lớp 10, 11 hay có trong đề
export const TOAN_CHAPTERS = ['Ứng dụng đạo hàm', 'Vectơ không gian', 'Thống kê', 'Nguyên hàm – Tích phân', 'Tọa độ Oxyz', 'Xác suất', 'Lượng giác', 'Mũ – Lôgarit', 'Hình không gian', 'Tọa độ phẳng'];

export function maxPoints(q) {
  if (q.type === 'tf') return 1;
  if (q.type === 'short') return q.subject === 'Toán' ? 0.5 : 0.25;
  return 0.25;
}
export function normalize(v) {
  return String(v ?? '').trim().toLowerCase().replace(/\s+/g, '').replace(/,/g, '.').replace(/−/g, '-');
}
export function answered(q, v) {
  if (q.type === 'tf') return Array.isArray(v) && v.some(x => x === true || x === false);
  return v !== undefined && v !== null && v !== '';
}
// Phần điểm đạt được, từ 0 đến 1
export function fraction(q, v) {
  if (!answered(q, v)) return 0;
  if (q.type === 'mc') return v === q.a ? 1 : 0;
  if (q.type === 'tf') return [0, 0.1, 0.25, 0.5, 1][q.a.filter((a, j) => v[j] === a).length];
  const x = normalize(v), y = normalize(q.a);
  return x === y || (x !== '' && !isNaN(x) && !isNaN(y) && Number(x) === Number(y)) ? 1 : 0;
}
export const points = (q, v) => fraction(q, v) * maxPoints(q);

export function grade(questions, answers) {
  let earned = 0, max = 0, correct = 0;
  questions.forEach((q, i) => {
    earned += points(q, answers[i]);
    max += maxPoints(q);
    if (fraction(q, answers[i]) === 1) correct++;
  });
  return { score: max ? Math.round(earned / max * 1000) / 100 : 0, correct, total: questions.length };
}
export function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
export const sortByType = list => list.slice().sort((a, b) => TYPES.indexOf(a.type) - TYPES.indexOf(b.type));
// Không lặp câu, không thêm câu giữ chỗ: ngân hàng có bao nhiêu thì lấy bấy nhiêu.
export function pickExam(bank, subject) {
  const f = FORMAT[subject];
  return TYPES.flatMap(t => shuffle(bank.filter(q => q.subject === subject && q.type === t)).slice(0, f[t]));
}
export function chapterStats(results, subject) {
  const map = new Map();
  for (const r of results) for (const it of r.items) {
    if (it.q.subject !== subject) continue;
    const s = map.get(it.q.chapter) || { e: 0, m: 0, n: 0 };
    s.e += points(it.q, it.v); s.m += maxPoints(it.q); s.n++;
    map.set(it.q.chapter, s);
  }
  return map;
}
