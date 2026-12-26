import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../api/client.js'
import { useTranslation } from '../i18n/index.js'
import { navigate } from '../router.js'

/**
 * One thing sent to the server from a setup page. `send` answers where to go next, or nothing to
 * stay. The server decides which page is due, so everything is read again before going there:
 * SetupApp would send somebody straight back on the old answer.
 */
export function useSetupWrite(): { busy: boolean, refusal: string | null, run: (send: () => Promise<string | void>) => void } {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const under = useRef(false)
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)

  const run = (send: () => Promise<string | void>): void => {
    if (under.current) return
    under.current = true
    setBusy(true)
    setRefusal(null)
    void send().then(async (next) => {
      await queryClient.invalidateQueries()
      if (typeof next === 'string') navigate(next)
    }, async (cause: unknown) => {
      // The session ended meanwhile. Reading the address again brings up the sign-in page.
      if (cause instanceof ApiError && cause.status === 401) await queryClient.invalidateQueries({ queryKey: ['setup-address'] })
      // Another tab went further than this page. Reading the step again leads to the one that is due.
      else if (cause instanceof ApiError && cause.kind === 'setup_incomplete') {
        setRefusal(cause.message)
        await queryClient.invalidateQueries()
      } else if (cause instanceof ApiError && cause.kind === 'unreachable') setRefusal(t('signIn.unreachable'))
      else setRefusal(cause instanceof Error ? cause.message : t('setup.genericError'))
    }).finally(() => {
      under.current = false
      setBusy(false)
    })
  }
  return { busy, refusal, run }
}
