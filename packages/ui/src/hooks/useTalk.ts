/**
 * Talking in the normal chat: speech becomes a message, and replies are read aloud.
 *
 * Recording ends by itself when the user stops talking. Speech is turned into text on
 * this PC; replies are spoken by Windows, or by the cloud voice if the user chose it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { STORAGE_KEYS } from '../constants/storage-keys';
import { stripChatInternalTags } from '../utils/chat-content';
import { encodeBurst, useSilenceStop, useWakeWord } from './useWakeWord';

export type TalkState = 'idle' | 'listening' | 'thinking' | 'speaking';
export type SpokenVoice = 'local' | 'local-gradium';

const MAX_TURN_MS = 80_000;
const MAX_SPOKEN_CHARS = 700;

function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function savePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Preference only; it still applies to this page.
  }
}

/** What to say for a written reply: no code, links, tables or formatting, and not a whole essay. */
export function spokenText(reply: string): string {
  const text = stripChatInternalTags(reply)
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^\s*\|.*\|\s*$/gm, ' ')
    .replace(/^\s*(?:#{1,6}|[-*+]|>)\s+/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= MAX_SPOKEN_CHARS) return text;
  const cut = text.slice(0, MAX_SPOKEN_CHARS);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return end > 0 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}.`;
}

/** Short rising chime when "Hey Leo" is heard. */
function chime() {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.linearRampToValueAtTime(990, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.25);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.26);
    osc.onended = () => void ctx.close();
  } catch {
    // No audio output; the page still shows that LEO is listening.
  }
}

async function postVoice(path: string, body: unknown, signal?: AbortSignal): Promise<Response> {
  const res = await fetch(`/api/v1/voice/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    const json = await res.json().catch(() => null);
    throw new Error(json?.error?.message ?? 'Voice is not available right now.');
  }
  return res;
}

interface Recording {
  stream: MediaStream;
  ctx: AudioContext;
  frames: Float32Array[];
}

function release(recording: Recording) {
  recording.stream.getTracks().forEach((track) => track.stop());
  void recording.ctx.close().catch(() => undefined);
}

interface TalkOptions {
  onHeard: (text: string) => void;
  /** True while LEO is working, so "Hey Leo" can't start a second turn. */
  busy: boolean;
}

