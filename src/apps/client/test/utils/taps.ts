/** What a store knows of the taps that are in its copy (StoreState tapTaken, takeTap), for a stand-in of one. */
export function takenTaps() {
  const taken = new Set<string>()
  return {
    tapTaken: (id: string) => taken.has(id),
    takeTap: (id: string) => void taken.add(id)
  }
}
