import { Context } from '@temporalio/activity';
import type { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';

// Only a running publication or refresh workflow can follow a channel across
// organizations. The old organization is part of its immutable Temporal input.
// Recurrences keep that input and add a ten-character suffix to the root ID.
export async function transferredChannel(
  service: IntegrationService,
  sourceOrganizationId: string,
  integrationId?: string,
  postId?: string
) {
  let info;
  try {
    info = Context.current().info;
  } catch {
    // Calls outside Temporal keep their original organization scope.
    return null;
  }

  const workflowId = info.workflowExecution.workflowId;
  if (
    info.workflowType === 'refreshTokenWorkflow' &&
    integrationId &&
    !postId &&
    workflowId === `refresh_${integrationId}`
  ) {
    return service.resolveTransferredChannel(
      sourceOrganizationId,
      integrationId
    );
  }
  if (!/^postWorkflowV1\d{2}$/.test(info.workflowType)) return null;
  const root = /^post_([a-zA-Z0-9-]+)(?:_[a-zA-Z0-9]{10})?$/.exec(workflowId);
  if (!root || (postId && postId !== root[1])) return null;

  return service.resolveTransferredChannel(
    sourceOrganizationId,
    integrationId,
    root[1]
  );
}

export async function workflowChannel(
  service: IntegrationService,
  orgId: string,
  integrationId: string
) {
  const moved = await transferredChannel(service, orgId, integrationId);
  if (moved?.inactive) return null;
  const scope = moved?.organizationId ?? orgId;
  const channel = await service.getIntegrationById(scope, integrationId);
  if (channel) return channel;

  // A commit between the two queries must not end a sleeping refresh chain.
  // Retry only the scoped read, never the refresh or publication itself.
  const latest = await transferredChannel(service, orgId, integrationId);
  const next = latest?.organizationId ?? orgId;
  if (latest?.inactive || scope === next) return null;
  return service.getIntegrationById(next, integrationId);
}
