// node --test scripts/
import assert from 'node:assert/strict'
import test from 'node:test'
import { alarmsOf, findWords, notificationsOf, onScreen } from '../e2e/phone-dumps.mjs'

const PKG = 'io.github.effcamp.forklift.test'

void test('what is on the screen, and which of it a tap goes to', () => {
  const xml = `<hierarchy rotation="0"><node index="0" text="" content-desc="" bounds="[0,0][1080,2400]">
    <node text="Tap Mark as taken when done" content-desc="" bounds="[0,100][100,200]" />
    <node text="Mark as taken" resource-id="android:id/action0" content-desc="Mark as taken" bounds="[200,787][494,913]" />
    <node text="" content-desc="Wi&#45;Fi &amp; more" bounds="[10,10][20,30]" />
    <node text="Off the screen" content-desc="" bounds="[0,0][0,0]" /></node></hierarchy>`
  const nodes = onScreen(xml)
  assert.deepEqual(nodes.map((n) => n.text || n.desc), ['Tap Mark as taken when done', 'Mark as taken', 'Wi-Fi & more'])
  assert.deepEqual(findWords(nodes, 'mark as taken'), { text: 'Mark as taken', desc: 'Mark as taken', x: 347, y: 850 })
  assert.equal(findWords(nodes, 'when done')?.y, 150)
  assert.equal(findWords(nodes, 'Snooze'), null)
})

void test('only the app\'s own notifications, and none that are gone', () => {
  const record = (pkg, title, action) => `    NotificationRecord(0x0c77137c: pkg=${pkg} user=UserHandle{0} id=1 tag=null importance=4 key=0|${pkg}|1: Notification(channel=food-reminders shortcut=null actions=1))
      notification=
            tickerText=null
            actions={
                [0] "${action}" -> PendingIntent{ee3ac5a: PendingIntentRecord{1b89f6d ${pkg} broadcastIntent}}
              }
            extras={
                android.title=String (${title})
                android.reduced.images=Boolean (true)
                android.text=String (Due at 04:38)
            }
`
  const dump = `Current Notification Manager state:\n  Notification List:\n${record('android', 'Serial console', 'Off')}${record(PKG, 'Time for Magnesium (2 capsules)', 'Mark as taken')}${record(PKG, '', '').replace('Due at 04:38', '')}  \n  mArchive=Archive (1 notifications)\n${record(PKG, 'Yesterday', 'x')}`
  assert.deepEqual(notificationsOf(dump, PKG), [
    { title: 'Time for Magnesium (2 capsules)', text: 'Due at 04:38', channel: 'food-reminders', buttons: ['Mark as taken'] }
  ])
  assert.deepEqual(notificationsOf('  Notification List:\n', PKG), [])
})

void test('the app\'s alarms, soonest first', () => {
  const alarm = (id, pkg, tag, at, window) => `    RTC_WAKEUP #9: Alarm{${id} type 0 origWhen 1797842280000 whenElapsed 176585 ${pkg}}
      tag=*walarm*:${tag}
      type=RTC_WAKEUP origWhen=${at}.000 window=${window} exactAllowReason=permission repeatInterval=0 count=0 flags=0x5
`
  const dump = alarm('a1', PKG, 'late', '2026-12-22 08:00:00', '+10m0s0ms') + alarm('b2', 'com.other', 'x', '2026-12-21 01:00:00', '0')
    + alarm('c3', PKG, 'io.github.effcamp.forklift.food.ALARM', '2026-12-21 04:38:00', '0')
  assert.deepEqual(alarmsOf(dump, PKG), [
    { tag: 'io.github.effcamp.forklift.food.ALARM', at: '2026-12-21 04:38:00', exact: true },
    { tag: 'late', at: '2026-12-22 08:00:00', exact: false }
  ])
})
