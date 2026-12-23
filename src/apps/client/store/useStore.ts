// The profile store: your copy of everything the profile holds (`S`), the account, the connection, and what
// changes them. What each action does is in profile/, one file per job (docs/design/SYNC.md has the map);
// this file puts them together.
import { create } from 'zustand'
import { adoptProfile, resumeAdoption } from './profile/adoption.ts'
import {
  autoBackupNow,
  importBackup,
  importConflict,
  replaceState,
  resetDemo,
  resetEverything
} from './profile/backups.ts'
import { boot } from './profile/boot.ts'
import { createCtx } from './profile/context.ts'
import { deleteHistoryEdit, discardHistoryEdit, saveHistoryEdit, update } from './profile/edits.ts'
import { setUnit } from './profile/unit.ts'
import { dropKept, keptChanges, keptState, savedMediaHashes, takeKept } from './profile/kept.ts'
import { disconnectServer, signOut, signOutAll } from './profile/leaving.ts'
import { unsyncedChanges } from './profile/owed.ts'
import { saveNow, takeTap } from './profile/save.ts'
import { syncAll, syncNow } from './profile/exchange.ts'
import { asideTap, dropAside, setAsideList } from './profile/set-aside.ts'
import { afterConnect, connectToServer, loadConfig, refreshConfig, setGuest, setUser } from './profile/signing-in.ts'
import { firstCopy, listen } from './profile/start.ts'
import { enterTourSandbox, finishPermSteps, leaveTourSandbox } from './profile/tour.ts'
import type { StoreState } from './profile/types.ts'

export { DEF, freshState, hasData } from './profile/defaults.ts'
export { draftOf } from './profile/draft.ts'
export type * from './profile/types.ts'

export const useStore = create<StoreState>()((set, get) => {
  const ctx = createCtx(get, set)
  listen(ctx)
  return {
    ...firstCopy(ctx),
    ready: false,
    needsMobileOnboarding: false, // mobile build only: true while the phone is not paired (the connect screen)
    onboardingAgain: false, // that screen after Disconnect: no first-start permission steps after it
    // Mobile build only: the first-start permission steps (views/PermissionSteps.tsx) are due.
    // Set when that first launch's choice is made; never persisted, the steps keep their own
    // once-per-device record (lib/onboarding-perms.ts).
    permSteps: false,
    finishPermSteps: () => finishPermSteps(ctx),
    tourSandbox: false,
    enterTourSandbox: mut => enterTourSandbox(ctx, mut),
    leaveTourSandbox: () => leaveTourSandbox(ctx),
    saveNow: () => saveNow(ctx),
    update: (mut, push) => update(ctx, mut, push),
    saveHistoryEdit: () => saveHistoryEdit(ctx),
    discardHistoryEdit: () => discardHistoryEdit(ctx),
    deleteHistoryEdit: () => deleteHistoryEdit(ctx),
    setUnit: (to, opts) => setUnit(ctx, to, opts),
    resetEverything: () => resetEverything(ctx),
    importConflict: backup => importConflict(ctx, backup),
    importBackup: (backup, opts) => importBackup(ctx, backup, opts),
    replaceState: (S, push, opts) => replaceState(ctx, S, push, opts),
    autoBackupNow: () => autoBackupNow(ctx),
    isGuest: () => ctx.device.guest,
    setGuest: v => setGuest(ctx, v),
    // Public config from system.config (signup_open, password_login). null until the first successful
    // fetch — the login screen and boot both read it, so it is fetched once and cached here
    // rather than by each screen that happens to need it.
    config: null,
    loadConfig: () => loadConfig(ctx),
    refreshConfig: () => refreshConfig(ctx),
    setUser: (u, opts) => setUser(ctx, u, opts),
    // One and the same: a sync sends and reads. Two names for what is asked of it.
    pushState: () => syncAll(ctx),
    pullState: () => syncAll(ctx),
    syncNow: () => syncNow(ctx),
    unsyncedChanges: () => unsyncedChanges(ctx),
    // Moves whenever the kept copies change (kept.ts), for a screen listing them to ask again.
    keptRev: 0,
    // Moves whenever something is set aside or removed (lib/set-aside.ts), for the screen listing it.
    asideRev: 0,
    unsaved: false,
    copyOwner: () => ctx.device.owner,
    setAsideList: () => setAsideList(ctx),
    dropAside: () => dropAside(ctx),
    tapTaken: id => ctx.taken.includes(id),
    takeTap: id => takeTap(ctx, id),
    asideTap: tap => asideTap(ctx, tap),
    keptChanges: async () => keptChanges(ctx),
    keptState: async (...which) => keptState(ctx, ...which),
    takeKept: (...which) => takeKept(ctx, ...which),
    dropKept: (...which) => dropKept(ctx, ...which),
    savedMediaHashes: () => savedMediaHashes(ctx),
    adoptProfile: ask => adoptProfile(ctx, ask),
    resumeAdoption: ask => resumeAdoption(ctx, ask),
    signOut: opts => signOut(ctx, opts),
    connectToServer: (url, password, ask, opts) => connectToServer(ctx, url, password, ask, opts),
    afterConnect: (user, url, ask) => afterConnect(ctx, user, url, ask),
    disconnectServer: opts => disconnectServer(ctx, opts),
    signOutAll: opts => signOutAll(ctx, opts),
    resetDemo: () => resetDemo(ctx),
    boot: () => boot(ctx)
  }
})
