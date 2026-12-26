import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { UpdateEdition } from '../shared/app-update'

const repository = 'Gerson369/windows-desktop-widgets'
const latestRelease = `https://api.github.com/repos/${repository}/releases/latest`
const releasesPage = `https://github.com/${repository}/releases`
const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const assetHosts = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com'])
const maxPackageSize = 512 * 1024 * 1024
const downloadIdleMs = 30_000
const editions = ['setup', 'portable'] as const
const missingPackage = '新版尚未提供对应的更新包或 SHA-256 校验值，请稍后重试。'

export type { UpdateEdition } from '../shared/app-update'
export type UpdateFetch = (url: string, init: RequestInit) => Promise<Response>
export interface UpdateAsset {
  version: string
  edition: UpdateEdition
  name: string
  url: string
  size: number
  sha256: string
}

export function createUpdateFetcher(net: Pick<Electron.Net, 'request' | 'fetch'>): UpdateFetch {
  return (url, init) => {
    if (init.redirect !== 'manual') return net.fetch(url, init)
    // Electron 33's net.fetch rejects manual redirects without exposing Location.
    return new Promise<Response>((resolveResponse, reject) => {
      init.signal?.throwIfAborted()
      const request = net.request({ url, method: init.method || 'GET', redirect: 'manual', credentials: 'omit', cache: 'no-store' })
      let incoming: Readable | undefined
      const abort = () => {
        const error = new Error('下载已超时，请重试。')
        incoming?.destroy(error)
        request.abort()
        reject(error)
      }
      init.signal?.addEventListener('abort', abort, { once: true })
      const stopWatchingAbort = () => init.signal?.removeEventListener('abort', abort)
      request.once('close', () => { if (!incoming) stopWatchingAbort() })
      request.on('error', reject)
      request.once('redirect', (status, _method, location) => {
        resolveResponse(new Response(null, { status, headers: { location } }))
      })
      request.once('response', response => {
        if (!(response instanceof Readable)) {
          request.abort()
          reject(new Error('无法读取更新文件。'))
          return
        }
        const headers = new Headers()
        for (const name of ['content-length', 'retry-after', 'x-ratelimit-remaining', 'x-ratelimit-reset']) {
          const value = response.headers?.[name]
          if (value !== undefined) headers.set(name, String(value))
        }
        if (response.statusCode !== 200 || init.method === 'HEAD') {
          resolveResponse(new Response(null, { status: response.statusCode, headers }))
          request.abort()
          return
        }
        incoming = response
        response.once('close', stopWatchingAbort)
        response.once('aborted', () => response.destroy(new Error('下载连接已中断。')))
        resolveResponse(new Response(Readable.toWeb(response) as ReadableStream<Uint8Array>, { headers }))
      })
      request.end()
    })
  }
}

function versionParts(version: string): number[] {
  const parts = version.split('.').map(Number)
  if (!stableVersion.test(version) || !parts.every(Number.isSafeInteger)) throw new Error('版本号格式无效。')
  return parts
}

export function isNewer(candidate: string, current: string): boolean {
  const next = versionParts(candidate)
  const installed = versionParts(current)
  const difference = next.findIndex((part, index) => part !== installed[index])
  return difference !== -1 && next[difference] > installed[difference]
}

function packageName(version: string, edition: UpdateEdition): string {
  return `windows-desktop-widgets-${version}-x64-${edition}.exe`
}

function packageUrl(version: string, name: string): string {
  return `https://github.com/${repository}/releases/download/v${version}/${name}`
}

function validAsset(asset: UpdateAsset): boolean {
  return stableVersion.test(asset.version) && editions.includes(asset.edition)
    && asset.name === packageName(asset.version, asset.edition) && asset.url === packageUrl(asset.version, asset.name)
    && /^[0-9a-f]{64}$/.test(asset.sha256) && Number.isSafeInteger(asset.size) && asset.size > 0 && asset.size <= maxPackageSize
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function networkFailure(signal: AbortSignal, cause: unknown): Error {
  return new Error(signal.aborted ? '连接 GitHub 超时，请稍后重试。' : '无法连接 GitHub，请检查网络后重试。', { cause })
}

function httpFailure({ status, headers }: Response): Error {
  if (status === 429 || headers.get('x-ratelimit-remaining') === '0' || headers.has('retry-after')) {
    const retry = headers.get('retry-after')
    const reset = Number(headers.get('x-ratelimit-reset')) * 1000
    const next = retry ? (/^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry)) : reset
    const minutes = Math.ceil((next - Date.now()) / 60_000)
    return new Error(`GitHub 暂时限制请求频率（${status}），${minutes > 0 && Number.isFinite(minutes) ? `请约 ${minutes} 分钟后重试。` : '请稍后重试。'}`)
  }
  if (status === 403) return new Error('GitHub 拒绝了本次访问（403），请稍后重试。')
  return new Error(`访问 GitHub 失败（${status}），请稍后重试。`)
}

