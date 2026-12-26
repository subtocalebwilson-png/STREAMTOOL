import { useState, type ReactNode } from 'react';
import Studio from './studio/Studio';
import VideoMaker from './ai/VideoMaker';
import Connect from './connect/Connect';

type Tab = 'studio' | 'maker' | 'connect';

function IconStudio(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <rect x="2.5" y="6" width="13" height="12" rx="2.5" />
      <path d="M15.5 10.2 21 7.4v9.2l-5.5-2.8" />
    </svg>
  );
}

function IconMaker(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3l1.9 4.6L18.5 9l-4.6 1.9L12 15.5l-1.9-4.6L5.5 9l4.6-1.4L12 3z" />
      <path d="M18.5 15.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9.9-2.1z" />
    </svg>
  );
}

function IconConnect(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.2 1.2" />
      <path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2" />
    </svg>
  );
}

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'studio', label: 'Studio', icon: <IconStudio /> },
  { id: 'maker', label: 'AI Video', icon: <IconMaker /> },
  { id: 'connect', label: 'Connect', icon: <IconConnect /> },
];

export default function App() {
  const [tab, setTab] = useState<Tab>('studio');

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <span className="brand-rec" />
          </span>
          <div className="brand-text">
            <h1>STREAMTOOL</h1>
            <span className="tag">Mobile studio · 100% free · no credits</span>
          </div>
        </div>
      </header>

      <main className="main">
        {tab === 'studio' && <Studio onOpenConnect={() => setTab('connect')} />}
        {tab === 'maker' && <VideoMaker />}
        {tab === 'connect' && <Connect />}
      </main>

      <nav className="tabbar" aria-label="Main navigation">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={tab === t.id ? 'tab active' : 'tab'}
            onClick={() => setTab(t.id)}
            aria-current={tab === t.id ? 'page' : undefined}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
