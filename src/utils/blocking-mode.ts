/**
 * Whether the inline MCP Apps tool runs in blocking mode.
 *
 * Controlled by the USER_INPUT_INLINE_BLOCKING env var ("true"/"1" → blocking).
 * Defaults to false: non-blocking mode, where the UI delivers the user's answer
 * via the MCP Apps ui/message request instead of the two-tool await pattern.
 */
export const isBlockingMode = (): boolean => {
  const v = process.env.USER_INPUT_INLINE_BLOCKING?.trim().toLowerCase()
  return v === 'true' || v === '1'
}
