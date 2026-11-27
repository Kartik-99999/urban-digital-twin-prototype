import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPilotSolarTargetDate,
  easeEnvironmentTransition,
  formatIndiaLocalTime,
} from '../src/environment-cycle.js';

test('pilot daylight presets use Chennai local time on the current local calendar date', () => {
  const source = new Date('2026-11-27T10:00:00.000Z');
  const day = createPilotSolarTargetDate(source, 'day');
  const night = createPilotSolarTargetDate(source, 'night');
  assert.equal(day.toISOString(), '2026-11-27T10:30:00.000Z');
  assert.equal(night.toISOString(), '2026-11-27T15:00:00.000Z');
  assert.equal(formatIndiaLocalTime(day), '16:00');
  assert.equal(formatIndiaLocalTime(night), '20:30');
});

test('pilot daylight presets roll over the India local date at UTC day boundaries', () => {
  const source = new Date('2026-11-27T21:00:00.000Z');
  assert.equal(createPilotSolarTargetDate(source, 'day').toISOString(), '2026-11-28T10:30:00.000Z');
  assert.equal(createPilotSolarTargetDate(source, 'night').toISOString(), '2026-11-28T15:00:00.000Z');
});

test('environment transition easing clamps endpoints and stays monotone', () => {
  assert.equal(easeEnvironmentTransition(-2), 0);
  assert.equal(easeEnvironmentTransition(0), 0);
  assert.equal(easeEnvironmentTransition(0.5), 0.5);
  assert.equal(easeEnvironmentTransition(1), 1);
  assert.equal(easeEnvironmentTransition(2), 1);
  assert.ok(easeEnvironmentTransition(0.7) > easeEnvironmentTransition(0.3));
  assert.throws(() => easeEnvironmentTransition(Number.NaN), /finite/);
});

test('environment time helpers reject invalid dates and presets', () => {
  assert.throws(() => createPilotSolarTargetDate(new Date('invalid'), 'day'), /valid Date/);
  assert.throws(() => createPilotSolarTargetDate(new Date(), 'dusk'), /day or night/);
  assert.throws(() => formatIndiaLocalTime(null), /valid Date/);
});
