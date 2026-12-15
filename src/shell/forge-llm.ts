import { chat } from '@forge/llm';
import type { Prompt } from '../core/prompt';
import type { LlmPort } from './ports';

export const weedingModel = 'claude-haiku-5-5';

type Content = string | readonly { readonly type: string; readonly text?: string }[];

const textOf = (content: Content): string =>
  typeof content === 'string' ? content : content.map((part) => part.text ?? '').join('');

export const forgeLlm: LlmPort = {
  complete: async (prompt: Prompt) => {
    const response = await chat({
      model: weedingModel,
      max_completion_tokens: 4000,
      messages: [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user },
      ],
    });
    return response.choices.map((choice) => textOf(choice.message.content)).join('');
  },
};
