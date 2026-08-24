/**
 * Electron dialog adapter: reads args from window.__ELECTRON_ARGS__ (injected
 * by lib/electron-main.cjs on did-finish-load), auto-resizes the window to
 * fit content, and delivers the result over IPC ('submit' / 'cancel').
 */

import { useState, useRef, useEffect, useCallback, useMemo } from 'react'

import { InputForm, type FormArgs, type SubmitAction } from './InputForm'

declare global {
  interface Window {
    __ELECTRON_ARGS__?: FormArgs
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

export function isElectronEnvironment(): boolean {
  return typeof window !== 'undefined' && (
    window.__ELECTRON_ARGS__ !== undefined || getIpcRenderer() !== null
  )
}

export function ElectronApp() {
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
