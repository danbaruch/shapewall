import { test } from 'node:test'
import assert from 'node:assert/strict'
import { splitLinks } from '../client/src/board/commentLinks.js'

test('B-18: web addresses in a reply become links, without the sentence punctuation after them', () => {
  assert.deepEqual(splitLinks('Opened https://github.com/acme/app/pull/9.'), [
    { text: 'Opened ' },
    { text: 'https://github.com/acme/app/pull/9', href: 'https://github.com/acme/app/pull/9' },
    { text: '.' },
  ])
  assert.deepEqual(
    splitLinks('(see https://example.com/a_(b))').map((part) => part.href || null),
    [null, 'https://example.com/a_(b)', null],
  )
  assert.deepEqual(splitLinks('no links here'), [{ text: 'no links here' }])
  assert.deepEqual(splitLinks('javascript:alert(1) ftp://x'), [{ text: 'javascript:alert(1) ftp://x' }])
})

test('compact Markdown labels only for the board origin', () => {
  const url = 'https://board.test/p?comment=4&viewport=phone'
  assert.deepEqual(splitLinks('See [Phone](' + url + ').', 'https://board.test'), [
    { text: 'See ' },
    { text: 'Phone', href: url },
    { text: '.' },
  ])
  assert.equal(splitLinks('[Here](' + url + ')', 'https://else.test')[1].text, url)
  assert.equal(splitLinks('https://name@board.test/')[0].href, undefined)
})
