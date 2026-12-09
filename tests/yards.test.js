import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clientKind, isDoneToday, loadClients, matchesFilter, nearestTown, normalizeClient,
  parseBackup, saveClients, shortAddress, todayKey, townFromAddress,
} from '../src/yards/data.js';

test('clientKind groups services into yard, snow, both and other', () => {
  assert.equal(clientKind(['mowing']), 'yard');
  assert.equal(clientKind(['shoveling', 'plowing']), 'snow');
  assert.equal(clientKind(['landscaping', 'shoveling']), 'both');
  assert.equal(clientKind([]), 'other');
  assert.equal(clientKind(['other']), 'other');
});

test('filters keep year-round clients in both seasons', () => {
  const both = { services: ['mowing', 'plowing'] };
  assert.ok(matchesFilter(both, 'yard'));
  assert.ok(matchesFilter(both, 'snow'));
  assert.ok(!matchesFilter({ services: ['mowing'] }, 'snow'));
  assert.ok(matchesFilter({ services: [] }, 'all'));
});

test('todayKey uses the local date and doneOn compares against it', () => {
  const d = new Date(2026, 0, 5, 23, 30);
  assert.equal(todayKey(d), '2026-01-05');
  assert.ok(isDoneToday({ doneOn: '2026-01-05' }, d));
  assert.ok(!isDoneToday({ doneOn: '2026-01-04' }, d));
});

test('nearestTown finds the closest Upper Valley town', () => {
  assert.equal(nearestTown(43.703, -72.29), 'Hanover');
  assert.equal(nearestTown(43.647, -72.42), 'Quechee');
  assert.equal(nearestTown(43.624, -72.52), 'Woodstock');
  assert.equal(nearestTown(43.64, -72.145), 'Enfield');
});

test('townFromAddress prefers the village over the town', () => {
  assert.equal(townFromAddress({ village: 'Quechee', town: 'Hartford' }, 0, 0), 'Quechee');
  assert.equal(townFromAddress({ town: 'Hanover' }, 0, 0), 'Hanover');
  assert.equal(townFromAddress({}, 43.6423, -72.2518), 'Lebanon');
});

test('shortAddress builds a compact line', () => {
  const r = { address: { house_number: '12', road: 'Main Street', town: 'Hanover', state: 'New Hampshire' } };
  assert.equal(shortAddress(r), '12 Main Street, Hanover, NH');
  assert.equal(shortAddress({ display_name: 'A, B, C, D', address: {} }), 'A, B, C');
});

test('normalizeClient rejects bad positions and unknown services', () => {
  assert.equal(normalizeClient({ lat: 'x', lng: 1 }), null);
  const c = normalizeClient({ lat: 43.7, lng: -72.29, services: ['mowing', 'hack'], name: 5 });
  assert.deepEqual(c.services, ['mowing']);
  assert.equal(c.name, '');
  assert.equal(c.town, 'Hanover');
});

test('backups round-trip through storage', () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const clients = [normalizeClient({ id: 'a', name: 'Smith', lat: 43.64, lng: -72.25, services: ['shoveling'] })];
  assert.ok(saveClients(storage, clients));
  assert.deepEqual(loadClients(storage), clients);
  assert.equal(parseBackup(JSON.stringify(clients)).length, 1);
  assert.throws(() => parseBackup('{"x":1}'));
  assert.deepEqual(loadClients({ getItem: () => 'not json' }), []);
});
