/* Entities that are never written, whatever their schema says. Compared in uppercase. */
export const BLOCKED_ENTITIES = ['CL', 'AD']

/* 'observe' logs divergences and writes anyway; 'block' refuses with 400. */
export type ValidationMode = 'observe' | 'block'
export const VALIDATION_MODE: ValidationMode = 'observe'

export const BODY_LIMIT = '100kb'
export const MASTER_DATA_TIMEOUT_MS = 5000
export const SCHEMA_CACHE_TTL_MS = 60 * 1000
export const SCHEMA_CACHE_MAX_ENTRIES = 1000
/*
 * Budget in characters of schema JSON. Measured: a compiled validator holds
 * roughly 10-13x its schema's JSON size in heap (40 props: ~35 KB each; 500
 * props: ~0.58 MB each), so 3M chars keeps the cache near 40 MB on a 256 MB replica.
 */
export const SCHEMA_CACHE_MAX_WEIGHT = 3_000_000
export const ACCOUNT_LIMIT_PER_MINUTE = 60

/* Entity and schema names are used in URL paths; dots-only names (`.`, `..`) are refused. */
export const NAME_PATTERN = /^(?!\.+$)[A-Za-z0-9_.-]{1,100}$/
