import { proxyActivities, sleep } from '@temporalio/workflow';
import type { NeuralTalkPublication } from '@gitroom/nestjs-libraries/integrations/neuraltalk.publish.service';
import type { MaliNeuralTalkActivity } from '../activities/mali-neuraltalk.activity';

const activities = proxyActivities<MaliNeuralTalkActivity>({
  startToCloseTimeout: '2 hours',
  retry: { maximumAttempts: 2 },
});

export async function maliNeuralTalkPublishWorkflowV1(scope: NeuralTalkPublication, publishAt: number) {
  const delay = publishAt - Date.now();
  if (delay > 0) await sleep(delay);
  for (let attempt = 0; attempt < 10; attempt++) {
    if ((await activities.deliverMaliNeuralTalk(scope)) === 'done') return;
    await sleep('30 seconds');
  }
  await activities.finishMaliNeuralTalkUnconfirmed(scope);
}