async function fetchResponse(fetcher: UpdateFetch, url: string, init: RequestInit & { signal: AbortSignal }): Promise<Response> {
  try {
    return await fetcher(url, init)
  } catch (cause) {
    throw networkFailure(init.signal, cause)
  }
}

function assetFromRelease(version: string, edition: UpdateEdition, entries: unknown[]): UpdateAsset | undefined {
  const name = packageName(version, edition)
  const entry = entries.find(item => record(item) && item.name === name)
  if (!record(entry) || entry.state !== 'uploaded' || typeof entry.browser_download_url !== 'string' ||
      typeof entry.size !== 'number' || typeof entry.digest !== 'string' || !entry.digest.startsWith('sha256:')) return
  const asset = { version, edition, name, size: entry.size, url: entry.browser_download_url, sha256: entry.digest.slice(7) }
  return validAsset(asset) ? asset : undefined
}

export async function checkForAppUpdate(currentVersion: string, edition: UpdateEdition, fetcher: UpdateFetch): Promise<UpdateAsset | null> {
  const assets = await checkForAppUpdates(currentVersion, fetcher)
  if (!assets.length) return null
  const asset = assets.find(item => item.edition === edition)
  if (!asset) throw new Error(missingPackage)
  return asset
}

export async function checkForAppUpdates(currentVersion: string, fetcher: UpdateFetch): Promise<UpdateAsset[]> {
  const signal = AbortSignal.timeout(20_000)
  const response = await fetchResponse(fetcher, latestRelease, {
    redirect: 'error', credentials: 'omit', cache: 'no-store', signal,
    headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'Gerson-Desktop-Widgets' }
  })
  if (!response.ok) {
    await response.body?.cancel()
    if (response.status === 403 || response.status === 429) {
      // Published releases and their checksums are also available on the project's public download page.
      return checkPublishedPage(currentVersion, fetcher, signal, response)
    }
    throw httpFailure(response)
  }
  const release: unknown = await response.json().catch(cause => {
    if (cause instanceof SyntaxError) throw new Error('GitHub 返回的版本信息无效，请稍后重试。')
    throw networkFailure(signal, cause)
  })
  if (!record(release) || release.draft !== false || release.prerelease !== false ||
      typeof release.tag_name !== 'string' || !release.tag_name.startsWith('v')) throw new Error('未取得有效的正式发布版本。')
  const version = release.tag_name.slice(1)
  if (!isNewer(version, currentVersion)) return []
  const entries = Array.isArray(release.assets) ? release.assets : []
  const assets = editions.map(edition => assetFromRelease(version, edition, entries)).filter(asset => asset !== undefined)
  if (!assets.length) throw new Error(missingPackage)
  return assets
}

async function checkPublishedPage(currentVersion: string, fetcher: UpdateFetch, signal: AbortSignal, apiResponse: Response): Promise<UpdateAsset[]> {
  const page = await fetchResponse(fetcher, releasesPage + '/latest', { method: 'HEAD', redirect: 'manual', credentials: 'omit', signal })
  await page.body?.cancel()
  const location = page.headers.get('location')
  if (![301, 302, 303, 307, 308].includes(page.status) || !location) throw httpFailure(apiResponse)
  const tagLink = new URL(location, releasesPage + '/latest').href
  const prefix = releasesPage + '/tag/v'
  if (!tagLink.startsWith(prefix)) throw new Error('GitHub 返回了无效的正式版本地址。')
  const version = tagLink.slice(prefix.length)
  if (!isNewer(version, currentVersion)) return []
  const manifest = await releaseChecksums(version, fetcher, signal)
  const results = await Promise.allSettled(editions.map(edition => assetFromChecksums(version, edition, manifest, fetcher, signal)))
  const assets = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
  if (!assets.length) throw results.find(result => result.status === 'rejected')!.reason
  return assets
}

async function releaseChecksums(version: string, fetcher: UpdateFetch, signal: AbortSignal): Promise<string[]> {
  const sums = await openReleaseFile(packageUrl(version, 'SHA256SUMS.txt'), fetcher, signal)
  if (!sums.body) throw new Error('未取得新版校验清单，请稍后重试。')
  // The project publishes this small checksum manifest alongside its two executables.
  const reader = sums.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > 16_384) throw new Error('新版校验清单过大。')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  return Buffer.concat(chunks).toString('utf8').split(/\r?\n/)
}

