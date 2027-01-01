import { BadRequestException, PipeTransform } from '@nestjs/common';
import { z } from 'zod';

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,90}$/);
const text = (n = 2000) =>
  z
    .string()
    .trim()
    .max(n)
    .refine((s) => !s.includes('\0'));
const required = (n = 2000) => text(n).refine((v) => !!v);
const email = z.email().max(254).toLowerCase();
const code = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{16,90}$/);
const exp = z.number().int().min(1).max(365);
export function validateStudio(schema: z.ZodType): PipeTransform {
  return {
    transform(body: unknown) {
      const result = schema.safeParse(body);
      if (!result.success)
        throw new BadRequestException(
          'Revise os dados informados. Campo inválido ou ausente: ' +
            (result.error.issues[0]?.path.join('.') || 'formulário'),
        );
      return result.data;
    },
  };
}
export const linkInput = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('issue'),
    version: z.string().regex(/^[0-9a-f]{64}$/),
    postId: id,
    days: exp,
    comment: z.boolean(),
    approve: z.boolean(),
  }),
  z.strictObject({ action: z.literal('revoke'), linkId: z.uuid(), postId: id }),
]);
export type LinkInput = z.infer<typeof linkInput>;

const enter = { id: z.uuid(), code };
export const clientInput = z
  .discriminatedUnion('action', [
    z.strictObject({ ...enter, action: z.literal('open') }),
    z.strictObject({
      ...enter,
      action: z.literal('media'),
      index: z.number().int().min(0).max(19),
    }),
    z.strictObject({
      ...enter,
      action: z.literal('accept'),
      name: required(75),
    }),
    z.strictObject({
      ...enter,
      action: z.literal('respond'),
      name: required(80),
      email,
      kind: z.enum(['COMMENT', 'APPROVAL', 'CHANGE_REQUEST']),
      note: text(),
      confirmSchedule: z.boolean().optional(),
      mediaIndex: z.number().int().min(0).max(19).optional(),
      position: z.number().int().min(0).max(43200).optional(),
      sequence: z.number().int().nonnegative().optional(),
    }),
  ])
  .refine((b) => b.action !== 'respond' || b.kind === 'APPROVAL' || !!b.note);
export type ClientInput = z.infer<typeof clientInput>;

export const brandInput = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('review-policy'), profileId: id, revision: z.uuid().nullable(),
    rule: z.enum(['MANUAL','MANAGER','OWNER','CLIENT','FLEX']),
    reviewerId: id.nullable(), finalId: id.nullable(),
    additionalReviewerIds: z.array(id).max(49).optional(),
    additionalFinalIds: z.array(id).max(49).optional(),
    clientFirst: z.boolean().optional(),
  }),
  z.strictObject({ action: z.literal('preview-page'), profileId: id, url: required(2048) }),
  z.strictObject({
    action: z.literal('analyze-brand'), profileId: id,
    documents: z.array(z.uuid()).max(6),
    sources: z.array(z.strictObject({ name: required(160), content: required(16000) })).max(6),
    posts: z.boolean(),
  }),
  z.strictObject({
    action: z.literal('add'),
    filename: required(160),
    content: required(300000),
  }),
  z.strictObject({ action: z.literal('search'), query: required(300) }),
  z.strictObject({ action: z.literal('remove'), id: z.uuid() }),
  z.strictObject({ action: z.literal('clear') }),
]);
export type BrandInput = z.infer<typeof brandInput>;

export const aiKinds = ['TEXT', 'IMAGE', 'VIDEO', 'WEB_SEARCH'] as const;
export const credentialsInput = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('save'),
    kind: z.enum([...aiKinds, 'META', 'ZERNIO']),
    provider: required(80),
    model: text(100).optional(),
    fallback: text(100).optional(),
    secret: z
      .string()
      .trim()
      .regex(/^teste-[A-Za-z0-9_-]{6,100}$/)
      .optional(),
  }),
  z.strictObject({
    action: z.enum(['remove', 'test', 'models']),
    kind: z.enum([...aiKinds, 'META', 'ZERNIO']),
    provider: required(80),
  }),
]);
export type CredentialsInput = z.infer<typeof credentialsInput>;
export const controlInput = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('invite'),
    email,
    role: z.enum(['MANAGER', 'EDITOR', 'VIEWER']),
    days: exp,
  }),
  z.strictObject({ action: z.literal('revoke'), id: z.uuid() }),
  z.strictObject({
    action: z.literal('rotate'),
    confirmation: z.literal('RENOVAR'),
  }),
  z.strictObject({ action: z.literal('check-key'), key: required(300) }),
  z.strictObject({ action: z.enum(['connect', 'request']), account: id }),
  z.strictObject({ action: z.literal('move'), id, target: id }),
  z.strictObject({
    action: z.literal('inspect-account'),
    id,
    allowCost: z.literal(true).optional(),
  }),
  z.strictObject({ action: z.enum(['disconnect', 'restore']), id }),
]);
export type ControlInput = z.infer<typeof controlInput>;
export const socialInput = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('import'),
    channel: id,
    history: z.boolean().optional(),
  }),
  z.strictObject({ action: z.literal('sync'), postId: id }),
  z.strictObject({
    action: z.enum(['suggest', 'reply', 'ignore']),
    id,
    message: text(2200),
  }),
  z.strictObject({
    action: z.literal('auto'),
    enabled: z.boolean(),
    template: text(1200),
  }),
  z.strictObject({
    action: z.literal('delete'),
    postId: id,
    confirmation: z.literal('REMOVER'),
    destination: z.enum(['local', 'social']),
  }),
  z.strictObject({ action: z.literal('backfill'), channel: id }),
  z.strictObject({ action: z.literal('ack'), id }),
]);
export type SocialInput = z.infer<typeof socialInput>;
export const reportInput = z
  .strictObject({
    from: z.iso.date(),
    to: z.iso.date(),
    channel: id.optional(),
    format: z.enum(['post', 'reel', 'story', 'carousel']).optional(),
    q: text(180).optional(),
  })
  .refine((obj) => obj.from <= obj.to);
export type ReportInput = z.infer<typeof reportInput>;
export const ruleAction = z.strictObject({
  action: z.enum(['run', 'toggle', 'reset', 'remove']),
  id: z.uuid(),
});
export type RuleInput = z.infer<typeof ruleAction>;
