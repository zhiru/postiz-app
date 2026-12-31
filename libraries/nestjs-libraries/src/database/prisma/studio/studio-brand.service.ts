import {
  Injectable,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { BrandInput } from '../../../dtos/studio/studio.dto';
import { ProfileService } from '../profiles/profile.service';
import { UpdateProfilePersonaDto } from '../../../dtos/settings/update.profile-persona.dto';
import { KnowledgeRepository } from '../knowledge/knowledge.repository';
import { renderPersonaPrompt } from '../../../chat/helpers/persona.prompt';
import { analyzeBrand, previewPage } from './brand-analysis';
import { readPolicy, setPolicy } from '../posts/brand-review';
import { ActorScope, BrandScope, StudioRepository } from './studio.repository';

export const normalize = (s: string) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export function extractPassages(s: string) {
  const words = s.replace(/\s+/g, ' ').trim();
  const chunks: string[] = [];
  for (let i = 0; i < words.length;) {
    const end = Math.min(i + 700, words.length);
    const sep = words.lastIndexOf(' ', end);
    const stop = end === words.length || sep < i + 480 ? end : sep;
    chunks.push(words.slice(i, stop).trim());
    if (stop === words.length) break;
    i = stop - 70;
  }
  return chunks;
}
export function rankedPassages(
  query: string,
  docs: { filename: string; localText: string | null }[],
  limit = 5,
) {
  const keys = [...new Set(normalize(query).match(/[\p{L}\d]{3,}/gu) || [])];
  return docs
    .flatMap((doc) =>
      extractPassages(doc.localText || '').map((text, i) => {
        const content = normalize(text);
        const score =
          keys.filter((key) => content.includes(key)).length +
          (content.includes(normalize(query)) ? 3 : 0);
        return { filename: doc.filename, number: i + 1, text, score };
      }),
    )
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
@Injectable()
export class StudioBrandService {
  constructor(
    private profiles: ProfileService,
    private docs: KnowledgeRepository,
    private store: StudioRepository,
  ) {}
  async read(s: ActorScope) {
    const [persona, documents] = await Promise.all([
      this.profiles.getPersona(s.organizationId, s.profileId),
      this.docs.listByProfile(s.profileId),
    ]);
    return {
      persona,
      approval: await readPolicy(this.store, s),
      driveClientId: process.env.PILOT_GOOGLE_CLIENT_ID || null,
      documents: documents.map(
        ({
          id,
          filename,
          mimeType,
          sizeBytes,
          createdAt,
          status,
          chunkCount,
        }) => ({
          id,
          filename,
          mimeType,
          sizeBytes,
          createdAt,
          status,
          chunkCount,
        }),
      ),
    };
  }
  async save(s: BrandScope, b: UpdateProfilePersonaDto) {
    await this.profiles.upsertPersona(s.organizationId, s.profileId, b);
    return { saved: true };
  }
  async run(s: ActorScope, b: BrandInput) {
    if (b.action === 'review-policy') return setPolicy(this.store, s, b);
    if (b.action === 'analyze-brand' || b.action === 'preview-page') {
      if (b.profileId !== s.profileId) throw new NotFoundException('Perfil indisponível.');
      await this.store.liveBrand(s);
      return b.action === 'preview-page'
        ? previewPage(b.url)
        : analyzeBrand(this.store, s, b);
    }
    if (b.action === 'clear') {
      await this.profiles.deletePersona(s.organizationId, s.profileId);
      return { removed: true };
    }
    if (b.action === 'remove') {
      const r = await this.store.read.profileKnowledgeDocument.deleteMany({
        where: { id: b.id, profileId: s.profileId },
      });
      if (!r.count) throw new NotFoundException('Documento indisponível.');
      return { removed: true };
    }
    if (b.action === 'search') {
      const [persona, documents] = await Promise.all([
        this.profiles.getPersona(s.organizationId, s.profileId),
        this.docs.listByProfile(s.profileId),
      ]);
      const matches = rankedPassages(
        b.query,
        documents.filter((d) => d.status === 'READY'),
      );
      return { matches, context: renderPersonaPrompt(persona), query: b.query };
    }
    const ext = b.filename.split('.').pop()?.toLowerCase() || '';
    const types: Record<string, string> = {
      pdf: 'application/pdf',
      md: 'text/markdown',
      txt: 'text/plain',
      csv: 'text/csv',
    };
    if (!Object.hasOwn(types, ext) || /[/\\\x00-\x1f]/.test(b.filename))
      throw new BadRequestException(
        'Use um arquivo PDF de texto, TXT, CSV ou Markdown.',
      );
    const chunks = extractPassages(b.content);
    if (!chunks.length) throw new BadRequestException('Documento sem texto.');
    return this.store.atomic(async (tx) => {
      const prior = await tx.profileKnowledgeDocument.findMany({
        where: { profileId: s.profileId },
        select: { filename: true, sizeBytes: true },
      });
      const sizeBytes = Buffer.byteLength(b.content);
      if (prior.some((d) => normalize(d.filename) === normalize(b.filename)))
        throw new BadRequestException('Já existe um documento com este nome.');
      if (
        prior.length >= 50 ||
        prior.reduce((n, x) => n + x.sizeBytes, sizeBytes) > 10485760
      )
        throw new BadRequestException(
          'Limite de 50 fontes e 10 MiB de texto por perfil.',
        );
      return tx.profileKnowledgeDocument.create({
        data: {
          profileId: s.profileId,
          filename: b.filename,
          mimeType: types[ext],
          localText: b.content,
          sizeBytes,
          chunkCount: chunks.length,
          status: 'READY',
        },
        select: { id: true, chunkCount: true },
      });
    });
  }
}
