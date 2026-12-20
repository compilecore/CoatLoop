import { useMemo, useState } from 'react';
import { ComposerPage } from './features/composer/ComposerPage';
import { getSessionToken, USE_MOCK } from './features/composer/composerApi';
import { LiveMatchingPage } from './features/matching/LiveMatchingPage';
import { matchingApi } from './features/matching/matchingApi';
import { MatchingPage } from './features/matching/MatchingPage';

export default function App() {
  const query = new URLSearchParams(window.location.search);
  const roomId = query.get('roomId')?.trim() ?? '';
  const [editing, setEditing] = useState('');
  const api = useMemo(() => matchingApi(import.meta.env.VITE_API_BASE_URL ?? '', roomId, getSessionToken), [roomId]);
  return (
    <main className="min-h-screen px-4 py-8 sm:px-6 sm:py-12">
      {USE_MOCK ? (
        import.meta.env.DEV && query.get('preview') === 'matching'
          ? <MatchingPage /> : <ComposerPage roomId="room-winter-2026" />
      ) : !roomId ? (
        <p className="text-center">Open your room link to view your exchange.</p>
      ) : editing ? (
        <>
          <button className="mb-4 underline" onClick={() => setEditing('')}>Back to my match</button>
          <ComposerPage key={editing} roomId={roomId} />
        </>
      ) : <LiveMatchingPage key={roomId} api={api} open={setEditing} />}
    </main>
  );
}
