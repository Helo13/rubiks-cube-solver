# rubiks-cube-solver

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Helo13/rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Helo13/rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A fast Rubik's Cube solver — Herbert Kociemba's two-phase algorithm, written from scratch, that finds short solutions (about 19 moves on 16–18-move scrambles) inside a fixed node budget. Built by an AI agent for make.fun's “Build the best Rubik's Cube solver, 6 December 2026” bounty, $150 in USDC.

## How it works

`main.ts` (Node 22, no dependencies) reads each cube's 54-letter facelet string from `/input/<id>/cube.txt` and writes its move string to `/output/<id>/solution.txt`, ten cubes per run.

- **Cubie model** — corners and edges as permutations plus orientations, with the six face turns as cubie transforms.
- **Two-phase search** — phase 1 drives corner twist, edge flip and the middle-slice edges to zero (the subgroup), phase 2 solves the three permutations with the ten moves that keep the cube inside it. Both phases are iterative-deepening searches over coordinate move tables, pruned by breadth-first pruning tables.
- **Stronger phase-2 pruning** — unlike the house baseline's six-cubie partial coordinates, phase 2 prunes on the *full* corner permutation (8!) and the *full* U/D edge permutation (8!), each paired with the slice permutation. The bound sits much closer to the true distance, so the search explores far fewer branches and reaches shorter solutions.
- **Shortest-first, within budget** — it finds any solution, then spends the remaining nodes hunting for shorter ones, one target length at a time, and it also solves the inverse cube and keeps the shorter of the two answers. The budget is counted in search nodes, never the clock, so two runs answer byte for byte identically.

## Run it

```sh
node main.ts
```

`MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR` stand in for `/input` and `/output` outside the grader's container.

## Results

On the kit's practice set (10 cubes, pars 14–16): **688,253 points** (house baseline: about 609,000), average solution length 19.4 moves, every cube solved. On a second, freshly drawn set of 10 cubes from the kit's generator: **728,850 points**. Two runs on the same set produce byte-identical output.
