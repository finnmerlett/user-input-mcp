# 005 - Non-Blocking Inline Mode (ui/message)

## Overview

Make the inline MCP Apps tool deliver user responses the way the MCP Apps protocol intends: via the `ui/message` request, which in VS Code places the response text into the chat send box for the user to review and send as a normal chat message. In this mode the inline tool becomes a **pure multi-choice button selector** — free text happens naturally in the chat box. The current blocking two-tool pattern (`present_ui` → `await_presented_ui` → internal submit tool) is kept behind a new boolean env var, `USER_INPUT_INLINE_BLOCKING`, which **defaults to `false`** (non-blocking becomes the default behaviour).

## Status

🟢 **Complete** — all testing plan items (1–11) verified interactively in VS Code Copilot Chat. (Elicitation tool untested but untouched by this story.)

## Background

### Why the blocking pattern exists today

The MCP Apps protocol has **no mechanism for a UI to return a value to an in-flight tool call**. The tool result is returned to the host *before* the UI is even rendered — the host uses the tool's `_meta.ui.resourceUri` to render the iframe, then delivers the tool call's arguments and result to it via notifications. Story 001 worked around this with a three-tool blocking pattern:

1. `user_input_inline__present_ui` — returns immediately with a `requestId` and an instruction telling the agent to call the await tool
2. `user_input_inline__await_presented_ui` — server-side promise that blocks until the UI submits
3. `__internal_do_not_use__submit_inline` — called by the UI via `app.callServerTool()` to resolve the promise

This works, but it fights the protocol: it burns an agent turn on a busy-wait tool call, it pollutes the tool list with an internal tool the agent must be warned away from, it repurposes `tools/call` (which the spec intends for data fetching / self-updating UIs) as a response channel, and the blocked `await` call is why the UI needs a Cancel button at all.

### MCP Apps API research: how data delivery from the user is supposed to work

The MCP Apps extension (SEP-1865, spec revision 2026-01-26) renders UI resources (`ui://` URIs, `text/html+mcp` mime type) in a sandboxed iframe. All View ↔ Host communication is JSON-RPC over `postMessage`, so every UI-initiated action goes through the same audit/consent path as a direct tool call.

**Host → View channels** (how the UI gets its data):

- `ui/notifications/tool-input` — the host MUST send the originating tool call's arguments after the View's `ui/initialize` handshake completes. This is how our form receives `prompt`/`title`/`options`.
- `ui/notifications/tool-result` — the host MUST send the tool result when execution completes. `content` is the text the model sees; `structuredContent` is UI-optimised data that is *not* added to model context. This is how our form currently receives the `requestId`.
- `ui/notifications/host-context-changed` — theme, styles, display mode.

**View → Host channels** (how the UI delivers data back — the part relevant here). The spec provides three, with distinct intents:

| Channel | SDK method | Intent | Model sees it? |
|---|---|---|---|
| `tools/call` (proxied) | `app.callServerTool()` | UI fetches fresh data from the server; self-updating widgets | Only if host adds result to context |
| `ui/update-model-context` | `app.updateModelContext()` | Silently stage context for **future** turns; each call overwrites the last; never triggers a model response | Yes, on the next user message |
| `ui/message` | `app.sendMessage({ role: 'user', content: [...] })` | Add a **user-role message to the conversation** — the intended channel for "the user answered via the UI" | Yes, as a normal user message |

For `ui/message` the spec says the host **SHOULD** add the message to the conversation preserving the specified role, and **MAY** request user consent. Only `role: "user"` is currently supported. The SDK types include a `message` host capability (`McpUiHostCapabilities.message`, readable via `app.getHostCapabilities()`), though whether hosts reliably declare it is unverified — see the error-handling note in Technical Design.

**VS Code's implementation** of `ui/message` is consent-by-editing: the text is placed into the chat send box, where the user can edit it and send it through the normal message-sending mechanism. This is exactly the interaction model this story targets — the app proposes the response, the user stays in control of what actually enters the conversation. (Other hosts, e.g. ChatGPT, post the user message immediately; both are spec-conformant.)

