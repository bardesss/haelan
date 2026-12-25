import { Fragment } from 'react'

/** A sentence from the catalogue with its figures in bold, written there between double asterisks. */
export function Marked({ text }: { text: string }) {
  return <>{text.split('**').map((part, i) => i % 2 === 1 ? <b key={i}>{part}</b> : <Fragment key={i}>{part}</Fragment>)}</>
}
