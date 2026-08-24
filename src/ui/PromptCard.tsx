/**
 * Title + markdown prompt shared by every variant: parses the prompt as
 * markdown, sanitizes it, and routes link clicks through the host's openLink
 * when an MCP app is available (falling back to window.open).
 */

import { useMemo } from 'react'
import { marked } from 'marked'
import DOMPurify from 'dompurify'

marked.use({ breaks: true })

interface PromptCardProps {
  title?: string
  prompt?: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  app?: any
}

export function PromptCard({ title, prompt, app }: PromptCardProps) {
  const promptHtmlSafe = useMemo(() => {
    let text = prompt || 'Please provide your input:'
    text = text.replace(/\\n/g, '\n')
    const rawHtml = marked.parse(text) as string
    const cleanHtml = DOMPurify.sanitize(rawHtml)
    return cleanHtml.replace(/<a /gi, '<a target="_blank" rel="noopener noreferrer" ')
  }, [prompt])

  return (
    <>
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
    </>
  )
}
