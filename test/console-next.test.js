// The sign-in page's `next` target (client/src/console/lib/next.js): a path on this site, or the home page.
import assert from 'node:assert/strict'
import test from 'node:test'
import { hasNext, safeNext } from '../client/src/console/lib/next.js'

test('a same-origin path is kept, query included', () => {
  for (const value of [
    '/',
    '/account',
    '/w/ws_7226c3fa0806a6498e063828/p/pr_9d8381d154284f0a32e4a9f9/?c=3',
    '/w/ws_1/members?tab=history&x=a%20b',
    '/invite',
  ])
    assert.equal(safeNext(value), value)
})

test('anything that could leave the origin, or is not a single-slash path, is the home page', () => {
  for (const value of [
    'https://evil.example/',
    'http://evil.example',
    '//evil.example/path',
    '///evil.example',
    '/\\evil.example',
    '\\\\evil.example',
    '/%2F%2Fevil.example',
    '/%5cevil.example',
    'javascript:alert(1)',
    'account',
    ' /account',
    '/account\n',
    '/a b',
    '/#frag',
    '',
    null,
    undefined,
    42,
    '/' + 'a'.repeat(3000),
  ])
    assert.equal(safeNext(value), '/', String(value))
})

test('hasNext: only a usable target counts', () => {
  assert.equal(hasNext('?next=%2Fw%2Fws_1%2Fp%2Fpr_1%2F%3Fc%3D3'), true)
  assert.equal(hasNext('?next=%2F'), false)
  assert.equal(hasNext('?next=https%3A%2F%2Fevil.example'), false)
  assert.equal(hasNext(''), false)
})

test('only console pages and boards are followed, never a server endpoint', () => {
  for (const value of [
    '/api/workspaces',
    '/api/workspaces/ws_1/export?format=zip',
    '/auth/logout',
    '/auth/me',
    '/_console/x.js',
    '/health',
    '/signin',
    '/signup?next=/account',
    '/accountx',
  ])
    assert.equal(safeNext(value), '/', value)
  for (const value of ['/console', '/device?code=AB', '/invite?t=1', '/s/sh_1/', '/w/ws_1/settings'])
    assert.equal(safeNext(value), value)
  assert.equal(hasNext('?next=%2Fapi%2Fworkspaces'), false)
})
