import { liveChannels } from './channel.transport';
import { localAttachment } from './neuraltalk.attachment';
import { NeuralTalkDeliveryService } from './neuraltalk.delivery.service';
import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../database/prisma/prisma.service';
import { IntegrationService } from '../database/prisma/integrations/integration.service';
import { NeuralTalkConnectionService } from './neuraltalk.connection.service';
import { NeuralTalkDeliveryError, NeuralTalkProvider } from './social/neuraltalk.provider';
import { neuralTalkSimulationCredentials } from './neuraltalk.simulation';
import { NeuralTalkPublishDto } from '../dtos/integrations/neuraltalk-publish.dto';
import { TemporalService } from 'nestjs-temporal-core';
import { MediaContent } from './social/social.integrations.interface';

export type NeuralTalkPublication = { organizationId: string; profileId: string; postId: string };
export const neuralTalkWorkflow = 'maliNeuralTalkPublishWorkflowV1';

@Injectable()
export class NeuralTalkPublishService {
  constructor(
    private readonly db: PrismaService,
    private readonly integrations: IntegrationService,
    private readonly connections: NeuralTalkConnectionService,
    private readonly provider: NeuralTalkProvider,
    private readonly receipts: NeuralTalkDeliveryService,
    private readonly temporal: TemporalService
  ) {}

  private async channel(organizationId: string, profileId: string, id: string) {
    const channel = await this.integrations.getIntegrationById(organizationId, id);
    if (!channel || channel.profileId !== profileId || channel.providerIdentifier !== 'neuraltalk' ||
        channel.deletedAt || channel.disabled) throw new NotFoundException('NeuralTalk channel not found in this profile');
    return channel;
  }

  async setupSimulation(organizationId: string, profileId: string) {
    if (process.env.MALI_NEURALTALK_SIMULATION !== 'true') throw new NotFoundException();
    return this.connections.connect(organizationId, profileId, neuralTalkSimulationCredentials);
  }

  async destinations(organizationId: string, profileId: string, channelId: string, query: string, page: number) {
    const channel = await this.channel(organizationId, profileId, channelId);
    try { return await this.provider.destinations(channel.token, { query, page }); }
    catch { throw new BadRequestException('Could not list destinations for this NeuralTalk channel'); }
  }

