import {
  Controller, Post, Req, Res, ServiceUnavailableException,
  UnauthorizedException, UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { get } from 'node:http';
import { OAuth2Client, type TokenPayload } from 'google-auth-library';
import type { Request, Response } from 'express';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { Provider } from '@gitroom/nestjs-libraries/database/prisma/generated/client';
import { ThrottlerRealIpGuard } from '@gitroom/nestjs-libraries/throttler/throttler.provider';

// Google rotates its public signing certificates. The isolated backend can
// only ask for these certificates, never pass a URL or a credential out.
function googleCertificates(): Promise<Record<string, string>> {
  return new Promise((resolve, reject) => {
    const request = get({
      socketPath: '/run/connection-read/reader.sock',
      path: '/public/google-certs',
      agent: false,
      signal: AbortSignal.timeout(8000),
    }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error('Certificates unavailable'));
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('error', reject);
      res.on('data', (chunk) => {
        body += chunk;
        if (body.length > 32768) res.destroy(new Error('Oversized certificate set'));
      });
      res.on('end', () => {
        try {
          const keys = JSON.parse(body);
          if (!keys || Array.isArray(keys) || !Object.keys(keys).length ||
              !Object.values(keys).every((key) => typeof key === 'string' &&
                key.startsWith('-----BEGIN CERTIFICATE-----'))) {
            throw new Error('Invalid certificate set');
          }
          resolve(keys);
        } catch (error) { reject(error); }
      });
    });
    request.on('error', reject);
  });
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
    const keys = await googleCertificates().catch(() => {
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
    response.cookie('auth', await this.auth.jwt(user), {
      secure: true, httpOnly: true, sameSite: 'strict', path: '/',
    });
    response.status(204).end();
  }
}
