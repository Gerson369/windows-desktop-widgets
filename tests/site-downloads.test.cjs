const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { runInNewContext } = require('node:vm')

const script = readFileSync(join(__dirname, '../docs/downloads.js'), 'utf8')
const html = readFileSync(join(__dirname, '../docs/index.html'), 'utf8')
const initialTotal = html.match(/data-download-total>([^<]*)</)[1]
const initialDetails = html.match(/data-download-details>([^<]*)</)[1]
const editions = ['setup', 'portable']

function downloadUrls(version) {
  return editions.map(edition =>
    `https://github.com/Gerson369/windows-desktop-widgets/releases/download/v${version}/windows-desktop-widgets-${version}-x64-${edition}.exe`)
}

const assets = downloadUrls('2.10.0').map((url, index) => ({
  id: index + 1, name: url.split('/').pop(), browser_download_url: url, size: 1024, state: 'uploaded'
}))
const release = { tag_name: 'v2.10.0', draft: false, prerelease: false, assets }

async function loadPage(response, countPages = []) {
  const urls = downloadUrls('2.9.1')
  const links = editions.map((edition, i) => ({ dataset: { download: edition }, href: urls[i] }))
  const label = { textContent: 'v2.9.1' }
  const elements = { 'a[data-download]': links, '[data-release-version]': [label] }
  const stats = { '[data-download-total]': { textContent: initialTotal }, '[data-download-details]': { textContent: initialDetails } }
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
  assert.equal(page.total, '下载统计暂不可用')
  assert.doesNotMatch(page.details, /\d/)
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

test('totals only Windows packages across complete pages, counting overlapping asset IDs once', async () => {
  const firstPage = [countedRelease, ...Array(99).fill({ ...countedRelease, prerelease: true })]
  const olderRelease = { ...release, assets: [{ ...assets[0], id: 3, download_count: 5 }] }
  const { total, details } = await loadPage({ ok: false }, [firstPage, [countedRelease, olderRelease, { ...countedRelease, draft: true }]])
  assert.equal(total, 'GitHub 正式版累计下载 12 次')
  assert.equal(details, '安装版 8 次 · 免安装版 4 次')
})

test('shows no number when a later stats page is rate limited', async () => {
  const page = await loadPage({ ok: true, json: async () => release }, [Array(100).fill(countedRelease)])
  assert.equal(page.total, '下载统计暂不可用')
  assert.equal(page.details, initialDetails)
  assert.deepEqual(page.downloads, { urls: downloadUrls('2.10.0'), version: 'v2.10.0' })
})

test('shows a genuine zero and withholds a total when a package count is missing', async () => {
  const zero = { ...release, assets: assets.map(asset => ({ ...asset, download_count: 0 })) }
  const page = await loadPage({ ok: false }, [[zero]])
  assert.equal(page.total, 'GitHub 正式版累计下载 0 次')
  assert.equal(page.details, '安装版 0 次 · 免安装版 0 次')
  const incomplete = { ...release, assets: [zero.assets[0], assets[1]] }
  const missing = await loadPage({ ok: false }, [[incomplete]])
  assert.equal(missing.total, '下载统计暂不可用')
  assert.equal(missing.details, initialDetails)
})
