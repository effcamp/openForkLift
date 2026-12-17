/** The muscle picked on the map or on a row, and the tap that picks it or lets it go. */
export interface MusclePick {
  sel: string | null
  toggleSel: (m: string) => void
}