async function assetFromChecksums(version: string, edition: UpdateEdition, manifest: string[], fetcher: UpdateFetch, signal: AbortSignal): Promise<UpdateAsset> {
  const name = packageName(version, edition)
  const url = packageUrl(version, name)
  const entries = manifest.map(line => /^([\da-f]{64}) [ *](.+)$/i.exec(line)).filter(match => match?.[2] === name)
  if (entries.length !== 1) throw new Error('新版校验清单缺少唯一匹配的下载文件。')
  const metadata = await openReleaseFile(url, fetcher, signal, 'HEAD')
  const asset = { version, edition, name, url, size: Number(metadata.headers.get('content-length')), sha256: entries[0]![1].toLowerCase() }
  if (!validAsset(asset)) throw new Error('无法确认更新包大小或校验值，请稍后重试。')
  return asset
}

async function openReleaseFile(address: string, fetcher: UpdateFetch, signal: AbortSignal, method = 'GET'): Promise<Response> {
  let url = address
  for (let redirects = 0; redirects <= 3; redirects++) {
    const response = await fetchResponse(fetcher, url, { signal, method, redirect: 'manual', credentials: 'omit', cache: 'no-store' })
    if (response.status === 200) return response
    await response.body?.cancel()
    const location = response.headers.get('location')
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) throw httpFailure(response)
    const next = new URL(location, url)
    if (next.protocol !== 'https:' || next.port || next.username || next.password || !assetHosts.has(next.hostname)) {
      throw new Error('更新包跳转地址无效。')
    }
    url = next.href
  }
  throw new Error('下载更新时跳转次数过多。')
}

export async function downloadAppUpdate(asset: UpdateAsset, directory: string, fetcher: UpdateFetch,
  onProgress?: (received: number, total: number) => void): Promise<string> {
  if (!validAsset(asset)) throw new Error('更新包信息无效。')
  await mkdir(directory, { recursive: true })
  const deadline = AbortSignal.timeout(15 * 60_000)
  try {
    return await downloadAttempt(asset, directory, fetcher, deadline, onProgress)
  } catch (error) {
    if (!(error instanceof DownloadIdleError) || deadline.aborted) throw error
    onProgress?.(0, asset.size)
    return downloadAttempt(asset, directory, fetcher, deadline, onProgress)
  }
}

class DownloadIdleError extends Error {
  constructor(cause: unknown) {
    super('GitHub 下载连续 30 秒未收到数据，请重试或从官网下载。', { cause })
  }
}

async function readDownloadChunk(reader: ReadableStreamDefaultReader<Uint8Array>, signal: AbortSignal) {
  signal.throwIfAborted()
  let rejectRead: (reason: unknown) => void
  const aborted = new Promise<never>((_resolve, reject) => { rejectRead = reject })
  const abort = () => rejectRead(signal.reason)
  signal.addEventListener('abort', abort, { once: true })
  try {
    return await Promise.race([reader.read(), aborted])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

async function downloadAttempt(asset: UpdateAsset, directory: string, fetcher: UpdateFetch, deadline: AbortSignal,
  onProgress?: (received: number, total: number) => void): Promise<string> {
  const staging = await mkdtemp(join(resolve(directory), 'update-'))
  const file = join(staging, asset.name)
  const idle = new AbortController()
  const signal = AbortSignal.any([deadline, idle.signal])
  let idleTimer: ReturnType<typeof setTimeout>
  const startIdleTimer = () => setTimeout(() => idle.abort(), downloadIdleMs)
  idleTimer = startIdleTimer()
  try {
    const response = await openReleaseFile(asset.url, fetcher, signal)
    if (!response.body) throw new Error('更新包下载内容为空。')
    const body = response.body
    const hash = createHash('sha256')
    let received = 0
    async function* checkedChunks() {
      const reader = body.getReader()
      try {
        for (;;) {
          const { done, value } = await readDownloadChunk(reader, signal).catch(cause => { throw networkFailure(signal, cause) })
          if (done) break
          if (!value.byteLength) continue
          clearTimeout(idleTimer)
          idleTimer = startIdleTimer()
          received += value.byteLength
          if (received > asset.size) throw new Error('下载文件大小与发布记录不符。')
          hash.update(value)
          yield value
          onProgress?.(received, asset.size)
        }
      } finally {
        const cancellation = reader.cancel().catch(() => {})
        reader.releaseLock()
        if (!signal.aborted) await cancellation
      }
    }
    await pipeline(checkedChunks(), createWriteStream(file, { flags: 'wx' }), { signal })
    clearTimeout(idleTimer)
    if (received !== asset.size || hash.digest('hex') !== asset.sha256) throw new Error('下载文件未通过完整性校验，请重新下载。')
    return file
  } catch (error) {
    clearTimeout(idleTimer)
    await rm(staging, { recursive: true, force: true })
    if (deadline.aborted) throw networkFailure(deadline, error)
    if (idle.signal.aborted) throw new DownloadIdleError(error)
    throw error
  } finally {
    clearTimeout(idleTimer)
  }
}
