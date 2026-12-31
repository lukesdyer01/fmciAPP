import { useSyncExternalStore } from 'react'

export interface ImpersonatedAuthUser {
  id: string
  email?: string
  created_at?: string
  user_metadata?: Record<string, any>
  app_metadata?: Record<string, any>
}

export interface ImpersonationSession {
  token: string
  superAdminUserId: string
  organizationId: string
  organizationName: string
  organizationRole: 'owner' | 'admin'
  reason: string
  startedAt: string
  expiresAt: string
  targetUser: ImpersonatedAuthUser
}

const STORAGE_KEY = 'fmci-admin-impersonation'
let activeSession: ImpersonationSession | null = readSession()
const listeners = new Set<() => void>()

function readSession(): ImpersonationSession | null {
  if (typeof window === 'undefined') return null
  try {
    const value = sessionStorage.getItem(STORAGE_KEY)
    if (!value) return null
    const parsed = JSON.parse(value) as ImpersonationSession
    if (!parsed.token || !parsed.targetUser?.id || Date.parse(parsed.expiresAt) <= Date.now()) {
      sessionStorage.removeItem(STORAGE_KEY)
      return null
    }
    return parsed
  } catch {
    return null
  }
}

function publish() {
  for (const listener of listeners) listener()
}

export function getImpersonationSession() {
  return activeSession
}

export function setImpersonationSession(session: ImpersonationSession) {
  activeSession = session
  try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session)) } catch {}
  publish()
}

export function clearImpersonationSession() {
  activeSession = null
  try { sessionStorage.removeItem(STORAGE_KEY) } catch {}
  publish()
}

export function useImpersonationSession() {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => activeSession,
    () => null,
  )
}
