import { useMemo, useState } from 'react';
import { ComposerPage } from './features/composer/ComposerPage';
import { getSessionToken, USE_MOCK } from './features/composer/composerApi';
import { LiveMatchingPage } from './features/matching/LiveMatchingPage';
import { matchingApi } from './features/matching/matchingApi';
import { MatchingPage } from './features/matching/MatchingPage';
import { RevealRoom } from './features/reveal/RevealRoom';
import { getIdToken, signOut } from './features/auth/auth';
import { SignIn } from './features/auth/SignIn';

type Page = 'matching' | 'composer' | 'reveal';

export default function App() {
  const query = new URLSearchParams(window.location.search);
  const roomId =
    query.get('roomId')?.trim() ||
    import.meta.env.VITE_ROOM_ID ||
    'room-winter-2026';

  const [page, setPage] = useState<Page>('matching');
  const [editing, setEditing] = useState('');
  const [signedIn, setSignedIn] = useState(() => !!getIdToken());

  // ?demo=1 keeps the offline demo data; otherwise a configured API means "sign in first".
  const needsAuth =
    !query.has('demo') && (!USE_MOCK || Boolean(import.meta.env.VITE_API_BASE_URL));

  const api = useMemo(
    () => matchingApi(import.meta.env.VITE_API_BASE_URL ?? '', roomId, getSessionToken),
    [roomId]
  );

  const tabClass = (active: boolean) =>
    `rounded-full px-4 py-2 text-sm font-medium transition ${
      active ? 'bg-stone-900 text-white' : 'bg-stone-200 text-stone-800 hover:bg-stone-300'
    }`;

  if (needsAuth && !signedIn) return <SignIn onDone={() => setSignedIn(true)} />;

  return (
    <div>
      <nav className="flex flex-wrap justify-center gap-3 px-4 py-5">
        <button className={tabClass(page === 'matching')} onClick={() => { setPage('matching'); setEditing(''); }}>
          My Match
        </button>
        <button className={tabClass(page === 'composer')} onClick={() => { setPage('composer'); setEditing(''); }}>
          Gift Composer
        </button>
        <button className={tabClass(page === 'reveal')} onClick={() => { setPage('reveal'); setEditing(''); }}>
          Christmas Reveal
        </button>
        {needsAuth && (
          <button className={tabClass(false)} onClick={() => { signOut(); setSignedIn(false); }}>
            Sign out
          </button>
        )}
      </nav>

      {page === 'reveal' ? (
        <RevealRoom key={roomId} roomId={roomId} />
      ) : USE_MOCK ? (
        page === 'matching' ? (
          <MatchingPage />
        ) : (
          <main className="min-h-screen px-4 py-8 sm:px-6 sm:py-12">
            <ComposerPage roomId={roomId} />
          </main>
        )
      ) : page === 'composer' || editing ? (
        <main className="min-h-screen px-4 py-8 sm:px-6 sm:py-12">
          {editing && (
            <button className="mb-4 underline" onClick={() => setEditing('')}>
              Back to my match
            </button>
          )}
          <ComposerPage key={editing || roomId} roomId={roomId} />
        </main>
      ) : (
        <main className="min-h-screen px-4 py-8 sm:px-6 sm:py-12">
          <LiveMatchingPage key={roomId} api={api} open={setEditing} />
        </main>
      )}
    </div>
  );
}
