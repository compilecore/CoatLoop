import { useEffect, useState } from "react";

import type { RevealGift, RevealStatus } from "./types";

import {
  getRevealStatus,
  getMyGift,
  openMyGift,
  advanceRevealStage,
  getRevealProgress,
  getMySignature,
} from "./services/revealAPI";

export function RevealRoom() {
  const [status, setStatus] = useState<RevealStatus | null>(null);
  const [gift, setGift] = useState<RevealGift | null>(null);
  const [stage, setStage] = useState(0);
  const [sender, setSender] = useState("");
  const [serverOffset, setServerOffset] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Load gift and restore progress after refresh.
  useEffect(() => {
    async function load() {
      try {
        const [room, card, progress] = await Promise.all([
          getRevealStatus(),
          getMyGift(),
          getRevealProgress(),
        ]);

        setStatus(room);
        setGift(card);
        setStage(progress.stage);

        if (progress.stage >= 3) {
        const signature = await getMySignature();
        setSender(signature.senderName);
    }

        const offset =
          new Date(room.serverTime).getTime() - Date.now();

        setServerOffset(offset);
      } catch {
        setError("Unable to load your Christmas gift.");
      } finally {
        setLoading(false);
      }
    }

    load();

    // Refresh room progress every five seconds.
    const interval = setInterval(async () => {
      try {
        const updated = await getRevealStatus();
        setStatus(updated);

        setServerOffset(
          new Date(updated.serverTime).getTime() - Date.now()
        );
      } catch {
        // Keep the last successful room status.
      }
    }, 5000);

    return () => clearInterval(interval);
  }, []);

  // Countdown based on server time offset.
  useEffect(() => {
    if (!status) return;

    const update = () => {
      const difference =
        new Date(status.revealAt).getTime() -
        (Date.now() + serverOffset);

      setRemaining(Math.max(0, difference));
    };

    update();

    const timer = setInterval(update, 1000);

    return () => clearInterval(timer);
  }, [status, serverOffset]);

  async function nextStep() {
    try {
      setError("");

      if (stage === 0) {
        await openMyGift();
        setStage(1);
        await advanceRevealStage(1);
      } else if (stage === 1) {
        setStage(2);
        await advanceRevealStage(2);
      } else if (stage === 2) {
        const signature = await getMySignature();
        setSender(signature.senderName);
        setStage(3);
        await advanceRevealStage(3);
      }
    } catch {
      setError("Something went wrong. Please try again.");
    }
  }

  const unlocked = remaining <= 0;

  const progress =
    status && status.totalGifts > 0
      ? Math.round(
          (status.openedCount / status.totalGifts) * 100
        )
      : 0;

  const days = Math.floor(remaining / 86400000);
  const hours = Math.floor((remaining / 3600000) % 24);
  const minutes = Math.floor((remaining / 60000) % 60);
  const seconds = Math.floor((remaining / 1000) % 60);

  if (loading) {
    return (
      <main className="min-h-screen grid place-items-center text-pine">
        <p className="text-xl font-serif">
          Preparing your Christmas surprise...
        </p>
      </main>
    );
  }

  if (error && !gift) {
    return <p className="p-10 text-center">{error}</p>;
  }

  if (!status || !gift) return null;

  return (
    <main className="min-h-screen px-4 py-10 sm:px-8">
      <div className="mx-auto max-w-5xl">

        {/* Header */}
        <header className="text-center mb-10">
          <p className="text-berry uppercase tracking-[0.3em] text-xs font-bold">
            A little Christmas magic
          </p>

          <h1 className="font-serif text-4xl sm:text-6xl text-pine mt-4">
            The Christmas Reveal
          </h1>

          <p className="text-muted mt-3">
            Some memories deserve to be unwrapped.
          </p>
        </header>

        {/* Countdown */}
        <section className="bg-pine text-white rounded-3xl p-7 sm:p-10 text-center shadow-xl">
          <p className="uppercase tracking-[0.25em] text-xs text-amber-200">
            {unlocked ? "The moment has arrived" : "Until the big reveal"}
          </p>

          {unlocked ? (
            <h2 className="font-serif text-3xl mt-5">
              It's time to unwrap your surprise! 🎄
            </h2>
          ) : (
            <div className="grid grid-cols-4 gap-3 mt-7 max-w-xl mx-auto">
              {[
                [days, "Days"],
                [hours, "Hours"],
                [minutes, "Minutes"],
                [seconds, "Seconds"],
              ].map(([value, label]) => (
                <div
                  key={label}
                  className="bg-white/10 rounded-2xl py-4"
                >
                  <p className="text-3xl sm:text-4xl font-serif">
                    {String(value).padStart(2, "0")}
                  </p>
                  <p className="text-xs text-amber-100 mt-2">
                    {label}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Group Progress */}
        <section className="bg-paper border border-line rounded-2xl p-6 mt-6">
          <div className="flex justify-between items-center mb-3">
            <h2 className="font-semibold text-ink">
              Christmas room progress
            </h2>

            <span className="text-pine font-bold">
              {status.openedCount} / {status.totalGifts} opened
            </span>
          </div>

          <div className="h-3 bg-line rounded-full overflow-hidden">
            <div
              className="h-full bg-pine rounded-full transition-all duration-500"
              style={{ width: `${progress}%` }}
            />
          </div>

          <p className="text-muted text-sm mt-3">
            Every gift holds a different memory. ❤️
          </p>
        </section>

        {/* Gift area */}
        <section className="bg-paper border border-line rounded-3xl mt-6 p-6 sm:p-12 text-center shadow-sm">

          <p className="text-berry uppercase text-xs tracking-[0.25em] font-bold">
            Your personal keepsake
          </p>

          {/* Stage 0: Envelope */}
          {stage === 0 && (
            <div className="py-10">
              <div className="text-8xl mb-7 animate-bounce">
                💌
              </div>

              <h2 className="font-serif text-3xl text-pine">
                A gift made just for you
              </h2>

              <p className="text-muted max-w-md mx-auto mt-4">
                Someone has taken the time to collect a memory,
                write a letter and create something special.
              </p>

              <button
                onClick={nextStep}
                disabled={!unlocked}
                className="mt-9 px-9 py-4 rounded-full bg-berry text-white font-semibold hover:bg-red-900 disabled:opacity-40 disabled:cursor-not-allowed transition"
              >
                {unlocked ? "Open your envelope ✨" : "Waiting for reveal day"}
              </button>
            </div>
          )}

          {/* Stage 1: Photograph */}
          {stage === 1 && (
            <div className="py-8">
              <p className="text-gold text-sm uppercase tracking-widest">
                Step 1 of 3
              </p>

              <h2 className="font-serif text-3xl text-pine mt-4">
                A memory captured forever
              </h2>

              {gift.photoUrl ? (
                <img
                  src={gift.photoUrl}
                  alt="A shared memory"
                  className="max-h-80 mx-auto mt-7 rounded-2xl shadow-lg object-contain"
                />
              ) : (
                <div className="max-w-md mx-auto mt-7 rounded-2xl bg-cream border border-line p-12">
                  <span className="text-7xl">📸</span>
                  <p className="text-muted mt-4">
                    A photograph of a special memory.
                  </p>
                  <p className="text-xs text-muted mt-2">
                    Demo placeholder – connect the private S3 image URL.
                  </p>
                </div>
              )}

              <button
                onClick={nextStep}
                className="mt-9 px-9 py-4 rounded-full bg-pine text-white font-semibold hover:bg-pine-dark transition"
              >
                Read the letter →
              </button>
            </div>
          )}

          {/* Stage 2: Letter */}
          {stage === 2 && (
            <div className="py-8">
              <p className="text-gold text-sm uppercase tracking-widest">
                Step 2 of 3
              </p>

              <h2 className="font-serif text-3xl text-pine mt-4">
                {gift.title}
              </h2>

              <div className="max-w-2xl mx-auto bg-cream border border-line rounded-xl p-7 sm:p-10 mt-7 text-left shadow-inner">
                <p className="font-serif text-xl text-ink leading-9 whitespace-pre-line">
                  {gift.letter}
                </p>

                <p className="text-right text-berry text-2xl mt-8">
                  With love ❤️
                </p>
              </div>

              {gift.audioUrl && (
                <div className="mt-6">
                  <p className="text-sm text-muted mb-2">
                    A voice note for you
                  </p>
                  <audio controls src={gift.audioUrl} />
                </div>
              )}

              <button
                onClick={nextStep}
                className="mt-9 px-9 py-4 rounded-full bg-pine text-white font-semibold hover:bg-pine-dark transition"
              >
                Reveal my Secret Santa 🎅
              </button>
            </div>
          )}

          {/* Stage 3: Signature */}
          {stage === 3 && (
            <div className="py-12">
              <p className="text-gold text-sm uppercase tracking-widest">
                Step 3 of 3
              </p>

              <div className="text-7xl mt-7">🎄</div>

              <h2 className="font-serif text-3xl sm:text-4xl text-pine mt-7">
                Your Secret Santa is...
              </h2>

              <div className="bg-cream border border-gold rounded-2xl p-9 max-w-lg mx-auto mt-8">
                <p className="font-serif text-4xl text-berry">
                  {sender}
                </p>

                <p className="text-muted mt-4">
                  Someone who wanted to make you smile this Christmas. ❤️
                </p>
              </div>

              <p className="text-gold text-lg mt-8">
                Merry Christmas! ✨
              </p>
            </div>
          )}

          {error && (
            <p className="text-berry text-sm mt-5" role="alert">
              {error}
            </p>
          )}
        </section>

        <footer className="text-center text-muted text-sm mt-8">
          Made with love, memories and a little Christmas magic.
        </footer>

      </div>
    </main>
  );
}