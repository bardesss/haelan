// A segment that is empty, a dot segment, or holds a character with a meaning in a URL would make
// the address asked differ from the name stored, and the answer would be about something else.
const isSegment = (part: string) => part !== '.' && part !== '..' && /^[^/?#\s]+$/.test(part)

/**
 * The id of a Google name of this type, `users/<x>/dataTypes/<type>/dataPoints/<id>`, or null for
 * anything else: an id from another source, a name of another type, or one that cannot be asked
 * for safely.
 */
export function pointIdOf(name: string, dataTypeId: string): string | null {
  const parts = name.split('/')
  if (parts.length !== 6) return null
  const [users, user, dataTypes, type, dataPoints, id] = parts as [string, string, string, string, string, string]
  if (users !== 'users' || dataTypes !== 'dataTypes' || type !== dataTypeId || dataPoints !== 'dataPoints') return null
  return isSegment(user) && isSegment(id) ? id : null
}
