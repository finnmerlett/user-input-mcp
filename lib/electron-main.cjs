// @ts-check
const { app, BrowserWindow, ipcMain, nativeTheme } = require('electron')
const { join } = require('path')

const args = process.argv.slice(2)
const promptText = args[0] || 'Enter input:'
const titleText = args[1] || 'User Input'
const optionsJsonArg = args[2] ?? 'null'
const showAdditionalFreeInputButtonArg = args[3] ?? 'false'

/** @type {string[] | null} */
let parsedOptions = null
if (optionsJsonArg && optionsJsonArg !== 'null') {
  try {
    const v = JSON.parse(optionsJsonArg)
    if (Array.isArray(v) && v.every((o) => typeof o === 'string')) {
      parsedOptions = v
    } else {
      process.stdout.write('[INVALID_OPTIONS]')
      process.exit(0)
    }
  } catch {
    process.stdout.write('[INVALID_OPTIONS]')
    process.exit(0)
  }
}

const showAdditionalFreeInputButton =
  parsedOptions === null || parsedOptions.length === 0 || showAdditionalFreeInputButtonArg === 'true'

/** @type {Electron.BrowserWindow | null} */
let mainWindow = null
let submitted = false

const MIN_HEIGHT = 200
let MAX_HEIGHT = 600

app.whenReady().then(() => {
  const { screen } = require('electron')
  const primaryDisplay = screen.getPrimaryDisplay()
  const { height: screenHeight, width: screenWidth, x: screenX, y: screenY } = primaryDisplay.workArea

  MAX_HEIGHT = Math.floor(screenHeight * 0.9)

  const isDark = nativeTheme.shouldUseDarkColors
  const width = 500
  const height = MIN_HEIGHT
  const x = screenX + Math.floor((screenWidth - width) / 2)
  const y = screenY + Math.floor((screenHeight - height) / 2.5)

  mainWindow = new BrowserWindow({
    width,
    height,
    x,
    y,
    minHeight: MIN_HEIGHT,
    maxHeight: MAX_HEIGHT,
    resizable: true,
    minimizable: false,
    maximizable: false,
    alwaysOnTop: true,
    frame: true,
    backgroundColor: isDark ? '#1e1e1e' : '#ffffff',
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
    },
  })

  mainWindow.setMenuBarVisibility(false)

  const htmlPath = join(__dirname, 'ui', 'input-form.html')
  mainWindow.loadFile(htmlPath)

  mainWindow.webContents.on('did-finish-load', () => {
    const electronArgs = {
      prompt: promptText,
      title: titleText,
      options: parsedOptions,
      showAdditionalFreeInputButton,
    }
    mainWindow?.webContents.executeJavaScript(
      `window.__ELECTRON_ARGS__ = ${JSON.stringify(electronArgs)};` +
      `window.dispatchEvent(new Event('electron-args-ready'));`
    )
  })

  mainWindow.on('closed', () => {
    mainWindow = null
    if (!submitted) {
      process.stdout.write('[CANCELLED]')
      app.quit()
    }
  })
})

ipcMain.on('resize', (_event, height) => {
  if (mainWindow) {
    const bounds = mainWindow.getBounds()
    const clamped = Math.min(Math.max(MIN_HEIGHT, height), MAX_HEIGHT)
    mainWindow.setBounds({ ...bounds, height: clamped })
  }
})

ipcMain.on('submit', (_event, value) => {
  submitted = true
  process.stdout.write(value)
  app.quit()
})

ipcMain.on('cancel', () => {
  submitted = true
  process.stdout.write('[CANCELLED]')
  app.quit()
})

app.on('window-all-closed', () => {
  app.quit()
})
