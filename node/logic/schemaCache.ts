import { ValidateFunction } from 'ajv'

import {
  REFUSED_CACHE_MAX_ENTRIES,
  SCHEMA_CACHE_MAX_ENTRIES,
  SCHEMA_CACHE_MAX_ENTRY_WEIGHT,
  SCHEMA_CACHE_MAX_WEIGHT,
  SCHEMA_COMPILE_MAX_WEIGHT,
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

  /* Refusals live apart so anonymous probes of unknown names cannot evict compiled schemas. */
  private refused = new Map<string, number>()

  /* Loads in progress, so concurrent misses share one upstream call and one compile. */
  public inflight = new Map<string, Promise<any>>()

  constructor(private now: () => number = Date.now) {}

  public get(key: string): SchemaEntry | undefined {
    const refusedUntil = this.refused.get(key)

    if (refusedUntil !== undefined) {
      if (refusedUntil > this.now()) {
        return { allowed: false }
      }

      this.refused.delete(key)
    }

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

  /* Returns the entry even when it is too big to keep. */
  public setAllowed(key: string, schema: Record<string, any>): SchemaEntry {
    const weight = JSON.stringify(schema).length
    const entry: SchemaEntry = {
      allowed: true,
      schema,
      validator: weight > SCHEMA_COMPILE_MAX_WEIGHT ? null : compileValidator(schema),
    }

    if (weight <= SCHEMA_CACHE_MAX_ENTRY_WEIGHT) {
      this.set(key, entry, weight)
    }

    return entry
  }

  /* After a validation timeout: stop running a hostile schema for the rest of its TTL. */
  public disableValidator(key: string) {
    const stored = this.store.get(key)

    if (stored && stored.entry.allowed) {
      stored.entry = { ...stored.entry, validator: null }
    }
  }

  public setRefused(key: string) {
    this.refused.delete(key)

    if (this.refused.size >= REFUSED_CACHE_MAX_ENTRIES) {
      this.refused.delete(this.refused.keys().next().value as string)
    }

    this.refused.set(key, this.now() + SCHEMA_CACHE_TTL_MS)
  }

  private remove(key: string) {
    const stored = this.store.get(key)

    if (stored) {
      this.totalWeight -= stored.weight
      this.store.delete(key)
    }
  }

  private dropExpired() {
    const now = this.now()

    for (const [key, stored] of this.store) {
      if (stored.expiresAt > now) {
        break
      }

      this.remove(key)
    }
  }

  private set(key: string, entry: SchemaEntry, weight: number) {
    /* Re-insert at the tail; TTL is constant, so insertion order is expiry order. */
    this.remove(key)
    this.dropExpired()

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
