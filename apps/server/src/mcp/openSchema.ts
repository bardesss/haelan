import { z } from 'zod'

/**
 * The open half of a tool's output schema: its top-level field names and their type, and nothing
 * below them. This is what `tools/list` sends.
 *
 * The full schemas were most of the list, some 49,000 of its 81,000 bytes, and an agent paid for
 * them before asking anything. Leaving the output schema out altogether is not the answer: some
 * clients then hide the structured answer. The full schema stays on the tool, where TOOLS.md, the
 * summary sentence and `mcp-surface.test.ts` read it.
 */
export function openSchemaOf(shape: z.ZodRawShape): z.ZodRawShape {
  return Object.fromEntries(Object.entries(shape).map(([name, schema]) => [name, open(schema)]))
}

function open(schema: z.ZodRawShape[string]): z.ZodRawShape[string] {
  // The wrappers are kept: a null in the answer has to pass this schema too.
  if (schema instanceof z.ZodOptional) return z.optional(open(schema.def.innerType))
  if (schema instanceof z.ZodNullable) return z.nullable(open(schema.def.innerType))
  if (schema instanceof z.ZodString || schema instanceof z.ZodEnum) return z.string()
  if (schema instanceof z.ZodNumber) return z.number()
  if (schema instanceof z.ZodBoolean) return z.boolean()
  if (schema instanceof z.ZodLiteral && schema.def.values.every((v) => typeof v === 'boolean')) return z.boolean()
  if (schema instanceof z.ZodArray) return z.array(z.unknown())
  if (schema instanceof z.ZodObject) return z.looseObject({})
  return z.unknown()
}
