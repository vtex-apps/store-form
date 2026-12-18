import { ValidateFunction } from 'ajv'

import {
  SCHEMA_CACHE_MAX_ENTRIES,
  SCHEMA_CACHE_MAX_WEIGHT,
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
  weight: number
}

/* Small TTL cache, per replica. Keys come from the browser, so it is bounded. */
export class SchemaCache {
  private store = new Map<string, Stored>()

  private totalWeight = 0

  /* Loads in progress, so concurrent misses share one upstream call and one compile. */
  public inflight = new Map<string, Promise<any>>()

  constructor(private now: () => number = Date.now) {}

  public get(key: string): SchemaEntry | undefined {
    const stored = this.store.get(key)

    if (!stored) {
      return undefined
    }

    if (stored.expiresAt <= this.now()) {
      this.remove(key)

      return undefined
    }

    return stored.entry
  }

  public setAllowed(key: string, schema: Record<string, any>) {
    this.set(
      key,
      { allowed: true, schema, validator: compileValidator(schema) },
      JSON.stringify(schema).length
    )
  }

  public setRefused(key: string) {
    this.set(key, { allowed: false }, 1)
  }

  private remove(key: string) {
    const stored = this.store.get(key)

    if (stored) {
      this.totalWeight -= stored.weight
      this.store.delete(key)
    }
  }

  private set(key: string, entry: SchemaEntry, weight: number) {
    /* Re-insert at the tail; evict oldest entries until count and weight fit. */
    this.remove(key)

    while (
      this.store.size > 0 &&
      (this.store.size >= SCHEMA_CACHE_MAX_ENTRIES ||
        this.totalWeight + weight > SCHEMA_CACHE_MAX_WEIGHT)
    ) {
      this.remove(this.store.keys().next().value as string)
    }

    this.totalWeight += weight
    this.store.set(key, {
      entry,
      expiresAt: this.now() + SCHEMA_CACHE_TTL_MS,
      weight,
    })
  }

  /* Test hook. */
  public get weight() {
    return this.totalWeight
  }
}
