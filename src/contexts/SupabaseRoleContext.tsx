import { createContext, useContext, useState, useEffect } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { clearImpersonationSession, useImpersonationSession } from '../lib/impersonation'

export type PlatformRole = 'superadmin' | 'admin' | 'member'

interface SupabaseRoleContextValue {
  session: Session
  role: PlatformRole
  userId: string
  refreshRole: () => Promise<void>
}

const SupabaseRoleContext = createContext<SupabaseRoleContextValue | null>(null)

export function useSupabaseRole(): SupabaseRoleContextValue {
  const ctx = useContext(SupabaseRoleContext)
  if (!ctx) throw new Error('useSupabaseRole must be used inside SupabaseRoleProvider')
  return ctx
}

function extractRole(session: Session | null): PlatformRole {
  if (!session) return 'member'
  const r = session.user.app_metadata?.role
  if (r === 'superadmin' || r === 'admin') return r
  return 'member'
}

interface Props {
  children: React.ReactNode
  initialSession: Session
}

export function SupabaseRoleProvider({ children, initialSession }: Props) {
  const [session, setSession] = useState<Session>(initialSession)
  const [role, setRole] = useState<PlatformRole>(() => extractRole(initialSession))
  const storedImpersonation = useImpersonationSession()
  const impersonation = storedImpersonation?.superAdminUserId === session.user.id ? storedImpersonation : null

  useEffect(() => {
    if (storedImpersonation && storedImpersonation.superAdminUserId !== session.user.id) clearImpersonationSession()
  }, [storedImpersonation, session.user.id])

  async function refreshRole() {
    if (impersonation) return
    const { data } = await supabase.auth.refreshSession()
    if (data.session) {
      setSession(data.session)
      setRole(extractRole(data.session))
    }
  }

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, newSession) => {
      console.log('[SupabaseRoleProvider] auth event:', event, 'session:', newSession ? 'valid' : 'null')
      if (event === 'SIGNED_OUT') clearImpersonationSession()
      if (newSession) setSession(newSession)
      setRole(extractRole(newSession))
    })
    return () => subscription.unsubscribe()
  }, [])

  const impersonatedRole = impersonation?.targetUser.app_metadata?.role
  const effectiveRole: PlatformRole = impersonation
    ? impersonatedRole === 'admin' || impersonatedRole === 'superadmin' ? impersonatedRole : 'member'
    : role
  const effectiveUserId = impersonation?.targetUser.id ?? session.user.id
  return (
    <SupabaseRoleContext.Provider value={{ session, role: effectiveRole, userId: effectiveUserId, refreshRole }}>
      {children}
    </SupabaseRoleContext.Provider>
  )
}
