import { createHash } from 'node:crypto';
import { get } from 'node:http';
import { OAuthService } from '../database/prisma/oauth/oauth.service';
import { PrismaService } from '../database/prisma/prisma.service';

// During cutover only, imported grants must still be revocable at either
// installation. Bind the marker to the exact stored ciphertext, so a new
// token on a re-authorized client is never forwarded to the old authority.
export function importedGrantId(stored: string) {
  return 'import-' + createHash('sha256').update(stored).digest('hex');
}

function legacyGrantActive(token: string) {
  return new Promise<boolean>((resolve) => {
    const req = get(
      {
        socketPath: '/run/connection-read/reader.sock',
        path: '/oauth/active',
        headers: { authorization: 'Bearer ' + token },
        agent: false,
        signal: AbortSignal.timeout(9000),
      },
      (res) => {
        res.resume();
        resolve(res.statusCode === 204);
      },
    );
    req.on('error', () => resolve(false));
  });
}

type Grant = Awaited<ReturnType<OAuthService['getOrgByOAuthToken']>>;

// OAuthService already checks revocation, organization, membership and admin
// role. Studio never accepts workspace API keys, deleted apps, or the separate
// reviewer workspace. Require full membership for workspace-wide tools.
export async function studioGrant(
  db: PrismaService,
  grant: Grant,
  token: string,
  active: (token: string) => Promise<boolean> = legacyGrantActive,
) {
  if (
    !grant?.user?.activated ||
    !grant.accessToken ||
    !grant.oauthApp.dynamic ||
    !/^pos_[a-zA-Z0-9]{40}$/.test(token)
  )
    return false;
  const { organizationId, userId, oauthAppId } = grant;
  const [app, profiles] = await Promise.all([
    db.oAuthApp.findFirst({
      where: { id: oauthAppId, deletedAt: null },
      select: { id: true },
    }),
    db.profile.findMany({
      where: { organizationId, deletedAt: null },
      select: {
        id: true,
        members: { where: { userId }, select: { role: true } },
      },
    }),
  ]);
  if (
    !app ||
    !profiles.length ||
    profiles.some(
      (p) => !p.members.some((m) => m.role === 'OWNER' || m.role === 'MANAGER'),
    )
  )
    return false;
  // Retiring a source must never resurrect a token revoked there. A successful
  // authorization-code exchange replaces the token and makes it native.
  if (grant.id !== importedGrantId(grant.accessToken)) return true;
  if (process.env.MALI_MCP_RETIRED_SOURCE === 'true') return false;
  return active(token);
}
