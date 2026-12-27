import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type {
  VoiceProvider,
  VoiceProviderEvents,
  VoiceProviderOptions,
  VoiceSessionStatus,
} from '@leo/core/voice';
import { parseSiteCommand } from '../site-commands.js';
import { checkRemoteProvider, remoteReply } from '../remote-replies.js';

/** Preferred local reply model; see defaultLocalModel() for when it isn't installed. */
export const DEFAULT_LOCAL_MODEL = 'qwen3:4b-instruct';
const OLLAMA = 'http://127.0.0.1:11434';
const WHISPER = `
import base64, io, sys, wave
from faster_whisper import WhisperModel
model = WhisperModel('tiny', device='cpu', compute_type='int8', local_files_only=True)
rate = int(sys.argv[1]) if len(sys.argv) > 1 else 24000
prompt = sys.argv[2] if len(sys.argv) > 2 and sys.argv[2] else None
audio = sys.stdin.read().strip()
if audio:
    stream = io.BytesIO()
    with wave.open(stream, 'wb') as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(rate)
        wav.writeframes(base64.b64decode(audio, validate=True))
    stream.seek(0)
    segments, _ = model.transcribe(stream, beam_size=1, vad_filter=True, initial_prompt=prompt)
    print(' '.join(segment.text.strip() for segment in segments))
else:
    print('ready')
`;
const SPEAK = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$leoText = [Console]::In.ReadToEnd()
$leoSynth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
$leoStream = [IO.MemoryStream]::new()
try {
  if ($leoSynth.GetInstalledVoices().Count -eq 0) { throw 'No Windows speech voice installed' }
  if ([String]::IsNullOrWhiteSpace($leoText)) { return }
  $leoFormat = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(24000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
  $leoSynth.SetOutputToAudioStream($leoStream, $leoFormat)
  $leoSynth.Speak($leoText)
  $leoSynth.SetOutputToNull()
  [Console]::Out.Write([Convert]::ToBase64String($leoStream.ToArray()))
} finally {
  $leoSynth.Dispose()
  $leoStream.Dispose()
}
`;

function runProcess(
  command: string,
  args: string[],
  input: string,
  signal: AbortSignal
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      command,
      args,
      {
        windowsHide: true,
        timeout: 25_000,
        maxBuffer: 12 * 1024 * 1024,
        signal,
      },
      (error, stdout, stderr) => {
        if (error)
          reject(
            new Error(
              /LocalEntryNotFoundError/.test(stderr)
                ? 'The Whisper "tiny" speech model is missing from this PC. Download Systran/faster-whisper-tiny again.'
                : `Local speech failed (${command}). Check the installed voice and cached Whisper model.`
            )
          );
        else resolve(stdout.trim());
      }
    );
    child.stdin?.on('error', () => {}); // execFile reports early process exits above.
    child.stdin?.end(input);
  });
}

/**
 * Local Whisper on a short PCM16 mono clip. `prompt` biases recognition toward
 * expected words (e.g. the wake phrase). Never leaves this machine.
 */
export function transcribeLocally(
  audioBase64: string,
  sampleRate: number,
  signal: AbortSignal,
  prompt = ''
): Promise<string> {
  return runProcess('python', ['-c', WHISPER, String(sampleRate), prompt], audioBase64, signal);
}

/** Windows speech for `text`, as 24 kHz PCM16 mono. Never leaves this machine. */
export async function speakLocally(text: string, signal: AbortSignal): Promise<Buffer> {
  const pcm = await runProcess(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', SPEAK],
    text,
    signal
  );
  if (!pcm) throw new Error('Windows speech returned no audio.');
  return Buffer.from(pcm, 'base64');
}

/** Emoji are read aloud by name ("smiling face"); keep them in the text reply only. */
export function forSpeech(text: string): string {
  return text
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]/gu, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * fetch() to local Ollama. A refused connection surfaces from Node as a bare
 * "fetch failed"; say what's actually wrong. Aborts and timeouts pass through.
 */
async function ollamaFetch(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(`${OLLAMA}${path}`, init);
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error("Ollama isn't running. Start Ollama, then try again.");
    }
    throw error;
  }
}

export interface OllamaModel {
  name: string;
  /** Runs on Ollama's servers (needs an ollama.com sign-in), not on this PC. */
  cloud: boolean;
  sizeBytes: number;
}

/** Models installed in local Ollama, for the voice model picker. */
export async function listOllamaModels(): Promise<OllamaModel[]> {
  const response = await ollamaFetch('/api/tags', { signal: AbortSignal.timeout(5_000) });
  if (!response.ok) throw new Error(`Ollama returned ${response.status}.`);
  const body = (await response.json()) as {
    models?: Array<{ name: string; size?: number; remote_host?: string }>;
  };
  return (body.models ?? []).map((m) => ({
    name: m.name,
    cloud: Boolean(m.remote_host) || /[:-]cloud$/.test(m.name),
    sizeBytes: m.size ?? 0,
  }));
}

/** The preferred model if installed, else the first one that runs on this PC. Never a cloud model. */
export function defaultLocalModel(models: OllamaModel[]): string {
  const local = models.filter((m) => !m.cloud && !/embed/i.test(m.name)); // embedders can't chat
  return (
    (local.find((m) => m.name === DEFAULT_LOCAL_MODEL) ?? local[0])?.name ?? DEFAULT_LOCAL_MODEL
  );
}

/** Name of the client action that opens a site in a new browser tab. */
export const OPEN_URL_ACTION = 'open_url';

/** Replaces Windows speech with another speech engine; recognition and replies stay local. */
export interface SpeechSynthesizer {
  /** Throw on missing configuration. Must not make a network request. */
  check(): void;
  /** Stream 24 kHz PCM16 mono in whole samples; reject on failure or abort. */
  stream(text: string, signal: AbortSignal, onPcm: (pcm: Buffer) => void): Promise<void>;
}

/** Offline Whisper + Ollama + Windows speech (or an explicitly chosen synthesizer); never falls back. */
export class LocalVoiceProvider implements VoiceProvider {
  constructor(
    readonly name = 'local',
    private readonly synth?: SpeechSynthesizer
  ) {}

  private events: VoiceProviderEvents = {};
  private status: VoiceSessionStatus = 'disconnected';
  private audio: Buffer[] = [];
  private audioBytes = 0;
  private request: AbortController | null = null;
  private history: Array<{ role: string; content: string }> = [];
  private model = DEFAULT_LOCAL_MODEL;
  /** Set when a LEO AI provider (not local Ollama) writes the replies. */
  private replyProvider: string | undefined;

  getStatus(): VoiceSessionStatus {
    return this.status;
  }

  private setStatus(status: VoiceSessionStatus): void {
    this.status = status;
    this.events.onStatusChange?.(status);
  }

  private runProcess(
    command: string,
    args: string[],
    input: string,
    signal: AbortSignal
  ): Promise<string> {
    return runProcess(command, args, input, signal);
  }

  async connect(events: VoiceProviderEvents, options?: VoiceProviderOptions): Promise<void> {
    if (process.platform !== 'win32')
      throw new Error('Local voice currently requires Windows speech.');
    this.events = events;
    this.model = options?.model || DEFAULT_LOCAL_MODEL;
    const remote = options?.replyProvider;
    this.replyProvider = remote && remote !== 'ollama' ? remote : undefined;
    this.setStatus('connecting');
    const request = new AbortController();
    this.request = request;
    try {
      if (this.replyProvider) {
        if (!options?.model) throw new Error(`Choose a ${this.replyProvider} model.`);
        await checkRemoteProvider(this.replyProvider);
      } else {
        if (!options?.model) this.model = defaultLocalModel(await listOllamaModels());
        const response = await ollamaFetch('/api/show', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: this.model }),
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]),
        });
        if (!response.ok)
          throw new Error(
            `Ollama has no model named ${this.model}. Pick another model or install it.`
          );
      }
      // shortcut: reload tiny Whisper per turn; use a persistent worker if startup latency becomes noticeable.
      await this.runProcess('python', ['-c', WHISPER], '', request.signal);
      if (this.synth) this.synth.check();
      else
        await this.runProcess(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', SPEAK],
          '',
          request.signal
        );
      request.signal.throwIfAborted();
      this.history = [
        {
          role: 'system',
          content:
            options?.instructions ||
            'You are LEO, a helpful voice assistant. Give brief, conversational replies.',
        },
      ];
      this.setStatus('connected');
    } catch (error) {
      if (!request.signal.aborted) this.fail(error);
      throw error;
    }
  }

  private fail(error: unknown): void {
    this.setStatus('error');
    this.events.onError?.(error instanceof Error ? error : new Error(String(error)));
  }

  sendAudio(base64Audio: string): void {
    if (this.status === 'disconnected' || this.status === 'error' || this.status === 'connecting')
      return;
    const chunk = Buffer.from(base64Audio, 'base64');
    if (!this.audioBytes) this.request?.abort();
    if (this.audioBytes + chunk.length > 24000 * 2 * 120) {
      this.audio = [];
      this.audioBytes = 0;
      this.fail(new Error('Local voice recordings are limited to two minutes per turn.'));
      return;
    }
    this.audio.push(chunk);
    this.audioBytes += chunk.length;
    this.setStatus('listening');
  }

  commitAudio(): void {
    if (!this.audioBytes) return;
    const audio = Buffer.concat(this.audio);
    this.audio = [];
    this.audioBytes = 0;
    void this.respond(audio);
  }

  sendText(text: string): void {
    if (this.status === 'disconnected' || this.status === 'connecting' || this.status === 'error')
      return;
    void this.respond(text);
  }

  sendToolResult(toolCallId: string, result: unknown): void {
    this.sendText(`Result of tool ${toolCallId}: ${JSON.stringify(result)}`);
  }

  private async respond(input: Buffer | string): Promise<void> {
    this.request?.abort();
    const request = new AbortController();
    this.request = request;
    this.setStatus('processing');
    try {
      const text =
        typeof input === 'string'
          ? input
          : await this.runProcess(
              'python',
              ['-c', WHISPER],
              input.toString('base64'),
              request.signal
            );
      request.signal.throwIfAborted();
      if (!text.trim()) {
        this.events.onError?.(
          new Error(
            'No speech was detected. Check that your microphone is selected and speak clearly while holding the microphone button.'
          )
        );
        this.setStatus('connected');
        return;
      }
      const id = randomUUID();
      const timestamp = new Date().toISOString();
      this.events.onTranscript?.({ sessionId: id, role: 'user', text, isFinal: true, timestamp });
      this.events.onMessage?.({ id: `${id}_user`, role: 'user', type: 'text', text, timestamp });
      this.history.push({ role: 'user', content: text });
      const site = parseSiteCommand(text);
      // The page opens it in a new tab of the same browser. Sent before the
      // spoken reply so a typed command still counts as the user's click.
      if (site)
        this.events.onMessage?.({
          id: `${id}_open`,
          role: 'assistant',
          type: 'tool_call',
          toolCall: {
            id: `${id}_open`,
            name: OPEN_URL_ACTION,
            arguments: JSON.stringify({ url: site.url }),
          },
          timestamp,
        });
      const reply = site ? site.say : await this.ask(request.signal);
      this.history.push({ role: 'assistant', content: reply });
      // Bound the local context while retaining the system instruction.
      if (this.history.length > 13) this.history.splice(1, this.history.length - 13);
      if (this.synth) {
        await this.speakWith(this.synth, id, reply, request.signal);
        return;
      }
      const pcm = await this.runProcess(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', SPEAK],
        forSpeech(reply),
        request.signal
      );
      request.signal.throwIfAborted();
      if (!pcm) throw new Error('Windows speech returned no audio.');
      this.setStatus('speaking');
      this.events.onTranscript?.({
        sessionId: id,
        role: 'assistant',
        text: reply,
        isFinal: true,
        timestamp: new Date().toISOString(),
      });
      this.events.onMessage?.({
        id,
        role: 'assistant',
        type: 'text',
        text: reply,
        timestamp: new Date().toISOString(),
      });
      const bytes = Buffer.from(pcm, 'base64');
      for (let offset = 0; offset < bytes.length; offset += 24000) {
        request.signal.throwIfAborted();
        this.events.onAudioDelta?.({
          sessionId: id,
          responseId: id,
          delta: bytes.subarray(offset, offset + 24000).toString('base64'),
          format: 'pcm16',
          sampleRate: 24000,
          channels: 1,
          timestamp: new Date().toISOString(),
        });
      }
      this.setStatus('connected');
    } catch (error) {
      if (!request.signal.aborted) this.fail(error);
    }
  }

  private async ask(signal: AbortSignal): Promise<string> {
    if (this.replyProvider) {
      const reply = await remoteReply(this.replyProvider, this.model, this.history, 300);
      signal.throwIfAborted(); // interrupted while the provider was answering: drop it
      return reply;
    }
    const response = await ollamaFetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        messages: this.history,
        stream: false,
        think: false, // thinking models spend the whole num_predict budget before replying
        options: { num_predict: 160 },
      }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(40_000)]),
    });
    const body = await response.json();
    signal.throwIfAborted();
    if (!response.ok || body.error) throw new Error(body.error || 'Local AI request failed.');
    const reply = body.message?.content;
    if (typeof reply !== 'string' || !reply.trim())
      throw new Error('Local AI returned an empty reply.');
    return reply;
  }

  /** Text first, so the reply stays readable if speech fails; then stream audio as it arrives. */
  private async speakWith(
    synth: SpeechSynthesizer,
    id: string,
    reply: string,
    signal: AbortSignal
  ): Promise<void> {
    this.emitReply(id, reply);
    try {
      await synth.stream(forSpeech(reply), signal, (pcm) => {
        if (signal.aborted) return;
        if (this.status !== 'speaking') this.setStatus('speaking');
        this.events.onAudioDelta?.({
          sessionId: id,
          responseId: id,
          delta: pcm.toString('base64'),
          format: 'pcm16',
          sampleRate: 24000,
          channels: 1,
          timestamp: new Date().toISOString(),
        });
      });
    } catch (error) {
      if (signal.aborted) return;
      // Report it, but keep the session usable for the next turn: no fallback voice.
      this.events.onError?.(error instanceof Error ? error : new Error(String(error)));
    }
    if (!signal.aborted) this.setStatus('connected');
  }

  private emitReply(id: string, reply: string): void {
    const timestamp = new Date().toISOString();
    this.events.onTranscript?.({
      sessionId: id,
      role: 'assistant',
      text: reply,
      isFinal: true,
      timestamp,
    });
    this.events.onMessage?.({ id, role: 'assistant', type: 'text', text: reply, timestamp });
  }

  interrupt(): void {
    this.request?.abort();
    this.audio = [];
    this.audioBytes = 0;
    this.setStatus('connected');
  }

  disconnect(): void {
    this.request?.abort();
    this.audio = [];
    this.audioBytes = 0;
    this.history = [];
    this.setStatus('disconnected');
    this.events = {};
  }
}
