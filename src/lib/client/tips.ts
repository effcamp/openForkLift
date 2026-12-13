// One tip at a time: every mounted <Tip> joins a queue in mount order and only the first one that
// was not closed yet shows. Closing it lets the next one in, so a new screen never stacks banners.

export class TipQueue {
  private mounted: string[] = []
  private subs = new Set<() => void>()
  constructor(private done: (id: string) => boolean) {}

  subscribe(cb: () => void) {
    this.subs.add(cb)
    return () => {
      this.subs.delete(cb)
    }
  }
  notify() {
    this.subs.forEach((f) => f())
  }
  mount(id: string) {
    if (!this.mounted.includes(id)) this.mounted.push(id)
    this.notify()
    return () => {
      this.mounted = this.mounted.filter((m) => m !== id)
      this.notify()
    }
  }
  /** The tip that may show right now, or null. */
  active(): string | null {
    return this.mounted.find((id) => !this.done(id)) ?? null
  }
}
