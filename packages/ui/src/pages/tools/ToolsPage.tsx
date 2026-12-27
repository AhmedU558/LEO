import { PageHeader } from '../../components/frame/PageHeader';
import { useState, useEffect, useMemo } from 'react';
import { useSearchParams, useNavigate } from 'react-router';
import { Wrench, Code, Puzzle, Layers } from '../../components/icons';
import { toolsApi } from '../../api';
import type { GroupedTools, ToolItem } from './types';
import { CATEGORY_ORDER, CATEGORY_NAMES } from './constants';
import { ToolCard } from './ToolCard';
import { ToolDetailModal } from './ToolDetailModal';
import { LoadingSpinner } from '../../components/LoadingSpinner';
import { EmptyState } from '../../components/EmptyState';
import { PageHomeTab } from '../../components/PageHomeTab';

export function ToolsPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  type TabId = 'home' | 'tools';

  const tabParam = searchParams.get('tab') as TabId | null;
  const activeTab: TabId =
    tabParam && (['home', 'tools'] as string[]).includes(tabParam) ? tabParam : 'tools';
  const setTab = (tab: TabId) => {
    const params = new URLSearchParams(searchParams);
    params.set('tab', tab);
    navigate({ search: params.toString() }, { replace: true });
  };

  const [groupedTools, setGroupedTools] = useState<GroupedTools | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedTool, setSelectedTool] = useState<ToolItem | null>(null);
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(
    new Set(CATEGORY_ORDER)
  );
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    const fetchTools = async () => {
      try {
        const data = await toolsApi.listGrouped();
        setGroupedTools(data);
      } catch {
        // API client handles error reporting
      } finally {
        setIsLoading(false);
      }
    };
    fetchTools();
  }, []);

  const toggleCategory = (category: string) => {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  };

  const expandAll = () => setExpandedCategories(new Set(CATEGORY_ORDER));
  const collapseAll = () => setExpandedCategories(new Set());

  const filterTools = (tools: ToolItem[]) => {
    if (!searchQuery) return tools;
    const query = searchQuery.toLowerCase();
    return tools.filter(
      (t) => t.name.toLowerCase().includes(query) || t.description.toLowerCase().includes(query)
    );
  };

  const sortedCategories = useMemo(
    () =>
      groupedTools
        ? Object.entries(groupedTools.categories).sort(([a], [b]) => {
            const aIndex = CATEGORY_ORDER.indexOf(a);
            const bIndex = CATEGORY_ORDER.indexOf(b);
            return (aIndex === -1 ? 999 : aIndex) - (bIndex === -1 ? 999 : bIndex);
          })
        : [],
    [groupedTools, searchQuery]
  );

  const filteredTotal = useMemo(
    () => sortedCategories.reduce((sum, [, cat]) => sum + filterTools(cat.tools).length, 0),
    [sortedCategories]
  );

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <PageHeader
        page="/tools"
        note={
          <>
            {groupedTools
              ? `${groupedTools.totalTools} tools in ${Object.keys(groupedTools.categories).length} categories`
              : 'Loading...'}
          </>
        }
        guide={{
          open: activeTab === 'home',
          onToggle: () => setTab(activeTab === 'home' ? 'tools' : 'home'),
        }}
      >
        <div className="flex items-center gap-3">
          <input
            type="text"
            placeholder="Search tools..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="px-3 py-1.5 bg-bg-tertiary dark:bg-dark-bg-tertiary border border-border dark:border-dark-border rounded-lg text-sm text-text-primary dark:text-dark-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-primary/50 w-48"
          />
          <button
            onClick={expandAll}
            className="px-3 py-1.5 text-sm text-text-secondary dark:text-dark-text-secondary hover:bg-bg-tertiary dark:hover:bg-dark-bg-tertiary rounded-lg transition-colors"
          >
            Expand All
          </button>
          <button
            onClick={collapseAll}
            className="px-3 py-1.5 text-sm text-text-secondary dark:text-dark-text-secondary hover:bg-bg-tertiary dark:hover:bg-dark-bg-tertiary rounded-lg transition-colors"
          >
            Collapse All
          </button>
        </div>
      </PageHeader>

      {activeTab === 'home' && (
        <PageHomeTab
          title="Your AI's Toolbox"
          subtitle="Browse all available tools your AI can use — built-in, custom, plugin-provided, and skill-based."
          cta={{
            label: 'Browse Tools',
            icon: Wrench,
            onClick: () => setTab('tools'),
          }}
          features={[
            {
              icon: Wrench,
              title: 'Built-in Tools',
              description: 'Core tools for memory, tasks, notes, web search, and more.',
            },
            {
              icon: Code,
              title: 'Custom Tools',
              description: 'Write your own JavaScript tools that the AI can call.',
            },
            {
              icon: Puzzle,
              title: 'Plugin Tools',
              description: 'Tools provided by installed plugins and MCP servers.',
            },
            {
              icon: Layers,
              title: 'Tool Groups',
              description: 'Organize tools into logical groups for easier management.',
            },
          ]}
          steps={[
            {
              title: 'Browse available tools',
              detail: 'Explore tools by category and search by name.',
            },
            {
              title: 'Check tool capabilities',
              detail: 'View parameters, descriptions, and examples.',
            },
            { title: 'Enable or configure', detail: 'Toggle tool groups or add custom tools.' },
            {
              title: 'AI uses them automatically',
              detail: 'Your AI picks the right tool for each task.',
            },
          ]}
        />
      )}

      {activeTab === 'tools' && (
        <>
          {/* Content */}
          <div className="flex-1 overflow-y-auto p-6 animate-fade-in-up">
            {isLoading ? (
              <LoadingSpinner message="Loading tools..." />
            ) : !groupedTools || filteredTotal === 0 ? (
              <EmptyState
                icon={Wrench}
                title={searchQuery ? 'No tools match your search' : 'No tools available'}
                description={
                  searchQuery
                    ? 'Try a different search term.'
                    : 'Tools will appear here when configured.'
                }
              />
            ) : (
              <div className="space-y-4">
                {sortedCategories.map(([categoryId, category]) => {
                  const filteredTools = filterTools(category.tools);
                  if (filteredTools.length === 0) return null;
                  const isExpanded = expandedCategories.has(categoryId);

                  return (
                    <div
                      key={categoryId}
                      className="border border-border dark:border-dark-border rounded-xl overflow-hidden"
                    >
                      <button
                        onClick={() => toggleCategory(categoryId)}
                        className="w-full flex items-center justify-between px-4 py-3 bg-bg-secondary dark:bg-dark-bg-secondary hover:bg-bg-tertiary dark:hover:bg-dark-bg-tertiary transition-colors"
                      >
                        <div className="flex items-center gap-3">
                          <span className="text-xl">{category.info.icon}</span>
                          <div className="text-left">
                            <h3 className="font-medium text-text-primary dark:text-dark-text-primary">
                              {CATEGORY_NAMES[categoryId] || categoryId}
                            </h3>
                            <p className="text-xs text-text-muted dark:text-dark-text-muted">
                              {category.info.description}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 text-xs bg-primary/10 text-primary rounded-full">
                            {filteredTools.length} tools
                          </span>
                          <svg
                            className={`w-5 h-5 text-text-muted transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                            aria-hidden="true"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeWidth={2}
                              d="M19 9l-7 7-7-7"
                            />
                          </svg>
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="p-4 grid gap-3 md:grid-cols-2 lg:grid-cols-3 bg-bg-primary dark:bg-dark-bg-primary">
                          {filteredTools.map((tool) => (
                            <ToolCard
                              key={tool.name}
                              tool={tool}
                              onClick={() => setSelectedTool(tool)}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {selectedTool && (
        <ToolDetailModal tool={selectedTool} onClose={() => setSelectedTool(null)} />
      )}
    </div>
  );
}
