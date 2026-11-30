async function refreshDownloadLinks() {
  const repository = 'Gerson369/windows-desktop-widgets'
  const response = await fetch(`https://api.github.com/repos/${repository}/releases/latest`, {
    credentials: 'omit'
  })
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

// Both static links stay usable when the release API is offline or rate-limited.
refreshDownloadLinks().catch(() => {})
