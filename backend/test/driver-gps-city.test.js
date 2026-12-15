import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as served from '../src/served-cities.js';

const backend = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
import { cidadeDeForaDoEndereco } from '../src/pickup-outside.js';
const normalizeText = value => String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Cozumel centro (20.51, -86.95); Cancún queda a ~70 km, fuera del radio.
const COZUMEL = { lat: 20.51, lon: -86.95 };
const CANCUN = { lat: 21.1619, lon: -86.8515 };

function load() {
  const ctx = vm.createContext({ normalizeText, Math, Number, Object, ...served, cidadeDeForaDoEndereco });
  const slice = (from, to) => vm.runInContext(backend.slice(backend.indexOf(from), backend.indexOf(to)), ctx);
  slice('const RIDE_CITY_CENTERS', 'function driverRideCities(');
  slice('function driverRideCities(', 'function rideOperatingCity(');
  slice('function coordinateDistanceKm(', 'function inferNewRideOperatingCity(');
  slice('function inferNewRideOperatingCity(', '// Ciudad atendida mas cercana');
  slice('// Ciudad atendida mas cercana', 'function normalizedPersonName(');
  vm.runInContext('this.DRIVER_CITY_KM = DRIVER_CITY_KM;', ctx);
  return ctx;
}

test('the motoboy GPS picks Cozumel within range; far away is outside', () => {
  const ctx = load();
  assert.equal(ctx.cityForPoint({ lat: COZUMEL.lat, lon: COZUMEL.lon }), 'cozumel');
  assert.equal(ctx.cityForPoint({ lat: 20.45, lon: -86.9 }), 'cozumel');
  assert.equal(ctx.cityForPoint(CANCUN), '', 'Cancún queda fuera de los 30 km');
  assert.equal(ctx.cityForPoint({ lat: 19.5, lon: -87.0 }), '', 'demasiado lejos al sur');
  assert.equal(ctx.servedCityWithin({ lat: COZUMEL.lat, lon: COZUMEL.lon }, ctx.DRIVER_CITY_KM), 'cozumel');
  assert.equal(ctx.servedCityWithin(CANCUN, ctx.DRIVER_CITY_KM), '', 'Cancún queda fuera de los 15 km');
});

test('a motoboy receives services only from Cozumel; without GPS yet it is Cozumel', () => {
  const ctx = load();
  assert.deepEqual({ ...ctx.driverRideCities({ cidadeGps: 'cozumel' }) }, { cozumel: true });
  assert.deepEqual({ ...ctx.driverRideCities({}) }, { cozumel: true });
  assert.deepEqual({ ...ctx.driverRideCities({ cidadeGps: 'fora' }) }, { cozumel: false });
});

test('deliveries get Cozumel from the pickup point, or Cozumel for old ones', () => {
  const ctx = load();
  assert.equal(ctx.deliveryOperatingCity({ retiradaLat: COZUMEL.lat, retiradaLon: COZUMEL.lon }), 'cozumel');
  assert.equal(ctx.deliveryOperatingCity({ cidadeOperacao: 'cozumel', retiradaLat: CANCUN.lat, retiradaLon: CANCUN.lon }), 'cozumel');
  assert.equal(ctx.deliveryOperatingCity({}), 'cozumel');
});

test('rides always operate in Cozumel, whatever city was saved before', () => {
  const ctx = vm.createContext({ normalizeText: value => String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase().replace(/\s+/g, ' ') });
  vm.runInContext(backend.slice(backend.indexOf('function canonicalRideCity('), backend.indexOf('function rideCityLabel(')), ctx);
  vm.runInContext(backend.slice(backend.indexOf('function rideOperatingCity('), backend.indexOf('function coordinateDistanceKm(')), ctx);
  assert.equal(ctx.rideOperatingCity({ cidadeOperacao: 'conchal' }), 'cozumel');
  assert.equal(ctx.rideOperatingCity({ cidadeOperacao: 'araras' }), 'cozumel');
  assert.equal(ctx.rideOperatingCity({ cidadeOperacao: 'cozumel' }), 'cozumel');
  assert.equal(ctx.rideOperatingCity({}), 'cozumel');
  assert.equal(ctx.canonicalRideCity('conchal'), 'cozumel');
  assert.equal(ctx.canonicalRideCity(''), 'cozumel');
});

test('canonicalRideCity always returns cozumel and the label is Cozumel', () => {
  const ctx = load();
  assert.equal(ctx.canonicalRideCity('conchal'), 'cozumel');
  assert.equal(ctx.canonicalRideCity('aguai'), 'cozumel');
  assert.equal(ctx.rideCityLabel('conchal'), 'Cozumel');
  assert.equal(ctx.rideCityLabel('cozumel'), 'Cozumel');
  assert.equal(ctx.rideCityLabel(''), 'Cozumel');
});

test('a ride from outside the served area goes to the Cozumel motoboys when the destination is Cozumel', () => {
  const ctx = load();
  // Cancún -> Cozumel: la entrega es en Cozumel, así que va a sus motoboys.
  assert.equal(ctx.inferNewRideOperatingCity({
    origemLat: CANCUN.lat, origemLon: CANCUN.lon, origem: 'Cancún',
    destinoLat: COZUMEL.lat, destinoLon: COZUMEL.lon, destino: 'Cozumel'
  }), 'cozumel');
  // Un viaje dentro de Cozumel sigue en Cozumel.
  assert.equal(ctx.inferNewRideOperatingCity({
    origemLat: 20.5, origemLon: -86.94, origem: 'Cozumel',
    destinoLat: 20.52, destinoLon: -86.96, destino: 'Cozumel'
  }), 'cozumel');
});
