const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { runInNewContext } = require('node:vm')

const script = readFileSync(join(__dirname, '../docs/downloads.js'), 'utf8')
const editions = ['setup', 'portable']

function downloadUrls(version) {
  return editions.map(edition =>
    `https://github.com/Gerson369/windows-desktop-widgets/releases/download/v${version}/windows-desktop-widgets-${version}-x64-${edition}.exe`)
}

const assets = downloadUrls('2.10.0').map(url => ({
  name: url.split('/').pop(), browser_download_url: url, size: 1024, state: 'uploaded'
}))
const release = { tag_name: 'v2.10.0', draft: false, prerelease: false, assets }

async function loadPage(response, countPages = []) {
  const urls = downloadUrls('2.9.1')
  const links = editions.map((edition, i) => ({ dataset: { download: edition }, href: urls[i] }))
  const label = { textContent: 'v2.9.1' }
  const elements = { 'a[data-download]': links, '[data-release-version]': [label] }
  const stats = { '[data-download-total]': { textContent: 'snapshot' }, '[data-download-details]': { textContent: 'snapshot' } }
  const document = { querySelectorAll: selector => elements[selector], querySelector: selector => stats[selector] }
  const fetch = async url => {
    if (url.endsWith('/latest')) return response
    const page = Number(new URL(url).searchParams.get('page'))
    const releases = countPages[page - 1]
    if (!releases) return { ok: false, status: 403 }
    return { ok: true, json: async () => releases }
  }
  await runInNewContext(script, { fetch, document })
  return {
    downloads: { urls: links.map(link => link.href), version: label.textContent },
    total: stats['[data-download-total]'].textContent,
    details: stats['[data-download-details]'].textContent
  }
}

test('switches both downloads and the version label to a complete release', async () => {
  const page = await loadPage({ ok: true, json: async () => release })
  assert.deepEqual(page.downloads, { urls: downloadUrls('2.10.0'), version: 'v2.10.0' })
})

test('keeps both static downloads when GitHub rate-limits requests', async () => {
  const page = await loadPage({ ok: false, status: 403 })
  assert.deepEqual(page.downloads, { urls: downloadUrls('2.9.1'), version: 'v2.9.1' })
  assert.equal(page.total, 'snapshot')
})

test('keeps both static downloads until the portable asset is uploaded', async () => {
  const page = await loadPage({ ok: true, json: async () => ({ ...release, assets: assets.slice(0, 1) }) })
  assert.deepEqual(page.downloads, { urls: downloadUrls('2.9.1'), version: 'v2.9.1' })
})

const countedRelease = {
  ...release,
  assets: [
    { ...assets[0], download_count: 3 }, { ...assets[1], download_count: 4 },
    { name: 'SHA256SUMS.txt', state: 'uploaded', download_count: 100 }
  ]
}

test('totals only Windows packages across every page of public stable releases', async () => {
  const firstPage = [countedRelease, ...Array(99).fill({ ...countedRelease, prerelease: true })]
  const { total, details } = await loadPage({ ok: false }, [firstPage, [countedRelease, { ...countedRelease, draft: true }]])
  assert.equal(total, '累计下载 14 次')
  assert.match(details, /^安装版 6 次 · 免安装版 8 次 .*统计于 \d{4}-\d{2}-\d{2}$/)
})

test('keeps the full published snapshot when a later stats page is rate limited', async () => {
  const page = await loadPage({ ok: true, json: async () => release }, [Array(100).fill(countedRelease)])
  assert.equal(page.total, 'snapshot')
  assert.equal(page.details, 'snapshot')
  assert.deepEqual(page.downloads, { urls: downloadUrls('2.10.0'), version: 'v2.10.0' })
})
