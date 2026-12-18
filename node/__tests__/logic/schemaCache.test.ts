import { SchemaCache } from '../../logic/schemaCache'
import { compileValidator, retainedSchemaCount } from '../../logic/validator'

describe('compileValidator', () => {
  it('does not let Ajv retain compiled schemas', () => {
    const before = retainedSchemaCount()

    for (let i = 0; i < 25; i++) {
      const validator = compileValidator({
        type: 'object',
        properties: { name: { type: 'string' } },
      })

      expect(validator?.({ name: 'a' })).toBe(true)
    }

    expect(retainedSchemaCount()).toBe(before)
  })

  it('does not retain nested $id registrations', () => {
    const before = retainedSchemaCount()

    for (let i = 0; i < 10; i++) {
      const validator = compileValidator({
        type: 'object',
        definitions: { a: { $id: `nested${i}`, type: 'string' } },
        properties: { name: { $ref: `nested${i}` } },
      })

      expect(validator?.({ name: 'a' })).toBe(true)
      expect(validator?.({ name: 1 })).toBe(false)
    }

    expect(retainedSchemaCount()).toBe(before)
  })

  it('returns null for a schema that does not compile', () => {
    expect(
      compileValidator({ properties: { a: { type: 'string', pattern: '(' } } })
    ).toBeNull()
  })
})

describe('SchemaCache', () => {
  it('refreshing a key does not evict another one', () => {
    const cache = new SchemaCache()
    const schema = { type: 'object', properties: {} }

    cache.setAllowed('a', schema)
    cache.setAllowed('b', schema)
    cache.setAllowed('a', schema)

    expect(cache.get('a')).toBeDefined()
    expect(cache.get('b')).toBeDefined()
  })

  it('expires entries after the TTL', () => {
    let now = 0
    const cache = new SchemaCache(() => now)

    cache.setRefused('a')
    expect(cache.get('a')).toEqual({ allowed: false })
    now = 61 * 1000
    expect(cache.get('a')).toBeUndefined()
  })
})
