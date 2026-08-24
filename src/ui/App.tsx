/**
 * Entry switch for the shared UI bundle. One build, three adapters:
 * - ElectronApp: the user_input_dialog window (args via IPC)
 * - McpFormApp: the blocking inline tool's form (input-form resource)
 * - McpQuickRepliesApp: the quick-replies selector, chosen by the flag the
 *   quick-replies resource injects ahead of the bundle
 */

import { ElectronApp, isElectronEnvironment } from './ElectronApp'
import { McpFormApp } from './McpFormApp'
import { McpQuickRepliesApp } from './McpQuickRepliesApp'

declare global {
  interface Window {
    /** Injected ahead of the bundle by the quick-replies resource; absent
     * when served as the input-form resource (the blocking tool's UI) */
    __MCP_UI_VARIANT__?: string
  }
}

export default function App() {
  if (isElectronEnvironment()) return <ElectronApp />
  if (window.__MCP_UI_VARIANT__ === 'quick-replies') return <McpQuickRepliesApp />
  return <McpFormApp />
}
