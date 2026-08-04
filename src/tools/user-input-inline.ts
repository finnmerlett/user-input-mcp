import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import type { ServerResult } from '@modelcontextprotocol/sdk/types.js'
import { RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server'
import { z } from 'zod'

import { ToolWithHandler } from './types.js'
import { toJsonSchema } from './zod-utils.js'
import { isBlockingMode } from '../utils/blocking-mode.js'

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

const coerceBoolean = z.preprocess((val) => {
  if (typeof val === 'string') {
    if (val === 'true') return true
    if (val === 'false') return false
  }
  return val
}, z.boolean())

/**
 * Schema for user_input_inline__present_ui tool (MCP Apps inline UI)
 */
const UserInputInlineSchema = z.object({
  prompt: z
    .string()
    .min(1, 'Prompt must not be empty')
    .describe('The question or prompt to display to the user'),
  title: coerceFromStringified(
    z
      .string()
      .nullable()
      .describe('Title for the input form, or null for no title'),
  ),
  options: coerceFromStringified(
    z
      .array(z.string())
      .nullable()
      .describe(
        'String array of choices, or null for free-text only. User can also add custom free text to any choice. For 3/4+ items, prefix options with numbers or letters to auto-left-align.',
      ),
  ),
  showAdditionalFreeInputButton: coerceBoolean.describe(
    'Show an extra "Other..." option for pure free-text entry. Set true rather than adding your own "Other"-style item in options.',
  ),
})

/**
 * Schema for user_input_inline__present_ui in non-blocking mode.
 * Pure multi-choice selector: options are required, and there is no
 * showAdditionalFreeInputButton — free text happens in the chat send box.
 */
const UserInputInlineNonBlockingSchema = z.object({
  prompt: z
    .string()
    .min(1, 'Prompt must not be empty')
    .describe('The question or prompt to display to the user'),
  title: coerceFromStringified(
    z
      .string()
      .nullable()
      .describe('Title for the input form, or null for no title'),
  ),
  options: coerceFromStringified(
    z
      .array(z.string())
      .min(1, 'At least one option is required')
      .describe(
        "String array of choices (required). Clicking a choice places its text into the user's chat input box to send. For 3/4+ items, prefix options with numbers or letters to auto-left-align.",
      ),
  ),
})

/**
 * Schema for user_input_inline__await_presented_ui tool
 */
const AwaitInlineResponseSchema = z.object({
  requestId: z
    .uuid('Request ID must be a valid UUID')
    .describe('The requestId returned by user_input_inline__present_ui'),
})

/**
 * Schema for __internal_do_not_use__submit_inline tool
 */
const InternalInlineSubmitSchema = z.object({
  requestId: z
    .string()
    .uuid('Request ID must be a valid UUID')
    .describe('The unique request ID from the user_input_inline__present_ui call'),
  response: z.string().optional().describe("The user's response text"),
  cancelled: z.boolean().optional().describe('Whether the user cancelled the input request'),
})

/**
 * In-memory storage for pending user responses.
 * Maps requestId -> { response?: string, cancelled?: boolean, resolved: boolean }
 */
interface PendingRequest {
  response?: string
  cancelled?: boolean
  resolved: boolean
  resolvers: Array<(value: { response?: string; cancelled?: boolean }) => void>
}

const pendingRequests = new Map<string, PendingRequest>()

// Optional timeout in milliseconds (no default - user can cancel via stop button)
// Can be overridden via USER_INPUT_TIMEOUT_MINUTES environment variable
const getTimeoutMs = (): number | undefined => {
  const envTimeout = process.env.USER_INPUT_TIMEOUT_MINUTES
  if (envTimeout) {
    const minutes = parseInt(envTimeout, 10)
    if (!isNaN(minutes) && minutes > 0) {
      return minutes * 60 * 1000
    }
  }
  return undefined // No timeout by default
}

/**
 * Store a response for a pending request.
 * Called by the UI via __internal__submit_ui_response tool.
 */
export function storeResponse(
  requestId: string,
  response: string | undefined,
  cancelled: boolean,
): boolean {
  const pending = pendingRequests.get(requestId)
  if (!pending) {
    // Create entry if it doesn't exist (UI submitted before await was called)
    pendingRequests.set(requestId, {
      response,
      cancelled,
      resolved: true,
      resolvers: [],
    })
    return true
  }

  // Store the response
  pending.response = response
  pending.cancelled = cancelled
  pending.resolved = true

  // Notify any waiting resolvers
  for (const resolve of pending.resolvers) {
    resolve({ response, cancelled })
  }
  pending.resolvers = []

  return true
}

/**
 * Wait for a response from the UI.
 * Called by user_input_inline__await_presented_ui tool.
 */
export function waitForResponse(
  requestId: string,
  timeoutMs?: number,
): Promise<{ response?: string; cancelled?: boolean }> {
  return new Promise((resolve, reject) => {
    const pending = pendingRequests.get(requestId)

    // If already resolved, return immediately
    if (pending?.resolved) {
      resolve({ response: pending.response, cancelled: pending.cancelled })
      return
    }

    // Create or update pending entry
    if (!pending) {
      pendingRequests.set(requestId, {
        resolved: false,
        resolvers: [resolve],
      })
    } else {
      pending.resolvers.push(resolve)
    }

    // Set timeout only if specified
    if (timeoutMs && timeoutMs > 0) {
      setTimeout(() => {
        const p = pendingRequests.get(requestId)
        if (p && !p.resolved) {
          // Remove this resolver and clean up the pending request to avoid leaks
          p.resolvers = p.resolvers.filter((r) => r !== resolve)
          pendingRequests.delete(requestId)
          reject(new Error('Timeout waiting for user response'))
        }
      }, timeoutMs)
    }
  })
}

/**
 * Resource URI for the user input form UI
 */
export const USER_INPUT_FORM_URI = 'ui://user-input/input-form'

/**
 * Read the HTML form file from disk.
 * The file is located relative to the built output directory.
 */
function readInputFormHtml(): string {
  // In the build output, the HTML file is at ../ui/input-form.html relative to tools/
  const htmlPath = join(__dirname, '..', 'ui', 'input-form.html')
  return readFileSync(htmlPath, 'utf-8')
}

const BLOCKING_DESCRIPTION =
  'Display an inline interactive form to collect user input via rich inline UI (requires MCP Apps support). All params required: prompt (string), title (string or null), options (string array of choices or null for free-text only), showAdditionalFreeInputButton (bool — show an extra "Other..." option for pure free-text entry). After calling, you MUST call user_input_inline__await_presented_ui with the returned requestId.'

const NON_BLOCKING_DESCRIPTION =
  "Display inline multiple-choice buttons to collect user input (requires MCP Apps support). All params required: prompt (string), title (string or null), options (string array of choices, at least one). Clicking a choice places its text into the user's chat input box; their answer arrives as their NEXT CHAT MESSAGE. After calling, you may finish one or two quick tasks, but wrap up and stop generating soon so the UI is not pushed far up the chat — or stop immediately if there is nothing pressing. For free-text questions, do not use this tool — ask directly in chat."

/**
 * Handler for non-blocking mode: nothing waits server-side. The UI delivers
 * the user's choice via the MCP Apps ui/message request, so the response
 * arrives as the user's next chat message.
 */
async function presentUiNonBlocking(args: unknown): Promise<ServerResult> {
  const localArgs = UserInputInlineNonBlockingSchema.parse(args)

  const agentInstruction =
    'Input UI displayed. The user will send their response from the UI as their NEXT CHAT MESSAGE. You may finish one or two quick tasks in the meantime, but wrap up and stop generating soon so the input UI is not pushed far up the chat — or stop immediately if there is nothing pressing.'

  return {
    content: [
      {
        type: 'text',
        text: agentInstruction,
      },
    ],
    structuredContent: {
      agentInstruction,
      blocking: false,
      prompt: localArgs.prompt,
      title: localArgs.title,
      options: localArgs.options,
      status: 'presented',
    },
  }
}

/**
 * Handler for blocking mode: the two-tool await pattern from story 001.
 */
async function presentUiBlocking(args: unknown): Promise<ServerResult> {
  // Validate input with Zod
  const localArgs = UserInputInlineSchema.parse(args)

  // Generate a unique request ID for this input request
  const requestId = randomUUID()

  // Initialize the pending request entry
  pendingRequests.set(requestId, {
    resolved: false,
    resolvers: [],
  })

  // Return the parameters including requestId for the UI
  // The UI will display the form and call __internal_do_not_use__submit_inline when user submits
  // The agent should then call user_input_inline__await_presented_ui(requestId) to get the response
  return {
    content: [
      {
        type: 'text',
        text: `Input UI displayed. IMPORTANT: you MUST NOW call the user-input mcp tool user_input_inline__await_presented_ui IMMEDIATELY with requestId: ${requestId}. DO NOT SKIP THIS STEP.`,
      },
    ],
    structuredContent: {
      agentInstruction: `Input UI displayed. IMPORTANT: you MUST NOW call the user-input mcp tool user_input_inline__await_presented_ui IMMEDIATELY with requestId: ${requestId}. DO NOT SKIP THIS STEP.`,
      requestId,
      blocking: true,
      prompt: localArgs.prompt,
      title: localArgs.title,
      options: localArgs.options,
      showAdditionalFreeInputButton: localArgs.showAdditionalFreeInputButton,
      status: 'pending',
    },
  }
}

/**
 * MCP Apps-based user input tool.
 * Displays an interactive form UI for collecting user input.
 * Mode (blocking vs non-blocking) is fixed at startup via USER_INPUT_INLINE_BLOCKING.
 */
export const USER_INPUT_INLINE_TOOL: ToolWithHandler = {
  name: 'user_input_inline__present_ui',
  description: isBlockingMode() ? BLOCKING_DESCRIPTION : NON_BLOCKING_DESCRIPTION,
  inputSchema: toJsonSchema(
    isBlockingMode() ? UserInputInlineSchema : UserInputInlineNonBlockingSchema,
  ),
  // UI metadata for MCP Apps integration
  _meta: {
    ui: {
      resourceUri: USER_INPUT_FORM_URI,
    },
  },
  handler: async (args, _extra): Promise<ServerResult> =>
    isBlockingMode() ? presentUiBlocking(args) : presentUiNonBlocking(args),
}

/**
 * Internal tool for the UI to store user responses.
 * Called by the MCP Apps UI when the user submits their input.
 * This stores the response in memory for user_input_inline__await_presented_ui to retrieve.
 */
export const _SUBMIT_INLINE_RESPONSE_TOOL: ToolWithHandler = {
  name: '__internal_do_not_use__submit_inline',
  description: 'Internal tool for MCP Apps UI to store user responses. Do not call directly.',
  inputSchema: toJsonSchema(InternalInlineSubmitSchema),
  handler: async (args, _extra): Promise<ServerResult> => {
    // Validate input with Zod
    const { requestId, response, cancelled } = InternalInlineSubmitSchema.parse(args)

    storeResponse(requestId, response, cancelled ?? false)

    return {
      content: [
        {
          type: 'text',
          text: 'Response stored',
        },
      ],
    }
  },
}

/**
 * Tool for the agent to await user response.
 * This blocks until the user submits their input via the UI.
 */
export const AWAIT_INLINE_RESPONSE_TOOL: ToolWithHandler = {
  name: 'user_input_inline__await_presented_ui',
  description:
    'Retrieves the user\'s response from a user_input_inline__present_ui call. Params: requestId (required). Blocks until the user submits.',
  inputSchema: toJsonSchema(AwaitInlineResponseSchema),
  handler: async (args, _extra): Promise<ServerResult> => {
    // Validate input with Zod
    const { requestId } = AwaitInlineResponseSchema.parse(args)

    try {
      const result = await waitForResponse(requestId, getTimeoutMs())

      // Clean up the pending request
      pendingRequests.delete(requestId)

      if (result.cancelled) {
        return {
          content: [
            {
              type: 'text',
              text: '[User cancelled the input request]',
            },
          ],
          structuredContent: {
            requestId,
            cancelled: true,
            response: null,
          },
        }
      }

      return {
        content: [
          {
            type: 'text',
            text: result.response ?? '',
          },
        ],
        structuredContent: {
          requestId,
          cancelled: false,
          response: result.response,
        },
      }
    } catch (error) {
      // Clean up on error
      pendingRequests.delete(requestId)

      return {
        content: [
          {
            type: 'text',
            text: `[Error: ${error instanceof Error ? error.message : String(error)}]`,
          },
        ],
        isError: true,
      }
    }
  },
}

/**
 * Resource configuration for the user input form UI.
 * Use this with registerAppResource from @modelcontextprotocol/ext-apps/server
 */
export const USER_INPUT_FORM_RESOURCE = {
  name: 'User Input Form',
  uri: USER_INPUT_FORM_URI,
  description: 'Interactive form for collecting user input',
  mimeType: RESOURCE_MIME_TYPE,
  getContents: () => ({
    contents: [
      {
        uri: USER_INPUT_FORM_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: readInputFormHtml(),
      },
    ],
  }),
}
