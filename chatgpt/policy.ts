// Adapted from Take-Up; see modules/daily-planner-chatgpt/LICENSE.
import { ChatGPTError } from './oauth';
import type { Model } from './api';

export const chatGPTInference = {
  model: 'gpt-6-luna',
  reasoningEffort: 'low',
} as const;

export function inferenceModel(models: Model[]) {
  const model = models.find((value) => value.slug === chatGPTInference.model);
  if (!model) {
    throw new ChatGPTError(
      'GPT-6 Luna is unavailable for this ChatGPT account. Check plan access and refresh available models. No other model was used.',
    );
  }
  return model;
}
