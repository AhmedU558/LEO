import type { useTalk } from '../../hooks/useTalk';

type Talk = Pick<
  ReturnType<typeof useTalk>,
  'speakReplies' | 'toggleSpeakReplies' | 'wakeOn' | 'toggleWake' | 'voice' | 'chooseVoice'
>;

function Switch({
  label,
  detail,
  on,
  onToggle,
}: {
  label: string;
  detail: string;
  on: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={onToggle}
      className="flex items-center gap-3 text-left"
    >
      <span
        aria-hidden
        className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${on ? 'bg-heart' : 'bg-border'}`}
      >
        <span
          className={`size-4 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-4' : ''}`}
        />
      </span>
      <span>
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs text-text-muted">{detail}</span>
      </span>
    </button>
  );
}

/** How LEO listens and speaks. */
export function TalkMenu({ talk }: { talk: Talk }) {
  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
      <Switch
        label="Read replies aloud"
        detail="A long reply is shortened when spoken"
        on={talk.speakReplies}
        onToggle={talk.toggleSpeakReplies}
      />
      <Switch
        label="Listen for “Hey Leo”"
        detail="Checked on this PC only"
        on={talk.wakeOn}
        onToggle={talk.toggleWake}
      />
      <label className="text-sm font-medium">
        Voice
        <select
          value={talk.voice}
          onChange={(e) => talk.chooseVoice(e.target.value as Talk['voice'])}
          className="ml-2 rounded-lg border border-border bg-bg-primary px-2 py-1.5 text-sm font-normal"
        >
          <option value="local">Windows (offline)</option>
          <option value="local-gradium">Gradium (cloud)</option>
        </select>
      </label>
    </div>
  );
}
