export type Identity = {
  mode: 'local' | 'classroom'
  authenticated: boolean
  learner_id: string | null
  role: 'student' | 'teacher' | 'owner' | 'admin' | null
}

// A tab binds to one account for the lifetime of its mounted workspace.
let account: Identity = { mode: 'local', authenticated: true, role: null, learner_id: 'default' }
export function identity() { return account }
export function learnerScope() { return account.learner_id ?? 'default' }
export function canCreate() { return !account.role || account.role === 'admin' }
export function canConfigure() { return !account.role || account.role === 'admin' }
export function projectPreference() {
  return account.mode === 'local' ? 'knowterra-project' : 'knowterra-project:' + learnerScope()
}

export async function accountRequest(path: string, init?: RequestInit) {
  if (account.mode === 'local') return fetch(path, init)
  const headers = new Headers(init?.headers)
  headers.set('X-Knowterra-Account', learnerScope())
  const response = await fetch(path, { ...init, headers })
  if (response.status === 401 || response.status === 409) {
    // A 409 can also mean a stale question. Only discard the mounted workspace on an identity change.
    if (response.status === 401) window.dispatchEvent(new Event('knowterra-expired'))
    else if ((await response.clone().json().catch(() => null))?.code === 'account_changed') {
      window.dispatchEvent(new Event('knowterra-expired'))
    }
  }
  return response
}

async function readIdentity() {
  const res = await fetch('/api/identity', { cache: 'no-store' })
  if (!res.ok) throw new Error('无法核对登录状态')
  const data: Identity = await res.json()
  if (!['local', 'classroom'].includes(data.mode)) throw new Error('登录状态无效')
  return data
}

export async function startIdentity() {
  account = await readIdentity()
  return account
}

export async function checkIdentity() {
  const fresh = await readIdentity()
  if (fresh.learner_id !== account.learner_id || fresh.role !== account.role ||
      fresh.mode !== account.mode || fresh.authenticated !== account.authenticated) {
    window.location.reload()
  }
}
