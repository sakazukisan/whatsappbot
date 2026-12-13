import test from 'node:test'
import assert from 'node:assert/strict'
import { DownloadError, validateDownloadUrl } from './download.js'

test('accepts public video links from supported platforms', () => {
  assert.equal(validateDownloadUrl('https://www.instagram.com/reel/example/'), 'https://www.instagram.com/reel/example/')
  assert.equal(validateDownloadUrl('https://youtube.com/shorts/example'), 'https://youtube.com/shorts/example')
  assert.equal(validateDownloadUrl('https://vm.tiktok.com/example'), 'https://vm.tiktok.com/example')
})

test('rejects unsupported, non-web, and deceptive URLs', () => {
  for (const url of [
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://instagram.com.evil.example/reel/example',
    'https://example.com/video',
    'https://user:pass@youtube.com/shorts/example',
    'https://youtube.com:8443/shorts/example'
  ]) {
    assert.throws(() => validateDownloadUrl(url), DownloadError, url)
  }
})
