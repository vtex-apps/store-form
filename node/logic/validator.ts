import vm from 'vm'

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
const createAjv = () => {
  const ajv = new Ajv({
    allErrors: true,
    strict: false,
    logger: false,
    unicodeRegExp: false,
    validateFormats: true,
    loadSchema: undefined,
  })

  addFormats(ajv)

  return ajv
}

/* `$schema` and `$id` are dropped so draft-04 schemas still compile as draft-07. */
const normalize = (schema: Record<string, any>) => {
  const { $schema, $id, id, ...rest } = schema

  return rest
}

/*
 * One Ajv per schema: a shared instance keeps every compiled schema and
 * validator in its scope forever (measured ~0.5 MB per compile of a 500-prop
 * schema), while a private one is collected together with its validator.
 */
export const compileValidator = (
  schema: Record<string, any>
): ValidateFunction | null => {
  try {
    return createAjv().compile(normalize(schema))
  } catch (e) {
    return null
  }
}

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

/*
 * Patterns come from merchant schemas and run on anonymous input on a single
 * worker. Running the validator under a vm timeout interrupts a catastrophic
 * regex; the resulting throw is handled by the caller as "validator unavailable".
 */
const VALIDATION_TIMEOUT_MS = 100
const sandbox = vm.createContext({ validator: null, document: null })
const script = new vm.Script('validator(document)')

export const validateDocument = (
  validator: ValidateFunction,
  document: Record<string, unknown>
): MasterDataValidationError[] => {
  sandbox.validator = validator
  sandbox.document = document

  try {
    const valid = script.runInContext(sandbox, {
      timeout: VALIDATION_TIMEOUT_MS,
    })

    return valid ? [] : toMasterDataErrors(validator.errors ?? [])
  } finally {
    sandbox.validator = null
    sandbox.document = null
  }
}
