import { PageHeader } from '../components/frame/PageHeader';
import { Monitor, Moon, Sun } from '../components/icons';
import { useTheme, type Theme } from '../hooks/useTheme';

const LOOKS: Array<{
  value: Theme;
  label: string;
  detail: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { value: 'leo', label: 'Night', detail: 'Deep blue, easy on the eyes', icon: Moon },
  { value: 'light', label: 'Light', detail: 'The same look for bright rooms', icon: Sun },
  {
    value: 'system',
    label: 'Match Windows',
    detail: 'Night or light, as your PC is set',
    icon: Monitor,
  },
];

/** Settings → Appearance. */
export function LayoutConfigPage() {
  const { theme, setTheme } = useTheme();
  return (
    <div className="max-w-4xl">
      <PageHeader page="/settings/layout" />
      <div role="radiogroup" aria-label="Look" className="grid px-6 gap-3 sm:grid-cols-3">
        {LOOKS.map(({ value, label, detail, icon: Icon }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={theme === value}
            onClick={() => setTheme(value)}
            className={`flex flex-col gap-3 rounded-2xl border-2 p-5 text-left transition-colors ${
              theme === value
                ? 'border-primary bg-bg-tertiary'
                : 'border-border hover:border-primary/60'
            }`}
          >
            <Icon className="size-6 text-primary" />
            <span>
              <span className="block font-semibold">{label}</span>
              <span className="block text-sm text-text-muted">{detail}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
