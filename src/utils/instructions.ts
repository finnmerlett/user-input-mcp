import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { isBlockingMode } from "./blocking-mode.js";

/**
 * Strip the inactive mode's marker blocks from the instructions markdown.
 * Blocks are delimited by `<!-- MODE:BLOCKING -->…<!-- /MODE:BLOCKING -->` and
 * `<!-- MODE:NONBLOCKING -->…<!-- /MODE:NONBLOCKING -->`. The active mode's
 * content is kept (markers removed); the inactive mode's block is removed
 * entirely.
 */
export function applyModeFilter(markdown: string, blocking: boolean): string {
  const keep = blocking ? "BLOCKING" : "NONBLOCKING";
  const drop = blocking ? "NONBLOCKING" : "BLOCKING";

  return markdown
    .replace(new RegExp(`<!-- MODE:${drop} -->[\\s\\S]*?<!-- /MODE:${drop} -->\\n?`, "g"), "")
    .replace(new RegExp(`<!-- /?MODE:${keep} -->\\n?`, "g"), "");
}

/**
 * Reads the server instructions from the corresponding markdown file.
 * Attempts to load the content of the file located in the `docs` directory,
 * then filters it to the active inline mode (blocking vs non-blocking).
 * If the file cannot be loaded, an error message is returned instead.
 *
 * @return {string} The content of the server instructions file, or an error message if reading fails.
 */
export function readInstructions(): string {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = dirname(__filename);
  const filePath = join(__dirname, "..", "docs", "instructions.md");
  let instructions;

  try {
    instructions = applyModeFilter(readFileSync(filePath, "utf-8"), isBlockingMode());
  } catch (e) {
    instructions = "Server instructions not loaded: " + e;
  }
  return instructions;
}
