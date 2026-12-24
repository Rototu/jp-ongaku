import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, outbox } from './lib/api';
import { useAsync } from './lib/useAsync';
import { usePhone, usePhoneClass } from './lib/usePhone';
import { useBackToClose } from './lib/useBackToClose';
import { ShellProvider, type Command } from './lib/shell';
import { CommandPalette } from './components/CommandPalette';
import { WaitingNote } from './components/WaitingNote';
import { CardsIcon, ChartIcon, DiscIcon, GearIcon, HomeIcon, MenuIcon } from './components/icons';
import { Library } from './views/Library';
import { SongView } from './views/SongView';
import { Review, type ReviewOptions } from './views/Review';
import { Dashboard } from './views/Dashboard';
import { Settings } from './views/Settings';
import { Today } from './views/Today';

type View =
  | { name: 'today' }
  | { name: 'library' }
  | { name: 'song'; songId: number; stage?: boolean }
  | { name: 'review'; options: ReviewOptions }
  | { name: 'progress' }
  | { name: 'settings' };

/** Serialises a view into the URL hash so reloads and back/forward work. */
function toHash(view: View): string {
  switch (view.name) {
    case 'song':
      return `#/song/${view.songId}${view.stage ? '/stage' : ''}`;
    case 'review':
      // The card budget belongs in the hash with everything else: navigating sets
      // the hash, the hashchange listener parses it straight back, and anything
      // left out of the URL is dropped a tick after the session starts — which is
      // how a 5-minute set used to reopen itself as the default 30 cards.
      return `#/review${view.options.songId ? `/song/${view.options.songId}` : ''}${
        view.options.leeches ? '/leeches' : ''
      }${view.options.spelling ? '/spelling' : ''}${view.options.kinds?.length ? `/kinds/${view.options.kinds.join(',')}` : ''}${
        view.options.limit ? `/limit/${view.options.limit}` : ''
      }`;
    case 'library':
      return '#/songs';
    case 'progress':
      return '#/progress';
    case 'settings':
      return '#/settings';
    default:
      return '#/';
  }
}

function fromHash(hash: string): View {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'song' && parts[1]) {
    const songId = Number(parts[1]);
    return parts[2] === 'stage'
      ? { name: 'song', songId, stage: true }
      : { name: 'song', songId };
  }
  if (parts[0] === 'review') {
    const options: ReviewOptions = {};
    for (let i = 1; i < parts.length; i++) {
      if (parts[i] === 'song' && parts[i + 1]) options.songId = Number(parts[++i]);
      else if (parts[i] === 'leeches') options.leeches = true;
      else if (parts[i] === 'spelling') options.spelling = true;
      else if (parts[i] === 'kinds' && parts[i + 1]) {
        options.kinds = parts[++i].split(',') as ReviewOptions['kinds'];
      } else if (parts[i] === 'limit' && parts[i + 1]) {
        const limit = Number(parts[++i]);
        if (Number.isFinite(limit) && limit > 0) options.limit = Math.min(limit, 200);
      }
    }
    return { name: 'review', options };
  }
  if (parts[0] === 'songs' || parts[0] === 'library') return { name: 'library' };
  if (parts[0] === 'progress') return { name: 'progress' };
  if (parts[0] === 'settings') return { name: 'settings' };
  return { name: 'today' };
}

const PAGE_TITLES: Record<View['name'], string> = {
  today: 'Today',
  library: 'Songs',
  song: 'Song',
  review: 'Review',
  progress: 'Progress',
  settings: 'Settings',
};

