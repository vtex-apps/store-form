import Ajv, { ErrorObject, ValidateFunction } from 'ajv'
import addFormats from 'ajv-formats'

export type ErrorType =
  | 'required'
  | 'type'
  | 'format'
  | 'enum'
  | 'minLength'
  | 'maxLength'
  | 'minimum'
  | 'maximum'
  | 'pattern'

export interface MasterDataValidationError {
  Message: string
  Path: string
  Value: unknown
  SchemaId: string
  ErrorType: ErrorType
}

const SUPPORTED: ErrorType[] = [
  'required',
  'type',
  'format',
  'enum',
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'pattern',
]

/* Not strict so `v-*` keywords are ignored; no remote $ref is ever fetched. */
const ajv = new Ajv({
  allErrors: true,
  strict: false,
  logger: false,
  unicodeRegExp: false,
  validateFormats: true,
  loadSchema: undefined,
})

addFormats(ajv)

/* `$schema` and `$id` are dropped so draft-04 schemas still compile as draft-07. */
const normalize = (schema: Record<string, any>) => {
  const { $schema, $id, id, ...rest } = schema

  return rest
}

/*
 * Ajv caches every compiled schema by object identity and never evicts it, so
 * the schema is removed right after compiling; the validator keeps working.
 */
export const compileValidator = (
  schema: Record<string, any>
): ValidateFunction | null => {
  const normalized = normalize(schema)

  try {
    return ajv.compile(normalized)
  } catch (e) {
    return null
  } finally {
    ajv.removeSchema(normalized)
  }
}

/* Test hook: number of schemas Ajv still retains. */
export const retainedSchemaCount = (): number => (ajv as any)._cache.size

const parent = (schemaPath: string) =>
  schemaPath.substring(0, schemaPath.lastIndexOf('/'))

/*
 * Maps Ajv errors to the Master Data error list that the front parses.
 * `required` errors are grouped per object; the rest point at the field.
 * Values are never echoed back.
 */
export const toMasterDataErrors = (
  errors: ErrorObject[]
): MasterDataValidationError[] => {
  const required = new Map<string, string[]>()
  const others: MasterDataValidationError[] = []

  for (const error of errors) {
    const keyword = error.keyword as ErrorType

    if (!SUPPORTED.includes(keyword)) {
      continue
    }

    if (keyword === 'required') {
      const schemaId = parent(error.schemaPath)
      const missing = (error.params as { missingProperty: string })
        .missingProperty

      required.set(schemaId, [...(required.get(schemaId) ?? []), missing])
      continue
    }

    others.push({
      Message: error.message ?? keyword,
      Path: error.instancePath,
      Value: null,
      SchemaId: parent(error.schemaPath),
      ErrorType: keyword,
    })
  }

  const requiredErrors = Array.from(required.entries()).map(
    ([schemaId, fields]): MasterDataValidationError => ({
      Message: `Required properties are missing from object: ${fields.join(
        ', '
      )}.`,
      Path: '',
      Value: fields,
      SchemaId: schemaId,
      ErrorType: 'required',
    })
  )

  return [...requiredErrors, ...others]
}

export const validateDocument = (
  validator: ValidateFunction,
  document: Record<string, unknown>
): MasterDataValidationError[] => {
  /* No `coerceTypes`/`useDefaults`/`removeAdditional`, so Ajv does not mutate the input. */
  const valid = validator(document)

  return valid ? [] : toMasterDataErrors(validator.errors ?? [])
}
