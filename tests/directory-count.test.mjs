import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

test('directory counts all active accounts while returning only visible profiles', async () => {
  const source = readFileSync(new URL('../supabase/functions/dynamic-endpoint/index.ts', import.meta.url), 'utf8')
  const start = source.indexOf('function memberStatus(')
  const route = source.slice(start, source.indexOf('\n});', start) + 4)
  const users = Array.from({ length: 24 }, (_, id) => ({
    id, confirmed_at: '2026-12-01', user_metadata: { onboarding_complete: id < 20 },
  }))
  users.push({ id: 24 }, { id: 25, confirmed_at: '2026-12-01', user_metadata: { status: 'suspended' } })
  let handler
  const js = ts.transpileModule(route, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('app', 'BASE', 'getCallerUser', 'listAuthUsers', js)(
    { get: (_, fn) => { handler = fn } }, '', () => users[0], () => users)
  const request = flag => handler({
    req: { header: () => '', query: key => key === 'includeTotal' ? flag : undefined },
    json: value => value,
  })
  const { activeTotal, members } = await request('1')
  assert.equal(activeTotal, 24)
  assert.deepEqual(members.map(m => m.id), users.slice(1, 20).map(u => u.id))
  assert.deepEqual(await request(), members)
})
