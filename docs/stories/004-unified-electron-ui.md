# 004 - Unified Electron UI

## Overview

Unify the Electron dialog and MCP Apps inline UI to share a single React codebase, eliminating the duplicated vanilla JS Electron implementation. Also fixes window resize behaviour on multi-monitor setups.

## Status

🟢 **Complete**

## Background

The Electron dialog (`lib/electron-prompt.cjs`, 614 lines) was a standalone vanilla JS file that generated its entire HTML UI via template literals. It duplicated the React app's split-button pattern, edit-pen SVG, markdown rendering, styling, and interaction logic from `src/ui/App.tsx`. Any feature added to one UI had to be manually replicated in the other.

Additionally, the Electron dialog's resize handler repositioned the window to a computed "ideal" Y coordinate on every resize event. This broke on multi-monitor setups where the primary display calculation placed the window on the wrong screen.

The `user-input-dialog` tool handler also lacked the Zod coercion helpers that `user-input-inline` had, causing issues with MCP clients (notably Cline) that send stringified JSON values.

## Requirements

### Functional Requirements

1. Delete the vanilla JS Electron UI (`lib/electron-prompt.cjs`)
2. Create a minimal Electron main process (`lib/electron-main.cjs`) that loads the Vite-bundled React app
3. Refactor `App.tsx` into shared `InputForm` component with environment-specific adapters (`ElectronApp`, `McpAppsApp`)
4. Auto-detect Electron vs MCP Apps environment at runtime
5. Electron submit/cancel via IPC, MCP Apps via `callServerTool`
6. Window resize grows/shrinks downward only, never repositions
7. Add Zod coercion to `user-input-dialog` tool schema for client compatibility

### Non-Functional Requirements

1. Dark mode support in Electron via `prefers-color-scheme` media query with VS Code variable fallbacks
2. No changes to the MCP Apps inline behaviour
3. Bundle size stays comparable (~656KB single-file HTML)

## Technical Design

### Architecture

```
Electron path:
  CLI args → electron-main.cjs → BrowserWindow loads input-form.html
    → React: ElectronApp reads window.__ELECTRON_ARGS__
    → Renders InputForm (shared)
    → Submit/Cancel via ipcRenderer

MCP Apps path:
  MCP protocol → input-form.html served inline
    → React: McpAppsApp uses useApp() hook
    → Renders InputForm (shared)
    → Submit/Cancel via callServerTool
```

### Component Structure

```
App (root)
├── ElectronApp          — reads args from window.__ELECTRON_ARGS__, ResizeObserver, IPC
├── McpAppsApp           — useApp hook, localStorage persistence, callServerTool
└── InputForm (shared)   — split buttons, options, textarea, markdown prompt, all UI logic
```

### Data Flow

1. **Electron**: CLI args → `electron-main.cjs` parses → creates BrowserWindow → loads bundled HTML → injects args via `executeJavaScript` setting `window.__ELECTRON_ARGS__` → dispatches `electron-args-ready` event → `ElectronApp` reads args → renders `InputForm` → user submits → `ipcRenderer.send('submit', value)` → main process writes to stdout → quit
2. **MCP Apps**: Server sends HTML → `McpAppsApp` receives config via `useApp` → renders `InputForm` → user submits → `callServerTool` → server receives result

### Files to Create/Modify

- [x] `lib/electron-prompt.cjs` - **Deleted** (614 lines of duplicated vanilla JS)
- [x] `lib/electron-main.cjs` - **Created** (~125 lines, minimal Electron main process)
- [x] `src/ui/App.tsx` - Refactored into ElectronApp + McpAppsApp + shared InputForm
- [x] `src/ui/input-form.html` - Added `@media (prefers-color-scheme: dark)` CSS fallbacks
- [x] `src/tools/user-input-dialog.ts` - Updated script path, added Zod coercion helpers
- [x] `src/tools/user-input-inline.ts` - Added Zod coercion helpers (existing uncommitted work, kept)
- [x] `package.json` - Updated postbuild to copy `electron-main.cjs` instead of glob

## Implementation Tasks

### Phase 1: Electron Main Process

- [x] Create `lib/electron-main.cjs` — parse CLI args, create BrowserWindow, load bundled HTML
- [x] Inject form args via `window.__ELECTRON_ARGS__` after page load
- [x] Handle IPC: `submit` → stdout + quit, `cancel` → `[CANCELLED]` + quit
- [x] Handle IPC: `resize` → adjust window height only (no repositioning)
- [x] Set `alwaysOnTop`, dark-mode-aware background, menu bar hidden

### Phase 2: React Refactor

- [x] Extract shared `InputForm` component from monolithic `App`
- [x] Create `ElectronApp` adapter — reads `window.__ELECTRON_ARGS__`, ResizeObserver, IPC submit
- [x] Create `McpAppsApp` adapter — existing useApp/callServerTool logic
- [x] Root `App` detects environment and renders correct adapter
- [x] Detection: `window.__ELECTRON_ARGS__` or `require('electron').ipcRenderer` availability

### Phase 3: Styling & Compatibility

- [x] Add `@media (prefers-color-scheme: dark)` block with VS Code variable fallbacks for Electron
- [x] Add Zod `coerceFromStringified` and `coerceBoolean` helpers to `user-input-dialog.ts`
- [x] Update `user-input-dialog.ts` script path from `electron-prompt.cjs` to `electron-main.cjs`
- [x] Update `package.json` postbuild script

### Phase 4: Resize Fix

- [x] Remove Y-position recalculation from resize handler
- [x] Window grows/shrinks downward only — height changes, position stays fixed

## Testing Plan

1. **Electron Dialog**: Call `user_input_dialog` with prompt, title, options, and showAdditionalFreeInputButton — verify window appears with correct React UI, split buttons render, dark mode works
2. **Resize Behaviour**: Type multiple lines in textarea — window grows downward without jumping. Delete lines — window shrinks from bottom
3. **Multi-Monitor**: Move dialog to secondary display, resize — window stays on same display
4. **Submit/Cancel**: Verify submit returns correct value, cancel returns `[CANCELLED]`
5. **MCP Apps Inline**: Call `user_input_inline__present_ui` in a supported client — verify unchanged behaviour
6. **Build**: `pnpm run cleanup && pnpm run build` succeeds, bundle ~656KB

## References

- Previous Electron UI: `lib/electron-prompt.cjs` (deleted)
- Story 003 (split buttons): `docs/stories/003-split-buttons.md`

---

## Devlog

### Extras added beyond original spec

#### Zod coercion parity across tools
Added `coerceFromStringified` and `coerceBoolean` helpers to `user-input-dialog.ts`, matching the same helpers already added to `user-input-inline.ts`. This ensures both tools handle MCP clients that stringify JSON values.

#### Resize fix for multi-monitor
The original resize handler recalculated Y position on every resize using `screen.getPrimaryDisplay()`, which broke on multi-monitor setups. Simplified to only adjust height, keeping the window where the user placed it.

### Development Log

| Date | Summary | Files Changed |
|---|---|---|
| 2026-06-07 | Created minimal Electron main process, refactored App.tsx into shared InputForm with Electron/MCP Apps adapters, added dark mode CSS fallbacks, deleted vanilla JS Electron UI | `lib/electron-main.cjs`, `lib/electron-prompt.cjs`, `src/ui/App.tsx`, `src/ui/input-form.html` |
| 2026-06-07 | Updated tool handler script path and added Zod coercion, updated build pipeline | `src/tools/user-input-dialog.ts`, `package.json` |
| 2026-06-07 | Fixed resize handler to only adjust height without repositioning window | `lib/electron-main.cjs` |
