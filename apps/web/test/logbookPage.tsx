import { beforeEach, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Logbook } from '../src/pages/Logbook.js'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import { PHONE_MEDIA_QUERY } from '../src/ui/breakpoint.js'
import { LogbookServer, PERSON } from './logbookServer.js'
import { flush } from './flush.js'

/**
 * The Logbook page over a LogbookServer, set up and taken down around every test of the file that
 * calls this. The device's clock stands on noon of `today`, the server's day.
 */
export class LogbookPage {
  server!: LogbookServer
  container!: HTMLDivElement
  phone = false
  private root!: Root
  private client!: QueryClient

  constructor(today: string, clock: { set: (at: Date) => void, reset: () => void }) {
    const real = { showModal: HTMLDialogElement.prototype.showModal, close: HTMLDialogElement.prototype.close, matchMedia: window.matchMedia }
    let uninstall: () => void
    beforeEach(() => {
      clock.set(new Date(`${today}T10:00:00Z`))
      HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
      HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
      this.phone = false
      window.matchMedia = ((query: string) => {
        const page = this
        return { get matches() { return page.phone && query === PHONE_MEDIA_QUERY }, media: query, addEventListener: () => {}, removeEventListener: () => {} }
      }) as unknown as typeof window.matchMedia
      this.server = new LogbookServer(today)
      uninstall = this.server.install()
      this.container = document.createElement('div')
      document.body.appendChild(this.container)
      this.root = createRoot(this.container)
      this.client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } })
      this.client.setQueryData(queryKeys.session(), PERSON)
      window.history.replaceState(null, '', '/logbook')
    })
    afterEach(async () => {
      act(() => { this.root.unmount() })
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)) })
      this.container.remove()
      uninstall()
      HTMLDialogElement.prototype.showModal = real.showModal
      HTMLDialogElement.prototype.close = real.close
      window.matchMedia = real.matchMedia
      window.history.replaceState(null, '', '/')
      clock.reset()
    })
  }

  settle = (): Promise<void> => flush(this.client, () => document.body.innerHTML)

  async open(lng = 'en'): Promise<void> {
    act(() => {
      this.root.render(<I18nProvider lng={lng}><QueryClientProvider client={this.client}><Logbook /></QueryClientProvider></I18nProvider>)
    })
    await this.settle()
  }

  /** The card under this heading, or null. */
  card(heading: string): HTMLElement | null {
    return [...this.container.querySelectorAll('h2')].find((el) => el.textContent === heading)?.closest<HTMLElement>('.card') ?? null
  }
}

export const click = (el: Element): void => { act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) }) }
export const buttonIn = (within: ParentNode, text: string): HTMLButtonElement =>
  [...within.querySelectorAll('button')].find((button) => button.textContent === text)!
export const press = (el: Element, key: string): void => {
  act(() => { el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })) })
}
