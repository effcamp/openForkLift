// Server start-up hook (Next.js): runs the reminder loops in the Node server (water every five
// minutes, supplement doses every minute). Only users who turned them on and have a device.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NODE_ENV !== 'test') {
    const v = process.env.LOGIN_REQUIRED
    if (v !== undefined && v !== '' && !['1', 'true', 'yes', 'on'].includes(v.toLowerCase()))
      console.warn('LOGIN_REQUIRED=false: this server runs WITHOUT sign-in. Anyone who can reach it reads and changes the data. Keep it on your own network or VPN.')
  }
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.NODE_ENV === 'test' || process.env.REMINDERS === 'off') return
  const g = globalThis as unknown as { __onReminders?: boolean }
  if (g.__onReminders) return
  g.__onReminders = true
  const { getDb } = await import('./db')
  const { fastingTick, logReminderTick, proteinNudgeTick, supplementTick, weighInTick, waterTick, weeklyTick } = await import('./modules/push/service')
  const run = async () => {
    try {
      await waterTick(await getDb())
    } catch (e) {
      console.error('water reminders:', (e as Error).message)
    }
    try {
      await weeklyTick(await getDb())
    } catch (e) {
      console.error('weekly summary:', (e as Error).message)
    }
    try {
      await fastingTick(await getDb())
    } catch (e) {
      console.error('fasting:', (e as Error).message)
    }
    try {
      await logReminderTick(await getDb())
    } catch (e) {
      console.error('log reminder:', (e as Error).message)
    }
    try {
      await proteinNudgeTick(await getDb())
    } catch (e) {
      console.error('protein nudge:', (e as Error).message)
    }
    try {
      await weighInTick(await getDb())
    } catch (e) {
      console.error('weigh-in reminder:', (e as Error).message)
    }
  }
  // doses are due at a minute, so this one looks every minute (cheap: only opted-in users)
  const runSupp = async () => {
    try {
      await supplementTick(await getDb())
    } catch (e) {
      console.error('supplement reminders:', (e as Error).message)
    }
  }
  setTimeout(run, 30_000)
  setInterval(run, 5 * 60_000)
  setInterval(runSupp, 60_000)
}
