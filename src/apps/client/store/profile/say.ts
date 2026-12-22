/** A toast from the store. The UI store is loaded when there is something to say, so the two do not import each other. */
export function say(message: string | (() => string), opts?: { ms?: number }) {
  import('../useUI.ts')
    .then(({ useUI }) => {
      const { toast } = useUI.getState()
      const text = typeof message === 'string' ? message : message()
      return opts ? toast(text, opts) : toast(text)
    })
    .catch(() => {})
}
