/**
 * MCP Apps User Input Form - React Version
 *
 * One bundle, three variants:
 * - MCP Apps input form (blocking tool): uses @modelcontextprotocol/ext-apps/react hooks
 * - MCP Apps quick replies (non-blocking tool): same hooks, selected by an injected flag
 * - Electron dialog: reads args from window.__ELECTRON_ARGS__, communicates via IPC
 */

import { useState, useRef, useEffect, useCallback, useMemo } from 'react'
import { useApp, useHostStyles } from '@modelcontextprotocol/ext-apps/react'
import { marked } from 'marked'
import DOMPurify from 'dompurify'

marked.use({ breaks: true })

// Environment detection globals
declare global {
  interface Window {
    __ELECTRON_ARGS__?: FormArgs
    /** Injected ahead of the bundle by the quick-replies resource; absent
     * when served as the input-form resource (the blocking tool's UI) */
    __MCP_UI_VARIANT__?: string
  }
}

type IpcRenderer = {
  send(channel: string, ...args: unknown[]): void
}

// This UI config has no node types (browser DOM only); require is only ever
// present at runtime inside Electron's renderer, guarded by the typeof check
declare const require: ((id: string) => { ipcRenderer: IpcRenderer }) | undefined

function getIpcRenderer(): IpcRenderer | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (typeof require !== 'undefined') ? require('electron').ipcRenderer : null
  } catch {
    return null
  }
}

const EditIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M12 20H21M3.00003 20H4.67457C5.16376 20 5.40835 20 5.63852 19.9447C5.84259 19.8957 6.03768 19.8149 6.21663 19.7053C6.41846 19.5816 6.59141 19.4086 6.93732 19.0627L19.5001 6.49998C20.3285 5.67156 20.3285 4.32841 19.5001 3.49998C18.6716 2.67156 17.3285 2.67156 16.5001 3.49998L3.93729 16.0627C3.59139 16.4086 3.41843 16.5816 3.29475 16.7834C3.18509 16.9624 3.10428 17.1574 3.05529 17.3615C3.00003 17.5917 3.00003 17.8363 3.00003 18.3255V20Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
)

interface FormArgs {
  prompt?: string
  title?: string
  options?: string[]
  showAdditionalFreeInputButton?: boolean
}

// 'option-edit' is only emitted in choicesOnly (quick-replies) mode: the
// edit-pen segment stages the option with trailing blank lines for detail
type SubmitAction = 'option' | 'option-edit' | 'submit' | 'cancel'

function ElectronApp() {
  const ipc = useMemo(() => getIpcRenderer(), [])
  const [formArgs, setFormArgs] = useState<FormArgs>(window.__ELECTRON_ARGS__ ?? {})
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const sync = () => {
      if (window.__ELECTRON_ARGS__) setFormArgs(window.__ELECTRON_ARGS__)
    }
    // Args can land at any point relative to mount: before render (picked up
    // by the initial state), between render and this effect (picked up by the
    // sync call — returning early here would drop them and render a blank
    // dialog), or later (picked up by the event listener).
    sync()
    window.addEventListener('electron-args-ready', sync)
    return () => window.removeEventListener('electron-args-ready', sync)
  }, [])

  // Auto-resize window to fit content
  useEffect(() => {
    if (!ipc || !containerRef.current) return
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const height = Math.ceil(entry.contentRect.height) + 40 // body padding
        ipc.send('resize', height)
      }
    })
    observer.observe(containerRef.current)
    return () => observer.disconnect()
  }, [ipc])

  const handleSubmit = useCallback((value: string | null, action: SubmitAction, freeText?: string) => {
    if (!ipc) return
    if (action === 'cancel') {
      ipc.send('cancel')
      return
    }
    let responseText: string
    if (action === 'option' && freeText) {
      responseText = `${value}\n\nAdditional text: ${freeText}`
    } else {
      responseText = value!
    }
    ipc.send('submit', responseText)
  }, [ipc])

  return (
    <div ref={containerRef}>
      <InputForm
        formArgs={formArgs}
        onSubmit={handleSubmit}
      />
    </div>
  )
}

// Quick-replies info hint states
const STANDING_HINT = 'Click an option to insert text into the chat send box'
const STAGED_HINT = 'Response placed in the chat box — press Enter to send'
const SEND_REJECTED_HINT = "Couldn't insert into the chat box (it may already contain text)"
const SEND_FAILED_HINT = 'Could not reach the chat box — please type your reply in chat'

