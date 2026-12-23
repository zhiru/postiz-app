import {
  Controller, Post, Req, Res, ServiceUnavailableException,
  UnauthorizedException, UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { request as httpRequest } from 'node:http';
import { readFileSync } from 'node:fs';
import { OAuth2Client, type TokenPayload } from 'google-auth-library';
import type { Request, Response } from 'express';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { Provider } from '@gitroom/nestjs-libraries/database/prisma/generated/client';
import { ThrottlerRealIpGuard } from '@gitroom/nestjs-libraries/throttler/throttler.provider';

export function pilotLoginEnabled(env: NodeJS.ProcessEnv): boolean {
  return env.MALI_CONNECTION_READER === 'true' && (
    env.PILOT_MALI_SSO === 'true' ||
    !!(env.PILOT_GOOGLE_CLIENT_ID && env.PILOT_GOOGLE_REVIEWER)
  );
}

// Only these operations exist on the private Unix socket. Do not let callers
// choose the network destination or pass the access token back to the gateway.
function readIdentity(proof?: { code: string; nonce: string; verifier: string }): Promise<Record<string, string>> {
  const payload = proof ? JSON.stringify(proof) : '';
  return new Promise((resolve, reject) => {
    const request = httpRequest({
      socketPath: '/run/connection-read/reader.sock',
      path: proof ? '/identity/exchange' : '/public/google-certs',
      method: proof ? 'POST' : 'GET',
      headers: proof ? {
        'content-type': 'application/json', 'content-length': Buffer.byteLength(payload),
      } : {},
      agent: false,
      signal: AbortSignal.timeout(proof ? 10500 : 8000),
    }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(res.statusCode === 401 ? new UnauthorizedException() : new ServiceUnavailableException());
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('error', reject);
      res.on('data', (chunk) => {
        body += chunk;
        if (body.length > (proof ? 2048 : 32768)) res.destroy(new Error('Oversized identity response'));
      });
      res.on('end', () => {
        try {
          const values = JSON.parse(body);
          if (!values || typeof values !== 'object' || Array.isArray(values) || !Object.keys(values).length ||
              !Object.values(values).every((value) => typeof value === 'string' &&
                (proof || value.startsWith('-----BEGIN CERTIFICATE-----')))) {
            throw new Error('Invalid identity response');
          }
          resolve(values);
        } catch { reject(new ServiceUnavailableException()); }
      });
    });
    request.on('error', reject);
    request.end(payload || undefined);
  });
}

type Binding = { sub: string; email: string; localEmail: string; userId: string };

export function boundReviewer(bindings: Binding[], identity: Record<string, string>): Binding | undefined {
  if (!identity.sub || !identity.email || !Array.isArray(bindings)) return undefined;
  const matches = bindings.filter((b) => b?.sub === identity.sub || b?.email === identity.email);
  if (matches.length !== 1) return undefined;
  const member = matches[0];
  if (member.sub !== identity.sub || member.email !== identity.email ||
      typeof member.userId !== 'string' || !member.userId ||
      typeof member.localEmail !== 'string' || !member.localEmail) return undefined;
  return member;
}

export function matchesSsoMember(
  user: Pick<Member, 'id' | 'email' | 'deletedAt' | 'activated' | 'isSuperAdmin'>,
  binding: Binding,
) {
  return user.id === binding.userId && user.email.toLowerCase() === binding.localEmail &&
    user.activated && !user.deletedAt && !user.isSuperAdmin;
}

export function intendedReviewer(
  claims: TokenPayload | undefined, nonce: string, client: string,
  now = Math.floor(Date.now() / 1000),
) {
  return !!claims && claims.email_verified === true && !!claims.email &&
    !!claims.sub && claims.aud === client && (!claims.azp || claims.azp === client) &&
    /^[a-f0-9]{64}$/.test(nonce) && claims.nonce === nonce &&
    claims.exp > now && claims.iat >= now - 300 && claims.iat <= now + 30;
}

type Member = NonNullable<Awaited<ReturnType<UsersService['getUserByProvider']>>>;

export function matchesPilotMember(
  user: Pick<Member, 'id' | 'providerId' | 'email' | 'deletedAt' | 'activated' | 'isSuperAdmin'>,
  claims: TokenPayload,
  reviewer: string,
) {
  return user.id === reviewer && user.providerId === claims.sub &&
    !user.deletedAt && user.activated && !user.isSuperAdmin &&
    user.email.toLowerCase() === claims.email?.toLowerCase();
}

// Not mounted in production. The gateway consumes the browser-bound nonce
// before forwarding this request. No registration, linking or invitations.
@Controller('auth/pilot')
export class PilotGoogleController {
  constructor(private auth: AuthService, private users: UsersService) {}

  @Post('sso')
  @UseGuards(ThrottlerRealIpGuard)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async sso(@Req() req: Request, @Res() response: Response) {
    const { code, nonce, verifier } = req.body || {};
    if (process.env.PILOT_MALI_SSO !== 'true' || !req.is('application/json') ||
        req.headers.origin !== process.env.FRONTEND_URL ||
        typeof code !== 'string' || !/^[\w.~-]{20,8192}$/.test(code) ||
        typeof nonce !== 'string' || !/^[\w-]{43}$/.test(nonce) ||
        typeof verifier !== 'string' || !/^[\w-]{43}$/.test(verifier))
      throw new UnauthorizedException();
    const identity = await readIdentity({ code, nonce, verifier }).catch((error) => {
      if (error instanceof UnauthorizedException) throw error;
      throw new ServiceUnavailableException();
    });
    let member: Binding | undefined;
    try {
      member = boundReviewer(JSON.parse(readFileSync('/run/pilot-sso-members', 'utf8')), identity);
    } catch { throw new ServiceUnavailableException(); }
    if (!member) throw new UnauthorizedException();
    const user = await this.users.getUserById(member.userId);
    if (!user || !matchesSsoMember(user, member)) throw new UnauthorizedException();
    return this.complete(user, response);
  }

  @Post('google')
  @UseGuards(ThrottlerRealIpGuard)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async login(@Req() req: Request, @Res() response: Response) {
    const client = process.env.PILOT_GOOGLE_CLIENT_ID;
    const reviewer = process.env.PILOT_GOOGLE_REVIEWER;
    const { credential, nonce } = req.body || {};
    if (!client || !reviewer || !req.is('application/json') ||
        req.headers.origin !== process.env.FRONTEND_URL ||
        typeof credential !== 'string' || credential.length > 8192 ||
        !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(credential) ||
        typeof nonce !== 'string' || !/^[a-f0-9]{64}$/.test(nonce)) {
      throw new UnauthorizedException();
    }
    const keys = await readIdentity().catch(() => {
      throw new ServiceUnavailableException();
    });
    // Do not propagate errors from the verifier. They can contain the token.
    const ticket = await new OAuth2Client().verifySignedJwtWithCertsAsync(
      credential, keys, client, ['accounts.google.com', 'https://accounts.google.com'],
    ).catch(() => undefined);
    const id = ticket?.getPayload();
    if (!id || !intendedReviewer(id, nonce, client)) throw new UnauthorizedException();
    const user = await this.users.getUserByProvider(id.sub, Provider.GOOGLE);
    if (!user || !matchesPilotMember(user, id, reviewer)) {
      throw new UnauthorizedException();
    }
    return this.complete(user, response);
  }

  private async complete(user: Member, response: Response) {
    response.cookie('auth', await this.auth.jwt(user), {
      secure: true, httpOnly: true, sameSite: 'strict', path: '/',
    });
    response.status(204).end();
  }
}
