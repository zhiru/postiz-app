import { liveChannels } from '@gitroom/nestjs-libraries/integrations/channel.transport';
import {
  FlowMessageService,
  FlowSequenceMessage,
} from '@gitroom/nestjs-libraries/database/prisma/flows/flow-message.service';
import { AutomationDeliveryService } from '@gitroom/nestjs-libraries/database/prisma/flows/automation-delivery.service';
import { Injectable, Logger, Optional, Inject } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';
import { FlowsService } from '@gitroom/nestjs-libraries/database/prisma/flows/flows.service';
import { UnmatchedCommentService } from '@gitroom/nestjs-libraries/database/prisma/flows/unmatched-comment.service';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { InstagramMessagingService } from '@gitroom/nestjs-libraries/integrations/social/instagram-messaging.service';
import { resolveIgRoute } from '@gitroom/nestjs-libraries/integrations/social/instagram-route.resolver';
import { EncryptionService } from '@gitroom/nestjs-libraries/crypto/encryption.service';
import { decryptIntegrationToken } from '@gitroom/nestjs-libraries/crypto/integration-token.helper';
import { FlowExecutionStatus } from '@gitroom/nestjs-libraries/database/prisma/generated/client';
import type { InstagramProvider } from '@gitroom/nestjs-libraries/integrations/social/instagram.provider';
import type { InstagramDmButton } from '@gitroom/nestjs-libraries/integrations/social/instagram-dm-button.type';

const GATE_FALLBACK_MESSAGE =
  'Olá! Esse conteúdo é exclusivo para seguidores. Me segue aqui e clica no botão abaixo 💙';
const GATE_EXHAUSTED_MESSAGE =
  'Não consegui confirmar que você está seguindo. Tente novamente mais tarde 😉';

@Injectable()
@Activity()
export class FlowActivity {
  private readonly _logger = new Logger(FlowActivity.name);

  constructor(
    private _flowsService: FlowsService,
    private _integrationService: IntegrationService,
    private _integrationManager: IntegrationManager,
    private _instagramMessagingService: InstagramMessagingService,
    private _unmatchedCommentService: UnmatchedCommentService,
    private _encryption: EncryptionService,
    private _deliveries: AutomationDeliveryService,
    @Optional()
    @Inject('MALI_AUTOMATION_AI')
    private _aiText?: {
      varyAutomationMessage(org: string, text: string, profile?: string): Promise<string>;
    },
    @Optional() private _flowMessages?: FlowMessageService
  ) {}

  @ActivityMethod()
  async flowSequenceTimeV2() {
    return Date.now();
  }

  @ActivityMethod()
  async sendFlowSequenceMessageV2(input: FlowSequenceMessage) {
    if (!this._flowMessages) throw new Error('Message service unavailable');
    const message = input.message
      ? await this.automationMessage(input.flowId, 'aiDmEnabled', input.message)
      : input.message;
    return this._flowMessages.send({ ...input, message });
  }

  // Descriptografa integration.token in-place (B1). No-op em tokens sem prefixo
  // (texto puro legado). Chamado logo apos cada getIntegrationById nos metodos
  // que usam o token do canal (posting/IG). Mantem o token cifrado em repouso e
  // no historico do Temporal — so vira texto puro aqui, no ponto de uso.
  private decryptToken<T extends { token: string }>(integration: T): T {
    integration.token = decryptIntegrationToken(
      this._encryption,
      integration.token
    );
    return integration;
  }

  private resolveIgRoute(integration: {
    token: string;
    providerIdentifier?: string | null;
    organizationId: string;
    profileId?: string | null;
    internalId: string;
  }) {
    return resolveIgRoute(integration, this._instagramMessagingService);
  }

  @ActivityMethod()
  async getFlowWithNodes(flowId: string) {
    return this._flowsService.getFlowById(flowId);
  }

