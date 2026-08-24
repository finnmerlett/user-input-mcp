# 005 - Non-Blocking Quick Replies (ui/message)

## Overview

Add a way for the inline MCP Apps UI to deliver user responses the way the MCP Apps protocol intends: via the `ui/message` request, which in VS Code places the response text into the chat send box for the user to review and send as a normal chat message. This ships as a **new, separate tool** — `user_input_quick_replies` — a pure multi-choice button selector that presents options as a shorthand for text entry; free text happens naturally in the chat box. The existing blocking inline tools (`user_input_inline__present_ui` → `user_input_inline__await_presented_ui` → internal submit tool) are **unchanged** and remain registered alongside it, so this is an additive minor-version change (1.1.0 → 1.2.0), not a breaking one.

> **History**: this story was first built as a mode switch on the existing `user_input_inline__present_ui` tool — a `USER_INPUT_INLINE_BLOCKING` env var defaulting to non-blocking, shipped as a 2.0.0 breaking change. Review feedback after full verification reshaped it into the separate-tool design described here (see Devlog). The interactive testing of the non-blocking behaviour itself carries over; the separate-tool packaging needs its own verification pass.

## Status

🟡 **Refactored — pending re-verification.** The non-blocking behaviour (staging, hints, highlights, blockquote formatting) was fully verified interactively in its earlier mode-switch form; the separate-tool packaging (new tool + resource, legacy rendering, unchanged blocking tools) needs a fresh pass in VS Code Copilot Chat.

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
- `ui/notifications/tool-result` — the host MUST send the tool result when execution completes. `content` is the text the model sees; `structuredContent` is UI-optimised data that is *not* added to model context. This is how the blocking form receives the `requestId`.
- `ui/notifications/host-context-changed` — theme, styles, display mode.

**View → Host channels** (how the UI delivers data back — the part relevant here). The spec provides three, with distinct intents:

| Channel | SDK method | Intent | Model sees it? |
|---|---|---|---|
| `tools/call` (proxied) | `app.callServerTool()` | UI fetches fresh data from the server; self-updating widgets | Only if host adds result to context |
| `ui/update-model-context` | `app.updateModelContext()` | Silently stage context for **future** turns; each call overwrites the last; never triggers a model response | Yes, on the next user message |
| `ui/message` | `app.sendMessage({ role: 'user', content: [...] })` | Add a **user-role message to the conversation** — the intended channel for "the user answered via the UI" | Yes, as a normal user message |

For `ui/message` the spec says the host **SHOULD** add the message to the conversation preserving the specified role, and **MAY** request user consent. Only `role: "user"` is currently supported. The SDK types include a `message` host capability (`McpUiHostCapabilities.message`, readable via `app.getHostCapabilities()`), though whether hosts reliably declare it is unverified — see the error-handling note in Technical Design.

**VS Code's implementation** of `ui/message` is consent-by-editing: the text is placed into the chat send box, where the user can edit it and send it through the normal message-sending mechanism. This is exactly the interaction model this story targets — the app proposes the response, the user stays in control of what actually enters the conversation. (Other hosts, e.g. ChatGPT, post the user message immediately; both are spec-conformant.)

**Implication for this server**: for the quick-replies tool nothing on the server side ever waits. The tool returns, the agent is instructed to wrap up its turn, the user's answer arrives as a normal user message (staged by the UI via `ui/message`, edited or replaced by the user at will). And because the chat send box *is* the free-text input, the quick-replies UI needs no textarea, "Other..." button, Submit, or Cancel — just the choice buttons.

### Sources

