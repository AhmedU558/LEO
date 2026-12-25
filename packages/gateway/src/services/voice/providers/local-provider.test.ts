import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VoiceAudioDeltaEvent, VoiceMessage, VoiceProviderEvents } from '@ownpilot/core/voice';

const execFileMock = vi.fn();
vi.mock('node:child_process', () => ({ execFile: (...args: unknown[]) => execFileMock(...args) }));
const checkRemoteProvider = vi.fn(async (_provider: string) => {});
const remoteReply = vi.fn(async (..._args: unknown[]) => 'Hello from the cloud.');
vi.mock('../remote-replies.js', () => ({
  checkRemoteProvider: (provider: string) => checkRemoteProvider(provider),
  remoteReply: (...args: unknown[]) => remoteReply(...args),
}));

const { LocalVoiceProvider, defaultLocalModel, forSpeech, listOllamaModels } =
  await import('./local-provider.js');
type Synth = NonNullable<ConstructorParameters<typeof LocalVoiceProvider>[1]>;

const WINDOWS_PCM = Buffer.alloc(8, 1).toString('base64');

/** Whisper hears "hello leo"; Windows speech returns 8 bytes of PCM. */
function fakeProcesses() {
  execFileMock.mockImplementation(
    (cmd: string, _args: string[], _opts: unknown, cb: (e: Error | null, out: string) => void) => {
      let input = '';
      const stdin = {
        on: () => stdin,
        end: (text: string) => {
          input = text;
          const out = cmd === 'python' ? (input ? 'hello leo' : 'ready') : input ? WINDOWS_PCM : '';
          queueMicrotask(() => cb(null, out));
        },
      };
      return { stdin };
    }
  );
}

function recorder() {
  const statuses: string[] = [];
  const order: string[] = [];
  const audio: VoiceAudioDeltaEvent[] = [];
  const errors: string[] = [];
  const messages: VoiceMessage[] = [];
  const events: VoiceProviderEvents = {
    onStatusChange: (s) => statuses.push(s),
    onMessage: (m) => {
      if (m.type === 'tool_call') order.push('message:tool_call');
      messages.push(m);
    },
    onTranscript: (t) => order.push(`transcript:${t.role}`),
    onAudioDelta: (a) => {
      order.push('audio');
      audio.push(a);
    },
    onError: (e) => errors.push(e.message),
  };
  return { statuses, order, audio, errors, messages, events };
}

const ranPowerShell = () => execFileMock.mock.calls.some(([cmd]) => cmd === 'powershell.exe');

async function speakOneTurn(
  provider: InstanceType<typeof LocalVoiceProvider>,
  events: VoiceProviderEvents
) {
  await provider.connect(events);
  provider.sendAudio(Buffer.alloc(4).toString('base64'));
  provider.commitAudio();
}

beforeEach(() => {
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
  fakeProcesses();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url.endsWith('/api/chat')
        ? new Response(JSON.stringify({ message: { content: 'Hi from LEO.' } }))
        : new Response('{}')
    )
  );
});

afterEach(() => {
  execFileMock.mockReset();
  checkRemoteProvider.mockClear();
  remoteReply.mockClear();
  vi.unstubAllGlobals();
});

