import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ServerResult } from '@modelcontextprotocol/sdk/types.js'
import { RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server'
import { z } from 'zod'

import { ToolWithHandler } from './types.js'
import { toJsonSchema } from './zod-utils.js'

// Get the directory of the current module
const __dirname = dirname(fileURLToPath(import.meta.url))

/**
 * Preprocess a value that some MCP clients (notably Cline) send as a JSON-stringified
 * string. Accepts:
 *   - the value as-is (correct client)
 *   - a JSON string that parses to the value (Cline, Claude Code, etc.)
 *   - the literal string "null" for nullable fields
 */
const coerceFromStringified = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((val) => {
    if (typeof val === 'string') {
      const trimmed = val.trim()
      if (trimmed === 'null') return null
      if (
        (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
        (trimmed.startsWith('{') && trimmed.endsWith('}'))
      ) {
        try {
          return JSON.parse(trimmed)
        } catch {
          return val
        }
      }
    }
    return val
  }, schema)

/**
 * Schema for user_input_quick_replies tool (MCP Apps quick-reply selector).
 * Options are required and there is no free-text affordance — a quick reply is
 * only a shorthand for typing; free text happens in the chat send box itself.
 */
const UserInputQuickRepliesSchema = z.object({
  prompt: z
    .string()
    .min(1, 'Prompt must not be empty')
    .describe('The question or prompt to display to the user'),
  title: coerceFromStringified(
    z
      .string()
      .nullable()
      .describe('Title for the quick-reply card, or null for no title'),
  ),
  options: coerceFromStringified(
    z
      .array(z.string())
      .min(1, 'At least one option is required')
      .describe(
        "String array of suggested replies (required). Clicking one places its text into the user's chat input box as a shorthand for typing. For 3/4+ items, prefix options with numbers or letters to auto-left-align.",
      ),
  ),
})

/**
 * Resource URI for the quick-replies UI. Distinct from the input-form URI so
 * the rendered view knows which tool invoked it without inspecting result
 * state — only the input form (blocking tool) touches localStorage.
 */
export const QUICK_REPLIES_FORM_URI = 'ui://user-input/quick-replies'

/**
 * Read the shared HTML bundle and select the quick-replies variant.
 * The same built single-file app serves both inline UIs; a flag injected
 * ahead of the bundle script tells it which variant to render.
 */
function readQuickRepliesHtml(): string {
  const htmlPath = join(__dirname, '..', 'ui', 'input-form.html')
  const html = readFileSync(htmlPath, 'utf-8')
  return html.replace(
    '<head>',
    '<head><script>window.__MCP_UI_VARIANT__ = "quick-replies"</script>',
  )
}

/**
 * Quick-replies tool: presents clickable reply options as a shorthand for the
 * user typing. Nothing waits server-side — the UI stages the clicked option in
 * the host's chat send box via the MCP Apps ui/message request, and the answer
 * arrives as the user's next chat message. For a blocking form with free-text
 * input, use user_input_inline__present_ui instead.
 */
export const USER_INPUT_QUICK_REPLIES_TOOL: ToolWithHandler = {
  name: 'user_input_quick_replies',
  description:
    "Display quick-reply option buttons — a shorthand for the user typing a reply (requires MCP Apps support). All params required: prompt (string), title (string or null), options (string array of suggested replies, at least one). Clicking an option places its text into the user's chat input box to review, edit and send; the answer arrives as the user's NEXT CHAT MESSAGE. After calling, stop generating so the UI isn't pushed up the chat. Not for free-text questions — ask those directly in chat (or use user_input_inline__present_ui for a blocking form).",
  inputSchema: toJsonSchema(UserInputQuickRepliesSchema),
  // UI metadata for MCP Apps integration
  _meta: {
    ui: {
      resourceUri: QUICK_REPLIES_FORM_URI,
    },
  },
  handler: async (args, _extra): Promise<ServerResult> => {
    const localArgs = UserInputQuickRepliesSchema.parse(args)

    const agentInstruction =
      'Quick-reply UI displayed. The user will send their response from the UI as their NEXT CHAT MESSAGE. Stop generating now so the quick-reply UI is not pushed up the chat.'

    return {
      content: [
        {
          type: 'text',
          text: agentInstruction,
        },
      ],
      structuredContent: {
        agentInstruction,
        prompt: localArgs.prompt,
        title: localArgs.title,
        options: localArgs.options,
        status: 'presented',
      },
    }
  },
}

/**
 * Resource configuration for the quick-replies UI.
 * Served alongside USER_INPUT_FORM_RESOURCE from the same built bundle.
 */
export const QUICK_REPLIES_FORM_RESOURCE = {
  name: 'Quick Replies Form',
  uri: QUICK_REPLIES_FORM_URI,
  description: 'Clickable reply options that pre-fill the chat input box',
  mimeType: RESOURCE_MIME_TYPE,
  getContents: () => ({
    contents: [
      {
        uri: QUICK_REPLIES_FORM_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: readQuickRepliesHtml(),
      },
    ],
  }),
}
