import { channelRequest, liveChannels } from '@gitroom/nestjs-libraries/integrations/channel.transport';
import { FlowExecutionsQueryDto } from '@gitroom/nestjs-libraries/dtos/flows/flow-executions-query.dto';
import { RedispatchExecutionDto } from '@gitroom/nestjs-libraries/dtos/flows/redispatch-execution.dto';
import { createHash } from 'crypto';
import {
  Injectable,
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { checkPublicHttpsUrl } from '@gitroom/nestjs-libraries/dtos/validators/is-public-https-url.validator';
import { FlowsRepository } from '@gitroom/nestjs-libraries/database/prisma/flows/flows.repository';
import {
  type Integration,
  FlowStatus,
  FlowNodeType,
  FlowExecutionStatus,
  PendingPostback,
  PendingPostbackStatus,
  AliasSource,
} from '@gitroom/nestjs-libraries/database/prisma/generated/client';
import {
  CreateFlowDto,
  UpdateFlowDto,
  SaveCanvasDto,
  QuickCreateFlowDto,
  MultiQuickCreateFlowDto,
} from '@gitroom/nestjs-libraries/dtos/flows/flow.dto';
import { TemporalService } from 'nestjs-temporal-core';
import { organizationId as orgSearchAttr } from '@gitroom/nestjs-libraries/temporal/temporal.search.attribute';
import { TypedSearchAttributes } from '@temporalio/common';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { ProfileService } from '@gitroom/nestjs-libraries/database/prisma/profiles/profile.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import type { InstagramProvider } from '@gitroom/nestjs-libraries/integrations/social/instagram.provider';
import { CredentialService } from '@gitroom/nestjs-libraries/database/prisma/credentials/credential.service';
import { InstagramMessagingService } from '@gitroom/nestjs-libraries/integrations/social/instagram-messaging.service';
import { metaGraphUrl } from '@gitroom/nestjs-libraries/integrations/social/meta-graph.constants';
import { resolveIgRoute } from '@gitroom/nestjs-libraries/integrations/social/instagram-route.resolver';
import { EncryptionService } from '@gitroom/nestjs-libraries/crypto/encryption.service';
import { StatusEventService } from '@gitroom/nestjs-libraries/database/prisma/status/status-event.service';
import { decryptIntegrationToken } from '@gitroom/nestjs-libraries/crypto/integration-token.helper';
import * as crypto from 'crypto';

export function validateFlowSequence(body: SaveCanvasDto, preparation = false) {
  const fail = (message: string): never => {
    throw new BadRequestException(message);
  };
  const nodes = new Map(body.nodes.map((n) => [n.id, n]));
  if (
    body.edges.length > 100 ||
    !body.nodes.length ||
    body.nodes.length > 50 ||
    nodes.size !== body.nodes.length ||
    nodes.has(undefined)
  )
    fail('Use 1–50 nodes with unique IDs.');
  const triggers = body.nodes.filter((n) => n.type === 'TRIGGER');
  if (triggers.length !== 1) fail('Use exactly one trigger.');
  const config = (data?: string | null) => {
    try {
      const value = JSON.parse(data || '{}');
      if (!value || typeof value !== 'object' || Array.isArray(value))
        fail('Invalid node configuration.');
      return value;
    } catch {
      return fail('Invalid node configuration.');
    }
  };
  const trigger = config(triggers[0].data);
  if (
    !['comment_on_post', 'story_reply', 'new_follower'].includes(
      trigger.triggerType || 'comment_on_post'
    )
  )
    fail('Unsupported trigger.');
  if (trigger.triggerType === 'new_follower' && !preparation)
    fail(
      'Follow to DM requires official Meta access. This flow can only be saved as preparation.'
    );
  if (trigger.requireFollow && trigger.triggerType !== 'story_reply')
    fail(
      'Keep the existing comment follow gate in the original engine. Disable follow gate to use the new sequence.'
    );
  for (const e of body.edges)
    if (!nodes.has(e.sourceNodeId) || !nodes.has(e.targetNodeId))
      fail('Invalid edge.');
  const reached = new Set<string>();
  const visited = new Set<string>();
  const walk = (
    id: string,
    open: boolean,
    privateSent: boolean,
    path: Set<string>
  ) => {
    if (path.has(id)) fail('A cycle is not allowed.');
    const state = JSON.stringify([id, open, privateSent]);
    if (visited.has(state)) return;
    visited.add(state);
    const node = nodes.get(id)!;
    const cfg = config(node.data);
    const outgoing = body.edges.filter((e) => e.sourceNodeId === id);
    if (
      (node.type !== 'CONDITION' && outgoing.length > 1) ||
      (node.type === 'CONDITION' &&
        (outgoing.length > 2 ||
          new Set(outgoing.map((e) => e.sourceHandle)).size !==
            outgoing.length))
    )
      fail('Use one next step, or two distinct condition branches.');
    if (
      ['CONDITION', 'TRIGGER'].includes(node.type) &&
      ((cfg.keywords &&
        (!Array.isArray(cfg.keywords) ||
          cfg.keywords.length > 50 ||
          cfg.keywords.some(
            (k: unknown) => typeof k !== 'string' || k.length > 100
          ))) ||
        (cfg.matchMode && !['any', 'all', 'exact'].includes(cfg.matchMode)))
    )
      fail('Invalid keyword condition.');
    if (
      node.type === 'REPLY_COMMENT' &&
      ((cfg.message &&
        (typeof cfg.message !== 'string' || cfg.message.length > 2200)) ||
        (cfg.messages &&
          (!Array.isArray(cfg.messages) ||
            cfg.messages.length > 10 ||
            cfg.messages.some(
              (m: unknown) => typeof m !== 'string' || m.length > 2200
            ))))
    )
      fail('Invalid public reply.');
    reached.add(id);
    if (node.type === 'SEND_DM') {
      const text = cfg.message || cfg.template || '';
      if (
        typeof text !== 'string' ||
        (!text.trim() && !cfg.media) ||
        text.length > (cfg.buttonText ? 640 : 1000)
      )
        fail('Message text must be 1–1000 characters (640 with a button).');
      if (
        cfg.media &&
        (typeof cfg.media.id !== 'string' ||
          !cfg.media.id ||
          !['image', 'video'].includes(cfg.media.type))
      )
        fail('Choose an image or video from the media library.');
      if (cfg.media && (text.trim() || cfg.buttonText || cfg.buttonUrl))
        fail('Use separate nodes for media and text/buttons.');
      if (
        !!cfg.buttonText !== !!cfg.buttonUrl ||
        (cfg.buttonText &&
          (typeof cfg.buttonText !== 'string' ||
            cfg.buttonText.length > 20 ||
            checkPublicHttpsUrl(cfg.buttonUrl) !== null))
      )
        fail(
          'Provide a button title up to 20 characters and a public HTTPS URL.'
        );
      if (!open) {
        if (privateSent || cfg.media)
          fail(
            'Wait for a reply before sending another private message or media. A timer does not open the messaging window.'
          );
        privateSent = true;
      }
    } else if (node.type === 'DELAY') {
      if (cfg.mode === 'reply') {
        if (
          !Number.isInteger(cfg.timeoutHours) ||
          cfg.timeoutHours < 1 ||
          cfg.timeoutHours > 72
        )
          fail('Reply timeout must be 1–72 hours.');
        open = true;
      } else {
        if (
          !['seconds', 'minutes', 'hours'].includes(cfg.unit) ||
          !Number.isInteger(cfg.duration) ||
          cfg.duration < 0 ||
          cfg.duration *
            ((
              { seconds: 1, minutes: 60, hours: 3600 } as Record<string, number>
            )[cfg.unit] || 0) >
            23 * 3600
        )
          fail('Delay must be between zero and 23 hours.');
      }
    } else if (node.type === 'REPLY_COMMENT') {
      if (trigger.triggerType && trigger.triggerType !== 'comment_on_post')
        fail('Public replies require a comment trigger.');
    } else if (node.type !== 'TRIGGER' && node.type !== 'CONDITION')
      fail('Unsupported node.');
    for (const edge of body.edges.filter((e) => e.sourceNodeId === id)) {
      if (
        node.type === 'CONDITION' &&
        !['match', 'no_match'].includes(edge.sourceHandle || '')
      )
        fail('Choose the condition branch.');
      walk(edge.targetNodeId, open, privateSent, new Set([...path, id]));
    }
  };
  walk(
    triggers[0].id!,
    trigger.triggerType === 'story_reply',
    false,
    new Set()
  );
  if (reached.size !== nodes.size) fail('Connect every node to the trigger.');
}

// Janela de 24h da Meta para trocar mensagens apos interacao do usuario.
// Usamos 23h para dar margem de seguranca e nao tentar DM expirado.
const POSTBACK_EXPIRATION_MS = 23 * 60 * 60 * 1000;

export function verifyLiveSubscription(
  fields: { subscribed?: boolean; messages?: boolean; comments?: boolean } | null,
  trigger?: string
) {
  if (fields?.subscribed !== true || fields.messages !== true) {
    return { ok: false, subscribed: false, error: 'Confira a conexão e a assinatura de eventos do Instagram.' };
  }
  if (trigger === 'comment_on_post' && fields.comments !== true) {
    return { ok: false, subscribed: false, error: 'Confira a assinatura de comentários do Instagram.' };
  }
  return { ok: true, subscribed: true };
}

@Injectable()
export class FlowsService {
  private readonly _logger = new Logger(FlowsService.name);

  constructor(
    private _flowsRepository: FlowsRepository,
    private _temporalService: TemporalService,
    private _integrationService: IntegrationService,
    private _integrationManager: IntegrationManager,
    private _credentialService: CredentialService,
    private _instagramMessaging: InstagramMessagingService,
    private _profileService: ProfileService,
    private _encryption: EncryptionService,
    private _statusEventService: StatusEventService
  ) {}

  /**
   * Resolve o profileId de ARMAZENAMENTO de um flow novo. NUNCA retorna vazio:
   * um flow com profileId null fica invisivel na UI por-perfil (a listagem
   * filtra por profileId exato). Regras:
   *   - profileId informado (chave por-perfil OU chave de org com ?profileId):
   *     valida que o perfil pertence a org e usa.
   *   - sem profileId (chave de org sem ?profileId): usa o perfil Default da org.
   */
  private async resolveCreationProfileId(
    orgId: string,
    profileId?: string
  ): Promise<string> {
    if (profileId) {
      const profile = await this._profileService.getProfileById(
        orgId,
        profileId
      );
      if (!profile) {
        throw new BadRequestException(
          'Perfil informado nao encontrado nesta organizacao'
        );
      }
      return profileId;
    }

    const def = await this._profileService.getDefaultProfile(orgId);
    if (!def) {
      throw new BadRequestException(
        'Perfil Default nao encontrado na organizacao'
      );
    }
    return def.id;
  }

  getFlows(orgId: string, profileId?: string) {
    return this._flowsRepository.getFlows(orgId, profileId);
  }

  getFlow(orgId: string, id: string, profileId?: string) {
    return this._flowsRepository.getFlow(orgId, id, profileId);
  }

  async handleIncomingFlowReply(input: {
    organizationId: string;
    integrationId: string;
    senderId: string;
    eventId: string;
    at: number;
    text: string;
  }) {
    if (
      !input.eventId ||
      !Number.isFinite(input.at) ||
      input.at > Date.now() + 60_000 ||
      Date.now() - input.at >= 23 * 3600_000
    )
      return { retry: false };
    const waits = await this._flowsRepository.findReplyWaits(
      input.organizationId,
      input.integrationId,
      input.senderId
    );
    let retry = false;
    for (const execution of waits) {
      const trigger = execution.flow.nodes.find((n) => n.type === 'TRIGGER');
      const node = execution.flow.nodes.find(
        (n) => n.id === execution.currentNodeId && n.type === 'DELAY'
      );
      let eligible = false;
      try {
        eligible =
          JSON.parse(trigger?.data || '{}').executionVersion === 2 &&
          this.getTriggerType(execution.flow) !== 'new_follower' &&
          JSON.parse(node?.data || '{}').mode === 'reply';
      } catch {
        /* malformed flows never receive a signal */
      }
      if (
        !eligible ||
        !execution.temporalWorkflowId ||
        !execution.currentNodeId
      )
        continue;
      const client = this._temporalService.client.getRawClient();
      if (!client) {
        retry = true;
        continue;
      }
      try {
        await client.workflow
          .getHandle(execution.temporalWorkflowId)
          .signal('flow-message-reply-v2', {
            nodeId: execution.currentNodeId,
            eventId: input.eventId,
            at: input.at,
            text: input.text.slice(0, 2000),
          });
      } catch (error) {
        if ((error as Error)?.name !== 'WorkflowNotFoundError') retry = true;
      }
    }
    return { retry };
  }

  getFlowById(id: string) {
    return this._flowsRepository.getFlowById(id);
  }

  /**
   * Guard de autorizacao por integracao — chokepoint para TODOS os caminhos de
   * criacao (REST publica, MCP, wizard interno). Fecha o gap em que a validacao
   * antiga so olhava `orgId`: garante que a integracao existe, pertence a org,
   * nao esta desativada/removida e — quando o chamador e escopado a um perfil
   * (ex.: chave de API por-perfil) — pertence aquele perfil OU e org-wide
   * (`profileId` null). Integracao de OUTRO perfil -> 403.
   *
   * Nao valida `providerIdentifier` aqui de proposito: a checagem "so Instagram"
   * + verificacao de webhook continua em `checkIntegrationWebhook` (que roda em
   * seguida e mantem o status 400 historico para nao-IG).
   */
  private async assertIntegrationAccess(
    orgId: string,
    integrationId: string,
    callerProfileId?: string
  ) {
    const integration = await this._integrationService.getIntegrationById(
      orgId,
      integrationId
    );
    if (!integration || (integration as any).deletedAt) {
      throw new HttpException(
        'Integracao nao encontrada',
        HttpStatus.PRECONDITION_FAILED
      );
    }
    if ((integration as any).disabled) {
      throw new HttpException(
        'Integracao desativada ou com token expirado. Reconecte a conta antes de criar automacoes.',
        HttpStatus.PRECONDITION_FAILED
      );
    }
    if (
      callerProfileId && integration.profileId !== callerProfileId
    ) {
      throw new ForbiddenException('Integracao pertence a outro perfil');
    }
    return integration;
  }

  /**
   * Endurece a URL do botao de DM em todos os caminhos de criacao/edicao via
   * wizard/MCP. Bloqueia esquemas perigosos (javascript:/data:/file:) e hosts
   * privados/locais; exige https publico. Espelha a validacao do DTO (REST/SDK).
   */
  private assertDmButtonUrl(url?: string) {
    if (!url) return;
    const error = checkPublicHttpsUrl(url);
    if (error) {
      throw new BadRequestException(`URL do botao invalida: ${error}`);
    }
  }

  async createFlow(orgId: string, body: CreateFlowDto, profileId?: string) {
    await this.assertIntegrationAccess(orgId, body.integrationId, profileId);
    const check = await this.checkIntegrationWebhook(orgId, body.integrationId);
    if (!check.ok) {
      throw new BadRequestException(check.error);
    }
    const resolvedProfileId = await this.resolveCreationProfileId(
      orgId,
      profileId
    );
    return this._flowsRepository.createFlow(orgId, body, resolvedProfileId);
  }

  async checkIntegrationWebhookAccess(
    orgId: string,
    integrationId: string,
    profileId?: string
  ) {
    await this.assertIntegrationAccess(orgId, integrationId, profileId);
    return this.checkIntegrationWebhook(orgId, integrationId);
  }

  private usesPreviewInstagram(
    integration: Pick<Integration, 'internalId' | 'token' | 'profileId'>
  ) {
    if (process.env.MALI_AUTOMATION_SIMULATION !== 'true') return false;
    if (integration.internalId === 'mali-postqueen-preview-ig')
      return integration.token === 'fictitious-no-oauth';

    const batch = process.env.MALI_PILOT_BATCH;
    const profile = process.env.MALI_PILOT_PROFILE;
    return (
      process.env.MALI_PILOT === 'true' &&
      !!batch?.startsWith('hml-') &&
      !!profile &&
      integration.internalId === batch &&
      integration.profileId === profile &&
      integration.token === 'pilot-offline'
    );
  }

  async checkIntegrationWebhook(
    orgId: string,
    integrationId: string,
    trigger?: string
  ): Promise<{ ok: boolean; error?: string; subscribed?: boolean }> {
    const integration = await this._integrationService.getIntegrationById(
      orgId,
      integrationId
    );
    if (!integration) {
      return { ok: false, error: 'Integracao nao encontrada' };
    }
    if (
      !['instagram', 'instagram-standalone'].includes(
        integration.providerIdentifier
      )
    ) {
      return {
        ok: false,
        error: 'Apenas contas do Instagram suportam automacoes no momento',
      };
    }

    if (this.usesPreviewInstagram(integration)) return { ok: true, subscribed: true };
    if (liveChannels()) {
      // Subscriptions are shared with the support inbox. Only inspect them here.
      if (!integration.disabled && !integration.deletedAt && !integration.inBetweenSteps) {
        try {
          const reply = await channelRequest(integration.token, '/ig/' + integration.internalId + '/subscription');
          if (reply.ok) return verifyLiveSubscription(await reply.json(), trigger);
        } catch {
          // Fail closed if the verified account or the relay is unavailable.
        }
      }
      return verifyLiveSubscription(null);
    }

    const provider = this._integrationManager.getSocialIntegration(
      'instagram'
    ) as unknown as InstagramProvider;
    if (!provider) {
      return { ok: false, error: 'Provider Instagram indisponivel' };
    }

    // Resolve {appId, appSecret, host} respecting per-workspace credentials.
    // The Meta product determines the Graph API host:
    //   - Apps registered as "Instagram API with Instagram Login" (Instagram-only
    //     apps) live on graph.instagram.com — querying graph.facebook.com with
    //     their app id returns "Error validating application".
    //   - Apps registered as "Instagram API with Facebook Login" (FB app + IG
    //     product) live on graph.facebook.com.
    // We pick the host based on which credential field is populated, mirroring
    // the same precedence used by InstagramStandaloneProvider (uses
    // INSTAGRAM_APP_ID + graph.instagram.com) vs InstagramProvider (uses
    // FACEBOOK_APP_ID + graph.facebook.com). When the chosen host has no IG
    // subscription we transparently retry on the other host before failing,
    // covering edge cases where the user filled the wrong credential field.
    const creds = await this._credentialService.getRawShared(
      integration.organizationId,
      'facebook',
      integration.profileId ?? undefined
    );
    const candidate = this.pickAppCandidate(creds);
    if (!candidate) {
      return {
        ok: false,
        error:
          'Credenciais do app Meta nao configuradas. Abra Configuracoes > Credenciais > Facebook ' +
          'e preencha clientId/clientSecret (ou instagramAppId/instagramAppSecret). ' +
          'Sem isso a checagem de webhook nao consegue identificar qual app consultar.',
      };
    }

    const { appId, appSecret, primaryHost } = candidate;
    const fallbackHost =
      primaryHost === 'graph.instagram.com'
        ? 'graph.facebook.com'
        : 'graph.instagram.com';

    const primaryAttempt = await this.tryFetchSubscriptions(
      primaryHost,
      appId,
      appSecret
    );
    const igOnPrimary = primaryAttempt.subs?.find(
      (s) => s.object === 'instagram'
    );
    if (igOnPrimary) {
      return this.evaluateIgSubscription(appId, primaryHost, igOnPrimary);
    }

    // Either primary errored or returned subs without an IG one — try the
    // other host before reporting failure.
    const fallbackAttempt = await this.tryFetchSubscriptions(
      fallbackHost,
      appId,
      appSecret
    );
    const igOnFallback = fallbackAttempt.subs?.find(
      (s) => s.object === 'instagram'
    );
    if (igOnFallback) {
      return this.evaluateIgSubscription(appId, fallbackHost, igOnFallback);
    }

    // No IG subscription found. Decide between blocking (clear evidence of
    // misconfiguration) vs allowing with a warning (Meta API didn't give us
    // anything definitive). The /{app_id}/subscriptions endpoint is
    // unreliable for Instagram-only apps in dev mode and for apps whose
    // app access token format Meta refuses to validate (returns errors like
    // "Cannot get application info" or "Access token does not contain a
    // valid app ID"). Blocking a user whose webhook actually works just
    // because we can't read the subscription list is the bigger evil — they
    // already configured the webhook in the Meta UI and inbound deliveries
    // do not depend on this check passing.
    const bothHostsErrored = !!primaryAttempt.error && !!fallbackAttempt.error;
    const noIgButReadable =
      !primaryAttempt.error &&
      !fallbackAttempt.error &&
      (primaryAttempt.subs?.length ?? 0) + (fallbackAttempt.subs?.length ?? 0) >
        0;

    if (bothHostsErrored) {
      // Meta couldn't validate the credentials on either host. Log loudly
      // for debugging but do not block the user.
      this._logger.warn(
        `[checkIntegrationWebhook] Could not verify webhook for app ${appId}. ` +
          `${primaryHost}: ${primaryAttempt.error}. ` +
          `${fallbackHost}: ${fallbackAttempt.error}. ` +
          'Allowing flow creation since the /{app_id}/subscriptions endpoint ' +
          'may be unreliable for this app type — the user must verify the ' +
          'webhook is correctly configured in the Meta Developer Portal.'
      );
      return { ok: true };
    }

    if (noIgButReadable) {
      // We could read subscriptions but no instagram one exists. Positive
      // evidence of misconfiguration — block with diagnostic detail.
      const presentByHost = (subs?: typeof primaryAttempt.subs) =>
        subs && subs.length
          ? subs
              .map((s) => {
                const fields =
                  (s.fields || []).map((f) => f.name).join(',') || '-';
                return `${s.object} (active=${s.active}, fields=${fields})`;
              })
              .join('; ')
          : 'nenhuma';
      return {
        ok: false,
        error:
          `App Meta ${appId}: nenhuma subscription com object='instagram' encontrada. ` +
          `${primaryHost} -> ${presentByHost(primaryAttempt.subs)}. ` +
          `${fallbackHost} -> ${presentByHost(fallbackAttempt.subs)}. ` +
          'Configure em Meta Developer Portal > seu app > Casos de uso > instagram_manage_comments > ' +
          'Configurar webhooks, colando a Callback URL e o Verify Token mostrados na tela de Automacoes. ' +
          'Se o webhook foi cadastrado em outro app, aponte as credenciais em Configuracoes > Credenciais ' +
          'para o app onde a subscription esta registrada.',
      };
    }

    // Mixed case (one host errored, the other returned no subs) — log and
    // allow, treating it like the bothHostsErrored path since we have no
    // positive evidence either way.
    this._logger.warn(
      `[checkIntegrationWebhook] Inconclusive verification for app ${appId}. ` +
        `${primaryHost}: ${primaryAttempt.error || 'no IG sub'}. ` +
        `${fallbackHost}: ${fallbackAttempt.error || 'no IG sub'}.`
    );
    return { ok: true };
  }

  private pickAppCandidate(
    creds: Record<string, string> | null,
    preferredHost?: string
  ): {
    appId: string;
    appSecret: string;
    primaryHost: 'graph.instagram.com' | 'graph.facebook.com';
  } | null {
    const candidates: Array<{
      appId: string;
      appSecret: string;
      primaryHost: 'graph.instagram.com' | 'graph.facebook.com';
    }> = [];
    if (creds?.instagramAppId && creds?.instagramAppSecret) {
      candidates.push({
        appId: creds.instagramAppId,
        appSecret: creds.instagramAppSecret,
        primaryHost: 'graph.instagram.com',
      });
    }
    if (creds?.clientId && creds?.clientSecret) {
      candidates.push({
        appId: creds.clientId,
        appSecret: creds.clientSecret,
        primaryHost: 'graph.facebook.com',
      });
    }
    if (process.env.INSTAGRAM_APP_ID && process.env.INSTAGRAM_APP_SECRET) {
      candidates.push({
        appId: process.env.INSTAGRAM_APP_ID,
        appSecret: process.env.INSTAGRAM_APP_SECRET,
        primaryHost: 'graph.instagram.com',
      });
    }
    if (process.env.FACEBOOK_APP_ID && process.env.FACEBOOK_APP_SECRET) {
      candidates.push({
        appId: process.env.FACEBOOK_APP_ID,
        appSecret: process.env.FACEBOOK_APP_SECRET,
        primaryHost: 'graph.facebook.com',
      });
    }
    return (
      candidates.find((candidate) => candidate.primaryHost === preferredHost) ??
      candidates[0] ??
      null
    );
  }

  private evaluateIgSubscription(
    appId: string,
    host: string,
    igSub: {
      object: string;
      callback_url: string;
      active: boolean;
      fields: Array<{ name: string; version?: string }>;
    }
  ): { ok: boolean; error?: string } {
    if (!igSub.active) {
      return {
        ok: false,
        error:
          `App Meta ${appId} (${host}): subscription instagram esta inativa ` +
          `(callback_url=${igSub.callback_url || '-'}). ` +
          'Ative-a em Casos de uso > instagram_manage_comments.',
      };
    }
    const fieldNames = (igSub.fields || []).map((f) => f.name);
    const missing: string[] = [];
    if (!fieldNames.includes('comments')) missing.push('comments');
    if (!fieldNames.includes('messages')) missing.push('messages');
    if (missing.length > 0) {
      return {
        ok: false,
        error:
          `App Meta ${appId} (${host}): webhook instagram configurado, mas faltam os campos: ${missing.join(
            ', '
          )}. ` +
          'Abra Casos de uso > instagram_manage_comments > Configurar webhooks e ative comments e messages ' +
          '(necessarios para responder comentarios e enviar DMs).',
      };
    }
    return { ok: true };
  }

  private async tryFetchSubscriptions(
    host: string,
    appId: string,
    appSecret: string
  ): Promise<{
    subs: Array<{
      object: string;
      callback_url: string;
      active: boolean;
      fields: Array<{ name: string; version?: string }>;
    }> | null;
    error: string | null;
  }> {
    try {
      const subs = await this.fetchAppSubscriptions(host, appId, appSecret);
      return { subs, error: null };
    } catch (err) {
      const msg = err instanceof Error ? err.message.trim() : String(err);
      return { subs: null, error: msg || 'erro desconhecido' };
    }
  }

  private async fetchAppSubscriptions(
    host: string,
    appId: string,
    appSecret: string
  ): Promise<
    Array<{
      object: string;
      callback_url: string;
      active: boolean;
      fields: Array<{ name: string; version?: string }>;
    }>
  > {
    // Meta documents the app access token format as literal "appId|appSecret".
    // Url-encoding the pipe to %7C makes the Graph endpoint reject it with
    // "Error validating application. Cannot get application info due to a
    // system error", so the pipe must be sent raw — same convention used in
    // CredentialService.configureInstagramWebhook.
    const token = `${appId}|${appSecret}`;
    const res = await fetch(
      `${metaGraphUrl(host)}/${appId}/subscriptions?access_token=${token}`
    );
    const body = await res.json();
    if (body.error) {
      throw new Error(body.error.message || JSON.stringify(body.error));
    }
    return Array.isArray(body.data) ? body.data : [];
  }

  updateFlow(
    orgId: string,
    id: string,
    body: UpdateFlowDto,
    profileId?: string
  ) {
    return this._flowsRepository.updateFlow(orgId, id, body, profileId);
  }

  deleteFlow(orgId: string, id: string, profileId?: string) {
    return this._flowsRepository.deleteFlow(orgId, id, profileId);
  }

  async saveCanvas(
    orgId: string,
    id: string,
    body: SaveCanvasDto,
    profileId?: string
  ) {
    const flow = await this._flowsRepository.getFlow(orgId, id, profileId);
    if (!flow) throw new BadRequestException('Automation not found.');
    for (const node of body.nodes) {
      if (node.type !== 'TRIGGER') continue;
      let config: Record<string, any>;
      try {
        config = JSON.parse(node.data || '{}');
      } catch {
        throw new BadRequestException('Invalid trigger configuration.');
      }
      if (!config || typeof config !== 'object' || Array.isArray(config))
        throw new BadRequestException('Invalid trigger configuration.');
      this.validateExcludedPostIds(config.excludedPostIds);
    }
    const hasSequence = (
      nodes: Array<{ type: string; data?: string | null }>
    ) =>
      nodes.some((n) => {
        try {
          return (
            n.type === 'TRIGGER' &&
            JSON.parse(n.data || '{}').executionVersion === 2
          );
        } catch {
          return false;
        }
      });
    const sequence =
      body.executionVersion === 2 ||
      hasSequence(body.nodes) ||
      hasSequence(flow.nodes || []) ||
      this.getTriggerType({ nodes: body.nodes as any }) === 'new_follower' ||
      this.getTriggerType(flow) === 'new_follower';
    if (sequence) {
      if (flow.status === 'ACTIVE')
        throw new BadRequestException(
          'Pause the automation before changing its sequence.'
        );
      validateFlowSequence(body, true);
      body = {
        ...body,
        nodes: body.nodes.map((n) =>
          n.type === 'TRIGGER'
            ? {
                ...n,
                data: JSON.stringify({
                  ...JSON.parse(n.data || '{}'),
                  executionVersion: 2,
                }),
              }
            : n
        ),
      };
    } else if (
      body.nodes.some((n) => {
        try {
          const c = JSON.parse(n.data || '{}');
          return c.media || c.mode === 'reply';
        } catch {
          return false;
        }
      })
    ) {
      throw new BadRequestException(
        'Enable the new message sequence before using media or reply waits.'
      );
    }
    if (liveChannels() && flow.status === FlowStatus.ACTIVE) {
      await this.ensureWebhookSubscription(
        orgId, flow.integrationId, this.getTriggerType({ nodes: body.nodes as any })
      );
    }
    return this._flowsRepository.saveCanvas(
      orgId,
      id,
      body.nodes,
      body.edges,
      profileId
    );
  }

  async updateFlowStatus(
    orgId: string,
    id: string,
    status: FlowStatus,
    profileId?: string
  ) {
    if (status === FlowStatus.ACTIVE) {
      const flow = await this._flowsRepository.getFlow(orgId, id, profileId);
      if (!flow) {
        throw new BadRequestException('Automacao nao encontrada');
      }

      if (this.getTriggerType(flow) === 'new_follower')
        throw new BadRequestException(
          'Follow to DM requires official Meta access. This flow can only be saved as preparation.'
        );

      const hasTrigger = flow.nodes.some(
        (n) => n.type === FlowNodeType.TRIGGER
      );
      const hasAction = flow.nodes.some(
        (n) =>
          n.type === FlowNodeType.REPLY_COMMENT ||
          n.type === FlowNodeType.SEND_DM
      );

      if (!hasTrigger) {
        throw new BadRequestException(
          'A automacao precisa ter pelo menos um no de Inicio (Gatilho)'
        );
      }
      if (!hasAction) {
        throw new BadRequestException(
          'A automacao precisa ter pelo menos um no de acao (Responder Comentario ou Enviar DM)'
        );
      }

      const sequential = flow.nodes.some((n) => {
        try {
          return (
            n.type === 'TRIGGER' &&
            JSON.parse(n.data || '{}').executionVersion === 2
          );
        } catch {
          return false;
        }
      });
      if (sequential) validateFlowSequence(flow as any);

      // Check for DM → DM direct connections (Meta only allows 1 private reply per comment)
      const dmNodeIds = new Set(
        flow.nodes
          .filter((n) => n.type === FlowNodeType.SEND_DM)
          .map((n) => n.id)
      );
      const hasDmToDm = flow.edges.some(
        (e) => dmNodeIds.has(e.sourceNodeId) && dmNodeIds.has(e.targetNodeId)
      );
      if (hasDmToDm && !sequential) {
        throw new BadRequestException(
          'A Meta permite apenas 1 mensagem direta por comentario. ' +
            'Remova nos de DM consecutivos e use quebras de linha no campo de mensagem.'
        );
      }

      // Auto-subscribe to Instagram webhooks when activating
      await this.ensureWebhookSubscription(orgId, flow.integrationId, this.getTriggerType(flow));
    }

    return this._flowsRepository.updateFlowStatus(orgId, id, status, profileId);
  }

  private async ensureWebhookSubscription(
    orgId: string,
    integrationId: string,
    trigger: string
  ) {
    if (liveChannels()) {
      const result = await this.checkIntegrationWebhook(orgId, integrationId, trigger);
      if (!result.ok || !result.subscribed) throw new BadRequestException(result.error);
      return;
    }
    try {
      const integration = await this._integrationService.getIntegrationById(
        orgId,
        integrationId
      );
      if (
        !integration ||
        !['instagram', 'instagram-standalone'].includes(
          integration.providerIdentifier
        )
      )
        return;
      if (this.usesPreviewInstagram(integration)) return;
      integration.token = decryptIntegrationToken(
        this._encryption,
        integration.token
      );
      const provider = this._integrationManager.getSocialIntegration(
        'instagram'
      ) as unknown as InstagramProvider;
      if (!provider) {
        this._logger.warn(
          'Instagram provider not found, skipping webhook subscription'
        );
        return;
      }
      const route = await resolveIgRoute(integration, this._instagramMessaging);
      const credentials = await this._credentialService.getRawShared(
        orgId,
        'facebook',
        integration.profileId ?? undefined
      );
      const app = this.pickAppCandidate(credentials, route.host);
      if (!app) {
        this._logger.warn(
          'Meta app credentials are unavailable; subscription was not changed'
        );
        return;
      }
      const subscribed = await provider.ensureWebhookSubscription(
        route.token,
        integration.internalId,
        route.host,
        app.appId
      );
      if (!subscribed) {
        this._logger.warn(
          'Instagram account webhook subscription was not confirmed'
        );
        return;
      }
      this._logger.log('Instagram account webhook subscription confirmed');
    } catch {
      // Preserve manually configured webhook setups if the API cannot confirm them.
      this._logger.warn(
        'Instagram account webhook subscription could not be confirmed'
      );
    }
  }

  async getInstagramPosts(orgId: string, flowId: string, profileId?: string) {
    const flow = await this._flowsRepository.getFlow(orgId, flowId, profileId);
    if (!flow) throw new BadRequestException('Automacao nao encontrada');
    const result = await this.getInstagramPostsByIntegration(
      orgId,
      flow.integrationId,
      undefined,
      25,
      profileId
    );
    return result.posts;
  }

  async quickUpdateFlow(
    orgId: string,
    id: string,
    body: QuickCreateFlowDto,
    profileId?: string
  ) {
    const current = await this._flowsRepository.getFlow(orgId, id, profileId);
    if (!current) {
      throw new BadRequestException('Flow not found');
    }
    if (
      current.nodes.some((n) => {
        try {
          return (
            n.type === 'TRIGGER' &&
            JSON.parse(n.data || '{}').executionVersion === 2
          );
        } catch {
          return false;
        }
      })
    )
      throw new BadRequestException(
        'Use the visual builder to edit this message sequence.'
      );
    if (body.excludedPostIds === undefined) {
      const trigger = current.nodes.find((n) => n.type === 'TRIGGER');
      let previous: unknown;
      try {
        previous = JSON.parse(trigger?.data || '{}')?.excludedPostIds;
      } catch {
        throw new BadRequestException('Invalid saved trigger configuration.');
      }
      if (previous !== undefined) {
        this.validateExcludedPostIds(previous);
        body = { ...body, excludedPostIds: previous as string[] };
      }
    }
    this.validateExcludedPostIds(body.excludedPostIds);
    // A integracao do flow nao muda no update, mas revalidamos: bloqueia
    // reativacao (DRAFT->ACTIVE) sobre integracao desativada/removida e mantem
    // simetria com o caminho de criacao (mesmo guard).
    await this.assertIntegrationAccess(orgId, current.integrationId, profileId);
    this.assertDmButtonUrl(body.dmButtonUrl);
    if (liveChannels() && current.status === FlowStatus.ACTIVE)
      await this.ensureWebhookSubscription(orgId, current.integrationId, body.triggerType ?? 'comment_on_post');
    await this._flowsRepository.updateFlow(
      orgId,
      id,
      { name: body.name },
      profileId
    );

    const { nodes: flowNodes, edges: flowEdges } = this.buildQuickCanvas(body);

    await this._flowsRepository.saveCanvas(
      orgId,
      id,
      flowNodes,
      flowEdges,
      profileId
    );
    if (body.enableDm === false) {
      await this._flowsRepository.abandonFlowPostbacks(orgId, id, profileId);
    }

    // Auto-activate on first wizard save: if the flow was still DRAFT (created
    // via the popup hub which makes an empty draft before the wizard runs),
    // promote it to ACTIVE so the user doesn't need to remember to activate
    // it manually. Flows already ACTIVE or PAUSED keep their current status.
    if (current.status === FlowStatus.DRAFT && body.activate !== false) {
      await this.updateFlowStatus(orgId, id, FlowStatus.ACTIVE, profileId);
    }

    if (current.status === FlowStatus.DRAFT && body.activate === false) {
      await this._flowsRepository.updateFlowStatus(
        orgId,
        id,
        FlowStatus.PAUSED,
        profileId
      );
    }

    return this._flowsRepository.getFlow(orgId, id, profileId);
  }

  async quickCreateFlow(
    orgId: string,
    body: QuickCreateFlowDto,
    profileId?: string
  ) {
    this.validateExcludedPostIds(body.excludedPostIds);
    await this.assertIntegrationAccess(orgId, body.integrationId, profileId);
    this.assertDmButtonUrl(body.dmButtonUrl);
    const check = await this.checkIntegrationWebhook(
      orgId, body.integrationId, body.activate === false ? undefined : body.triggerType ?? 'comment_on_post'
    );
    if (!check.ok) {
      throw new BadRequestException(check.error);
    }
    // Nunca cria flow com profileId null (ficaria invisivel na UI por-perfil):
    // sem profileId -> Default da org; com profileId -> validado. A partir daqui
    // todo o resto do metodo usa o profileId resolvido.
    profileId = await this.resolveCreationProfileId(orgId, profileId);

    const triggerType = body.triggerType ?? 'comment_on_post';
    const triggerIds =
      triggerType === 'story_reply' ? body.storyIds : body.postIds;

    const flow = await this._flowsRepository.createFlow(
      orgId,
      {
        name: body.name,
        integrationId: body.integrationId,
        triggerPostIds:
          body.postMode === 'next_publication' ? undefined : triggerIds,
      },
      profileId
    );

    const { nodes: flowNodes, edges: flowEdges } = this.buildQuickCanvas(body);

    await this._flowsRepository.saveCanvas(
      orgId,
      flow.id,
      flowNodes,
      flowEdges,
      profileId
    );

    if (body.activate === false) {
      await this._flowsRepository.updateFlowStatus(
        orgId,
        flow.id,
        FlowStatus.PAUSED,
        profileId
      );
    } else {
      await this.updateFlowStatus(orgId, flow.id, FlowStatus.ACTIVE, profileId);
    }

    return this._flowsRepository.getFlow(orgId, flow.id, profileId);
  }

  async quickCreateMultipleFlows(
    orgId: string,
    body: MultiQuickCreateFlowDto,
    profileId?: string
  ) {
    const ids = [...new Set(body.integrationIds)];
    if (!ids.length || ids.length > 20 || !ids.includes(body.integrationId))
      throw new BadRequestException('Select up to 20 accounts');
    if (ids.length > 1 && body.postMode === 'specific') {
      throw new BadRequestException(
        'For multiple accounts select all posts or next publication. Specific posts are configured separately for each account.'
      );
    }
    this.assertDmButtonUrl(body.dmButtonUrl);
    for (const integrationId of ids) {
      await this.assertIntegrationAccess(orgId, integrationId, profileId);
      const check = await this.checkIntegrationWebhook(
        orgId, integrationId, body.activate === true ? body.triggerType ?? 'comment_on_post' : undefined
      );
      if (!check.ok) throw new BadRequestException(check.error);
    }
    const resolvedProfileId = await this.resolveCreationProfileId(
      orgId,
      profileId
    );
    const canvas = this.buildQuickCanvas(body);
    if (
      !canvas.nodes.some(
        (n) => n.type === 'REPLY_COMMENT' || n.type === 'SEND_DM'
      )
    ) {
      throw new BadRequestException(
        'Configure a public reply or a direct message'
      );
    }
    const flows = await this._flowsRepository.createQuickBatch(
      orgId,
      resolvedProfileId,
      ids.map((integrationId) => ({
        id: createHash('sha256')
          .update(
            JSON.stringify([
              orgId,
              resolvedProfileId,
              body.requestId,
              integrationId,
            ])
          )
          .digest('hex'),
        integrationId,
      })),
      body.name,
      canvas,
      body.activate === true
    );
    if (body.activate === true && !liveChannels()) {
      for (const integrationId of ids)
        await this.ensureWebhookSubscription(orgId, integrationId, body.triggerType ?? 'comment_on_post');
    }
    return { flows };
  }

  private buildQuickCanvas(body: QuickCreateFlowDto) {
    const triggerType = body.triggerType ?? 'comment_on_post';
    const nodes: Array<{
      type: string;
      label?: string;
      positionX: number;
      positionY: number;
      data: string;
    }> = [];
    const edges: Array<{ sourceIndex: number; targetIndex: number }> = [];

    // Trigger node
    const triggerConfig = this.buildTriggerConfig(body);

    nodes.push({
      type: 'TRIGGER',
      label: triggerType,
      positionX: 250,
      positionY: 50,
      data: JSON.stringify(triggerConfig),
    });

    let lastIndex = 0;

    // Reply Comment node (only for comment_on_post — stories have no public reply)
    if (triggerType === 'comment_on_post') {
      const replyMsgs =
        body.replyMessages?.filter(Boolean) ??
        (body.replyMessage ? [body.replyMessage] : []);
      if (replyMsgs.length) {
        nodes.push({
          type: 'REPLY_COMMENT',
          positionX: 250,
          positionY: 50 + nodes.length * 150,
          data: JSON.stringify({ message: replyMsgs[0], messages: replyMsgs }),
        });
        edges.push({ sourceIndex: lastIndex, targetIndex: nodes.length - 1 });
        lastIndex = nodes.length - 1;
      }
    }

    // Send DM node
    if (body.enableDm !== false && body.dmMessage) {
      const dmData: Record<string, any> = { message: body.dmMessage };
      if (body.dmButtonText) dmData.buttonText = body.dmButtonText;
      if (body.dmButtonUrl) dmData.buttonUrl = body.dmButtonUrl;
      nodes.push({
        type: 'SEND_DM',
        positionX: 250,
        positionY: 50 + nodes.length * 150,
        data: JSON.stringify(dmData),
      });
      edges.push({ sourceIndex: lastIndex, targetIndex: nodes.length - 1 });
    }

    // Save canvas with generated nodes/edges
    const flowNodes = nodes.map((n, i) => ({
      id: `temp-${i}`,
      type: n.type as any,
      label: n.label,
      positionX: n.positionX,
      positionY: n.positionY,
      data: n.data,
    }));
    const flowEdges = edges.map((e, i) => ({
      id: `temp-edge-${i}`,
      sourceNodeId: `temp-${e.sourceIndex}`,
      targetNodeId: `temp-${e.targetIndex}`,
    }));

    return { nodes: flowNodes, edges: flowEdges };
  }

  private buildTriggerConfig(body: QuickCreateFlowDto): Record<string, any> {
    const triggerType = body.triggerType ?? 'comment_on_post';
    this.validateExcludedPostIds(body.excludedPostIds);
    const triggerConfig: Record<string, any> = { triggerType };
    if (body.excludedPostIds !== undefined)
      triggerConfig.excludedPostIds = body.excludedPostIds;

    if (body.postMode === 'next_publication') {
      triggerConfig.mode = 'next_publication';
    } else if (triggerType === 'story_reply' && body.storyIds?.length) {
      triggerConfig.mode = 'specific';
      triggerConfig.storyIds = body.storyIds;
    } else if (triggerType === 'comment_on_post' && body.postIds?.length) {
      triggerConfig.mode = 'specific';
      triggerConfig.postIds = body.postIds;
    } else if (body.postMode === 'all') {
      triggerConfig.mode = 'all';
    }

    if (body.keywords?.length) triggerConfig.keywords = body.keywords;
    if (body.matchMode) triggerConfig.matchMode = body.matchMode;
    if (triggerType === 'story_reply') {
      triggerConfig.matchReactions = body.matchReactions ?? true;
    }
    // The follow-gate flag works for both triggers:
    //   story_reply  -> sends gate text via regular DM
    //   comment_on_post -> sends gate text via private reply (button stripped)
    if (body.enableDm !== undefined) triggerConfig.enableDm = body.enableDm;
    triggerConfig.aiReplyEnabled = body.aiReplyEnabled === true;
    triggerConfig.aiDmEnabled =
      body.enableDm !== false && body.aiDmEnabled === true;
    triggerConfig.aiFollowGateEnabled =
      body.enableDm !== false &&
      body.requireFollow === true &&
      body.aiFollowGateEnabled === true;

    triggerConfig.requireFollow =
      body.enableDm !== false && (body.requireFollow ?? false);
    if (body.followGateMessage !== undefined) {
      triggerConfig.followGateMessage = body.followGateMessage;
    }
    if (body.openingDmMessage !== undefined) {
      triggerConfig.openingDmMessage = body.openingDmMessage;
    }
    if (body.openingDmButtonText !== undefined) {
      triggerConfig.openingDmButtonText = body.openingDmButtonText;
    }
    if (body.alreadyFollowedButtonText !== undefined) {
      triggerConfig.alreadyFollowedButtonText = body.alreadyFollowedButtonText;
    }
    if (body.gateExhaustedMessage !== undefined) {
      triggerConfig.gateExhaustedMessage = body.gateExhaustedMessage;
    }
    if (body.maxGateAttempts !== undefined) {
      triggerConfig.maxGateAttempts = body.maxGateAttempts;
    }

    return triggerConfig;
  }

  private getTriggerType(flow: {
    nodes?: Array<{ type: string; label?: string | null; data: string | null }>;
  }): 'comment_on_post' | 'story_reply' | 'new_follower' {
    if (
      flow.nodes?.some((n) => {
        if (n.type !== 'TRIGGER') return false;
        if (n.label === 'new_follower') return true;
        try {
          return JSON.parse(n.data || '{}').triggerType === 'new_follower';
        } catch {
          return false;
        }
      })
    )
      return 'new_follower';
    const trigger = flow.nodes?.find((n) => n.type === 'TRIGGER');
    if (trigger?.label === 'story_reply') return 'story_reply';
    if (trigger?.data) {
      try {
        const parsed = JSON.parse(trigger.data);
        if (parsed?.triggerType === 'new_follower') return 'new_follower';
        if (parsed?.triggerType === 'story_reply') return 'story_reply';
      } catch {
        // ignore
      }
    }
    return 'comment_on_post';
  }

  private validateExcludedPostIds(ids: unknown) {
    if (ids === undefined) return;
    if (
      !Array.isArray(ids) ||
      ids.length > 100 ||
      ids.some(
        (id) => typeof id !== 'string' || !id || id.length > 64 || /\s/.test(id)
      ) ||
      new Set(ids).size !== ids.length
    ) {
      throw new BadRequestException(
        'excludedPostIds must contain up to 100 unique, non-empty Instagram media IDs (maximum 64 characters each).'
      );
    }
  }

  private isPostExcluded(
    flow: { nodes?: Array<{ type: string; data?: string | null }> },
    mediaId: string
  ): boolean {
    return (flow.nodes || []).some((node) => {
      if (node.type !== 'TRIGGER') return false;
      let ids: unknown;
      try {
        ids = JSON.parse(node.data || '{}')?.excludedPostIds;
      } catch {
        return false;
      } // Preserve legacy handling when no exclusion list can be read.
      if (ids === undefined) return false;
      try {
        this.validateExcludedPostIds(ids);
      } catch {
        return true;
      } // Invalid saved exclusions must not allow an accidental send.
      return (ids as string[]).includes(mediaId);
    });
  }

  private isPendingNextPublication(
    flow: {
      triggerPostIds?: string | null;
      nodes?: Array<{
        type: string;
        label?: string | null;
        data: string | null;
      }>;
    },
    triggerType: 'comment_on_post' | 'story_reply' = 'comment_on_post'
  ): boolean {
    if (flow.triggerPostIds) return false;
    if (this.getTriggerType(flow) !== triggerType) return false;
    const trigger = flow.nodes?.find((n) => n.type === 'TRIGGER');
    if (!trigger?.data) return false;
    try {
      return JSON.parse(trigger.data)?.mode === 'next_publication';
    } catch {
      return false;
    }
  }

  async bindPendingFlowsToPost(
    integrationId: string,
    mediaId: string,
    triggerType: 'comment_on_post' | 'story_reply' = 'comment_on_post'
  ): Promise<number> {
    if (!integrationId || !mediaId) return 0;

    try {
      const pending =
        await this._flowsRepository.findPendingNextPublicationFlows(
          integrationId
        );

      let bound = 0;
      for (const flow of pending) {
        if (!this.isPendingNextPublication(flow, triggerType)) continue;
        if (
          triggerType === 'comment_on_post' &&
          this.isPostExcluded(flow, mediaId)
        )
          continue;

        const triggerNode = flow.nodes?.find((n) => n.type === 'TRIGGER');
        if (!triggerNode) continue;

        let currentData: Record<string, any> = {};
        try {
          currentData = triggerNode.data ? JSON.parse(triggerNode.data) : {};
        } catch {
          currentData = {};
        }

        const newData: Record<string, any> = {
          ...currentData,
          mode: 'specific',
        };
        if (triggerType === 'story_reply') {
          newData.storyIds = [mediaId];
        } else {
          newData.postIds = [mediaId];
        }

        const ok = await this._flowsRepository.bindFlowTriggerToMedia(
          flow.id,
          triggerNode.id,
          newData,
          mediaId
        );
        if (ok) bound++;
      }

      if (bound > 0) {
        this._logger.log(
          `Bound ${bound} pending next_publication ${triggerType} flow(s) to media ${mediaId} on integration ${integrationId}`
        );
      }
      return bound;
    } catch (err) {
      this._logger.warn(
        `bindPendingFlowsToPost failed for integration ${integrationId} media ${mediaId}: ${
          err instanceof Error ? err.message : 'Unknown error'
        }`
      );
      return 0;
    }
  }

  async getInstagramPostsByIntegration(
    orgId: string,
    integrationId: string,
    cursor?: string,
    limit = 25,
    profileId?: string
  ) {
    const integration = await this.assertIntegrationAccess(
      orgId,
      integrationId,
      profileId
    );
    if (
      !['instagram', 'instagram-standalone'].includes(
        integration.providerIdentifier
      )
    ) {
      throw new BadRequestException(
        'A integracao precisa ser uma conta do Instagram'
      );
    }
    if (this.usesPreviewInstagram(integration)) {
      return { posts: cursor ? [] : [
        { id: 'fixture-media', caption: 'Publicação fictícia para testar o gatilho', mediaType: 'IMAGE' },
        { id: 'fixture-reel', caption: 'Reel fictício para testar exclusões', mediaType: 'VIDEO' },
      ], nextCursor: null };
    }

    const provider = this._integrationManager.getSocialIntegration(
      'instagram'
    ) as unknown as InstagramProvider;
    if (!provider)
      throw new ServiceUnavailableException(
        'Instagram media is temporarily unavailable'
      );

    try {
      integration.token = decryptIntegrationToken(
        this._encryption,
        integration.token
      );
      const route = await resolveIgRoute(integration, this._instagramMessaging);
      // Facebook media reads accept the user half of the stored page___user pair.
      const token =
        route.source === 'page-access-token' ? integration.token : route.token;
      return await provider.getRecentMedia(
        integration.internalId,
        token,
        route.host,
        limit,
        cursor
      );
    } catch {
      this._logger.warn('Failed to fetch Instagram posts');
      throw new ServiceUnavailableException(
        'Could not load Instagram posts. Check the channel connection and try again.'
      );
    }
  }

  async getInstagramStoriesByIntegration(
    orgId: string,
    integrationId: string,
    profileId?: string
  ) {
    const integration = await this.assertIntegrationAccess(
      orgId,
      integrationId,
      profileId
    );
    if (
      !['instagram', 'instagram-standalone'].includes(
        integration.providerIdentifier
      )
    ) {
      throw new BadRequestException(
        'A integracao precisa ser uma conta do Instagram'
      );
    }
    if (this.usesPreviewInstagram(integration)) {
      return { stories: [
        { id: 'fixture-story', caption: 'Story fictício', mediaType: 'IMAGE' },
      ] };
    }

    const provider = this._integrationManager.getSocialIntegration(
      'instagram'
    ) as unknown as InstagramProvider;
    if (!provider)
      throw new ServiceUnavailableException(
        'Instagram media is temporarily unavailable'
      );

    try {
      integration.token = decryptIntegrationToken(
        this._encryption,
        integration.token
      );
      const route = await resolveIgRoute(integration, this._instagramMessaging);
      const token =
        route.source === 'page-access-token' ? integration.token : route.token;
      return await provider.getRecentStories(
        integration.internalId,
        token,
        route.host
      );
    } catch {
      this._logger.warn('Failed to fetch Instagram stories');
      throw new ServiceUnavailableException(
        'Could not load Instagram stories. Check the channel connection and try again.'
      );
    }
  }

  getExecution(orgId: string, id: string, flowId?: string, profileId?: string) {
    return this._flowsRepository.getExecution(id, orgId, flowId, profileId);
  }

  private async prepareRedispatch(orgId: string, flowId: string, id: string, profileId?: string) {
    const execution = await this._flowsRepository.getExecution(id, orgId, flowId, profileId);
    const flow = await this._flowsRepository.getFlow(orgId, flowId, profileId);
    const blocked = () => new BadRequestException(
      'Redispatch blocked. Check current rules, execution and delivery history before taking any manual action.'
    );
    if (!execution || !flow || flow.status !== 'ACTIVE' || flow.deletedAt ||
      !['COMPLETED', 'FAILED', 'CANCELLED'].includes(execution.status) ||
      (execution.triggerType && execution.triggerType !== 'comment_on_post') ||
      !execution.igCommentId || !execution.igMediaId || !execution.igCommenterId ||
      !execution.temporalWorkflowId || protectedExecution(execution.temporalWorkflowId)) throw blocked();

    // Only the original engine's unambiguous, pre-send keyword skip is eligible.
    // Missing, malformed, extra or send-related log entries fail closed.
    let log: Array<{ nodeId: string; nodeType: string; status: string; error?: string }>;
    let triggerConfig: Record<string, any>;
    try {
      log = JSON.parse(execution.executionLog || 'null');
      const triggers = flow.nodes.filter((n) => n.type === 'TRIGGER');
      if (triggers.length !== 1) throw blocked();
      triggerConfig = JSON.parse(triggers[0].data || '{}');
      if (!triggerConfig || typeof triggerConfig !== 'object' || Array.isArray(triggerConfig)) throw blocked();
      // Parse every current node before asking the user to confirm its effects.
      for (const node of flow.nodes) {
        const data = JSON.parse(node.data || '{}');
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw blocked();
      }
      if (!Array.isArray(log) || log.length !== 2 ||
        log[0]?.nodeType !== 'TRIGGER' || log[0]?.status !== 'entered' || log[0]?.error ||
        log[1]?.nodeType !== 'TRIGGER' || log[1]?.status !== 'skipped' ||
        log[1]?.error !== 'keywords_not_matched' || !log[0].nodeId || log[0].nodeId !== log[1].nodeId) throw blocked();
    } catch { throw blocked(); }

    await this.assertIntegrationAccess(orgId, flow.integrationId, profileId || flow.profileId || undefined);
    if (this.getTriggerType(flow) !== 'comment_on_post' ||
      this.isPendingNextPublication(flow) || this.isPostExcluded(flow, execution.igMediaId) ||
      await this._flowsRepository.findIgnoredMedia(flow.integrationId, execution.igMediaId)) throw blocked();
    let postIds: string[];
    try {
      postIds = JSON.parse(flow.triggerPostIds || '[]');
      if (!Array.isArray(postIds) || postIds.some((v) => typeof v !== 'string')) throw blocked();
    } catch { throw blocked(); }
    if (postIds.length && !postIds.includes(execution.igMediaId)) {
      const aliases = await this._flowsRepository.findAliasesByIntegrationAndMedia(flow.integrationId, execution.igMediaId);
      if (!aliases.some((alias) => alias.flowId === flow.id)) throw blocked();
    }

    const client = this._temporalService.client.getRawClient();
    if (!client) throw new ServiceUnavailableException('Could not confirm the previous execution. Redispatch blocked.');
    try {
      const previous = await client.workflow.getHandle(execution.temporalWorkflowId).describe();
      if (previous.status.name !== 'COMPLETED') throw blocked();
    } catch {
      throw new BadRequestException('Previous workflow is active or its result is unknown. Redispatch blocked.');
    }
    const configurationToken = createHash('sha256').update(JSON.stringify({
      execution, flow: { ...flow, nodes: [...flow.nodes].sort((a, b) => a.id.localeCompare(b.id)),
        edges: [...flow.edges].sort((a, b) => a.id.localeCompare(b.id)) },
    })).digest('hex');
    return { execution, flow, client, preview: {
      configurationToken,
      publicReply: flow.nodes.some((n) => n.type === 'REPLY_COMMENT'),
      directMessage: !!triggerConfig.requireFollow || flow.nodes.some((n) => n.type === 'SEND_DM'),
    } };
  }

  async previewRedispatch(orgId: string, flowId: string, id: string, profileId?: string) {
    return (await this.prepareRedispatch(orgId, flowId, id, profileId)).preview;
  }

  async redispatchExecution(orgId: string, flowId: string, id: string, body: RedispatchExecutionDto, profileId?: string) {
    if (body.confirmed !== true) throw new BadRequestException('Explicit confirmation is required.');
    const { execution, flow, client, preview } = await this.prepareRedispatch(orgId, flowId, id, profileId);
    if (body.configurationToken !== preview.configurationToken)
      throw new BadRequestException('Configuration changed. Review and confirm the current public reply and DM again.');
    const workflowId = `flow-redispatch-${execution.id}`;
    if (!await this._flowsRepository.claimRedispatch(orgId, profileId, execution, flow, workflowId))
      throw new BadRequestException('Redispatch already claimed, delivery recorded or state changed. Reload and check history.');
    try {
      await client.workflow.start(
        flow.nodes.some((n) => n.type === 'TRIGGER' && JSON.parse(n.data || '{}').executionVersion === 2)
          ? 'flowExecutionWorkflowV2' : 'flowExecutionWorkflow',
        {
          workflowId, workflowIdReusePolicy: 'REJECT_DUPLICATE' as any, taskQueue: 'main',
          args: [{ executionId: execution.id, flowId, integrationId: flow.integrationId,
            triggerType: 'comment_on_post', igCommentId: execution.igCommentId,
            igCommenterId: execution.igCommenterId, igCommenterName: execution.igCommenterName,
            igMediaId: execution.igMediaId, commentText: execution.commentText, receivedAt: Date.now() }],
          typedSearchAttributes: new TypedSearchAttributes([{ key: orgSearchAttr, value: orgId }]),
        }
      );
    } catch {
      // Never reopen the durable claim: start may have succeeded before a timeout.
      throw new ServiceUnavailableException('Redispatch result unknown. Check execution history; another redispatch is blocked.');
    }
    return { executionId: execution.id };
  }

  async getExecutionPublication(
    orgId: string,
    flowId: string,
    executionId: string,
    profileId?: string
  ): Promise<{ permalink: string | null }> {
    const unavailable: { permalink: string | null } = { permalink: null };
    const execution = await this.getExecution(orgId, executionId, flowId, profileId);
    if (!execution?.igMediaId || execution.triggerType === 'new_follower') return unavailable;
    const context = await this._flowsRepository.getExecutionPublicationContext(
      orgId, flowId, execution.igMediaId, profileId
    );
    if (!context) return unavailable;

    const integration = await this.assertIntegrationAccess(
      orgId, context.integrationId, profileId || context.profileId || undefined
    );
    if (!['instagram', 'instagram-standalone'].includes(integration.providerIdentifier)) {
      return unavailable;
    }
    const safePermalink = (value: unknown): string | null => {
      if (typeof value !== 'string') return null;
      try {
        const url = new URL(value);
        return url.protocol === 'https:' &&
          ['instagram.com', 'www.instagram.com'].includes(url.hostname) &&
          !url.username && !url.password && !url.port &&
          /^\/(p|reel|tv)\/[^/]+\/?$/.test(url.pathname)
          ? url.href : null;
      } catch {
        return null;
      }
    };
    for (const value of [
      context.integration.posts[0]?.releaseURL,
      context.integration.unmatchedComments[0]?.permalink,
    ]) {
      const permalink = safePermalink(value);
      if (permalink) return { permalink };
    }

    try {
      const provider = this._integrationManager.getSocialIntegration('instagram') as unknown as InstagramProvider;
      const route = await resolveIgRoute({
        ...integration,
        token: decryptIntegrationToken(this._encryption, integration.token),
      }, this._instagramMessaging);
      const metadata = await provider.getMediaMetadata(execution.igMediaId, route.token, route.host);
      return { permalink: metadata.id === execution.igMediaId ? safePermalink(metadata.permalink) : null };
    } catch {
      this._logger.warn('Could not resolve execution publication permalink');
      return unavailable;
    }
  }

  appendExecutionLog(
    id: string,
    entry: {
      nodeId: string;
      nodeType: string;
      status: string;
      timestamp: string;
      error?: string;
    }
  ) {
    return this._flowsRepository.appendExecutionLog(id, entry);
  }

  getExecutionsPage(
    orgId: string,
    flowId: string,
    query: FlowExecutionsQueryDto,
    profileId?: string
  ) {
    if (query.since && query.until && new Date(query.since) >= new Date(query.until)) {
      throw new BadRequestException('The end of the date range must follow its start');
    }
    return this._flowsRepository.getExecutionsPage(flowId, orgId, query, profileId);
  }

  getExecutions(
    orgId: string,
    flowId: string,
    page?: number,
    limit?: number,
    profileId?: string
  ) {
    return this._flowsRepository.getExecutions(
      flowId,
      orgId,
      page,
      limit,
      profileId
    );
  }

  async updateExecution(
    id: string,
    data: {
      status?: FlowExecutionStatus;
      currentNodeId?: string;
      error?: string;
      completedAt?: Date;
    }
  ) {
    const result = await this._flowsRepository.updateExecution(id, data);

    if (data.status === 'FAILED') {
      // Histórico (fail-soft): AUTOMATION_FAILED. Este é o ÚNICO choke point de
      // toda transição FAILED (workflow via activity + catches do backend, que
      // foram reroteados para cá). Contexto lido só aqui (transição rara), não
      // no caminho quente de `currentNodeId`. `error` já vem sanitizado
      // (err.message) dos call-sites.
      //
      // TODO o bloco em try/catch: o status FAILED real (result) já foi
      // persistido acima e este método é activity Temporal — um throw aqui
      // (ex.: falha no getExecutionEventContext, que NÃO é fail-soft) dispararia
      // retry de uma escrita terminal. Registrar o histórico nunca pode derrubar
      // o updateExecution.
      try {
        const ctx = await this._flowsRepository.getExecutionEventContext(id);
        if (ctx?.flow) {
          await this._statusEventService.record({
            organizationId: ctx.flow.organizationId,
            type: 'AUTOMATION_FAILED',
            severity: 'WARNING',
            message: data.error ?? null,
            profileId: ctx.flow.profileId ?? null,
            integrationId: ctx.flow.integration?.id ?? null,
            channelName: ctx.flow.integration?.name ?? null,
            channelPicture: ctx.flow.integration?.picture ?? null,
            providerIdentifier:
              ctx.flow.integration?.providerIdentifier ?? null,
            // entityId = flowId: alvo do link de depuração (/automacoes/:flowId),
            // onde ficam as execuções — não há página por execução.
            entityId: ctx.flow.id,
          });
        }
      } catch (err) {
        this._logger.error(
          `Falha ao registrar StatusEvent AUTOMATION_FAILED: ${
            (err as Error)?.name
          }: ${(err as Error)?.message}`
        );
      }
    }

    return result;
  }

  async handleIncomingComment(payload: {
    integrationId: string;
    igCommentId: string;
    igCommenterId: string;
    igCommenterName?: string;
    igMediaId: string;
    commentText: string;
    organizationId: string;
  }) {
    let activeFlows = await this._flowsRepository.getActiveFlowsForIntegration(
      payload.integrationId,
      payload.igMediaId
    );

    // Only feed/reel (comment_on_post) flows react to comment webhooks.
    activeFlows = activeFlows.filter(
      (f) => this.getTriggerType(f) === 'comment_on_post'
    );

    // Lazy bind: if any active flow is still pending in next_publication mode,
    // bind it to this mediaId before matching. Comments only arrive on feed/reel
    // (stories use messages/story_insights), so it's safe to treat this as the
    // "next publication" signal without fetching media_type.
    const hasPending = activeFlows.some((f) =>
      this.isPendingNextPublication(f, 'comment_on_post')
    );
    if (hasPending) {
      await this.bindPendingFlowsToPost(
        payload.integrationId,
        payload.igMediaId,
        'comment_on_post'
      );
      activeFlows = (
        await this._flowsRepository.getActiveFlowsForIntegration(
          payload.integrationId,
          payload.igMediaId
        )
      ).filter((f) => this.getTriggerType(f) === 'comment_on_post');
    }

    // Filter flows that monitor this specific media (or all posts)
    let matchingFlows = activeFlows.filter((flow) => {
      // Defense-in-depth: a flow still pending in next_publication must NOT
      // fire as "all posts" — skip it entirely if the bind didn't take.
      if (this.isPendingNextPublication(flow, 'comment_on_post')) return false;
      if (!flow.triggerPostIds) return true;
      try {
        const postIds: string[] = JSON.parse(flow.triggerPostIds);
        return postIds.length === 0 || postIds.includes(payload.igMediaId);
      } catch {
        return true;
      }
    });

    // Match adicional via FlowMediaAlias — cobre dark posts/aliases manuais.
    // Decisao explicita: NAO chamar bindPendingFlowsToPost aqui. Flow em
    // next_publication permanece unbound aguardando comentario no post
    // organico real. Match via alias dispara o flow sem bindar.
    const aliasMatches =
      await this._flowsRepository.findAliasesByIntegrationAndMedia(
        payload.integrationId,
        payload.igMediaId
      );
    if (aliasMatches.length > 0) {
      const aliasedFlowIds = new Set(aliasMatches.map((a) => a.flowId));
      const fromAlias = activeFlows.filter(
        (f) => aliasedFlowIds.has(f.id) && !matchingFlows.includes(f)
      );
      matchingFlows = matchingFlows.concat(fromAlias);
    }

    // Exclusions override organic matches and ad aliases before any execution is claimed.
    matchingFlows = matchingFlows.filter(
      (flow) => !this.isPostExcluded(flow, payload.igMediaId)
    );

    // Sem flows que matcham: persistir UnmatchedComment + dispatch enrichment
    if (matchingFlows.length === 0) {
      await this.persistUnmatchedComment(payload);
      return { executions: [], retry: false };
    }

    const results = [];
    let shouldRetry = false;
    for (const flow of matchingFlows) {
      // Idempotency: skip if already executed for this comment+flow
      const existing = await this._flowsRepository.findExistingExecution(
        flow.id,
        payload.igCommentId
      );
      // A manual claim owns this event permanently, including an unknown start.
      // Webhook retries must never fall back to the original workflow identity.
      if (protectedExecution(existing?.temporalWorkflowId)) continue;
      if (
        existing &&
        existing.status !== FlowExecutionStatus.FAILED &&
        existing.status !== FlowExecutionStatus.RUNNING
      ) {
        continue;
      }
      // RUNNING is also the initial claim: retry the deterministic start after a crash.

      const workflowId = `flow-exec-${flow.id}-${payload.igCommentId}`;

      const execution = await this._flowsRepository.createExecution({
        flowId: flow.id,
        temporalWorkflowId: workflowId,
        triggerType: 'comment_on_post',
        igCommentId: payload.igCommentId,
        igCommenterId: payload.igCommenterId,
        igCommenterName: payload.igCommenterName,
        igMediaId: payload.igMediaId,
        commentText: payload.commentText,
      });
      // The upsert may observe a manual claim acquired after the initial read.
      if (protectedExecution(execution.temporalWorkflowId)) continue;

      const temporalClient = this._temporalService.client.getRawClient();
      if (!temporalClient) {
        this._logger.error(
          'Temporal client unavailable; automation enqueue requires retry'
        );
        if (existing?.status !== FlowExecutionStatus.RUNNING) {
          await this.updateExecution(execution.id, {
            status: FlowExecutionStatus.FAILED,
            error: 'Temporal client unavailable (orchestrator offline)',
            completedAt: new Date(),
          });
        }
        shouldRetry = true;
        results.push(execution);
        continue;
      }

      try {
        await temporalClient.workflow.start(
          flow.nodes.some((n) => {
            try {
              return (
                n.type === 'TRIGGER' &&
                JSON.parse(n.data || '{}').executionVersion === 2
              );
            } catch {
              return false;
            }
          })
            ? 'flowExecutionWorkflowV2'
            : 'flowExecutionWorkflow',
          {
            workflowId,
            workflowIdReusePolicy: 'REJECT_DUPLICATE' as any,
            taskQueue: 'main',
            args: [
              {
                executionId: execution.id,
                receivedAt: Date.now(),
                flowId: flow.id,
                triggerType: 'comment_on_post',
                igCommentId: payload.igCommentId,
                igCommenterId: payload.igCommenterId,
                igCommenterName: payload.igCommenterName,
                igMediaId: payload.igMediaId,
                commentText: payload.commentText,
                integrationId: payload.integrationId,
              },
            ],
            typedSearchAttributes: new TypedSearchAttributes([
              {
                key: orgSearchAttr,
                value: payload.organizationId,
              },
            ]),
          }
        );
      } catch (err) {
        if ((err as Error).name === 'WorkflowExecutionAlreadyStartedError') {
          results.push(execution);
          continue;
        }
        shouldRetry = true;
        if (existing?.status !== FlowExecutionStatus.RUNNING) {
          await this.updateExecution(execution.id, {
            status: FlowExecutionStatus.FAILED,
            error:
              'Could not enqueue automation. The event can be delivered again safely.',
            completedAt: new Date(),
          });
        }
      }

      results.push(execution);
    }

    return { executions: results, retry: shouldRetry };
  }

  private async persistUnmatchedComment(payload: {
    integrationId: string;
    organizationId: string;
    igMediaId: string;
    igCommentId: string;
    igCommenterId: string;
    igCommenterName?: string;
    commentText: string;
  }) {
    // Se a media esta na lista de ignorados, descarta silenciosamente.
    const ignored = await this._flowsRepository.findIgnoredMedia(
      payload.integrationId,
      payload.igMediaId
    );
    if (ignored) {
      this._logger.log(
        `Comment ${payload.igCommentId} dropped: media ${payload.igMediaId} is ignored`
      );
      return;
    }

    const unmatched = await this._flowsRepository.upsertUnmatchedComment({
      integrationId: payload.integrationId,
      organizationId: payload.organizationId,
      igMediaId: payload.igMediaId,
      igCommentId: payload.igCommentId,
      igCommenterId: payload.igCommenterId,
      igCommenterName: payload.igCommenterName,
      commentText: payload.commentText,
    });

    this._logger.log(
      `UnmatchedComment ${unmatched.id} persistido para media=${payload.igMediaId} (comment=${payload.igCommentId})`
    );

    // Dispatch enrichment workflow — fire and forget. Se Temporal offline,
    // o comentario ainda eh visivel no Inbox sem metadata.
    const temporalClient = this._temporalService.client.getRawClient();
    if (!temporalClient) {
      this._logger.warn(
        `Temporal client unavailable — enrichment de UnmatchedComment ${unmatched.id} adiada`
      );
      await this._flowsRepository.updateUnmatchedMetadata(unmatched.id, {
        enrichmentError:
          'orchestrator offline (sera retentado na proxima chamada)',
      });
      return;
    }

    try {
      await temporalClient.workflow.start('enrichUnmatchedCommentWorkflow', {
        workflowId: `enrich-unmatched-${unmatched.id}`,
        taskQueue: 'main',
        args: [unmatched.id],
        typedSearchAttributes: new TypedSearchAttributes([
          { key: orgSearchAttr, value: payload.organizationId },
        ]),
      });
    } catch (err) {
      // WorkflowAlreadyStarted: webhook duplicado disparou enrichment 2x — ignora.
      const msg = err instanceof Error ? err.message : 'Unknown error';
      if (
        !msg.includes('WorkflowAlreadyStarted') &&
        !msg.includes('already started')
      ) {
        this._logger.warn(
          `Falha ao iniciar enrichUnmatchedCommentWorkflow para ${unmatched.id}: ${msg}`
        );
        await this._flowsRepository.updateUnmatchedMetadata(unmatched.id, {
          enrichmentError: msg.slice(0, 500),
        });
      }
    }
  }

  // ─── Aliases manuais (campo "IDs de Anuncios" do trigger) ────────────

  async addManualAlias(
    orgId: string,
    flowId: string,
    aliasMediaId: string,
    addedBy?: string
  ) {
    const flow = await this._flowsRepository.getFlow(orgId, flowId);
    if (!flow) {
      throw new BadRequestException('Flow not found');
    }
    try {
      return await this._flowsRepository.createAlias({
        flowId,
        integrationId: flow.integrationId,
        aliasMediaId,
        source: AliasSource.MANUAL,
        boundBy: addedBy,
      });
    } catch (err: any) {
      if (err?.code === 'P2002') {
        // Idempotente: ja existe — retorna o alias existente
        const existing =
          await this._flowsRepository.findAliasesByIntegrationAndMedia(
            flow.integrationId,
            aliasMediaId
          );
        return existing.find((a) => a.flowId === flowId);
      }
      throw err;
    }
  }

  async removeAlias(orgId: string, aliasId: string) {
    const ok = await this._flowsRepository.deleteAliasForOrg(orgId, aliasId);
    if (!ok) {
      throw new BadRequestException('Alias not found or not in this org');
    }
    return { deleted: true };
  }

  listAliases(orgId: string, flowId: string) {
    return this._flowsRepository.listAliasesByFlow(orgId, flowId);
  }

  lookupAliasFlows(orgId: string, integrationId: string, aliasMediaId: string) {
    return this._flowsRepository.findFlowsByAlias(
      orgId,
      integrationId,
      aliasMediaId
    );
  }

  async handleIncomingStoryReply(payload: {
    integrationId: string;
    organizationId: string;
    igThreadId?: string;
    igMessageId: string;
    igSenderId: string;
    igSenderName?: string;
    igStoryId: string;
    messageText: string;
    reaction?: string;
    interactionAt?: number;
  }) {
    let activeFlows = await this._flowsRepository.getActiveFlowsForIntegration(
      payload.integrationId,
      payload.igStoryId
    );

    // Only story_reply flows react to story webhooks.
    activeFlows = activeFlows.filter(
      (f) => this.getTriggerType(f) === 'story_reply'
    );

    // Lazy bind: pending next_publication flows get bound to this storyId.
    const hasPending = activeFlows.some((f) =>
      this.isPendingNextPublication(f, 'story_reply')
    );
    if (hasPending) {
      await this.bindPendingFlowsToPost(
        payload.integrationId,
        payload.igStoryId,
        'story_reply'
      );
      activeFlows = (
        await this._flowsRepository.getActiveFlowsForIntegration(
          payload.integrationId,
          payload.igStoryId
        )
      ).filter((f) => this.getTriggerType(f) === 'story_reply');
    }

    // Filter flows that monitor this specific story (or all stories)
    const matchingFlows = activeFlows.filter((flow) => {
      if (this.isPendingNextPublication(flow, 'story_reply')) return false;
      if (!flow.triggerPostIds) return true;
      try {
        const storyIds: string[] = JSON.parse(flow.triggerPostIds);
        return storyIds.length === 0 || storyIds.includes(payload.igStoryId);
      } catch {
        return true;
      }
    });

    // Keyword / reaction matching honoring node config
    const triggerText = (
      payload.messageText ||
      payload.reaction ||
      ''
    ).toLowerCase();
    const isReaction = !!payload.reaction && !payload.messageText;
    const finalFlows = matchingFlows.filter((flow) => {
      const trigger = flow.nodes?.find((n) => n.type === 'TRIGGER');
      if (!trigger?.data) return true;
      let cfg: Record<string, any> = {};
      try {
        cfg = JSON.parse(trigger.data);
      } catch {
        return true;
      }

      if (isReaction && cfg.matchReactions === false) return false;

      const keywords: string[] = Array.isArray(cfg.keywords)
        ? cfg.keywords
        : [];
      if (!keywords.length) return true;

      const normalized = keywords.map((k) => String(k).toLowerCase());
      if (cfg.matchMode === 'all') {
        return normalized.every((k) => triggerText.includes(k));
      }
      return normalized.some((k) => triggerText.includes(k));
    });

    const results = [];
    let shouldRetry = false;
    for (const flow of finalFlows) {
      const existing =
        await this._flowsRepository.findExistingExecutionByMessage(
          flow.id,
          payload.igMessageId
        );
      if (protectedExecution(existing?.temporalWorkflowId)) continue;
      if (
        existing &&
        existing.status !== FlowExecutionStatus.FAILED &&
        existing.status !== FlowExecutionStatus.RUNNING
      ) {
        continue;
      }
      // RUNNING is also the initial claim: retry the deterministic start after a crash.

      const workflowId = `flow-exec-${flow.id}-${payload.igMessageId}`;

      const execution = await this._flowsRepository.createExecution({
        flowId: flow.id,
        temporalWorkflowId: workflowId,
        triggerType: 'story_reply',
        igCommenterId: payload.igSenderId,
        igCommenterName: payload.igSenderName,
        igMediaId: payload.igStoryId,
        igThreadId: payload.igThreadId,
        igMessageId: payload.igMessageId,
        commentText: payload.messageText || payload.reaction || '',
      });
      if (protectedExecution(execution.temporalWorkflowId)) continue;

      const temporalClient = this._temporalService.client.getRawClient();
      if (!temporalClient) {
        this._logger.error(
          'Temporal client unavailable; automation enqueue requires retry'
        );
        if (existing?.status !== FlowExecutionStatus.RUNNING) {
          await this.updateExecution(execution.id, {
            status: FlowExecutionStatus.FAILED,
            error: 'Temporal client unavailable (orchestrator offline)',
            completedAt: new Date(),
          });
        }
        shouldRetry = true;
        results.push(execution);
        continue;
      }

      try {
        await temporalClient.workflow.start(
          flow.nodes.some((n) => {
            try {
              return (
                n.type === 'TRIGGER' &&
                JSON.parse(n.data || '{}').executionVersion === 2
              );
            } catch {
              return false;
            }
          })
            ? 'flowExecutionWorkflowV2'
            : 'flowExecutionWorkflow',
          {
            workflowId,
            workflowIdReusePolicy: 'REJECT_DUPLICATE' as any,
            taskQueue: 'main',
            args: [
              {
                executionId: execution.id,
                receivedAt: payload.interactionAt || 0,
                flowId: flow.id,
                triggerType: 'story_reply',
                igSenderId: payload.igSenderId,
                igSenderName: payload.igSenderName,
                igStoryId: payload.igStoryId,
                igThreadId: payload.igThreadId,
                igMessageId: payload.igMessageId,
                messageText: payload.messageText,
                reaction: payload.reaction,
                integrationId: payload.integrationId,
              },
            ],
            typedSearchAttributes: new TypedSearchAttributes([
              {
                key: orgSearchAttr,
                value: payload.organizationId,
              },
            ]),
          }
        );
      } catch (err) {
        if ((err as Error).name === 'WorkflowExecutionAlreadyStartedError') {
          results.push(execution);
          continue;
        }
        shouldRetry = true;
        if (existing?.status !== FlowExecutionStatus.RUNNING) {
          await this.updateExecution(execution.id, {
            status: FlowExecutionStatus.FAILED,
            error:
              'Could not enqueue automation. The event can be delivered again safely.',
            completedAt: new Date(),
          });
        }
      }

      results.push(execution);
    }

    return { executions: results, retry: shouldRetry };
  }

  // --- Follow-gate em 2 etapas (postback) ---

  /**
   * Gera um payload curto (<=31 chars) assinado com HMAC. Formato:
   *   pb_<12 chars base64url>_<16 chars hex>
   * O prefixo `pb_` permite filtrar trafico alheio no webhook sem fazer
   * lookup no banco. O sufixo HMAC (64 bits) impede que um atacante externo
   * forje payloads (ver verifyPostbackPayload).
   */
  private generatePostbackPayload(): { payload: string; payloadHmac: string } {
    const shortId = crypto.randomBytes(9).toString('base64url'); // 12 chars
    const secret = this.getPostbackSecret();
    const hmac = crypto
      .createHmac('sha256', secret)
      .update(shortId)
      .digest('hex')
      .slice(0, 16);
    return { payload: `pb_${shortId}_${hmac}`, payloadHmac: hmac };
  }

  /**
   * Valida que o payload tem formato esperado e HMAC correto. Retorna false
   * para formato invalido ou assinatura inconsistente. Usa comparacao de tempo
   * constante para evitar leak via timing.
   */
  private verifyPostbackPayload(payload: string): boolean {
    const match = payload.match(/^pb_([A-Za-z0-9_-]{12})_([a-f0-9]{16})$/);
    if (!match) return false;
    const [, shortId, providedHmac] = match;
    const secret = this.getPostbackSecret();
    const expectedHmac = crypto
      .createHmac('sha256', secret)
      .update(shortId)
      .digest('hex')
      .slice(0, 16);
    try {
      return crypto.timingSafeEqual(
        Buffer.from(providedHmac),
        Buffer.from(expectedHmac)
      );
    } catch {
      return false;
    }
  }

  private getPostbackSecret(): string {
    // Precedencia: segredo dedicado -> segredos de app Meta -> ENCRYPTION_KEY /
    // JWT_SECRET (sempre presentes num deploy funcional; estaveis entre
    // restarts, entao nao invalidam postbacks em voo). O literal publico antigo
    // foi removido: por ser AGPL-publico, qualquer um podia recomputar o HMAC.
    // So caimos no fallback de dev (com WARN) num ambiente totalmente sem
    // configuracao — onde nao ha o que proteger.
    const secret =
      process.env.POSTBACK_SIGNING_SECRET ||
      process.env.FACEBOOK_APP_SECRET ||
      process.env.INSTAGRAM_APP_SECRET ||
      process.env.ENCRYPTION_KEY ||
      process.env.JWT_SECRET;
    if (secret) {
      return secret;
    }
    this._logger.warn(
      'Nenhum segredo de assinatura de postback configurado ' +
        '(POSTBACK_SIGNING_SECRET / FACEBOOK_APP_SECRET / INSTAGRAM_APP_SECRET / ' +
        'ENCRYPTION_KEY / JWT_SECRET). Usando fallback de desenvolvimento — ' +
        'configure ENCRYPTION_KEY em producao.'
    );
    return 'dev-only-fallback-postback-secret';
  }

  /**
   * Cria um PendingPostback com payload assinado. Retorna a linha
   * persistida para o caller usar o `payload` como botao e o `id`
   * para referencia. Chamado pela activity `createPendingPostback`.
   */
  async createPendingPostback(input: {
    flowId: string;
    originExecutionId: string;
    integrationId: string;
    organizationId: string;
    igSenderId: string;
    igCommenterName?: string;
    igMediaId?: string;
    igCommentId?: string;
    kind?: string;
    attemptCount?: number;
    maxAttempts?: number;
    snapshotFinalDm?: string;
    snapshotFinalBtnText?: string;
    snapshotFinalBtnUrl?: string;
    snapshotGateDm?: string;
    snapshotAlreadyBtnText?: string;
    snapshotExhaustedMessage?: string;
    openingDmMessage?: string;
    openingDmButtonText?: string;
  }): Promise<PendingPostback> {
    const { payload, payloadHmac } = this.generatePostbackPayload();
    const expiresAt = new Date(Date.now() + POSTBACK_EXPIRATION_MS);
    return this._flowsRepository.createPendingPostback({
      ...input,
      payload,
      payloadHmac,
      expiresAt,
    });
  }

  async getPendingPostback(id: string) {
    const pending = await this._flowsRepository.findPostbackById(id);
    if (!pending || pending.status === PendingPostbackStatus.ABANDONED)
      return null;
    // Recheck the saved setting when a queued activity reads an old snapshot.
    if (await this.privateMessagesDisabled(pending)) return null;
    return pending;
  }

  private async privateMessagesDisabled(pending: PendingPostback) {
    const flow = await this._flowsRepository.getFlow(
      pending.organizationId,
      pending.flowId
    );
    if (!flow) return true;
    return flow.nodes.some((node) => {
      if (node.type !== 'TRIGGER') return false;
      try {
        return JSON.parse(node.data || '{}').enableDm === false;
      } catch {
        return false;
      }
    });
  }

  consumePendingPostback(id: string) {
    return this._flowsRepository.consumePostback(id);
  }

  abandonPendingPostback(id: string) {
    return this._flowsRepository.abandonPostback(id);
  }

  incrementPostbackAttempt(id: string) {
    return this._flowsRepository.incrementPostbackAttempt(id);
  }

  expirePendingPostbacks(now?: Date) {
    return this._flowsRepository.expirePendingPostbacks(now);
  }

  /**
   * Processa um clique no botao postback. Validacoes em ordem:
   *   1. Formato/HMAC do payload (bloqueia spoofing externo)
   *   2. Existencia no banco
   *   3. Status = PENDING (nao foi consumido, abandonado ou expirado)
   *   4. expiresAt > agora (janela Meta ainda aberta)
   *   5. Dedupe de re-entrega pelo `metaMid` (update atomico)
   * Se tudo ok, dispara o workflow `followGateResolveWorkflow` e retorna
   * silenciosamente 200 OK para a Meta nao reenviar.
   */
  async handlePostbackClick(input: {
    payload: string;
    metaMid?: string;
    senderIgsid: string;
    igAccountId: string;
  }): Promise<void | { retry: true }> {
    if (!input.payload.startsWith('pb_')) return;

    if (!this.verifyPostbackPayload(input.payload)) {
      this._logger.warn(
        `Postback with invalid HMAC received from sender=${input.senderIgsid}: ${input.payload}`
      );
      return;
    }

    const pending = await this._flowsRepository.findPostbackByPayload(
      input.payload
    );
    if (!pending) {
      this._logger.warn(
        `Postback payload has valid HMAC but no pending row found: ${input.payload}`
      );
      return;
    }

    if (pending.status !== PendingPostbackStatus.PENDING) {
      this._logger.log(
        `Postback ${pending.id} already in status ${pending.status}, ignoring click`
      );
      return;
    }

    if (await this.privateMessagesDisabled(pending)) return;

    if (pending.expiresAt.getTime() < Date.now()) {
      this._logger.log(
        `Postback ${
          pending.id
        } expired at ${pending.expiresAt.toISOString()}, marking EXPIRED`
      );
      await this._flowsRepository.expirePendingPostbacks();
      return;
    }

    // Dedupe webhook re-delivery by mid. When Meta retries the webhook, the
    // same mid arrives twice; markMetaMidIfUnconsumed returns false on retry.
    if (input.metaMid) {
      const isFirst = await this._flowsRepository.markMetaMidIfUnconsumed(
        input.payload,
        input.metaMid
      );
      if (!isFirst && pending.consumedMetaMid !== input.metaMid) {
        this._logger.log(
          `Postback ${pending.id}: duplicate Meta delivery mid=${input.metaMid}, ignoring`
        );
        return;
      }
    }

    const workflowId = `follow-gate-resolve-${pending.id}`;
    const temporalClient = this._temporalService.client.getRawClient();
    if (!temporalClient) {
      this._logger.error(
        `Temporal client unavailable — orchestrator offline? Postback ${pending.id} not dispatched`
      );
      await this.updateExecution(pending.originExecutionId, {
        status: FlowExecutionStatus.FAILED,
        error: 'Could not enqueue automation. Waiting for webhook retry.',
        completedAt: new Date(),
      });
      return { retry: true };
    }
    try {
      await temporalClient.workflow.start('followGateResolveWorkflow', {
        workflowId,
        workflowIdReusePolicy: 'REJECT_DUPLICATE' as any,
        taskQueue: 'main',
        args: [{ pendingPostbackId: pending.id }],
        typedSearchAttributes: new TypedSearchAttributes([
          {
            key: orgSearchAttr,
            value: pending.organizationId,
          },
        ]),
      });
      this._logger.log(
        `Postback ${pending.id}: dispatched ${workflowId} for execution ${pending.originExecutionId}`
      );
    } catch (err) {
      if ((err as Error).name === 'WorkflowExecutionAlreadyStartedError')
        return;
      await this.updateExecution(pending.originExecutionId, {
        status: FlowExecutionStatus.FAILED,
        error: 'Could not enqueue automation. Waiting for webhook retry.',
        completedAt: new Date(),
      });
      this._logger.warn('Could not enqueue postback automation');
      return { retry: true };
    }
  }
}

// A redelivered webhook must never restart imported history or a claimed retry.
function protectedExecution(id?: string | null) {
  return !!id && (id.startsWith('archived-') || id.startsWith('flow-redispatch-'));
}
