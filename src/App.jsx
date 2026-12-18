import React, { useState, useRef, useCallback } from 'react';
import { generatePuzzle } from './engine/generator.js';
import BlueprintCard from './components/BlueprintCard.jsx';

const DIFF_OPTIONS = [
  { value: 'mix', label: 'Mix' },
  { value: 1, label: '★' },
  { value: 2, label: '★★' },
  { value: 3, label: '★★★' },
];

export default function App() {
  const [difficulty, setDifficulty] = useState('mix');
  const recentSignaturesRef = useRef(new Set());

  const createNext = useCallback((diffSetting) => {
    const targetDiff =
      diffSetting === 'mix'
        ? [1, 2, 3][Math.floor(Math.random() * 3)]
        : diffSetting;

    const puzzle = generatePuzzle(targetDiff, recentSignaturesRef.current);
    if (puzzle) {
      recentSignaturesRef.current.add(puzzle.signature);
      if (recentSignaturesRef.current.size > 40) {
        const first = recentSignaturesRef.current.values().next().value;
        recentSignaturesRef.current.delete(first);
      }
    }
    return puzzle;
  }, []);

  const [deck, setDeck] = useState(() => ({
    history: [createNext('mix')],
    index: 0,
  }));
  const [flipped, setFlipped] = useState(false);

  const currentPuzzle = deck.history[deck.index];

  const handleNewCard = () => {
    const next = createNext(difficulty);
    if (!next) return;
    setDeck((prev) => {
      const updated = [...prev.history.slice(0, prev.index + 1).slice(-29), next];
      return {
        history: updated,
        index: updated.length - 1,
      };
    });
    setFlipped(false);
  };

  const handlePrevCard = () => {
    setDeck((prev) =>
      prev.index > 0 ? { ...prev, index: prev.index - 1 } : prev
    );
    setFlipped(false);
  };

  const handleSelectDifficulty = (val) => {
    setDifficulty(val);
    const next = createNext(val);
    if (!next) return;
    setDeck((prev) => {
      const updated = [...prev.history.slice(0, prev.index + 1).slice(-29), next];
      return {
        history: updated,
        index: updated.length - 1,
      };
    });
    setFlipped(false);
  };

  return (
    <div className="box-shell">
      <header className="cover-header">
        <div className="brand-lockup">
          <h1 className="team3-wordmark">
            TEAM<span className="wordmark-three">3</span>
          </h1>
          <span className="mode-badge">3v3</span>
        </div>

        <nav className="diff-bar" aria-label="Difficulty">
          {DIFF_OPTIONS.map((opt) => (
            <button
              key={String(opt.value)}
              type="button"
              className={`diff-pill ${difficulty === opt.value ? 'active' : ''}`}
              onClick={() => handleSelectDifficulty(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="stage">
        <BlueprintCard
          puzzle={currentPuzzle}
          flipped={flipped}
          onToggleFlip={() => setFlipped((f) => !f)}
        />
      </main>

      <footer className="action-bar">
        <button
          type="button"
          className="btn-comic btn-secondary"
          onClick={handlePrevCard}
          disabled={deck.index === 0}
          aria-label="Previous card"
        >
          ←
        </button>

        <button
          type="button"
          className="btn-comic btn-primary"
          onClick={handleNewCard}
        >
          New Blueprint
        </button>

        <button
          type="button"
          className="btn-comic btn-secondary"
          onClick={() => setFlipped((f) => !f)}
        >
          {flipped ? 'Reveal' : 'Hide'}
        </button>
      </footer>
    </div>
  );
}
