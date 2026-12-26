import { ApiError } from '../api/client.js'
import { getSetupState, postSources, putUsesPhone } from './api.js'
import { savePicks } from './picks.js'
import type { Picks } from './picks.js'

/** Stores what was picked and answers which page comes next. */
export async function saveChoice(picks: Picks, finished: boolean): Promise<string> {
  savePicks(picks)
  if (!finished) {
    try {
      await postSources({ ...picks, baseUrl: window.location.origin })
      return picks.google ? '/setup/google' : '/setup/phone'
    } catch (cause) {
      // Finished in another tab meanwhile, where this is the choice of one person like any other.
      if (!(cause instanceof ApiError && cause.status === 409) || (await getSetupState()).step !== 'done') throw cause
    }
  }
  await putUsesPhone(picks.phone)
  return picks.google ? '/setup/google?from=setup' : '/setup/phone'
}