  @ActivityMethod()
  async replyToComment(
    integrationId: string,
    orgId: string,
    commentId: string,
    mediaId: string,
    message: string,
    flowId?: string,
    actionId?: string
  ) {
    if (!actionId)
      throw new Error('A stable automation action identity is required');
    if (!flowId) throw new Error('Automation identity required');
    await this.requireActiveFlow(flowId);
    const integration = await this._integrationService.getIntegrationById(
      orgId,
      integrationId
    );
    if (!integration) {
      throw new Error(`Integration ${integrationId} not found`);
    }
    this.decryptToken(integration);

    const provider = this._integrationManager.getSocialIntegration(
      'instagram'
    ) as unknown as InstagramProvider;
    if (!provider) {
      throw new Error('Instagram provider not found');
    }

    const route = await this.resolveIgRoute(integration);
    this._logger.log(
      `replyToComment: integration=${integrationId} provider=${integration.providerIdentifier} igAccount=${integration.internalId} commentId=${commentId} route.source=${route.source} route.host=${route.host}`
    );
    await this._deliveries.sendOnce(
      JSON.stringify([integrationId, commentId, 'public', actionId]),
      async () => {
        const text = await this.automationMessage(
          flowId,
          'aiReplyEnabled',
          message
        );
        await this.requireActiveFlow(flowId);
        return provider.replyToComment(
          route.token,
          commentId,
          text,
          route.host
        );
      }
    );
  }

  @ActivityMethod()
  async sendDirectMessage(
    integrationId: string,
    orgId: string,
    _igUserId: string,
    message: string,
    commentId: string,
    buttonText?: string,
    buttonUrl?: string,
    flowId?: string
  ) {
    if (!flowId) throw new Error('Automation identity required');
    await this.requireActiveFlow(flowId, true);
    const integration = await this._integrationService.getIntegrationById(
      orgId,
      integrationId
    );
    if (!integration) {
      throw new Error(`Integration ${integrationId} not found`);
    }
    this.decryptToken(integration);

    const provider = this._integrationManager.getSocialIntegration(
      'instagram'
    ) as unknown as InstagramProvider;
    if (!provider) {
      throw new Error('Instagram provider not found');
    }

    const button =
      buttonText && buttonUrl
        ? ({ kind: 'url', title: buttonText, url: buttonUrl } as const)
        : undefined;

    const { token, host } = await this.resolveIgRoute(integration);
    // Always use private reply (recipient: { comment_id }).
    // This is the ONLY way to DM a commenter without advanced access
    // to instagram_manage_messages. Limited to ONE per comment, so the
    // workflow collects all DM messages and sends them combined here.
    await this._deliveries.sendOnce(
      JSON.stringify([integrationId, commentId, 'private']),
      async () => {
        const text = await this.automationMessage(
          flowId,
          'aiDmEnabled',
          message
        );
        await this.requireActiveFlow(flowId, true);
        return provider.sendPrivateReply(
          token,
          integration.internalId,
          commentId,
          text,
          button,
          host
        );
      }
    );
  }

