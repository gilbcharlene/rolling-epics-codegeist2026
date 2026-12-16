import { readFileSync } from 'node:fs';
import Anthropic from '@anthropic-ai/sdk';
import { AnthropicGoogleCloud } from '@anthropic-ai/google-cloud-sdk';
import { AnthropicVertex } from '@anthropic-ai/vertex-sdk';
import { evaluateSnapshot, snapshotSchema } from '../src/core/evalcase';
import type { Prompt } from '../src/core/prompt';

export const evalModel = 'claude-haiku-5-5';

type CreateMessage = (params: Anthropic.MessageCreateParamsNonStreaming) => Promise<Anthropic.Message>;

const clientFromEnv = (): CreateMessage => {
  const workspace = process.env['ANTHROPIC_GOOGLE_CLOUD_WORKSPACE_ID'];
  if (workspace !== undefined && workspace !== '') {
    const client = new AnthropicGoogleCloud();
    return (params) => client.messages.create(params);
  }
  const project = process.env['ANTHROPIC_VERTEX_PROJECT_ID'];
  if (project === undefined || project === '') {
    const client = new Anthropic();
    return (params) => client.messages.create(params);
  }
  const client = new AnthropicVertex({ projectId: project, region: process.env['CLOUD_ML_REGION'] ?? 'global' });
  return (params) => client.messages.create(params);
};

const callClaude = async (create: CreateMessage, prompt: Prompt): Promise<string> => {
  const response = await create({
    model: evalModel,
    max_tokens: 4000,
    system: prompt.system,
    messages: [{ role: 'user', content: prompt.user }],
  });
  return response.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
};

const main = async (): Promise<void> => {
  const snapshot = snapshotSchema.parse(JSON.parse(readFileSync(0, 'utf8')));
  const mock = process.env['EVAL_MOCK_REPLY'];
  const complete =
    mock === undefined
      ? (prompt: Prompt) => callClaude(clientFromEnv(), prompt)
      : () => Promise.resolve(mock);
  process.stdout.write(`${JSON.stringify(await evaluateSnapshot(snapshot, evalModel, complete))}\n`);
};

if (process.argv[1]?.endsWith('target.ts') === true) {
  await main();
}
