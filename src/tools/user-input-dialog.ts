
import { spawn, execSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'url'
import { z } from 'zod'

import { ServerResult } from "@modelcontextprotocol/sdk/types.js";

import type { ToolWithHandler } from "./types.js";
import { toJsonSchema } from './zod-utils.js'

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/**
 * Finds the Electron binary path.
 * Checks local node_modules first, then global. Downloads the binary on first use if needed.
 */
function findElectronPath(): string {
  // Check locations in order: local node_modules (dependency), then global
  const candidates: string[] = []

  // Local node_modules (when electron is a dependency)
  candidates.push(join(__dirname, '..', '..', 'node_modules', 'electron'))

  // Global node_modules
  try {
    const globalRoot = execSync('npm root -g', { encoding: 'utf-8', timeout: 10000 }).trim()
    candidates.push(join(globalRoot, 'electron'))
  } catch {
    // npm root -g failed, skip global
  }

  for (const electronModule of candidates) {
    if (!existsSync(join(electronModule, 'index.js'))) continue

    // Check path.txt (written by electron's install script when binary is downloaded)
    const pathFile = join(electronModule, 'path.txt')
    if (existsSync(pathFile)) {
      const relativeBinary = readFileSync(pathFile, 'utf-8').trim()
      const electronPath = join(electronModule, 'dist', relativeBinary)
      if (existsSync(electronPath)) {
        return electronPath
      }
    }

    // Binary not downloaded yet — run electron's install script to download it
    try {
      execSync('node install.js', { cwd: electronModule, timeout: 120000, stdio: 'ignore' })
    } catch {
      continue
    }

    // Re-check path.txt after install
    if (existsSync(pathFile)) {
      const relativeBinary = readFileSync(pathFile, 'utf-8').trim()
      const electronPath = join(electronModule, 'dist', relativeBinary)
      if (existsSync(electronPath)) {
        return electronPath
      }
    }
  }

  throw new Error(
    'Electron binary could not be found or downloaded. Try reinstalling the package, or install electron globally with: npm install -g electron'
  )
}

/**
 * Preprocess a value that some MCP clients (notably Cline) send as a JSON-stringified
 * string. Accepts the value as-is, a JSON string that parses to the value, or the
 * literal string "null" for nullable fields.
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
 * Schema for user_input_dialog tool (Electron dialog-based input)
 */
const UserInputDialogSchema = z.object({
  prompt: z
    .string()
    .min(1, 'Prompt must not be empty')
    .describe('The prompt to display to the user'),
  title: coerceFromStringified(
    z
      .string()
      .nullable()
      .describe('The title of the input dialog, or null for the default'),
  ),
  options: coerceFromStringified(
    z
      .array(z.string())
      .nullable()
      .describe(
        'String array of choices shown as buttons. null means show a free-text textarea only. When provided, an "Other..." free-text option is hidden unless showAdditionalFreeInputButton is true.',
      ),
  ),
  showAdditionalFreeInputButton: coerceBoolean.describe(
    'Show an extra "Other..." button that reveals a free-text textarea. Ignored when options is null (a textarea is always shown in that case).',
  ),
})

/**
 * Show Electron dialog and get user input
 */
async function promptUser(
  prompt: string,
  title: string | null,
  options: string[] | null,
  showAdditionalFreeInputButton: boolean,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const electronPath = findElectronPath()

    const scriptPath = join(__dirname, '..', 'electron-main.cjs')

    // Verify script exists
    if (!existsSync(scriptPath)) {
      reject(new Error(`Electron script not found at: ${scriptPath}`))
      return
    }

    // Options is passed as a JSON string so complex values survive the argv round-trip.
    const optionsArg = options === null ? 'null' : JSON.stringify(options)
    const titleArg = title ?? 'User Input'

    const child = spawn(
      electronPath,
      [scriptPath, prompt, titleArg, optionsArg, String(showAdditionalFreeInputButton)],
      {
        stdio: ['ignore', 'pipe', 'inherit'],
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '' },
      },
    )

    let output = ''

    child.stdout.on('data', (data: Buffer) => {
      output += data.toString()
    })

    child.on('close', (code) => {
      if (output === '[CANCELLED]') {
        reject(new Error('User cancelled the input'))
      } else if (output.trim()) {
        resolve(output.trim())
      } else {
        reject(new Error(`Dialog failed with code ${code}`))
      }
    })

    child.on('error', (err) => {
      reject(new Error(`Failed to launch dialog: ${err.message}`))
    })

    // Optional timeout via environment variable
    const envTimeout = process.env.USER_INPUT_TIMEOUT_MINUTES
    if (envTimeout) {
      const minutes = parseInt(envTimeout, 10)
      if (!isNaN(minutes) && minutes > 0) {
        setTimeout(
          () => {
            child.kill()
            reject(new Error(`User input timeout after ${minutes} minutes`))
          },
          minutes * 60 * 1000,
        )
      }
    }
  })
}

export const USER_INPUT_DIALOG_TOOL: ToolWithHandler = {
  name: 'user_input_dialog',
  description:
    'Opens an Electron GUI dialog for user input. The Electron binary is downloaded automatically on first use. Accepts the same options as the inline tool: prompt, title, options (string array of choices shown as buttons, or null for free-text only), and showAdditionalFreeInputButton (adds an "Other..." button that reveals a free-text input).',
  inputSchema: toJsonSchema(UserInputDialogSchema),
  handler: async (args: unknown): Promise<ServerResult> => {
    // Validate input with Zod
    const localArgs = UserInputDialogSchema.parse(args)

    try {
      const userInput = await promptUser(
        localArgs.prompt,
        localArgs.title,
        localArgs.options,
        localArgs.showAdditionalFreeInputButton,
      )

      return {
        content: [
          {
            type: 'text',
            text: userInput,
          },
        ],
      }
    } catch (error) {
      throw new Error(
        `Failed to get user input: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
}