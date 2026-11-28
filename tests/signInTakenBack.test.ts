import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { flickrHttp, onSignInTakenBack } from '../src/main/flickr'
import { tokenOfRequest } from '../src/main/signInCheck'

// When Flickr takes the sign-in back, any signed call signs you out and shows the sign-in page (#316), instead of a raw "Invalid auth token".

function serve(status: number, body: string): Promise<{ url: string; close: () => void }> {
  return new Promise(resolve => {
    const server = createServer((_q, s) => { s.writeHead(status, { 'Content-Type': 'text/plain' }); s.end(body) })
      .listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/x`, close: () => server.close() }))
  })
}
const signed = (token: string): { headers: { Authorization: string } } => ({ headers: { Authorization: `OAuth oauth_consumer_key="k", oauth_token="${token}", oauth_signature="s"` } })

test('the sign-in token is read from the request that carried it, and a public request has none', () => {
  assert.equal(tokenOfRequest('OAuth oauth_consumer_key="k", oauth_token="abc-123", oauth_signature="s"'), 'abc-123')
  assert.equal(tokenOfRequest('OAuth oauth_consumer_key="k", oauth_signature="s"'), null)
  assert.equal(tokenOfRequest(undefined), null)
})

test('a signed call that Flickr refuses because the sign-in was taken back is reported with that sign-in, however Flickr says it', async () => {
  const told: string[] = []
  onSignInTakenBack(t => told.push(t))
  const flickrSays = await serve(200, '{"stat":"fail","code":98,"message":"Invalid auth token"}')
  const oauthSays = await serve(401, 'oauth_problem=token_revoked')
  const fine = await serve(200, '{"stat":"ok"}')
  const busy = await serve(500, 'oops')
  try {
    await flickrHttp.get(flickrSays.url, signed('one'))
    await assert.rejects(flickrHttp.get(oauthSays.url, signed('two')))
    assert.deepEqual(told, ['one', 'two'])
    // none of these may sign anyone out: a public call, a good answer, a Flickr that is only busy
    await flickrHttp.get(flickrSays.url)
    await flickrHttp.get(fine.url, signed('three'))
    await assert.rejects(flickrHttp.get(busy.url, signed('four')))
    assert.deepEqual(told, ['one', 'two'])
  } finally { flickrSays.close(); oauthSays.close(); fine.close(); busy.close() }
})

test('the main process signs out only if the call carried the sign-in still in use', () => {
  const index = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8')
  assert.match(index, /loadToken\(\)\?\.accessToken !== token\) return/)
  assert.match(index, /app:signInTakenBack/)
})
