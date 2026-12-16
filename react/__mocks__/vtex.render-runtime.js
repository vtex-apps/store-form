import React from 'react'

export const ExtensionPoint = props => {
  return <p>ExtensionPoint: {props.id}</p>
}

export const useRuntime = () => ({ rootPath: '' })
