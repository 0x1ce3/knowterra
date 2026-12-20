import { useEffect, useState, type ReactNode } from 'react'
import { LogOut } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { accountRequest, checkIdentity, identity, startIdentity, type Identity } from '@/lib/identity'

const changeKey = 'knowterra-classroom-update'
function changed() {
  try { localStorage.setItem(changeKey, String(Date.now())) } catch { /* private browser */ }
  window.location.reload()
}

export function AccountButton() {
  const [failed, setFailed] = useState(false)
  const user = identity()
  if (user.mode === 'local') return null
  async function leave() {
    try {
      const response = await accountRequest('/api/identity/logout', { method: 'POST' })
      if (response.ok) return changed()
    } catch { /* leave the error visible */ }
    setFailed(true)
  }
  return <Button variant="ghost" size="sm" onClick={leave} title={user.learner_id ?? undefined} aria-label="退出登录">
    <LogOut />{failed ? '退出失败，重试' : <span className="hidden max-w-28 truncate lg:inline">{user.learner_id}</span>}
  </Button>
}

export function ClassroomGate({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Identity>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    void startIdentity().then(value => { if (live) setUser(value) })
      .catch(() => { if (live) setError('暂时无法连接学习服务。') })
    function expired() {
      setUser({ ...identity(), authenticated: false })
      setError('会话已结束，请重新登录。')
    }
    function sync(event: StorageEvent) { if (event.key === changeKey) window.location.reload() }
    function resume() {
      if (identity().mode === 'classroom' && !document.hidden) void checkIdentity().catch(() => {})
    }
    window.addEventListener('storage', sync)
    window.addEventListener('knowterra-expired', expired)
    document.addEventListener('visibilitychange', resume)
    return () => {
      live = false
      window.removeEventListener('storage', sync)
      window.removeEventListener('knowterra-expired', expired)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [])
  if (user?.authenticated) return children
  async function login(form: HTMLFormElement) {
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/identity/login', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(form))) })
      if (response.ok) return changed()
      setError(response.status === 429 ? '尝试次数过多，请稍后再试。' : '账号或密码不正确。')
    } catch { setError('暂时无法连接学习服务。') }
    setBusy(false)
  }
  return <main className="grid min-h-dvh place-items-center bg-muted/40 p-5">
    <Card className="w-full max-w-sm">
      <CardHeader><CardTitle>知洲 · {user ? '班级登录' : '连接中'}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {!user && error && <Button onClick={() => window.location.reload()}>重新连接</Button>}
        {user && <form className="space-y-4" onSubmit={e => { e.preventDefault(); void login(e.currentTarget) }}>
          <Label htmlFor="username">账号</Label><Input name="username" id="username" autoComplete="username" required />
          <Label htmlFor="password">密码</Label><Input name="password" id="password" type="password" autoComplete="current-password" required />
          <Button type="submit" className="w-full" disabled={busy}>{busy ? '登录中…' : '登录'}</Button>
        </form>}
      </CardContent>
    </Card>
  </main>
}
