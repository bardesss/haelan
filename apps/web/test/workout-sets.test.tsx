// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { I18nProvider } from '../src/i18n/index.js'
import type { StrengthExercise, StrengthSet, WorkoutSets as Sets } from '../src/data/useSessions.js'
import { WorkoutSets } from '../src/pages/activity/workout/WorkoutSets.js'

const NOTHING = { sets: 0, reps: null, kg: null, seconds: null }

function exercise(sets: StrengthSet[], over: Partial<StrengthExercise> = {}): StrengthExercise {
  return { exerciseId: 'e1', name: 'kettlebell swing', muscles: [], note: null, sets, totals: { ...NOTHING, sets: sets.length }, best: null, ...over }
}

function render(sets: Sets | null | undefined, lng = 'en'): Document {
  const html = renderToStaticMarkup(
    <I18nProvider lng={lng}><QueryClientProvider client={new QueryClient()}><WorkoutSets sets={sets} /></QueryClientProvider></I18nProvider>,
  )
  return new DOMParser().parseFromString(html, 'text/html')
}
const of = (exercises: StrengthExercise[], totals: Sets['totals'] = NOTHING): Sets => ({ sourceId: 'openGym', exercises, totals })
const plain = (text: string | null | undefined) => (text ?? '').replace(/[\u00a0\u202f]/g, ' ')
/** Each set as it is seen, or as a screen reader says it. */
const setsOf = (page: Document, as: 'seen' | 'said' = 'seen') => [...page.querySelectorAll('.workout-set')].map((item) => {
  const copy = item.cloneNode(true) as Element
  copy.querySelectorAll(as === 'seen' ? '.sr-only' : '[aria-hidden]').forEach((one) => { one.remove() })
  return plain(copy.textContent)
})

