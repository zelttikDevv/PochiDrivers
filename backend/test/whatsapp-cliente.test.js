import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
const i = source.indexOf('function mxPhoneDigits(');
const j = source.indexOf("app.post('/api/rides', createRideLimiter", i);
const normalizeMxPhone = (v) => {
  let d = String(v || '').replace(/\D/g, '');
  if (d.length > 10 && d.startsWith('52')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('1')) d = d.slice(1);
  return d.slice(-10);
};
const ctx = vm.createContext({ onlyDigits: (v) => String(v || '').replace(/\D/g, ''), normalizeMxPhone });
vm.runInContext(source.slice(i, j), ctx);

test('WhatsApp del cliente (México): quita el 52 del país y el 1 inicial, y bloquea el número cortado', () => {
  assert.equal(ctx.mxPhoneDigits('+52 (998) 123-4567'), '9981234567');
  assert.equal(ctx.mxPhoneDigits('(998) 123-4567'), '9981234567');
  assert.equal(ctx.mxPhoneDigits('5219981234567'), '9981234567');
  assert.equal(ctx.mxPhoneDigits('529981234567'), '9981234567');
  assert.equal(ctx.validMxPhone('9981234567'), true);
  assert.equal(ctx.validMxPhone('998123456'), false, 'faltando un dígito');
  // Digitó con 52 y el campo cortó el final.
  assert.equal(ctx.validMxPhone(ctx.mxPhoneDigits('52998123456')), false);
  assert.equal(ctx.validMxPhone('0998123456'), true, 'diez dígitos tal cual');
  assert.equal(ctx.validMxPhone('998123'), false);
});
