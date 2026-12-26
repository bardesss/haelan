// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import { McpTokens } from '../src/pages/settings/McpTokens.js'
import { mcpCallsKey, mcpTokensKey } from '../src/data/useMcpTokens.js'
import type { McpCallRow, McpTokenRow } from '../src/data/useMcpTokens.js'
import { flush } from './flush.js'

let container: HTMLDivElement | null = null
let root: Root | null = null
const realFetch = globalThis.fetch

const NOW = 1_770_000_000_000

beforeEach(() => {
  // TOKEN.expiresAtMs is 90 days out from NOW, and McpTokens.tsx computes naturallyExpired off
  // real Date.now(). Left unmocked, every row this suite mounts is expired the moment NOW falls
  // behind the actual clock - which it has, silently, since the day this suite was written - and
  // the live-token branch (the Revoke button, useRevokeMcpToken) goes untested with every
  // assertion about it still green.
  vi.setSystemTime(NOW)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => { root?.unmount() })
  container?.remove()
  container = null
  root = null
  globalThis.fetch = realFetch
  vi.useRealTimers()
})

const TOKEN: McpTokenRow = {
  id: 't1', label: 'the laptop', createdAtMs: NOW, expiresAtMs: NOW + 90 * 86_400_000,
  lastUsedAtMs: null, revokedAtMs: null, revokedReason: null,
}

const SESSION: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: false,
  timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480,
  sleepUseBaseline: true,
  quickLogEnabled: true,
  connected: true, credentialsUnreadable: false,
  baseUrl: 'https://haelan.example.com',
}

/**
 * All three queries seeded, so nothing this component renders depends on a request. The mint and
 * revoke paths are the only places a test drives fetch, and they stub it per case - a stub that
 * also has to answer the session refetch those mutations do not invalidate would be an unrelated
 * hazard for those tests to carry.
 */
function mount(tokens: McpTokenRow[], calls: McpCallRow[] = [], session: Session = SESSION): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(mcpTokensKey(session.personId), { tokens })
  client.setQueryData(mcpCallsKey(session.personId), { calls })
  client.setQueryData(queryKeys.session(), session)
  act(() => {
    root?.render(
      <QueryClientProvider client={client}>
        <I18nProvider lng="en"><McpTokens /></I18nProvider>
      </QueryClientProvider>,
    )
  })
  return client
}

const text = (): string => container!.textContent ?? ''
const buttonSaying = (label: string): HTMLButtonElement | undefined =>
  [...container!.querySelectorAll('button')].find((b) => b.textContent === label)
const press = (label: string): void => { act(() => { buttonSaying(label)!.click() }) }

// Same device control-row.test.tsx's and annotate-panel.test.tsx's own copies of this helper use:
// assigning .value directly goes through React's own tracked setter and leaves onChange never
// firing, pass or fail, no matter what the handler does. The native prototype setter bypasses
// that tracking the way a real keystroke would.
function type(input: HTMLInputElement, value: string): void {
  const nativeValueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
  nativeValueSetter.call(input, value)
  act(() => { input.dispatchEvent(new Event('input', { bubbles: true })) })
}

