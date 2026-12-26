// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { EntryPage } from '../src/auth/EntryPage.js'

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
})

const show = (title: string, extra: { step?: string, intro?: string } = {}) => act(() => {
  root.render(<EntryPage title={title} {...extra}><button type="button">Continue</button></EntryPage>)
})
const heading = () => container.querySelector('h1')!

describe('the frame of a page outside the app', () => {
  it('reads from the brand to the step, the title, the intro and the content', () => {
    show('Connect Google', { step: 'Step 3 of 4', intro: 'It opens in a new tab.' })
    expect(container.querySelector('main')!.textContent)
      .toBe('HælanStep 3 of 4Connect GoogleIt opens in a new tab.Continue')
  })

  it('leaves no empty line for a step or an intro that is not there', () => {
    show('Sign in')
    expect(container.querySelectorAll('p')).toHaveLength(0)
  })

  it('leaves the focus alone when it opens', () => {
    show('Sign in')
    expect(document.activeElement).not.toBe(heading())
  })

  it('takes the focus to the title when another screen takes its place', () => {
    show('Create your account')
    show('Where does your data come from?')
    expect(document.activeElement).toBe(heading())
  })

  it('leaves the focus where it is while the title stays the same', () => {
    show('Connect Google')
    const button = container.querySelector('button')!
    act(() => { button.focus() })
    show('Connect Google', { step: 'Step 3 of 4' })
    expect(document.activeElement).toBe(button)
  })
})
