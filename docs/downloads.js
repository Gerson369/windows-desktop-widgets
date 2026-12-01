const repository = 'Gerson369/windows-desktop-widgets'
const releasesApi = `https://api.github.com/repos/${repository}/releases`

async function refreshDownloadLinks() {
  const response = await fetch(`${releasesApi}/latest`, { credentials: 'omit' })
  if (!response.ok) return

  const release = await response.json()
  const version = /^v(\d+\.\d+\.\d+)$/.exec(release?.tag_name)?.[1]
  if (!version || release.draft !== false || release.prerelease !== false || !Array.isArray(release.assets)) return

  const downloads = new Map()
  for (const edition of ['setup', 'portable']) {
    const name = `windows-desktop-widgets-${version}-x64-${edition}.exe`
    const url = `https://github.com/${repository}/releases/download/v${version}/${name}`
    const available = release.assets.some(asset => asset?.state === 'uploaded' && asset.name === name &&
      asset.size > 0 && asset.browser_download_url === url)
    if (!available) return
    downloads.set(edition, url)
  }

  for (const link of document.querySelectorAll('a[data-download]')) {
    if (downloads.has(link.dataset.download)) link.href = downloads.get(link.dataset.download)
  }
  for (const label of document.querySelectorAll('[data-release-version]')) label.textContent = release.tag_name
}

async function refreshDownloadCount() {
  const counts = { setup: 0, portable: 0 }
  const countedIds = new Set()
  for (let page = 1; ; page++) {
    const response = await fetch(`${releasesApi}?per_page=100&page=${page}`, { credentials: 'omit', cache: 'no-store' })
    if (!response.ok) return
    const releases = await response.json()
    if (!Array.isArray(releases)) return
    for (const release of releases) {
      if (release?.draft === true || release?.prerelease === true) continue
      if (release?.draft !== false || release?.prerelease !== false || !Array.isArray(release.assets)) return
      for (const asset of release.assets) {
        const edition = /^windows-desktop-widgets-\d+\.\d+\.\d+-x64-(setup|portable)\.exe$/.exec(asset.name)?.[1]
        if (!edition || asset.state !== 'uploaded') continue
        if (!Number.isSafeInteger(asset.id) || !Number.isSafeInteger(asset.download_count) || asset.download_count < 0) return
        if (countedIds.has(asset.id)) continue
        countedIds.add(asset.id)
        counts[edition] += asset.download_count
      }
    }
    if (releases.length < 100) break
  }
  if (!countedIds.size) return

  document.querySelector('[data-download-total]').textContent =
    `GitHub 正式版累计下载 ${(counts.setup + counts.portable).toLocaleString('zh-CN')} 次`
  document.querySelector('[data-download-details]').textContent =
    `安装版 ${counts.setup.toLocaleString('zh-CN')} 次 · 免安装版 ${counts.portable.toLocaleString('zh-CN')} 次`
}

Promise.allSettled([refreshDownloadLinks(), refreshDownloadCount()])
