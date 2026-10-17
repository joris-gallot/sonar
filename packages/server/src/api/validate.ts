import type { ZodType } from 'zod'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'

/** Query validator answering 400 with a readable message instead of the raw zod result. */
export function validQuery<T extends ZodType>(schema: T) {
  return zValidator('query', schema, (result, c) => {
    if (!result.success)
      return c.json({ error: z.prettifyError(result.error) }, 400)
  })
}

/** JSON body validator answering 400 with a readable message. */
export function validJson<T extends ZodType>(schema: T) {
  return zValidator('json', schema, (result, c) => {
    if (!result.success)
      return c.json({ error: z.prettifyError(result.error) }, 400)
  })
}