export function App() {
  usePhoneClass();
  const phone = usePhone();
  const [view, setView] = useState<View>(() => fromHash(window.location.hash));
  const stats = useAsync(() => api.stats(), []);
  const health = useAsync(() => api.health(), []);
  const songs = useAsync(() => api.songs(), []);
  useEffect(() => outbox.onSent(stats.reload), [stats.reload]);
  useEffect(health.reload, [health.reload, view.name]);

  /**
   * The sidebar block belongs to whatever is on screen, so the shell leaves it an
   * empty element and the view portals into it. Held as state only so the first
   * render after the ref lands passes it down.
   */
  const [railSlot, setRailSlot] = useState<HTMLElement | null>(null);
  const [viewCommands, setViewCommands] = useState<Command[]>([]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  /** One-shot message from an import, shown on the song page it produced. */
  const [flash, setFlash] = useState<string | null>(null);
  /** True when this session pushed the /stage entry, so closing can go back. */
  const stageOpenedRef = useRef(false);
  const { close } = useBackToClose(phone && paletteOpen, () => setPaletteOpen(false));

  const go = useCallback((next: View) => {
    window.location.hash = toHash(next);
    setView(next);
  }, []);

  /**
   * Opens Stage on its own history entry so Back closes it. Closing goes back
   * through that entry when this session pushed it; a deep link or reload lands
   * here without one, so it replaces the stage entry with the plain song URL.
   */
  const setStage = useCallback(
    (songId: number, open: boolean) => {
      if (open) {
        stageOpenedRef.current = true;
        go({ name: 'song', songId, stage: true });
        return;
      }
      if (stageOpenedRef.current) {
        stageOpenedRef.current = false;
        history.back();
        return;
      }
      history.replaceState(null, '', `#/song/${songId}`);
      setView({ name: 'song', songId });
    },
    [go],
  );

  useEffect(() => {
    const onHash = () => {
      const next = fromHash(window.location.hash);
      if (!(next.name === 'song' && next.stage)) stageOpenedRef.current = false;
      setView(next);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // ⌘K / Ctrl-K anywhere. Bound on window so it works with the lyrics focused.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const due = stats.data?.dueNow ?? 0;
  const leeches = stats.data?.leeches ?? 0;
  const library = songs.data?.songs ?? [];

  const commands = useMemo<Command[]>(() => {
    const nav: Command[] = [
      { id: 'go-today', label: 'Today', where: 'Go', run: () => go({ name: 'today' }) },
      { id: 'go-songs', label: 'Songs', where: 'Go', run: () => go({ name: 'library' }) },
      { id: 'go-progress', label: 'Progress', where: 'Go', run: () => go({ name: 'progress' }) },
      { id: 'go-settings', label: 'Settings', where: 'Go', run: () => go({ name: 'settings' }) },
      {
        id: 'review-all',
        label: due > 0 ? `Review ${due} due cards` : 'Review (nothing due — go ahead anyway)',
        where: 'Review',
        run: () => go({ name: 'review', options: {} }),
      },
      {
        id: 'review-leeches',
        label: `Drill ${leeches} trouble card${leeches === 1 ? '' : 's'}`,
        where: 'Review',
        run: () => go({ name: 'review', options: { leeches: true, title: 'Trouble drill' } }),
      },
      {
        id: 'review-kana',
        label: 'Katakana drill',
        where: 'Review',
        run: () => go({ name: 'review', options: { kinds: ['kana'], title: 'Katakana drill' } }),
      },
      {
        id: 'review-recall',
        label: 'Recall only — English to Japanese',
        where: 'Review',
        run: () =>
          go({ name: 'review', options: { kinds: ['recall'], title: 'Recall' } }),
      },
      {
        id: 'review-listening',
        label: 'Listening only',
        where: 'Review',
        run: () =>
          go({ name: 'review', options: { kinds: ['listening'], title: 'Listening' } }),
      },
    ];

    const songCommands: Command[] = library.map((song) => ({
      id: `song-${song.id}`,
      label: `${song.title} — ${song.artist}`,
      where: 'Open song',
      run: () => go({ name: 'song', songId: song.id }),
    }));

    return [...viewCommands, ...nav, ...songCommands];
  }, [viewCommands, library, due, leeches, go]);

  const llmOn = health.data?.llm.available ?? false;
  const onlineCopy = health.data?.onlineCopy;
  const showTabs = phone && view.name !== 'song' && view.name !== 'review';
  const tabs = (
    <>
      <NavItem icon={<HomeIcon />} label="Today" active={view.name === 'today'} onClick={() => go({ name: 'today' })} />
      <NavItem
        icon={<DiscIcon />}
        label="Songs"
        active={view.name === 'library' || view.name === 'song'}
        onClick={() => go({ name: 'library' })}
      />
      <NavItem
        icon={<CardsIcon />}
        label="Review"
        active={view.name === 'review'}
        badge={due > 0 && <span className="badge">{due}</span>}
        onClick={() => go({ name: 'review', options: {} })}
      />
      <NavItem
        icon={<ChartIcon />}
        label="Progress"
        active={view.name === 'progress'}
        badge={leeches > 0 && <span className="badge bad">{leeches}</span>}
        onClick={() => go({ name: 'progress' })}
      />
    </>
  );

  return (
    <div className={`app${showTabs ? ' ph-has-tabs' : ''}`}>
      {/* The review covers the window, so the sidebar must not take the keyboard. */}
      {!phone && view.name !== 'review' && (
        <aside className="sidebar">
          <div className="brand">
            <span className="note">
              <img src="/icons/icon-64.png" alt="" />
            </span>
            <div>
              <div className="name">jp-ongaku</div>
            </div>
          </div>

          <nav>
            {tabs}
            <NavItem icon={<GearIcon />} label="Settings" active={view.name === 'settings'} onClick={() => go({ name: 'settings' })} />
          </nav>

          <div className="rail-slot" ref={setRailSlot} />

          <div className="sidebar-foot">
            {!llmOn && <div className="status off">AI layer off</div>}
            {!!onlineCopy?.behindMinutes && <div className="status off">Online copy is behind</div>}
            <button className="hint" onClick={() => setPaletteOpen(true)}>
              <span className="kbd">⌘K</span> Search
            </button>
          </div>
        </aside>
      )}

      <main className={`main main-${view.name}`}>
        {/* The song page carries its own header with ⋯, so it skips this one. */}
        {showTabs && (
          <header className={view.name === 'today' ? 'ph-top ph-top-over' : 'ph-top'}>
            {view.name !== 'today' && <h1>{PAGE_TITLES[view.name]}</h1>}
            <button className="ph-menu" aria-label="Menu" onClick={() => setPaletteOpen(true)}>
              <MenuIcon />
            </button>
          </header>
        )}
        <ShellProvider railSlot={railSlot} onCommands={setViewCommands}>
          {view.name === 'today' && (
            <Today
              onReview={(options) => go({ name: 'review', options })}
              onOpenSong={(songId) => go({ name: 'song', songId })}
              onNewSong={() => go({ name: 'library' })}
            />
          )}

          {view.name === 'library' && (
            <Library
              onNotice={setFlash}
              onOpen={(songId) => {
                stats.reload();
                songs.reload();
                go({ name: 'song', songId });
              }}
              onChanged={() => {
                songs.reload();
                stats.reload();
              }}
            />
          )}

          {view.name === 'song' && (
            <SongView
              songId={view.songId}
              stage={view.stage === true}
              onStage={(open) => setStage(view.songId, open)}
              notice={flash}
              onNoticeSeen={() => setFlash(null)}
              onBack={() => go({ name: 'library' })}
              onStudy={(songId) => go({ name: 'review', options: { songId } })}
              onOpenCommands={() => setPaletteOpen(true)}
            />
          )}

          {view.name === 'review' && (
            <Review
              options={view.options}
              onDone={() => {
                stats.reload();
                go({ name: 'today' });
              }}
              onOpenSong={(songId) => go({ name: 'song', songId })}
            />
          )}

          {view.name === 'progress' && (
            <Dashboard
              onReview={(options) => go({ name: 'review', options })}
              onOpenSong={(songId) => go({ name: 'song', songId })}
            />
          )}

          {view.name === 'settings' && <Settings />}
        </ShellProvider>
      </main>

      {showTabs && (
        <nav className="ph-tabs">
          {tabs}
          <button className="nav-item ph-tab-menu" onClick={() => setPaletteOpen(true)}>
            <MenuIcon />
            Menu
          </button>
        </nav>
      )}

      <WaitingNote />
      <CommandPalette
        commands={commands}
        open={paletteOpen}
        onClose={phone ? () => close() : () => setPaletteOpen(false)}
        autoFocus={!phone}
        onPick={phone ? (cmd) => close(cmd.run) : undefined}
      />
    </div>
  );
}

function NavItem({
  icon,
  label,
  active,
  badge,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  active: boolean;
  badge?: ReactNode;
  onClick: () => void;
}) {
  return (
    <button className="nav-item" aria-current={active ? 'page' : undefined} onClick={onClick}>
      {icon}
      {label}
      {badge}
    </button>
  );
}
