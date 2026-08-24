/**
 * Shared presentational form: title, markdown prompt, split option buttons,
 * free-text section, and status line. Rendered by all three adapters
 * (ElectronApp, McpFormApp, McpQuickRepliesApp) — behaviour differences are
 * driven entirely through props.
 */

import { useState, useRef, useEffect, useCallback, useMemo } from 'react'
import { marked } from 'marked'
import DOMPurify from 'dompurify'

marked.use({ breaks: true })

export interface FormArgs {
  prompt?: string
  title?: string
  options?: string[]
  showAdditionalFreeInputButton?: boolean
}

// 'option-edit' is only emitted in choicesOnly (quick-replies) mode: the
// edit-pen segment stages the option with trailing blank lines for detail
export type SubmitAction = 'option' | 'option-edit' | 'submit' | 'cancel'

const EditIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M12 20H21M3.00003 20H4.67457C5.16376 20 5.40835 20 5.63852 19.9447C5.84259 19.8957 6.03768 19.8149 6.21663 19.7053C6.41846 19.5816 6.59141 19.4086 6.93732 19.0627L19.5001 6.49998C20.3285 5.67156 20.3285 4.32841 19.5001 3.49998C18.6716 2.67156 17.3285 2.67156 16.5001 3.49998L3.93729 16.0627C3.59139 16.4086 3.41843 16.5816 3.29475 16.7834C3.18509 16.9624 3.10428 17.1574 3.05529 17.3615C3.00003 17.5917 3.00003 17.8363 3.00003 18.3255V20Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
)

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

export function InputForm({ formArgs, onSubmit, submitted = false, statusMessage = null, selectedOption = null, selectedVia = null, choicesOnly = false, infoHint = null, app }: InputFormProps) {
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
