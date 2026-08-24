/**
 * Quick-replies adapter (user_input_quick_replies): nothing waits server-side.
 * Clicking an option stages its text in the host's chat send box via the MCP
 * Apps ui/message request; the user's answer arrives as their next chat
 * message. Buttons never disable, nothing is persisted, and no localStorage
 * is touched.
 */

import { useState, useEffect, useCallback } from 'react'

import { InputForm, type SubmitAction } from './InputForm'
import { useMcpApp } from './useMcpApp'

// Info hint states
const STANDING_HINT = 'Click an option to insert text into the chat send box'
const STAGED_HINT = 'Response placed in the chat box — press Enter to send'
const SEND_REJECTED_HINT = "Couldn't insert into the chat box (it may already contain text)"
const SEND_FAILED_HINT = 'Could not reach the chat box — please type your reply in chat'

export function McpQuickRepliesApp() {
  const { app, isConnected, error, formArgs } = useMcpApp()

  // Last successfully staged option and which segment of the split button
  // staged it — drives the active/semi-active highlight pairing. Held until
  // remount — deliberately not persisted.
  const [selectedOption, setSelectedOption] = useState<string | null>(null)
  const [selectedVia, setSelectedVia] = useState<'main' | 'edit' | null>(null)

  // Hint override (staging confirmation or send failure), persists until the
  // next click or the app remounts — not time-based
  const [hintOverride, setHintOverride] = useState<string | null>(null)

  // Diagnostic: hosts may or may not declare the ui/message capability (see
  // story 005) — log what this host reports so we can add a proper check later
  useEffect(() => {
    if (app && isConnected) {
      console.log('[MCP] Host capabilities:', app.getHostCapabilities())
    }
  }, [app, isConnected])

  const handleSubmit = useCallback(async (
    value: string | null,
    action: SubmitAction,
  ) => {
    if (!app) return
    // Stage the choice in the host's chat input via ui/message. The form
    // stays interactive — the user can re-stage a different option or
    // discard the staged text and type their own reply.
    if ((action !== 'option' && action !== 'option-edit') || !value) return
    // Stage as a markdown blockquote; the edit-pen segment adds a blank
    // line after it so the send box is prepped for extra detail below
    const quoted = value.split('\n').map((line) => `> ${line}`).join('\n')
    const quotedText = action === 'option-edit' ? quoted + '\n\n' : quoted
    try {
      const result = await app.sendMessage({
        role: 'user',
        content: [{ type: 'text', text: quotedText }],
      })
      if (result?.isError) {
        // Host explicitly rejected the message (e.g. VS Code declines to
        // overwrite a non-empty chat send box) — logged in full since the
        // spec only guarantees `isError`, no reason code. A previously
        // staged option keeps its highlight.
        console.error('[MCP] Host rejected sendMessage:', result)
        setHintOverride(SEND_REJECTED_HINT)
      } else {
        setHintOverride(STAGED_HINT)
        setSelectedOption(value)
        setSelectedVia(action === 'option-edit' ? 'edit' : 'main')
      }
    } catch (err) {
      // Transport/protocol failure (timeout, connection lost, method
      // unsupported by host) — distinct from an explicit host rejection
      console.error('[MCP] Failed to send message (transport error):', err)
      setHintOverride(SEND_FAILED_HINT)
    }
  }, [app])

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
      selectedOption={selectedOption}
      selectedVia={selectedVia}
      choicesOnly
      infoHint={hintOverride ?? STANDING_HINT}
      app={app}
    />
  )
}
