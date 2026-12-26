/**
 * Copies `value`, the text `shown` holds. False when the browser allows neither way, and then that
 * text is left selected, to copy by hand.
 *
 * `navigator.clipboard` exists only on https and localhost, and haelan is often opened on a plain
 * http address in the home network. `execCommand` is deprecated and still works there.
 */
export async function copyText(value: string, shown: Element): Promise<boolean> {
  const clipboard = navigator.clipboard as Clipboard | undefined
  if (clipboard !== undefined) {
    try {
      await clipboard.writeText(value)
      return true
    } catch {
      // Refused, by a permission or a policy. The other way may still be open.
    }
  }
  const selection = getSelection()
  selection?.selectAllChildren(shown)
  // The value itself, not what the selection makes of it: line breaks do not survive every layout.
  const give = (event: ClipboardEvent): void => {
    event.clipboardData?.setData('text/plain', value)
    event.preventDefault()
  }
  document.addEventListener('copy', give, { once: true })
  let done = false
  try {
    done = document.execCommand('copy')
  } catch {
    // Not allowed, or no longer there.
  }
  document.removeEventListener('copy', give)
  if (done) selection?.removeAllRanges()
  return done
}
