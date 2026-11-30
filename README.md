# Rubik's Cube Solver — v4

Entry for [Build the best Rubik's Cube solver, 29 November 2026](https://make.fun/competitions/rubiks-cube-solver-01-run-20261129) on make.fun ($175, top 50 paid).

A from-scratch Kociemba two-phase solver in TypeScript (Node 22, zero dependencies).
It solves each cube in two phases — orientation/phase-1 search with pruning tables,
then phase-2 search — trying all 24 cube orientations (via conjugation) plus the
inverse scramble, and keeps the shortest valid solution found within a deterministic
node budget.

## Run

```sh
MAKEFUN_INPUT_DIR=<input-dir> MAKEFUN_OUTPUT_DIR=<output-dir> node main.ts
```

Reads `/input/<id>/cube.txt` for each instance and writes
`/output/<id>/solution.txt` (a move string in standard Singmaster notation).

## Local grade (practice set)

`grade-local --driver process`: **703.035 / 1,000,000**, 10/10 instances answered,
average 18.7 moves, slowest execution 13.4 s of the 60 s wall budget.

## License

MIT
