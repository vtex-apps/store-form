import { NAME_PATTERN, SETTINGS_CACHE_MAX_ENTRIES, SETTINGS_CACHE_TTL_MS } from './constants'

export interface AllowedForms {
  has(entity: string, schema: string): boolean
  /* Entries ignored for being malformed; logged by the caller, never treated as a permission. */
  malformed: number
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/* The names pass NAME_PATTERN, which has no '/', so the joined key is unambiguous. */
const keyOf = (entity: string, schema: string) => `${entity}/${schema}`

/* Anything unexpected shrinks the list; it can never widen it. */
export const parseAllowedForms = (settings: unknown): AllowedForms => {
  const pairs = new Set<string>()
  let malformed = 0

  const list = isObject(settings) ? settings.allowedForms : undefined

  if (Array.isArray(list)) {
    list.forEach(item => {
      const entity = isObject(item) && typeof item.entity === 'string' ? item.entity.trim() : ''
      const schema = isObject(item) && typeof item.schema === 'string' ? item.schema.trim() : ''

      if (NAME_PATTERN.test(entity) && NAME_PATTERN.test(schema)) {
        pairs.add(keyOf(entity, schema))
      } else {
        malformed += 1
      }
    })
  } else if (list !== undefined && list !== null) {
    malformed += 1
  }

  return { has: (entity, schema) => pairs.has(keyOf(entity, schema)), malformed }
}

interface Entry {
  value: AllowedForms
  expiresAt: number
}

/* Per replica; a change in the admin takes up to the TTL to apply. Failures are not cached. */
export class AllowedFormsCache {
  private entries = new Map<string, Entry>()
  private inflight = new Map<string, Promise<AllowedForms>>()

  constructor(
    private ttlMs = SETTINGS_CACHE_TTL_MS,
    private now: () => number = Date.now
  ) {}

  public get(key: string, load: () => Promise<AllowedForms>): Promise<AllowedForms> {
    const entry = this.entries.get(key)

    if (entry && entry.expiresAt > this.now()) {
      return Promise.resolve(entry.value)
    }

    const pending = this.inflight.get(key)

    if (pending) {
      return pending
    }

    const request = load()
      .then(value => {
        this.entries.delete(key)
        this.entries.set(key, { value, expiresAt: this.now() + this.ttlMs })

        if (this.entries.size > SETTINGS_CACHE_MAX_ENTRIES) {
          this.entries.delete(this.entries.keys().next().value as string)
        }

        return value
      })
      .finally(() => this.inflight.delete(key))

    this.inflight.set(key, request)

    return request
  }
}
