import { Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';
import { NeuralTalkPublication, NeuralTalkPublishService } from '@gitroom/nestjs-libraries/integrations/neuraltalk.publish.service';

@Activity()
@Injectable()
export class MaliNeuralTalkActivity {
  constructor(private readonly service: NeuralTalkPublishService) {}

  @ActivityMethod()
  deliverMaliNeuralTalk(scope: NeuralTalkPublication) {
    return this.service.deliver(scope);
  }

  @ActivityMethod()
  finishMaliNeuralTalkUnconfirmed(scope: NeuralTalkPublication) {
    return this.service.finishUnconfirmed(scope);
  }
}