  async history(organizationId: string, profileId: string) {
    return this.db.post.findMany({
      where: { organizationId, profileId, deletedAt: null,
        integration: { providerIdentifier: 'neuraltalk', profileId, organizationId } },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true, content: true, publishDate: true, state: true, error: true },
    });
  }

  media(organizationId: string, profileId: string, ids?: string[]) {
    return this.db.media.findMany({
      where: { organizationId, profileId, deletedAt: null, status: 'ready',
        type: { in: ['image', 'video'] }, ...(ids ? { id: { in: ids } } : {}) },
      select: { id: true, name: true, type: true, path: true },
      orderBy: { createdAt: 'desc' },
      take: 60,
    });
  }

  async enqueue(organizationId: string, profileId: string, channelId: string, dto: NeuralTalkPublishDto) {
    await this.channel(organizationId, profileId, channelId);
    const live = liveChannels();
    if (live && dto.confirmDelivery !== true)
      throw new BadRequestException('Confirme os destinatários e o envio real no NeuralTalk.');
    const ids = dto.mediaIds || [];
    const media = ids.length ? await this.media(organizationId, profileId, ids) : [];
    if (ids.length !== media.length || (!dto.content.trim() && !media.length)) {
      throw new BadRequestException('Provide a message or media from this profile');
    }
    if (live) {
      for (const file of media) {
        const url = new URL(file.path, process.env.FRONTEND_URL).href;
        await localAttachment(url, 50 * 1024 * 1024, true).catch(() => {
          throw new BadRequestException('Anexo indisponível ou maior que 50 MB.');
        });
      }
    }
    const date = dto.publishAt ? new Date(dto.publishAt) : undefined;
    if (live && date && !(date.getTime() > Date.now()))
      throw new BadRequestException('Escolha um horário futuro.');
    if (date && Math.abs(date.getTime() - Date.now()) > 365 * 86400_000) {
      throw new BadRequestException('Choose a date within one year');
    }
    const postId = dto.requestId;
    const settings = JSON.stringify({ targets: dto.targets, mediaIds: ids, publishAt: dto.publishAt ?? null, ...(live && { confirmDelivery: true }) });
    await this.db.post.createMany({
      data: {
        id: postId, organizationId, profileId, integrationId: channelId, state: 'QUEUE',
        group: postId, publishDate: date || new Date(), content: dto.content, settings,
      },
      skipDuplicates: true,
    });
    const existing = await this.db.post.findUniqueOrThrow({
      where: { id: postId },
      select: { organizationId: true, profileId: true, integrationId: true, publishDate: true,
        content: true, settings: true, deletedAt: true, state: true },
    });
    if (existing.organizationId !== organizationId || existing.profileId !== profileId || existing.integrationId !== channelId ||
        existing.content !== dto.content || existing.settings !== settings || existing.deletedAt) {
      throw new ConflictException('Request already used');
    }
    if (existing.state !== 'QUEUE') return { id: postId, state: existing.state };
    try {
      await this.temporal.client.getRawClient().workflow.start(neuralTalkWorkflow, {
        workflowId: 'mali-neuraltalk-' + postId,
        workflowIdReusePolicy: 'REJECT_DUPLICATE', taskQueue: 'main',
        args: [{ organizationId, profileId, postId }, existing.publishDate.getTime()],
      });
    } catch (error) {
      if ((error as Error).name !== 'WorkflowExecutionAlreadyStartedError') {
        throw new ServiceUnavailableException('Publication start is unconfirmed. Retry the same request.');
      }
    }
    return { id: postId, state: existing.state };
  }

  async deliver(scope: NeuralTalkPublication) {
    const { organizationId, profileId, postId } = scope;
    const where = { id: postId, organizationId, profileId, deletedAt: null, state: 'QUEUE' as const };
    const post = await this.db.post.findFirst({
      where: { ...where, profile: { deletedAt: null }, integration: { providerIdentifier: 'neuraltalk', organizationId, profileId } },
    });
    if (!post) return 'done' as const;
    let completed: { postId: string; releaseURL: string } | undefined;
    let errorCode: string | undefined;
    try {
      const channel = await this.channel(organizationId, profileId, post.integrationId);
      const settings = JSON.parse(post.settings || '{}');
      if (liveChannels() && settings.confirmDelivery !== true)
        throw new NeuralTalkDeliveryError('rejected');
      const valid = await this.provider.checkValidity([[]], settings);
      if (valid !== true) throw new NeuralTalkDeliveryError('rejected', valid);
      const deliveries = await this.receipts.accepted({ ...scope, integrationId: channel.id }, settings.targets);
      let pending: unknown = { deliveries };
      if (deliveries.length !== settings.targets.length) {
        const ids: string[] = settings.mediaIds || [];
        const files = ids.length ? await this.media(organizationId, profileId, ids) : [];
        if (files.length !== ids.length) throw new NotFoundException();
        const media: MediaContent[] = ids.map((id) => {
          const file = files.find((item) => item.id === id)!;
          const path = file.path.startsWith('/')
            ? new URL(file.path, process.env.FRONTEND_URL).href : file.path;
          return { path, type: file.type as MediaContent['type'] };
        });
        const [sent] = await this.provider.post(channel.internalId, channel.token,
          [{ id: postId, message: post.content, settings, media }], channel);
        pending = sent.pendingData;
      }
      const status = await this.provider.checkPostStatus(channel.token, pending, channel);
      if (status.status !== 'completed') return 'pending' as const;
      completed = status;
    } catch (error) {
      errorCode = error instanceof NeuralTalkDeliveryError && error.outcome === 'rejected' ||
        error instanceof NotFoundException ? 'neuraltalk_rejected' : 'neuraltalk_unconfirmed';
    }
    await this.db.post.updateMany({ where, data: completed ? {
      state: 'PUBLISHED', releaseId: completed.postId, releaseURL: completed.releaseURL, error: null,
    } : { state: 'ERROR', error: errorCode } });
    return 'done' as const;
  }

  async finishUnconfirmed({ organizationId, profileId, postId }: NeuralTalkPublication) {
    await this.db.post.updateMany({ where: {
      id: postId, organizationId, profileId, deletedAt: null, state: 'QUEUE',
      integration: { providerIdentifier: 'neuraltalk', organizationId, profileId },
    }, data: { state: 'ERROR', error: 'neuraltalk_unconfirmed' } });
  }
}