// Which inline UI this render serves — fixed by the tool call (each tool has
// its own resource URI), never inferred from result or storage state
type UiVariant = 'form' | 'quick-replies'

function McpAppsApp({ variant }: { variant: UiVariant }) {
  const quickReplies = variant === 'quick-replies'
  const [requestId, setRequestId] = useState<string | null>(null)
  // Legacy: results from the retired non-blocking mode of present_ui carry no
  // requestId (and never wrote a localStorage entry), so no response can be
  // collected — render them as the blocking form in its cancelled state
  const [legacyCancelled, setLegacyCancelled] = useState(false)
  const [formArgs, setFormArgs] = useState<FormArgs>({})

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
          const sc = result.structuredContent as {
            requestId?: string
            prompt?: string
            title?: string
            options?: string[]
            showAdditionalFreeInputButton?: boolean
          }
          if (!quickReplies) {
            if (sc.requestId) setRequestId(sc.requestId)
            else setLegacyCancelled(true)
          }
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

  // Diagnostic: hosts may or may not declare the ui/message capability (see
  // story 005) — log what this host reports so we can add a proper check later
  useEffect(() => {
    if (quickReplies && app && isConnected) {
      console.log('[MCP] Host capabilities:', app.getHostCapabilities())
    }
  }, [quickReplies, app, isConnected])

  const STORAGE_KEY_PREFIX = 'mcp-user-input-completed-'

  const [submitted, setSubmitted] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [selectedOption, setSelectedOption] = useState<string | null>(null)
  // Quick replies: which segment of the split button last staged
  // successfully — drives the active/semi-active highlight pairing
  const [selectedVia, setSelectedVia] = useState<'main' | 'edit' | null>(null)

  // Quick replies: hint override (staging confirmation or send failure),
  // persists until the next click or the app remounts — not time-based
  const [hintOverride, setHintOverride] = useState<string | null>(null)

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
    if (!app) return

    if (quickReplies) {
      // Nothing waits server-side: stage the choice in the host's chat input
      // via ui/message. The form stays interactive — the user can re-stage a
      // different option or discard the staged text and type their own reply.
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
          // Highlight the last successfully staged option and remember which
          // segment staged it (until remount — deliberately not persisted)
          setSelectedOption(value)
          setSelectedVia(action === 'option-edit' ? 'edit' : 'main')
        }
      } catch (err) {
        // Transport/protocol failure (timeout, connection lost, method
        // unsupported by host) — distinct from an explicit host rejection
        console.error('[MCP] Failed to send message (transport error):', err)
        setHintOverride(SEND_FAILED_HINT)
      }
      return
    }

    if (submitted || !requestId) return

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
  }, [submitted, app, requestId, quickReplies])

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
      selectedVia={selectedVia}
      choicesOnly={quickReplies}
      infoHint={quickReplies ? (hintOverride ?? STANDING_HINT) : null}
      app={app}
    />
  )
}

interface InputFormProps {
  formArgs: FormArgs
  onSubmit: (value: string | null, action: SubmitAction, freeText?: string) => void
  submitted?: boolean
  statusMessage?: string | null
  selectedOption?: string | null
  /** Quick replies: which split-button segment last staged successfully */
  selectedVia?: 'main' | 'edit' | null
  /** Quick replies: split-button choices only — no "Other..." button,
   * textarea, Submit or Cancel, and no submitted latch. Main segment stages
   * the quoted option; edit segment stages it with blank lines for detail. */
  choicesOnly?: boolean
  /** Quick replies: standing/transient hint shown below the options */
  infoHint?: string | null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  app?: any
}

