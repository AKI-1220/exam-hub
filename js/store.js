// Lớp lưu trữ: "chế độ thử" (localStorage) hoặc Firebase.
const memory = {};
export const ls = {
  get(k, fallback) {
    try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; }
    catch { return k in memory ? JSON.parse(memory[k]) : fallback; }
  },
  set(k, v) {
    memory[k] = JSON.stringify(v);
    try { localStorage.setItem(k, memory[k]); } catch { /* giữ trong bộ nhớ */ }
  }
};
// Kho lớn hơn localStorage, để giữ lịch sử làm bài đã tải. Không dùng được thì thôi, tải lại từ đầu.
const box = (() => {
  let opened;
  const run = async (mode, fn) => {
    opened ||= new Promise((ok, no) => {
      const r = indexedDB.open('exam-hub', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
      setTimeout(() => no(new Error('indexedDB chậm')), 3000);
    });
    const db = await opened;
    return new Promise((ok, no) => {
      const t = db.transaction('kv', mode), req = fn(t.objectStore('kv'));
      t.oncomplete = () => ok(req.result); t.onerror = t.onabort = () => no(t.error);
    });
  };
  return {
    get: k => run('readonly', s => s.get(k)).catch(e => { console.error(e); }),
    set: (k, v) => run('readwrite', s => s.put(v, k)).catch(e => console.error(e))
  };
})();
const fail = code => { throw Object.assign(new Error(code), { code }); };
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const newCode = () => String(Math.floor(100000 + Math.random() * 900000));

// Mã phòng luôn là 6 chữ số. Dữ liệu phòng do người khác ghi nên ép về đúng kiểu trước khi dùng.
export const isCode = c => /^\d{6}$/.test(c);
const tidyRoom = (code, r) => ({ ...r, code, name: String(r.name ?? ''), subject: String(r.subject ?? ''), set: String(r.set ?? ''), hostName: String(r.hostName ?? ''), minutes: Number(r.minutes) || 0, createdAt: Number(r.createdAt) || 0, qids: Array.isArray(r.qids) ? r.qids : [] });
const shortName = s => Array.from(s).slice(0, 60).join('');
// Ngân hàng: câu hỏi và đáp án lưu ở hai nơi
const splitKey = ({ id, a, why, ...q }) => ({ q, key: { a, why: why || '' } });

// Phòng xếp hạng: hết giờ làm bài vẫn nhận bài thêm 1 phút cho mạng chậm, sau đó mới mở đáp án.
// Đổi số này thì đổi cả closeAt() trong firestore.rules.
export const GRACE = 60000;

export async function createStore(config) {
  return config.apiKey ? firebaseStore(config) : localStore();
}

function localStore() {
  let listener = () => {};
  const me = () => ls.get('eh_session', null);
  const sign = (email, pass, name) => {
    if (!/.+@.+/.test(email)) fail('auth/invalid-email');
    if (pass.length < 6) fail('auth/weak-password');
    ls.set('eh_session', { uid: 'local_' + email.toLowerCase(), email, name: name || email.split('@')[0], verified: true });
    listener(me());
  };
  const rooms = () => ls.get('eh_rooms', {});
  const editRoom = (code, fn) => { const all = rooms(); if (!all[code]) fail('room/not-found'); fn(all[code]); ls.set('eh_rooms', all); };
  const publicInfo = ({ sheet, answers, members, ...info }) => tidyRoom(info.code, info);
  const closed = r => r.status === 'running' && Date.now() > r.startAt + r.minutes * 60000 + GRACE;
  const roomFor = (code, open) => {
    const r = rooms()[code];
    if (!r) fail('room/not-found');
    if (!r.members[me().uid] || !open(r)) fail('permission-denied');
    return r;
  };
  return {
    demo: true,
    onAuth(fn) { listener = fn; fn(me()); },
    async register(name, email, pass) { sign(email, pass, name); },
    async login(email, pass) { sign(email, pass); },
    async logout() { ls.set('eh_session', null); listener(null); },
    async reset() {}, async resend() {}, async reload() { listener(me()); },
    async rename(name) { ls.set('eh_session', { ...me(), name }); },
    async changePassword(current, next) { if (next.length < 6) fail('auth/weak-password'); },
    async reportScore(s) {
      const all = ls.get('eh_scores', []), uid = me().uid;
      if (!all.some(x => x.uid === uid && x.rid === s.rid)) ls.set('eh_scores', [...all, { ...s, uid, name: shortName(me().name) }]);
    },
    async getScores(max = 300) { return ls.get('eh_scores', []).sort((a, b) => b.ts - a.ts).slice(0, max); },
    async addImage(data) { const id = newId(); ls.set('eh_images', { ...ls.get('eh_images', {}), [id]: data }); return id; },
    async getImage(id) { return ls.get('eh_images', {})[id]; },
    async initBank() {},
    async isAdmin() { return true; },
    async isBlocked() { return ls.get('eh_blocked', []).includes(me().uid); },
    async hello(p) { ls.set('eh_people', { ...ls.get('eh_people', {}), [me().uid]: { ...p, seen: Date.now() } }); },
    async getPeople() {
      const locked = new Set(ls.get('eh_blocked', []));
      return Object.entries(ls.get('eh_people', {})).map(([uid, p]) => ({ ...p, uid, blocked: locked.has(uid) })).sort((a, b) => b.seen - a.seen);
    },
    async setBlocked(uid, on) { const rest = ls.get('eh_blocked', []).filter(x => x !== uid); ls.set('eh_blocked', on ? [...rest, uid] : rest); },
    async memberNo() {
      const all = ls.get('eh_members', {}), id = me().uid;
      if (!all[id]) { all[id] = 100001 + Object.keys(all).length; ls.set('eh_members', all); }
      return all[id];
    },
    async getResults() { return ls.get('eh_res_' + me().uid, []); },
    async saveResult(r) {
      const key = 'eh_res_' + me().uid;
      ls.set(key, [r, ...ls.get(key, []).filter(x => x.id !== r.id)].sort((a, b) => b.ts - a.ts));
    },
    async getDraft() { return ls.get('eh_cloud_' + me().uid, null); },
    async putDraft(rec) { ls.set('eh_cloud_' + me().uid, rec); },
    async sendReport(r) {
      const id = `${me().uid}_${r.qid}`;
      ls.set('eh_reports', [...ls.get('eh_reports', []).filter(x => x.id !== id), { ...r, id, uid: me().uid, name: shortName(me().name) }]);
    },
    async getReports() { return ls.get('eh_reports', []).sort((a, b) => b.ts - a.ts); },
    async deleteReport(id) { ls.set('eh_reports', ls.get('eh_reports', []).filter(x => x.id !== id)); },
    async getQuestions() { return ls.get('eh_questions', []); },
    async addQuestions(list) {
      const keys = ls.get('eh_keys', {});
      const items = list.map(x => { const id = newId(), { q, key } = splitKey(x); keys[id] = key; return { ...q, id }; });
      ls.set('eh_keys', keys); ls.set('eh_questions', [...ls.get('eh_questions', []), ...items]);
    },
    async updateQuestion(id, x) {
      const { q, key } = splitKey(x);
      ls.set('eh_keys', { ...ls.get('eh_keys', {}), [id]: key });
      ls.set('eh_questions', ls.get('eh_questions', []).map(y => y.id === id ? { ...q, id } : y));
    },
    async sealQuestions(list) { for (const x of list) await this.updateQuestion(x.id, x); },
    async deleteQuestion(id) {
      const { [id]: gone, ...keys } = ls.get('eh_keys', {});
      ls.set('eh_keys', keys); ls.set('eh_questions', ls.get('eh_questions', []).filter(x => x.id !== id));
    },
    async getKey(id) { return ls.get('eh_keys', {})[id]; },
    async getKeys(ids) { const all = ls.get('eh_keys', {}); return Object.fromEntries(ids.flatMap(id => all[id] ? [[id, all[id]]] : [])); },
    // Gửi câu đã chọn rồi mới lấy được đáp án của đúng những câu đó
    async reveal(items) {
      const name = 'eh_done_' + me().uid, done = ls.get(name, {}), keys = ls.get('eh_keys', {});
      items.forEach(x => { done[x.id] = { v: x.v, at: Date.now() }; });
      ls.set(name, done);
      return Object.fromEntries(items.flatMap(x => keys[x.id] ? [[x.id, keys[x.id]]] : []));
    },
    async deleteQuestions(ids) { for (const id of ids) await this.deleteQuestion(id); },
    async deleteSecrets(ids) { ls.set('eh_secret', ls.get('eh_secret', []).filter(x => !ids.includes(x.id))); },
    async getSecret() { return ls.get('eh_secret', []); },
    async addSecret(list) { ls.set('eh_secret', [...ls.get('eh_secret', []), ...list.map(q => ({ ...q, id: newId() }))]); },
    async updateSecret(id, q) { ls.set('eh_secret', ls.get('eh_secret', []).map(x => x.id === id ? { ...q, id } : x)); },
    async deleteSecret(id) { ls.set('eh_secret', ls.get('eh_secret', []).filter(x => x.id !== id)); },
    async createRoom(data, sheet) {
      const code = newCode(), all = rooms(), u = me();
      all[code] = { ...data, code, hostUid: u.uid, hostName: shortName(u.name), status: 'waiting', qids: [], startAt: 0, createdAt: Date.now(), members: { [u.uid]: { name: shortName(u.name), done: false } }, sheet, answers: {} };
      ls.set('eh_rooms', all);
      return code;
    },
    async joinRoom(code) {
      const u = me();
      editRoom(code, r => {
        if (r.status === 'closed') fail('room/closed');
        if (r.members[u.uid]) return;
        if (r.status !== 'waiting') fail('room/started');
        if (r.banned?.[u.uid]) fail('room/banned');
        r.members[u.uid] = { name: shortName(u.name), done: false };
      });
    },
    async leaveMember(code) { const u = me(); editRoom(code, r => { if (r.status !== 'waiting' || r.hostUid === u.uid) fail('permission-denied'); delete r.members[u.uid]; }); },
    async kick(code, who) {
      editRoom(code, r => {
        if (r.status !== 'waiting' || who === r.hostUid) fail('permission-denied');
        delete r.members[who]; r.banned = { ...r.banned, [who]: true };
      });
    },
    watchRoom(code, fn) {
      let last = '';
      const tick = () => {
        const r = rooms()[code], now = JSON.stringify(r || null);
        if (now === last) return;
        last = now;
        fn(r ? publicInfo(r) : null, r ? Object.entries(r.members).map(([uid, m]) => ({ uid, ...m })) : []);
      };
      // Đã thôi theo dõi thì lần đọc đầu đang chờ cũng không được chạy nữa
      const timer = setInterval(tick, 1000), first = setTimeout(tick, 0);
      return () => { clearInterval(timer); clearTimeout(first); };
    },
    async startRoom(code, qids) { editRoom(code, r => { if (r.status !== 'waiting') fail('permission-denied'); Object.assign(r, { status: 'running', qids, startAt: Date.now() }); }); },
    async closeRoom(code) { editRoom(code, r => { if (r.status !== 'waiting') fail('permission-denied'); r.status = 'closed'; }); },
    async submitRoom(code, data) { const u = me(); editRoom(code, r => Object.assign(r.members[u.uid], data, { done: true })); },
    async publicRooms() { return Object.values(rooms()).filter(r => isCode(r.code) && r.visibility === 'public' && r.status === 'waiting').map(publicInfo); },
    async getRoom(code) { const r = rooms()[code]; if (!r) fail('room/not-found'); return publicInfo(r); },
    async getSheet(code, part) { return roomFor(code, r => part === 'paper' ? r.status === 'running' : closed(r)).sheet[part]; },
    async submitAnswers(code, ans) {
      const u = me();
      editRoom(code, r => {
        if (!r.ranked || r.status !== 'running' || closed(r) || !r.members[u.uid] || (r.answers[u.uid] && !r.answers[u.uid].draft)) fail('permission-denied');
        r.answers[u.uid] = { ans, at: Date.now() };
        r.members[u.uid].done = true;
      });
    },
    async getAnswers(code) { return Object.entries(roomFor(code, closed).answers).map(([uid, x]) => ({ uid, ...x })); },
    async saveAnswerDraft(code, ans) {
      const u = me();
      editRoom(code, r => {
        if (!r.ranked || r.status !== 'running' || closed(r) || !r.members[u.uid] || (r.answers[u.uid] && !r.answers[u.uid].draft)) fail('permission-denied');
        r.answers[u.uid] = { ans, at: Date.now(), draft: true };
      });
    },
    async getMyAnswers(code) { return rooms()[code]?.answers[me().uid] || null; }
  };
}

async function firebaseStore(config) {
  const base = 'https://www.gstatic.com/firebasejs/10.12.2/';
  const [A, Au, F] = await Promise.all(['app', 'auth', 'firestore'].map(n => import(`${base}firebase-${n}.js`)));
  const app = A.initializeApp(config), auth = Au.getAuth(app), db = F.getFirestore(app);
  auth.languageCode = 'vi';
  let listener = () => {};
  const toUser = u => u && { uid: u.uid, email: u.email, name: u.displayName || u.email.split('@')[0], verified: u.emailVerified };
  const uid = () => auth.currentUser.uid;
  const myName = () => shortName(toUser(auth.currentUser).name);
  const room = code => F.doc(db, 'rooms', code);
  const member = code => F.doc(db, 'rooms', code, 'members', uid());
  const list = snap => snap.docs.map(d => ({ ...d.data(), id: d.id }));
  const addAll = async (name, items) => {
    for (let i = 0; i < items.length; i += 400) {
      const batch = F.writeBatch(db);
      items.slice(i, i + 400).forEach(q => batch.set(F.doc(F.collection(db, name)), q));
      await batch.commit();
    }
  };
  const roomInfo = (code, d) => tidyRoom(code, { ...d, startAt: d.startAt ? d.startAt.toMillis() : 0, createdAt: d.createdAt?.toMillis?.() || 0 });
  // meta/bank đổi mỗi khi ngân hàng đổi: máy người dùng chỉ tải lại khi số này khác bản đang lưu
  const bankMark = () => F.doc(db, 'meta', 'bank');
  const touchBank = () => F.setDoc(bankMark(), { v: Date.now() }).catch(e => console.error(e));
  // Câu hỏi ghi vào questions/, đáp án vào keys/ trong cùng một lần
  const putQuestions = async items => {
    for (let i = 0; i < items.length; i += 200) {
      const batch = F.writeBatch(db);
      for (const item of items.slice(i, i + 200)) {
        const ref = item.id ? F.doc(db, 'questions', item.id) : F.doc(F.collection(db, 'questions'));
        const { q, key } = splitKey(item);
        batch.set(ref, q);
        batch.set(F.doc(db, 'keys', item.id || ref.id), key);
      }
      await batch.commit();
    }
    await touchBank();
  };
  return {
    demo: false,
    onAuth(fn) { listener = fn; Au.onAuthStateChanged(auth, u => fn(toUser(u))); },
    async register(name, email, pass) {
      const c = await Au.createUserWithEmailAndPassword(auth, email, pass);
      await Au.updateProfile(c.user, { displayName: name || email.split('@')[0] });
      await Au.sendEmailVerification(c.user);
    },
    login: (email, pass) => Au.signInWithEmailAndPassword(auth, email, pass),
    logout: () => Au.signOut(auth),
    reset: email => Au.sendPasswordResetEmail(auth, email),
    resend: () => Au.sendEmailVerification(auth.currentUser),
    async reload() {
      await auth.currentUser.reload();
      await auth.currentUser.getIdToken(true);
      listener(toUser(auth.currentUser));
    },
    async isAdmin() { return (await F.getDoc(F.doc(db, 'admins', uid()))).exists(); },
    rename: name => Au.updateProfile(auth.currentUser, { displayName: name }),
    // Không đọc được (luật cũ, mất mạng) thì coi như không bị khóa: luật Firestore vẫn chặn người bị khóa
    async isBlocked() {
      try { return (await F.getDoc(F.doc(db, 'blocked', uid()))).exists(); } catch (e) { console.error(e); return false; }
    },
    // Mỗi ngày ghi một lần cho đỡ tốn lượt ghi
    async hello(p) {
      const key = 'eh_hello_' + uid(), mark = JSON.stringify([p, new Date().toDateString()]);
      if (ls.get(key, '') === mark) return;
      await F.setDoc(F.doc(db, 'people', uid()), { ...p, seen: Date.now() });
      ls.set(key, mark);
    },
    async getPeople() {
      const [all, locked] = await Promise.all([
        F.getDocs(F.query(F.collection(db, 'people'), F.orderBy('seen', 'desc'), F.limit(500))),
        F.getDocs(F.collection(db, 'blocked'))
      ]);
      const ids = new Set(locked.docs.map(d => d.id));
      return all.docs.map(d => ({ ...d.data(), uid: d.id, blocked: ids.has(d.id) }));
    },
    setBlocked: (id, on) => on ? F.setDoc(F.doc(db, 'blocked', id), { at: Date.now() }) : F.deleteDoc(F.doc(db, 'blocked', id)),
    async changePassword(current, next) {
      await Au.reauthenticateWithCredential(auth.currentUser, Au.EmailAuthProvider.credential(auth.currentUser.email, current));
      await Au.updatePassword(auth.currentUser, next);
    },
    // Bảng điểm cho quản trị: mỗi bài ghi một lần
    // Luật bản cũ không nhận hai trường asked, wrong: gửi lại không kèm để vẫn có điểm
    async reportScore(s) {
      const ref = F.doc(db, 'scores', `${uid()}_${s.rid}`), full = { ...s, uid: uid(), name: myName() };
      try { await F.setDoc(ref, full); }
      catch (e) {
        if (e?.code !== 'permission-denied') throw e;
        const { asked, wrong, ...old } = full;
        await F.setDoc(ref, old);
      }
    },
    async getScores(max = 300) {
      return (await F.getDocs(F.query(F.collection(db, 'scores'), F.orderBy('ts', 'desc'), F.limit(max)))).docs.map(d => d.data());
    },
    async addImage(data) {
      const ref = F.doc(F.collection(db, 'images'));
      await F.setDoc(ref, { data });
      return ref.id;
    },
    async getImage(id) { return (await F.getDoc(F.doc(db, 'images', id))).data()?.data; },
    async initBank() { if (!(await F.getDoc(bankMark())).exists()) await touchBank(); },
    // Mã số 6 chữ số, tăng dần: cấp một lần, ghi bộ đếm và hồ sơ trong cùng một giao dịch
    async memberNo() {
      const mine = F.doc(db, 'users', uid()), counter = F.doc(db, 'meta', 'counter');
      const saved = await F.getDoc(mine);
      if (saved.exists()) return saved.data().no;
      for (let attempt = 1; ; attempt++) {
        try {
          return await F.runTransaction(db, async tx => {
            const again = await tx.get(mine);
            if (again.exists()) return again.data().no;
            const count = await tx.get(counter);
            const no = count.exists() ? count.data().last + 1 : 100001;
            tx.set(counter, { last: no });
            tx.set(mine, { no });
            return no;
          });
        } catch (e) {
          // Hai người lấy số cùng lúc thì một người bị từ chối: thử lại
          if (attempt >= 5) throw e;
          await new Promise(done => setTimeout(done, 300 + Math.random() * 700));
        }
      }
    },
    // Lịch sử làm bài giữ trên máy, mỗi lần mở web chỉ tải bài mới hoặc mới sửa (u: giờ máy chủ lúc ghi)
    async getResults() {
      const who = uid(), col = F.collection(db, 'users', who, 'results');
      const saved = await box.get('results_' + who);
      // Cứ 7 ngày tải lại toàn bộ một lần cho chắc
      const some = !!saved && Date.now() - saved.full < 7 * 86400000;
      const snap = await F.getDocs(some ? F.query(col, F.where('u', '>', F.Timestamp.fromMillis(saved.mark - 60000))) : col);
      const all = new Map(some ? saved.list.map(r => [r.id, r]) : []);
      let mark = some ? saved.mark : 0;
      for (const d of snap.docs) {
        const x = d.data(), r = JSON.parse(x.data);
        all.set(r.id, r);
        mark = Math.max(mark, x.u?.toMillis?.() || 0);
      }
      const out = [...all.values()].sort((a, b) => b.ts - a.ts);
      // Mất mạng thì kết quả đọc có thể thiếu: không ghi đè bản đang giữ
      if (!snap.metadata?.fromCache) await box.set('results_' + who, { mark, full: some ? saved.full : Date.now(), list: out });
      return some || out.length ? out : saved?.list || out;
    },
    saveResult: r => F.setDoc(F.doc(db, 'users', uid(), 'results', r.id), { ts: r.ts, data: JSON.stringify(r), u: F.serverTimestamp() }),
    async getDraft() {
      const s = await F.getDoc(F.doc(db, 'users', uid(), 'drafts', 'current'));
      return s.exists() ? s.data() : null;
    },
    putDraft: rec => F.setDoc(F.doc(db, 'users', uid(), 'drafts', 'current'), rec),
    // Mỗi người một lượt báo cho mỗi câu, báo lại thì ghi đè
    sendReport: r => F.setDoc(F.doc(db, 'reports', `${uid()}_${r.qid}`), { ...r, uid: uid(), name: myName() }),
    async getReports() { return list(await F.getDocs(F.query(F.collection(db, 'reports'), F.orderBy('ts', 'desc'), F.limit(200)))); },
    deleteReport: id => F.deleteDoc(F.doc(db, 'reports', id)),
    async getQuestions() {
      let v = null;
      try { v = (await F.getDoc(bankMark())).data()?.v ?? null; } catch (e) { console.error(e); }
      const saved = ls.get('eh_bank', null);
      // Tải lại sau 7 ngày phòng khi có người sửa thẳng trong Firebase Console
      if (v !== null && saved?.v === v && Date.now() - saved.t < 7 * 86400000) return saved.list;
      const fresh = list(await F.getDocs(F.collection(db, 'questions')));
      if (v !== null) ls.set('eh_bank', { v, t: Date.now(), list: fresh });
      return fresh;
    },
    addQuestions: putQuestions,
    updateQuestion: (id, q) => putQuestions([{ ...q, id }]),
    sealQuestions: putQuestions,
    deleteQuestion(id) { return this.deleteQuestions([id]); },
    async deleteQuestions(ids) {
      for (let i = 0; i < ids.length; i += 200) {
        const batch = F.writeBatch(db);
        ids.slice(i, i + 200).forEach(id => { batch.delete(F.doc(db, 'questions', id)); batch.delete(F.doc(db, 'keys', id)); });
        await batch.commit();
      }
      await touchBank();
    },
    async deleteSecrets(ids) {
      for (let i = 0; i < ids.length; i += 400) {
        const batch = F.writeBatch(db);
        ids.slice(i, i + 400).forEach(id => batch.delete(F.doc(db, 'secret', id)));
        await batch.commit();
      }
    },
    async getKey(id) { return (await F.getDoc(F.doc(db, 'keys', id))).data(); },
    async getKeys(ids) {
      const out = {};
      for (let i = 0; i < ids.length; i += 100) {
        const snaps = await Promise.all(ids.slice(i, i + 100).map(id => F.getDoc(F.doc(db, 'keys', id))));
        snaps.forEach((s, j) => { if (s.exists()) out[ids[i + j]] = s.data(); });
      }
      return out;
    },
    // Máy chủ chỉ cho đọc đáp án của câu đã gửi bài: ghi câu đã chọn trước, rồi mới đọc
    async reveal(items) {
      for (let i = 0; i < items.length; i += 400) {
        const batch = F.writeBatch(db);
        items.slice(i, i + 400).forEach(x => batch.set(F.doc(db, 'users', uid(), 'done', x.id), { v: x.v, at: F.serverTimestamp() }));
        await batch.commit();
      }
      const snaps = await Promise.all(items.map(x => F.getDoc(F.doc(db, 'keys', x.id))));
      return Object.fromEntries(snaps.flatMap((s, i) => s.exists() ? [[items[i].id, s.data()]] : []));
    },
    // Đề kín: chỉ quản trị đọc được
    async getSecret() { return list(await F.getDocs(F.collection(db, 'secret'))); },
    addSecret: items => addAll('secret', items),
    updateSecret: (id, q) => F.setDoc(F.doc(db, 'secret', id), q),
    deleteSecret: id => F.deleteDoc(F.doc(db, 'secret', id)),
    async createRoom(data, sheet) {
      let code = newCode();
      while ((await F.getDoc(room(code))).exists()) code = newCode();
      // Ghi phòng và chủ phòng trong một lần: hoặc được cả hai, hoặc không có gì
      const write = extra => {
        const batch = F.writeBatch(db);
        batch.set(room(code), { ...data, ...extra, hostUid: uid(), hostName: myName(), status: 'waiting', qids: [], startAt: null });
        batch.set(member(code), { name: myName(), done: false });
        // Phòng xếp hạng: đề (không đáp án) và đáp án nằm riêng để luật mở khóa vào lúc khác nhau
        if (sheet) for (const part of ['paper', 'key']) batch.set(F.doc(db, 'rooms', code, 'sheet', part), { json: JSON.stringify(sheet[part]) });
        return batch.commit();
      };
      // Luật Firestore bản cũ không nhận createdAt: tạo lại không có trường này để vẫn dùng được
      try { await write({ createdAt: F.serverTimestamp() }); }
      catch (e) { if (e?.code !== 'permission-denied') throw e; await write({}); }
      return code;
    },
    async joinRoom(code) {
      if (!isCode(code)) fail('room/not-found');
      const r = await F.getDoc(room(code));
      if (!r.exists()) fail('room/not-found');
      if (r.data().status === 'closed') fail('room/closed');
      if ((await F.getDoc(member(code))).exists()) return;
      if (r.data().status !== 'waiting') fail('room/started');
      try { await F.setDoc(member(code), { name: myName(), done: false }); }
      catch (e) {
        // Người bị chủ phòng mời ra thì luật từ chối
        if (e?.code === 'permission-denied' && await F.getDoc(F.doc(db, 'rooms', code, 'banned', uid())).then(s => s.exists(), () => false)) fail('room/banned');
        throw e;
      }
    },
    leaveMember: code => F.deleteDoc(member(code)),
    kick(code, who) {
      const batch = F.writeBatch(db);
      batch.set(F.doc(db, 'rooms', code, 'banned', who), { at: F.serverTimestamp() });
      batch.delete(F.doc(db, 'rooms', code, 'members', who));
      return batch.commit();
    },
    watchRoom(code, fn, onError) {
      let data = null, members = null;
      const emit = () => data && members && fn(data, members);
      const a = F.onSnapshot(room(code), s => {
        // Mất mạng thì Firestore trả về "không có" từ bộ nhớ đệm: chờ máy chủ, đừng quên phòng
        if (!s.exists()) return s.metadata?.fromCache ? undefined : fn(null, []);
        data = roomInfo(code, s.data({ serverTimestamps: 'estimate' }));
        emit();
      }, onError);
      const b = F.onSnapshot(F.collection(db, 'rooms', code, 'members'), s => {
        // Bộ nhớ đệm có thể chưa đủ người: chưa thấy mình thì chờ máy chủ, đừng tưởng bị mời ra
        if (s.metadata?.fromCache && !s.docs.some(d => d.id === uid())) return;
        members = s.docs.map(d => ({ uid: d.id, ...d.data() }));
        emit();
      }, onError);
      return () => { a(); b(); };
    },
    startRoom: (code, qids) => F.updateDoc(room(code), { status: 'running', qids, startAt: F.serverTimestamp() }),
    closeRoom: code => F.updateDoc(room(code), { status: 'closed' }),
    submitRoom: (code, data) => F.updateDoc(member(code), { ...data, done: true }),
    async publicRooms() {
      const q = F.query(F.collection(db, 'rooms'), F.where('visibility', '==', 'public'), F.where('status', '==', 'waiting'), F.limit(50));
      return (await F.getDocs(q)).docs.filter(d => isCode(d.id)).map(d => roomInfo(d.id, d.data()));
    },
    async getRoom(code) {
      const s = await F.getDoc(room(code));
      if (!s.exists()) fail('room/not-found');
      return roomInfo(code, s.data());
    },
    async getSheet(code, part) {
      const s = await F.getDoc(F.doc(db, 'rooms', code, 'sheet', part));
      if (!s.exists()) fail('room/not-found');
      return JSON.parse(s.data().json);
    },
    // Chỉ gửi câu đã chọn, giờ nộp do máy chủ ghi
    submitAnswers(code, ans) {
      const batch = F.writeBatch(db);
      batch.set(F.doc(db, 'rooms', code, 'answers', uid()), { ans, at: F.serverTimestamp() });
      batch.update(member(code), { done: true });
      return batch.commit();
    },
    async getAnswers(code) {
      const snap = await F.getDocs(F.collection(db, 'rooms', code, 'answers'));
      return snap.docs.map(d => ({ uid: d.id, ans: d.data().ans, at: d.data().at.toMillis(), draft: d.data().draft === true }));
    },
    // Bản tự lưu trong lúc làm bài. Luật cũ không nhận trường draft nên chỉ bị từ chối, không ảnh hưởng lúc nộp
    saveAnswerDraft: (code, ans) => F.setDoc(F.doc(db, 'rooms', code, 'answers', uid()), { ans, at: F.serverTimestamp(), draft: true }),
    async getMyAnswers(code) {
      const s = await F.getDoc(F.doc(db, 'rooms', code, 'answers', uid()));
      return s.exists() ? { ans: s.data().ans, draft: s.data().draft === true } : null;
    }
  };
}
