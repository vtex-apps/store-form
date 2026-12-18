import { ValidateFunction } from 'ajv'

import {
  SCHEMA_CACHE_MAX_ENTRIES,
  SCHEMA_CACHE_TTL_MS,
} from './constants'
import { compileValidator } from './validator'

export type SchemaEntry =
  | { allowed: false }
  | {
      allowed: true
      schema: Record<string, any>
      validator: ValidateFunction | null
    }

interface Stored {
  entry: SchemaEntry
  expiresAt: number
}

/* Small TTL cache, per replica. Keys come from the browser, so it is bounded. */
export class SchemaCache {
  private store = new Map<string, Stored>()

  /* Loads in progress, so concurrent misses share one upstream call and one compile. */
  public inflight = new Map<string, Promise<any>>()

  constructor(private now: () => number = Date.now) {}

  public get(key: string): SchemaEntry | undefined {
    const stored = this.store.get(key)

    if (!stored) {
      return undefined
    }

    if (stored.expiresAt <= this.now()) {
      this.store.delete(key)

      return undefined
    }

    return stored.entry
  }

  public setAllowed(key: string, schema: Record<string, any>) {
    this.set(key, {
      allowed: true,
      schema,
      validator: compileValidator(schema),
    })
  }

  public setRefused(key: string) {
    this.set(key, { allowed: false })
  }

  private set(key: string, entry: SchemaEntry) {
    /* Re-insert at the tail and evict only when a new key needs room. */
    const exists = this.store.delete(key)

    if (!exists && this.store.size >= SCHEMA_CACHE_MAX_ENTRIES) {
      const oldest = this.store.keys().next().value

      if (oldest !== undefined) {
        this.store.delete(oldest)
      }
    }

    this.store.set(key, {
      entry,
      expiresAt: this.now() + SCHEMA_CACHE_TTL_MS,
    })
  }
}
