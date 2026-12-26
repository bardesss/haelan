// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act, useState } from 'react'
import type { ReactNode } from 'react'
import { I18nProvider } from '../src/i18n/index.js'
import { RowActions, RowForm, SettingRow, SettingRows, failedRead } from '../src/components/SettingRow.js'
import { navigate } from '../src/router.js'

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
})

const show = (rows: ReactNode): void => {
  act(() => { root.render(<I18nProvider lng="en"><SettingRows>{rows}</SettingRows></I18nProvider>) })
}
const head = (): HTMLElement => container.querySelector('.setting-row-head')!
const value = (): string => container.querySelector('.setting-row-value')!.textContent!
const body = (): HTMLElement => container.querySelector('.setting-row-body')!
const button = (name: string): HTMLButtonElement => [...container.querySelectorAll('button')].find((b) => b.textContent === name)!
const press = (element: Element): void => { act(() => { (element as HTMLElement).click() }) }
const type = (text: string): void => {
  const input = container.querySelector('input')!
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
  act(() => { input.dispatchEvent(new Event('input', { bubbles: true })) })
}
const settle = (): Promise<void> => act(async () => { await Promise.resolve() })

/** A row as a page builds one: what is typed lives in the form, what is stored outside it. */
function Address({ save, forget }: { save: (text: string) => string | undefined, forget?: boolean }) {
  const [stored, setStored] = useState('old')
  return (
    <SettingRow name="Address" value={stored} forget={forget}>
      {() => <AddressForm stored={stored} save={(text) => {
        const refusal = save(text)
        if (refusal === undefined) setStored(text)
        return refusal
      }} />}
    </SettingRow>
  )
}
function AddressForm({ stored, save }: { stored: string, save: (text: string) => string | undefined }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [answer, setAnswer] = useState<{ refusal?: string } | null>(null)
  return (
    <RowForm changed={draft !== null && draft !== stored} saving={false} saved={answer !== null && answer.refusal === undefined}
      refusal={answer?.refusal} onCancel={() => { setDraft(null); setAnswer(null) }}
      onSave={() => {
        const refusal = save(draft!)
        setAnswer({ refusal })
        if (refusal === undefined) setDraft(null)
      }}>
      <input value={draft ?? stored} onChange={(event) => setDraft(event.currentTarget.value)} />
    </RowForm>
  )
}

describe('a settings row', () => {
  it('that opens is a button in a heading, named by its name and value, with the focus staying on it', () => {
    show(<SettingRow name="Address" value="https://haelan.example.com">{() => 'inside'}</SettingRow>)
    const row = head()
    expect(row.tagName).toBe('BUTTON')
    expect(row.parentElement!.tagName).toBe('H3')
    expect(row.getAttribute('aria-labelledby')!.split(' ').map((id) => document.getElementById(id)!.textContent))
      .toEqual(['Address', 'https://haelan.example.com'])
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect(document.getElementById(row.getAttribute('aria-controls')!)).toBe(body())
    expect(body().hidden).toBe(true)
    expect(body().textContent).toBe('')

    row.focus()
    press(row)
    expect(row.getAttribute('aria-expanded')).toBe('true')
    expect(body().hidden).toBe(false)
    expect(body().textContent).toBe('inside')
    expect(document.activeElement).toBe(row)
    press(row)
    expect(body().hidden).toBe(true)
  })

  it('that goes to its own page is a link', () => {
    show(<SettingRow name="Corrections" value="4" to="/settings/corrections" />)
    expect(head().tagName).toBe('A')
    expect(head().getAttribute('href')).toBe('/settings/corrections')
  })

  it('with a checkbox hands on the new choice and shows a refusal', () => {
    const onChange = vi.fn()
    show(<SettingRow name="Log button" value="Off" check={{ checked: false, onChange, refusal: 'no' }} />)
    press(container.querySelector('input')!)
    expect(onChange).toHaveBeenCalledWith(true)
    expect(container.querySelector('[role=alert]')!.textContent).toBe('no')
  })

  it('that only tells something has nothing to press', () => {
    show(<SettingRow name="History" value="Complete for everyone" />)
    expect(container.querySelector('button, a, input')).toBeNull()
  })

  it('keeps the place of a value that has not arrived, and what is inside waits for it', () => {
    const inside = vi.fn(() => 'inside')
    show(<SettingRow name="Address" value={undefined}>{inside}</SettingRow>)
    expect(value()).toBe('\u00a0')
    press(head())
    expect(inside).not.toHaveBeenCalled()
    expect(body().textContent).toBe('Loading')
  })

  it('says in red that its read failed, with Try again inside', () => {
    const refetch = vi.fn()
    const failed = failedRead({ data: undefined, isError: true, error: new Error('x'), refetch })
    show(<SettingRow name="Address" value={undefined} failed={failed}>{() => 'inside'}</SettingRow>)
    expect(value()).toBe('Could not load')
    expect(container.querySelector('.setting-row-value')!.getAttribute('data-tone')).toBe('problem')
    press(head())
    press(button('Try again'))
    expect(refetch).toHaveBeenCalledOnce()
    show(<SettingRow name="Address" value="new">{() => 'inside'}</SettingRow>)
    expect(body().textContent).toBe('inside')
    expect(document.activeElement).toBe(head())
  })

  it('still counts as read when only a later refresh failed', () => {
    expect(failedRead({ data: {}, isError: true, error: new Error('x'), refetch: vi.fn() })).toBeUndefined()
  })

  it('opens by itself with startOpen, also when that comes later, and stays closed once closed', () => {
    const row = (startOpen: boolean): ReactNode => <SettingRow name="History" value="x" startOpen={startOpen}>{() => 'inside'}</SettingRow>
    show(row(false))
    expect(body().hidden).toBe(true)
    show(row(true))
    expect(body().hidden).toBe(false)
    press(head())
    show(row(true))
    expect(body().hidden).toBe(true)
  })
})

