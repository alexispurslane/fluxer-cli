// Test utility: seeded random input for property tests. A test names its seed,
// so a failure replays with the same input.

/** Returns a generator of numbers in [0, 1) that depends only on `seed` (mulberry32). */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Pieces of message text that a shell or a parser can mangle: quotes, dashes
// at the start of a line, Markdown, escapes, tabs, line breaks, combining
// marks, emoji and kaomoji.
const PIECES = [
  "a", "Z", "7", " ", "  ", "\t", "\n", "\n\n", "-", "--", "- item", "--flag", "'", '"', "`", "$HOME", "\\", "\\n",
  "EOF", "*bold*", "# heading", "> quote", "é", "é", "日本語", "🦊", "👩‍💻", "(=^･ω･^=)", "ʕ•ᴥ•ʔ", "¯\\_(ツ)_/¯",
];

/** Returns text of 1 to `maxPieces` random pieces that holds at least one character other than whitespace. */
export function randomMessageText(random: () => number, maxPieces = 12): string {
  for (;;) {
    const count = 1 + Math.floor(random() * maxPieces);
    let text = "";
    for (let i = 0; i < count; i++) text += PIECES[Math.floor(random() * PIECES.length)];
    if (text.trim() !== "") return text;
  }
}
