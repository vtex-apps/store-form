import { BLOCKED_ENTITIES, NAME_PATTERN } from './constants'

export interface CreateDocumentRequest {
  entity: string
  schema: string
  document: Record<string, unknown>
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const parseRequest = (body: unknown): CreateDocumentRequest | null => {
  if (!isPlainObject(body)) {
    return null
  }

  const { entity, schema, document } = body

  if (
    typeof entity !== 'string' ||
    typeof schema !== 'string' ||
    !NAME_PATTERN.test(entity) ||
    !NAME_PATTERN.test(schema) ||
    !isPlainObject(document)
  ) {
    return null
  }

  return { entity, schema, document }
}

export const isBlockedEntity = (entity: string) =>
  BLOCKED_ENTITIES.includes(entity.toUpperCase())

/*
 * Returns the pointers of keys that are not declared in `properties`, at any
 * object level. `id` is refused at the top level.
 */
export const findDisallowedKeys = (
  document: Record<string, unknown>,
  schema: Record<string, any>
): string[] => {
  const disallowed: string[] = []

  const walk = (
    data: Record<string, unknown>,
    node: Record<string, any> | undefined,
    path: string,
    isRoot: boolean
  ) => {
    const properties: Record<string, any> | undefined = isPlainObject(
      node?.properties
    )
      ? node?.properties
      : undefined

    for (const key of Object.keys(data)) {
      const pointer = `${path}/${key}`

      if (
        (isRoot && key === 'id') ||
        !properties ||
        !Object.prototype.hasOwnProperty.call(properties, key)
      ) {
        disallowed.push(pointer)
        continue
      }

      const value = data[key]

      if (isPlainObject(value)) {
        walk(value, properties[key], pointer, false)
      }
    }
  }

  walk(document, schema, '#', true)

  return disallowed
}
