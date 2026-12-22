import {
  Injectable,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { AiCredentialRepository } from '../../../ai/ai-credential.repository';
import { STATIC_CATALOGS } from '../../../ai/ai-catalog.static';
import { EncryptionService } from '../../../crypto/encryption.service';
import { CredentialsInput } from '../../../dtos/studio/studio.dto';
import { CredentialService } from '../credentials/credential.service';
import { BrandScope, StudioRepository, channels } from './studio.repository';

const list = Object.entries(STATIC_CATALOGS).flatMap(([provider, byKind]) =>
  Object.entries(byKind).map(([kind, options]) => ({
    provider,
    kind,
    models: options.map(({ id, displayName }) => ({
      id,
      name: displayName || id,
    })),
  })),
);
const catalog = [
  ...list,
  {
    provider: 'openrouter',
    kind: 'TEXT',
    models: [
      { id: 'openai/gpt-4.1', name: 'GPT-4.1' },
      { id: 'deepseek/deepseek-chat', name: 'DeepSeek Chat' },
    ],
  },
  { provider: 'facebook', kind: 'META', models: [] },
  { provider: 'zernio', kind: 'ZERNIO', models: [] },
];
@Injectable()
export class StudioCredentialsService {
  constructor(
    private readonly ai: AiCredentialRepository,
    private readonly encryption: EncryptionService,
    private readonly providers: CredentialService,
    private readonly store: StudioRepository,
  ) {}
  async list(s: BrandScope) {
    const [items, social] = await Promise.all([
      this.ai.findManyByOrg(s.organizationId, s.profileId),
      this.providers.listByOrg(s.organizationId, s.profileId),
    ]);
    return {
      catalog,
      items: [
        ...items
          .filter((i) => i.scope === 'PROFILE')
          .map(
            ({
              kind,
              provider,
              model,
              fallbackModel,
              lastTestStatus,
              updatedAt,
            }) => ({
              kind,
              provider,
              model,
              fallbackModel,
              lastTestStatus,
              updatedAt,
            }),
          ),
        ...social
          .filter((i) => ['facebook', 'zernio'].includes(i.provider))
          .map(({ provider, updatedAt }) => ({
            kind: provider === 'facebook' ? 'META' : 'ZERNIO',
            provider,
            updatedAt,
          })),
      ],
    };
  }
  async run(s: BrandScope, b: CredentialsInput) {
    const { organizationId: org, profileId: profile } = s;
    const { kind, provider } = b;
    const item = catalog.find(
      (c) => c.provider === provider && c.kind === kind,
    );
    if (!item)
      throw new BadRequestException('Selecione um provedor do catálogo.');
    if (b.action === 'models') return item;
    const isTest = (key: unknown) =>
      typeof key === 'string' && /^teste-[a-zA-Z0-9_-]{6,100}$/.test(key);
    if (kind === 'META' || kind === 'ZERNIO') {
      if (b.action === 'remove') {
        await this.providers.delete(org, provider, profile);
        return { removed: true };
      }
      if (b.action === 'save') {
        const previous = !b.secret
          ? (await this.providers.getRaw(org, provider, profile))?.studioKey
          : null;
        if (isTest(previous)) return { saved: true };
        await this.providers.save(
          org,
          provider,
          { studioKey: b.secret || 'teste-' + randomBytes(20).toString('hex') },
          profile,
        );
        return { saved: true };
      }
      const conf = await this.providers.getRaw(org, provider, profile);
      if (!isTest(conf?.studioKey))
        throw new BadRequestException(
          'Cadastre uma credencial de teste para esta marca.',
        );
      const accounts = await this.store.read.integration.findMany({
        where: {
          ...channels(s),
          ...(kind === 'META'
            ? {
                providerIdentifier: {
                  in: ['instagram', 'facebook', 'instagram-standalone'],
                },
              }
            : { internalId: { startsWith: 'studio-local-' } }),
        },
        select: { name: true, disabled: true, refreshNeeded: true },
      });
      return { valid: true, accounts, mode: 'offline' };
    }
    const prior = await this.ai.findOne(org, 'PROFILE', kind, profile);
    if (b.action === 'remove') {
      if (prior?.provider !== provider) throw new NotFoundException();
      await this.ai.delete(org, 'PROFILE', kind, profile);
      return { removed: true };
    }
    if (b.action === 'save') {
      if (
        !item.models.some((m) => m.id === b.model) ||
        (b.fallback &&
          (!item.models.some((m) => m.id === b.fallback) ||
            b.fallback === b.model))
      )
        throw new BadRequestException(
          'Revise o modelo principal e a alternativa.',
        );
      const previous =
        prior?.provider === provider && !b.secret
          ? this.encryption.decryptJson(prior.encryptedData).apiKey
          : null;
      const encryptedData = this.encryption.encryptJson({
        apiKey:
          b.secret ||
          (isTest(previous)
            ? previous
            : 'teste-' + randomBytes(20).toString('hex')),
      });
      const row = await this.ai.upsert(
        org,
        'PROFILE',
        kind,
        {
          provider,
          encryptedData,
          model: b.model,
          fallbackModel: b.fallback || null,
          shareDefault: false,
        },
        profile,
      );
      await this.ai.updateMeta(row.id, { lastTestStatus: null });
      return { saved: true };
    }
    if (!prior || prior.provider !== provider)
      throw new NotFoundException('Cadastre o modelo primeiro.');
    const valid =
      isTest(this.encryption.decryptJson(prior.encryptedData).apiKey) &&
      item.models.some((m) => m.id === prior.model);
    await this.ai.updateMeta(prior.id, {
      lastTestStatus: valid ? 'LOCAL_OK' : 'LOCAL_FAILED',
      lastUsedAt: new Date(),
    });
    return { valid, mode: 'offline', model: prior.model };
  }
}