describe('the exercises and sets of a workout', () => {
  it.each([null, undefined, of([])])('draws nothing for a workout without sets', (sets) => {
    expect(render(sets).body.innerHTML).toBe('')
  })

  it('names the app, and prints the totals as the server sent them', () => {
    const page = render(of([exercise([{ set: 1, kg: 24, reps: 15 }])], { sets: 12, reps: 90, kg: 3420.5, seconds: 80 }))
    expect(page.querySelector('h2')!.textContent).toBe('Exercises')
    expect(plain(page.querySelector('.workout-sets-lead')!.textContent)).toBe('From openGym · 12 sets · 90 reps · 1:20 timed · 3,420.5 kg in total')
  })

  it('leaves out a total nobody logged, and prints a zero that somebody did', () => {
    const lead = (totals: Sets['totals']) => plain(render(of([exercise([{ set: 1, reps: 0 }])], totals)).querySelector('.workout-sets-lead')!.textContent)
    expect(lead({ sets: 1, reps: 0, kg: null, seconds: null })).toBe('From openGym · 1 set · 0 reps')
    expect(lead(NOTHING)).toBe('From openGym')
  })

  it('keeps the decimals of a time, under a minute and over it', () => {
    const sets = of([exercise([{ set: 1, seconds: 59.5 }, { set: 2, seconds: 90.5 }, { set: 3, seconds: 125.25 }, { set: 4, seconds: 60 }])])
    expect(setsOf(render(sets))).toEqual(['59.5 s', '1:30.5', '2:05.25', '1:00'])
    expect(setsOf(render(sets, 'nl'))).toEqual(['59,5 s', '1:30,5', '2:05,25', '1:00'])
  })

  it('prints kg, reps and seconds, whichever were logged', () => {
    const page = render(of([exercise([
      { set: 1, kg: 24, reps: 15 }, { set: 2, kg: 22.5, seconds: 40 }, { set: 3, reps: 12 }, { set: 4, reps: 1 }, { set: 5, seconds: 90 },
      { set: 6, kg: 10, reps: 5, seconds: 30 },
    ])]))
    expect(setsOf(page)).toEqual(['24 kg × 15', '22.5 kg × 40 s', '12 reps', '1 rep', '1:30', '10 kg × 5 · 30 s'])
    expect(setsOf(page, 'said').slice(0, 2)).toEqual(['24 kg, 15 reps', '22.5 kg, 40 s'])
  })

  it('sets a left and the right after it beside each other, and any other side on its own', () => {
    const page = render(of([exercise([
      { set: 1, side: 'left', kg: 16, reps: 8 }, { set: 1, side: 'right', kg: 16, reps: 7 },
      { set: 2, side: 'left', reps: 8 }, { set: 3, side: 'right', reps: 6 },
      { set: 4, side: 'left', reps: 5 }, { set: 4, side: 'right', kind: 'drop', reps: 4 },
    ])]))
    expect(setsOf(page)).toEqual(['left 16 kg × 8 · right 16 kg × 7', 'left 8 reps', 'right 6 reps', 'left 5 reps', 'drop set right 4 reps'])
  })

  it('names a warm-up and a drop set, and says what the warm-ups are left out of', () => {
    const page = render(of([exercise([{ set: 1, kind: 'warmup', kg: 10, reps: 10 }, { set: 2, kind: 'drop', kg: 8, reps: 6 }])]))
    expect(setsOf(page)).toEqual(['warm-up 10 kg × 10', 'drop set 8 kg × 6'])
    expect(page.querySelector('.dash-caption')!.textContent).toBe('Warm-ups are not in the totals or the best set')
    expect(render(of([exercise([{ set: 1, reps: 6 }])])).querySelector('.dash-caption')).toBeNull()
  })

  it('prints RPE and RIR, a zero too', () => {
    expect(setsOf(render(of([exercise([{ set: 1, kg: 24, reps: 15, rpe: 8.5 }, { set: 2, reps: 9, rir: 0 }])]))))
      .toEqual(['24 kg × 15 RPE 8.5', '9 reps RIR 0'])
  })

  it('gives each exercise a heading, its note, its totals and its best set', () => {
    const page = render(of([
      exercise([{ set: 1, kg: 24, reps: 15 }, { set: 2, kg: 28, reps: 8 }], {
        note: 'slow <b>down</b>', totals: { sets: 2, reps: 23, kg: 584, seconds: null }, best: { set: 2, kg: 28, reps: 8, rpe: 9 },
      }),
      exercise([{ set: 1, kg: 20, reps: 5 }], { name: 'press', totals: { sets: 1, reps: 5, kg: 100, seconds: null }, best: { set: 1, kg: 20, reps: 5 } }),
    ]))
    expect([...page.querySelectorAll('h3')].map((one) => one.textContent)).toEqual(['kettlebell swing', 'press'])
    expect(page.querySelector('.workout-exercise-note')!.textContent).toBe('slow <b>down</b>')
    const lines = [...page.querySelectorAll('.workout-exercise-totals')].map((one) => plain(one.textContent))
    // One set is its own total and its own best, so there is nothing to add to it.
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('2 sets · 23 reps · 584 kg in total · best set 28 kg × 8')
    expect(lines[0]).not.toContain('RPE')
  })

  it('draws an exercise that was done twice twice', () => {
    expect(render(of([exercise([{ set: 1, reps: 5 }]), exercise([{ set: 1, reps: 4 }])])).querySelectorAll('h3')).toHaveLength(2)
  })

  it('reads in Dutch', () => {
    const page = render(of([exercise([
      { set: 1, kind: 'warmup', kg: 7.5, reps: 10 }, { set: 2, side: 'left', reps: 1 }, { set: 3, kind: 'drop', seconds: 20 },
    ])], { sets: 2, reps: 11, kg: 1200, seconds: null }), 'nl')
    expect(page.querySelector('h2')!.textContent).toBe('Oefeningen')
    expect(plain(page.querySelector('.workout-sets-lead')!.textContent)).toBe('Uit openGym · 2 sets · 11 herhalingen · 1.200 kg in totaal')
    expect(setsOf(page)).toEqual(['opwarmset 7,5 kg × 10', 'links 1 herhaling', 'dropset 20 s'])
  })
})
