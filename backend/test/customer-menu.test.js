import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { publicDriverCard, publicDriverId, sortPublicDrivers, shortName } from '../src/customer-menu.js';

const source = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
function slice(a, b) { const i = source.indexOf(a); const j = source.indexOf(b, i + 1); assert.ok(i >= 0 && j > i, a); return source.slice(i, j); }

test('the public motoboy card never carries personal data', () => {
  const card = publicDriverCard('12345678901', { nome: 'rafael aparecido de souza', telefone: '19999990000', cnh: '123', motoPlaca: 'ABC1D23', cpf: '12345678901', motoModelo: 'Honda CG 160', fotoMotoboy: 'data:image/png;base64,AA', notaSoma: 14, notaQtd: 3, cidadesAtivas: { aguai: true } }, { available: true });
  assert.deepEqual(Object.keys(card).sort(), ['avaliacoes', 'cidades', 'id', 'media', 'moto', 'nome', 'online', 'temFoto']);
  assert.equal(card.nome, 'Rafael S.');
  assert.equal(card.media, 4.7);
  assert.equal(card.online, true);
  assert.deepEqual([...card.cidades], ['conchal', 'aguai']);
  assert.ok(!JSON.stringify(card).includes('12345678901'));
  assert.equal(card.id, publicDriverId('12345678901'));
  assert.equal(shortName(''), 'Motoboy');
  const sorted = sortPublicDrivers([{ nome: 'B', online: false, media: 5, avaliacoes: 9 }, { nome: 'A', online: true, media: 4, avaliacoes: 1 }, { nome: 'C', online: false, media: 5, avaliacoes: 20 }]);
  assert.deepEqual(sorted.map((d) => d.nome), ['A', 'C', 'B']);
});

test('the motoboy list needs an account and shows only who is available now', async () => {
  const nodeCrypto = await import('node:crypto');
  const h = (v) => nodeCrypto.createHash('sha256').update(String(v)).digest('hex');
  const drivers = [
    { id: '11111111111', data: { nome: 'Rafael Souza', status: 'ativo', fotoMotoboy: 'data:image/png;base64,iVBORw0KGgo=', motoModelo: 'CG 160' } },
    { id: '22222222222', data: { nome: 'Eder Lacerda', status: 'ativo', fotoMotoboy: '', motoModelo: 'Biz' } }
  ];
  const routes = {};
  const ctx = vm.createContext({ Date, Number, String, Map, Buffer, console, crypto: nodeCrypto.default,
    db: { collection: () => ({ where: () => ({ get: async () => ({ docs: drivers.map((d) => ({ id: d.id, data: () => d.data })) }), limit: () => ({ get: async () => ({ docs: drivers.map((d) => ({ id: d.id, data: () => d.data })) }) }) }) }) },
    liveJobs: { listening: () => false },
    validDriverPhoto: (v) => (String(v || '').startsWith('data:image/') ? v : ''), publicDriverId, publicDriverCard, sortPublicDrivers,
    hashSecret: h, safeEqual: (a, b) => a === b, mapLimiter: 0,
    driverAvailability: { state: (cpf) => ({ available: cpf === '11111111111' }) },
    findCustomerSession: async (t) => (t === 'ok' ? { customer: { completo: true } } : null), customerProfileComplete: (c) => !!c.completo,
    app: { get: (p, ...fns) => { routes[p] = fns.at(-1); } } });
  vm.runInContext(slice('async function activeDriverDocs(', 'instrumentFirestore(admin.firestore'), ctx);
  vm.runInContext(slice('// ---------- Menu do cliente: Motoristas ----------', '// ---------- Meus cartoes (cartao salvo, cobrado na conta MotoJa) ----------'), ctx);
  const call = async (path, { token = '', params = {}, query = {} } = {}) => {
    const out = { status: 200 }; let failure;
    const res = { set() { return res; }, type() { return res; }, status(c) { out.status = c; return res; }, json(d) { out.data = d; return res; }, send(d) { out.body = d; return res; }, end() { return res; } };
    await routes[path]({ params, query, header: (n) => (n === 'authorization' && token ? `Bearer ${token}` : '') }, res, (e) => { failure = e; });
    if (failure) throw failure;
    return out;
  };
  assert.equal((await call('/api/drivers/public')).status, 401);
  const out = await call('/api/drivers/public', { token: 'ok' });
  assert.equal(out.data.motoboys.length, 1);
  assert.equal(out.data.motoboys[0].nome, 'Rafael S.');
  const url = new URL(out.data.motoboys[0].foto, 'https://x');
  const id = url.pathname.split('/')[4];
  const photo = await call('/api/drivers/public/:id/photo', { params: { id }, query: Object.fromEntries(url.searchParams) });
  assert.equal(photo.status, 200);
  assert.ok(Buffer.isBuffer(photo.body));
  const forged = await call('/api/drivers/public/:id/photo', { params: { id }, query: { e: url.searchParams.get('e'), s: 'x' } });
  assert.equal(forged.status, 403);
});
