import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { requestId } from '../middleware/request-id.js';
import { errorHandler } from '../middleware/error-handler.js';

const transcribeLocally = vi.fn();
const speakLocally = vi.fn();
vi.mock('../services/voice/providers/local-provider.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/voice/providers/local-provider.js')>()),
  transcribeLocally: (...args: unknown[]) => transcribeLocally(...args),
  speakLocally: (...args: unknown[]) => speakLocally(...args),
}));
const gradium = { check: vi.fn(), stream: vi.fn() };
vi.mock('../services/voice/gradium-tts.js', () => ({
  GRADIUM_MAX_CHARS: 1500,
  gradiumSpeech: gradium,
}));

const { voiceRoutes } = await import('./voice.js');

function createApp(authenticated = true) {
  const app = new Hono();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('userId', 'default');
    if (authenticated) c.set('sessionAuthenticated', true);
    await next();
  });
  app.route('/voice', voiceRoutes);
  app.onError(errorHandler);
  return app;
}

const post = (path: string, body: unknown, app = createApp()) => {
  const text = JSON.stringify(body);
  return app.request(`/voice/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': String(text.length) },
    body: text,
  });
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe('POST /voice/listen', () => {
  it('turns speech into text on this PC', async () => {
    transcribeLocally.mockResolvedValue('what is due today');
    const res = await post('listen', { audio: 'AAAA' });
    expect((await res.json()).data).toEqual({ text: 'what is due today' });
    expect(transcribeLocally.mock.calls[0]!.slice(0, 2)).toEqual(['AAAA', 16000]);
  });

  it('refuses a missing clip, one that is too long, and a signed-out caller', async () => {
    expect((await post('listen', {})).status).toBe(400);
    expect((await post('listen', { audio: 'A'.repeat(4_000_000) })).status).toBe(413);
    expect((await post('listen', { audio: 'AAAA' }, createApp(false))).status).toBe(401);
    expect(transcribeLocally).not.toHaveBeenCalled();
  });

  it('says why local speech recognition failed', async () => {
    transcribeLocally.mockRejectedValue(new Error('The Whisper model is missing'));
    const res = await post('listen', { audio: 'AAAA' });
    expect(res.status).toBe(503);
    expect((await res.json()).error.message).toContain('Whisper model is missing');
  });
});

describe('POST /voice/speak', () => {
  it('returns playable audio from Windows speech, without emoji', async () => {
    speakLocally.mockResolvedValue(Buffer.alloc(8, 1));
    const res = await post('speak', { text: 'Done 😀' });
    const audio = Buffer.from(await res.arrayBuffer());
    expect(res.headers.get('content-type')).toBe('audio/wav');
    expect(audio.toString('latin1', 0, 4)).toBe('RIFF');
    expect(audio.readUInt32LE(24)).toBe(24000);
    expect(audio.readUInt32LE(40)).toBe(8);
    expect(audio).toHaveLength(52);
    expect(speakLocally.mock.calls[0]![0]).toBe('Done');
    expect(gradium.stream).not.toHaveBeenCalled();
  });

  it('sends text to the cloud voice only when the user chose it, and never falls back', async () => {
    gradium.stream.mockImplementation(async (_text, _signal, onPcm) => onPcm(Buffer.alloc(4)));
    expect((await post('speak', { text: 'Hi', output: 'local-gradium' })).status).toBe(200);

    gradium.stream.mockRejectedValue(new Error('No Gradium key'));
    const res = await post('speak', { text: 'Hi', output: 'local-gradium' });
    expect(res.status).toBe(503);
    expect(speakLocally).not.toHaveBeenCalled();
  });

  it('stops the earlier reply when a newer one arrives', async () => {
    let first: AbortSignal | undefined;
    speakLocally.mockImplementationOnce(
      (_text: string, signal: AbortSignal) =>
        new Promise((_resolve, reject) => {
          first = signal;
          signal.addEventListener('abort', () => reject(new Error('stopped')));
        })
    );
    speakLocally.mockResolvedValueOnce(Buffer.alloc(2));
    const older = post('speak', { text: 'one' });
    await vi.waitFor(() => expect(first).toBeDefined());
    expect((await post('speak', { text: 'two' })).status).toBe(200);
    expect(first!.aborted).toBe(true);
    expect((await older).status).toBe(503);
  });

  it('refuses empty and very long text, and a signed-out caller', async () => {
    expect((await post('speak', { text: '😀' })).status).toBe(400);
    expect((await post('speak', { text: 'a'.repeat(1501) })).status).toBe(400);
    expect((await post('speak', { text: 'Hi' }, createApp(false))).status).toBe(401);
  });
});

describe('POST /voice/site', () => {
  it('recognises a site to open and leaves everything else to LEO', async () => {
    const site = async (text: string) => (await (await post('site', { text })).json()).data.site;
    expect(await site('Open YouTube.')).toEqual({
      url: 'https://www.youtube.com',
      say: 'Opening YouTube.',
    });
    expect(await site('open my tasks')).toBeNull();
  });
});
