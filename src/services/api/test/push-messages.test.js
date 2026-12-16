import test from 'node:test';
import assert from 'node:assert/strict';
import { lineIndex } from '@forklift/core/nudge';
import { NUDGE_COPY } from '@forklift/core/push-copy';
import { checkinPush, cleanNext, dayReminderPush, nudgePush, restTimerPush, routineEmoji, testPush } from '../push-messages.ts';

test('writes every server-generated notification', () => {
  assert.deepEqual(restTimerPush(), { title: 'Rest over 💪', body: 'Time for your next set.', tag: 'rest-timer' });
  assert.deepEqual(testPush(), {
    title: 'ForkLift',
    body: 'Test notification ✅ This is what alerts look like.',
    tag: 'test',
  });
  assert.deepEqual(dayReminderPush({ name: 'Push Day', emoji: '💪' }), {
    title: '💪 Push Day today',
    body: "It's on your plan. Let's go 💪",
    tag: 'day-reminder',
  });
  assert.equal(dayReminderPush(null).title, 'Workout planned today');
});

// Routines stopped storing a literal emoji when the glyph picker landed: `emoji` now holds an
// icon key the app renders as an SVG. A notification has no SVG, so before this the reminder
// read "dumbbell Push today" — the key's own name, on the lock screen.
test('renders a routine glyph key as an emoji, never as its name', () => {
  assert.equal(routineEmoji('dumbbell'), '🏋️');
  assert.equal(routineEmoji('figureRun'), '🏃');
  assert.equal(routineEmoji('legs'), '🦵');
  assert.equal(
    dayReminderPush({ name: 'Back and Biceps', emoji: 'dumbbell' }).title,
    '🏋️ Back and Biceps today',
  );
});

test('leaves a literal emoji alone and falls back for anything else', () => {
  assert.equal(routineEmoji('💪'), '💪');
  assert.equal(routineEmoji('🏋️‍♀️'), '🏋️‍♀️');
  // An icon key the picker no longer offers is still ASCII, so it falls back to the default
  // rather than reaching the phone as a word.
  assert.equal(routineEmoji('trophy'), '🏋️');
  assert.equal(routineEmoji(''), '🏋️');
  assert.equal(routineEmoji(undefined), '🏋️');
});

test('the rest push names the next set when the app sent one, as one clean line', () => {
  assert.deepEqual(restTimerPush('Bench press, 80 kg × 8'), { title: 'Rest over 💪', body: 'Bench press, 80 kg × 8', tag: 'rest-timer' });
  assert.equal(restTimerPush('   ').body, restTimerPush().body);
  assert.equal(restTimerPush({ evil: true }).body, restTimerPush().body);
  assert.equal(cleanNext('Plank,\n45 s\u202e'), 'Plank, 45 s');
  assert.equal(cleanNext('x'.repeat(300)).length, 120);
});

test('the nudge: by tone, one line per date, routine name filled in', () => {
  const iso = '2026-09-07';
  const guilt = nudgePush('guilt', { name: 'Push Day' }, iso);
  assert.equal(guilt.title, 'I miss you');
  assert.equal(guilt.body, NUDGE_COPY.guilt.lines[lineIndex(iso, 4)].replace('{0}', 'Push Day'));
  assert.equal(guilt.tag, 'nudge');
  // the next day takes the next line
  assert.notEqual(nudgePush('guilt', { name: 'Push Day' }, '2026-09-08').body, guilt.body);
  for (const tone of ['friendly', 'guilt', 'drill']) {
    for (let d = 1; d <= 4; d++) assert.ok(!nudgePush(tone, { name: 'A' }, `2026-09-0${d}`).body.includes('{0}'), tone);
  }
  // an unknown tone falls back to friendly
  assert.deepEqual(nudgePush('mean', { name: 'A' }, iso), nudgePush('friendly', { name: 'A' }, iso));
  // a name with $-patterns is inserted literally
  assert.match(nudgePush('friendly', { name: '$& $1' }, '2026-09-04').body + nudgePush('friendly', { name: '$& $1' }, '2026-09-05').body, /\$& \$1/);
});

test('the check-in push says what is due', () => {
  assert.deepEqual(checkinPush('photos'), { title: 'Check-in time', body: checkinPush('photos').body, tag: 'checkin' });
  assert.equal(new Set(['photos', 'measure', 'both'].map(k => checkinPush(k).body)).size, 3);
});