describe('LocalVoiceProvider', () => {
  it('defaults to Windows speech', async () => {
    const provider = new LocalVoiceProvider();
    const r = recorder();
    await speakOneTurn(provider, r.events);
    await vi.waitFor(() => expect(r.audio).toHaveLength(1));

    expect(provider.name).toBe('local');
    expect(ranPowerShell()).toBe(true);
    expect(r.audio[0]!.delta).toBe(WINDOWS_PCM);
    expect(r.statuses.at(-1)).toBe('connected');
  });

  describe('with a speech synthesizer', () => {
    const pcm = Buffer.alloc(6, 2);

    it('checks it at connect, sends text first, then streams its audio', async () => {
      const synth: Synth = {
        check: vi.fn(),
        stream: vi.fn(async (_text, _signal, onPcm) => {
          onPcm(pcm);
          onPcm(pcm);
        }),
      };
      const provider = new LocalVoiceProvider('local-gradium', synth);
      const r = recorder();
      await speakOneTurn(provider, r.events);
      await vi.waitFor(() => expect(r.statuses.at(-1)).toBe('connected'));

      expect(synth.check).toHaveBeenCalledOnce();
      expect(synth.stream).toHaveBeenCalledWith(
        'Hi from LEO.',
        expect.any(AbortSignal),
        expect.any(Function)
      );
      expect(r.order).toEqual(['transcript:user', 'transcript:assistant', 'audio', 'audio']);
      expect(r.audio[0]).toMatchObject({
        format: 'pcm16',
        sampleRate: 24000,
        delta: pcm.toString('base64'),
      });
      expect(r.audio[0]!.responseId).toBeTruthy();
      expect(r.statuses).toContain('speaking');
      expect(ranPowerShell()).toBe(false);
    });

    it('keeps the text reply, reports the failure and stays usable without a fallback voice', async () => {
      const synth: Synth = {
        check: vi.fn(),
        stream: vi.fn().mockRejectedValue(new Error('Gradium credits are exhausted.')),
      };
      const provider = new LocalVoiceProvider('local-gradium', synth);
      const r = recorder();
      await speakOneTurn(provider, r.events);
      await vi.waitFor(() => expect(r.errors).toHaveLength(1));

      expect(r.errors[0]).toBe('Gradium credits are exhausted.');
      expect(r.order).toContain('transcript:assistant');
      expect(r.audio).toHaveLength(0);
      expect(ranPowerShell()).toBe(false);
      await vi.waitFor(() => expect(provider.getStatus()).toBe('connected'));
    });

    it('fails the connect when the synthesizer is not configured', async () => {
      const synth: Synth = {
        check: () => {
          throw new Error('Gradium is not configured');
        },
        stream: vi.fn(),
      };
      const provider = new LocalVoiceProvider('local-gradium', synth);
      const r = recorder();
      await expect(provider.connect(r.events)).rejects.toThrow('Gradium is not configured');
      expect(r.errors).toEqual(['Gradium is not configured']);
    });

    it('drops audio from a turn that was interrupted', async () => {
      let late: ((pcm: Buffer) => void) | undefined;
      const synth: Synth = {
        check: vi.fn(),
        stream: vi.fn(
          (_text, signal, onPcm) =>
            new Promise<void>((_resolve, reject) => {
              late = onPcm;
              signal.addEventListener('abort', () => reject(signal.reason));
            })
        ),
      };
      const provider = new LocalVoiceProvider('local-gradium', synth);
      const r = recorder();
      await speakOneTurn(provider, r.events);
      await vi.waitFor(() => expect(late).toBeDefined());

      provider.interrupt();
      late!(pcm);
      await Promise.resolve();

      expect(r.audio).toHaveLength(0);
      expect(r.errors).toHaveLength(0);
      expect(provider.getStatus()).toBe('connected');
    });
  });

  describe('site commands', () => {
    it('asks the page to open the site, then speaks, without asking the model', async () => {
      const provider = new LocalVoiceProvider();
      const r = recorder();
      await provider.connect(r.events);

      provider.sendText('Open YouTube');
      await vi.waitFor(() => expect(r.audio.length).toBeGreaterThan(0));

      const open = r.messages.find((m) => m.type === 'tool_call');
      expect(open?.toolCall?.name).toBe('open_url');
      expect(JSON.parse(open!.toolCall!.arguments)).toEqual({ url: 'https://www.youtube.com' });
      // Sent before any speech, so a typed command still counts as a click.
      expect(r.order.indexOf('message:tool_call')).toBeLessThan(r.order.indexOf('audio'));
      expect(execFileMock.mock.calls.some(([cmd]) => cmd === 'explorer.exe')).toBe(false);
      expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith('/api/chat'))).toBe(
        false
      );
      expect(r.errors).toHaveLength(0);
    });

    it('sends everything else to the model', async () => {
      const provider = new LocalVoiceProvider();
      const r = recorder();
      await provider.connect(r.events);

      provider.sendText('Tell me a joke');
      await vi.waitFor(() => expect(r.audio.length).toBeGreaterThan(0));

      expect(r.messages.some((m) => m.type === 'tool_call')).toBe(false);
      expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith('/api/chat'))).toBe(
        true
      );
    });
  });
});