describe('the form in a row', () => {
  it('has Save off until something changed, then says Saved. with the focus still on Save', () => {
    const save = vi.fn(() => undefined)
    show(<Address save={save} />)
    press(head())
    expect(button('Save').getAttribute('aria-disabled')).toBe('true')
    press(button('Save'))
    expect(save).not.toHaveBeenCalled()

    type('new')
    expect(button('Save').getAttribute('aria-disabled')).toBeNull()
    button('Save').focus()
    press(button('Save'))
    expect(save).toHaveBeenCalledWith('new')
    expect(container.querySelector('[role=status]')!.textContent).toBe('Saved.')
    expect(value()).toBe('new')
    expect(body().hidden).toBe(false)
    expect(document.activeElement).toBe(button('Save'))
    type('newer')
    expect(container.querySelector('[role=status]')!.textContent).toBe('')
  })

  it('says Not saved after closing, and still has what was typed', () => {
    show(<Address save={() => undefined} />)
    press(head())
    type('new')
    expect(value()).toBe('old')
    press(head())
    expect(value()).toBe('Not saved')
    press(head())
    expect(value()).toBe('old')
    expect(container.querySelector('input')!.value).toBe('new')
  })

  it('throws away what was typed on Cancel, closes, and puts the focus on the row', () => {
    show(<Address save={() => undefined} />)
    press(head())
    type('new')
    press(button('Cancel'))
    expect(body().hidden).toBe(true)
    expect(value()).toBe('old')
    expect(document.activeElement).toBe(head())
    press(head())
    expect(container.querySelector('input')!.value).toBe('old')
  })

  it('shows a refusal and keeps what was typed', () => {
    show(<Address save={() => 'the reason'} />)
    press(head())
    type('new')
    press(button('Save'))
    expect(container.querySelector('[role=alert]')!.textContent).toBe('the reason')
    expect(container.querySelector('input')!.value).toBe('new')
  })

  it('has forgotten what was typed after closing a row with forget', () => {
    show(<Address save={() => undefined} forget />)
    press(head())
    type('secret')
    press(head())
    expect(value()).toBe('old')
    expect(container.querySelector('input')).toBeNull()
    press(head())
    expect(container.querySelector('input')!.value).toBe('old')
  })
})

