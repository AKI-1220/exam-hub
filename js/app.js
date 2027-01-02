import { firebaseConfig } from './config.js';
import { createStore, ls, GRACE, isCode } from './store.js';
import { parse, serialize } from './parser.js';
import { EXAMS } from './exams.js';
import { xlsx } from './xlsx.js';
import { SUBJECTS, LEVELS, TYPES, FORMAT, CHAPTERS, answered, fraction, points, maxPoints, grade, shuffle, sortByType, pickExam, chapterStats, attempted, clean } from './score.js';

const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Các dòng liền nhau dạng "| ô | ô |" được vẽ thành bảng
function text(s) {
  return String(s ?? '').split(/((?:^[ \t]*\|.*\|[ \t]*(?:\n|$))+)/m).map((part, i) => {
    if (i % 2 === 0) return esc(part.replace(/\n$/, '')).replace(/\n/g, '<br>');
    const rows = part.trim().split('\n').map(line => line.trim().slice(1, -1).split('|'));
    return `<div class="table-wrap"><table class="qtable">${rows.map(r => `<tr>${r.map(c => `<td>${esc(c.trim())}</td>`).join('')}</tr>`).join('')}</table></div>`;
  }).join('');
}
// Hình tải lên từ trang Quản trị có dạng "img:mã", nội dung được lấy riêng khi hiện câu hỏi
const figure = q => !q.img ? '' : `<img class="qfig" ${q.img.startsWith('img:') ? `data-img="${esc(q.img.slice(4))}"` : `src="${esc(q.img)}"`} alt="Hình vẽ của câu hỏi">`;
const images = new Map();
function hydrate(el) {
  el.querySelectorAll('img[data-img]:not([src])').forEach(async img => {
    const id = img.dataset.img;
    if (!images.has(id)) images.set(id, store.getImage(id).catch(e => { console.error(e); }));
    const data = await images.get(id);
    if (data?.startsWith('data:image/')) img.src = data;
    else { images.delete(id); img.alt = 'Không tải được hình'; }
  });
}
// Thu nhỏ ảnh để mỗi hình chỉ vài chục đến hơn trăm KB
async function shrink(file) {
  const bmp = await createImageBitmap(file);
  for (let width = Math.min(900, bmp.width); ; width = Math.round(width * 0.8)) {
    const c = document.createElement('canvas');
    c.width = width; c.height = Math.max(1, Math.round(bmp.height * width / bmp.width));
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
    let data = c.toDataURL('image/webp', 0.85);
    if (!data.startsWith('data:image/webp')) data = c.toDataURL('image/jpeg', 0.85);
    if (data.length <= 200000 || width <= 300) return data;
  }
}
// Tìm kiếm không cần gõ dấu
const fold = v => String(v ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
const ROOM_LIFE = 24 * 3600000; // phòng công khai chờ lâu hơn thế này coi như bỏ
const MODES = { practice: 'Luyện tập', exam: 'Thi thử', bank: 'Đề tự tạo', room: 'Phòng luyện' };
const CAUSES = ['Chưa tự xác định', 'Mất kiến thức nền', 'Chưa hiểu bản chất', 'Nhầm công thức/định nghĩa', 'Sai biến đổi hoặc tính toán', 'Đọc thiếu/nhầm dữ kiện', 'Chọn nhầm đáp án', 'Thiếu kỹ năng', 'Hết thời gian', 'Khác'];
const MIN_QUESTIONS = 3; // số câu tối thiểu của một chương để gợi ý ôn tập
const BUNDLED = EXAMS.flatMap(e => parse(e.text).questions.map((q, i) => ({ ...q, id: `${e.id}-${i + 1}`, builtin: true })));

let store, user = null, isAdmin = false, bank = [], results = [], memberNo = null; // null: đang cấp, 0: chưa cấp được
let quiz = null, page = 'home';
let roomCode = '', roomData = null, roomMembers = [], unwatch = null, lobbyPhase = '';
let board = null; // bảng điểm phòng xếp hạng đã hết giờ
let secretBank = []; // đề kín, chỉ quản trị tải được
let radarSubject = 'Toán', mistakeFilter = 'all', causeFilter = '', adminFilter = 'all', editId = '', parsed = [];
let adminSet = '', adminSearch = '', adminShown = 50, scoreList = [], people = [], reports = [];
let mistakesShown = 50, historyShown = 50;
let skew = 0; // giờ máy chủ trừ giờ máy, để máy chỉnh sai giờ không mất bài trong phòng
const serverNow = () => Date.now() + skew;
async function syncClock() {
  try {
    // Đường dẫn không có thật và khác nhau mỗi lần, để bộ đệm của máy chủ không trả lại giờ cũ
    const sent = Date.now(), res = await fetch(`time-${sent}`, { method: 'HEAD', cache: 'no-store' });
    const date = Date.parse(res.headers.get('date'));
    if (!date) return;
    const off = date + (Number(res.headers.get('age')) || 0) * 1000 + 500 - (sent + Date.now()) / 2;
    skew = Math.abs(off) > 2000 ? Math.round(off) : 0; // số nguyên: luật Firestore đòi mốc giờ là số nguyên
  } catch (e) { console.error(e); }
}
// Chờ tối đa ms mili giây; quá giờ thì trả về undefined
const soon = (p, ms) => Promise.race([p, new Promise(done => setTimeout(done, ms))]);
// Điện thoại, kể cả khi xoay ngang
const compact = () => window.innerWidth <= 800 || window.innerHeight <= 500;
let autoFull = false; // đang phóng to toàn màn hình chỉ vì màn nhỏ
const busy = new Set(); // việc đang chạy: bấm lần nữa không làm thêm
async function once(key, el, run) {
  if (busy.has(key)) return toast('Đang xử lý, chờ một chút...');
  busy.add(key);
  try {
    const wait = run();
    if (wait?.then) { if (el) el.disabled = true; await wait; }
  } finally { busy.delete(key); if (el) el.disabled = false; }
}
// Nút quay lại của điện thoại: mỗi lần đổi trang ghi một mốc trong lịch sử trình duyệt
function mark(p) { if (history.state?.page !== p) history.pushState({ page: p }, ''); }
function markResult() { history.state?.page === 'quiz' ? history.replaceState({ page: 'result' }, '') : mark('result'); }

/* ---------- tiện ích ---------- */
function typeset(el) {
  if (window.katex) window.renderMathInElement?.(el, { delimiters: [{ left: '$$', right: '$$', display: true }, { left: '$', right: '$', display: false }], throwOnError: false });
  hydrate(el);
  fitMath(el);
  document.fonts?.ready.then(() => fitMath(el));
}
// Công thức dài hơn khung (hay gặp trên điện thoại): thu nhỏ bớt, vẫn còn dài thì cho kéo ngang
function fitMath(el) {
  el.querySelectorAll('.katex').forEach(k => {
    k.classList.remove('wide'); k.style.fontSize = '';
    const box = k.closest('div, p, td, li, label, h2, h3');
    if (!box?.clientWidth) return;
    const css = getComputedStyle(box), left = parseFloat(css.paddingLeft), right = parseFloat(css.paddingRight);
    if (k.getBoundingClientRect().right <= box.getBoundingClientRect().right - right + 1) return;
    const room = box.clientWidth - left - right;
    const widest = Math.max(0, ...[...k.querySelectorAll('.katex-html > .base')].map(b => b.getBoundingClientRect().width));
    if (widest > room) k.style.fontSize = `${(1.21 * Math.max(.75, room / widest)).toFixed(3)}em`;
    k.classList.add('wide');
  });
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const today = () => new Date().toLocaleDateString('sv-SE'); // dạng 2027-01-31
function render(html) { const v = $('#view'); v.innerHTML = html; typeset(v); }
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), 3500);
}
let answerModal = null;
function ask(message, yes = 'Đồng ý') {
  closeModal(false);
  $('#modal').innerHTML = `<div class="panel"><p>${text(message)}</p><div class="row"><button data-act="yes">${esc(yes)}</button><button class="ghost" data-act="no">Quay lại</button></div></div>`;
  $('#modal').classList.remove('hidden');
  return new Promise(resolve => { answerModal = resolve; });
}
function closeModal(value) {
  $('#modal').classList.add('hidden');
  const done = answerModal; answerModal = null; done?.(value);
}
const REASONS = ['Đáp án sai', 'Đề sai hoặc thiếu', 'Hình hoặc công thức lỗi', 'Khác'];
function reportForm() {
  closeModal(false);
  $('#modal').innerHTML = `<div class="panel"><b>Báo câu sai</b><select id="repReason" class="field">${REASONS.map(x => `<option>${x}</option>`).join('')}</select><textarea id="repNote" class="field note" maxlength="300" placeholder="Nói rõ hơn (không bắt buộc)"></textarea><div class="row"><button data-act="yes">Gửi</button><button class="ghost" data-act="no">Quay lại</button></div></div>`;
  $('#modal').classList.remove('hidden');
  return new Promise(resolve => { answerModal = ok => resolve(ok ? { reason: $('#repReason').value, note: Array.from($('#repNote').value.trim()).slice(0, 300).join('') } : null); });
}
const reportButton = (i, id = '') => `<button class="ghost report-link" data-act="reportQ" data-i="${i}" data-id="${esc(id)}">⚠ Báo câu sai</button>`;
function errorText(e) {
  return ({
    'auth/invalid-email': 'Email chưa đúng định dạng.',
    'auth/weak-password': 'Mật khẩu cần ít nhất 6 ký tự.',
    'auth/email-already-in-use': 'Email này đã đăng ký.',
    'auth/invalid-credential': 'Sai email hoặc mật khẩu.',
    'auth/missing-password': 'Bạn chưa nhập mật khẩu.',
    'auth/too-many-requests': 'Thử lại sau ít phút.',
    'auth/network-request-failed': 'Không có mạng.',
    'room/not-found': 'Không tìm thấy mã phòng.',
    'room/started': 'Phòng đã bắt đầu, không vào thêm được.',
    'room/closed': 'Phòng đã bị hủy.',
    'room/banned': 'Chủ phòng đã mời bạn ra, không vào lại phòng này được.',
    'auth/user-disabled': 'Tài khoản này đã bị vô hiệu hóa.',
    'resource-exhausted': 'Web đã dùng hết lượt miễn phí hôm nay, mai thử lại.',
    'unavailable': 'Mất mạng hoặc máy chủ đang bận, thử lại sau.',
    'permission-denied': 'Bạn không có quyền làm việc này.'
  })[e?.code] || 'Có lỗi xảy ra, hãy thử lại.';
}
const select = (id, values, chosen, change = '') => `<select id="${id}" class="field" ${change ? `data-change="${change}"` : ''}>${values.map(v => { const [val, label] = Array.isArray(v) ? v : [v, v]; return `<option value="${esc(val)}" ${val === chosen ? 'selected' : ''}>${esc(label)}</option>`; }).join('')}</select>`;
const chaptersOf = subject => [...new Set(bank.filter(q => q.subject === subject).map(q => q.chapter))];
const bundledById = new Map(BUNDLED.map(q => [q.id, q]));
// Bài đã lưu giữ bản sao câu hỏi: lấy lại tên chương mới nhất cho câu của đề kèm sẵn
const refreshChapters = questions => questions.forEach(q => { const b = bundledById.get(q.id); if (b) q.chapter = b.chapter; });
// Hai câu là một nếu cùng môn, nội dung, phương án và hình (không xét đáp án vì đáp án nằm riêng)
const keyOf = q => JSON.stringify([q.subject, q.q, q.o || q.statements || q.img || '']);
// Câu đã nhập vào ngân hàng thì ẩn bản kèm sẵn trùng nội dung
async function loadBank() {
  const stored = await store.getQuestions(), have = new Set(stored.map(keyOf));
  return [...BUNDLED.filter(q => !have.has(keyOf(q))), ...stored];
}
// Câu "còn khóa": máy chưa có đáp án, phải gửi câu đã chọn mới lấy được
const sealed = q => q.a === undefined;
async function withKeys(qs, ans) {
  const need = qs.flatMap((q, i) => sealed(q) ? [{ id: q.id, v: ans[i] ?? null }] : []);
  if (!need.length) return qs;
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('timeout')), 10000); });
  const keys = await Promise.race([store.reveal(need), late]).finally(() => clearTimeout(timer));
  return qs.map(q => sealed(q) ? { ...q, ...keys[q.id] } : q);
}
const setsOf = subject => [...new Set(bank.filter(q => q.subject === subject && q.set).map(q => q.set))];
const setOptions = subject => [...setsOf(subject).map(s => [s, s]), ['', 'Trộn ngẫu nhiên từ ngân hàng']];
const examQuestions = (subject, set) => set ? bank.filter(q => q.subject === subject && q.set === set) : pickExam(bank, subject);
const fmtTime = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
const loadSecret = () => store.getSecret().catch(e => { console.error(e); return []; });
const secretSets = subject => [...new Set(secretBank.filter(q => q.subject === subject && q.set).map(q => q.set))];
const roomSetOptions = (subject, ranked) => !ranked ? setOptions(subject)
  : secretSets(subject).length ? secretSets(subject).map(s => [s, s]) : [['', 'Chưa có đề kín cho môn này']];
// Thời điểm phòng đóng hẳn
const closeAt = r => r.startAt + r.minutes * 60000 + (r.ranked === true ? GRACE : 0);
const roomPhase = r => r.status === 'waiting' ? 'waiting' : serverNow() < r.startAt + r.minutes * 60000 ? 'running' : serverNow() < closeAt(r) ? 'closing' : 'over';
function tally(items) {
  const blank = items.filter(it => !answered(it.q, it.v)).length;
  const right = items.filter(it => fraction(it.q, it.v) === 1).length;
  return `Đúng trọn vẹn <b>${right}</b> • Sai <b>${items.length - right - blank}</b> • Bỏ trống <b>${blank}</b>`;
}
// Bài không có câu nào được tính (luyện tập mà chưa làm câu nào) thì không kéo điểm trung bình xuống
const average = list => { const l = list.filter(r => r.total > 0); return l.length ? (l.reduce((a, r) => a + r.score, 0) / l.length).toFixed(1) : '—'; };
// Luyện tập và đề tự tạo không giới hạn giờ: chỉ chấm những câu đã làm hoặc đã xem đáp án
const onlyDone = (mode, end) => mode === 'practice' || (mode === 'bank' && !end);
// Bài luyện tập lưu từ trước còn tính cả câu chưa đụng tới: chấm lại khi tải
function rescore(r) {
  if (r.mode !== 'practice') return r;
  const done = r.items.filter(it => attempted(r, it));
  return { ...r, ...grade(done.map(it => it.q), done.map(it => it.v)) };
}
const unlocked = r => !r.unlockAt || r.unlocked || serverNow() >= r.unlockAt;
// Mỗi câu sai chỉ hiện một lần. Kết quả xếp mới trước: lần làm gần nhất quyết định câu đó còn sai hay không.
function mistakes() {
  const found = new Map(), solved = new Set();
  for (const r of results.filter(unlocked)) r.items.forEach((it, i) => {
    const id = it.q.id;
    if (solved.has(id) || !attempted(r, it)) return;
    const x = found.get(id);
    if (fraction(it.q, it.v) >= 1) { if (!x) solved.add(id); }
    else if (!x) found.set(id, { r, it, i, cause: it.cause });
    else if (!x.cause) x.cause = it.cause;
  });
  return [...found.values()];
}
const shownMistakes = () => mistakes().filter(x => (mistakeFilter === 'all' || x.it.q.subject === mistakeFilter) && (!causeFilter || x.cause === causeFilter));
function answerText(q, v) {
  if (!answered(q, v)) return 'Chưa trả lời';
  if (q.type === 'mc') return `${'ABCD'[v]}. ${q.o[v]}`;
  if (q.type === 'tf') return q.statements.map((_, j) => `${'abcd'[j]}) ${v[j] === true ? 'Đúng' : v[j] === false ? 'Sai' : 'Chưa chọn'}`).join(' · ');
  return v;
}
const statementList = q => q.type === 'tf' ? q.statements.map((s, j) => `<div>${'abcd'[j]}) ${text(s)}</div>`).join('') : '';

