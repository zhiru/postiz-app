import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { get } from 'node:http';
import { z } from 'zod';
import { timingSafeEqual } from 'node:crypto';
import { ProfileService } from '../profiles/profile.service';
import { Prisma, ProfileRole } from '../generated/client';
import {
  ActorScope,
  BrandScope,
  brand,
  channelInfo,
  channels,
  StudioRepository,
} from './studio.repository';
import { reviewCode, tokenDigest } from '../review-links/review-links.service';
import { ClientInput, ControlInput } from '../../../dtos/studio/studio.dto';

// The pilot backend has no internet route. Only the separate reader owns grants.
const reading = z.strictObject({
  state: z.enum([
    'ok',
    'setup',
    'mismatch',
    'forbidden',
    'reconnect',
    'wait',
    'approval',
    'unavailable',
    'credit',
    'insufficient',
  ]),
  publications: z.number().int().nonnegative().optional(),
  audience: z.number().int().nonnegative().optional(),
  latest: z.iso.datetime().optional(),
  checkedAt: z.iso.datetime().optional(),
});
export function canReadConnections(s: ActorScope) {
  return (
    (process.env.MALI_PILOT === 'true' || process.env.MALI_PRODUCTION === 'true') &&
    process.env.MALI_STUDIO_LOCAL === 'true' &&
    process.env.MALI_CONNECTION_READER === 'true' &&
    ['OWNER', 'MANAGER'].includes(s.role)
  );
}
async function readConnection(s: ActorScope, id: string, allowCost = false) {
  const ids = [s.organizationId, s.profileId, id];
  if (!ids.every((k) => /^[a-z0-9_-]{1,90}$/i.test(k)))
    throw new ForbiddenException();
  const failed = { state: 'unavailable' as const };
  try {
    return await new Promise<z.infer<typeof reading>>((resolve) => {
      const req = get(
        {
          socketPath: '/run/connection-read/reader.sock',
          path: '/v1/' + ids.join('/'),
          agent: false,
          headers: { 'X-Allow-Cost': allowCost ? '1' : '0' },
          signal: AbortSignal.timeout(20500),
        },
        (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('error', () => resolve(failed));
          res.on('data', (chunk: string) => {
            text += chunk;
            if (text.length > 1024) {
              resolve(failed);
              res.destroy();
            }
          });
          res.on('end', () => {
            try {
              resolve(
                res.statusCode === 200
                  ? reading.parse(JSON.parse(text))
                  : failed,
              );
            } catch {
              resolve(failed);
            }
          });
        },
      );
      req.on('error', () => resolve(failed));
    });
  } catch {
    return failed;
  }
}

const networks = [
  'instagram',
  'facebook',
  'linkedin',
  'tiktok',
  'youtube',
  'threads',
  'pinterest',
];
// The offline directory implements the account chooser without OAuth, API keys or outbound traffic.
export const sandboxDirectory = ['Loja de teste', 'Estúdio de teste'].flatMap(
  (group, i) =>
    networks.map((network) => ({
      id: 'z' + i + '-' + network,
      group,
      network,
      name:
        group +
        ' · ' +
        (
          {
            instagram: 'Instagram',
            facebook: 'Facebook',
            tiktok: 'TikTok',
            linkedin: 'LinkedIn',
            youtube: 'YouTube',
            pinterest: 'Pinterest',
            threads: 'Threads',
          } as Record<string, string>
        )[network],
    })),
);
function account(id: string) {
  const item = sandboxDirectory.find((x) => x.id === id);
  if (!item) throw new BadRequestException('Conta de teste inválida.');
  return item;
}
const localId = (id: string) => 'studio-local-' + id;
const inactive = () =>
  new NotFoundException(
    'Convite indisponível. Confira o código ou peça um novo convite.',
  );
