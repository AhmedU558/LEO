/**
 * PC Folders Page — choose which folders on this PC LEO may work in.
 */

import { useState, type FormEvent } from 'react';
import { pcFoldersApi } from '../api';
import { FolderOpen, Trash2 } from '../components/icons';
import { usePageData } from '../hooks/usePageData';

export function PcFoldersPage() {
  const { data, isLoading, error, refetch, setData } = usePageData(() => pcFoldersApi.list(), [], {
    errorMessage: 'Could not load your folders.',
  });
  const [path, setPath] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const folders = data?.folders ?? [];

  const update = async (action: () => Promise<{ folders: string[] }>): Promise<boolean> => {
    setBusy(true);
    setProblem(null);
    try {
      setData(await action());
      return true;
    } catch (err) {
      setProblem(err instanceof Error ? err.message : 'That did not work. Try again.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (path.trim() && (await update(() => pcFoldersApi.add(path)))) setPath('');
  };

  return (
    <div className="flex flex-col h-full overflow-y-auto">
      <header className="px-6 py-4 border-b border-border dark:border-dark-border">
        <h2 className="text-lg font-semibold text-text-primary dark:text-dark-text-primary">
          PC Folders
        </h2>
        <p className="text-sm text-text-muted dark:text-dark-text-muted">
          LEO can only use the folders you add here.
        </p>
      </header>

      <div className="p-6 max-w-2xl w-full space-y-6">
        <form onSubmit={add} className="space-y-2">
          <label
            htmlFor="pc-folder"
            className="block text-sm font-medium text-text-primary dark:text-dark-text-primary"
          >
            Add a folder
          </label>
          <div className="flex gap-2">
            <input
              id="pc-folder"
              value={path}
              onChange={(e) => setPath(e.target.value)}
              placeholder="C:\Users\you\Documents\Invoices"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={problem !== null}
              aria-describedby="pc-folder-help"
              className="flex-1 min-w-0 px-3 py-2 text-sm rounded-lg border border-border dark:border-dark-border bg-bg-secondary dark:bg-dark-bg-secondary text-text-primary dark:text-dark-text-primary focus:outline-none focus:ring-2 focus:ring-primary/50"
            />
            <button
              type="submit"
              disabled={busy || !path.trim()}
              className="px-4 py-2 text-sm rounded-lg bg-primary hover:bg-primary-dark text-white transition-colors disabled:opacity-50"
            >
              Add folder
            </button>
          </div>
          <p
            id="pc-folder-help"
            className="text-xs text-text-muted dark:text-dark-text-muted leading-relaxed"
          >
            In File Explorer, right-click the folder, choose &ldquo;Copy as path&rdquo;, and paste
            it here.
          </p>
          {problem && (
            <p role="alert" className="text-sm text-error">
              {problem}
            </p>
          )}
        </form>

        <section aria-label="Folders LEO may use">
          {error ? (
            <div className="text-sm text-error">
              {error}{' '}
              <button onClick={() => void refetch()} className="underline">
                Try again
              </button>
            </div>
          ) : isLoading ? (
            <p className="text-sm text-text-muted dark:text-dark-text-muted">Loading…</p>
          ) : folders.length === 0 ? (
            <p className="text-sm text-text-muted dark:text-dark-text-muted">
              No folders yet, so LEO cannot see any files on your PC.
            </p>
          ) : (
            <ul className="divide-y divide-border dark:divide-dark-border rounded-lg border border-border dark:border-dark-border">
              {folders.map((folder) => (
                <li key={folder} className="flex items-center gap-3 px-4 py-3">
                  <FolderOpen className="w-4 h-4 shrink-0 text-primary" />
                  <span className="flex-1 min-w-0 break-all text-sm text-text-primary dark:text-dark-text-primary">
                    {folder}
                  </span>
                  <button
                    onClick={() => void update(() => pcFoldersApi.remove(folder))}
                    disabled={busy}
                    aria-label={`Stop LEO using ${folder}`}
                    title="Stop LEO using this folder"
                    className="p-1.5 rounded-lg text-text-muted hover:text-error hover:bg-error/10 transition-colors disabled:opacity-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="text-sm text-text-secondary dark:text-dark-text-secondary space-y-2 leading-relaxed">
          <p>
            LEO reads files in these folders without asking. What it reads is sent to the AI model
            you picked, and free models may keep it.
          </p>
          <p>
            It asks before every change and every command. Files it deletes go to the Recycle Bin.
            It does not open password or key files.
          </p>
          <p>
            A command starts in the folder, but once you approve it, it can reach anything on your
            PC. Only approve commands you understand.
          </p>
          <p>Removing a folder here does not delete anything on your PC.</p>
        </section>
      </div>
    </div>
  );
}
