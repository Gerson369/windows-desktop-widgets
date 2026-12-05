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
const packageVersion = require('../package.json').version

function downloadUrls(version) {
  return editions.map(edition =>
    `https://github.com/Gerson369/windows-desktop-widgets/releases/download/v${version}/windows-desktop-widgets-${version}-x64-${edition}.exe`)
}

const assets = downloadUrls('2.10.0').map((url, index) => ({
  id: index + 1, name: url.split('/').pop(), browser_download_url: url, size: 1024, state: 'uploaded'
}))
const release = { tag_name: 'v2.10.0', draft: false, prerelease: false, assets }

const baseline = { startedAt: '2026-12-01T04:00:00Z', setup: { 1: 3 }, portable: { 2: 4 } }

async function loadPage(response, countPages = [], startingCounts = baseline) {
  const links = Array.from(html.matchAll(/data-download="([^"]+)" href="([^"]+)"/g), ([, edition, href]) => ({
    dataset: { download: edition }, href
  }))
  const label = { textContent: html.match(/data-release-version>([^<]+)</)[1] }
  const elements = { 'a[data-download]': links, '[data-release-version]': [label] }
  const stats = { '[data-download-total]': { textContent: initialTotal }, '[data-download-details]': { textContent: initialDetails } }
  const document = { querySelectorAll: selector => elements[selector], querySelector: selector => stats[selector] }
  const fetch = async url => {
    if (url === './site/download-baseline.json') return {
      ok: startingCounts !== null, json: async () => startingCounts
    }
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
  assert.deepEqual(page.downloads, { urls: downloadUrls(packageVersion), version: `v${packageVersion}` })
  assert.equal(page.total, '下载统计暂不可用')
  assert.doesNotMatch(page.details, /\d/)
})

test('keeps both static downloads until the portable asset is uploaded', async () => {
  const page = await loadPage({ ok: true, json: async () => ({ ...release, assets: assets.slice(0, 1) }) })
  assert.deepEqual(page.downloads, { urls: downloadUrls(packageVersion), version: `v${packageVersion}` })
})

test('an older GitHub response does not roll back the published download links', async () => {
  const version = '2.9.7'
  const olderAssets = downloadUrls(version).map(browser_download_url => ({
    name: browser_download_url.split('/').pop(), browser_download_url, size: 1024, state: 'uploaded'
  }))
  const page = await loadPage({ ok: true, json: async () => ({ ...release, tag_name: `v${version}`, assets: olderAssets }) })
  assert.deepEqual(page.downloads, { urls: downloadUrls(packageVersion), version: `v${packageVersion}` })
})

const countedRelease = {
  ...release,
  assets: [
    { ...assets[0], download_count: 3 }, { ...assets[1], download_count: 4 },
    { name: 'SHA256SUMS.txt', state: 'uploaded', download_count: 100 }
  ]
}

test('counts gains and newly published assets across complete pages, counting overlapping IDs once', async () => {
  const firstPage = [countedRelease, ...Array(99).fill({ ...countedRelease, prerelease: true })]
  const newRelease = { ...release, assets: [{ ...assets[0], id: 3, download_count: 5 }] }
  const start = { ...baseline, portable: { 2: 2, 99: 200 } } // Asset 99 has been taken down.
  const draft = { ...newRelease, draft: true, assets: [{ ...assets[0], id: 4, download_count: 100 }] }
  const { total, details } = await loadPage({ ok: false }, [firstPage, [countedRelease, newRelease, draft]], start)
  assert.match(total, /新增下载 7 次$/)
  assert.match(details, /安装版 5 次 · 免安装版 2 次/)
})

test('shows no number when a later stats page is rate limited', async () => {
  const page = await loadPage({ ok: true, json: async () => release }, [Array(100).fill(countedRelease)])
  assert.equal(page.total, '下载统计暂不可用')
  assert.equal(page.details, initialDetails)
  assert.deepEqual(page.downloads, { urls: downloadUrls('2.10.0'), version: 'v2.10.0' })
})

test('shows zero new downloads when positive lifetime counts match the starting record', async () => {
  const page = await loadPage({ ok: false }, [[countedRelease]])
  assert.match(page.total, /新增下载 0 次$/)
  assert.match(page.details, /安装版 0 次 · 免安装版 0 次/)
  assert.match(page.details, /12:00/)
})

test('withholds the total for missing counts, stale upstream counts or an unavailable starting record', async () => {
  const incomplete = { ...release, assets: [countedRelease.assets[0], assets[1]] }
  const missing = await loadPage({ ok: false }, [[incomplete]])
  assert.equal(missing.total, '下载统计暂不可用')
  assert.equal(missing.details, initialDetails)
  const stale = { ...release, assets: [{ ...assets[0], download_count: 2 }, { ...assets[1], download_count: 10 }] }
  assert.equal((await loadPage({ ok: false }, [[stale]])).total, initialTotal)
  for (const invalid of [null, { ...baseline, portable: null }, { ...baseline, setup: { 1: -1 } }]) {
    assert.equal((await loadPage({ ok: false }, [[countedRelease]], invalid)).total, initialTotal)
  }
})
