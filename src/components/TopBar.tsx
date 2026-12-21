import { Menu, Plus } from 'lucide-react';
import type { WorkspaceTab } from '../types/studio';

interface TopBarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onOpenNewProject: () => void;
  onToggleSidebar: () => void;
}

const TABS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: 'source', label: 'Source' },
  { id: 'analysis', label: 'Analysis' },
  { id: 'studio', label: 'Studio' },
  { id: 'assets', label: 'Assets' },
  { id: 'outputs', label: 'Outputs' },
];

export function TopBar({
  activeTab,
  onSelectTab,
  onOpenNewProject,
  onToggleSidebar,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 shrink-0 border-b border-zinc-800 bg-zinc-950/95 backdrop-blur-sm">
      <div className="flex h-14 items-center justify-between gap-4 md:gap-8 px-4 md:px-6">
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onToggleSidebar}
            aria-label="Toggle projects sidebar"
            className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-zinc-800 text-zinc-300 hover:bg-zinc-900 hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-amber-500 lg:hidden"
          >
            <Menu className="h-4 w-4" />
          </button>
          <span className="text-base font-semibold tracking-tight text-zinc-100 whitespace-nowrap shrink-0">
            Viral Shorts Studio
          </span>
        </div>

        <nav
          aria-label="Studio workflow"
          className="hidden md:flex h-full items-center gap-6"
        >
          {TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative inline-flex h-full items-center px-1 text-sm font-medium whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-amber-500 ${
                  isActive
                    ? 'text-amber-400'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {tab.label}
                {isActive ? (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-0.5 bg-amber-400"
                  />
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onOpenNewProject}
            className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-3 sm:px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Project</span>
          </button>
        </div>
      </div>

      {/* Mobile workflow tabs strip (keeps mobile header single-line and unclipped) */}
      <nav
        aria-label="Mobile studio workflow"
        className="flex md:hidden items-center gap-1 border-t border-zinc-800/80 px-3 overflow-x-auto"
      >
        {TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative px-3 py-2.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                isActive ? 'text-amber-400' : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {tab.label}
              {isActive ? (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-2 bottom-0 h-0.5 bg-amber-400"
                />
              ) : null}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
