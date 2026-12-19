import { useState } from "react";
import { ComposerPage } from "./features/composer/ComposerPage";
import { RevealRoom } from "./features/reveal/RevealRoom";

export default function App() {
  const [page, setPage] = useState<"composer" | "reveal">("reveal");

  return (
    <div>
      <nav className="flex justify-center gap-3 py-5 px-4">
        <button
          onClick={() => setPage("composer")}
          className={`px-5 py-2 rounded-full text-sm font-semibold ${
            page === "composer"
              ? "bg-pine text-white"
              : "bg-white text-pine border border-line"
          }`}
        >
          Gift Composer
        </button>

        <button
          onClick={() => setPage("reveal")}
          className={`px-5 py-2 rounded-full text-sm font-semibold ${
            page === "reveal"
              ? "bg-pine text-white"
              : "bg-white text-pine border border-line"
          }`}
        >
          Christmas Reveal
        </button>
      </nav>

      {page === "reveal" ? (
        <RevealRoom />
      ) : (
        <main className="min-h-screen px-4 py-8 sm:px-6 sm:py-12">
          <ComposerPage roomId="room-winter-2026" />
        </main>
      )}
    </div>
  );
}