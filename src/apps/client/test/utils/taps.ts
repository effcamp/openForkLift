/** What a store says of the taps from outside the app (StoreState), for a stand-in of one: which are in its copy, and that it
    is somebody's. One it has no place for is taken. */
export function takenTaps() {
  const taken = new Set<string>()
  return {
    ready: true,
    copyOwner: () => 'u1',
    isGuest: () => false,
    tapTaken: (id: string) => taken.has(id),
    takeTap: (id: string) => void taken.add(id),
    asideTap: () => true
  }
}
