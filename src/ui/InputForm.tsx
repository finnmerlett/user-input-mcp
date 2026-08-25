/**
 * Shared presentational form for the blocking variants (Electron dialog and
 * the blocking inline tool): split option buttons with edit pens, an optional
 * "Other..." free-text affordance, Submit/Cancel, a submitted latch, and the
 * status line. The quick-replies UI is QuickReplySelector, not this.
 */

import { useState, useRef, useEffect, useCallback } from 'react'

import { EditIcon } from './EditIcon'
import { PromptCard } from './PromptCard'
import { filterOptions, computeOptionLayout } from './optionLayout'

export interface FormArgs {
  prompt?: string
  title?: string
  options?: string[]
  showAdditionalFreeInputButton?: boolean
}

export type SubmitAction = 'option' | 'submit' | 'cancel'

interface InputFormProps {
  formArgs: FormArgs
  onSubmit: (value: string | null, action: SubmitAction, freeText?: string) => void
  submitted?: boolean
  statusMessage?: string | null
  selectedOption?: string | null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  app?: any
}

export function InputForm({ formArgs, onSubmit, submitted = false, statusMessage = null, selectedOption = null, app }: InputFormProps) {
  const [localSubmitted, setLocalSubmitted] = useState(false)
  const isSubmitted = submitted || localSubmitted

  const [inputSectionOpen, setInputSectionOpen] = useState(false)
  const [textValue, setTextValue] = useState('')
  const [inputSource, setInputSource] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const { prompt, title, options, showAdditionalFreeInputButton } = formArgs

  const filteredOptions = filterOptions(options)
  const hasOptions = !!filteredOptions

  const { listLayout, leftAlign } = hasOptions
    ? computeOptionLayout(filteredOptions!, ['Something else...'])
    : { listLayout: false, leftAlign: false }

  const submittedWithText = isSubmitted && statusMessage !== null && statusMessage.includes('with text:')

  useEffect(() => {
    // Wait for tool-input args before deciding — formArgs starts empty on
    // mount, which would otherwise look like "no options" and flash the
    // free-text input open before the real args arrive.
    if (!prompt) return
    if (!hasOptions) {
      setInputSectionOpen(true)
      setInputSource('other')
    } else {
      setInputSectionOpen(false)
    }
  }, [hasOptions, prompt])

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
    setLocalSubmitted(true)
    onSubmit(value, action, freeText)
  }, [isSubmitted, onSubmit])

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
    // Back out one level at a time: when the free-text section was opened by
    // pressing an option's edit pen or the "Other..." button, Cancel just
    // unpresses it. Only a Cancel with nothing pressed cancels the whole
    // request. (In free-text-only mode the section auto-opens without any
    // press, so Cancel there falls through to the real cancel.)
    if (inputSectionOpen && hasOptions) {
      setInputSectionOpen(false)
      setInputSource(null)
      return
    }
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
      <PromptCard title={title} prompt={prompt} app={app} />

      {(hasOptions || !isSubmitted) && (
        <div className={`options-container ${listLayout ? 'layout-list' : ''} ${leftAlign ? 'left-align' : ''}`}>
          {hasOptions && filteredOptions!.map((option) => (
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
          ))}

          {hasOptions && showAdditionalFreeInputButton !== false && (
            <button
              type="button"
              className={`option-button something-else-btn ${(inputSectionOpen && inputSource === 'other') || (isSubmitted && !selectedOption && statusMessage && statusMessage !== 'Cancelled') ? 'active' : ''}`}
              onClick={toggleInputFromOther}
              disabled={isSubmitted}
              aria-label="Something else"
            >
              {listLayout && <>Something else...&nbsp;</>}{!listLayout && <>Other...&nbsp;</>}<EditIcon />
            </button>
          )}

          <div className="cancel-spacer" />

          {!inputSectionOpen && !isSubmitted && (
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
