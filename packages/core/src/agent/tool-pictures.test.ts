import { describe, expect, it } from 'vitest';
import type { ImageContent, Message } from './types.js';
import { modelSeesPictures, toolPicture, withToolPicture } from './tool-pictures.js';

const picture = (data: string): ImageContent => ({ type: 'image', data, mediaType: 'image/jpeg' });
const result = (id: string, data?: string): Message => ({
  role: 'tool',
  content: '',
  toolResults: [{ toolCallId: id, content: 'ok', ...(data && { picture: picture(data) }) }],
});
const start: Message = { role: 'user', content: 'go' };

describe('withToolPicture', () => {
  it('sends only the newest picture, right after the result it came with', () => {
    const messages = [start, result('1', 'old'), result('2', 'new'), result('3')];
    const sent = withToolPicture(messages, () => true);
    expect(sent.map((m) => m.role)).toEqual(['user', 'tool', 'tool', 'user', 'tool']);
    expect(sent[3]!.content).toContainEqual(picture('new'));
    expect(JSON.stringify(sent.filter((m) => m.role === 'user'))).not.toContain('old');
  });

  it('changes nothing without a picture and tells a text-only model to say so', () => {
    const messages = [start, result('1')];
    expect(withToolPicture(messages, () => true)).toBe(messages);
    const sent = withToolPicture([start, result('1', 'x')], () => false);
    expect(sent[2]!.content).toContain('only reads text');
  });
});

it('takes a picture from metadata only when it is one, and trusts unknown models to see', () => {
  expect(toolPicture({ picture: picture('x') })).toEqual(picture('x'));
  expect(toolPicture({ picture: 'x' })).toBeUndefined();
  expect(toolPicture()).toBeUndefined();
  expect(modelSeesPictures('no-such-provider', 'x')).toBe(true);
});