/* ---------- đăng nhập ---------- */
const passField = (id, label, auto) => `<label for="${id}">${label}</label><div class="pass"><input class="field" id="${id}" type="password" autocomplete="${auto}"><button type="button" class="peek" data-act="peek" data-for="${id}" aria-pressed="false">Hiện</button></div>`;
function showAuth(kind, info) {
  $('#app').classList.add('hidden'); $('#app').classList.remove('exam-fullscreen');
  $('#authPage').classList.remove('hidden'); $('#logoutBtn').classList.add('hidden');
  $('#userLabel').textContent = 'Khách';
  const head = '<div class="logo">EXAM <span>HUB</span></div>';
  const note = store?.demo ? '<p class="tag">Chế độ thử: chưa nối Firebase. Nhập email bất kỳ và mật khẩu từ 6 ký tự; không gửi thư xác minh.</p>' : '';
  const field = (id, label, type, auto) => type === 'password' ? passField(id, label, auto) : `<label for="${id}">${label}</label><input class="field" id="${id}" type="${type}" autocomplete="${auto}" ${id === 'name' ? 'maxlength="60"' : ''}>`;
  let body = '';
  if (kind === 'loading') body = '<p class="muted">Đang tải...</p>';
  if (kind === 'blocked') body = '<h1 style="margin-top:14px">Tài khoản đã bị khóa</h1><p>Liên hệ người quản trị để được mở lại.</p><button class="ghost" data-act="logout">Thoát</button>';
  if (kind === 'error') body = '<p class="error-text">Không kết nối được. Kiểm tra mạng và cấu hình Firebase rồi tải lại trang.</p>';
  if (kind === 'login' || kind === 'register') {
    const reg = kind === 'register';
    body = `<h1 style="margin-top:14px">${reg ? 'Tạo tài khoản' : 'Chào mừng trở lại'}</h1><p class="muted">Không gian luyện thi và theo dõi tiến độ học tập.</p>
    <form data-submit="${kind}">${reg ? field('name', 'Tên hiển thị', 'text', 'name') : ''}${field('email', 'Email', 'email', 'email')}${field('password', 'Mật khẩu', 'password', reg ? 'new-password' : 'current-password')}
    <p class="error-text" id="authError" aria-live="polite"></p><button style="width:100%">${reg ? 'Đăng ký' : 'Đăng nhập'}</button></form>
    <div class="row" style="margin-top:10px"><button class="secondary" data-act="switchAuth" data-to="${reg ? 'login' : 'register'}">${reg ? 'Đã có tài khoản' : 'Tạo tài khoản'}</button>${reg ? '' : '<button class="ghost" data-act="reset">Quên mật khẩu?</button>'}</div>${note}`;
  }
  if (kind === 'verify') body = `<h1 style="margin-top:14px">Xác minh email</h1><p>Mở thư gửi tới <b>${esc(info.email)}</b> và bấm vào liên kết. Nhớ xem cả mục thư rác.</p>
    <div class="row"><button data-act="verified">Tôi đã xác minh</button><button class="secondary" data-act="resend">Gửi lại thư</button><button class="ghost" data-act="logout">Thoát</button></div>`;
  $('#authPage').innerHTML = `<div class="panel">${head}${body}</div>`;
}
async function submitAuth(kind) {
  const email = $('#email').value.trim(), pass = $('#password').value;
  try {
    if (kind === 'register') await store.register($('#name').value.trim(), email, pass);
    else await store.login(email, pass);
  } catch (e) {
    const box = $('#authError');
    if (box) box.textContent = errorText(e); else toast(errorText(e));
  }
}
async function onUser(u) {
  if (!u) { user = null; quiz = null; results = []; bank = []; secretBank = []; leaveRoom(); return showAuth('login'); }
  if (!u.verified) return showAuth('verify', u);
  if (user?.uid === u.uid) return;
  user = u; showAuth('loading');
  if (await store.isBlocked()) { user = null; return showAuth('blocked'); }
  let cloud;
  try {
    [isAdmin, bank, results, cloud] = await Promise.all([store.isAdmin(), loadBank(), store.getResults(), soon(readCloud(), 5000), soon(syncClock(), 2500)]);
  } catch (e) { console.error(e); user = null; return showAuth('error'); }
  secretBank = isAdmin ? await loadSecret() : [];
  for (const x of ls.get('eh_ans_' + user.uid, [])) sendAnswers(x.code, x.ans);
  for (const r of ls.get('eh_pending_' + user.uid, [])) { results = [r, ...results.filter(x => x.id !== r.id)]; persist(r); }
  for (const x of ls.get('eh_score_' + user.uid, [])) sendRoomScore(x.code, x.data, true);
  results = results.map(rescore).sort((a, b) => b.ts - a.ts);
  quiz = pickDraft(ls.get('eh_draft_' + user.uid, null), cloud);
  keepDraft();
  const last = ls.get(roomKey(), '');
  roomCode = isCode(last) ? last : '';
  refreshChapters([...results.flatMap(r => r.items.map(it => it.q)), ...(quiz?.qs || [])]);
  $('#authPage').classList.add('hidden'); $('#app').classList.remove('hidden'); $('#logoutBtn').classList.remove('hidden');
  $('#userLabel').textContent = user.name;
  $('#adminNav').classList.toggle('hidden', !isAdmin);
  history.replaceState({ page: 'home' }, '');
  go('home', false);
  if (quiz && !quiz.ranked) queueDraft();
  // Mở web bằng link mời: vào thẳng phòng
  const invite = ls.get('eh_invite', null);
  if (invite) {
    ls.set('eh_invite', null);
    if (isCode(invite.code) && Date.now() - invite.t < 86400000) { leaveRoom(); go('room'); enterRoom(invite.code); }
  }
  loadMemberNo(u.uid);
  regradeAll();
  if (isAdmin) { store.initBank().catch(e => console.error(e)); sealBank(); }
}
// Câu lưu từ bản cũ còn kèm đáp án: tài khoản quản trị vào web là chuyển đáp án sang kho khóa
async function sealBank() {
  const open = bank.filter(q => !q.builtin && !sealed(q));
  if (!open.length) return;
  try {
    await store.sealQuestions(open);
    bank = await loadBank();
    toast(`Đã khóa đáp án của ${open.length} câu.`);
    if (page === 'admin') drawList();
  } catch (e) { console.error(e); }
}
// Không chặn đăng nhập: lấy mã số sau khi đã vào web
async function loadMemberNo(id) {
  memberNo = null;
  let no = 0;
  try { no = await store.memberNo(); } catch (e) { console.error(e); }
  if (user?.uid !== id) return;
  memberNo = no;
  const el = $('#memberNo'); if (el) el.innerHTML = memberText();
  hello();
}
// Ghi tên vào danh sách học sinh cho quản trị
const hello = () => store.hello({ name: Array.from(user.name).slice(0, 60).join(''), email: user.email, no: memberNo || 0 }).catch(e => console.error(e));

/* ---------- điều hướng ---------- */
function setNav(p) {
  $$('#nav button').forEach(b => b.classList.toggle('active', b.dataset.page === p));
  const now = $('#nav button.active'); if (now) $('#navName').textContent = now.textContent.trim().replace(/^\S+\s/, '');
  openNav(false);
}
// Trên điện thoại menu thu lại thành một nút
function openNav(on) { $('aside').classList.toggle('open', on); $('.nav-toggle').setAttribute('aria-expanded', on); }
const PAGES = ['home', 'practice', 'exam', 'bank', 'room', 'analysis', 'mistakes', 'profile', 'admin'];
function go(p, push = true) {
  if (push) history.state?.page === 'quiz' ? history.replaceState({ page: p }, '') : mark(p);
  if (p !== 'room' && unwatch) { unwatch(); unwatch = null; }
  page = p; editId = ''; parsed = [];
  $('#app').classList.remove('exam-fullscreen');
  setNav(p);
  ({ home, practice, exam, bank: bankPage, room: roomPage, analysis, mistakes: mistakesPage, profile, admin })[p]();
  window.scrollTo(0, 0);
}

/* ---------- tổng quan ---------- */
function emptyBank() {
  return bank.length ? '' : `<div class="panel"><b>Chưa có câu hỏi nào.</b><p class="muted">${isAdmin ? 'Vào Quản trị để dán đề vào.' : 'Quản trị viên sẽ bổ sung đề.'}</p>${isAdmin ? '<button data-act="nav" data-page="admin">Nhập đề</button>' : ''}</div>`;
}
function weakChapters(limit = 3) {
  return SUBJECTS.flatMap(s => [...chapterStats(results, s)].filter(([, v]) => v.n >= MIN_QUESTIONS).map(([c, v]) => ({ s, c, p: Math.round(v.e / v.m * 100) })))
    .sort((a, b) => a.p - b.p).slice(0, limit);
}
function home() {
  const weak = weakChapters();
  const draft = quiz ? `<div class="panel"><b>Bạn đang làm dở: ${esc(quiz.title)}</b><div class="row" style="margin-top:10px"><button data-act="resume">Tiếp tục làm bài</button>${quiz.mode === 'room' ? '' : '<button class="ghost" data-act="discard">Bỏ bài này</button>'}</div></div>` : '';
  const held = ungraded().map(x => `<div class="panel"><b>Đã nộp, chưa chấm được: ${esc(x.title)}</b><p class="muted">Cần mạng để mở đáp án. Bài làm vẫn được giữ.</p><button data-act="regrade" data-id="${esc(x.id)}">Chấm ngay</button></div>`).join('');
  const inRoom = roomCode ? `<div class="panel between"><span>Bạn đang ở phòng <b>${esc(roomCode)}</b></span><button class="secondary" data-act="nav" data-page="room">Vào lại phòng</button></div>` : '';
  render(`<div class="topline"><div><h1>Tổng quan học tập</h1><div class="muted">Theo dõi hành trình chinh phục kỳ thi THPT.</div></div><span class="pill">Năm học 2026–2027</span></div>${held}${inRoom}${draft}
  <div class="grid"><div class="stat"><span class="muted">Lượt làm bài</span><strong>${results.length}</strong><span class="tag">Tổng số bài đã hoàn thành</span></div><div class="stat"><span class="muted">Điểm trung bình</span><strong>${average(results)}</strong><span class="tag">Trên thang điểm 10</span></div><div class="stat"><span class="muted">Câu sai đã lưu</span><strong>${mistakes().length}</strong><span class="tag">Có thể ôn tập lại</span></div></div>
  <div class="panel" style="margin-top:16px"><h2>Bắt đầu học ngay</h2><div class="cards"><div class="subject"><span class="pill">Không giới hạn thời gian</span><h3>Luyện tập theo chủ đề</h3><p class="muted">Làm từng câu, xem giải thích và đánh dấu câu khó.</p><button data-act="nav" data-page="practice">Vào luyện tập</button></div><div class="subject"><span class="pill">Có đồng hồ</span><h3>Thi thử</h3><p class="muted">Mô phỏng bài thi, nộp bài và nhận kết quả.</p><button data-act="nav" data-page="exam">Vào thi thử</button></div></div></div>
  <div class="panel"><h2>Gợi ý ôn tập</h2>${weak.length ? weak.map(w => `<p class="between"><span>${esc(w.s)} · ${esc(w.c)} (${w.p}%)</span><button class="secondary" data-act="drill" data-subject="${esc(w.s)}" data-chapter="${esc(w.c)}">Luyện ngay</button></p>`).join('') : `<p class="muted">Khi một chương có từ ${MIN_QUESTIONS} câu đã làm, gợi ý sẽ hiện ở đây.</p>`}</div>${emptyBank()}`);
}

/* ---------- luyện tập, thi thử, ngân hàng đề ---------- */
function practice(subject = 'Toán') {
  render(`<div class="topline"><div><h1>Luyện tập</h1><div class="muted">Chọn môn, chương và mức độ.</div></div></div><div class="panel">
  <label>Môn</label>${select('pSubject', SUBJECTS, subject, 'pSubject')}
  <label>Chương</label>${select('pChapter', [['', 'Tất cả chương'], ...chaptersOf(subject).map(c => [c, c])], '')}
  <label>Mức độ</label>${select('pLevel', [['', 'Tất cả mức độ'], ...LEVELS.map(l => [l, l])], '')}
  <label>Dạng câu</label>${select('pType', [['', 'Tất cả dạng'], ['mc', 'Trắc nghiệm 4 phương án'], ['tf', 'Đúng/sai'], ['short', 'Trả lời ngắn']], '')}
  <label>Số câu</label><input id="pCount" class="field" type="number" min="1" value="10">
  <label class="check"><input type="checkbox" id="pFresh"> Chỉ lấy câu chưa từng làm</label>
  <button data-act="startPractice">Bắt đầu luyện</button></div>${emptyBank()}`);
}
function exam(subject = 'Toán', set = setsOf(subject)[0] || '') {
  const f = FORMAT[subject];
  const pool = bank.filter(q => q.subject === subject && (!set || q.set === set));
  const have = t => { const n = pool.filter(q => q.type === t).length; return set ? n : Math.min(f[t], n); };
  const parts = ['mc', 'tf', 'short'].filter(t => f[t]).map((t, i) => `Phần ${i + 1}: ${have(t)}${set ? '' : '/' + f[t]} câu`);
  const short = !set && ['mc', 'tf', 'short'].some(t => have(t) < f[t]);
  render(`<div class="topline"><div><h1>Thi thử</h1><div class="muted">Cấu trúc, số câu và thời gian theo định dạng THPT từ 2025.</div></div></div><div class="panel"><h2>Thi thử theo môn</h2>
  <label>Môn thi</label>${select('eSubject', SUBJECTS, subject, 'eSubject')}
  <label>Đề</label>${select('eSet', setOptions(subject), set, 'eSet')}
  <p class="muted">${esc(subject)} • ${f.minutes} phút • ${parts.join(' • ')}</p>
  ${short ? '<p class="tag">Ngân hàng chưa đủ câu cho đề chuẩn. Đề sẽ chỉ gồm các câu đang có, điểm quy về thang 10.</p>' : ''}
  <button data-act="startExam">Bắt đầu thi</button></div>${emptyBank()}`);
}
function bankPage(subject = 'Toán') {
  render(`<h1>Ngân hàng đề</h1><p class="muted">Kho câu hỏi theo môn. Chọn điều kiện để tự tạo đề.</p>
  <div class="cards">${SUBJECTS.map(s => `<div class="subject"><h3>${s}</h3><p class="muted">${bank.filter(q => q.subject === s).length} câu hỏi</p><button class="secondary" data-act="bankSubject" data-subject="${s}">Chọn môn này</button></div>`).join('')}</div>
  <div class="panel" style="margin-top:16px"><h2>Tạo đề riêng · ${esc(subject)}</h2><input type="hidden" id="bSubject" value="${esc(subject)}">
  <label>Chương (không chọn là lấy tất cả)</label><div class="checks">${chaptersOf(subject).map(c => `<label><input type="checkbox" name="bChapter" value="${esc(c)}"> ${esc(c)}</label>`).join('') || '<span class="muted">Chưa có chương nào.</span>'}</div>
  <label>Mức độ</label>${select('bLevel', [['', 'Tất cả mức độ'], ...LEVELS.map(l => [l, l])], '')}
  <label>Nguồn câu</label>${select('bSource', [['all', 'Tất cả câu'], ['wrong', 'Câu từng làm sai'], ['flag', 'Câu đã đánh dấu']], 'all')}
  <label>Số câu</label><input id="bCount" class="field" type="number" min="1" value="20">
  <label>Số phút (0 là không giới hạn)</label><input id="bMinutes" class="field" type="number" min="0" value="0">
  <button data-act="startBank">Tạo đề</button></div>${emptyBank()}`);
}

