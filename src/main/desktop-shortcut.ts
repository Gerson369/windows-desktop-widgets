import { constants, copyFileSync, lstatSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, normalize } from 'node:path'
import { app, ipcMain, shell, type IpcMainInvokeEvent, type ShortcutDetails } from 'electron'
import { isNewer } from './app-update'

const appId = 'com.gerson.desktoptoolbox'
const shortcutName = '桌面搭子.lnk'
const portableDescription = '桌面搭子（免安装版）'

const samePath = (left: string, right: string) => normalize(left).toLowerCase() === normalize(right).toLowerCase()

function installedVersion(target: string): string | undefined {
  if (basename(target).toLowerCase() !== 'gersontoolbox.exe') return
  try {
    const manifest = JSON.parse(readFileSync(join(dirname(target), 'resources', 'app.asar', 'package.json'), 'utf8'))
    if (manifest.name === 'gerson-desktop-toolbox' && typeof manifest.version === 'string') return manifest.version
  } catch { /* A moved installation can leave a broken link. */ }
}

type ShortcutOptions = { desktop: string; commonDesktop?: string; target: string; version: string; portable: boolean }

export function desktopShortcut(options: ShortcutOptions) {
  const { desktop, commonDesktop, target, version, portable } = options
  const paths = [...new Set([desktop, commonDesktop].filter((root): root is string => Boolean(root)).map(root => join(root, shortcutName)))]
  const details: ShortcutDetails = { target, cwd: dirname(target), args: '', icon: target, iconIndex: 0, appUserModelId: appId,
    description: portable ? portableDescription : '桌面搭子：整理桌面、记下待办，到点提醒喝水和活动' }

  function inspect(path: string) {
    const entry = lstatSync(path, { throwIfNoEntry: false })
    if (!entry) return { path, kind: 'missing' as const }
    if (entry.isFile()) {
      let link: ShortcutDetails | undefined
      try { link = shell.readShortcutLink(path) } catch { /* Preserve invalid or unreadable links. */ }
      if (link?.target && !link.args) {
        const current = samePath(link.target, target)
        const oldVersion = current ? version : installedVersion(link.target)
        const managed = link.appUserModelId === appId &&
          (link.description === portableDescription || basename(link.target).toLowerCase() === 'gersontoolbox.exe')
        if (current || oldVersion || managed) return { path, kind: 'owned' as const, current, oldVersion }
      }
    }
    return { path, kind: 'other' as const }
  }

  function create(path: string) {
    const temp = mkdtempSync(join(tmpdir(), 'gerson-shortcut-'))
    try {
      const source = join(temp, shortcutName)
      if (!shell.writeShortcutLink(source, 'create', details)) throw new Error('创建桌面快捷方式失败。')
      copyFileSync(source, path, constants.COPYFILE_EXCL)
    } finally { rmSync(temp, { recursive: true, force: true }) }
  }

  function update(path: string) {
    if (!shell.writeShortcutLink(path, 'update', details)) throw new Error('无法更新桌面快捷方式，请检查文件权限。')
  }

  function remove(paths: string[]) {
    const removed = new Map<string, Buffer>()
    try {
      for (const path of paths) {
        const backup = readFileSync(path)
        unlinkSync(path)
        removed.set(path, backup)
      }
    } catch {
      for (const [path, content] of removed) writeFileSync(path, content, { flag: 'wx' })
      throw new Error('无法移除桌面快捷方式，请检查文件权限。')
    }
  }

  return {
    get: () => paths.some(path => inspect(path).kind === 'owned'),
    set(enabled: boolean) {
      const entries = paths.map(inspect)
      const owned = entries.filter(entry => entry.kind === 'owned')
      if (!enabled) {
        remove(owned.map(entry => entry.path).reverse())
        return false
      }
      if (!owned.length) {
        if (entries.some(entry => entry.kind === 'other')) throw new Error('桌面已有同名文件，请先将它重命名。')
        create(paths[0])
      }
      for (const entry of owned) {
        if (!entry.current) update(entry.path)
      }
      return true
    },
    repair() {
      if (portable) return
      for (const path of paths) {
        const entry = inspect(path)
        if (entry.kind === 'owned' && !entry.current && entry.oldVersion && isNewer(version, entry.oldVersion)) update(path)
      }
    }
  }
}

export function registerDesktopShortcut(isSettingsWindow: (event: IpcMainInvokeEvent) => boolean, testDesktop?: string) {
  const portablePath = process.env.PORTABLE_EXECUTABLE_FILE
  const enabled = process.platform === 'win32' && (app.isPackaged || Boolean(testDesktop))
  const shortcut = desktopShortcut({ desktop: testDesktop || app.getPath('desktop'),
    commonDesktop: !testDesktop && process.env.PUBLIC ? join(process.env.PUBLIC, 'Desktop') : undefined,
    target: portablePath || process.execPath, version: app.getVersion(), portable: Boolean(portablePath) })
  const allowed = (event: IpcMainInvokeEvent) => event.senderFrame === event.sender.mainFrame && isSettingsWindow(event)
  ipcMain.handle('desktop-shortcut:get', event => enabled && allowed(event) && shortcut.get())
  ipcMain.handle('desktop-shortcut:set', (event, value: unknown) => {
    if (!enabled || !allowed(event) || typeof value !== 'boolean') throw new Error('请在 Windows 版的桌面设置中切换快捷方式。')
    return shortcut.set(value)
  })
  if (enabled && app.isPackaged && !testDesktop) {
    try { shortcut.repair() } catch (error) { console.error('[桌面快捷方式]', error) }
  }
}