  @ActivityMethod()
  async sendStoryDirectMessage(
    integrationId: string,
    orgId: string,
    igScopedUserId: string,
    message: string,
    buttonText?: string,
    buttonUrl?: string,
    eventId?: string,
    flowId?: string
  ) {
    if (!flowId) throw new Error('Automation identity required');
    await this.requireActiveFlow(flowId, true);
    const integration = await this._integrationService.getIntegrationById(
      orgId,
      integrationId
    );
    if (!integration) {
      throw new Error(`Integration ${integrationId} not found`);
    }

    const button =
      buttonText && buttonUrl
        ? ({ kind: 'url', title: buttonText, url: buttonUrl } as const)
        : undefined;

    if (!eventId) throw new Error('A stable story event identity is required');
    return this._deliveries.sendOnce(
      JSON.stringify([integrationId, eventId, 'story']),
      async () => {
        const text = await this.automationMessage(
          flowId,
          'aiDmEnabled',
          message
        );
        await this.requireActiveFlow(flowId, true);
        if (liveChannels()) {
          if (integration.disabled || integration.deletedAt || integration.inBetweenSteps)
            throw new Error('Instagram channel unavailable');
          return this._instagramMessagingService.sendDmWithToken({
            token: this.decryptToken(integration).token, recipientIgsid: igScopedUserId, message: text, button,
          });
        }
        // Messaging uses a token configured in Settings > Credenciais (Meta
        // System User Token or per-account IG User Token), NOT the integration
        // token used for posting. The service resolves the right token, does
        // lazy refresh, and calls the right Meta endpoint.
        return this._instagramMessagingService.sendStoryReply({
          organizationId: integration.organizationId,
          profileId: integration.profileId || null,
          igBusinessAccountId: integration.internalId,
          recipientIgsid: igScopedUserId,
          message: text,
          button,
          integrationName: integration.name || undefined,
        });
      }
    );
  }

  @ActivityMethod()
  async checkIgFollowStatus(
    integrationId: string,
    orgId: string,
    igUserId: string,
    source: 'story_reply' | 'comment' = 'story_reply'
  ): Promise<boolean> {
    const integration = await this._integrationService.getIntegrationById(
      orgId,
      integrationId
    );
    if (!integration) {
      return true;
    }

    // Comment-based flows resolvem token via resolveIgRoute — prefere
    // IG User Token (standalone OAuth ou cadastrado em Settings >
    // Credenciais) sobre Page Access Token, ja que is_user_follow_business
    // so tem Standard Access em graph.instagram.com.
    let follows: boolean | null;
    if ((source === 'comment' || liveChannels()) && integration.token) {
      this.decryptToken(integration);
      const route = await this.resolveIgRoute(integration);
      follows = await this._instagramMessagingService.isFollowingByToken(
        route.token,
        igUserId,
        route.useIgGraph
      );
    } else {
      follows = await this._instagramMessagingService.isUserFollowingBusiness({
        organizationId: integration.organizationId,
        profileId: integration.profileId || null,
        igBusinessAccountId: integration.internalId,
        recipientIgsid: igUserId,
        integrationName: integration.name || undefined,
      });
    }

    // Null = Meta did not answer (common for commenters with no prior DM
    // context). Behavior diverges by source:
    //  - comment_on_post: user explicitly opted in to the follow gate, so
    //    err on the side of sending the gate message. Followers might see
    //    it by mistake, but non-followers reliably do. Trade-off accepted.
    //  - story_reply: the messaging token normally has context, so errors
    //    are unusual. Fail-open to avoid blocking legitimate flows.
    if (follows === null) {
      return source !== 'comment';
    }
    return follows;
  }

  @ActivityMethod()
  async evaluateCondition(
    nodeData: string,
    commentText: string
  ): Promise<boolean> {
    try {
      const config = JSON.parse(nodeData);
      const keywords: string[] = config.keywords || [];
      const matchMode: string = config.matchMode || 'any';

      if (keywords.length === 0) return true;

      // Normalize both sides without trimming: exact still compares the whole text.
      const normalize = (text: string) => text.toLowerCase().replace(/\s+/g, ' ');
      const normalizedComment = normalize(commentText);
      const normalizedKeywords = keywords.map(normalize);

      if (matchMode === 'all') {
        return normalizedKeywords.every((kw) => normalizedComment.includes(kw));
      }

      if (matchMode === 'exact') {
        return normalizedKeywords.some((kw) => normalizedComment === kw);
      }

      // Default: 'any' — at least one keyword matches
      return normalizedKeywords.some((kw) => normalizedComment.includes(kw));
    } catch {
      return false;
    }
  }

  @ActivityMethod()
  async updateExecution(
    executionId: string,
    data: {
      status?: FlowExecutionStatus;
      currentNodeId?: string;
      error?: string;
      completedAt?: Date;
    }
  ) {
    return this._flowsService.updateExecution(executionId, data);
  }

