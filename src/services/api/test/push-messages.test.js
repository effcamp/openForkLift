import test from 'node:test';
import assert from 'node:assert/strict';
import { dayReminderPush, restTimerPush, routineEmoji, testPush, cleanNext } from '../push-messages.ts';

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
