# STRATA

**Chess on three stacked levels, with an AI that taught itself.**

STRATA is a new chess variant: three 6×6 boards stacked on top of each other (Low, Mid, High), with pieces that move in 3D. Nobody had played it before, so there was no opening theory, no human games and no known piece values. The AI started out knowing only the rules and learned the game by playing against itself.

▶ **Play it in your browser:** https://skurjekar.github.io/strata-chess/

![Elo learning curve](assets/elo-curve.png)

## Features

- 3D board you can orbit and zoom (Three.js), plus a flat top-down view of each level
- Play against any generation of the AI, from the rules-only newborn to the full-strength engine
- Two-player mode on one screen, and an AI-vs-AI mode to watch
- Hints, undo, move list, evaluation bar
- One static HTML file, no server and no build step needed to play. Works on phones.

## Rules

The board is three 6×6 levels. A square is named by file, rank and level, so `c3H` is file c, rank 3 on the High level.

**Starting position** (White on ranks 1–2; Black mirrors it on ranks 5–6):

```
High   rank 1:  .  B  .  .  B  .      rank 2:  .  .  P  P  .  .
Mid    rank 1:  R  N  Q  K  N  R      rank 2:  P  P  P  P  P  P
Low    rank 1:  .  B  .  .  B  .      rank 2:  .  .  P  P  .  .
```

| Piece | Moves |
|---|---|
| Rook | Slides along the 6 straight lines: along files, along ranks, and straight up or down a level |
| Bishop | Slides along the 12 diagonals that change exactly two coordinates. Each bishop stays on one colour |
| Queen | Slides in all 26 directions, including the 8 "corner" diagonals through all three dimensions |
| King | One step in any of the 26 directions |
| Knight | Leaps 2 along one axis and 1 along another: 24 possible jumps |
| Pawn | One step forward on its own level (no double step). Captures one rank forward plus one file sideways, **or** one rank forward plus one level up or down. Promotes on the last rank of any level |

No castling, no en passant. Checkmate wins. Stalemate, threefold repetition, the 50-move rule and insufficient material are draws.

## How the AI learned

The engine is a classic alpha-beta searcher written in plain JavaScript (iterative deepening, principal variation search, transposition table, null-move pruning, late-move reductions, killer and history heuristics, quiescence search). It searches roughly 400,000 positions per second on a laptop, so the full-strength level (1M positions) takes about 2–3 seconds per move.

What it does **not** have is any human knowledge of the game. Its evaluation is a weighted sum of 36 features (material counts, centralisation, level, mobility, king safety, pawn structure), and at Generation 0 every weight is zero. Training then repeats one loop:

1. The current generation plays 1,200 games against itself (3,000 positions searched per move, 4 random opening moves for variety).
2. Every quiet position from those games is stored with the final result.
3. A logistic regression fits the 32 weights so the evaluation predicts who went on to win ("Texel tuning").
4. The fitted weights become the next generation.

Along the way it discovers piece values, king safety, pawn advancement and the value of the middle level on its own.

Training ran in two phases on one 10-core laptop:

- **Phase 1** (`train/train.mjs`, generations 1–12, 25 minutes): 32 features. Strength rose quickly and peaked at generation 6. Later generations drifted slightly weaker, which is visible as grey dots on the chart.
- **Phase 2** (`train/train2.mjs`, about 10 more minutes): restarted from generation 6 with four extra features (king exposure along 3D lines, undefended pieces for each side, pawn threats), deeper self-play (6,000 positions per move) and **gating**: a candidate only becomes the next generation if it scores at least 55% against the current best in 200 games. Generations 13 and 14 passed; two later candidates did not.

Earlier generations simply have weight 0 for the four new features, so every generation runs on the same engine.

## How Elo was measured

Every generation played paired matches (each opening twice, colours swapped) against the one, two and four generations before it (and phase-2 generations against their parent), all at the same budget of 3,000 positions per move. The strongest generation was then also played at 30k, 300k and 1M positions per move, each against the rung below. Ratings are a maximum-likelihood (Bradley–Terry) fit of all games, with Generation 0 pinned at 0.

These are ratings **within STRATA, relative to the rules-only newborn**. A brand-new game has no human rating pool, so the numbers are not FIDE ratings.

<!-- ELO -->
| Player | Training time | Elo | ± |
|---|---|---|---|
| Gen 0 | 0 min | 0 | 48 |
| Gen 1 | 3 min | 480 | 23 |
| Gen 2 | 5 min | 684 | 18 |
| Gen 3 | 7 min | 821 | 17 |
| Gen 4 | 10 min | 1012 | 16 |
| Gen 5 | 12 min | 1173 | 16 |
| Gen 6 | 14 min | 1228 | 12 |
| Gen 7 (not kept) | 16 min | 1224 | 14 |
| Gen 8 (not kept) | 18 min | 1199 | 13 |
| Gen 9 (not kept) | 20 min | 1160 | 14 |
| Gen 10 (not kept) | 22 min | 1168 | 13 |
| Gen 11 (not kept) | 23 min | 1157 | 15 |
| Gen 12 (not kept) | 25 min | 1119 | 16 |
| Gen 13 | 30 min | 1396 | 15 |
| Gen 14 | 35 min | 1490 | 21 |
| Gen 14 at 30,000 positions/move | 35 min | 2100 | 61 |
| Gen 14 at 300,000 positions/move | 35 min | 2573 | 55 |
| Gen 14 at 1,000,000 positions/move | 35 min | 2915 | 76 |

Total: 4,848 rated games. Raw results are in `train/out/matches.json`.
<!-- /ELO -->

## Reproduce it

Requires Node 18+ (training uses all CPU cores via worker threads) and Python 3 with matplotlib for the chart.

```bash
node train/train.mjs          # phase 1 self-play training, writes train/out/gen*.json
FROM=6 node train/train2.mjs  # phase 2 (richer features + gating) from the best phase-1 generation
node train/elo.mjs            # Elo tournament, writes train/out/ratings.json
python3 train/plot_elo.py     # draws assets/elo-curve.png
node build.mjs                # bundles index.html
```

Settings can be changed with environment variables, e.g. `GENS=20 PAIRS=1000 node train/train.mjs`.

## Project layout

```
index.html          the game (generated by build.mjs, open it or host it anywhere)
js/engine.js        rules, move generation, evaluation, search
src/app.js          3D board, flat boards, game flow
src/template.html   page layout and styles
train/              self-play training, Elo tournament, chart
vendor/             Three.js (MIT)
```

## License

MIT. Three.js is © three.js authors, MIT.
