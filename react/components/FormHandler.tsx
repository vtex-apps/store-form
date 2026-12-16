import React, { FC, useMemo, useState, useCallback } from 'react'
import {
  FormContext,
  JSONSchemaType,
  JSONSubSchemaInfo,
  getDataFromPointer,
  OnSubmitParameters,
} from 'react-hook-form-jsonschema'
import { ExtensionPoint, useRuntime } from 'vtex.render-runtime'

import { FormProps } from '../typings/FormProps'
import {
  MasterDataErrorGroup,
  parseMasterDataError,
} from '../logic/masterDataError'
import { submitDocument } from '../logic/submitDocument'
import { useSubmitReducer, SubmitContext } from '../logic/formState'
import { parseDateTimeFieldsData } from '../logic/parseDateTimeFields'

export const FormHandler: FC<{
  schema: JSONSchemaType
  formProps: FormProps
}> = props => {
  const { rootPath } = useRuntime()
  const [validationErrors, setValidationErrors] = useState<
    MasterDataErrorGroup[]
  >([])

  const masterDataErrors = useMemo(
    () => parseMasterDataError(validationErrors),
    [validationErrors]
  )
  const [lastErrorFieldValues, setLastErrorFieldValues] = useState<
    Record<string, string>
  >({})

  const [submitState, dispatchSubmitAction] = useSubmitReducer()

  const onSubmit = useCallback(
    async ({ data, methods, event }: OnSubmitParameters) => {
      if (event) {
        event.preventDefault()
      }
      dispatchSubmitAction({ type: 'SET_LOADING' })

      const parsedData = parseDateTimeFieldsData({
        data,
        properties: props.schema.properties,
      })

      const result = await submitDocument({
        entity: props.formProps.entity,
        schema: props.formProps.schema,
        document: parsedData,
        rootPath,
      })

      if (result.type === 'success') {
        dispatchSubmitAction({ type: 'SET_SUCCESS' })

        return
      }

      setLastErrorFieldValues(parsedData)

      if (result.type === 'validation') {
        setValidationErrors(result.errors)
        dispatchSubmitAction({ type: 'SET_USER_INPUT_ERROR' })
      } else {
        setValidationErrors([])
        dispatchSubmitAction({
          type: 'SET_SERVER_INTERNAL_ERROR',
          reason: result.reason,
        })
      }

      methods.triggerValidation()
    },
    [
      dispatchSubmitAction,
      props.formProps.entity,
      props.formProps.schema,
      props.schema.properties,
      rootPath,
    ]
  )

  if (submitState.success) {
    return <ExtensionPoint id="form-success" />
  }

  return (
    <FormContext
      schema={props.schema}
      onSubmit={onSubmit}
      customValidators={{
        graphqlError: (value, context: JSONSubSchemaInfo) => {
          const lastValue = getDataFromPointer(
            context.pointer,
            lastErrorFieldValues
          )
          if (
            masterDataErrors[context.pointer] &&
            ((!lastValue && !value) || lastValue === value)
          ) {
            return masterDataErrors[context.pointer][0]
          }
          return true
        },
      }}
    >
      <SubmitContext.Provider value={submitState}>
        {props.children}
      </SubmitContext.Provider>
    </FormContext>
  )
}