@Injectable()
export class StudioControlService {
  constructor(
    private readonly store: StudioRepository,
    private readonly profiles: ProfileService,
  ) {}
  async info(s: ActorScope) {
    const [visible, invites, linked, own, access] = await Promise.all([
      this.profiles.getAccessibleProfiles(
        s.organizationId,
        s.userId,
        s.orgRole,
      ),
      this.store.read.studioInvite.findMany({
        where: brand(s),
        orderBy: { createdAt: 'desc' },
        take: 80,
        select: {
          id: true,
          email: true,
          kind: true,
          account: true,
          role: true,
          acceptedAt: true,
          revokedAt: true,
          expiresAt: true,
          createdAt: true,
        },
      }),
      this.store.read.integration.findMany({
        where: {
          organizationId: s.organizationId,
          internalId: { startsWith: 'studio-local-' },
          deletedAt: null,
        },
        select: { internalId: true, profileId: true, id: true },
      }),
      this.store.read.profile.findFirst({
        where: {
          id: s.profileId,
          organizationId: s.organizationId,
          deletedAt: null,
        },
        select: { apiKey: true },
      }),
      this.store.read.providerCredential.findFirst({
        where: { ...brand(s), provider: 'zernio' },
        select: { id: true },
      }),
    ]);
    return {
      profiles: visible.map(({ id, name }) => ({ id, name })),
      reader: canReadConnections(s),
      admin: s.orgRole !== 'USER',
      hasKey: !!own?.apiKey,
      invites,
      zernio: !!access,
      accounts: (process.env.MALI_PRODUCTION === 'true' ? [] : sandboxDirectory).map((a) => {
        const row = linked.find((i) => i.internalId === localId(a.id));
        return {
          ...a,
          used: !!row,
          channel: row?.profileId === s.profileId ? row.id : null,
        };
      }),
    };
  }
  private async connect(
    tx: Prisma.TransactionClient,
    s: BrandScope,
    id: string,
  ) {
    const item = account(id);
    const check = await tx.providerCredential.findFirst({
      where: { ...brand(s), provider: 'zernio' },
      select: { id: true },
    });
    if (!check)
      throw new BadRequestException(
        'Configure a credencial de teste do Zernio neste perfil.',
      );
    const found = await tx.integration.findFirst({
      where: { organizationId: s.organizationId, internalId: localId(id) },
      select: { id: true },
    });
    if (found)
      throw new ConflictException(
        'A conta já tem vínculo. Para trocar de perfil, use Transferir.',
      );
    return tx.integration.create({
      data: {
        ...brand(s),
        internalId: localId(id),
        name: item.name,
        profile: 'teste_' + item.id.replace('-', '_'),
        providerIdentifier: item.network,
        type: 'social',
        picture: '/branding/mali-icon.svg',
        token: 'teste-' + reviewCode(),
        customInstanceDetails: JSON.stringify({
          source: 'zernio',
          simulation: true,
        }),
      },
      select: channelInfo,
    });
  }
  async run(s: ActorScope, b: ControlInput) {
    const { organizationId: org, profileId: profile } = s;
    if (b.action === 'rotate' || b.action === 'check-key') {
      if (s.orgRole === 'USER') throw new ForbiddenException();
      if (b.action === 'rotate') {
        const result = await this.profiles.updateApiKey(org, profile);
        return { key: result.apiKey };
      }
      const row = await this.store.read.profile.findFirst({
        where: { organizationId: org, id: profile, deletedAt: null },
        select: { apiKey: true },
      });
      return {
        valid:
          !!row?.apiKey &&
          timingSafeEqual(
            Buffer.from(tokenDigest(row.apiKey)),
            Buffer.from(tokenDigest(b.key)),
          ),
      };
    }
    if (b.action === 'revoke') {
      const count = await this.store.read.studioInvite.updateMany({
        where: { ...brand(s), id: b.id, revokedAt: null, acceptedAt: null },
        data: { revokedAt: new Date() },
      });
      if (!count.count) throw inactive();
      return { revoked: true };
    }
    if (b.action === 'invite' || b.action === 'request') {
      if (b.action === 'invite') {
        await this.profiles.assertCanGrantProfileRole(
          org,
          profile,
          { userId: s.userId, orgRole: s.orgRole },
          b.role,
        );
        if (!b.email.endsWith('@example.test'))
          throw new BadRequestException(
            'Na homologação, use um endereço fictício terminado em @example.test.',
          );
      } else {
        account(b.account);
        if (
          !(await this.store.read.providerCredential.findFirst({
            where: { ...brand(s), provider: 'zernio' },
            select: { id: true },
          }))
        )
          throw new BadRequestException('Vincule o Zernio de teste primeiro.');
      }
      const code = reviewCode();
      const result = await this.store.read.studioInvite.create({
        data: {
          ...brand(s),
          createdById: s.userId,
          tokenHash: tokenDigest(code),
          ...(b.action === 'invite'
            ? { email: b.email, role: b.role, kind: 'member' }
            : { account: b.account, kind: 'channel' }),
          expiresAt: new Date(
            Date.now() + (b.action === 'invite' ? b.days : 7) * 86400000,
          ),
        },
        select: { id: true, expiresAt: true },
      });
      return { ...result, path: '/convite/' + result.id, code };
    }
    if (process.env.MALI_PRODUCTION === 'true' && b.action === 'connect') throw new ForbiddenException();
    if (b.action === 'connect')
      return this.store.atomic((tx) => this.connect(tx, s, b.account));
    if (!('id' in b)) throw new BadRequestException();
    const source = await this.store.channel(s, b.id);
    if (b.action === 'inspect-account') {
      if (
        !canReadConnections(s) ||
        source.internalId.startsWith('studio-local-')
      )
        throw new ForbiddenException();
      return readConnection(s, source.id, b.allowCost);
    }
    if (!source.internalId.startsWith('studio-local-'))
      throw new ForbiddenException('O canal do piloto é protegido.');
    if (b.action === 'move') {
      if (b.target === profile)
        throw new BadRequestException('Escolha outro perfil.');
      const role = await this.profiles.getEffectiveProfileRole(
        org,
        b.target,
        s.userId,
        s.orgRole,
      );
      if (!role || !['OWNER', 'MANAGER'].includes(role))
        throw new ForbiddenException();
      return this.store.atomic(async (tx) => {
        const [posts, rules, flows, issues] = await Promise.all([
          tx.post.count({ where: { integrationId: b.id } }),
          tx.repostRule.count({
            where: {
              organizationId: org,
              deletedAt: null,
              OR: [
                { sourceIntegrationId: b.id },
                { destinations: { some: { integrationId: b.id } } },
              ],
            },
          }),
          tx.flow.count({ where: { integrationId: b.id, deletedAt: null } }),
          tx.statusEvent.count({
            where: {
              integrationId: b.id,
              profileId: profile,
              resolvedAt: null,
            },
          }),
        ]);
        if (posts || rules || flows || issues)
          throw new ConflictException(
            'Canal com histórico, regras ou incidentes. Transfira um canal novo para preservar os dados desta marca.',
          );
        const target = await tx.profile.findFirst({
          where: { id: b.target, organizationId: org, deletedAt: null },
          select: { id: true },
        });
        if (!target) throw new ForbiddenException();
        return tx.integration.update({
          where: {
            id: b.id,
            organizationId: org,
            profileId: profile,
            deletedAt: null,
          },
          data: { profileId: target.id },
          select: { id: true, profileId: true },
        });
      });
    }
    const disabled = b.action === 'disconnect';
    return this.store.atomic(async (tx) => {
      const updated = await tx.integration.updateMany({
        where: { ...channels(s), id: b.id, disabled: !disabled },
        data: { disabled },
      });
      if (!updated.count)
        throw new ConflictException('Confira o estado atual do canal.');
      if (disabled)
        await tx.statusEvent.create({
          data: {
            ...brand(s),
            integrationId: b.id,
            entityId: b.id,
            type: 'CHANNEL_DISCONNECT',
            severity: 'WARNING',
            channelName: source.name,
            providerIdentifier: source.providerIdentifier,
            message: 'Conexão de teste pausada.',
          },
        });
      else
        await tx.statusEvent.updateMany({
          where: {
            ...brand(s),
            integrationId: b.id,
            type: 'CHANNEL_DISCONNECT',
            resolvedAt: null,
          },
          data: { resolvedAt: new Date() },
        });
      return { disabled };
    });
  }
  async guest(b: ClientInput) {
    if (b.action !== 'open' && b.action !== 'accept') throw inactive();
    return this.store.atomic(async (tx) => {
      const where = {
        id: b.id,
        tokenHash: tokenDigest(b.code),
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        profile: { deletedAt: null },
      };
      const invite = await tx.studioInvite.findFirst({
        where,
        include: { profile: { select: { name: true, organizationId: true } } },
      });
      if (!invite || invite.organizationId !== invite.profile.organizationId)
        throw inactive();
      const creator = await tx.userOrganization.findFirst({
        where: {
          userId: invite.createdById,
          organizationId: invite.organizationId,
          disabled: false,
          user: { deletedAt: null },
        },
        select: { role: true },
      });
      if (!creator) throw inactive();
      if (creator.role === 'USER') {
        const person = await tx.profileMember.findFirst({
          where: {
            profileId: invite.profileId,
            userId: invite.createdById,
            role: { in: ['OWNER', 'MANAGER'] },
          },
        });
        if (!person) throw inactive();
      }
      const title = invite.account
        ? account(invite.account).name
        : invite.profile.name;
      if (b.action === 'open')
        return {
          kind: invite.kind,
          title,
          brand: invite.profile.name,
          role: invite.role,
          expiresAt: invite.expiresAt,
        };
      const result = await tx.studioInvite.updateMany({
        where,
        data: { acceptedAt: new Date() },
      });
      if (result.count !== 1) throw inactive();
      if (invite.kind === 'channel' && invite.account) {
        await this.connect(tx, invite, invite.account);
      } else if (
        invite.kind === 'member' &&
        invite.role &&
        invite.email?.endsWith('@example.test')
      ) {
        const { organizationId, profileId } = invite;
        // Demonstrate membership only. The account has no password, cannot sign in and gets no workspace administration.
        let member = await tx.user.findFirst({
          where: { email: invite.email, providerName: 'LOCAL' },
          select: { id: true, activated: true },
        });
        if (member?.activated) throw inactive();
        if (!member)
          member = await tx.user.create({
            data: {
              name: b.name,
              email: invite.email,
              activated: false,
              providerName: 'LOCAL',
              timezone: 180,
            },
            select: { id: true, activated: true },
          });
        const userId = member.id;
        const orgMember = await tx.userOrganization.findFirst({
          where: { organizationId, userId },
          select: { id: true, disabled: true, role: true },
        });
        if (orgMember && (orgMember.disabled || orgMember.role !== 'USER'))
          throw inactive();
        if (!orgMember)
          await tx.userOrganization.create({
            data: { organizationId, userId, role: 'USER' },
          });
        await tx.profileMember.create({
          data: { profileId, userId, role: invite.role as ProfileRole },
        });
      } else throw inactive();
      return { saved: true };
    });
  }
}
