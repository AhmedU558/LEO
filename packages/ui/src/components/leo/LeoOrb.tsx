import type { CSSProperties, KeyboardEvent } from 'react';
import type { VoiceSessionStatus } from '../../types/leo';

export type OrbState = 'offline' | 'idle' | 'listening' | 'thinking' | 'speaking' | 'error';

export function orbStateFor(status: VoiceSessionStatus): OrbState {
  switch (status) {
    case 'connected':
      return 'idle';
    case 'listening':
    case 'recording':
      return 'listening';
    case 'connecting':
    case 'processing':
      return 'thinking';
    case 'speaking':
      return 'speaking';
    case 'error':
      return 'error';
    default:
      return 'offline';
  }
}

/** Accent per state, shared with the waveform. Gold is LEO; blue is you talking. */
export const ORB_COLOR: Record<OrbState, string> = {
  offline: '#c79a55',
  idle: '#ffc65c',
  listening: '#8fb4ff',
  thinking: '#ffb13d',
  speaking: '#ffd98a',
  error: '#ff7a80',
};

const LABEL: Record<OrbState, string> = {
  offline: 'Asleep',
  idle: 'Standing by',
  listening: 'Listening',
  thinking: 'Thinking',
  speaking: 'Speaking',
  error: 'Attention',
};

const RING_MASK =
  'radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2px))';

interface LeoOrbProps {
  state: OrbState;
  /** Accessible name; describes what pressing does in this state. */
  label: string;
  disabled?: boolean;
  onPress: () => void;
  onRelease: () => void;
  onKeyDown: (e: KeyboardEvent) => void;
  onKeyUp: (e: KeyboardEvent) => void;
}

/**
 * LEO's core: the star Regulus, and the push-to-talk button (hold with pointer
 * or Space). An ember while asleep; it burns brighter as LEO wakes and speaks.
 */
export function LeoOrb({
  state,
  label,
  disabled,
  onPress,
  onRelease,
  onKeyDown,
  onKeyUp,
}: LeoOrbProps) {
  const color = ORB_COLOR[state];
  const active = state === 'listening' || state === 'speaking';

  return (
    <div className="flex flex-col items-center gap-3">
      <button
        type="button"
        aria-label={label}
        aria-pressed={state === 'listening'}
        disabled={disabled}
        onMouseDown={onPress}
        onMouseUp={onRelease}
        onMouseLeave={onRelease}
        onTouchStart={onPress}
        onTouchEnd={onRelease}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        className="group relative grid size-44 place-items-center rounded-full select-none touch-none cursor-pointer disabled:cursor-wait"
        style={{ color }}
      >
        {/* Corona */}
        <span
          aria-hidden
          className="absolute -inset-6 rounded-full blur-2xl transition-opacity duration-700 animate-leo-breathe motion-reduce:animate-none group-hover:opacity-80"
          style={{
            background: `radial-gradient(closest-side, ${color}, transparent)`,
            opacity: state === 'offline' ? 0.28 : 0.55,
          }}
        />
        {/* Orbit: one arc, faster while thinking */}
        <span
          aria-hidden
          className={`absolute inset-1 rounded-full motion-reduce:animate-none ${
            state === 'thinking' ? 'animate-leo-spin-fast' : 'animate-leo-spin'
          }`}
          style={{
            background: `conic-gradient(transparent 0deg, ${color} 110deg, transparent 112deg)`,
            mask: RING_MASK,
            WebkitMask: RING_MASK,
          }}
        />
        {/* Star: plasma turning inside a sphere */}
        <span
          aria-hidden
          className={`relative size-32 overflow-hidden rounded-full transition-[filter,scale] duration-500 group-hover:scale-105 motion-reduce:animate-none ${
            active ? 'animate-leo-pulse' : ''
          } ${state === 'offline' ? 'brightness-80 group-hover:brightness-100' : ''}`}
          style={{ boxShadow: `0 0 56px -4px ${color}`, background: color }}
        >
          <span
            className="absolute -inset-1/4 blur-md animate-leo-spin motion-reduce:animate-none"
            style={{
              background: `conic-gradient(from 40deg, #d9781e, ${color}, #ffe7b0, ${color}, #e08a2c, ${color}, #d9781e)`,
              animationDuration: state === 'thinking' ? '3s' : '12s',
            }}
          />
          <span
            className="absolute inset-2 rounded-[45%] opacity-50 mix-blend-overlay blur-md animate-leo-spin-reverse motion-reduce:animate-none"
            style={{
              background: 'conic-gradient(#fff, transparent 30%, #fff 55%, transparent 80%, #fff)',
            }}
          />
          <span className="absolute inset-0 rounded-full bg-[radial-gradient(circle_at_34%_28%,rgb(255_250_235/0.8),transparent_34%)] shadow-[inset_0_-14px_30px_rgb(60_20_0/0.45)]" />
        </span>
      </button>
      <p
        className="text-sm font-semibold text-text-secondary dark:text-(--orb)"
        style={{ '--orb': color } as CSSProperties}
        aria-live="polite"
      >
        {LABEL[state]}
      </p>
    </div>
  );
}
