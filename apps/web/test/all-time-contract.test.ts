import { describe, expectTypeOf, it } from 'vitest'
import type { AllTime as Sent } from '@haelan/core'
import type { AllTime as Read } from '../src/data/useAllTime.js'

type SentRecord = Sent['records'][number]
/** The read with the server's own default names: the page takes any `key`, so a newer server can send one it does not know. */
type Named = Omit<Read, 'records'> & {
  records: (Omit<Read['records'][number], 'sourceDefaultName'> & Pick<SentRecord, 'sourceDefaultName'>)[]
}

// The page keeps its own copy of the server's type (useAllTime.ts says why). `pnpm typecheck` is what
// checks this file: a field that changes on one side alone fails to compile here.
describe('the Records read', () => {
  it('reads the same fields the server sends', () => {
    expectTypeOf<Sent>().toExtend<Read>()
    expectTypeOf<Named>().toExtend<Sent>()
    expectTypeOf<keyof Read['records'][number]>().toEqualTypeOf<keyof SentRecord>()
    expectTypeOf<keyof Read['sessionRecords'][number]>().toEqualTypeOf<keyof Sent['sessionRecords'][number]>()
    expectTypeOf<keyof Read['totals'][number]>().toEqualTypeOf<keyof Sent['totals'][number]>()
    expectTypeOf<keyof Read>().toEqualTypeOf<keyof Sent>()
  })
})
