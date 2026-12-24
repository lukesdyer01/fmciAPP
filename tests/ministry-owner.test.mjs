import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const source = readFileSync(new URL('../supabase/functions/dynamic-endpoint/index.ts', import.meta.url), 'utf8')
function section(start, end) {
  const i = source.indexOf(start)
  assert.ok(i >= 0)
  return source.slice(i, source.indexOf(end, i) + end.length)
}
const code = [
  section('function callerRole(', '\n}'),
  section('function orgRole(', '\n}'),
  section('app.put(`${BASE}/admin/orgs/:id/owner`', '\n});'),
  section('app.put(`${BASE}/orgs`', '\n});'),
].join('\n')
const js = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText

function setup(role) {
  const routes = {}
  let orgs = [{ id: 'a', members: ['owner', 'admin', 'moderator', 'member'].map(role => ({ userId: role, role, addedAt: 'original' })) },
    { id: 'b', members: [{ userId: 'other', role: 'admin' }] }]
  const kv = { get: () => structuredClone(orgs), set: (_, value) => { orgs = value } }
  const caller = { id: 'caller', app_metadata: { role } }
  orgs[0].members.push({ userId: caller.id, role: 'admin' })
  new Function('app', 'BASE', 'kv', 'getCallerUser', 'serializeOrg', js)(
    { put: (path, handler) => { routes[path] = handler } }, '', kv, () => caller, org => org)
  const call = (path, body) => routes[path]({
    req: { header: () => '', param: () => ({ id: 'a' }), json: () => body },
    json: (_, status = 200) => status,
  })
  return { read: kv.get, transfer: userId => call('/admin/orgs/:id/owner', { userId }), save: body => call('/orgs', body) }
}

test('only superadmins can transfer to another admin of the same ministry', async () => {
  for (const role of ['admin', 'member', 'superadmin']) {
    const api = setup(role)
    const before = api.read()
    for (const id of role === 'superadmin' ? ['caller', 'owner', 'moderator', 'member', 'other'] : ['admin']) {
      assert.equal(await api.transfer(id), role === 'superadmin' ? 400 : 403)
      assert.deepEqual(api.read(), before)
    }
  }
})

test('ownership swaps roles and survives stale or forged bulk saves', async () => {
  const api = setup('superadmin')
  const expected = api.read()
  expected[0].members[0].role = 'admin'
  expected[0].members[1].role = 'owner'
  const stale = api.read()
  assert.equal(await api.transfer('admin'), 200)
  assert.deepEqual(api.read(), expected)
  await api.save(stale)
  assert.deepEqual(api.read(), expected)
  const admin = setup('admin')
  await admin.save(expected)
  assert.deepEqual(admin.read(), stale)
})