/* ---------- làm bài ---------- */
const keepDraft = () => { if (user) ls.set('eh_draft_' + user.uid, quiz); };
const saveDraft = () => { if (quiz) { quiz.savedAt = serverNow(); keepDraft(); } };
// Bài làm dở còn được lưu theo tài khoản để làm tiếp trên máy khác (phòng xếp hạng có cách lưu riêng)
const readCloud = () => Promise.resolve(store.getDraft()).catch(e => { console.error(e); return null; });
// Bài đang giữ ở máy này đã được nộp hoặc bỏ trên máy khác
const goneElsewhere = (saved, q) => !!saved?.gone && saved.id === q.id && saved.ts > q.startedAt;
function parseDraft(saved) {
  if (!saved || saved.gone) return null;
  try { const q = JSON.parse(saved.data); q.pushed = q.savedAt; return q; } catch (e) { console.error(e); return null; }
}
// Chọn bài làm dở: bản ở máy này hay bản ở tài khoản
function pickDraft(mine, saved) {
  const theirs = parseDraft(saved);
  let out = mine;
  if (!mine) out = theirs;
  else if (mine.ranked) out = mine; // bài xếp hạng chỉ máy này giữ
  else if (goneElsewhere(saved, mine)) out = null;
  else if (theirs?.id === mine.id) out = theirs.savedAt > (mine.savedAt || 0) ? theirs : mine;
  // Khác bài: máy này có thay đổi mới hơn mà chưa kịp gửi thì giữ, ngoài ra theo tài khoản
  else if (theirs) out = mine.pushed !== mine.savedAt && mine.savedAt > saved.ts ? mine : theirs;
  return out && !results.some(r => r.id === out.id) && !ungraded().some(x => x.id === out.id) ? out : null;
}
async function refreshDraft() {
  const who = user.uid, saved = await readCloud();
  if (user?.uid !== who) return;
  if (page === 'quiz') {
    if (quiz && !quiz.ranked && goneElsewhere(saved, quiz)) { stopDraft(); clearDraft(); doneElsewhere(); }
    return;
  }
  const next = pickDraft(quiz, saved);
  if (next?.id === quiz?.id && next?.savedAt === quiz?.savedAt) return;
  quiz = next; keepDraft();
  if (page === 'home') home();
}
async function doneElsewhere() {
  go('home'); toast('Bài này đã nộp hoặc bỏ trên máy khác.');
  const who = user.uid;
  try {
    const fresh = await store.getResults();
    if (user?.uid !== who) return;
    results = [...fresh.map(rescore), ...results.filter(r => !fresh.some(x => x.id === r.id))].sort((a, b) => b.ts - a.ts);
    if (page === 'home') home();
  } catch (e) { console.error(e); }
}
// Bài đã nộp hoặc đã bỏ: báo cho máy khác, trừ khi tài khoản đang giữ một bài khác
async function forgetCloud(id) {
  try {
    const now = await store.getDraft();
    if (!now || now.id === id) await store.putDraft({ id, ts: serverNow(), gone: true, data: '' });
  } catch (e) { console.error(e); }
}
const clearDraft = () => { if (user) ls.set('eh_draft_' + user.uid, null); quiz = null; };
async function startQuiz({ mode, subject, questions, minutes = 0, title, id, end, roomCode: code, ranked = false, closeAt = 0, saved = null }) {
  if (!questions.length) return toast('Chưa có câu hỏi phù hợp.');
  if (quiz && quiz.id !== id && !(await ask('Bạn đang làm dở một bài. Bỏ bài đó và làm bài mới?', 'Bỏ bài cũ'))) return;
  if (quiz && quiz.id !== id && ranked && !quiz.ranked) forgetCloud(quiz.id);
  const now = serverNow();
  quiz = { id: id || now.toString(36) + Math.random().toString(36).slice(2, 7), mode, subject, title: title || `${MODES[mode]} ${subject}`, qs: sortByType(questions), ans: {}, flags: {}, checked: {}, startedAt: now, end: end || (minutes ? now + minutes * 60000 : 0), room: code || '', ranked, closeAt };
  // Làm tiếp trên máy khác: lấy lại câu đã tự lưu trên máy chủ
  if (saved) quiz.qs.forEach((q, i) => { const v = clean(q, saved[q.id]); if (v !== null) quiz.ans[i] = v; });
  saveDraft(); openQuiz();
  if (!ranked) pushDraft();
}
// Tự lưu lên máy chủ. Phòng xếp hạng: gửi câu đã chọn, lỡ tắt máy vẫn được chấm theo bản lưu cuối
let draftTimer = null;
const chosen = x => Object.fromEntries(x.qs.flatMap((q, i) => answered(q, x.ans[i]) ? [[q.id, x.ans[i]]] : []));
const showSync = msg => { const el = $('#syncState'); if (el) el.textContent = msg; };
function queueDraft() { if (quiz && !draftTimer) draftTimer = setTimeout(pushDraft, quiz.ranked ? 8000 : 30000); }
function stopDraft() { clearTimeout(draftTimer); draftTimer = null; }
function pushDraft() {
  stopDraft();
  if (!user || !quiz) return;
  const current = quiz;
  if (!current.ranked) {
    const at = current.savedAt;
    if (current.pushed === at) return;
    return store.putDraft({ id: current.id, ts: at, gone: false, data: JSON.stringify(current) })
      .then(() => { current.pushed = at; if (quiz === current) keepDraft(); })
      .catch(e => console.error(e));
  }
  if (serverNow() >= current.closeAt) return;
  const ans = chosen(current);
  if (!Object.keys(ans).length && !current.synced) return;
  showSync('đang lưu...');
  store.saveAnswerDraft(current.room, ans).then(() => {
    current.synced = true;
    if (quiz === current) { keepDraft(); showSync(`đã lưu ${new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`); }
  }).catch(e => { console.error(e); if (quiz === current) showSync('chưa tự lưu được, nhớ bấm Nộp bài'); });
}
// Trộn đề: câu nhắc tới câu khác thì giữ nguyên thứ tự cả phần đó
const LINKED = /câu\s*\d|các câu (sau|dưới|tiếp)|câu (trên|trước|tiếp theo)|(thông tin|dữ kiện) (ở |nêu )?trên/i;
const FIXED_OPTION = /tất cả|cả (hai|ba|bốn)|đều (đúng|sai)|[A-D] và [A-D](?![a-zà-ỹ])|^\s*(hình\s*[A-D1-4]|[A-D])\s*\.?$/i;
function mixPaper(paper) {
  if (!paper.some(q => q.mix)) return paper;
  const plain = paper.map(q => ({ ...q, q: q.q.replace(/^câu\s*\d+\s*[.:)]\s*/i, '') }));
  return TYPES.flatMap(t => { const part = plain.filter(q => q.type === t); return part.some(q => LINKED.test(q.q)) ? part : shuffle(part); })
    .map(q => q.type === 'mc' && !q.o.some(o => FIXED_OPTION.test(o)) ? { ...q, perm: shuffle([0, 1, 2, 3]) } : q);
}
const opening = new Set(); // câu luyện tập đang chờ mở đáp án
const remaining = () => Math.max(0, Math.ceil((quiz.end - serverNow()) / 1000));
const warned = new Set();
function tickClock() {
  const clock = $('#clock'); if (!clock) return;
  const left = remaining(), total = (quiz.end - quiz.startedAt) / 1000;
  clock.textContent = fmtTime(left);
  clock.classList.toggle('low', left <= 300);
  // Nhắc một lần khi còn 5 phút và khi còn 1 phút
  const at = [60, 300].find(t => left <= t && total > t);
  if (!at || page !== 'quiz' || left <= 0 || warned.has(`${quiz.id}:${at}`)) return;
  warned.add(`${quiz.id}:${at}`); warned.add(`${quiz.id}:300`);
  toast(`Sắp hết giờ: còn ${fmtTime(left)}.`);
  navigator.vibrate?.(200);
}
function answeredCount() { return quiz.qs.filter((q, i) => answered(q, quiz.ans[i])).length; }
function card(i) {
  const q = quiz.qs[i], v = quiz.ans[i], busy = opening.has(`${quiz.id}:${i}`), lock = quiz.checked[i] || busy ? 'disabled' : '';
  let h = `<article class="question-card" id="question-${i}"><div class="question-head"><div><span class="pill">Câu ${i + 1} · ${esc(q.chapter)}</span><h3>${text(q.q)}</h3></div><button class="ghost bookmark" id="bookmark-${i}" data-act="flag" data-i="${i}">${quiz.flags[i] ? '★ Đã đánh dấu' : '☆ Đánh dấu'}</button></div>${figure(q)}`;
  // perm: thứ tự phương án đã trộn. Câu trả lời luôn ghi theo vị trí gốc.
  if (q.type === 'mc') h += (q.perm || [0, 1, 2, 3]).map((j, k) => `<label class="qopt ${v === j ? 'selected' : ''}"><input type="radio" name="ans-${i}" data-change="mc" data-i="${i}" data-j="${j}" ${v === j ? 'checked' : ''} ${lock}><span>${'ABCD'[k]}. ${text(q.o[j])}</span></label>`).join('');
  if (q.type === 'tf') h += q.statements.map((s, j) => `<div class="tf-statement"><div><b>${'abcd'[j]}.</b> ${text(s)}</div><div class="tf-choice">${[[true, 'Đúng'], [false, 'Sai']].map(([val, label]) => `<button class="${v?.[j] === val ? 'chosen' : ''}" data-act="tf" data-i="${i}" data-j="${j}" data-v="${val}" ${lock}>${label}</button>`).join('')}</div></div>`).join('');
  // Đáp án là số thì mở bàn phím số; bàn phím số của iPhone không có dấu trừ nên thêm nút riêng
  if (q.type === 'short') h += `<label>Đáp án của bạn</label><div class="short-row"><input class="field short-answer" data-input="short" data-i="${i}" value="${esc(v ?? '')}" maxlength="100" inputmode="${q.abc ? 'text' : 'decimal'}" autocomplete="off" placeholder="Nhập đáp án..." ${lock}>${q.abc ? '' : `<button class="ghost sign" data-act="sign" data-i="${i}" title="Thêm hoặc bỏ dấu âm" ${lock}>+/−</button>`}</div>`;
  if (quiz.mode === 'practice') {
    h += quiz.checked[i]
      ? `<div class="answer-box"><b>${fraction(q, v) === 1 ? '✓ Đúng' : '✗ Chưa đúng'}</b><div>Đáp án: ${text(answerText(q, q.a))}</div>${q.why ? `<div class="muted">${text(q.why)}</div>` : ''}${reportButton(i)}</div>`
      : `<div style="margin-top:10px">${busy ? '<span class="muted">Đang mở đáp án...</span>' : `<button class="secondary" data-act="check" data-i="${i}">Xem đáp án</button>`}</div>`;
  }
  return h + '</article>';
}
function openQuiz() {
  if (unwatch) { unwatch(); unwatch = null; }
  page = 'quiz'; mark('quiz');
  // Điện thoại: mọi bài đều mở toàn màn hình cho rộng
  const always = quiz.mode === 'exam' || quiz.mode === 'room', full = always || compact();
  autoFull = !always && full;
  setNav(quiz.mode);
  const names = { mc: 'Trắc nghiệm nhiều phương án', tf: 'Trắc nghiệm đúng/sai', short: 'Trả lời ngắn' };
  let body = '', last = '', part = 0;
  quiz.qs.forEach((q, i) => {
    if (q.type !== last) { last = q.type; body += `<div class="question-part-title">Phần ${'I'.repeat(++part)} – ${names[q.type]}</div>`; }
    body += card(i);
  });
  render(`<section id="exam" class="page"><div id="examArea"><div class="panel" id="quiz">
  <div class="quiz-toolbar"><div class="between"><div class="quiz-head"><b class="quiz-title">${esc(quiz.title)}</b><div class="tag"><span id="progress">Đã trả lời ${answeredCount()}/${quiz.qs.length} câu</span>${quiz.ranked ? ' · <span id="syncState">tự lưu lên máy chủ</span>' : ''}</div></div>
  <div class="exam-toolbar-actions">${quiz.end ? `<span class="timer" id="clock">${fmtTime(remaining())}</span>` : '<span class="tag">Không giới hạn</span>'}<button class="ghost list-toggle" data-act="toggleList">☰ Câu hỏi</button><button class="ghost full-toggle" data-act="fullscreen">Toàn màn hình</button><button class="ghost" data-act="leaveQuiz">Lưu và thoát</button></div></div></div>
  <div class="quiz-layout"><div class="quiz-scroll">${body}<button data-act="submit">Nộp bài</button></div>
  <aside class="quiz-side"><div class="panel"><div class="between"><b>Danh sách câu hỏi</b><span class="tag">${quiz.qs.length} câu</span></div><div class="tag">Xanh: đã trả lời · Viền cam: đã đánh dấu</div>
  <div class="qnav">${quiz.qs.map((q, i) => `<button id="qnav-${i}" class="${answered(q, quiz.ans[i]) ? 'done' : ''} ${quiz.flags[i] ? 'flag' : ''}" data-act="goto" data-i="${i}">${i + 1}</button>`).join('')}</div>
  <div class="row"><button class="secondary" data-act="unanswered">Câu chưa làm</button><button class="ghost" data-act="flagged">Câu đánh dấu</button></div>
  <button style="width:100%;margin-top:12px" data-act="submit">Nộp bài</button></div></aside></div></div></div></section>`);
  $('#app').classList.toggle('exam-fullscreen', full);
  window.scrollTo(0, 0);
  queueDraft();
}
function setAnswer(i, value) {
  if (!quiz || quiz.checked[i] || opening.has(`${quiz.id}:${i}`)) return;
  quiz.ans[i] = value; saveDraft(); queueDraft();
  $(`#qnav-${i}`)?.classList.toggle('done', answered(quiz.qs[i], value));
  const p = $('#progress'); if (p) p.textContent = `Đã trả lời ${answeredCount()}/${quiz.qs.length} câu`;
}
function redrawCard(i) { const el = $(`#question-${i}`); if (!el) return; el.outerHTML = card(i); typeset($(`#question-${i}`)); }
function goTo(i) {
  if (i < 0) return toast('Không còn câu nào như vậy.');
  $('.quiz-layout')?.classList.remove('show-list');
  $(`#question-${i}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  $$('.qnav button').forEach((b, k) => b.classList.toggle('current', k === i));
}
function persist(r) {
  const key = 'eh_pending_' + user.uid;
  const drop = () => ls.get(key, []).filter(x => x.id !== r.id);
  ls.set(key, [...drop(), r]);
  return store.saveResult(r).then(() => ls.set(key, drop())).catch(e => { console.error(e); toast('Chưa lưu được lên tài khoản, sẽ thử lại lần đăng nhập sau.'); });
}
// Điểm nộp vào phòng được giữ lại tới khi máy chủ nhận, để mất mạng không mất điểm
function sendRoomScore(code, data, retry) {
  const key = 'eh_score_' + user.uid;
  const drop = () => ls.set(key, ls.get(key, []).filter(x => x.code !== code));
  drop(); ls.set(key, [...ls.get(key, []), { code, data }]);
  return store.submitRoom(code, data).then(drop).catch(e => {
    console.error(e);
    // Máy chủ từ chối (đã nộp rồi, phòng không còn): gửi lại cũng vô ích
    const refused = ['permission-denied', 'not-found', 'room/not-found'].includes(e?.code);
    if (refused) drop();
    if (!retry) toast(refused ? errorText(e) : 'Chưa gửi được điểm vào phòng, sẽ thử lại khi bạn mở lại web.');
  });
}
// Điểm thi thử và phòng luyện được ghi thêm vào bảng điểm cho quản trị xem
function report(r) {
  if (r.mode !== 'exam' && r.mode !== 'room') return;
  store.reportScore({ rid: r.id, no: memberNo || 0, title: Array.from(r.title).slice(0, 150).join(''), subject: r.subject, mode: r.mode, score: r.score, correct: r.correct, total: r.total, seconds: r.seconds, ts: r.ts,
    asked: r.items.map(it => String(it.q.id)).slice(0, 100), wrong: r.items.filter(it => fraction(it.q, it.v) < 1).map(it => String(it.q.id)).slice(0, 100) }).catch(e => console.error(e));
}
// Phòng xếp hạng: nhớ lại để lấy điểm khi phòng đóng, kể cả khi đã đóng web
const rankedKey = () => 'eh_ranked_' + user.uid;
const forgetRanked = code => ls.set(rankedKey(), ls.get(rankedKey(), []).filter(x => x.code !== code));
function sendAnswers(code, ans) {
  const key = 'eh_ans_' + user.uid;
  const drop = () => ls.set(key, ls.get(key, []).filter(x => x.code !== code));
  drop(); ls.set(key, [...ls.get(key, []), { code, ans }]);
  return store.submitAnswers(code, ans).then(() => { drop(); return 'ok'; }).catch(e => {
    console.error(e);
    const refused = ['permission-denied', 'not-found', 'room/not-found'].includes(e?.code);
    if (refused) drop();
    return refused ? 'refused' : 'offline';
  });
}
// Đáp án chưa có trong máy nên chưa chấm được: chỉ gửi câu đã chọn
async function submitRanked(done, auto) {
  const ans = Object.fromEntries(done.qs.flatMap((q, i) => answered(q, done.ans[i]) ? [[q.id, done.ans[i]]] : []));
  forgetRanked(done.room);
  ls.set(rankedKey(), [...ls.get(rankedKey(), []), { code: done.room, closeAt: done.closeAt, flags: done.qs.filter((q, i) => done.flags[i]).map(q => q.id) }]);
  keepRoom(done.room); page = 'result'; markResult(); $('#app').classList.remove('exam-fullscreen');
  const opens = new Date(done.closeAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  render(`<div class="panel"><span class="pill">${auto ? 'Hết giờ – tự động nộp' : 'Nộp bài'}</span><h2 style="margin-top:12px" id="sendState">Đang gửi bài...</h2><p>Điểm và đáp án mở sau khi hết giờ, khoảng ${opens}.</p><div class="row"><button data-act="nav" data-page="room">Về phòng</button></div></div>`);
  const state = await sendAnswers(done.room, ans);
  const el = $('#sendState');
  if (el) el.textContent = state === 'ok' ? `Máy chủ đã nhận ${Object.keys(ans).length}/${done.qs.length} câu`
    : state === 'refused' ? (done.synced ? 'Quá giờ nộp: máy chủ chấm theo bản tự lưu lần cuối' : 'Máy chủ không nhận bài: đã quá giờ nộp hoặc bạn đã nộp rồi')
    : done.synced ? 'Chưa gửi được. Mở lại web trước khi hết giờ, nếu không sẽ chấm theo bản tự lưu' : 'Chưa gửi được. Mở lại web trước khi hết giờ để gửi lại';
}
// Sau khi phòng đóng: đọc đề, đáp án và câu mọi người đã chọn rồi chấm
async function loadRanked(code) {
  const who = user.uid;
  const [room, paper, key, answers] = await Promise.all([store.getRoom(code), store.getSheet(code, 'paper'), store.getSheet(code, 'key'), store.getAnswers(code)]);
  const qs = paper.map(q => ({ ...q, ...key[q.id] }));
  const rows = new Map(answers.map(x => {
    const v = qs.map(q => clean(q, x.ans?.[q.id]));
    // Chưa bấm nộp (chỉ có bản tự lưu) thì tính hết giờ làm bài
    const seconds = x.draft ? room.minutes * 60 : Math.max(0, Math.min(room.minutes * 60, Math.round((x.at - room.startAt) / 1000)));
    return [x.uid, { ...grade(qs, v), seconds, v, at: x.at }];
  }));
  if (user?.uid !== who) return rows;
  const id = 'room_' + code, mine = rows.get(who);
  if (mine && !results.some(r => r.id === id)) {
    const flags = ls.get(rankedKey(), []).find(x => x.code === code)?.flags || [];
    const r = { id, ts: mine.at, mode: 'room', subject: room.subject, title: `Phòng ${code} · ${room.name}`, score: mine.score, correct: mine.correct, total: mine.total, seconds: mine.seconds, room: code, unlockAt: 0,
      items: qs.map((q, i) => ({ q, v: mine.v[i], flag: flags.includes(q.id), seen: false, cause: '' })) };
    results = [r, ...results].sort((a, b) => b.ts - a.ts);
    persist(r);
    report(r);
    toast('Phòng xếp hạng đã có điểm của bạn.');
    if (page === 'home') home();
    if (page === 'analysis') analysis();
  }
  forgetRanked(code);
  return rows;
}
let finishing = false, finishAfter = 0;
async function finishRanked() {
  if (finishing || !user || $('#app').classList.contains('hidden') || Date.now() < finishAfter) return;
  const due = ls.get(rankedKey(), []).filter(x => serverNow() >= x.closeAt);
  if (!due.length) return;
  finishing = true;
  for (const x of due) {
    try { await loadRanked(x.code); }
    catch (e) {
      console.error(e);
      if (e?.code === 'room/not-found') forgetRanked(x.code); else finishAfter = Date.now() + 30000;
    }
  }
  finishing = false;
}
let handing = false; // đang hỏi máy chủ trước khi nộp
async function submit(auto) {
  if (!quiz) return;
  if (!auto && onlyDone(quiz.mode, quiz.end) && !quiz.qs.some((q, i) => quiz.checked[i] || answered(q, quiz.ans[i]))) return toast('Bạn chưa làm câu nào nên chưa có gì để nộp.');
  const current = quiz.id;
  if (!auto) {
    const left = quiz.qs.length - answeredCount();
    if (!(await ask(left ? `Còn ${left} câu chưa làm. Bạn vẫn nộp bài?` : 'Bạn chắc chắn muốn nộp bài?', 'Nộp bài'))) return;
  } else closeModal(false);
  if (!quiz || quiz.id !== current) return;
  if (handing) return;
  stopDraft();
  let done = quiz;
  if (!done.ranked) {
    // Bài này có thể đã được làm tiếp hoặc nộp trên máy khác
    handing = true;
    const saved = await soon(readCloud(), 2500);
    handing = false;
    if (quiz !== done) return;
    if (goneElsewhere(saved, done)) { clearDraft(); return doneElsewhere(); }
    const theirs = parseDraft(saved);
    if (auto && theirs?.id === done.id && theirs.savedAt > done.savedAt) done = theirs;
  }
  clearDraft();
  if (done.ranked) return submitRanked(done, auto);
  forgetCloud(done.id);
  const at = serverNow();
  done.finished = done.end ? Math.min(at, done.end) : at;
  // Giữ bài đã nộp tới khi chấm xong, để mất mạng không mất bài
  ls.set(waitKey(), [...ungraded(), done]);
  return finishQuiz(done, auto, true);
}
const waitKey = () => 'eh_wait_' + user.uid;
const ungraded = () => ls.get(waitKey(), []);
const grading = new Set();
const regradeAll = () => ungraded().forEach(x => finishQuiz(x, false, false));
// show: đang đứng chờ kết quả. Chấm nền (show = false) thì chỉ báo, không đổi trang đang xem.
async function finishQuiz(done, auto, show) {
  const who = user.uid, id = done.id;
  if (grading.has(id)) return show && toast('Đang chấm bài này...');
  grading.add(id);
  if (show) { page = 'result'; markResult(); $('#app').classList.remove('exam-fullscreen'); render('<div class="panel"><h2 id="gradeState">Đang chấm bài...</h2></div>'); }
  let qs;
  try { qs = await withKeys(done.qs, done.ans); }
  catch (e) {
    console.error(e);
    if (show && user?.uid === who && $('#gradeState')) render(`<div class="panel"><span class="pill">Đã nộp</span><h2 style="margin-top:12px">Chưa chấm được</h2><p>Cần mạng để mở đáp án. Bài làm đã được giữ lại.</p><div class="row"><button data-act="regrade" data-id="${esc(id)}">Chấm lại</button><button class="ghost" data-act="nav" data-page="home">Về tổng quan</button></div></div>`);
    return;
  }
  finally { grading.delete(id); }
  if (user?.uid !== who) return;
  ls.set(waitKey(), ungraded().filter(x => x.id !== id));
  // Câu đã bị xóa khỏi ngân hàng thì không còn đáp án: bỏ ra khỏi bài
  const keep = qs.map((_, i) => i).filter(i => !sealed(qs[i]));
  if (!keep.length) { toast('Các câu của bài này không còn trong ngân hàng.'); if (show) go('home'); return; }
  const items = keep.map(i => ({ q: qs[i], v: done.ans[i] ?? null, flag: !!done.flags[i], seen: !!done.checked[i], cause: '' }));
  const counted = onlyDone(done.mode, done.end) ? items.filter(it => it.seen || answered(it.q, it.v)) : items;
  const g = grade(counted.map(it => it.q), counted.map(it => it.v));
  const r = { id, ts: done.finished, mode: done.mode, subject: done.subject, title: done.title, ...g, seconds: Math.max(0, Math.round((done.finished - done.startedAt) / 1000)), room: done.room, unlockAt: done.mode === 'room' ? done.end : 0, items };
  results = [r, ...results.filter(x => x.id !== r.id)].sort((a, b) => b.ts - a.ts);
  persist(r);
  report(r);
  if (r.room) sendRoomScore(r.room, { score: r.score, correct: r.correct, total: r.total, seconds: r.seconds });
  if (show && $('#gradeState')) { if (r.room) keepRoom(r.room); return showResult(r, auto); }
  toast(`Đã chấm xong: ${r.title}`);
  if (page === 'home') home();
  if (page === 'analysis') analysis();
}
function showResult(r, auto) {
  page = 'result'; $('#app').classList.remove('exam-fullscreen');
  render(`<div class="panel"><span class="pill">${auto ? 'Hết giờ – đã tự động nộp' : 'Đã hoàn thành'}</span><h2 style="margin-top:12px">Kết quả: ${r.score.toFixed(2)}/10</h2><p>${tally(r.items)}</p><p class="muted">${r.total < r.items.length ? `Chấm trên ${r.total}/${r.items.length} câu đã làm` : `${r.total} câu`} • ${esc(r.subject)} • ${fmtTime(r.seconds)}</p>
  <div class="row">${unlocked(r) ? `<button data-act="review" data-id="${esc(r.id)}">Xem đáp án và lời giải</button>` : '<span class="muted">Đáp án mở khi mọi người nộp xong hoặc hết giờ.</span>'}${r.room ? '<button data-act="nav" data-page="room">Bảng xếp hạng</button>' : ''}<button class="secondary" data-act="nav" data-page="mistakes">Sổ tay câu sai</button><button class="ghost" data-act="nav" data-page="analysis">Phân tích</button></div></div><div id="reviewArea"></div>`);
}
function review(id, onlyWrong = false) {
  const r = results.find(x => x.id === id);
  if (!r || !unlocked(r)) return toast('Đáp án chưa mở.');
  mark('review');
  const rows = r.items.map((it, i) => ({ it, i })).filter(x => !onlyWrong || fraction(x.it.q, x.it.v) < 1);
  render(`<button class="ghost" data-act="nav" data-page="analysis">← Phân tích học tập</button><div class="panel" style="margin-top:12px"><h2>${esc(r.title)} · ${r.score.toFixed(2)}/10</h2><p>${tally(r.items)}</p><div class="row" style="margin-bottom:10px"><button class="secondary" data-act="reviewFilter" data-id="${esc(r.id)}" data-wrong="${onlyWrong ? '' : '1'}">${onlyWrong ? 'Xem tất cả câu' : 'Chỉ xem câu sai'}</button></div>${rows.length ? '' : '<p class="muted">Bài này không sai câu nào.</p>'}${rows.map(({ it, i }) => `<div class="subject" style="margin-bottom:10px"><span class="pill">${esc(it.q.chapter)}</span><div><b>Câu ${i + 1}. ${text(it.q.q)}</b></div>${figure(it.q)}${statementList(it.q)}<p>Bạn chọn: <b>${text(answerText(it.q, it.v))}</b></p><p>Đáp án đúng: <b>${text(answerText(it.q, it.q.a))}</b></p><p class="muted">${text(it.q.why)}</p>${reportButton(i, r.id)}</div>`).join('')}</div>`);
  page = 'result'; window.scrollTo(0, 0);
}

/* ---------- phòng luyện ---------- */
// Nhớ phòng đang ở để tải lại trang không phải nhập mã
const roomKey = () => 'eh_room_' + user.uid;
function keepRoom(code) { roomCode = code; ls.set(roomKey(), code); }
function dropRoom() { leaveRoom(); ls.set(roomKey(), ''); }
function leaveRoom() { unwatch?.(); unwatch = null; roomCode = ''; roomData = null; roomMembers = []; board = null; lobbyPhase = ''; }
function roomPage() {
  unwatch?.(); unwatch = null;
  if (roomCode) {
    render(`<h1>Phòng luyện</h1><div class="panel"><p class="muted">Đang vào phòng ${esc(roomCode)}...</p><button class="ghost" data-act="exitRoom">Rời phòng</button></div>`);
    unwatch = store.watchRoom(roomCode, (room, members) => { roomData = room; roomMembers = members; if (page === 'room' && user) lobby(); }, e => { if (!user) return; if (e?.code === 'permission-denied') { toast('Bạn không còn trong phòng này.'); dropRoom(); } else { toast(errorText(e)); leaveRoom(); } if (page === 'room') roomPage(); });
    return;
  }
  render(`<h1>Phòng luyện</h1><p class="muted">Tạo phòng để nhiều người cùng làm một đề và xem bảng xếp hạng.</p>${store.demo ? '<p class="tag">Chế độ thử: phòng chỉ tồn tại trên trình duyệt này.</p>' : ''}
  <div class="panel"><h2>Tạo phòng mới</h2><input id="roomName" class="field" maxlength="60" placeholder="Tên phòng, ví dụ: Ôn Toán tối nay">
  <label>Môn</label>${select('roomSubject', SUBJECTS, 'Toán', 'roomSubject')}
  <label>Đề</label>${select('roomSet', setOptions('Toán'), setsOf('Toán')[0] || '')}
  <label>Số phút</label><input id="roomMinutes" class="field" type="number" min="1" max="180" value="${FORMAT['Toán'].minutes}">
  ${isAdmin ? '<label class="check"><input type="checkbox" id="roomRanked" data-change="roomRanked"> Phòng xếp hạng: đề kín, điểm mở sau khi hết giờ</label><label class="check hidden" id="mixBox"><input type="checkbox" id="roomMix" checked> Trộn thứ tự câu và phương án cho mỗi người</label>' : ''}
  <div class="row">${select('roomVisibility', [['private', 'Phòng riêng'], ['public', 'Phòng công khai']], 'private')}<button data-act="createRoom">Tạo phòng</button></div></div>
  <div class="panel"><h2>Tham gia phòng</h2><form data-submit="join"><input id="joinCode" class="field" inputmode="numeric" autocomplete="off" placeholder="Nhập mã 6 số"><button class="secondary">Tham gia</button></form></div>
  <div class="panel"><div class="between"><h2>Phòng công khai đang chờ</h2><button class="ghost" data-act="reloadRooms">↻ Tải lại</button></div><div id="publicRooms" class="muted">Đang tải...</div></div>`);
  loadPublic();
}
function loadPublic() {
  store.publicRooms().then(async all => {
    // Phòng chờ quá 24 giờ thì ẩn; quản trị mở trang này thì hủy luôn cả phòng tạo từ bản web cũ (không ghi giờ)
    const expired = r => r.createdAt && Date.now() - r.createdAt > ROOM_LIFE;
    const cleaned = new Set();
    if (isAdmin) await Promise.all(all.filter(r => !r.createdAt || expired(r)).map(r => store.closeRoom(r.code).then(() => cleaned.add(r.code), e => console.error(e))));
    const list = all.filter(r => !expired(r) && !cleaned.has(r.code)).sort((a, b) => b.createdAt - a.createdAt);
    const el = $('#publicRooms'); if (!el) return;
    el.innerHTML = list.length ? list.map(r => `<p class="between"><span><b>${esc(r.name)}</b> · ${esc(r.subject)} · ${esc(r.hostName)}${r.ranked === true ? ' · <b>Xếp hạng</b>' : ''}</span><button class="secondary" data-act="joinPublic" data-code="${esc(r.code)}">Vào</button></p>`).join('') : 'Chưa có phòng nào.';
  }).catch(() => { const el = $('#publicRooms'); if (el) el.textContent = 'Không tải được danh sách.'; });
}
function lobby() {
  const r = roomData;
  if (!r) { dropRoom(); toast('Phòng không còn nữa.'); return roomPage(); }
  if (r.status === 'closed') { dropRoom(); toast('Phòng đã bị hủy.'); return roomPage(); }
  const ranked = r.ranked === true;
  if (ranked && roomPhase(r) === 'over' && board?.code !== r.code) scoreRoom(r.code);
  const me = roomMembers.find(m => m.uid === user.uid);
  if (!me) { dropRoom(); toast('Bạn không còn trong phòng này.'); return roomPage(); }
  const host = r.hostUid === user.uid;
  const mine = results.find(x => x.id === 'room_' + r.code);
  const phase = lobbyPhase = roomPhase(r);
  const waiting = phase === 'waiting', over = phase === 'over';
  const allDone = !ranked && !waiting && roomMembers.length > 0 && roomMembers.every(m => m.done);
  if (!ranked && mine && !mine.unlocked && (over || allDone)) { mine.unlocked = true; persist(mine); }
  const held = ungraded().some(x => x.id === 'room_' + r.code);
  const sent = me?.done || held || (ranked && ls.get('eh_ans_' + user.uid, []).some(x => x.code === r.code));
  const scores = ranked && over && board?.code === r.code ? board.rows : null;
  const scoreOf = m => ranked ? scores?.get(m.uid) : m.done ? m : null;
  const ranking = roomMembers.map(m => ({ m, s: scoreOf(m) })).sort((a, b) => (!!b.s - !!a.s) || (b.s?.score || 0) - (a.s?.score || 0) || (a.s?.seconds || 0) - (b.s?.seconds || 0));
  const note = ({ m, s }) => {
    if (!ranked) return over ? 'Chưa nộp' : 'Đang làm';
    if (over) return scores ? 'Không nộp' : board?.failed ? 'Chưa đọc được điểm, đang thử lại...' : 'Đang chấm...';
    return m.done ? 'Đã nộp' : phase === 'running' ? 'Đang làm' : 'Chưa nộp';
  };
  let actions = '';
  if (waiting) actions = r.hostUid === user.uid ? '<button data-act="startRoom">Bắt đầu làm bài</button>' : '<span class="muted">Chờ chủ phòng bắt đầu...</span>';
  else if (phase === 'running' && !sent && !mine) actions = '<button data-act="enterRoomExam">Vào làm bài</button>';
  else if (ranked && !over) actions = `<span class="muted">${sent ? 'Bạn đã nộp. ' : ''}${phase === 'closing' ? 'Hết giờ, chờ khóa bài 1 phút.' : 'Điểm mở sau khi hết giờ.'}</span>`;
  if (waiting && (r.hostUid === user.uid || isAdmin)) actions += '<button class="ghost" data-act="closeRoom">Hủy phòng</button>';
  if (held) actions += `<button data-act="regrade" data-id="room_${esc(r.code)}">Chấm bài đã nộp</button>`;
  if (mine && unlocked(mine)) actions += `<button data-act="review" data-id="${esc(mine.id)}">Xem đáp án</button>`;
  render(`<h1>Phòng luyện</h1><div class="panel"><div class="between"><b>${esc(r.name)}</b><span class="pill">${waiting ? 'Đang chờ' : over || allDone ? 'Đã kết thúc' : phase === 'closing' ? 'Hết giờ' : 'Đang thi'}</span></div>
  <p class="muted">${esc(r.subject)} • ${Number(r.minutes)} phút • Chủ phòng: ${esc(r.hostName)}</p><p>${ranked ? '<span class="pill">Phòng xếp hạng</span> ' : ''}${esc(r.set || 'Đề trộn ngẫu nhiên từ ngân hàng')}</p><h2>Mã phòng: ${esc(r.code)}</h2>
  <div class="row">${actions}${waiting ? '<button class="secondary" data-act="shareRoom">Gửi link mời</button>' : ''}<button class="secondary" data-act="copyCode">Sao chép mã</button><button class="ghost" data-act="exitRoom">Rời phòng</button></div></div>
  <div class="panel"><h2>${waiting ? `Thành viên (${roomMembers.length})` : 'Bảng xếp hạng'}</h2><div class="table-wrap"><table><tr><th>#</th><th>Tên</th>${waiting ? (host ? '<th></th>' : '') : '<th>Điểm</th><th>Đúng</th><th>Thời gian</th>'}</tr>${ranking.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.m.name)}${ranked && x.m.uid === r.hostUid ? ' <span class="tag">(chủ phòng)</span>' : ''}</td>${waiting ? (host ? `<td>${x.m.uid === r.hostUid ? '<span class="tag">Chủ phòng</span>' : `<button class="ghost" data-act="kick" data-uid="${esc(x.m.uid)}">Mời ra</button>`}</td>` : '') : x.s ? `<td><b>${Number(x.s.score).toFixed(2)}</b></td><td>${Number(x.s.correct)}/${Number(x.s.total)}</td><td>${fmtTime(Number(x.s.seconds))}</td>` : `<td colspan="3" class="muted">${note(x)}</td>`}</tr>`).join('')}</table></div></div>`);
}
async function scoreRoom(code) {
  const current = board = { code };
  const redraw = () => { if (page === 'room' && roomCode === code && roomData) lobby(); };
  try { current.rows = await loadRanked(code); }
  catch (e) {
    console.error(e);
    current.failed = true;
    setTimeout(() => { if (board === current) { board = null; redraw(); } }, 5000);
  }
  redraw();
}
async function enterRoom(code) {
  if (!isCode(code)) return toast('Mã phòng gồm 6 chữ số.');
  try { await store.joinRoom(code); } catch (e) { return toast(errorText(e)); }
  if (code !== roomCode) leaveRoom();
  keepRoom(code); roomPage();
}
async function enterRoomExam() {
  const r = roomData, ranked = r.ranked === true;
  if (quiz?.id === 'room_' + r.code) return openQuiz();
  if (ungraded().some(x => x.id === 'room_' + r.code)) return toast('Bạn đã nộp bài này.');
  if (roomPhase(r) !== 'running') return toast('Đã hết giờ.');
  let questions, saved = null;
  if (ranked) {
    let mine;
    try { [questions, mine] = await Promise.all([store.getSheet(r.code, 'paper'), store.getMyAnswers(r.code)]); } catch (e) { return toast(errorText(e)); }
    if (mine && !mine.draft) return toast('Bạn đã nộp bài này.');
    questions = mixPaper(questions); saved = mine?.ans || null;
  } else {
    if (r.qids.some(id => !bank.find(q => q.id === id))) bank = await loadBank();
    questions = r.qids.map(id => bank.find(q => q.id === id)).filter(Boolean);
  }
  startQuiz({ mode: 'room', subject: r.subject, questions, id: 'room_' + r.code, roomCode: r.code, end: r.startAt + r.minutes * 60000, title: `Phòng ${r.code} · ${r.name}`, ranked, closeAt: closeAt(r), saved });
}

/* ---------- phân tích ---------- */
function radar(subject) {
  const stats = chapterStats(results, subject);
  const names = [...new Set([...CHAPTERS[subject], ...chaptersOf(subject), ...stats.keys()])];
  if (names.length < 3) return '<p class="muted">Cần ít nhất 3 chương để vẽ biểu đồ.</p>';
  const value = names.map(n => { const s = stats.get(n); return s ? s.e / s.m * 100 : null; });
  // Điện thoại: vòng nhỏ hơn, chữ to hơn, tên chương xuống nhiều dòng
  const small = window.innerWidth <= 600;
  const R = small ? 100 : 120, cx = small ? 203 : 230, cy = small ? 172 : 180, size = small ? 16 : 15;
  const at = (i, r) => { const a = i / names.length * 2 * Math.PI - Math.PI / 2; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; };
  const ring = k => names.map((_, i) => at(i, R * k).join(',')).join(' ');
  const spots = value.map((v, i) => v === null ? null : at(i, v / 100 * R));
  const dots = spots.filter(Boolean);
  // Chỉ nối hai chương kề nhau cùng có dữ liệu, không nối tắt qua chương chưa làm
  const edges = spots.map((p, i) => [p, spots[(i + 1) % spots.length]]).filter(([p, q]) => p && q);
  const fill = dots.length === spots.length ? `M${dots.join('L')}Z` : edges.map(([p, q]) => `M${cx},${cy}L${p}L${q}Z`).join('');
  const outline = dots.length === spots.length ? fill : edges.map(([p, q]) => `M${p}L${q}`).join('');
  // Tên chương dài được ngắt dòng để đọc được trên điện thoại
  const lines = n => {
    const w = n.split(' ');
    if (small) return w.reduce((out, x) => { const last = out[out.length - 1]; if (last && `${last} ${x}`.length <= 11) out[out.length - 1] = `${last} ${x}`; else out.push(x); return out; }, []);
    if (n.length <= 11 || w.length < 2) return [n];
    const k = Math.ceil(w.length / 2); return [w.slice(0, k).join(' '), w.slice(k).join(' ')];
  };
  const labels = names.map((n, i) => { const [x, y] = at(i, R + (small ? 14 : 18)); const anchor = Math.abs(x - cx) < 10 ? 'middle' : x > cx ? 'start' : 'end'; const part = lines(n); return `<text text-anchor="${anchor}" fill="currentColor" font-size="${size}">${part.map((t, k) => `<tspan x="${x}" y="${y + 5 + (k - (part.length - 1) / 2) * (size + 2)}">${esc(t)}</tspan>`).join('')}</text>`; }).join('');
  const rows = names.map((n, i) => ({ n, v: value[i], count: stats.get(n)?.n || 0 }));
  const weak = rows.filter(x => x.v !== null).sort((a, b) => a.v - b.v);
  return `<svg viewBox="${small ? '-8 0 422 344' : '-15 5 490 360'}" style="width:100%;max-width:620px;display:block;margin:auto" role="img" aria-label="Biểu đồ mạng nhện ${esc(subject)}">
  <g fill="none" stroke="var(--line)" stroke-width="1.5">${[0.2, 0.4, 0.6, 0.8, 1].map(k => `<polygon points="${ring(k)}"/>`).join('')}${names.map((_, i) => `<line x1="${cx}" y1="${cy}" x2="${at(i, R)[0]}" y2="${at(i, R)[1]}"/>`).join('')}</g>
  ${edges.length ? `<path d="${fill}" fill="var(--accent)" fill-opacity=".25"/><path d="${outline}" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>` : ''}${dots.map(d => `<circle cx="${d[0]}" cy="${d[1]}" r="5" fill="var(--accent)"/>`).join('')}${labels}</svg>
  ${rows.map(x => `<p class="between"><span>${esc(x.n)}</span><b>${x.v === null ? '<span class="muted">Chưa làm câu nào</span>' : `${Math.round(x.v)}% <span class="tag">(${x.count} câu)</span>`}</b></p>`).join('')}
  ${weak.length ? `<div class="answer-box">Cần ôn trước: <b>${weak.slice(0, 2).map(x => esc(x.n)).join(', ')}</b></div>` : ''}`;
}
function analysis() {
  const done = SUBJECTS.filter(s => results.some(r => r.subject === s));
  const wrong = mistakes().filter(x => x.it.q.subject === radarSubject);
  const causes = CAUSES.slice(1).map(c => [c, wrong.filter(x => x.cause === c).length]).filter(x => x[1]);
  render(`<h1>Phân tích học tập</h1><p class="muted">Cập nhật từ mọi bài đã nộp: luyện tập, thi thử, đề tự tạo và phòng luyện.</p>
  <div class="grid"><div class="stat"><span class="muted">Số bài đã làm</span><strong>${results.length}</strong></div><div class="stat"><span class="muted">Điểm trung bình</span><strong>${average(results)}</strong></div><div class="stat"><span class="muted">Tổng câu sai</span><strong>${mistakes().length}</strong></div></div>
  <div class="panel" style="margin-top:16px"><h2>Mạng nhện theo chương</h2><p class="tag">Mỗi câu chỉ tính lần làm đầu tiên.</p><div class="row">${SUBJECTS.map(s => `<button class="${s === radarSubject ? '' : 'secondary'}" data-act="radar" data-subject="${s}">${s}</button>`).join('')}</div>${radar(radarSubject)}</div>
  <div class="panel"><h2>Nguyên nhân sai · ${esc(radarSubject)}</h2>${causes.length ? causes.map(([c, n]) => `<button class="ghost cause-row" data-act="showCause" data-cause="${esc(c)}"><span>${esc(c)}</span><b>${n} câu ›</b></button>`).join('') : '<p class="muted">Chọn nguyên nhân trong Sổ tay câu sai để thống kê ở đây.</p>'}</div>
  <div class="panel"><h2>Kết quả theo môn</h2>${done.map(s => { const a = average(results.filter(r => r.subject === s)); return `<p class="between"><b>${s}</b><b>${a}/10</b></p><div class="progress"><i style="width:${a * 10}%"></i></div>`; }).join('') || '<p class="muted">Chưa có dữ liệu. Hãy làm bài đầu tiên.</p>'}</div>
  <div class="panel"><h2>Lịch sử làm bài</h2>${results.length ? `<div class="table-wrap"><table><tr><th>Bài</th><th>Điểm</th><th>Ngày</th><th></th></tr>${results.slice(0, historyShown).map(r => `<tr><td>${esc(r.title)}</td><td><b>${r.total ? r.score.toFixed(2) : '—'}</b></td><td>${new Date(r.ts).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}</td><td>${unlocked(r) ? `<button class="ghost" data-act="review" data-id="${esc(r.id)}">Xem lại</button>` : ''}${r.room ? `<button class="ghost" data-act="ranking" data-code="${esc(r.room)}">Xếp hạng</button>` : ''}</td></tr>`).join('')}</table></div>${results.length > historyShown ? `<button class="secondary" data-act="moreHistory">Xem thêm (còn ${results.length - historyShown})</button>` : ''}` : '<p class="muted">Chưa có bài nào.</p>'}</div>`);
}
function mistakesPage() {
  const list = shownMistakes();
  render(`<h1>Sổ tay câu sai</h1><p class="muted">Các câu chưa đúng được lưu lại để ôn tập. Làm lại đúng thì câu tự rời sổ tay.</p><div class="panel"><label>Lọc theo môn</label>${select('mFilter', [['all', 'Tất cả môn'], ...SUBJECTS.map(s => [s, s])], mistakeFilter, 'mFilter')}
  ${causeFilter ? `<p class="between"><span>Nguyên nhân: <b>${esc(causeFilter)}</b></span><button class="secondary" data-act="clearCause">Bỏ lọc</button></p>` : ''}
  ${list.length ? `<div class="row" style="margin-bottom:10px"><button data-act="redo">↻ Làm lại ${list.length > 40 ? '40 câu gần nhất' : `${list.length} câu này`}</button></div>` : ''}
  ${list.slice(0, mistakesShown).map(({ r, it, i, cause }) => `<div class="subject" style="margin-bottom:10px"><span class="pill">${esc(it.q.subject)} • ${esc(it.q.chapter)}</span><div><b>${text(it.q.q)}</b></div>${figure(it.q)}${statementList(it.q)}<p class="muted">Bạn chọn: ${text(answerText(it.q, it.v))}</p><p>Đáp án đúng: <b>${text(answerText(it.q, it.q.a))}</b></p><p class="muted">${text(it.q.why)}</p>${reportButton(i, r.id)}<label>Nguyên nhân em tự xác định</label>${select(`cause-${esc(r.id)}-${i}`, CAUSES, cause || CAUSES[0]).replace('<select', `<select data-change="cause" data-id="${esc(r.id)}" data-i="${i}"`)}</div>`).join('') || `<p class="muted">${causeFilter ? 'Không có câu nào thuộc loại này.' : 'Chưa có câu sai.'}</p>`}${list.length > mistakesShown ? `<button class="secondary" data-act="moreMistakes">Xem thêm (còn ${list.length - mistakesShown})</button>` : ''}</div>`);
}
const memberText = () => memberNo ? Number(memberNo) : memberNo === 0 ? '<span class="muted">Chưa cấp được, hãy tải lại trang</span>' : '<span class="muted">Đang cấp...</span>';
function profile() {
  render(`<h1>Tài khoản</h1><div class="panel"><h2>Thông tin</h2><p><b>Mã số:</b> <span id="memberNo">${memberText()}</span></p><p><b>Email:</b> ${esc(user.email)}</p><p><b>Vai trò:</b> ${isAdmin ? 'Quản trị' : 'Học sinh'}</p><p><b>UID (để cấp quyền quản trị):</b> <code>${esc(user.uid)}</code></p><p class="muted">${store.demo ? 'Chế độ thử: dữ liệu chỉ lưu trên trình duyệt này.' : 'Tiến độ được lưu theo tài khoản, đăng nhập máy khác vẫn còn.'}${isAdmin ? '' : ' Quản trị viên xem được điểm thi thử và phòng luyện của bạn.'}</p></div>
  <div class="panel"><h2>Tên hiển thị</h2><input id="newName" class="field" maxlength="60" value="${esc(user.name)}"><button data-act="rename">Lưu tên</button></div>
  <div class="panel"><h2>Đổi mật khẩu</h2><form data-submit="password">${passField('oldPass', 'Mật khẩu hiện tại', 'current-password')}${passField('newPass', 'Mật khẩu mới', 'new-password')}<button>Đổi mật khẩu</button></form></div>`);
}
async function changePassword() {
  const current = $('#oldPass').value, next = $('#newPass').value;
  if (!current) return toast('Nhập mật khẩu hiện tại.');
  if (next.length < 6) return toast('Mật khẩu mới cần ít nhất 6 ký tự.');
  try { await store.changePassword(current, next); }
  catch (e) { return toast(['auth/invalid-credential', 'auth/wrong-password'].includes(e?.code) ? 'Mật khẩu hiện tại chưa đúng.' : errorText(e)); }
  $('#oldPass').value = ''; $('#newPass').value = '';
  toast('Đã đổi mật khẩu.');
}

/* ---------- quản trị ---------- */
const TEMPLATE = `Môn: Toán
Chương: Ứng dụng đạo hàm
Mức độ: Nhận biết

[TN] Nội dung câu hỏi
A. Phương án A
*B. Phương án đúng có dấu sao
C. Phương án C
D. Phương án D
Giải: Lời giải (không bắt buộc)

[DS] Đoạn dẫn của câu đúng/sai
a) Ý thứ nhất | Đ
b) Ý thứ hai | S
c) Ý thứ ba | Đ
d) Ý thứ tư | S

[TLN] Câu trả lời ngắn
Đáp án: 6`;
const setKey = q => (q.secret ? 's:' : 'p:') + (q.set || '');
const adminAll = () => [...secretBank.map(q => ({ ...q, secret: true })), ...bank].filter(q => adminFilter === 'all' || q.subject === adminFilter);
function admin() {
  if (!isAdmin) return go('home');
  editId = ''; adminShown = 50;
  render(`<h1>Quản trị</h1><p class="muted">Dán đề theo mẫu, xem trước rồi lưu. Công thức đặt giữa hai dấu $.</p><div id="exposed"></div>
  <div class="panel"><h2 id="adminTitle">Nhập đề</h2><textarea id="source" class="field" data-input="source" placeholder="${esc(TEMPLATE)}"></textarea>
  <div class="row"><label class="tag">Hoặc chọn file .txt: <input type="file" accept=".txt,text/plain" data-change="file"></label></div>
  <div class="row"><label class="tag">Thêm hình: <input type="file" accept="image/*" data-change="image"></label></div>
  <p class="tag">Chạm vào dòng câu hỏi cần hình rồi mới chọn ảnh, web tự chèn dòng "Hình:" ngay dưới. Mỗi câu một hình.</p>
  <label class="check"><input type="checkbox" id="secretBox" data-change="secretBox"> Đề kín cho phòng xếp hạng (cần dòng "Đề: tên đề")</label>
  <div class="row" style="margin-top:10px"><button data-act="preview">Xem trước</button><button class="ghost" data-act="template">Chèn mẫu</button></div><div id="preview"></div></div>
  <div class="panel"><h2>Câu hỏi đã có (<span id="qcount"></span>)</h2>${select('aFilter', [['all', 'Tất cả môn'], ...SUBJECTS.map(x => [x, x])], adminFilter, 'aFilter')}
  <div id="setBox"></div><input id="aSearch" class="field" data-input="aSearch" value="${esc(adminSearch)}" placeholder="Tìm theo nội dung, chương, tên đề">
  <div id="qlist"></div></div>
  <div class="panel"><h2>Câu học sinh báo sai</h2><button class="secondary" data-act="loadReports">Xem câu bị báo</button><div id="reports"></div></div>
  <div class="panel"><h2>Tài khoản học sinh</h2><p class="tag">Chỉ hiện người đã đăng nhập từ bản web này. Khóa thì tài khoản đó không vào được nữa.</p><button class="secondary" data-act="loadPeople">Xem danh sách</button><div id="people"></div></div>
  <div class="panel"><h2>Điểm học sinh</h2><p class="tag">Điểm thi thử và phòng luyện. Bảng hiện 300 bài mới nhất, file Excel lấy tới 5000 bài. Điểm do máy người thi gửi lên.</p><div class="row"><button class="secondary" data-act="loadScores">Xem điểm</button><button class="ghost" data-act="exportScores">Tải file Excel</button></div><div id="scores"></div></div>
  <div class="panel"><h2>Câu học sinh sai nhiều nhất</h2><p class="tag">Tính từ bài thi thử và phòng luyện.</p><button class="secondary" data-act="loadStats">Xem thống kê</button><div id="stats"></div></div>`);
  drawList();
}
const adminList = () => {
  const need = fold(adminSearch).trim();
  return adminAll().filter(q => (!adminSet || setKey(q) === adminSet) && (!need || fold(`${q.q} ${q.chapter} ${q.set || ''}`).includes(need))).sort((a, b) => !!a.builtin - !!b.builtin);
};
// Chỉ vẽ lại danh sách, không đụng vào ô đang nhập
function drawList() {
  if (!$('#qlist')) return;
  const all = adminAll(), sets = new Map();
  for (const q of all) if (q.set) sets.set(setKey(q), (sets.get(setKey(q)) || 0) + 1);
  if (adminSet && !sets.has(adminSet)) adminSet = '';
  $('#setBox').innerHTML = select('aSet', [['', 'Tất cả đề'], ...[...sets].map(([k, n]) => [k, `${k[0] === 's' ? 'Đề kín · ' : ''}${k.slice(2)} (${n} câu)`])], adminSet, 'aSet');
  const list = adminList();
  const removable = adminSet ? all.filter(q => setKey(q) === adminSet && !q.builtin).length : 0;
  $('#qcount').textContent = list.length;
  $('#qlist').innerHTML = `<div class="row">${list.some(q => !q.builtin) ? '<button class="secondary" data-act="exportQuestions">Tải các câu đang hiện (.txt)</button>' : ''}${removable ? `<button class="ghost" data-act="removeSet">Xóa cả đề (${removable} câu)</button>` : ''}</div>${list.slice(0, adminShown).map(q => `<div class="error-group"><span class="pill">${esc(q.subject)} • ${esc(q.chapter)}</span>${q.secret ? ` <span class="pill">Đề kín · ${esc(q.set)}</span>` : ''}<div>${text(q.q)}</div>${figure(q)}<div class="row">${q.builtin ? '<span class="tag">Đề kèm sẵn trong web (sửa ở js/exams.js)</span>' : `<button class="secondary" data-act="edit" data-id="${esc(q.id)}">Sửa</button><button class="ghost" data-act="remove" data-id="${esc(q.id)}">Xóa</button>`}</div></div>`).join('')}${list.length > adminShown ? `<button class="secondary" data-act="more">Xem thêm (còn ${list.length - adminShown})</button>` : ''}`;
  typeset($('#qlist'));
  const exposed = bank.filter(q => !q.builtin && !sealed(q)).length;
  $('#exposed').innerHTML = exposed ? `<p class="error-text">${exposed} câu còn lộ đáp án: hãy dán luật Firestore mới vào Firebase rồi tải lại trang.</p>` : '';
}
function drawReports() {
  const box = $('#reports'); if (!box) return;
  const all = [...secretBank, ...bank];
  box.innerHTML = reports.length ? `<p class="tag">${reports.length} lượt báo</p>${reports.map(x => {
    const q = all.find(q => q.id === x.qid);
    return `<div class="error-group"><span class="pill">${esc(x.reason)}</span> <span class="tag">${esc(x.name)} · ${esc(new Date(Number(x.ts)).toLocaleString('vi-VN'))}</span><div>${q ? text(q.q) : esc(x.text)}</div>${x.note ? `<p class="person">${esc(x.note)}</p>` : ''}<div class="row">${!q ? '<span class="tag">Câu này không còn trong ngân hàng</span>' : q.builtin ? '<span class="tag">Đề kèm sẵn trong web (sửa ở js/exams.js)</span>' : `<button class="secondary" data-act="edit" data-id="${esc(q.id)}">Sửa câu</button>`}<button class="ghost" data-act="doneReport" data-id="${esc(x.id)}">Đã xử lý</button></div></div>`;
  }).join('')}` : '<p class="muted">Chưa có câu nào bị báo.</p>';
  typeset(box);
}
function drawPeople(find) {
  const need = fold(find).trim();
  const rows = people.filter(x => !need || fold(`${x.name} ${x.email} ${x.no}`).includes(need));
  $('#peopleRows').innerHTML = rows.length ? `<p class="tag">${rows.length} tài khoản</p>${rows.map(x => `<div class="error-group between"><div class="person"><b>${esc(x.name)}</b> <span class="tag">${Number(x.no) || ''}</span><div class="tag">${esc(x.email)}</div><div class="tag">Vào lần cuối ${esc(new Date(Number(x.seen)).toLocaleString('vi-VN'))}</div></div>${x.uid === user.uid ? '<span class="tag">Bạn</span>' : `<button class="${x.blocked ? 'secondary' : 'ghost'}" data-act="toggleBlock" data-uid="${esc(x.uid)}">${x.blocked ? 'Mở khóa' : 'Khóa'}</button>`}</div>`).join('')}` : '<p class="muted">Không có tài khoản nào.</p>';
}
function drawScores(find) {
  const need = fold(find).trim();
  const rows = scoreList.filter(x => !need || fold(`${x.name} ${x.no} ${x.title}`).includes(need));
  $('#scoreRows').innerHTML = rows.length ? `<div class="table-wrap"><table><tr><th>Tên</th><th>Bài</th><th>Điểm</th><th>Ngày</th></tr>${rows.map(x => `<tr><td>${esc(x.name)}<div class="tag">${Number(x.no) || ''}</div></td><td>${esc(x.title)}<div class="tag">${esc(x.subject)}</div></td><td><b>${Number(x.score).toFixed(2)}</b><div class="tag">${Number(x.correct)}/${Number(x.total)}</div></td><td class="tag">${esc(new Date(Number(x.ts)).toLocaleString('vi-VN'))}</td></tr>`).join('')}</table></div>` : '<p class="muted">Chưa có bài nào.</p>';
}
function preview() {
  const out = parse($('#source').value);
  const secret = $('#secretBox').checked;
  const known = new Set((secret ? secretBank : bank).filter(q => !q.builtin && q.id !== editId).map(keyOf));
  parsed = out.questions.filter(q => { const k = keyOf(q); if (known.has(k)) return false; known.add(k); return true; });
  const skipped = out.questions.length - parsed.length;
  if (editId && parsed.length > 1) out.errors.push('Đang sửa một câu, chỉ để lại một câu trong ô.');
  if (secret && parsed.some(q => !q.set)) out.errors.push('Đề kín cần dòng "Đề: tên đề" để chọn khi tạo phòng.');
  const elsewhere = new Set((secret ? bank : secretBank).map(keyOf));
  const shared = parsed.filter(q => elsewhere.has(keyOf(q))).length;
  const el = $('#preview');
  el.innerHTML = `${out.errors.map(e => `<p class="error-text">${esc(e)}</p>`).join('')}${skipped ? `<p class="muted">Bỏ qua ${skipped} câu trùng.</p>` : ''}${shared ? `<p class="error-text">Chú ý: ${shared} câu ${secret ? 'đã có trong ngân hàng công khai, học sinh có thể đã thấy' : 'đang nằm trong đề kín, lưu ở đây thì học sinh sẽ thấy'}.</p>` : ''}
  ${parsed.map((q, i) => `<div class="error-group"><span class="pill">${esc(q.subject)} • ${esc(q.chapter)}</span><div><b>${i + 1}. ${text(q.q)}</b></div>${figure(q)}${q.type === 'mc' ? q.o.map((o, j) => `<div>${'ABCD'[j]}. ${text(o)}</div>`).join('') : statementList(q)}<p>Đáp án: <b>${text(answerText(q, q.a))}</b></p></div>`).join('')}
  ${!out.errors.length && parsed.length ? `<button data-act="saveQuestions">${editId ? 'Lưu thay đổi' : `Lưu ${parsed.length} câu${secret ? ' vào đề kín' : ''}`}</button>` : out.errors.length ? '<p>Sửa các lỗi trên rồi bấm Xem trước lại.</p>' : '<p class="muted">Không có câu mới.</p>'}`;
  typeset(el);
}
const adminError = e => e?.code === 'permission-denied' ? 'Chưa làm được: cần dán luật Firestore mới vào Firebase.' : errorText(e);
async function saveQuestions() {
  if (!parsed.length) return;
  const items = parsed; parsed = [];
  const secret = $('#secretBox').checked;
  try {
    // Hình dán thẳng trong file (data:image) được tải lên riêng cho câu hỏi nhẹ
    for (const q of items) if (q.img?.startsWith('data:image/') && q.img.length <= 300000) q.img = `img:${await store.addImage(q.img)}`;
    if (editId) await (secret ? store.updateSecret(editId, items[0]) : store.updateQuestion(editId, items[0]));
    else await (secret ? store.addSecret(items) : store.addQuestions(items));
    bank = await loadBank(); secretBank = await loadSecret();
    toast('Đã lưu.'); admin();
  } catch (e) { parsed = items; toast(adminError(e)); }
}

/* ---------- sự kiện ---------- */
const practicePool = (subject, chapter, level, type) => bank.filter(q => q.subject === subject && (!chapter || q.chapter === chapter) && (!level || q.level === level) && (!type || q.type === type));
function fillRoomSets() {
  $('#mixBox')?.classList.toggle('hidden', !$('#roomRanked')?.checked);
  $('#roomSet').innerHTML = roomSetOptions($('#roomSubject').value, $('#roomRanked')?.checked).map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`).join('');
}
const actions = {
  theme() { document.body.classList.toggle('dark'); ls.set('eh_dark', document.body.classList.contains('dark')); },
  async logout() {
    if (draftTimer) await soon(Promise.resolve(pushDraft()), 1500);
    store.logout();
  },
  toggleNav() { openNav(!$('aside').classList.contains('open')); },
  yes() { closeModal(true); },
  no() { closeModal(false); },
  nav: d => { causeFilter = ''; mistakesShown = historyShown = 50; go(d.page); },
  showCause: d => { mistakeFilter = radarSubject; causeFilter = d.cause; go('mistakes'); },
  clearCause() { causeFilter = ''; mistakesPage(); },
  switchAuth: d => showAuth(d.to),
  async reset() {
    const email = $('#email').value.trim();
    if (!email) return toast('Nhập email trước đã.');
    try { await store.reset(email); toast(store.demo ? 'Chế độ thử không gửi thư.' : 'Nếu email đã đăng ký, thư đặt lại mật khẩu đã được gửi.'); } catch (e) { toast(errorText(e)); }
  },
  async verified() {
    try { await store.reload(); if (!user) toast('Email chưa được xác minh.'); } catch (e) { toast(errorText(e)); }
  },
  async resend() { try { await store.resend(); toast('Đã gửi lại thư.'); } catch (e) { toast(errorText(e)); } },
  startPractice() {
    const subject = $('#pSubject').value;
    let pool = practicePool(subject, $('#pChapter').value, $('#pLevel').value, $('#pType').value);
    if ($('#pFresh').checked && pool.length) {
      const done = new Set(results.flatMap(r => r.items.filter(it => attempted(r, it)).map(it => it.q.id)));
      pool = pool.filter(q => !done.has(q.id));
      if (!pool.length) return toast('Bạn đã làm hết các câu này. Bỏ tích "chưa từng làm" để luyện lại.');
    }
    startQuiz({ mode: 'practice', subject, questions: shuffle(pool).slice(0, Math.max(1, Number($('#pCount').value) || 10)) });
  },
  drill: d => startQuiz({ mode: 'practice', subject: d.subject, questions: shuffle(practicePool(d.subject, d.chapter)).slice(0, 10) }),
  async startExam() {
    const subject = $('#eSubject').value, set = $('#eSet').value, questions = examQuestions(subject, set), { minutes } = FORMAT[subject];
    if (!questions.length) return toast('Chưa có câu hỏi cho môn này.');
    if (await ask(`Đề ${subject}: ${questions.length} câu, ${minutes} phút. Bấm bắt đầu là đồng hồ chạy.`, 'Bắt đầu')) startQuiz({ mode: 'exam', subject, questions, minutes, title: set ? `Thi thử · ${set}` : '' });
  },
  bankSubject: d => bankPage(d.subject),
  startBank() {
    const subject = $('#bSubject').value, chapters = [...$$('[name=bChapter]:checked')].map(x => x.value), level = $('#bLevel').value, source = $('#bSource').value;
    let pool = practicePool(subject, '', level).filter(q => !chapters.length || chapters.includes(q.chapter));
    if (source !== 'all') {
      const ids = new Set((source === 'wrong' ? mistakes().map(x => x.it) : results.flatMap(r => r.items).filter(it => it.flag)).map(it => it.q.id));
      pool = pool.filter(q => ids.has(q.id));
    }
    startQuiz({ mode: 'bank', subject, questions: shuffle(pool).slice(0, Math.max(1, Number($('#bCount').value) || 20)), minutes: Math.max(0, Number($('#bMinutes').value) || 0) });
  },
  resume() { if (quiz.end && serverNow() >= quiz.end) return submit(true); openQuiz(); },
  toggleList() { $('.quiz-layout').classList.toggle('show-list'); },
  async discard() { if (quiz && await ask('Bỏ bài đang làm? Kết quả sẽ không được lưu.', 'Bỏ bài') && quiz) { stopDraft(); forgetCloud(quiz.id); clearDraft(); go('home'); } },
  tf(d) {
    const i = Number(d.i), j = Number(d.j), v = Array.from({ length: 4 }, (_, k) => quiz.ans[i]?.[k] ?? null);
    v[j] = d.v === 'true';
    setAnswer(i, v); redrawCard(i);
  },
  async check(d) {
    const i = Number(d.i), current = quiz, tag = `${current.id}:${i}`;
    if (current.checked[i] || opening.has(tag)) return;
    opening.add(tag); redrawCard(i);
    try {
      const [q] = await withKeys([current.qs[i]], [current.ans[i]]);
      if (sealed(q)) toast('Câu này không còn trong ngân hàng.');
      else { current.qs[i] = q; current.checked[i] = true; }
    } catch (e) { console.error(e); toast('Chưa mở được đáp án, hãy kiểm tra mạng.'); }
    opening.delete(tag);
    if (quiz === current) { saveDraft(); queueDraft(); redrawCard(i); }
  },
  regrade: d => { const x = ungraded().find(y => y.id === d.id); if (x) finishQuiz(x, false, true); },
  flag(d, el) {
    quiz.flags[d.i] = !quiz.flags[d.i]; saveDraft(); queueDraft();
    el.textContent = quiz.flags[d.i] ? '★ Đã đánh dấu' : '☆ Đánh dấu';
    $(`#qnav-${d.i}`)?.classList.toggle('flag', quiz.flags[d.i]);
  },
  goto: d => goTo(Number(d.i)),
  unanswered: () => goTo(quiz.qs.findIndex((q, i) => !answered(q, quiz.ans[i]))),
  flagged: () => goTo(quiz.qs.findIndex((q, i) => quiz.flags[i])),
  fullscreen() { $('#app').classList.toggle('exam-fullscreen'); },
  leaveQuiz() { pushDraft(); go('home'); toast(quiz?.end ? 'Đã lưu. Đồng hồ vẫn chạy.' : 'Đã lưu bài đang làm.'); },
  submit: () => submit(false),
  review: d => review(d.id),
  reviewFilter: d => review(d.id, !!d.wrong),
  redo() {
    const questions = shuffle(shownMistakes().slice(0, 40).map(({ it }) => { const { perm, ...q } = bank.find(x => x.id === it.q.id) || it.q; return q; }));
    const subjects = new Set(questions.map(q => q.subject));
    startQuiz({ mode: 'practice', subject: subjects.size === 1 ? [...subjects][0] : 'Nhiều môn', questions, title: 'Làm lại câu sai' });
  },
  moreMistakes() { mistakesShown += 50; mistakesPage(); },
  moreHistory() { historyShown += 50; analysis(); },
  sign(d) {
    const i = Number(d.i), input = $(`#question-${i} .short-answer`);
    if (!input || input.disabled) return;
    input.value = /^\s*[-−]/.test(input.value) ? input.value.replace(/^\s*[-−]\s*/, '') : '-' + input.value;
    setAnswer(i, input.value); input.focus();
  },
  reloadRooms() { $('#publicRooms').textContent = 'Đang tải...'; loadPublic(); },
  async ranking(d) {
    try { await store.joinRoom(d.code); } catch (e) { return toast(errorText(e)); }
    leaveRoom(); keepRoom(d.code); go('room');
  },
  async kick(d) {
    const code = roomCode, m = roomMembers.find(x => x.uid === d.uid);
    if (!m || !(await ask(`Mời ${m.name} ra khỏi phòng? Người này sẽ không vào lại được.`, 'Mời ra'))) return;
    try { await store.kick(code, d.uid); } catch (e) { return toast(adminError(e)); }
    toast('Đã mời ra khỏi phòng.');
  },
  async exportQuestions() {
    const list = adminList().filter(q => !q.builtin);
    if (!list.length) return toast('Không có câu nào để tải.');
    toast('Đang chuẩn bị file...');
    try {
      const keys = await store.getKeys(list.filter(sealed).map(q => q.id));
      // Đề kín và đề công khai ra hai file riêng, để nhập lại không làm lộ đề kín
      const files = { 'cong-khai': [], kin: [] };
      let missing = 0;
      for (const item of list) {
        const q = sealed(item) ? { ...item, ...keys[item.id] } : item;
        if (sealed(q)) { missing++; continue; }
        const img = q.img?.startsWith('img:') ? await store.getImage(q.img.slice(4)) || q.img : q.img;
        files[item.secret ? 'kin' : 'cong-khai'].push(serialize({ ...q, img }, true));
      }
      for (const [name, parts] of Object.entries(files)) {
        if (parts.length) download(new Blob([parts.join('\n\n') + '\n'], { type: 'text/plain;charset=utf-8' }), `de-${name}-${today()}.txt`);
      }
      toast(`Đã tải ${list.length - missing} câu.${missing ? ` ${missing} câu thiếu đáp án bị bỏ qua.` : ''}`);
    } catch (e) { console.error(e); toast(adminError(e)); }
  },
  async exportScores() {
    let all;
    try { all = await store.getScores(5000); } catch (e) { return toast(adminError(e)); }
    const need = fold($('[data-input=sSearch]')?.value || '').trim();
    const rows = all.filter(x => !need || fold(`${x.name} ${x.no} ${x.title}`).includes(need));
    if (!rows.length) return toast('Chưa có bài nào.');
    const head = ['Mã số', 'Tên', 'Bài', 'Môn', 'Loại', 'Điểm', 'Số câu đúng', 'Tổng số câu', 'Thời gian (phút)', 'Ngày giờ'];
    const data = rows.map(x => [Number(x.no) || '', x.name, x.title, x.subject, MODES[x.mode] || '', Number(x.score), Number(x.correct), Number(x.total), Math.round(Number(x.seconds) / 6) / 10, new Date(Number(x.ts)).toLocaleString('vi-VN')]);
    download(xlsx([head, ...data], [10, 24, 36, 12, 14, 8, 13, 13, 17, 22]), `diem-hoc-sinh-${today()}.xlsx`);
    toast(`Đã tải ${rows.length} bài.`);
  },
  async loadStats() {
    const box = $('#stats');
    box.innerHTML = '<p class="muted">Đang tải...</p>';
    let all;
    try { all = await store.getScores(1000); } catch (e) { box.innerHTML = `<p class="error-text">${esc(adminError(e))}</p>`; return; }
    const count = new Map();
    for (const s of all) {
      if (!Array.isArray(s.asked)) continue;
      const bad = new Set(s.wrong);
      for (const id of s.asked) { const c = count.get(id) || { n: 0, w: 0 }; c.n++; if (bad.has(id)) c.w++; count.set(id, c); }
    }
    const pool = new Map([...secretBank, ...bank].map(q => [q.id, q]));
    // Cộng thêm một lượt đúng, một lượt sai để câu mới làm một lần không đứng đầu
    const rate = c => (c.w + 1) / (c.n + 2);
    const rows = [...count].filter(([id, c]) => c.w && pool.has(id)).sort((a, b) => rate(b[1]) - rate(a[1]) || b[1].n - a[1].n).slice(0, 20);
    box.innerHTML = rows.length ? rows.map(([id, c]) => {
      const q = pool.get(id);
      return `<div class="error-group"><span class="pill">${Math.round(c.w / c.n * 100)}% sai</span> <span class="tag">${c.w}/${c.n} lượt · ${esc(q.subject)} · ${esc(q.chapter)}${q.set ? ` · ${esc(q.set)}` : ''}</span><div>${text(q.q)}</div>${figure(q)}${q.builtin ? '' : `<button class="secondary" data-act="edit" data-id="${esc(id)}">Sửa câu</button>`}</div>`;
    }).join('') : '<p class="muted">Chưa đủ dữ liệu. Chỉ tính những bài nộp từ bản web này trở đi.</p>';
    typeset(box);
  },
  async createRoom() {
    const subject = $('#roomSubject').value, set = $('#roomSet').value;
    const minutes = Math.min(180, Math.max(1, Math.round(Number($('#roomMinutes').value) || FORMAT[subject].minutes)));
    const data = { name: Array.from($('#roomName').value.trim() || 'Phòng luyện').slice(0, 60).join(''), subject, set, visibility: $('#roomVisibility').value, minutes };
    let sheet = null;
    if ($('#roomRanked')?.checked) {
      const qs = sortByType(secretBank.filter(q => q.subject === subject && q.set === set));
      if (!set || !qs.length) return toast('Chưa có đề kín cho môn này. Vào Quản trị nhập đề và tích "Đề kín".');
      data.ranked = true;
      const mix = $('#roomMix').checked;
      sheet = { paper: qs.map(({ a, why, ...q }) => mix ? { ...q, mix: true } : q), key: Object.fromEntries(qs.map(q => [q.id, { a: q.a, why: q.why || '' }])) };
    }
    try { keepRoom(await store.createRoom(data, sheet)); roomPage(); }
    catch (e) { toast(errorText(e)); }
  },
  joinPublic: d => enterRoom(d.code),
  async startRoom() {
    // Phòng xếp hạng đã chốt đề từ lúc tạo
    if (roomData.ranked === true) return store.startRoom(roomData.code, []).catch(e => toast(errorText(e)));
    bank = await loadBank();
    const qs = examQuestions(roomData.subject, roomData.set);
    if (!qs.length) return toast('Chưa có câu hỏi cho môn này.');
    return store.startRoom(roomData.code, qs.map(q => q.id)).catch(e => toast(errorText(e)));
  },
  enterRoomExam,
  async shareRoom() {
    const code = roomData.code, url = `${location.origin}${location.pathname}?room=${code}`;
    if (navigator.share) {
      try { return await navigator.share({ title: 'EXAM HUB', text: `Vào phòng luyện ${code}`, url }); }
      catch (e) { if (e?.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(url); toast('Đã sao chép link mời.'); } catch { toast(url); }
  },
  async reportQ(d) {
    const q = d.id ? results.find(r => r.id === d.id)?.items[d.i]?.q : quiz?.qs[d.i];
    if (!q?.id) return;
    const picked = await reportForm();
    if (!picked) return;
    const cut = (s, n) => Array.from(String(s ?? '')).slice(0, n).join('');
    const sent = Promise.resolve(store.sendReport({ qid: cut(q.id, 80), subject: cut(q.subject, 20), title: cut(q.set, 200), text: cut(q.q, 300), ...picked, ts: Date.now() }))
      .then(() => 'ok', e => { console.error(e); return e?.code === 'permission-denied' ? 'denied' : 'error'; });
    const state = await soon(sent, 4000);
    toast(state === 'ok' ? 'Đã gửi. Cảm ơn bạn!' : state === 'denied' ? 'Chưa gửi được: quản trị cần dán luật mới.' : state ? 'Chưa gửi được, thử lại sau.' : 'Mạng chậm, câu báo sẽ được gửi sau.');
  },
  async loadReports() {
    const box = $('#reports');
    box.innerHTML = '<p class="muted">Đang tải...</p>';
    try { reports = await store.getReports(); }
    catch (e) { box.innerHTML = `<p class="error-text">${esc(adminError(e))}</p>`; return; }
    drawReports();
  },
  async doneReport(d) {
    try { await store.deleteReport(d.id); } catch (e) { return toast(adminError(e)); }
    reports = reports.filter(x => x.id !== d.id); drawReports();
  },
  copyCode() { navigator.clipboard?.writeText(roomData.code).then(() => toast('Đã sao chép.'), () => toast('Mã phòng: ' + roomData.code)); },
  exitRoom() {
    // Rời lúc phòng đang chờ thì bỏ tên khỏi danh sách (chủ phòng thì giữ, để còn vào lại)
    const code = roomCode, leaving = roomData?.status === 'waiting' && roomData.hostUid !== user.uid;
    dropRoom(); roomPage();
    if (leaving) store.leaveMember(code).catch(e => console.error(e));
  },
  async closeRoom() {
    const code = roomData.code;
    if (!(await ask('Hủy phòng này? Người đang chờ sẽ được đưa ra ngoài.', 'Hủy phòng'))) return;
    try { await store.closeRoom(code); } catch (e) { return toast(adminError(e)); }
    if (roomCode === code) { dropRoom(); toast('Đã hủy phòng.'); if (page === 'room') roomPage(); }
  },
  radar(d) { radarSubject = d.subject; analysis(); },
  more() { adminShown += 50; drawList(); },
  async removeSet() {
    const key = adminSet, ids = adminAll().filter(q => setKey(q) === key && !q.builtin).map(q => q.id);
    if (!ids.length || !(await ask(`Xóa cả đề "${key.slice(2)}" (${ids.length} câu)? Không lấy lại được.`, 'Xóa'))) return;
    try {
      await (key[0] === 's' ? store.deleteSecrets(ids) : store.deleteQuestions(ids));
      bank = await loadBank(); secretBank = await loadSecret(); adminSet = ''; drawList();
      toast(`Đã xóa ${ids.length} câu.`);
    } catch (e) { toast(adminError(e)); }
  },
  async loadPeople() {
    const box = $('#people');
    box.innerHTML = '<p class="muted">Đang tải...</p>';
    try { people = await store.getPeople(); }
    catch (e) { box.innerHTML = `<p class="error-text">${esc(adminError(e))}</p>`; return; }
    box.innerHTML = '<input class="field" data-input="pSearch" placeholder="Tìm theo tên, email, mã số"><div id="peopleRows"></div>';
    drawPeople('');
  },
  async toggleBlock(d) {
    const x = people.find(p => p.uid === d.uid);
    if (!x.blocked && !(await ask(`Khóa tài khoản ${x.email}? Người này sẽ không vào web được.`, 'Khóa'))) return;
    try { await store.setBlocked(x.uid, !x.blocked); } catch (e) { return toast(adminError(e)); }
    x.blocked = !x.blocked;
    drawPeople($('[data-input=pSearch]')?.value || '');
    toast(x.blocked ? 'Đã khóa.' : 'Đã mở khóa.');
  },
  async loadScores() {
    const box = $('#scores');
    box.innerHTML = '<p class="muted">Đang tải...</p>';
    try { scoreList = await store.getScores(); }
    catch (e) { box.innerHTML = `<p class="error-text">${esc(adminError(e))}</p>`; return; }
    box.innerHTML = '<input class="field" data-input="sSearch" placeholder="Tìm theo tên, mã số, tên bài"><div id="scoreRows"></div>';
    drawScores('');
  },
  peek(d, el) {
    const input = $('#' + d.for), show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    el.textContent = show ? 'Ẩn' : 'Hiện';
    el.setAttribute('aria-pressed', show);
  },
  async rename() {
    const name = Array.from($('#newName').value.trim()).slice(0, 60).join('');
    if (!name) return toast('Tên không được để trống.');
    try { await store.rename(name); } catch (e) { return toast(errorText(e)); }
    user.name = name; $('#userLabel').textContent = name; hello();
    toast('Đã đổi tên.');
  },
  template() { const s = $('#source'); if (s.value.trim()) return toast('Ô đang có nội dung.'); s.value = TEMPLATE; },
  preview,
  saveQuestions,
  async edit(d) {
    const hidden = secretBank.find(q => q.id === d.id);
    let q = hidden || bank.find(x => x.id === d.id);
    if (sealed(q)) {
      try { q = { ...q, ...await store.getKey(d.id) }; } catch (e) { return toast(adminError(e)); }
      if (sealed(q)) return toast('Không tìm thấy đáp án của câu này.');
    }
    if (page !== 'admin') return;
    editId = d.id;
    $('#source').value = serialize(q);
    $('#secretBox').checked = !!hidden; $('#secretBox').disabled = true; // không chuyển qua lại giữa hai kho khi đang sửa
    $('#adminTitle').textContent = 'Sửa câu hỏi';
    $('#preview').innerHTML = ''; $('#source').scrollIntoView({ behavior: 'smooth' });
  },
  async remove(d) {
    if (!(await ask('Xóa câu hỏi này?', 'Xóa'))) return;
    try {
      await (secretBank.some(q => q.id === d.id) ? store.deleteSecret(d.id) : store.deleteQuestion(d.id));
      bank = await loadBank(); secretBank = await loadSecret(); drawList();
    } catch (e) { toast(adminError(e)); }
  }
};
const changes = {
  pSubject: el => practice(el.value),
  eSubject: el => exam(el.value),
  eSet: el => exam($('#eSubject').value, el.value),
  roomSubject: el => { fillRoomSets(); $('#roomMinutes').value = FORMAT[el.value].minutes; },
  roomRanked: fillRoomSets,
  secretBox: () => { parsed = []; $('#preview').innerHTML = ''; },
  mc: el => { const i = Number(el.dataset.i); setAnswer(i, Number(el.dataset.j)); redrawCard(i); },
  mFilter: el => { mistakeFilter = el.value; mistakesShown = 50; mistakesPage(); },
  aFilter: el => { adminFilter = el.value; adminSet = ''; adminShown = 50; drawList(); },
  aSet: el => { adminSet = el.value; adminShown = 50; drawList(); },
  async image(el) {
    const file = el.files[0], box = $('#source');
    if (!file) return;
    // Chèn vào cuối dòng đang đặt con trỏ, không cắt đôi dòng
    const end = box.value.indexOf('\n', box.selectionStart), at = end < 0 ? box.value.length : end;
    el.value = '';
    try {
      const line = `\nHình: img:${await store.addImage(await shrink(file))}`;
      box.value = box.value.slice(0, at) + line + box.value.slice(at);
      box.selectionStart = box.selectionEnd = at + line.length;
      parsed = []; $('#preview').innerHTML = '';
      toast('Đã chèn hình.');
    } catch (e) { toast(adminError(e)); }
  },
  cause: el => { const r = results.find(x => x.id === el.dataset.id); r.items[el.dataset.i].cause = el.value; persist(r); },
  async file(el) { if (el.files[0]) { $('#source').value = await el.files[0].text(); preview(); } }
};
document.addEventListener('click', e => {
  if (!e.target.closest('aside')) openNav(false);
  const el = e.target.closest('[data-act]'), run = el && actions[el.dataset.act];
  if (run && !el.disabled) once(JSON.stringify(el.dataset), el, () => run(el.dataset, el));
});
document.addEventListener('change', e => changes[e.target.dataset.change]?.(e.target));
document.addEventListener('input', e => {
  if (e.target.dataset.input === 'short') setAnswer(Number(e.target.dataset.i), e.target.value);
  if (e.target.dataset.input === 'source') { parsed = []; $('#preview').innerHTML = ''; }
  if (e.target.dataset.input === 'aSearch') { adminSearch = e.target.value; adminShown = 50; drawList(); }
  if (e.target.dataset.input === 'sSearch') drawScores(e.target.value);
  if (e.target.dataset.input === 'pSearch') drawPeople(e.target.value);
});
document.addEventListener('submit', e => {
  e.preventDefault();
  const kind = e.target.dataset.submit;
  once('form', e.target.querySelector('button:not(.peek)'), () => kind === 'password' ? changePassword() : kind === 'join' ? enterRoom($('#joinCode').value.replace(/\s/g, '')) : submitAuth(kind));
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#modal').classList.contains('hidden')) closeModal(false); });
window.addEventListener('popstate', e => {
  if (!user || $('#app').classList.contains('hidden')) return;
  // Đang mở hộp hỏi thì nút quay lại chỉ đóng hộp
  if (!$('#modal').classList.contains('hidden')) { closeModal(false); history.pushState({ page }, ''); return; }
  const to = e.state?.page || 'home';
  if (page === 'quiz' && quiz) toast(quiz.end ? 'Đã lưu. Đồng hồ vẫn chạy.' : 'Đã lưu bài đang làm.');
  if (to === 'quiz' && quiz) return openQuiz();
  causeFilter = '';
  go(PAGES.includes(to) ? to : 'home', false);
});
// Tắt màn hình hoặc chuyển ứng dụng: lưu ngay. Quay lại: xem máy khác có làm tiếp bài không
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { if (draftTimer) pushDraft(); }
  else if (user && !$('#app').classList.contains('hidden')) refreshDraft();
});
// Xoay máy hay đổi cỡ cửa sổ
let fitTimer;
window.addEventListener('resize', () => {
  clearTimeout(fitTimer); fitTimer = setTimeout(() => fitMath($('#view')), 200);
  if (page !== 'quiz') return;
  const app = $('#app');
  if (compact() && !app.classList.contains('exam-fullscreen')) { app.classList.add('exam-fullscreen'); autoFull = true; }
  else if (!compact() && autoFull) { app.classList.remove('exam-fullscreen'); autoFull = false; }
  if (window.innerWidth > 800) $('.quiz-layout')?.classList.remove('show-list');
});
setInterval(() => {
  if (user && page === 'room' && roomData?.status === 'running' && roomPhase(roomData) !== lobbyPhase) lobby();
  finishRanked();
  if (!user || !quiz?.end) return;
  tickClock();
  if (serverNow() >= quiz.end) submit(true);
}, 500);

window.addEventListener('online', () => { if (user && !$('#app').classList.contains('hidden')) regradeAll(); });

/* ---------- khởi động ---------- */
if (ls.get('eh_dark', false)) document.body.classList.add('dark');
// Link mời vào phòng: nhớ mã lại, vì có thể còn phải đăng nhập
const invited = new URLSearchParams(location.search).get('room');
if (invited !== null) {
  if (isCode(invited)) ls.set('eh_invite', { code: invited, t: Date.now() });
  history.replaceState(history.state, '', location.pathname);
}
showAuth('loading');
createStore(firebaseConfig).then(s => { store = s; store.onAuth(onUser); }).catch(e => { console.error(e); showAuth('error'); });
