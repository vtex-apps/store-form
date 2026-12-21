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
 * Budget in characters of schema JSON. Measured: a cached schema plus its
 * compiled validator holds ~20 bytes of heap per JSON character (120 schemas of
 * 500 props: 3M chars -> ~60 MB), so 2M chars stays near 40 MB on a 256 MB replica.
 */
export const SCHEMA_CACHE_MAX_WEIGHT = 2_000_000
/* Above this a schema is not compiled (a compile blocks the single worker: measured ~35-90 ms at 500 props, 200-300 ms at 170-280k chars). */
export const SCHEMA_COMPILE_MAX_WEIGHT = 200_000
/* Above this a schema is used but never cached. */
export const SCHEMA_CACHE_MAX_ENTRY_WEIGHT = SCHEMA_CACHE_MAX_WEIGHT / 4
export const REFUSED_CACHE_MAX_ENTRIES = 200
export const ACCOUNT_LIMIT_PER_MINUTE = 60
export const SETTINGS_CACHE_TTL_MS = 30 * 1000
export const SETTINGS_CACHE_MAX_ENTRIES = 1000

/* Entity and schema names are used in URL paths; dots-only names (`.`, `..`) are refused. */
export const NAME_PATTERN = /^(?!\.+$)[A-Za-z0-9_.-]{1,100}$/
