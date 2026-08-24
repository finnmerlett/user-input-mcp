/**
 * Quick-replies presentational card: split option buttons that stage text in
 * the chat send box, plus the standing/transient info hint. No free-text
 * section, no Cancel, no submitted latch — buttons stay clickable and the
 * last successfully staged option is highlighted.
 */

import { EditIcon } from './EditIcon'
import { PromptCard } from './PromptCard'
import { filterOptions, computeOptionLayout } from './optionLayout'
import type { FormArgs } from './InputForm'

interface QuickReplySelectorProps {
  formArgs: FormArgs
  /** Last successfully staged option (highlighted until remount) */
  selectedOption: string | null
  /** Which split-button segment staged it — drives the active/semi-active pairing */
  selectedVia: 'main' | 'edit' | null
  /** Standing/transient hint shown below the options */
  infoHint: string | null
  /** Stage an option: 'main' as-is, 'edit' with room for extra detail */
  onStage: (option: string, via: 'main' | 'edit') => void
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  app?: any
}

export function QuickReplySelector({ formArgs, selectedOption, selectedVia, infoHint, onStage, app }: QuickReplySelectorProps) {
  const { prompt, title, options } = formArgs

  const filteredOptions = filterOptions(options)
  const hasOptions = !!filteredOptions
  const { listLayout, leftAlign } = hasOptions
    ? computeOptionLayout(filteredOptions!)
    : { listLayout: false, leftAlign: false }

  return (
    <div className="form-container">
      <PromptCard title={title} prompt={prompt} app={app} />

      {hasOptions && (
        <div className={`options-container ${listLayout ? 'layout-list' : ''} ${leftAlign ? 'left-align' : ''}`}>
          {filteredOptions!.map((option) => (
            <div key={option} className="split-button">
              <button
                type="button"
                className={`split-main option-button ${selectedOption === option && selectedVia === 'main' ? 'active' : ''} ${selectedOption === option && selectedVia === 'edit' ? 'semi-active' : ''}`}
                onClick={() => onStage(option, 'main')}
              >
                {option}
              </button>
              <button
                type="button"
                className={`split-edit option-button ${selectedOption === option && selectedVia === 'edit' ? 'active' : ''} ${selectedOption === option && selectedVia === 'main' ? 'semi-active' : ''}`}
                onClick={() => onStage(option, 'edit')}
                aria-label={`Insert ${option} with space for extra details`}
              >
                <EditIcon />
              </button>
            </div>
          ))}
        </div>
      )}

      {infoHint && (
        <div className="info-hint">{infoHint}</div>
      )}
    </div>
  )
}