function InputForm({ formArgs, onSubmit, submitted = false, statusMessage = null, selectedOption = null, selectedVia = null, choicesOnly = false, infoHint = null, app }: InputFormProps) {
  const [localSubmitted, setLocalSubmitted] = useState(false)
  const isSubmitted = submitted || localSubmitted

  const [inputSectionOpen, setInputSectionOpen] = useState(false)
  const [textValue, setTextValue] = useState('')
  const [inputSource, setInputSource] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const { prompt, title, options, showAdditionalFreeInputButton } = formArgs

  const filteredOptions = useMemo(() => {
    if (!options || !Array.isArray(options)) return undefined
    const filtered = options.filter(opt => !/^something else[.]*$/i.test(opt))
    return filtered.length > 0 ? filtered : undefined
  }, [options])

  const hasOptions = filteredOptions && filteredOptions.length > 0

  const promptHtmlSafe = useMemo(() => {
    let text = prompt || 'Please provide your input:'
    text = text.replace(/\\n/g, '\n')
    const rawHtml = marked.parse(text) as string
    const cleanHtml = DOMPurify.sanitize(rawHtml)
    return cleanHtml.replace(/<a /gi, '<a target="_blank" rel="noopener noreferrer" ')
  }, [prompt])

  const submittedWithText = isSubmitted && statusMessage !== null && statusMessage.includes('with text:')

  const useListLayout = hasOptions && (() => {
    const allLabels = choicesOnly ? [...filteredOptions!] : [...filteredOptions!, 'Something else...']
    const maxLen = Math.max(...allLabels.map(l => l.length))
    const totalChars = allLabels.reduce((sum, l) => sum + l.length, 0)
    return maxLen > 25 || allLabels.length > 4 || totalChars > 50
  })()

  const useLeftAlign = useListLayout && hasOptions && (() => {
    const numberPrefixCount = filteredOptions!.filter(opt => {
      const isStandard = /^\s*\d+\s*[.):-]\s*/.test(opt)
      const isBracketed = /^\s*\[\s*\d+\s*\]\s*/.test(opt)
      return isStandard || isBracketed
    }).length

    const letterPrefixCount = filteredOptions!.filter(opt => {
      const isStandard = /^\s*[a-zA-Z]\s*[.):-]\s*/.test(opt)
      const isBracketed = /^\s*\[\s*[a-zA-Z]\s*\]\s*/.test(opt)
      return isStandard || isBracketed
    }).length

    return numberPrefixCount >= 2 || letterPrefixCount >= 2
  })()

  useEffect(() => {
    if (choicesOnly) return
    // Wait for tool-input args before deciding — formArgs starts empty on
    // mount, which would otherwise look like "no options" and flash the
    // free-text input open before the real args (and mode) arrive.
    if (!prompt) return
    if (!hasOptions) {
      setInputSectionOpen(true)
      setInputSource('other')
    } else {
      setInputSectionOpen(false)
    }
  }, [hasOptions, choicesOnly, prompt])

  useEffect(() => {
    if (inputSectionOpen && textareaRef.current) {
      textareaRef.current.focus()
    }
  }, [inputSectionOpen])

  const handleTextareaChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setTextValue(e.target.value)
    const textarea = e.target
    textarea.style.height = '32px'
    textarea.style.overflow = 'hidden'
    const scrollHeight = textarea.scrollHeight
    if (scrollHeight > 32) {
      textarea.style.height = Math.min(scrollHeight, 200) + 'px'
    }
    if (scrollHeight > 200) {
      textarea.style.overflow = 'auto'
    }
  }

  const doSubmit = useCallback((value: string | null, action: SubmitAction, freeText?: string) => {
    if (isSubmitted) return
    // choicesOnly: no submitted latch — the user may stage a different option
    if (!choicesOnly) setLocalSubmitted(true)
    onSubmit(value, action, freeText)
  }, [isSubmitted, choicesOnly, onSubmit])

  const handleOptionClick = (option: string) => {
    const freeText = inputSectionOpen ? textValue.trim() : undefined
    setInputSectionOpen(false)
    setInputSource(null)
    doSubmit(option, 'option', freeText || undefined)
  }

  const handleSubmit = () => {
    const value = textValue.trim()
    if (!value) {
      textareaRef.current?.focus()
      return
    }
    if (inputSource && inputSource !== 'other') {
      const option = inputSource
      setInputSectionOpen(false)
      setInputSource(null)
      doSubmit(option, 'option', value)
    } else {
      setInputSectionOpen(false)
      setInputSource(null)
      doSubmit(value, 'submit', undefined)
    }
  }

  const handleCancel = () => {
    setInputSectionOpen(false)
    setInputSource(null)
    doSubmit(null, 'cancel', undefined)
  }

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter') {
      if (e.shiftKey) return
      e.preventDefault()
      handleSubmit()
    }
  }

  const toggleInputFromEdit = (option: string) => {
    if (inputSectionOpen && inputSource === option) {
      setInputSectionOpen(false)
      setInputSource(null)
    } else {
      setInputSectionOpen(true)
      setInputSource(option)
    }
  }

  const toggleInputFromOther = () => {
    if (inputSectionOpen && inputSource === 'other') {
      setInputSectionOpen(false)
      setInputSource(null)
    } else {
      setInputSectionOpen(true)
      setInputSource('other')
    }
  }

  return (
    <div className={`form-container ${isSubmitted ? 'disabled' : ''}`}>
      {title && <h2 className="title">{title}</h2>}
      <div
        className="prompt"
        dangerouslySetInnerHTML={{ __html: promptHtmlSafe }}
        onClick={(e) => {
          const target = e.target as HTMLElement
          const anchor = target.closest('a')
          if (anchor && anchor.href) {
            e.preventDefault()
            if (app) {
              app.openLink({ url: anchor.href }).catch(() => {
                window.open(anchor.href, '_blank', 'noopener,noreferrer')
              })
            } else {
              window.open(anchor.href, '_blank', 'noopener,noreferrer')
            }
          }
        }}
      />

      {(hasOptions || (!isSubmitted && !choicesOnly)) && (
        <div className={`options-container ${useListLayout ? 'layout-list' : ''} ${useLeftAlign ? 'left-align' : ''}`}>
          {hasOptions && filteredOptions!.map((option) => (
            choicesOnly ? (
              <div key={option} className="split-button">
                <button
                  type="button"
                  className={`split-main option-button ${selectedOption === option && selectedVia === 'main' ? 'active' : ''} ${selectedOption === option && selectedVia === 'edit' ? 'semi-active' : ''}`}
                  onClick={() => doSubmit(option, 'option')}
                >
                  {option}
                </button>
                <button
                  type="button"
                  className={`split-edit option-button ${selectedOption === option && selectedVia === 'edit' ? 'active' : ''} ${selectedOption === option && selectedVia === 'main' ? 'semi-active' : ''}`}
                  onClick={() => doSubmit(option, 'option-edit')}
                  aria-label={`Insert ${option} with space for extra details`}
                >
                  <EditIcon />
                </button>
              </div>
            ) : (
              <div key={option} className="split-button">
                <button
                  type="button"
                  className={`split-main option-button ${selectedOption === option && !submittedWithText ? 'active' : ''} ${(inputSource === option && inputSectionOpen) || (selectedOption === option && submittedWithText) ? 'semi-active' : ''}`}
                  onClick={() => handleOptionClick(option)}
                  disabled={isSubmitted}
                >
                  {option}
                </button>
                <button
                  type="button"
                  className={`split-edit option-button ${(inputSource === option && inputSectionOpen) || (selectedOption === option && submittedWithText) ? 'active' : ''} ${selectedOption === option && !submittedWithText ? 'semi-active' : ''}`}
                  onClick={() => toggleInputFromEdit(option)}
                  disabled={isSubmitted}
                  aria-label={`Add text to ${option}`}
                >
                  <EditIcon />
                </button>
              </div>
            )
          ))}

          {hasOptions && !choicesOnly && showAdditionalFreeInputButton !== false && (
            <button
              type="button"
              className={`option-button something-else-btn ${(inputSectionOpen && inputSource === 'other') || (isSubmitted && !selectedOption && statusMessage && statusMessage !== 'Cancelled') ? 'active' : ''}`}
              onClick={toggleInputFromOther}
              disabled={isSubmitted}
              aria-label="Something else"
            >
              {useListLayout && <>Something else...&nbsp;</>}{!useListLayout && <>Other...&nbsp;</>}<EditIcon />
            </button>
          )}

          {!choicesOnly && <div className="cancel-spacer" />}

          {!inputSectionOpen && !isSubmitted && !choicesOnly && (
            <button
              type="button"
              className="option-button cancel-btn"
              onClick={handleCancel}
            >
              Cancel
            </button>
          )}
        </div>
      )}

      {infoHint && (
        <div className="info-hint">{infoHint}</div>
      )}

      {inputSectionOpen && !isSubmitted && (
        <div className="input-section">
          <div className="textarea-container">
            <textarea
              ref={textareaRef}
              value={textValue}
              onChange={handleTextareaChange}
              onKeyDown={handleTextareaKeyDown}
              placeholder={inputSource && inputSource !== 'other' ? 'Add additional details...' : 'Type your response...'}
              aria-label="Your response"
              rows={1}
            />
          </div>

          <div className="button-container">
            <button
              type="button"
              className="option-button cancel-btn"
              onClick={handleCancel}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleSubmit}
            >
              Submit
            </button>
          </div>
        </div>
      )}

      {statusMessage && (
        <div className="selected-option">{statusMessage}</div>
      )}
    </div>
  )
}

export default function App() {
  const isElectron = typeof window !== 'undefined' && (
    window.__ELECTRON_ARGS__ !== undefined || getIpcRenderer() !== null
  )

  if (isElectron) return <ElectronApp />
  return (
    <McpAppsApp
      variant={window.__MCP_UI_VARIANT__ === 'quick-replies' ? 'quick-replies' : 'form'}
    />
  )
}
