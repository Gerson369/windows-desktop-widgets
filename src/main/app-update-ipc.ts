import { constants } from 'node:fs'
import { copyFile, rm } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, net, type IpcMainInvokeEvent } from 'electron'
import { checkForAppUpdates, createUpdateFetcher, downloadAppUpdate, type UpdateAsset } from './app-update'
import { startAppUpdateInstall } from './app-update-install'
import type { AppUpdateResult, UpdateEdition } from '../shared/app-update'

export function registerAppUpdates(
  isSettingsWindow: (event: IpcMainInvokeEvent) => boolean,
  restoreDesktop: () => Promise<void>,
  resumeDesktop: () => void
): void {
  const offers = new WeakMap<Electron.WebContents, UpdateAsset[]>()
  const portablePath = process.env.PORTABLE_EXECUTABLE_FILE || undefined
  const portableLaunch = Boolean(portablePath || process.env.PORTABLE_EXECUTABLE_DIR || process.env.PORTABLE_EXECUTABLE_APP_FILENAME)
  const currentEdition: UpdateEdition = portableLaunch ? 'portable' : 'setup'
  let installBusy = false
  const failure = (message: string): AppUpdateResult => ({ status: 'error', message })
  const fetchUpdate = createUpdateFetcher(net)
  const allowed = (event: IpcMainInvokeEvent) =>
    event.senderFrame === event.sender.mainFrame && isSettingsWindow(event)
  const describeOffer = (assets: UpdateAsset[]): AppUpdateResult => ({
    status: 'available', version: assets[0]!.version, currentEdition, editions: assets.map(asset => asset.edition)
  })

  ipcMain.handle('app-update:check', async (event): Promise<AppUpdateResult> => {
    if (!allowed(event)) return failure('请在助手设置中检查更新。')
    if (process.platform !== 'win32' || process.arch !== 'x64') return failure('目前提供 Windows x64 版本的更新。')
    if (installBusy) return failure('更新正在进行，请稍候。')
    offers.delete(event.sender)
    try {
      const assets = await checkForAppUpdates(app.getVersion(), fetchUpdate)
      if (!assets.length) return { status: 'current', version: app.getVersion(), currentEdition }
      offers.set(event.sender, assets)
      return describeOffer(assets)
    } catch (error) {
      return failure(error instanceof Error ? error.message : '检查更新失败，请重试。')
    }
  })

  ipcMain.handle('app-update:install', async (event: IpcMainInvokeEvent, edition: unknown): Promise<AppUpdateResult> => {
    if (!allowed(event)) return failure('请在助手设置中更新。')
    if (!app.isPackaged || process.platform !== 'win32' || process.arch !== 'x64') return failure('请使用 Windows x64 正式版进行更新。')
    if (edition !== 'setup' && edition !== 'portable') return failure('请选择要更新的版本。')
    const assets = offers.get(event.sender)
    if (!assets) return failure('请先检查更新。')
    const asset = assets.find(offer => offer.edition === edition)
    if (!asset) return failure('新版暂未提供所选版本，请重新检查。')
    if (edition === 'portable' && portableLaunch && (!portablePath || !isAbsolute(portablePath) || !/\.exe$/i.test(portablePath))) {
      return failure('无法确认原免安装版的位置，请从原来的免安装程序打开后再试。')
    }
    if (installBusy) return failure('更新正在进行，请稍候。')
    installBusy = true
    let downloadPath: string | undefined
    let savedPortablePath: string | undefined
    let portableSaved = false
    let desktopRestored = false
    try {
      if (edition === 'portable' && !portableLaunch) {
        const options: Electron.SaveDialogOptions = {
          title: '保存新版免安装版',
          defaultPath: join(app.getPath('downloads'), `桌面搭子-${asset.version}-免安装版.exe`),
          filters: [{ name: '免安装程序', extensions: ['exe'] }]
        }
        const window = BrowserWindow.fromWebContents(event.sender)
        const result = await (window ? dialog.showSaveDialog(window, options) : dialog.showSaveDialog(options))
        if (result.canceled) {
          installBusy = false
          return describeOffer(assets)
        }
        if (!result.filePath || !isAbsolute(result.filePath) || !/\.exe$/i.test(result.filePath)) throw new Error('请选择有效的 .exe 保存位置。')
        savedPortablePath = result.filePath
      }
      let lastPercent = -1
      downloadPath = await downloadAppUpdate(asset, join(app.getPath('temp'), 'GersonToolbox-updates'), fetchUpdate, (received, total) => {
        const percent = Math.floor(received * 100 / total)
        if (percent !== lastPercent && !event.sender.isDestroyed()) event.sender.send('app-update:progress', percent)
        lastPercent = percent
      })
      if (savedPortablePath) {
        try {
          await copyFile(downloadPath, savedPortablePath, constants.COPYFILE_EXCL)
          portableSaved = true
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('这个文件名已存在，请另选一个文件名保存免安装版。')
          throw error
        }
      }
      await restoreDesktop()
      desktopRestored = true
      await startAppUpdateInstall({
        downloadPath, portablePath: edition === 'portable' ? portablePath : undefined,
        savedPortablePath, resourcesPath: process.resourcesPath
      })
      setImmediate(() => app.quit())
      return { status: 'installing', version: asset.version }
    } catch (error) {
      try {
        if (desktopRestored) resumeDesktop()
        if (downloadPath) await rm(dirname(downloadPath), { recursive: true, force: true }).catch(cleanupError => console.error('[更新文件清理]', cleanupError))
      } finally {
        installBusy = false
      }
      if (portableSaved) return failure(`免安装版已保存到 ${savedPortablePath}。启动失败时，可退出桌面搭子后手动打开该文件。`)
      return failure(error instanceof Error ? error.message : '更新失败，请重试。')
    }
  })
}
