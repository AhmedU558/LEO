// @vitest-environment happy-dom

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, flushAsyncUpdates, render } from '../test-harness';
import { findSite, spokenText, useTalk } from './useTalk';

const silence = vi.hoisted(() => ({ onStop: null as null | (() => void) }));
vi.mock('./useWakeWord', () => ({
  encodeBurst: () => 'AAAA',
  useSilenceStop: (_s: unknown, active: boolean, onStop: () => void) => {
    silence.onStop = active ? onStop : null;
  },
  useWakeWord: () => ({ error: null }),
}));

const json = (data: unknown) => new Response(JSON.stringify({ success: true, data }));
const fetchMock = vi.fn();
const stopTrack = vi.fn();
const getUserMedia = vi.fn();
const played: Array<{ onended?: () => void; pause: ReturnType<typeof vi.fn> }> = [];

let talk: ReturnType<typeof useTalk>;
const onHeard = vi.fn();
function Probe() {
  talk = useTalk({ onHeard, busy: false });
  return null;
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  played.length = 0;
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal(
    'AudioContext',
    class {
      sampleRate = 48_000;
      destination = {};
      createScriptProcessor = () => ({ connect: vi.fn() });
      createMediaStreamSource = () => ({ connect: vi.fn() });
      close = async () => {};
    }
  );
  vi.stubGlobal(
    'Audio',
    class {
      onended?: () => void;
      pause = vi.fn();
      play = async () => {};
      constructor() {
        played.push(this);
      }
    }
  );
  URL.createObjectURL = () => 'blob:reply';
  URL.revokeObjectURL = vi.fn();
  getUserMedia.mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] });
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('spokenText', () => {
  it('says the words, not the formatting', () => {
    expect(
      spokenText(
        '## Plan\n- **Buy** [milk](https://shop.example/x)\n| a | b |\n```js\nlet x\n```\n<think>hm</think>Done.'
      )
    ).toBe('Plan Buy milk Done.');
  });

  it('shortens a long reply at the end of a sentence', () => {
    const spoken = spokenText('This is one sentence. '.repeat(100));
    expect(spoken.length).toBeLessThanOrEqual(700);
    expect(spoken.endsWith('sentence.')).toBe(true);
  });

  it('has nothing to say for code alone', () => {
    expect(spokenText('```\nls\n```')).toBe('');
  });
});

describe('findSite', () => {
  it('asks the gateway only when a site may be meant', async () => {
    expect(await findSite('What is the weather in Lahore?')).toBeNull();
    expect(await findSite('search for cheap flights')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    const site = { url: 'https://www.youtube.com/', say: 'Opening YouTube.' };
    fetchMock.mockResolvedValue(json({ site }));
    expect(await findSite('Hey Leo, open YouTube')).toEqual(site);
  });

  it('refuses anything but https, and lets LEO answer when the check fails', async () => {
    fetchMock.mockResolvedValueOnce(json({ site: { url: 'javascript:alert(1)', say: '' } }));
    expect(await findSite('open that')).toBeNull();
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    expect(await findSite('open YouTube')).toBeNull();
  });
});

describe('useTalk', () => {
  it('sends what was said when the user stops talking, and lets go of the microphone', async () => {
    fetchMock.mockResolvedValue(json({ text: ' What is due today? ' }));
    render(<Probe />);
    await act(() => talk.start());
    expect(talk.state).toBe('listening');

    act(() => silence.onStop!());
    await flushAsyncUpdates();
    expect(onHeard).toHaveBeenCalledWith('What is due today?');
    expect(stopTrack).toHaveBeenCalled();
    expect(talk.state).toBe('idle');
  });

  it('says so when nothing was heard', async () => {
    fetchMock.mockResolvedValue(json({ text: '' }));
    render(<Probe />);
    await act(() => talk.start());
    await act(() => talk.finish());
    expect(onHeard).not.toHaveBeenCalled();
    expect(talk.error).toContain("didn't hear");
  });

  it('sends nothing when cancelled', async () => {
    render(<Probe />);
    await act(() => talk.start());
    act(() => talk.cancel());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(stopTrack).toHaveBeenCalled();
    expect(talk.state).toBe('idle');
  });

  it('explains a blocked microphone', async () => {
    getUserMedia.mockRejectedValue(new DOMException('no', 'NotAllowedError'));
    render(<Probe />);
    await act(() => talk.start());
    expect(talk.state).toBe('idle');
    expect(talk.error).toContain('Allow the microphone');
  });

  it('speaks with the chosen voice, and stops when asked', async () => {
    localStorage.setItem('leo-voice-speech-output', 'local');
    fetchMock.mockResolvedValue(new Response(new Blob(['x'])));
    render(<Probe />);
    act(() => void talk.speak('**Hello** there.'));
    await flushAsyncUpdates();
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({
      text: 'Hello there.',
      output: 'local',
    });
    expect(talk.state).toBe('speaking');
    act(() => talk.stopSpeaking());
    expect(played[0]!.pause).toHaveBeenCalled();
    expect(talk.state).toBe('idle');
  });

  it('shows why a reply could not be read aloud', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'No voice is installed.' } }), {
        status: 503,
      })
    );
    render(<Probe />);
    await act(() => talk.speak('Hello.'));
    expect(talk.error).toBe('No voice is installed.');
    expect(talk.state).toBe('idle');
  });

  it('remembers that replies should stay silent', () => {
    render(<Probe />);
    expect(talk.speakReplies).toBe(true);
    act(() => talk.toggleSpeakReplies());
    cleanup();
    render(<Probe />);
    expect(talk.speakReplies).toBe(false);
  });
});