- [MCP Apps specification 2026-01-26 (apps.mdx)](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx)
- [SEP-1865: MCP Apps — Interactive User Interfaces for MCP](https://modelcontextprotocol.io/seps/1865-mcp-apps-interactive-user-interfaces-for-mcp)
- [MCP blog: Extending servers with interactive user interfaces](https://blog.modelcontextprotocol.io/posts/2025-11-21-mcp-apps/)
- [VS Code blog: Giving Agents a Visual Voice — MCP Apps Support in VS Code](https://code.visualstudio.com/blogs/2026/01/26/mcp-apps-support)
- `@modelcontextprotocol/ext-apps` v1.0.1 type definitions (`App.sendMessage`, `McpUiMessageRequest`, `McpUiHostCapabilities.message`) — installed in this repo

## Requirements

### Functional Requirements

1. **New tool `user_input_quick_replies`**, registered alongside the existing tools (no env var, no modes):
   - Schema: `prompt` (required), `title` (nullable), `options` (**required array, min 1 item**, with `coerceFromStringified`). No `showAdditionalFreeInputButton` — a quick reply is only a shorthand for typing; free text lives in the chat send box.
   - The name and description make clear it **presents options as a shorthand for text entry**, not an input form: clicking an option pre-fills the user's chat input box; the answer arrives as the user's **next chat message**; the agent should **stop generating after calling** so the UI isn't pushed far up the chat; free-text questions are asked directly in chat instead.
   - Handler: no `requestId`/`pendingRequests` bookkeeping; result text = the stop-generating instruction; `structuredContent` carries `prompt`/`title`/`options` for the UI.
2. **All existing tools unchanged**: `user_input_inline__present_ui`, `user_input_inline__await_presented_ui`, `__internal_do_not_use__submit_inline`, `user_input_dialog`, `user_input_elicitation` keep their exact pre-story schemas, descriptions, handlers, and registration. The Electron adapter (`ElectronApp`) is unaffected.
3. **Two UI resources, one bundle** — the two inline UIs are differentiated **by tool call, never by state reading**:
   - `ui://user-input/input-form` (blocking tool) serves the built HTML untouched.
   - `ui://user-input/quick-replies` (new tool) serves the same HTML with `window.__MCP_UI_VARIANT__ = "quick-replies"` injected ahead of the bundle script.
4. **Quick-replies UI** (the variant selected by the injected flag):
   - Pure multi-choice selector: split option buttons only — no "Other..." button, no textarea, no Submit, no Cancel. Each option keeps its **edit-pen segment**, repurposed: the main body stages the quoted option as-is; the pen stages it with a trailing blank line, prepped for extra detail.
   - Option click → `app.sendMessage({ role: 'user', content: [{ type: 'text', text }] })`, where the text is the option formatted as a **markdown blockquote** (`> ` prefixed per line for multi-line options); pen click appends a blank line (`> option\n\n`). In VS Code the text lands in the chat send box for the user to edit/send.
   - Buttons are **never disabled** — there is no reliable "consumed" signal. Clicking a different option simply stages different text.
   - The **last successfully staged option stays highlighted**, reusing the blocking form's split-button visual language: main-staged → main segment `active` + pen `semi-active`; pen-staged → pen `active` + main `semi-active`. Set only on `sendMessage` success; held in component state until remount.
   - A **two-state info hint** below the buttons: standing explanation from first render ("Click an option to insert text into the chat send box"); on a successful click it switches to a confirmation ("Response placed in the chat box — press Enter to send") which persists until the next click or remount.
   - **No localStorage interactions at all** — only the blocking tool's UI touches localStorage.
5. **Legacy rendering** — the branch's earlier mode-switch form saw real use, so old chats contain `user_input_inline__present_ui` calls that ran non-blocking (structuredContent without a `requestId`, and no localStorage entry since none was ever written). The input-form UI renders these **in the blocking format, as if Cancel had been clicked** (disabled form, "Cancelled" status) rather than as live buttons.
6. Server `instructions.md` and README document the new tool alongside the unchanged existing ones. Version bump is **minor** (1.1.0 → 1.2.0).

### Non-Functional Requirements

1. UI variant is fixed by the tool call (resource URI + injected flag) before the bundle executes — no mount-time inference races, no guessing from result or storage state.
2. Graceful degradation is **attempt-based**, with two distinct failure hints: host rejection (`isError: true` — observed in VS Code when the chat send box already contains text) shows "Couldn't insert into the chat box (it may already contain text)", while a transport/protocol error shows "Could not reach the chat box — please type your reply in chat". Both are logged in full to the console since the SDK exposes only a boolean `isError` with no reason code. (A preemptive `getHostCapabilities()?.message` check was considered but hosts may not reliably declare the capability.)
3. No change to Zod validation/coercion behaviour of existing tools' params.

## Technical Design

### Architecture

```
Blocking tools — unchanged:
  agent → user_input_inline__present_ui ──► result { requestId, "call await NOW" }
  agent → await_presented_ui(requestId) ──► [server blocks]
  UI submit ──► callServerTool(__internal_do_not_use__submit_inline) ──► resolves await
  agent receives response as tool result; buttons disable; Cancel cancels the await

Quick replies — new tool:
  agent → user_input_quick_replies ──► result { "stop generating now" } ──► agent stops
  UI option click ──► app.sendMessage({ role: 'user', content: [option text] })
                              │
                    VS Code stages text in chat send box
                              │
  user edits (optional) and sends ──► arrives as a normal user message ──► agent continues
```

### Variant delivery to the UI

Both tools share one built single-file bundle (`build/ui/input-form.html`), but each has its own resource URI in `_meta.ui.resourceUri`:

- `ui://user-input/input-form` → HTML served as-is → `App` renders the form variant (blocking behaviour, exactly as before this story).
- `ui://user-input/quick-replies` → HTML served with `<script>window.__MCP_UI_VARIANT__ = "quick-replies"</script>` injected right after `<head>`, so the flag is set before the (deferred) module bundle executes → `App` renders the quick-replies variant.

The variant is therefore known statically at first render — `McpAppsApp` takes it as a prop and never infers behaviour from `structuredContent` flags or localStorage.

### Quick-replies tool (`src/tools/user-input-quick-replies.ts`)

- Schema/description per FR 1 (options required min 1; no free-text affordances).
- Handler validates args and returns the turn-ending `agentInstruction` as both result text and `structuredContent.agentInstruction`, plus `prompt`/`title`/`options` for the UI. No pending-request bookkeeping.
- Exports `QUICK_REPLIES_FORM_URI` and `QUICK_REPLIES_FORM_RESOURCE` (same mime type, reads the shared HTML and injects the variant flag); `src/index.ts` lists and serves both resources.

### UI changes (`src/ui/App.tsx`)

- `McpAppsApp` gains a `variant: 'form' | 'quick-replies'` prop, resolved in `App()` from `window.__MCP_UI_VARIANT__` (Electron detection unchanged and checked first).
- **Form variant** — pre-story blocking behaviour: `requestId` from `ontoolresult`, localStorage restore/persist keyed on `requestId`, `callServerTool` submit path, disable-on-submit, Cancel. One addition: a tool result whose `structuredContent` lacks a `requestId` is a **legacy non-blocking result** — the form renders `submitted` with status "Cancelled" (FR 5). No localStorage entry is read or written for these (there is no key to use).
- **Quick-replies variant**: option clicks go to `app.sendMessage` with the blockquote formatting; two-state hint with the two failure variants (NFR 2); sticky `active`/`semi-active` highlight via `selectedVia`; `choicesOnly` rendering (no Other/textarea/Submit/Cancel, no submitted latch); zero localStorage access; host capabilities logged on connect (diagnostic).
- `InputForm` keeps the `choicesOnly` / `infoHint` / `selectedVia` props from the earlier iteration; the mount-race guard (auto-open free-text waits for `prompt` to arrive) is retained as a pure render-flash fix with no behavioural change.

### Files Created/Modified

- [x] `src/tools/user-input-quick-replies.ts` — **new**: tool + resource (schema, ui/message-oriented description, variant-flag HTML injection)
- [x] `src/tools/index.ts` — register the new tool (all six tools unconditional)
- [x] `src/index.ts` — list/serve the quick-replies resource
- [x] `src/ui/App.tsx` — `variant` prop plumbing, quick-replies path, legacy-cancelled rendering; blocking path restored to pre-story behaviour
- [x] `src/tools/user-input-inline.ts`, `src/utils/instructions.ts` — **restored byte-identical to pre-story state** (mode plumbing removed)
- [x] `src/utils/blocking-mode.ts` — **deleted** (env var retired)
- [x] `src/docs/instructions.md` — mode markers removed; quick-replies section added
- [x] `src/ui/input-form.html` — `.info-hint` styling, left-align rule (comment wording updated)
- [x] `README.md` — quick-replies tool section; env-var configuration section removed
- [x] `package.json` — version 1.2.0 (minor bump from 1.1.0)

## Testing Plan

The non-blocking behaviour was verified interactively in the earlier mode-switch form (see Devlog); items marked ↻ need re-verification under the separate-tool packaging. Manual testing in VS Code (MCP Apps host), conducted **interactively with the user** — Finn drives the host and confirms observed behaviour:

1. ↻ **Tool list**: `tools/list` shows all six tools — the five pre-story tools unchanged plus `user_input_quick_replies`
2. ↻ **Quick-reply click**: call `user_input_quick_replies` with options → agent ends its turn → click an option → blockquoted text appears in the chat send box → press Enter → agent receives it as a user message
3. ↻ **Pure selector rendering**: split buttons with edit-pen segments only — no "Other..." button, no textarea, no Submit, no Cancel; standing info hint before any click, staging confirmation after
4. ✅ **Buttons stay live**: after clicking an option, click a different one → send box content replaced; nothing greys out *(verified in mode-switch form; spot-check)*
5. ✅ **Free text via chat box**: edit the staged text before sending, or ignore it and type fresh — both arrive as normal user messages *(verified in mode-switch form; spot-check)*
6. ↻ **Blocking regression**: `user_input_inline__present_ui` → await pattern, edit pens, Other button, disable-on-submit, Cancel, localStorage restore — all exactly as on main
7. ↻ **Legacy rendering**: reload a chat containing an old non-blocking `present_ui` call (no `requestId` in its result) → renders as a disabled blocking form with "Cancelled" status, not live buttons
8. ↻ **Schema enforcement**: `user_input_quick_replies` without `options` (or with an empty array) fails validation
9. ✅ **Electron dialog**: `user_input_dialog` unchanged *(verified in mode-switch form)*
10. ↻ **Build**: bundle builds; both resources serve (quick-replies HTML contains the injected variant flag)

## Resolved Decisions

1. **Separate tool, not a mode switch**: ✅ the non-blocking behaviour ships as `user_input_quick_replies`; the blocking inline tools are untouched. Avoids a breaking change (minor bump instead of major) and lets agents choose per-question. The `USER_INPUT_INLINE_BLOCKING` env var is retired before ever being released.
2. **Tool name**: ✅ `user_input_quick_replies` — "quick replies" is the established messaging-UX term for tappable suggested responses, making clear the tool presents options as a shorthand for text entry rather than collecting input itself.
3. **UI variant selection**: ✅ by tool call — separate resource URIs with an injected `window.__MCP_UI_VARIANT__` flag, one shared bundle. No state-based inference; only the blocking tool's UI touches localStorage.
4. **Legacy non-blocking calls**: ✅ render in the blocking format as if Cancel had been clicked (identified by the result lacking a `requestId`, which also means no localStorage entry can exist).
5. **Staging feedback**: ✅ two-state hint — standing explanation, then a staging confirmation that persists until the next click or remount. Never disabling.
6. **Quick-replies form scope**: ✅ pure multi-choice selector — no `showAdditionalFreeInputButton`, no textarea; free text lives in the chat send box. `options` required; agents ask free-text questions directly in chat.
7. **`updateModelContext` belt-and-braces**: ✅ no — the staged user message is self-describing; extra context risks confusing the model.

## References

- Story 001 (blocking pattern origin): `docs/stories/001-mcp-apps-input.md`
- Story 004 (unified React UI): `docs/stories/004-unified-electron-ui.md`
- [MCP Apps spec 2026-01-26](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx) · [SEP-1865](https://modelcontextprotocol.io/seps/1865-mcp-apps-interactive-user-interfaces-for-mcp) · [ext-apps SDK](https://github.com/modelcontextprotocol/ext-apps)
- [VS Code MCP Apps support blog post](https://code.visualstudio.com/blogs/2026/01/26/mcp-apps-support)

---

## Devlog

*Document additional work, changes, and discoveries made during implementation that weren't part of the original plan. Update this section as you go.*

### Extras added beyond original spec

#### Non-blocking UI narrowed to pure multi-choice selector (review feedback)
The original draft kept the textarea, edit pens and "Other..." button, submitting free text via `ui/message`. Review concluded the chat send box already *is* the free-text input here, so the UI is a plain button selector: `options` required, no `showAdditionalFreeInputButton`, and agents are instructed to ask free-text questions directly in chat.

#### Capability check replaced by attempt-based error handling
The spec/SDK expose a `message` host capability, but host declaration behaviour is unverified (the spec prose suggests hosts may not declare it separately). A preemptive warning banner risked false alarms on conforming hosts, so failures are handled at `sendMessage` time instead, with capabilities logged to the console during testing.

### Development Log

| Date | Summary | Files Changed |
|---|---|---|
| 2026-08-04 | Implemented as a mode switch: env helper (`USER_INPUT_INLINE_BLOCKING`), mode-aware present_ui (schema/description/handler split), conditional tool registration, marker-based instructions filtering, choicesOnly UI variant with ui/message staging and two-state hint, README docs. Server-side smoke tests pass in both modes. | `src/utils/blocking-mode.ts`, `src/tools/user-input-inline.ts`, `src/tools/index.ts`, `src/utils/instructions.ts`, `src/docs/instructions.md`, `src/ui/App.tsx`, `src/ui/input-form.html`, `README.md` |
| 2026-08-04 | Interactive VS Code testing (default non-blocking mode) covered staging, selector rendering, live buttons, free-text-via-chat-box, schema enforcement, build. Found and fixed a mount-time race in `McpAppsApp`: `choicesOnly` keyed on `mode === 'non-blocking'` defaulted wrong while `mode` was `null`, and the auto-open-free-text effect fired on empty `formArgs` — together flashing the textarea/edit-pen UI on mount. Fixed by defaulting choices-only pre-mode and gating the effect on `formArgs.prompt`. Also: simplified the standing hint, made the confirmation hint persist (no auto-revert), split `sendMessage` failure into host-rejected (`isError`) vs transport-error hints. | `src/ui/App.tsx`, `src/tools/user-input-inline.ts`, `src/docs/instructions.md` |
| 2026-08-04 | Blocking-mode regression and mixed-mode history verified after setting the env var (noting VS Code's client-side tool schema cache needs a full window reload to pick up schema changes). Electron dialog verified after a one-off blank-window glitch that did not reproduce. All mode-switch testing plan items passed. | — (verification only) |
| 2026-08-05 | Post-completion styling tweaks (review feedback): staged text formatted as a markdown blockquote; last successfully staged option keeps an `active` highlight, set only on `sendMessage` success — component state only, no localStorage. Visually verified by Finn. | `src/ui/App.tsx` |
| 2026-08-05 | Second styling iteration (review feedback): split-button edit-pen segments restored in the non-blocking UI with staging semantics — main body stages the blockquoted option as-is, pen stages it with a trailing blank line (new `'option-edit'` submit action). Sticky highlight mirrors blocking mode's `active`/`semi-active` pairing. Visually verified by Finn. | `src/ui/App.tsx` |
| 2026-08-24 | **Electron dialog blank-window race fixed.** Manual testing of all variants after the refactor reproduced the "blank dialog with only a Cancel button" glitch first seen on 2026-08-04 (then dismissed as a one-off). Root cause: `ElectronApp`'s args effect returned early when `window.__ELECTRON_ARGS__` was already set, assuming the initial state had picked it up — but args injected by the main process between React's initial render and the effect run were silently dropped, leaving `formArgs` empty forever (no prompt → free-text section never opens → only Cancel renders). Fixed by syncing unconditionally in the effect and keeping the event listener, covering every ordering. Verified live: free-text+flag variant submitted typed text twice, options variant DOM-inspected over CDP and clicked (stdout received the option). | `src/ui/App.tsx` |
| 2026-08-24 | **Refactor to a separate tool** (review feedback): the mode switch made the change breaking (2.0.0) and coupled two behaviours to one tool name. Reworked so the non-blocking behaviour is a new `user_input_quick_replies` tool — named to make clear it presents options as a shorthand for text entry — and all pre-story tools are restored byte-identical to main. `USER_INPUT_INLINE_BLOCKING` and `src/utils/blocking-mode.ts` removed; instructions mode-filtering removed. The two inline UIs are now differentiated by tool call: each tool has its own resource URI, sharing one bundle with a `window.__MCP_UI_VARIANT__` flag injected into the quick-replies resource; only the blocking tool's UI touches localStorage. Because the mode-switch form saw real use, the input-form UI renders historical non-blocking results (no `requestId` → no possible localStorage entry) in the blocking format as if Cancel had been clicked. Version re-set to 1.2.0 (minor). | `src/tools/user-input-quick-replies.ts` (new), `src/tools/user-input-inline.ts`, `src/tools/index.ts`, `src/index.ts`, `src/ui/App.tsx`, `src/ui/input-form.html`, `src/utils/instructions.ts`, `src/utils/blocking-mode.ts` (deleted), `src/docs/instructions.md`, `README.md`, `package.json` |
