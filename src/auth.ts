import { createHash } from 'node:crypto'
import type { Profile } from './types.js'

// The future client supplies the verified identity after sign-in.
export interface RemoteIdentity { issuer: string; subject: string; displayName: string }
export interface LoginGrant { accessToken: string; expiresAt: number; identity: RemoteIdentity }
export const authRoutes = { signIn: 'POST /v1/auth/sessions', whoAmI: 'GET /v1/auth/me', signOut: 'DELETE /v1/auth/sessions/current' } as const
export interface AuthService {
  signIn(input: { identifier: string; password: string }): Promise<LoginGrant>
  whoAmI(accessToken: string): Promise<RemoteIdentity>
  signOut(accessToken: string): Promise<void>
}

export function profileForIdentity(identity: RemoteIdentity): Profile {
  const key = createHash('sha256').update(JSON.stringify([identity.issuer, identity.subject])).digest('hex')
  return { id: 'remote-' + key, name: identity.displayName }
}
