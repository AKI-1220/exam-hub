export const SUBJECTS = ['Toán', 'Vật lý', 'Hóa học', 'Sinh học', 'Lịch sử', 'Địa lí'];
export const LEVELS = ['Nhận biết', 'Thông hiểu', 'Vận dụng'];
export const TYPES = ['mc', 'tf', 'short'];
// Cấu trúc đề THPT từ 2025
export const FORMAT = {
  'Toán': { minutes: 90, mc: 12, tf: 4, short: 6 },
  'Vật lý': { minutes: 50, mc: 18, tf: 4, short: 6 },
  'Hóa học': { minutes: 50, mc: 18, tf: 4, short: 6 },
  'Sinh học': { minutes: 50, mc: 18, tf: 4, short: 6 },
  'Lịch sử': { minutes: 50, mc: 24, tf: 4, short: 0 },
  'Địa lí': { minutes: 50, mc: 18, tf: 4, short: 6 }
};
// Các góc của mạng nhện: chương theo sách Kết nối tri thức. Toán có thêm chương lớp 10, 11 hay gặp trong đề.
export const CHAPTERS = {
  'Toán': ['Ứng dụng đạo hàm', 'Vectơ không gian', 'Thống kê', 'Nguyên hàm – Tích phân', 'Tọa độ Oxyz', 'Xác suất', 'Lượng giác', 'Mũ – Lôgarit', 'Hình không gian', 'Tọa độ phẳng'],
  'Vật lý': ['Vật lí nhiệt', 'Khí lí tưởng', 'Từ trường', 'Vật lí hạt nhân'],
  'Hóa học': ['Ester – Lipid', 'Carbohydrate', 'Hợp chất nitrogen', 'Polymer', 'Pin điện, điện phân', 'Đại cương kim loại', 'Kim loại IA, IIA', 'Chuyển tiếp, phức chất'],
  'Sinh học': ['Di truyền phân tử', 'Di truyền NST', 'Mở rộng di truyền', 'Di truyền quần thể', 'Tiến hóa', 'Sinh thái quần thể', 'Sinh thái quần xã', 'Phục hồi, bảo tồn'],
  'Lịch sử': ['Chiến tranh lạnh', 'ASEAN', 'Cách mạng, kháng chiến', 'Đổi mới', 'Đối ngoại', 'Hồ Chí Minh'],
  'Địa lí': ['Tự nhiên Việt Nam', 'Dân cư', 'Cơ cấu kinh tế', 'Nông, lâm, thủy sản', 'Công nghiệp', 'Dịch vụ', 'Các vùng kinh tế', 'Biểu đồ, số liệu']
};

export function maxPoints(q) {
  if (q.type === 'tf') return 1;
  if (q.type === 'short') return q.subject === 'Toán' ? 0.5 : 0.25;
  return 0.25;
}
export function normalize(v) {
  return String(v ?? '').trim().toLowerCase().replace(/\s+/g, '').replace(/,/g, '.').replace(/−/g, '-');
}
// Bài làm người khác gửi lên có thể sai kiểu: chỉ nhận đúng kiểu của câu, còn lại coi như bỏ trống
export function clean(q, v) {
  if (q.type === 'mc') return Number.isInteger(v) && v >= 0 && v <= 3 ? v : null;
  if (q.type === 'tf') return Array.isArray(v) ? [0, 1, 2, 3].map(j => typeof v[j] === 'boolean' ? v[j] : null) : null;
  return typeof v === 'string' && v.length <= 100 ? v : null;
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
// Luyện tập / đề tự tạo: câu bỏ trống và chưa xem đáp án thì chưa tính là đã làm
export const attempted = (r, it) => !((r.mode === 'practice' || r.mode === 'bank') && !it.seen && !answered(it.q, it.v));
export function chapterStats(results, subject) {
  const map = new Map(), counted = new Set();
  // Mỗi câu chỉ tính lần làm đầu: từ lần sau người làm đã biết đáp án
  for (const r of [...results].sort((a, b) => a.ts - b.ts)) for (const it of r.items) {
    if (it.q.subject !== subject || counted.has(it.q.id)) continue;
    if (!attempted(r, it)) continue;
    counted.add(it.q.id);
    const s = map.get(it.q.chapter) || { e: 0, m: 0, n: 0 };
    s.e += points(it.q, it.v); s.m += maxPoints(it.q); s.n++;
    map.set(it.q.chapter, s);
  }
  return map;
}
