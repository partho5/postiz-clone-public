// AI cost ledger (TCL-03): every call of the OpenAI tools is one row of area `other`, also a failed one.
const mockParse = jest.fn();
const mockCreate = jest.fn();
const mockGenerate = jest.fn();

jest.mock('openai', () => {
  class OpenAI {
    chat = { completions: { parse: mockParse, create: mockCreate } };
    images = { generate: mockGenerate };
  }
  return { __esModule: true, default: OpenAI };
});

import { OpenaiService } from '@gitroom/nestjs-libraries/openai/openai.service';

describe('AI cost ledger (TCL-03): the OpenAI tools', () => {
  beforeEach(() => {
    mockParse.mockReset();
    mockCreate.mockReset();
    mockGenerate.mockReset();
  });

  it('records one row per call with the reported tokens', async () => {
    const aiCost = { record: jest.fn().mockResolvedValue(undefined) };
    mockParse.mockResolvedValue({
      model: 'gpt-4.1-2025-04-14',
      usage: { prompt_tokens: 300, completion_tokens: 40 },
      choices: [{ message: { parsed: { prompt: 'A picture' }, content: '{}' } }],
    });
    const service = new OpenaiService(aiCost as any);

    await service.generatePromptForPicture('a cat');

    expect(aiCost.record).toHaveBeenCalledTimes(1);
    const [area, step, calls] = aiCost.record.mock.calls[0];
    expect(area).toBe('other');
    expect(step).toBe('picture_prompt');
    expect(calls[0]).toMatchObject({
      model: 'gpt-4.1-2025-04-14',
      input_tokens: 300,
      output_tokens: 40,
      estimated: false,
      ok: true,
    });
  });

  it('records an estimated failed row and lets the error through', async () => {
    const aiCost = { record: jest.fn().mockResolvedValue(undefined) };
    mockGenerate.mockRejectedValue(new Error('down'));
    const service = new OpenaiService(aiCost as any);

    await expect(service.generateImage('a cat')).rejects.toThrow('down');

    const [area, step, calls] = aiCost.record.mock.calls[0];
    expect([area, step]).toEqual(['other', 'image']);
    expect(calls[0]).toMatchObject({ model: 'chatgpt-image-latest', ok: false, estimated: true, images: 1 });
  });

  it('works with no ledger at all', async () => {
    mockParse.mockResolvedValue({ choices: [{ message: { parsed: { prompt: 'x' } } }] });
    await expect(new OpenaiService().generatePromptForPicture('a cat')).resolves.toBe('x');
  });
});
