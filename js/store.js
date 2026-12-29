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
const fail = code => { throw Object.assign(new Error(code), { code }); };
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const newCode = () => String(Math.floor(100000 + Math.random() * 900000));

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
  const publicInfo = ({ sheet, answers, members, ...info }) => info;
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
    async isAdmin() { return true; },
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
    async getQuestions() { return ls.get('eh_questions', []); },
    async addQuestions(list) { ls.set('eh_questions', [...ls.get('eh_questions', []), ...list.map(q => ({ ...q, id: newId() }))]); },
    async updateQuestion(id, q) { ls.set('eh_questions', ls.get('eh_questions', []).map(x => x.id === id ? { ...q, id } : x)); },
    async deleteQuestion(id) { ls.set('eh_questions', ls.get('eh_questions', []).filter(x => x.id !== id)); },
    async getSecret() { return ls.get('eh_secret', []); },
    async addSecret(list) { ls.set('eh_secret', [...ls.get('eh_secret', []), ...list.map(q => ({ ...q, id: newId() }))]); },
    async updateSecret(id, q) { ls.set('eh_secret', ls.get('eh_secret', []).map(x => x.id === id ? { ...q, id } : x)); },
    async deleteSecret(id) { ls.set('eh_secret', ls.get('eh_secret', []).filter(x => x.id !== id)); },
    async createRoom(data, sheet) {
      const code = newCode(), all = rooms(), u = me();
      all[code] = { ...data, code, hostUid: u.uid, hostName: u.name, status: 'waiting', qids: [], startAt: 0, members: { [u.uid]: { name: u.name, done: false } }, sheet, answers: {} };
      ls.set('eh_rooms', all);
      return code;
    },
    async joinRoom(code) {
      const u = me();
      editRoom(code, r => {
        if (r.members[u.uid]) return;
        if (r.status !== 'waiting') fail('room/started');
        r.members[u.uid] = { name: u.name, done: false };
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
      const timer = setInterval(tick, 1000);
      setTimeout(tick, 0);
      return () => clearInterval(timer);
    },
    async startRoom(code, qids) { editRoom(code, r => Object.assign(r, { status: 'running', qids, startAt: Date.now() })); },
    async submitRoom(code, data) { const u = me(); editRoom(code, r => Object.assign(r.members[u.uid], data, { done: true })); },
    async publicRooms() { return Object.values(rooms()).filter(r => r.visibility === 'public' && r.status === 'waiting').map(publicInfo); },
    async getRoom(code) { const r = rooms()[code]; if (!r) fail('room/not-found'); return publicInfo(r); },
    async getSheet(code, part) { return roomFor(code, r => part === 'paper' ? r.status === 'running' : closed(r)).sheet[part]; },
    async submitAnswers(code, ans) {
      const u = me();
      editRoom(code, r => {
        if (!r.ranked || r.status !== 'running' || closed(r) || !r.members[u.uid] || r.answers[u.uid]) fail('permission-denied');
        r.answers[u.uid] = { ans, at: Date.now() };
        r.members[u.uid].done = true;
      });
    },
    async getAnswers(code) { return Object.entries(roomFor(code, closed).answers).map(([uid, x]) => ({ uid, ...x })); }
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
  const myName = () => toUser(auth.currentUser).name;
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
  const roomInfo = (code, d) => ({ ...d, code, startAt: d.startAt ? d.startAt.toMillis() : 0 });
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
    async getResults() {
      const snap = await F.getDocs(F.collection(db, 'users', uid(), 'results'));
      return snap.docs.map(d => JSON.parse(d.data().data)).sort((a, b) => b.ts - a.ts);
    },
    saveResult: r => F.setDoc(F.doc(db, 'users', uid(), 'results', r.id), { ts: r.ts, data: JSON.stringify(r) }),
    async getQuestions() { return list(await F.getDocs(F.collection(db, 'questions'))); },
    addQuestions: items => addAll('questions', items),
    updateQuestion: (id, q) => F.setDoc(F.doc(db, 'questions', id), q),
    deleteQuestion: id => F.deleteDoc(F.doc(db, 'questions', id)),
    // Đề kín: chỉ quản trị đọc được
    async getSecret() { return list(await F.getDocs(F.collection(db, 'secret'))); },
    addSecret: items => addAll('secret', items),
    updateSecret: (id, q) => F.setDoc(F.doc(db, 'secret', id), q),
    deleteSecret: id => F.deleteDoc(F.doc(db, 'secret', id)),
    async createRoom(data, sheet) {
      let code = newCode();
      while ((await F.getDoc(room(code))).exists()) code = newCode();
      // Ghi phòng và chủ phòng trong một lần: hoặc được cả hai, hoặc không có gì
      const batch = F.writeBatch(db);
      batch.set(room(code), { ...data, hostUid: uid(), hostName: myName(), status: 'waiting', qids: [], startAt: null });
      batch.set(member(code), { name: myName(), done: false });
      // Phòng xếp hạng: đề (không đáp án) và đáp án nằm riêng để luật mở khóa vào lúc khác nhau
      if (sheet) for (const part of ['paper', 'key']) batch.set(F.doc(db, 'rooms', code, 'sheet', part), { json: JSON.stringify(sheet[part]) });
      await batch.commit();
      return code;
    },
    async joinRoom(code) {
      const r = await F.getDoc(room(code));
      if (!r.exists()) fail('room/not-found');
      if ((await F.getDoc(member(code))).exists()) return;
      if (r.data().status !== 'waiting') fail('room/started');
      await F.setDoc(member(code), { name: myName(), done: false });
    },
    watchRoom(code, fn, onError) {
      let data = null, members = null;
      const emit = () => data && members && fn(data, members);
      const a = F.onSnapshot(room(code), s => {
        if (!s.exists()) return fn(null, []);
        data = roomInfo(code, s.data({ serverTimestamps: 'estimate' }));
        emit();
      }, onError);
      const b = F.onSnapshot(F.collection(db, 'rooms', code, 'members'), s => {
        members = s.docs.map(d => ({ uid: d.id, ...d.data() }));
        emit();
      }, onError);
      return () => { a(); b(); };
    },
    startRoom: (code, qids) => F.updateDoc(room(code), { status: 'running', qids, startAt: F.serverTimestamp() }),
    submitRoom: (code, data) => F.updateDoc(member(code), { ...data, done: true }),
    async publicRooms() {
      const q = F.query(F.collection(db, 'rooms'), F.where('visibility', '==', 'public'), F.where('status', '==', 'waiting'), F.limit(20));
      return (await F.getDocs(q)).docs.map(d => ({ ...d.data(), code: d.id }));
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
      return snap.docs.map(d => ({ uid: d.id, ans: d.data().ans, at: d.data().at.toMillis() }));
    }
  };
}
