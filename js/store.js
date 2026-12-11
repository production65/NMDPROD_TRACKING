// Storage layer. Cloud mode = Firebase Firestore (shared by everyone, live updates).
// Local mode = localStorage (single browser) - used until Firebase is configured.
import config from './firebase-config.js';

const FB = 'https://www.gstatic.com/firebasejs/10.14.1';
const LS_CUR = 'nmd-dpr:current';
const LS_HIST = 'nmd-dpr:history';

const pack = (data, sourceFile) => ({
  payload: JSON.stringify(data),
  sourceFile: sourceFile || data.meta?.sourceFile || '',
  month: data.meta?.month || '',
  rowCount: data.cats?.length || 0,
});

export async function createStore() {
  if (config.enabled && !String(config.firebase.apiKey).startsWith('PASTE')) {
    try { return await cloudStore(); }
    catch (e) { console.error('Firebase init failed, falling back to local mode', e); return localStore(String(e.message || e)); }
  }
  return localStore();
}

async function cloudStore() {
  const [{ initializeApp }, fs] = await Promise.all([
    import(`${FB}/firebase-app.js`),
    import(`${FB}/firebase-firestore.js`),
  ]);
  const app = initializeApp(config.firebase);
  const db = fs.getFirestore(app);
  const cur = fs.doc(db, 'dpr', 'current');
  const hist = fs.collection(db, 'dpr_history');
  const toRec = (snap) => {
    const x = snap.data();
    return {
      id: snap.id, data: JSON.parse(x.payload), sourceFile: x.sourceFile, month: x.month,
      rowCount: x.rowCount, updatedAt: x.updatedAt?.toDate?.() || null,
    };
  };
  return {
    mode: 'cloud',
    subscribe(cb, onError) {
      return fs.onSnapshot(cur, (s) => cb(s.exists() ? toRec(s) : null), (e) => onError?.(e));
    },
    async save(data, sourceFile) {
      const body = { ...pack(data, sourceFile), updatedAt: fs.serverTimestamp() };
      await fs.addDoc(hist, body);          // keep a copy for restore
      await fs.setDoc(cur, body);           // what everyone sees
    },
    async history() {
      const q = fs.query(hist, fs.orderBy('updatedAt', 'desc'), fs.limit(10));
      return (await fs.getDocs(q)).docs.map(toRec);
    },
    async restore(rec) {
      await fs.setDoc(cur, { ...pack(rec.data, rec.sourceFile), updatedAt: fs.serverTimestamp() });
    },
  };
}

function localStore(reason) {
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const subs = new Set();
  const current = () => {
    const x = read(LS_CUR, null);
    return x ? { ...x, data: JSON.parse(x.payload), updatedAt: new Date(x.updatedAt) } : null;
  };
  const emit = () => subs.forEach((cb) => cb(current()));
  return {
    mode: 'local', reason,
    subscribe(cb) { subs.add(cb); cb(current()); return () => subs.delete(cb); },
    async save(data, sourceFile) {
      const rec = { ...pack(data, sourceFile), updatedAt: new Date().toISOString(), id: String(Date.now()) };
      const h = [rec, ...read(LS_HIST, [])].slice(0, 5);
      localStorage.setItem(LS_HIST, JSON.stringify(h));
      localStorage.setItem(LS_CUR, JSON.stringify(rec));
      emit();
    },
    async history() {
      return read(LS_HIST, []).map((x) => ({ ...x, data: JSON.parse(x.payload), updatedAt: new Date(x.updatedAt) }));
    },
    async restore(rec) {
      localStorage.setItem(LS_CUR, JSON.stringify({ ...pack(rec.data, rec.sourceFile), updatedAt: new Date().toISOString() }));
      emit();
    },
  };
}