describe('model choice', () => {
  const sentModels = () =>
    vi
      .mocked(fetch)
      .mock.calls.map(([, init]) => JSON.parse(String((init as RequestInit).body ?? '{}')).model);

  it('uses the model chosen for the session', async () => {
    const provider = new LocalVoiceProvider();
    const r = recorder();
    await provider.connect(r.events, { model: 'gemma4:31b-cloud' });

    provider.sendText('Tell me a joke');
    await vi.waitFor(() => expect(r.audio.length).toBeGreaterThan(0));

    expect(sentModels()).toEqual(['gemma4:31b-cloud', 'gemma4:31b-cloud']);
  });

  const model = (name: string, cloud = false) => ({ name, cloud, sizeBytes: 1 });

  it('prefers qwen3:4b-instruct, else the first model on this PC, never a cloud one', () => {
    const others = [
      model('gemma4:31b-cloud', true),
      model('nomic-embed-text'),
      model('qwen3.5:4b'),
    ];

    expect(defaultLocalModel([...others, model('qwen3:4b-instruct')])).toBe('qwen3:4b-instruct');
    expect(defaultLocalModel(others)).toBe('qwen3.5:4b');
    expect(defaultLocalModel([model('gemma4:31b-cloud', true)])).toBe('qwen3:4b-instruct');
  });

  it('connects and replies with an installed model, thinking off, when none was chosen', async () => {
    const bodies: Array<{ model: string; think?: boolean }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (url.endsWith('/api/tags'))
          return new Response(JSON.stringify({ models: [{ name: 'qwen3.5:4b' }] }));
        bodies.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ message: { content: 'Hi from LEO.' } }));
      })
    );
    const provider = new LocalVoiceProvider();
    const r = recorder();
    await provider.connect(r.events);
    provider.sendText('Tell me a joke');
    await vi.waitFor(() => expect(r.audio.length).toBeGreaterThan(0));

    expect(bodies.map((b) => b.model)).toEqual(['qwen3.5:4b', 'qwen3.5:4b']);
    expect(bodies[1]?.think).toBe(false);
  });

  it('says which speech model is missing', async () => {
    execFileMock.mockImplementation((_cmd, _args, _opts, cb) => {
      queueMicrotask(() =>
        cb(new Error('exit 1'), '', 'huggingface_hub.errors.LocalEntryNotFoundError')
      );
      return { stdin: { on: () => {}, end: () => {} } };
    });

    await expect(new LocalVoiceProvider().connect(recorder().events)).rejects.toThrow(
      /faster-whisper-tiny/
    );
  });

  it('lists installed Ollama models and marks cloud ones', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              models: [
                { name: 'qwen3:4b-instruct', size: 2_500_000_000 },
                { name: 'gemma4:31b-cloud', size: 384, remote_host: 'https://ollama.com:443' },
              ],
            })
          )
      )
    );

    expect(await listOllamaModels()).toEqual([
      { name: 'qwen3:4b-instruct', cloud: false, sizeBytes: 2_500_000_000 },
      { name: 'gemma4:31b-cloud', cloud: true, sizeBytes: 384 },
    ]);
  });
});

describe('replies from a connected AI provider', () => {
  it('skips Ollama and answers with the chosen provider and model', async () => {
    const provider = new LocalVoiceProvider();
    const r = recorder();
    await provider.connect(r.events, { replyProvider: 'openrouter', model: 'z-ai/glm-5.3' });

    provider.sendText('Tell me a joke');
    await vi.waitFor(() => expect(r.audio.length).toBeGreaterThan(0));

    expect(checkRemoteProvider).toHaveBeenCalledWith('openrouter');
    expect(remoteReply).toHaveBeenCalledWith(
      'openrouter',
      'z-ai/glm-5.3',
      expect.arrayContaining([{ role: 'user', content: 'Tell me a joke' }]),
      300
    );
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it('fails to connect, with a clear message, when the provider has no key', async () => {
    checkRemoteProvider.mockImplementationOnce(async () => {
      throw new Error('No API key is set for openai. Add it in Settings → Providers.');
    });
    const r = recorder();

    await expect(
      new LocalVoiceProvider().connect(r.events, { replyProvider: 'openai', model: 'gpt-4o' })
    ).rejects.toThrow('No API key is set for openai');
  });

  it('treats "ollama" as the local path', async () => {
    await new LocalVoiceProvider().connect(recorder().events, {
      replyProvider: 'ollama',
      model: 'qwen3.5:4b',
    });

    expect(checkRemoteProvider).not.toHaveBeenCalled();
    expect(vi.mocked(fetch)).toHaveBeenCalled();
  });
});

describe('when Ollama is not running', () => {
  it('says so instead of "fetch failed"', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      })
    );
    const provider = new LocalVoiceProvider();
    const r = recorder();

    await expect(provider.connect(r.events)).rejects.toThrow("Ollama isn't running");
    expect(r.errors).toEqual(["Ollama isn't running. Start Ollama, then try again."]);
  });
});

describe('forSpeech', () => {
  it('drops emoji from the spoken text only', () => {
    expect(forSpeech('Happy to help! 😊 Anything else? 👍🏽')).toBe('Happy to help! Anything else?');
    expect(forSpeech('Plain reply.')).toBe('Plain reply.');
  });
});