describe('the tokens on /settings/ai', () => {
  it('does not show the previous person\'s tokens to the person now signed in', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
    client.setQueryData(queryKeys.session(), SESSION)
    client.setQueryData(mcpTokensKey('p2'), { tokens: [{ ...TOKEN, id: 't2', label: 'their phone' }] })
    globalThis.fetch = (async (input: RequestInfo | URL) => new Response(JSON.stringify(
      String(input).endsWith('/mcp-tokens') ? { tokens: [TOKEN] } : { calls: [] },
    ), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch
    act(() => {
      root?.render(
        <QueryClientProvider client={client}>
          <I18nProvider lng="en"><McpTokens /></I18nProvider>
        </QueryClientProvider>,
      )
    })
    await flush(client, () => container!.innerHTML)
    expect(text()).toContain('the laptop')
    expect(text()).not.toContain('their phone')
  })

  it('says the surface is invisible until a token exists', () => {
    mount([])
    expect(text()).toContain('answers as though it were not there at all')
  })

  it('offers exactly the three lives the server accepts, defaulting to ninety days', () => {
    mount([])
    expect(container!.querySelector('form')).toBeNull()
    press('Create token')
    const select = container!.querySelector('select')!
    expect([...select.options].map((o) => o.value)).toEqual(['30', '90', '365'])
    expect(select.value).toBe('90')
  })

  it('shows the secret once, and it is gone for good once dismissed', async () => {
    const secret = 'hmcp_a-secret-that-must-appear-exactly-once'
    // Minting invalidates mcpTokensKey, which refetches the token list from this same stub while
    // the panel is still mounted: a mock that answered every method identically would hand that
    // refetch the mint response's shape instead, which is exactly the kind of harness bug this
    // component cannot be blamed for.
    globalThis.fetch = vi.fn(async (_input, init) => {
      if (init?.method === 'POST') {
        return new Response(
          JSON.stringify({ token: TOKEN, secret }), { status: 201, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response(
        JSON.stringify({ tokens: [TOKEN] }), { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }) as unknown as typeof globalThis.fetch

    const client = mount([])
    press('Create token')
    const input = container!.querySelector('input')!
    await act(async () => { type(input, 'the laptop') })
    // A plain, synchronous act() here: it flushes only the click's own re-render and leaves the
    // mutation's fetch promise untouched, so flush() below is guaranteed to find it still in
    // flight rather than racing an unpredictable partial drain of that promise chain (the same
    // race that made the sibling test flake - see mcp-tokens-card.test.tsx's mint-failure case).
    act(() => {
      container!.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await flush(client, () => container!.innerHTML)
    expect(text()).toContain(secret)

    // It takes the button's place, so a second token cannot push the first away before it was copied.
    expect(buttonSaying('Create token')).toBeUndefined()

    await act(async () => { buttonSaying('I have copied it')!.click() })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    // Gone from the DOM, and from both of the client's caches.
    expect(JSON.stringify(client.getMutationCache().getAll().map((m) => m.state))).not.toContain(secret)
    expect(JSON.stringify(client.getQueryCache().getAll().map((q) => q.state))).not.toContain(secret)
    expect(text()).not.toContain(secret)
    expect(JSON.stringify(container!.innerHTML)).not.toContain(secret)
  })

  it('shows the full endpoint to point an agent at, built from the session own address', async () => {
    const secret = 'hmcp_another-secret'
    globalThis.fetch = vi.fn(async (_input, init) => {
      if (init?.method === 'POST') {
        return new Response(
          JSON.stringify({ token: TOKEN, secret }), { status: 201, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response(
        JSON.stringify({ tokens: [TOKEN] }), { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }) as unknown as typeof globalThis.fetch

    const client = mount([])
    press('Create token')
    const input = container!.querySelector('input')!
    await act(async () => { type(input, 'the laptop') })
    act(() => {
      container!.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await flush(client, () => container!.innerHTML)

    // The exact string a client config needs, not merely "mcp" appearing somewhere on the page -
    // SESSION.baseUrl has no trailing slash, so a naive concatenation bug (a doubled or missing
    // slash) would still contain "mcp" and pass a substring check.
    const code = [...container!.querySelectorAll('code')].map((el) => el.textContent)
    expect(code).toContain(`${SESSION.baseUrl}/mcp`)
  })

  it('shows a revoked token as revoked, with no revoke button', () => {
    mount([{ ...TOKEN, revokedAtMs: NOW + 1000 }])
    expect(text()).toContain('None of your tokens work any more')
    expect(text()).not.toContain('the laptop')
    press('Show ended tokens')
    expect(text()).toContain('the laptop')
    expect(text()).toContain('Revoked')
    expect(buttonSaying('Revoke')).toBeUndefined()
  })

  // A password change revokes every token on the account on its owner's behalf, and a date alone
  // left them no way to tell that was why their agent stopped. The whole span, not a substring:
  // "Revoked" alone would pass while the reason went missing.
  it.each([
    // The date itself has commas in English ("Feb 2, 2026, 3:00 AM"), so the plain case is pinned
    // by what it must not say rather than by the absence of a comma.
    ['manual', /^Revoked (?!.*password).+$/],
    [null, /^Revoked (?!.*password).+$/],
    ['password_changed', /^Revoked .+, when your password was changed$/],
    ['password_reset', /^Revoked .+, when your password was reset$/],
  ] as const)('says why a token was revoked: %s', (reason, expected) => {
    mount([{ ...TOKEN, revokedAtMs: NOW + 1000, revokedReason: reason }])
    press('Show ended tokens')
    const hints = [...container!.querySelectorAll('.field-hint')].map((el) => el.textContent ?? '')
    const revoked = hints.filter((hint) => hint.startsWith('Revoked'))
    expect(revoked).toHaveLength(1)
    expect(revoked[0]).toMatch(expected)
  })

  it('shows a live token as live, with a working revoke button', async () => {
    let request: { method: string | undefined, url: string } | null = null
    // Revoking invalidates mcpTokensKey, which refetches the token list from this same stub
    // while the panel is still mounted - the mint test above hits the identical hazard and the
    // same fix applies: a mock answering every method with the DELETE's own 204 would hand that
    // refetch an empty body, and McpTokens.tsx would crash reading rows off it.
    globalThis.fetch = vi.fn(async (input, init) => {
      if (init?.method === 'DELETE') {
        request = { method: init.method, url: String(input) }
        return new Response(null, { status: 204 })
      }
      return new Response(
        JSON.stringify({ tokens: [TOKEN] }), { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }) as unknown as typeof globalThis.fetch

    const client = mount([TOKEN])
    expect(text()).toContain('Expires')
    expect(text()).not.toContain('Expired')
    expect(buttonSaying('Revoke')!.getAttribute('aria-label')).toBe('Revoke the laptop')

    press('Revoke')
    // The question alone: nothing goes out before the second press, and Enter lands on Cancel.
    expect(text()).toContain('Revoke this token?')
    expect(globalThis.fetch).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(buttonSaying('Cancel'))
    expect(buttonSaying('Revoke')!.getAttribute('aria-label')).toBe('Revoke the laptop')

    press('Revoke')
    // The assertions below read a plain object captured inside the fetch stub, not rendered text,
    // so they do not themselves need the mutation to have settled. flush() still earns its place
    // here: revoke, like mint, invalidates mcpTokensKey and fires a GET this stub also answers, and
    // without waiting for that refetch to land before the test ends, its resolution (and the
    // re-render it triggers) can land after afterEach() unmounts the tree - a state update on an
    // unmounted component, or an act() call overlapping the next test's, exactly the failure mode
    // flush.ts's own doc comment describes.
    await flush(client, () => container!.innerHTML)

    expect(request).not.toBeNull()
    expect(request!.method).toBe('DELETE')
    expect(request!.url).toContain('/api/profile/mcp-tokens/t1')
    expect(container!.querySelector('[role="status"]')!.textContent).toBe('the laptop no longer works.')
    expect(document.activeElement).toBe(buttonSaying('Create token'))
  })

  it('takes a revoked token off the list also when the list cannot be read again', async () => {
    globalThis.fetch = vi.fn(async (_input, init) => (init?.method === 'DELETE'
      ? new Response(null, { status: 204 }) : new Response('{}', { status: 500 }))) as unknown as typeof globalThis.fetch
    const client = mount([TOKEN])
    press('Revoke')
    press('Revoke')
    await flush(client, () => container!.innerHTML)
    expect(buttonSaying('Revoke')).toBeUndefined()
    expect(text()).toContain('None of your tokens work any more')
  })

  it('puts the secret away when the token it belongs to is revoked, and forgets that once a new one is made', async () => {
    let made = 0
    let rows: McpTokenRow[] = []
    globalThis.fetch = vi.fn(async (_input, init) => {
      if (init?.method === 'DELETE') { rows = []; return new Response(null, { status: 204 }) }
      if (init?.method === 'POST') {
        made += 1
        rows = [{ ...TOKEN, id: `n${made}` }]
        return new Response(JSON.stringify({ token: rows[0], secret: `hmcp_secret-${made}` }), { status: 201, headers: { 'content-type': 'application/json' } })
      }
      return new Response(JSON.stringify({ tokens: rows }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof globalThis.fetch
    const client = mount([])
    const make = async (): Promise<void> => {
      press('Create token')
      await act(async () => { type(container!.querySelector('input')!, 'the laptop') })
      act(() => { container!.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
      await flush(client, () => container!.innerHTML)
    }
    await make()
    expect(text()).toContain('hmcp_secret-1')
    press('Revoke')
    press('Revoke')
    await flush(client, () => container!.innerHTML)
    expect(text()).not.toContain('hmcp_secret-1')
    expect(document.activeElement).toBe(buttonSaying('Create token'))
    expect(text()).toContain('the laptop no longer works.')
    await make()
    expect(text()).not.toContain('no longer works')
  })

  it('sends nothing on Cancel, and puts the focus back on Revoke', () => {
    globalThis.fetch = vi.fn() as unknown as typeof globalThis.fetch
    mount([TOKEN])
    press('Revoke')
    press('Cancel')
    expect(text()).not.toContain('Revoke this token?')
    expect(document.activeElement).toBe(buttonSaying('Revoke'))
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('says in the row itself why a token was not revoked, and leaves the question open', async () => {
    globalThis.fetch = vi.fn(async () => new Response(
      JSON.stringify({ error: { kind: 'internal', code: 'internal', message: 'the disk is full' } }),
      { status: 500, headers: { 'content-type': 'application/json' } },
    )) as unknown as typeof globalThis.fetch
    const client = mount([TOKEN, { ...TOKEN, id: 't2', label: 'the phone' }])
    press('Revoke')
    press('Revoke')
    await flush(client, () => container!.innerHTML)
    const rows = [...container!.querySelectorAll('.mcp-token')]
    expect(rows[0]!.querySelector('[role="alert"]')!.textContent).toContain('the disk is full')
    expect(rows[1]!.querySelector('[role="alert"]')).toBeNull()
  })

  it('takes the focus into the form and back, and Cancel throws away what was typed', () => {
    mount([])
    press('Create token')
    const input = container!.querySelector('input')!
    expect(document.activeElement).toBe(input)
    type(input, 'the laptop')
    press('Cancel')
    expect(document.activeElement).toBe(buttonSaying('Create token'))
    press('Create token')
    expect(container!.querySelector('input')!.value).toBe('')
  })

  it('always says the arguments are not recorded, even with no calls', () => {
    mount([TOKEN], [])
    expect(text()).toContain('The arguments are not recorded')
    expect(text()).toContain('No calls yet')
  })

  it('reports the server own sentence when minting fails', async () => {
    globalThis.fetch = vi.fn(async () => new Response(
      JSON.stringify({ error: { kind: 'config', code: 'config', message: 'a token lasts 30, 90, 365 days, not 7' } }),
      { status: 400, headers: { 'content-type': 'application/json' } },
    )) as unknown as typeof globalThis.fetch

    const client = mount([])
    press('Create token')
    const input = container!.querySelector('input')!
    await act(async () => { type(input, 'x') })
    // A plain, synchronous act(): see the comment on the mint-and-dismiss test above for why this
    // must not be `await act(async () => ...)`. That async form is what made this exact test flake
    // on CI - it drains an unpredictable, engine-dependent slice of the mutation's fetch-then-throw
    // microtask chain, so how close to "error" the state lands before the assertion runs differs
    // by Node version instead of being pinned to "fully settled" by flush() below.
    act(() => {
      container!.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await flush(client, () => container!.innerHTML)
    // The instance's own sentence, naming the three lives - not "that did not work".
    expect(text()).toContain('30, 90, 365')
  })
})
