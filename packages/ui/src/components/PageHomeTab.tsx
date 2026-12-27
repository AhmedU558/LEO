import type { ComponentType, ReactNode } from 'react';
import { Info } from './icons';

type Icon = ComponentType<{ className?: string }>;

interface PageHomeTabProps {
  title: string;
  subtitle: string;
  /** Leads back to the page itself. */
  cta: { label: string; icon: Icon; onClick: () => void };
  features: Array<{ icon: Icon; title: string; description: string }>;
  steps: Array<{ title: string; detail: string }>;
  quickActions?: Array<{ icon: Icon; label: string; description: string; onClick: () => void }>;
  infoBox?: { icon: Icon; title: string; description: string };
  /** Extra section between the features and the steps. */
  children?: ReactNode;
}

/** A page's "How it works" text, opened from its header. */
export function PageHomeTab({
  title,
  subtitle,
  cta,
  features,
  steps,
  quickActions = [],
  infoBox,
  children,
}: PageHomeTabProps) {
  return (
    <div className="h-full overflow-y-auto px-6 py-6">
      <div className="max-w-3xl space-y-8">
        <div>
          <h2 className="text-xl font-semibold text-text-primary">{title}</h2>
          <p className="mt-1 max-w-prose text-text-secondary">{subtitle}</p>
        </div>

        {steps.length > 0 && (
          <section>
            <h3 className="mb-2 font-semibold text-text-primary">To start</h3>
            <ol className="space-y-3">
              {steps.map((step, i) => (
                <li key={step.title} className="flex gap-3 text-sm">
                  <span className="grid size-6 shrink-0 place-items-center rounded-full bg-bg-tertiary text-xs font-semibold text-text-secondary">
                    {i + 1}
                  </span>
                  <span>
                    <span className="block font-medium text-text-primary">{step.title}</span>
                    <span className="block text-text-muted">{step.detail}</span>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        )}

        {features.length > 0 && (
          <section>
            <h3 className="mb-2 font-semibold text-text-primary">What you can do</h3>
            <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
              {features.map((f) => (
                <div key={f.title} className="flex gap-3 text-sm">
                  <f.icon className="mt-0.5 size-4 shrink-0 text-primary" />
                  <div>
                    <dt className="font-medium text-text-primary">{f.title}</dt>
                    <dd className="text-text-muted">{f.description}</dd>
                  </div>
                </div>
              ))}
            </dl>
          </section>
        )}

        {children}

        {infoBox && (
          <p className="flex gap-3 rounded-xl bg-bg-secondary p-4 text-sm text-text-secondary">
            <Info className="mt-0.5 size-4 shrink-0 text-primary" />
            <span>
              <strong className="font-medium text-text-primary">{infoBox.title}</strong>{' '}
              {infoBox.description}
            </span>
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={cta.onClick}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-primary-dark"
          >
            <cta.icon className="size-4" />
            {cta.label}
          </button>
          {quickActions.map((action) => (
            <button
              key={action.label}
              type="button"
              title={action.description}
              onClick={action.onClick}
              className="inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-sm font-medium text-text-primary transition-colors hover:border-primary hover:text-primary"
            >
              <action.icon className="size-4" />
              {action.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
