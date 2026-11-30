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

async function loadPage(response) {
  const urls = downloadUrls('2.9.1')
  const links = editions.map((edition, i) => ({ dataset: { download: edition }, href: urls[i] }))
  const label = { textContent: 'v2.9.1' }
  const elements = { 'a[data-download]': links, '[data-release-version]': [label] }
  const document = { querySelectorAll: selector => elements[selector] }
  await runInNewContext(script, { fetch: async () => response, document })
  return { urls: links.map(link => link.href), version: label.textContent }
}

test('switches both downloads and the version label to a complete release', async () => {
  const page = await loadPage({ ok: true, json: async () => release })
  assert.deepEqual(page, { urls: downloadUrls('2.10.0'), version: 'v2.10.0' })
})

test('keeps both static downloads when GitHub rate-limits requests', async () => {
  const page = await loadPage({ ok: false, status: 403 })
  assert.deepEqual(page, { urls: downloadUrls('2.9.1'), version: 'v2.9.1' })
})

test('keeps both static downloads until the portable asset is uploaded', async () => {
  const page = await loadPage({ ok: true, json: async () => ({ ...release, assets: assets.slice(0, 1) }) })
  assert.deepEqual(page, { urls: downloadUrls('2.9.1'), version: 'v2.9.1' })
})