  @ActivityMethod()
  async appendExecutionLog(
    executionId: string,
    entry: {
      nodeId: string;
      nodeType: string;
      status: string;
      timestamp: string;
      error?: string;
    }
  ) {
    return this._flowsService.appendExecutionLog(executionId, entry);
  }

  // --- Follow-gate em 2 etapas (postback) ---

  @ActivityMethod()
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
  }) {
    return this._flowsService.createPendingPostback(input);
  }

  @ActivityMethod()
  async getPendingPostback(id: string) {
    return this._flowsService.getPendingPostback(id);
  }

  @ActivityMethod()
  async consumePendingPostback(id: string) {
    return this._flowsService.consumePendingPostback(id);
  }

  @ActivityMethod()
  async expirePendingPostbacks() {
    return this._flowsService.expirePendingPostbacks();
  }

  /**
   * Envia a DM inicial ao comentarista com um botao postback. Usa
   * private reply (recipient: { comment_id }) porque o usuario ainda
   * nao abriu janela de messaging conosco. Unica oportunidade de DM
   * para aquele commentId.
   */
  @ActivityMethod()
  async sendOpeningDmWithPostback(pendingPostbackId: string) {
    const pb = await this._flowsService.getPendingPostback(pendingPostbackId);
    if (!pb) throw new Error(`PendingPostback ${pendingPostbackId} not found`);
    if (!pb.igCommentId) {
      throw new Error(
        `PendingPostback ${pendingPostbackId} has no igCommentId — opening DM requires private reply`
      );
    }

    await this.requireActiveFlow(pb.flowId, true);
    const integration = await this._integrationService.getIntegrationById(
      pb.organizationId,
      pb.integrationId
    );
    if (!integration) {
      throw new Error(`Integration ${pb.integrationId} not found`);
    }
    this.decryptToken(integration);

    const provider = this._integrationManager.getSocialIntegration(
      'instagram'
    ) as unknown as InstagramProvider;
    if (!provider) throw new Error('Instagram provider not found');

    const message = pb.openingDmMessage?.trim() || GATE_FALLBACK_MESSAGE;
    const button: InstagramDmButton = {
      kind: 'postback',
      title: pb.openingDmButtonText?.trim() || 'Quero o link',
      payload: pb.payload,
    };

    const { token, host } = await this.resolveIgRoute(integration);
    await this._deliveries.sendOnce(
      JSON.stringify([integration.id, pb.igCommentId, 'private']),
      async () => {
        const text = await this.automationMessage(
          pb.flowId,
          'aiFollowGateEnabled',
          message
        );
        await this.requireActiveFlow(pb.flowId, true);
        return provider.sendPrivateReply(
          token,
          integration.internalId,
          pb.igCommentId,
          text,
          button,
          host
        );
      }
    );
  }

  /**
   * Envia a DM final (link prometido) apos confirmacao de follow.
   * Usa o messaging service porque o usuario ja abriu janela de 24h
   * ao clicar no botao postback inicial — DM normal funciona dentro
   * dessa janela. Requer messaging token configurado no workspace.
   */
  @ActivityMethod()
  async sendFinalDm(pendingPostbackId: string) {
    const pb = await this._flowsService.getPendingPostback(pendingPostbackId);
    if (!pb) throw new Error(`PendingPostback ${pendingPostbackId} not found`);

    return this._deliveries.sendOnce(
      JSON.stringify([pb.integrationId, pb.originExecutionId, 'final']),
      async () => {
        await this.requireActiveFlow(pb.flowId, true);
        const integration = await this._integrationService.getIntegrationById(
          pb.organizationId,
          pb.integrationId
        );
        if (!integration) {
          throw new Error(`Integration ${pb.integrationId} not found`);
        }
        this.decryptToken(integration);

        const original = pb.snapshotFinalDm?.trim();
        const message = original
          ? await this.automationMessage(pb.flowId, 'aiDmEnabled', original)
          : original;
        await this.requireActiveFlow(pb.flowId, true);
        if (!message) {
          // Nothing to send — flow didn't configure a final DM. Just no-op.
          return;
        }

        const button: InstagramDmButton | undefined =
          pb.snapshotFinalBtnText && pb.snapshotFinalBtnUrl
            ? {
                kind: 'url',
                title: pb.snapshotFinalBtnText,
                url: pb.snapshotFinalBtnUrl,
              }
            : undefined;

        // Integrations via Instagram Login API ja possuem IG User Token no
        // integration.token — dispensa messaging token separado em Settings.
        if (integration.providerIdentifier === 'instagram-standalone') {
          return this._instagramMessagingService.sendDmWithToken({
            token: integration.token,
            recipientIgsid: pb.igSenderId,
            message,
            button,
            useInstagramGraph: true,
          });
          return;
        }

        return this._instagramMessagingService.sendStoryReply({
          organizationId: integration.organizationId,
          profileId: integration.profileId || null,
          igBusinessAccountId: integration.internalId,
          recipientIgsid: pb.igSenderId,
          message,
          button,
          integrationName: integration.name || undefined,
        });
      }
    );
  }

  /**
   * Quando o usuario clicou no botao postback mas a Meta confirmou que
   * ele nao segue a conta. Dois modos:
   *   exhausted=false: incrementa a tentativa, cria um NOVO PendingPostback
   *     (kind='already_followed') com botao "Ja segui!" e envia o gate DM.
   *   exhausted=true: envia mensagem final de desistencia sem botao e
   *     abandona o pending atual.
   */
  @ActivityMethod()
  async sendAlreadyFollowedGate(
    pendingPostbackId: string,
    opts: { exhausted: boolean }
  ) {
    const pb = await this._flowsService.getPendingPostback(pendingPostbackId);
    if (!pb) throw new Error(`PendingPostback ${pendingPostbackId} not found`);

    return this._deliveries.sendOnce(
      JSON.stringify([pb.integrationId, pb.id, 'follow-gate']),
      async () => {
        await this.requireActiveFlow(pb.flowId, true);
        const integration = await this._integrationService.getIntegrationById(
          pb.organizationId,
          pb.integrationId
        );
        if (!integration) {
          throw new Error(`Integration ${pb.integrationId} not found`);
        }
        this.decryptToken(integration);

        const isStandalone =
          integration.providerIdentifier === 'instagram-standalone';

        if (opts.exhausted) {
          // Apologetic message, no button. Avoids locking the user in a button
          // loop when they'll never follow.
          const exhaustedMessage = await this.automationMessage(
            pb.flowId,
            'aiFollowGateEnabled',
            pb.snapshotExhaustedMessage?.trim() || GATE_EXHAUSTED_MESSAGE
          );
          await this.requireActiveFlow(pb.flowId, true);
          if (isStandalone) {
            return this._instagramMessagingService.sendDmWithToken({
              token: integration.token,
              recipientIgsid: pb.igSenderId,
              message: exhaustedMessage,
              useInstagramGraph: true,
            });
          } else {
            return this._instagramMessagingService.sendStoryReply({
              organizationId: integration.organizationId,
              profileId: integration.profileId || null,
              igBusinessAccountId: integration.internalId,
              recipientIgsid: pb.igSenderId,
              message: exhaustedMessage,
              integrationName: integration.name || undefined,
            });
          }
          return;
        }

        // Create a new pending (kind='already_followed') carrying forward the
        // same snapshots so a future click resolves to the same final DM.
        const newPending = await this._flowsService.createPendingPostback({
          flowId: pb.flowId,
          originExecutionId: pb.originExecutionId,
          integrationId: pb.integrationId,
          organizationId: pb.organizationId,
          igSenderId: pb.igSenderId,
          igCommenterName: pb.igCommenterName || undefined,
          igMediaId: pb.igMediaId || undefined,
          igCommentId: pb.igCommentId || undefined,
          kind: 'already_followed',
          attemptCount: pb.attemptCount + 1,
          maxAttempts: pb.maxAttempts,
          snapshotFinalDm: pb.snapshotFinalDm || undefined,
          snapshotFinalBtnText: pb.snapshotFinalBtnText || undefined,
          snapshotFinalBtnUrl: pb.snapshotFinalBtnUrl || undefined,
          snapshotGateDm: pb.snapshotGateDm || undefined,
          snapshotAlreadyBtnText: pb.snapshotAlreadyBtnText || undefined,
          snapshotExhaustedMessage: pb.snapshotExhaustedMessage || undefined,
          openingDmMessage: pb.openingDmMessage || undefined,
          openingDmButtonText: pb.openingDmButtonText || undefined,
        });

        // Consume the current pending — it has served its purpose (this click)
        // and the new pending carries the next attempt.
        await this._flowsService.consumePendingPostback(pb.id);

        const gateMessage = await this.automationMessage(
          pb.flowId,
          'aiFollowGateEnabled',
          pb.snapshotGateDm?.trim() || GATE_FALLBACK_MESSAGE
        );
        await this.requireActiveFlow(pb.flowId, true);
        const button: InstagramDmButton = {
          kind: 'postback',
          title: pb.snapshotAlreadyBtnText?.trim() || 'Ja segui!',
          payload: newPending.payload,
        };

        if (isStandalone) {
          return this._instagramMessagingService.sendDmWithToken({
            token: integration.token,
            recipientIgsid: pb.igSenderId,
            message: gateMessage,
            button,
            useInstagramGraph: true,
          });
          return;
        }

        return this._instagramMessagingService.sendStoryReply({
          organizationId: integration.organizationId,
          profileId: integration.profileId || null,
          igBusinessAccountId: integration.internalId,
          recipientIgsid: pb.igSenderId,
          message: gateMessage,
          button,
          integrationName: integration.name || undefined,
        });
      }
    );
  }

  // Enriquece metadata de um UnmatchedComment (thumbnail, legenda, badge "Anuncio").
  // Service ja trata try/catch interno — activity nunca propaga erro fatal.
  @ActivityMethod()
  async enrichUnmatchedComment(unmatchedCommentId: string) {
    this._logger.log(
      `enrichUnmatchedComment: iniciando id=${unmatchedCommentId}`
    );
    await this._unmatchedCommentService.enrich(unmatchedCommentId);
  }

  private async automationMessage(
    flowId: string,
    setting: 'aiReplyEnabled' | 'aiDmEnabled' | 'aiFollowGateEnabled',
    original: string
  ) {
    if (!this._aiText) return original;
    const flow = await this._flowsService.getFlowById(flowId);
    if (!flow || flow.status !== 'ACTIVE' || flow.deletedAt) return original;
    const trigger = flow.nodes.find((node) => node.type === 'TRIGGER');
    let config: Record<string, unknown>;
    try {
      config = JSON.parse(trigger?.data || '{}');
    } catch {
      return original;
    }
    if (config[setting] !== true) return original;
    return this._aiText.varyAutomationMessage(
      flow.organizationId,
      original,
      flow.profileId || undefined
    );
  }

  private async requireActiveFlow(flowId: string, privateMessage = false) {
    const flow = await this._flowsService.getFlowById(flowId);
    if (!flow || flow.status !== 'ACTIVE' || flow.deletedAt)
      throw new Error('Automation paused or unavailable');
    if (
      privateMessage &&
      flow.nodes.some((node) => {
        if (node.type !== 'TRIGGER') return false;
        try {
          return JSON.parse(node.data || '{}').enableDm === false;
        } catch {
          return false;
        }
      })
    ) {
      throw new Error('Private messages disabled for this automation');
    }
  }
}
