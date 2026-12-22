import {
  Injectable,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import {
  BrandScope,
  brand,
  posts,
  StudioRepository,
} from './studio.repository';
import { StatusEventRepository } from '../status/status-event.repository';
import { FlowsRepository } from '../flows/flows.repository';
@Injectable()
export class StudioStatusService {
  constructor(
    private store: StudioRepository,
    private events: StatusEventRepository,
    private flows: FlowsRepository,
  ) {}
  async read(s: BrandScope, cursor?: string) {
    const since = new Date(Date.now() - 30 * 86400000);
    const [all, failures, flows, log, stories] = await Promise.all([
      this.store.listChannels(s),
      this.store.read.post.findMany({
        where: { ...posts(s), state: 'ERROR', updatedAt: { gte: since } },
        orderBy: { updatedAt: 'desc' },
        take: 50,
        select: {
          id: true,
          updatedAt: true,
          integration: { select: { name: true } },
        },
      }),
      this.flows.getFailedExecutions(s.organizationId, s.profileId, 50),
      this.events.list({ ...brand(s), cursorId: cursor, limit: 40 }),
      this.store.read.post.groupBy({
        by: ['state'],
        where: { ...posts(s), publishDate: { gte: since } },
        _count: { _all: true },
      }),
    ]);
    const problems = [
      ...all
        .filter((c) => c.disabled || c.refreshNeeded || c.postsSyncLastError)
        .map((c) => ({
          name: c.customName || c.name,
          id: c.id,
          reason: c.disabled
            ? 'Conexão pausada'
            : c.refreshNeeded
              ? 'Autorização pendente'
              : 'Importação interrompida',
          section: 'canais',
        })),
      ...failures.map((p) => ({
        name: p.integration.name,
        id: p.id,
        reason: 'Falha em uma publicação',
        section: 'agenda',
      })),
      ...flows.map((f) => ({
        name: 'Automação',
        id: f.id,
        reason: 'Falha na execução da regra',
        section: 'automacoes',
      })),
    ];
    return {
      problems,
      history: log
        .slice(0, 40)
        .map(
          ({
            id,
            createdAt,
            type,
            severity,
            message,
            channelName,
            resolvedAt,
          }) => ({
            id,
            createdAt,
            type,
            severity,
            channelName,
            resolvedAt,
            message: message?.slice(0, 250),
          }),
        ),
      cursor: log.length > 40 ? log[39].id : null,
      health: {
        total: all.length,
        active: all.filter(
          (c) => !c.disabled && !c.refreshNeeded && !c.postsSyncLastError,
        ).length,
        measuredAt: new Date(),
        posts: stories.map((r) => ({ state: r.state, count: r._count._all })),
      },
    };
  }
  async ack(s: BrandScope, id: string) {
    const row = await this.store.read.statusEvent.findFirst({
      where: { id, ...brand(s), resolvedAt: null },
    });
    if (!row) throw new NotFoundException('Incidente indisponível.');
    if (row.type === 'CHANNEL_DISCONNECT' && row.integrationId) {
      const channel = await this.store.channel(s, row.integrationId);
      if (channel.disabled || channel.refreshNeeded)
        throw new BadRequestException('Reconecte o canal antes de concluir.');
    }
    const done = await this.store.read.statusEvent.updateMany({
      where: { ...brand(s), id, resolvedAt: null },
      data: { resolvedAt: new Date() },
    });
    return { count: done.count };
  }
}