export function useTalk({ onHeard, busy }: TalkOptions) {
  const [state, setState] = useState<TalkState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [micStream, setMicStream] = useState<MediaStream | null>(null);
  const [speakReplies, setSpeakReplies] = useState(
    () => readPref(STORAGE_KEYS.SPEAK_REPLIES) !== '0'
  );
  const [wakeOn, setWakeOn] = useState(() => readPref(STORAGE_KEYS.WAKE_WORD) === '1');
  const [voice, setVoice] = useState<SpokenVoice>(() =>
    readPref(STORAGE_KEYS.VOICE_SPEECH_OUTPUT) === 'local-gradium' ? 'local-gradium' : 'local'
  );

  const recordingRef = useRef<Recording | null>(null);
  const startingRef = useRef(false);
  const goneRef = useRef(false);
  const speechRef = useRef<{ request: AbortController; audio?: HTMLAudioElement } | null>(null);
  const onHeardRef = useRef(onHeard);
  useEffect(() => {
    onHeardRef.current = onHeard;
  });

  const stopSpeaking = useCallback(() => {
    const speech = speechRef.current;
    speechRef.current = null;
    speech?.request.abort();
    speech?.audio?.pause();
    setState((s) => (s === 'speaking' ? 'idle' : s));
  }, []);

  /** Throw away what was recorded. */
  const cancel = useCallback(() => {
    if (recordingRef.current) release(recordingRef.current);
    recordingRef.current = null;
    setMicStream(null);
    setState((s) => (s === 'listening' ? 'idle' : s));
  }, []);

  const start = useCallback(async () => {
    if (recordingRef.current || startingRef.current) return;
    startingRef.current = true;
    stopSpeaking();
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      const ctx = new AudioContext();
      const recording: Recording = { stream, ctx, frames: [] };
      if (goneRef.current) return release(recording);
      // ScriptProcessor, not AudioWorklet: the page CSP blocks blob: worklet modules.
      const processor = ctx.createScriptProcessor(2048, 1, 1);
      processor.onaudioprocess = (e) =>
        recording.frames.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      ctx.createMediaStreamSource(stream).connect(processor);
      processor.connect(ctx.destination); // its output stays silent; Chrome needs the connection
      recordingRef.current = recording;
      setMicStream(stream);
      setState('listening');
    } catch (err) {
      setError(
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Allow the microphone for this page in your browser, then try again.'
          : 'No microphone could be opened. Check that one is connected.'
      );
    } finally {
      startingRef.current = false;
    }
  }, [stopSpeaking]);

  /** Stop recording and send what was said. */
  const finish = useCallback(async () => {
    const recording = recordingRef.current;
    if (!recording) return;
    recordingRef.current = null;
    const rate = recording.ctx.sampleRate;
    release(recording);
    setMicStream(null);
    setState('thinking');
    try {
      const res = await postVoice('listen', { audio: encodeBurst(recording.frames, rate) });
      const text = ((await res.json()).data.text as string).trim();
      if (goneRef.current) return;
      if (text) onHeardRef.current(text);
      else setError("I didn't hear anything. Check the microphone and try again.");
    } catch (err) {
      setError(err instanceof Error ? err.message : 'I could not understand that.');
    } finally {
      setState((s) => (s === 'thinking' ? 'idle' : s));
    }
  }, []);

  useSilenceStop(micStream, state === 'listening', () => void finish(), MAX_TURN_MS);

  /** Read `reply` aloud, replacing anything being said. */
  const speak = useCallback(
    async (reply: string) => {
      const text = spokenText(reply);
      if (!text || recordingRef.current) return;
      stopSpeaking();
      const speech: { request: AbortController; audio?: HTMLAudioElement } = {
        request: new AbortController(),
      };
      speechRef.current = speech;
      setState('speaking');
      let url: string | undefined;
      try {
        const res = await postVoice('speak', { text, output: voice }, speech.request.signal);
        url = URL.createObjectURL(await res.blob());
        if (speechRef.current !== speech) return;
        speech.audio = new Audio(url);
        await new Promise<void>((resolve, reject) => {
          speech.audio!.onended = () => resolve();
          speech.audio!.onpause = () => resolve();
          speech.audio!.onerror = () => reject(new Error('The spoken reply could not be played.'));
          speech.audio!.play().catch(reject);
        });
      } catch (err) {
        if (speechRef.current === speech) {
          setError(err instanceof Error ? err.message : 'The reply could not be read aloud.');
        }
      } finally {
        if (url) URL.revokeObjectURL(url);
        if (speechRef.current === speech) stopSpeaking();
      }
    },
    [stopSpeaking, voice]
  );

  const wake = useWakeWord({
    enabled: wakeOn,
    paused: busy || state !== 'idle',
    onWake: () => {
      chime();
      void start();
    },
  });

  useEffect(() => {
    goneRef.current = false;
    return () => {
      goneRef.current = true;
      if (recordingRef.current) release(recordingRef.current);
      recordingRef.current = null;
      speechRef.current?.request.abort();
      speechRef.current?.audio?.pause();
      speechRef.current = null;
    };
  }, []);

  return {
    state,
    error: error ?? (wakeOn ? wake.error : null),
    clearError: () => setError(null),
    micStream,
    start,
    finish,
    cancel,
    speak,
    stopSpeaking,
    speakReplies,
    toggleSpeakReplies: () => {
      savePref(STORAGE_KEYS.SPEAK_REPLIES, speakReplies ? '0' : '1');
      setSpeakReplies(!speakReplies);
      if (speakReplies) stopSpeaking();
    },
    wakeOn,
    toggleWake: () => {
      savePref(STORAGE_KEYS.WAKE_WORD, wakeOn ? '0' : '1');
      setWakeOn(!wakeOn);
    },
    voice,
    chooseVoice: (value: SpokenVoice) => {
      savePref(STORAGE_KEYS.VOICE_SPEECH_OUTPUT, value);
      setVoice(value);
    },
  };
}

const SITE_WORDS =
  /^(?:(?:hey|ok|okay),?\s+)?(?:leo[,.!]?\s+)?(?:(?:please|can you|could you)\s+)?(?:open|launch|go to|visit|take me to|show me|pull up|google|play)\b/i;

/** The site a message asks to open ("open YouTube"), or null when LEO should answer it. */
export async function findSite(text: string): Promise<{ url: string; say: string } | null> {
  if (!SITE_WORDS.test(text.trim())) return null;
  try {
    const { data } = await (await postVoice('site', { text })).json();
    return data.site?.url?.startsWith('https://') ? data.site : null;
  } catch {
    return null; // LEO answers it as a normal message.
  }
}
