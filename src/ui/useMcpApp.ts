/**
 * Shared MCP Apps wiring for the two inline UIs: connects via useApp, applies
 * host styles, and collects form args from the tool-input notification (with
 * the tool-result's structuredContent as a fallback for remounts). Variant-
 * specific handling of the tool result goes through the onToolResult callback.
 */

import { useState, useRef, useMemo } from 'react'
import { useApp, useHostStyles } from '@modelcontextprotocol/ext-apps/react'

import type { FormArgs } from './InputForm'

export interface ToolStructuredContent {
  requestId?: string
  prompt?: string
  title?: string
  options?: string[]
  showAdditionalFreeInputButton?: boolean
}

export function useMcpApp(onToolResult?: (sc: ToolStructuredContent) => void) {
  const [formArgs, setFormArgs] = useState<FormArgs>({})

  // The ontoolresult handler is registered once in onAppCreated; route it
  // through a ref so it always calls the latest render's callback
  const onToolResultRef = useRef(onToolResult)
  onToolResultRef.current = onToolResult

  const { app, isConnected, error } = useApp({
    appInfo: { name: 'UserInputForm', version: '1.0.0' },
    capabilities: {},
    onAppCreated: (app) => {
      app.ontoolinput = (input) => {
        const args = input.arguments as FormArgs | undefined
        if (args) setFormArgs(args)
      }

      app.ontoolresult = (result) => {
        if (result.structuredContent) {
          const sc = result.structuredContent as ToolStructuredContent
          onToolResultRef.current?.(sc)
          if (sc.prompt) {
            setFormArgs({
              prompt: sc.prompt,
              title: sc.title,
              options: sc.options,
              showAdditionalFreeInputButton: sc.showAdditionalFreeInputButton,
            })
          }
        }
      }
    },
  })

  const hostContext = useMemo(() => app?.getHostContext() || {}, [app])
  useHostStyles(app, hostContext)

  return { app, isConnected, error, formArgs }
}
