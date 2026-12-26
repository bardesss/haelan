// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { CopyField } from '../src/setup/CopyField.js'

const VALUE = 'https://a.example/one\nhttps://a.example/two'

/** `clipboard` undefined is a page over plain http, `command` what the browser makes of the old way. */
function browser({ clipboard, command }: { clipboard?: (text: string) => Promise<void>, command: () => boolean }) {
  const own = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard && { writeText: clipboard } })
  const copied: string[] = []
  const execCommand = vi.fn(() => {
    if (!command()) return false
    const event = new Event('copy', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: { setData: (_type: string, text: string) => copied.push(text) } })
    document.dispatchEvent(event)
    return true
  })
  Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand })
  onTestFinished(() => {
    if (own === undefined) delete (navigator as { clipboard?: unknown }).clipboard
    else Object.defineProperty(navigator, 'clipboard', own)
    delete (document as { execCommand?: unknown }).execCommand
  })
  return { copied, execCommand }
}

function show(lng = 'en') {
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  act(() => { root.render(<I18nProvider lng={lng}><CopyField label="Address" value={VALUE} /></I18nProvider>) })
  onTestFinished(() => { act(() => { root.unmount() }); container.remove() })
  const button = container.querySelector('button')!
  return {
    button,
    press: () => act(async () => { button.click(); await new Promise((done) => { setTimeout(done, 0) }) }),
    hint: () => container.querySelector('[role=status]')?.textContent ?? '',
  }
}

afterEach(() => { getSelection()?.removeAllRanges() })

describe('the Copy button', () => {
  it('uses the clipboard where there is one', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    const { execCommand } = browser({ clipboard: writeText, command: () => true })
    const field = show()
    await field.press()
    expect(writeText).toHaveBeenCalledWith(VALUE)
    expect(execCommand).not.toHaveBeenCalled()
    expect(field.button.textContent).toBe('Copied')
  })

  it.each([
    ['has no clipboard, as over plain http', undefined],
    ['refuses the clipboard', () => Promise.reject(new Error('denied'))],
  ])('copies the exact value when the browser %s', async (_name, clipboard) => {
    const { copied } = browser({ clipboard, command: () => true })
    const field = show()
    await field.press()
    expect(copied).toEqual([VALUE])
    expect(field.button.textContent).toBe('Copied')
    expect(field.hint()).toBe('')
    expect(String(getSelection())).toBe('')
  })

  it.each([
    ['refuses', () => false],
    ['throws', () => { throw new Error('no') }],
  ])('says so and leaves the text selected when the old way %s too', async (_name, command) => {
    const { copied } = browser({ command })
    const field = show()
    await field.press()
    expect(copied).toEqual([])
    expect(field.button.textContent).toBe('Could not copy')
    expect(field.hint()).toBe('The text is selected, so you can copy it yourself.')
    expect(String(getSelection())).toBe(VALUE)
    // Nothing is left listening: a copy by hand is the reader's own.
    document.dispatchEvent(new Event('copy'))
    expect(copied).toEqual([])
  })

  it('works again on a next press, and says it in Dutch', async () => {
    let works = false
    browser({ command: () => works })
    const field = show('nl')
    await field.press()
    expect(field.button.textContent).toBe('Kopiëren lukt niet')
    expect(field.hint()).toBe('De tekst is geselecteerd, dus je kunt hem zelf kopiëren.')
    works = true
    await field.press()
    expect(field.button.textContent).toBe('Gekopieerd')
    expect(field.hint()).toBe('')
  })
})