describe('the buttons in a row', () => {
  const rows = (run: () => Promise<unknown>): ReactNode => (
    <SettingRow name="Robin" value="x">
      {() => <RowActions actions={[
        { label: 'Reset password', run: () => {} },
        { label: 'Suspend', run, ask: { title: 'Suspend Robin?', detail: 'What it does.', confirm: 'Suspend Robin' } },
      ]} />}
    </SettingRow>
  )

  it('ask first, with the focus on Cancel, and send nothing before the second press', async () => {
    const run = vi.fn(() => Promise.resolve())
    show(rows(run))
    press(head())
    press(button('Suspend'))
    expect(run).not.toHaveBeenCalled()
    expect(body().textContent).toContain('Suspend Robin? What it does.')
    expect(button('Reset password')).toBeUndefined()
    expect(document.activeElement).toBe(button('Cancel'))

    press(button('Cancel'))
    expect(run).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(button('Suspend'))

    press(button('Suspend'))
    press(button('Suspend Robin'))
    press(button('Suspend Robin'))
    expect(run).toHaveBeenCalledOnce()
    await settle()
    expect(button('Suspend Robin')).toBeUndefined()
    expect(document.activeElement).toBe(head())
  })

  it('name the second press in full too, unless it says more than the first by itself', () => {
    const ask = { title: 'Sure?', detail: 'What it does.' }
    show(<RowActions actions={[
      { label: 'Withdraw', fullLabel: 'Withdraw: Robin', run: () => {}, ask: { ...ask, confirm: 'Withdraw' } },
      { label: 'Suspend', fullLabel: 'Suspend: Robin', run: () => {}, ask: { ...ask, confirm: 'Suspend Robin' } },
    ]} />)
    press(button('Withdraw'))
    expect(button('Withdraw')!.getAttribute('aria-label')).toBe('Withdraw: Robin')
    press(button('Cancel'))
    press(button('Suspend'))
    expect(button('Suspend Robin')!.getAttribute('aria-label')).toBeNull()
  })

  it('show why it was refused and keep the question', async () => {
    show(rows(() => Promise.reject(new Error('admin only'))))
    press(head())
    press(button('Suspend'))
    press(button('Suspend Robin'))
    await settle()
    expect(container.querySelector('[role=alert]')!.textContent).toBe('That did not work: admin only')
    expect(button('Suspend Robin')).toBeDefined()
  })

  // The same person, suspended or removed by somebody else while this row was open.
  describe('when what can be done changes meanwhile', () => {
    const now = (state: 'active' | 'disabled', suspend: () => Promise<unknown>): ReactNode => (
      <SettingRow name="Robin" value={state}>
        {() => <RowActions actions={state === 'active'
          ? [{ label: 'Suspend', run: suspend, ask: { title: 'Suspend Robin?', detail: 'What it does.', confirm: 'Suspend Robin' } }]
          : [{ label: 'Restore', run: () => {} }]} />}
      </SettingRow>
    )

    it('still show why the one under way was refused', async () => {
      let refuse!: (reason: Error) => void
      const run = () => new Promise((_done, no) => { refuse = no })
      show(now('active', run))
      press(head())
      press(button('Suspend'))
      press(button('Suspend Robin'))
      show(now('disabled', run))
      expect(button('Suspend Robin')).toBeUndefined()
      refuse(new Error('admin only'))
      await settle()
      expect(container.querySelector('[role=alert]')!.textContent).toBe('That did not work: admin only')
      expect(button('Restore')!.getAttribute('aria-disabled')).toBeNull()
    })

    it('drop the question, also when it changes back', () => {
      const run = vi.fn(() => Promise.resolve())
      show(now('active', run))
      press(head())
      press(button('Suspend'))
      show(now('disabled', run))
      expect(body().textContent).not.toContain('Suspend Robin?')
      show(now('active', run))
      expect(body().textContent).not.toContain('Suspend Robin?')
      expect(run).not.toHaveBeenCalled()
    })
  })
})

describe('arriving at a row', () => {
  const arrivals = (): string[] => {
    const seen: string[] = []
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) { seen.push(this.id) })
    return seen
  }
  const rows = (address: string | undefined): ReactNode => (
    <>
      <SettingRow id="address" name="Address" value={address}>{() => 'inside'}</SettingRow>
      <SettingRow id="backups" name="Backups" value="x">{() => 'inside'}</SettingRow>
    </>
  )

  it('opens it, and brings it into view once its value is there, one time', () => {
    window.history.replaceState(null, '', '/settings#address')
    const seen = arrivals()
    show(rows(undefined))
    expect(body().hidden).toBe(false)
    expect(seen).toEqual([])
    show(rows('a'))
    expect(seen).toEqual(['address'])
    show(rows('b'))
    expect(seen).toEqual(['address'])
  })

  it('answers a link pressed while already there, also the same one again', () => {
    const seen = arrivals()
    show(rows('a'))
    act(() => { navigate('/settings#address') })
    expect(seen).toEqual(['address'])
    press(head())
    act(() => { navigate('/settings#address') })
    expect(seen).toEqual(['address', 'address'])
    expect(body().hidden).toBe(false)
  })
})