**Implication for this server**: in non-blocking mode nothing on the server side ever waits. The `present_ui` tool returns, the agent is instructed to wrap up its turn, the user's answer arrives as a normal user message (staged by the UI via `ui/message`, edited or replaced by the user at will). The await and internal-submit tools have no caller — so they are not even registered. And because the chat send box *is* the free-text input, the form itself needs no textarea, edit pens, "Other..." button, Submit, or Cancel — just the choice buttons.

### Sources

- [MCP Apps specification 2026-01-26 (apps.mdx)](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx)
- [SEP-1865: MCP Apps — Interactive User Interfaces for MCP](https://modelcontextprotocol.io/seps/1865-mcp-apps-interactive-user-interfaces-for-mcp)
- [MCP blog: Extending servers with interactive user interfaces](https://blog.modelcontextprotocol.io/posts/2025-11-21-mcp-apps/)
- [VS Code blog: Giving Agents a Visual Voice — MCP Apps Support in VS Code](https://code.visualstudio.com/blogs/2026/01/26/mcp-apps-support)
- `@modelcontextprotocol/ext-apps` v1.0.1 type definitions (`App.sendMessage`, `McpUiMessageRequest`, `McpUiHostCapabilities.message`) — installed in this repo

## Requirements

### Functional Requirements

1. New boolean env var `USER_INPUT_INLINE_BLOCKING`, read once at server startup. Accepts `"true"`/`"1"` as true; anything else (including unset) is false. **Default: `false`.**
2. **Blocking mode (`true`) — behaviour preserved exactly as today:**
   - All five tools registered; two-tool pattern; UI submits via internal tool; buttons disable after submit; Cancel button present; edit pens, "Other..." button and textarea present; localStorage completed-state persistence.
3. **Non-blocking mode (`false`, default):**
   - `user_input_inline__await_presented_ui` and `__internal_do_not_use__submit_inline` are **not registered at all** — omitted from `tools/list` and rejected by `tools/call` (the standard unknown-tool error).
   - The tool is a **pure multi-choice button selector**: split option buttons only — no "Other..." button, no textarea, no Submit, no Cancel. Free text and nuance happen in the chat send box (edit the staged text, or ignore it and type a fresh message). Each option keeps its **edit-pen segment**, repurposed: the main body stages the quoted option as-is; the pen stages it with a trailing blank line, prepped for extra detail.
   - Schema changes with the mode: `options` becomes **required (min 1 item)**; `showAdditionalFreeInputButton` is **removed** from the schema.
   - `present_ui` tool description and result text instruct the agent: the user's response will arrive in their **next chat message** — **stop generating after calling** so the UI isn't pushed far up the chat. (An earlier draft allowed "one or two quick tasks" first; testing showed a plain stop instruction works better.) For pure free-text questions the agent should not use this tool at all — just ask in chat.
   - UI option click → `app.sendMessage({ role: 'user', content: [{ type: 'text', text }] })`, where the text is the option formatted as a **markdown blockquote** (`> ` prefixed per line for multi-line options). Main-body click stages the quote as-is; **edit-pen click appends a blank line** (`> option\n\n`) so the send box is prepped for extra detail beneath the quote. In VS Code the text lands in the chat send box for the user to edit/send.
   - Buttons are **never disabled** — there is no reliable "consumed" signal (the user may edit or discard the staged text). Clicking a different option simply stages different text.
   - The **last successfully staged option stays highlighted**, reusing blocking mode's split-button visual language: main-staged → main segment `active` + pen `semi-active`; pen-staged → pen `active` + main `semi-active` (the same pairing blocking mode shows while the edit-pen input box is open). Set only on `sendMessage` success, so a later failed click leaves the previous highlight in place. Held in component state until remount — deliberately not persisted to localStorage.
   - A **two-state info hint** below the buttons: from first render it explains the mechanic ("Click an option to insert text into the chat send box"); on a successful click it switches to a confirmation ("Response placed in the chat box — press Enter to send") which **persists until the next click or remount** (a timed auto-revert was tried and dropped during testing). Never disabling.
   - No localStorage completed-state **writes** (there is no completed state). The restore-on-load path stays **unconditional in both modes**, so historical blocking-mode forms in the same chat still render their disabled/submitted state correctly even when the server now runs non-blocking. Forms created in non-blocking mode have no localStorage entry, so nothing is retrieved for them anyway.
4. Server `instructions.md` content is mode-aware: the two-tool-pattern instructions only appear in blocking mode; non-blocking mode documents the multi-choice selector and turn-ending pattern.
5. `user_input_dialog` and `user_input_elicitation` are unaffected in both modes. The Electron adapter (`ElectronApp`) is unaffected.
6. README documents the env var with an mcp.json `env` example for both modes.

### Non-Functional Requirements

1. Mode flag reaches the UI via the server-controlled tool result (`structuredContent`), never guessed client-side — the same static HTML bundle serves both modes.
2. Graceful degradation is **attempt-based**, with two distinct failure hints: host rejection (`isError: true` — observed in VS Code when the chat send box already contains text) shows "Couldn't insert into the chat box (it may already contain text)", while a transport/protocol error shows "Could not reach the chat box — please type your reply in chat". Both are logged in full to the console since the SDK exposes only a boolean `isError` with no reason code. (A preemptive `getHostCapabilities()?.message` check was considered but hosts may not reliably declare the capability.)
3. No change to Zod validation/coercion behaviour of shared params.

## Technical Design

### Architecture

```
Blocking mode (USER_INPUT_INLINE_BLOCKING=true) — unchanged:
  agent → present_ui ──► result { requestId, "call await NOW" }
  agent → await_presented_ui(requestId) ──► [server blocks]
  UI submit ──► callServerTool(__internal_do_not_use__submit_inline) ──► resolves await
  agent receives response as tool result; buttons disable; Cancel cancels the await

Non-blocking mode (default) — new:
  agent → present_ui ──► result { blocking: false, "stop generating now" } ──► agent stops
  UI option click ──► app.sendMessage({ role: 'user', content: [option text] })
                              │
                    VS Code stages text in chat send box
                              │
  user edits (optional) and sends ──► arrives as a normal user message ──► agent continues
```

### Data Flow (non-blocking)

1. Agent calls `user_input_inline__present_ui` with `prompt`, `title`, `options` (required, min 1).
2. Handler validates args, **skips** `pendingRequests` bookkeeping (and omits `requestId`), and returns:
   - `content[0].text`: instruction that the user's response will arrive in their next chat message and to stop generating now.
   - `structuredContent`: `{ blocking: false, prompt, title, options, status: 'presented' }`.
3. Host renders the form; UI receives args via `tool-input` and the mode flag via `tool-result`.
4. `McpAppsApp` routes option clicks: `blocking === false` → `app.sendMessage(...)`; the standing info hint switches to a staging confirmation (persisting until the next click or remount).
5. Agent's turn has ended; the user sends (or edits then sends) the staged message; conversation continues normally.

### Mode delivery to the UI

- The UI must not act on a submit before it knows the mode. `McpAppsApp` gains a `mode: 'blocking' | 'non-blocking' | null` state, set from `structuredContent` in `ontoolresult`. Until the mode is known, submits are ignored — same as the existing `!requestId` guard.
- **Pre-mode rendering defaults to choices-only** (`choicesOnly = mode !== 'blocking'`): while `mode` is still `null` on mount/remount, the form renders the plainer non-blocking variant, and the auto-open-free-text effect additionally waits for `formArgs.prompt` to arrive. Keying on `mode === 'non-blocking'` instead caused a visible flash of the textarea/edit-pen UI on every mount before the tool result arrived (found during testing).
- **Mode inference must handle historical results**: forms created before this feature (or in blocking mode) carry a `requestId` but no `blocking` field. Rule: `blocking === false` → non-blocking; `blocking === true`, or `blocking` undefined with `requestId` present → blocking. This keeps historical chats rendering with correct blocking-mode behaviour regardless of the server's current mode.
- Restored-from-history views: the localStorage **restore path runs unconditionally in both modes** (it is keyed on `requestId`, which non-blocking forms don't have — so they simply retrieve nothing). Historical blocking-mode forms therefore still render disabled/submitted correctly in a chat continued under non-blocking mode. Non-blocking forms re-rendered from history remain interactive — clicking one stages text in the send box, which is harmless and user-initiated. Accepted behaviour.

### Env var handling

New shared helper (needed by tools *and* the instructions loader, so it lives in `src/utils/`):

```ts
// src/utils/blocking-mode.ts
export const isBlockingMode = (): boolean => {
  const v = process.env.USER_INPUT_INLINE_BLOCKING?.trim().toLowerCase()
  return v === 'true' || v === '1'
}
```

Evaluated at module load / server startup (tool list, schemas, descriptions, and instructions are all assembled once at startup — consistent snapshot, no mid-session flips).

### Conditional tool registration

`src/tools/index.ts` builds `AVAILABLE_TOOLS` conditionally:

```ts
export const AVAILABLE_TOOLS: Record<string, ToolWithHandler> = {
  [TOOL_NAME.USER_INPUT_DIALOG]: USER_INPUT_DIALOG_TOOL,
  [TOOL_NAME.USER_INPUT_ELICITATION]: USER_INPUT_ELICITATION_TOOL,
  [TOOL_NAME.USER_INPUT_INLINE]: USER_INPUT_INLINE_TOOL,
  ...(isBlockingMode()
    ? {
        [TOOL_NAME.AWAIT_INLINE_RESPONSE]: AWAIT_INLINE_RESPONSE_TOOL,
        [TOOL_NAME._SUBMIT_INLINE_RESPONSE]: _SUBMIT_INLINE_RESPONSE_TOOL,
      }
    : {}),
}
```

`isValidToolName` already derives from `AVAILABLE_TOOLS`, so unknown-tool rejection in non-blocking mode comes for free.

### present_ui schema, description and handler

`USER_INPUT_INLINE_TOOL` becomes mode-aware at construction:

- **Schema** — blocking: unchanged (nullable `options`, `showAdditionalFreeInputButton`). Non-blocking: `prompt` (required), `title` (nullable), `options` (required array, min 1, with `coerceFromStringified`); no `showAdditionalFreeInputButton`.
- **Description** — blocking: current text ("…you MUST call user_input_inline__await_presented_ui…"). Non-blocking: multi-choice selector framing — "…Clicking a choice places its text into the user's chat input box; their answer arrives as their NEXT CHAT MESSAGE. After calling, stop generating so the UI isn't pushed up the chat. For free-text questions, do not use this tool — ask directly in chat."
- **Handler** — blocking: unchanged. Non-blocking: no `requestId`/`pendingRequests`; result text = the stop-generating instruction; `structuredContent.blocking: false`.

### UI changes (`src/ui/App.tsx`)

- `InputForm` gains a `choicesOnly` boolean prop (Electron: `false`; MCP Apps: `mode !== 'blocking'`, i.e. `true` in non-blocking mode *and* while mode is unresolved — see the race note above). When set:
  - Options render as split buttons with repurposed segments (main = stage quote, pen = stage quote + blank line, via a choicesOnly-specific `'option-edit'` submit action); no "Other..." button, no textarea/input section, no Submit, no Cancel.
  - `doSubmit` does not latch a local submitted state — buttons stay clickable.
  - Layout heuristics (list vs inline, left-align) compute over the real labels only (no phantom "Something else...").
  - If `options` is somehow empty after filtering, render just the title/prompt card.
- `McpAppsApp.handleSubmit` branches on mode:
  - blocking → existing `callServerTool` path (unchanged, including localStorage writes).
  - non-blocking → `app.sendMessage({ role: 'user', content: [{ type: 'text', text }] })`; no submitted state, no localStorage write. The info hint renders from first paint with the standing explanation ("Click an option to insert text into the chat send box"); success swaps it to "Response placed in the chat box — press Enter to send" (persisting until the next click or remount); host rejection (`isError`) and transport errors swap it to their respective failure hints (see NFR 2).
  - The localStorage restore effect stays as-is (unconditional, keyed on `requestId`) so mixed-mode chat histories render correctly.
- Log `app.getHostCapabilities()` to the console on connect (diagnostic for the capability-declaration question, NFR 2).

### Instructions file

Single `src/docs/instructions.md` with HTML-comment mode markers, filtered in `readInstructions()`:

```markdown
<!-- MODE:BLOCKING -->
**Two-tool pattern**: After calling this, you MUST call `user_input_inline__await_presented_ui` …
<!-- /MODE:BLOCKING -->
<!-- MODE:NONBLOCKING -->
**Turn-ending pattern**: The user will send their response from the UI in their next chat message. Stop generating after calling this so the UI isn't pushed far up the chat.
<!-- /MODE:NONBLOCKING -->
```

`readInstructions()` strips the inactive mode's blocks (and the marker comments themselves) based on `isBlockingMode()`. Keeps one source file; no duplication. The `await_presented_ui` tool section, and the parts of the `present_ui` section describing edit pens / `showAdditionalFreeInputButton` / free text, are wrapped in BLOCKING blocks; the multi-choice-selector description in a NONBLOCKING block.

### Files to Create/Modify

- [x] `src/utils/blocking-mode.ts` — **new**: `isBlockingMode()` env parsing
- [x] `src/tools/user-input-inline.ts` — mode-aware schema/description/handler for `present_ui`; blocking-only exports unchanged
- [x] `src/tools/index.ts` — conditional registration of await + internal submit tools
- [x] `src/ui/App.tsx` — mode state from `ontoolresult`, `sendMessage` path, `choicesOnly` form variant, two-state hint
- [x] `src/docs/instructions.md` — mode marker blocks
- [x] `src/utils/instructions.ts` — mode-based block filtering
- [x] `src/ui/input-form.html` — `.info-hint` styling, left-align rule for plain buttons
- [x] `README.md` — env var docs, mode explanation, config examples

## Implementation Tasks

### Phase 1: Server-side mode plumbing

- [x] Add `isBlockingMode()` env parsing (`src/utils/blocking-mode.ts`)
- [x] Make `present_ui` schema + description + handler mode-aware (`blocking` flag in `structuredContent`; non-blocking schema requires `options`, drops `showAdditionalFreeInputButton`)
- [x] Conditionally register await/internal tools in `src/tools/index.ts`
- [x] Add mode markers to `instructions.md` and filtering to `readInstructions()`

### Phase 2: UI non-blocking path

- [x] Track mode in `McpAppsApp` from `structuredContent` (including historical-result inference: no `blocking` field + `requestId` → blocking); guard submits until mode known
- [x] Implement `app.sendMessage` submit path for option clicks
- [x] Add `choicesOnly` variant to `InputForm` (plain buttons, no edit pens / Other / textarea / Submit / Cancel, no submitted latch)
- [x] Two-state info hint: standing explanation from first render, transient staging confirmation on click (auto-revert), error hint on `sendMessage` failure
- [x] Keep localStorage restore unconditional; skip writes in non-blocking mode
- [x] Log host capabilities on connect (diagnostic)

### Phase 3: Verification & docs

- [x] Manual test both modes in VS Code Insiders (see Testing Plan) — all items 1–11 verified
- [ ] Regression-test Electron dialog and elicitation tools — Electron dialog verified (both options-based and free-text-only variants); elicitation tool not yet tested
- [x] Update README (tools section + configuration section)
- [x] `pnpm run cleanup && pnpm run build` clean (bundle 657.6 kB, comparable to prior ~656 kB)

## Testing Plan

Manual testing in VS Code Insiders (MCP Apps host), conducted **interactively with the user** — Finn will drive the host, click through the UI, and confirm observed behaviour at each step rather than the agent asserting outcomes unverified:

1. ✅ **Default mode is non-blocking**: no env var set → `tools/list` shows only `user_input_dialog`, `user_input_elicitation`, `user_input_inline__present_ui`
2. ✅ **Non-blocking option click**: call `present_ui` with options → agent ends its turn → click an option → text appears in the chat send box → press Enter → agent receives it as a user message
3. ✅ **Pure selector rendering**: no edit pens, no "Other..." button, no textarea, no Submit, no Cancel; standing info hint visible before any click; on click it switches to the staging confirmation (persists until next click/remount)
4. ✅ **Buttons stay live**: after clicking an option, click a different one → send box content replaced; nothing greys out
5. ✅ **Free text via chat box**: click an option, edit the staged text before sending; also ignore the staged text and type a fresh message — both arrive as normal user messages
6. ✅ **Blocking mode regression**: `USER_INPUT_INLINE_BLOCKING=true` → all five tools listed; full 001/003/004 behaviour (await pattern, edit pens, Other button, disable-on-submit, Cancel, localStorage restore)
7. ✅ **Mixed-mode history**: complete a blocking-mode form, restart the server in non-blocking mode, reload the chat → the old form still renders disabled with its status message; new forms are interactive with no Cancel
8. ✅ **Env var parsing** (via CLI smoke tests): `"true"`, `"1"`, `"TRUE"` → blocking; `"false"`, `"0"`, `""`, unset, garbage → non-blocking
9. ✅ **Schema enforcement**: in non-blocking mode, `present_ui` without `options` fails validation
10. ✅ **Electron dialog**: `user_input_dialog` unchanged in both modes — both options-based and free-text-only (`options: null`) variants confirmed working
11. ✅ **Build**: bundle builds, size comparable (657.6 kB vs prior ~656 kB)

## Resolved Decisions

1. **Staging feedback**: ✅ yes, extended to a two-state hint — a standing explanation of the click-to-send-box mechanic shown from first render, switching to a staging confirmation on click. Final form (post-testing): the confirmation persists until the next click or remount rather than auto-reverting on a timer. Never disabling.
2. **Env var name**: ✅ `USER_INPUT_INLINE_BLOCKING`.
3. **Non-blocking form scope**: ✅ pure multi-choice selector — no `showAdditionalFreeInputButton`, no edit pens, no textarea; free text lives in the chat send box. `options` required in this mode; agents ask free-text questions directly in chat. Instructions/descriptions rewritten accordingly.
4. **`updateModelContext` belt-and-braces**: ✅ no — the staged user message is self-describing; extra context risks confusing the model.

## References

- Story 001 (blocking pattern origin): `docs/stories/001-mcp-apps-input.md`
- Story 004 (unified React UI): `docs/stories/004-unified-electron-ui.md`
- [MCP Apps spec 2026-01-26](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx) · [SEP-1865](https://modelcontextprotocol.io/seps/1865-mcp-apps-interactive-user-interfaces-for-mcp) · [ext-apps SDK](https://github.com/modelcontextprotocol/ext-apps)
- [VS Code MCP Apps support blog post](https://code.visualstudio.com/blogs/2026/01/26/mcp-apps-support)

---

## Devlog

*Document additional work, changes, and discoveries made during implementation that weren't part of the original plan. Update this section as you go.*

### Extras added beyond original spec

#### Non-blocking mode narrowed to pure multi-choice selector (review feedback)
The original draft kept the textarea, edit pens and "Other..." button in non-blocking mode, submitting free text via `ui/message`. Review concluded the chat send box already *is* the free-text input in this mode, so the form is now a plain button selector: `options` required, `showAdditionalFreeInputButton` removed from the schema, and agents are instructed to ask free-text questions directly in chat.

#### Capability check replaced by attempt-based error handling
The spec/SDK expose a `message` host capability, but host declaration behaviour is unverified (the spec prose suggests hosts may not declare it separately). A preemptive warning banner risked false alarms on conforming hosts, so failures are handled at `sendMessage` time instead, with capabilities logged to the console during testing.

### Development Log

| Date | Summary | Files Changed |
|---|---|---|
| 2026-08-04 | Implemented both modes: env helper, mode-aware present_ui (schema/description/handler split into presentUiBlocking/presentUiNonBlocking), conditional tool registration, marker-based instructions filtering, choicesOnly UI variant with ui/message staging and two-state hint, README docs. Server-side smoke tests pass in both modes (tool lists, instructions filtering, schema enforcement, env parsing including "TRUE"/"1"/garbage). UI behaviour untestable outside an MCP Apps host — pending interactive VS Code Copilot Chat testing. | `src/utils/blocking-mode.ts`, `src/tools/user-input-inline.ts`, `src/tools/index.ts`, `src/utils/instructions.ts`, `src/docs/instructions.md`, `src/ui/App.tsx`, `src/ui/input-form.html`, `README.md` |
| 2026-08-04 | Interactive VS Code testing (default non-blocking mode) covered plan items 1–5, 9, 11. Found and fixed a mount-time race in `McpAppsApp`: `choicesOnly` was keyed on `mode === 'non-blocking'`, defaulting to `false` while `mode` was still `null` (before `ontoolresult`), and a separate effect auto-opened the free-text input when `formArgs` was still `{}` (before `ontoolinput`) — together flashing the textarea/edit-pen UI on mount and again on any later remount. Fixed by keying `choicesOnly` on `mode !== 'blocking'` and gating the auto-open-free-text effect on `formArgs.prompt` having arrived. Also, per review: simplified the standing hint text, made the hint persist (no more 4s auto-revert) until the next click or remount, and split the `sendMessage` failure hint into host-rejected (`isError`, observed when the chat send box already has text) vs transport-error paths, both logged in full to console since the SDK only exposes a boolean `isError` with no reason code. Items 6, 7, 10 (blocking-mode regression, mixed-mode history, Electron dialog) not yet covered this session. | `src/ui/App.tsx`, `src/tools/user-input-inline.ts`, `src/docs/instructions.md` |
| 2026-08-04 | Continued interactive testing after setting `USER_INPUT_INLINE_BLOCKING=true` and reloading the VS Code window. Hit a client-side tool schema cache mismatch: after restarting only the server process (not reloading the window), VS Code's cached JSON schema for `present_ui` still rejected `showAdditionalFreeInputButton` as an unrecognised property even though the server (reached when the field was omitted) then correctly rejected the call for *missing* that same required field — the two enforcement layers were out of sync until a full window reload refreshed the client's tool schema cache. Once resolved: item 6 (blocking regression) passed — all 5 tools registered, present_ui → await_presented_ui two-tool pattern worked, edit-pen "additional text" correctly appended to the response. Item 7 (mixed-mode history) passed after restarting back to default non-blocking — the completed blocking-mode form still rendered disabled with its status message, and a newly presented form was a live non-blocking selector. Item 10 (Electron dialog) not yet covered. | — (no code changes; verification only) |
| 2026-08-04 | Item 10 (Electron dialog): first attempt returned a blank dialog (no prompt/options rendered, just a Cancel button) and the tool call errored with "User cancelled the input". Reproduced manually by spawning Electron directly with devtools attached and a temporary debug log — that run showed `did-finish-load` firing and `window.__ELECTRON_ARGS__` being set with the correct payload, and the user confirmed the debug window rendered and behaved correctly. A retry through the actual MCP tool then also succeeded (options-based and free-text-only/`options: null` variants both worked), confirming the first failure was a one-off glitch rather than a regression from this story's changes. All testing plan items (1–11) now pass. | — (no code changes; verification only) |
| 2026-08-05 | Post-completion styling tweaks (review feedback): non-blocking staged text is now formatted as a markdown blockquote plus trailing blank line (`> option\n\n`, per-line prefix for multi-line options) so the send box is prepped for extra detail; the last successfully staged option now keeps an `active` (blue) highlight, updated only on `sendMessage` success so a subsequent failed click preserves the previous highlight — component state only, no localStorage. Visually verified by Finn in VS Code Copilot Chat — confirmed working as expected. | `src/ui/App.tsx` |
| 2026-08-05 | Second styling iteration (review feedback): brought the split-button edit-pen segments back in non-blocking mode with repurposed semantics — main body stages the blockquoted option as-is, pen stages it with a trailing blank line for extra detail (new choicesOnly-only `'option-edit'` submit action). Sticky highlight now mirrors blocking mode's pairing: main-staged → main `active` + pen `semi-active`; pen-staged → pen `active` + main `semi-active`. Visually verified by Finn in VS Code Copilot Chat — confirmed working as expected. | `src/ui/App.tsx` |
