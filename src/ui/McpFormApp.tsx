/**
 * Blocking input-form adapter (user_input_inline__present_ui): receives a
 * requestId from the tool result, delivers the submission back through the
 * internal submit tool, latches after submit, and persists/restores the
 * completed state in localStorage keyed by requestId. This is the only UI
 * that touches localStorage.
 */

import { useState, useEffect, useCallback } from 'react'

import { InputForm, type SubmitAction } from './InputForm'
import { useMcpApp } from './useMcpApp'

const STORAGE_KEY_PREFIX = 'mcp-user-input-completed-'

export function McpFormApp() {
  const [requestId, setRequestId] = useState<string | null>(null)
  // Legacy: results from the retired non-blocking mode of present_ui carry no
  // requestId (and never wrote a localStorage entry), so no response can be
  // collected — render them as the blocking form in its cancelled state
  const [legacyCancelled, setLegacyCancelled] = useState(false)

  const { app, isConnected, error, formArgs } = useMcpApp((sc) => {
    if (sc.requestId) setRequestId(sc.requestId)
    else setLegacyCancelled(true)
  })

  const [submitted, setSubmitted] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [selectedOption, setSelectedOption] = useState<string | null>(null)

  useEffect(() => {
    if (!requestId) return
    try {
      const storedData = localStorage.getItem(`${STORAGE_KEY_PREFIX}${requestId}`)
      if (storedData) {
        const parsed = JSON.parse(storedData) as {
          submitted: boolean
          statusMessage: string | null
          selectedOption: string | null
        }
        if (parsed.submitted) {
          setSubmitted(true)
          setStatusMessage(parsed.statusMessage)
          setSelectedOption(parsed.selectedOption)
        }
      }
    } catch (err) {
      console.warn('[MCP] Failed to restore state from localStorage:', err)
    }
  }, [requestId])

  const handleSubmit = useCallback(async (
    value: string | null,
    action: SubmitAction,
    freeText?: string
  ) => {
    if (!app || submitted || !requestId) return

    setSubmitted(true)

    let responseText: string | undefined
    let newStatusMessage: string | null = null
    let newSelectedOption: string | null = null

    if (action === 'cancel') {
      responseText = undefined
      newStatusMessage = 'Cancelled'
    } else if (action === 'option' && freeText) {
      responseText = `${value}\n\nAdditional text: ${freeText}`
      newStatusMessage = `Selected: ${value} (with text: ${freeText})`
      newSelectedOption = value
    } else if (action === 'option') {
      responseText = value!
      newStatusMessage = `Selected: ${value}`
      newSelectedOption = value
    } else {
      responseText = value!
      newStatusMessage = `Submitted: ${value}`
    }

    setStatusMessage(newStatusMessage)
    setSelectedOption(newSelectedOption)

    try {
      localStorage.setItem(`${STORAGE_KEY_PREFIX}${requestId}`, JSON.stringify({
        submitted: true,
        statusMessage: newStatusMessage,
        selectedOption: newSelectedOption,
      }))
    } catch (err) {
      console.warn('[MCP] Failed to persist state to localStorage:', err)
    }

    try {
      await app.callServerTool({
        name: '__internal_do_not_use__submit_inline',
        arguments: {
          requestId,
          response: responseText,
          cancelled: action === 'cancel',
        },
      })
    } catch (err) {
      console.error('[MCP] Failed to store response:', err)
    }
  }, [submitted, app, requestId])

  if (error) {
    return <div className="form-container">Error: {error.message}</div>
  }

  if (!isConnected) {
    return (
      <div className="form-container">
        <p className="prompt">Loading...</p>
      </div>
    )
  }

  return (
    <InputForm
      formArgs={formArgs}
      onSubmit={handleSubmit}
      submitted={submitted || legacyCancelled}
      statusMessage={legacyCancelled ? 'Cancelled' : statusMessage}
      selectedOption={selectedOption}
      app={app}
    />
  )
}
