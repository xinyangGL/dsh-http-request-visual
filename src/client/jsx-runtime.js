// Minimal JSX runtime backed by the host-provided React instance. React Flow
// ships automatic-runtime calls; keeping this shim avoids requiring
// "react/jsx-runtime" from the plugin module loader.

import React from 'react'

export const Fragment = React.Fragment

function create(type, config, maybeKey) {
  const props = { ...(config || {}) }
  const children = props.children
  delete props.children
  if (maybeKey !== undefined) props.key = maybeKey
  return React.createElement(type, props, children)
}

export const jsx = create
export const jsxs = create
export const jsxDEV = create
