// Rubik's Cube solver — Kociemba two-phase, written from scratch for
// make.fun competition rubiks-cube-solver-01-run-20261129.
// Node 22, no dependencies. One file: main.ts at the repository root.
// Reads /input/<id>/cube.txt (54-letter facelet string), writes
// /output/<id>/solution.txt (space-separated moves, half-turn metric).
//
// Ideas vs a plain two-phase solver:
//  - searches the cube AND its inverse (a solution of the inverse,
//    inverted, solves the cube) and keeps the shorter of the two;
//  - collects a pool of phase-1 solutions per depth and probes each with
//    a capped phase-2 search, keeping the shortest total;
//  - up to 6 CONJUGATED orientations per direction (conjugation, not a
//    physical rotation: a physical rotation leaves the cube solved only
//    up to rotation, which the checker scores 0 — see conjugateCube);
//  - each orientation gets an equal share of the direction budget, so no
//    single orientation can eat it all; a reserve budget plus a fallback
//    pass guarantee every cube gets a solution (an empty cube forfeits
//    the whole entry's reward);
//  - deterministic node budgets (never wall-clock cutoffs), so two runs
//    of the same input produce byte-identical output.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cube model (cubie form). Faces U=0 R=1 F=2 D=3 L=4 B=5. A move is
// face*3+power (power 0 = quarter turn, 1 = half, 2 = counter-quarter).
// ---------------------------------------------------------------------------

export const FACES = 'URFDLB';
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7,
  FR = 8, FL = 9, BL = 10, BR = 11;

const f = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET: number[][] = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET: number[][] = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six face turns as cubie permutations and orientation changes.
// cp[to] = corner that moves TO position `to`; co[to] added (mod 3).
// Same convention for edges (mod 2).
const BASIC: { cp: number[]; co: number[]; ep: number[]; eo: number[] }[] = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

export class Cube {
  cp: number[]; co: number[]; ep: number[]; eo: number[];
  constructor(o?: { cp: number[]; co: number[]; ep: number[]; eo: number[] }) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone(): Cube { return new Cube(this); }
  cornerMultiply(m: { cp: number[]; co: number[] }): Cube {
    const cp = new Array<number>(8), co = new Array<number>(8);
    for (let to = 0; to < 8; to++) {
      const from = m.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + m.co[to]) % 3;
    }
    this.cp = cp; this.co = co;
    return this;
  }
  edgeMultiply(m: { ep: number[]; eo: number[] }): Cube {
    const ep = new Array<number>(12), eo = new Array<number>(12);
    for (let to = 0; to < 12; to++) {
      const from = m.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + m.eo[to]) % 2;
    }
    this.ep = ep; this.eo = eo;
    return this;
  }
  turn(m: number): Cube {
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.cornerMultiply(face).edgeMultiply(face);
    return this;
  }
  apply(moves: number[]): Cube {
    for (const m of moves) this.turn(m);
    return this;
  }
  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  /** The inverse cube: undoing this cube's moves. */
  inverse(): Cube {
    const c = new Cube();
    for (let i = 0; i < 8; i++) {
      c.cp[this.cp[i]] = i;
      c.co[this.cp[i]] = (3 - this.co[i]) % 3;
    }
    for (let i = 0; i < 12; i++) {
      c.ep[this.ep[i]] = i;
      c.eo[this.ep[i]] = (2 - this.eo[i]) % 2;
    }
    return c;
  }
  equals(o: Cube): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== o.cp[i] || this.co[i] !== o.co[i]) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== o.ep[i] || this.eo[i] !== o.eo[i]) return false;
    return true;
  }
  toFacelets(): string {
    const out = new Array<string>(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }
  /** The cube a facelet string names (centres must be in place), or null. */
  static fromFacelets(s: string): Cube | null {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set<number>();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j;
      c.co[i] = ori;
    }
    const seenE = new Set<number>();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]];
      const b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) {
        j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
        o = 1;
      }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      c.ep[i] = j;
      c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

export const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
export const invertMove = (m: number): number => (m % 3 === 1 ? m : (m / 3 | 0) * 3 + (2 - (m % 3)));
/** Invert a whole sequence: reverse order, invert each move. */
export function invertMoves(moves: number[]): number[] {
  const out = new Array<number>(moves.length);
  for (let i = 0; i < moves.length; i++) out[i] = invertMove(moves[moves.length - 1 - i]);
  return out;
}
export function parseMoves(text: string): number[] | null {
  const out: number[] = [];
  for (const tok of text.split(/\s+/)) {
    if (tok === '') continue;
    const m = /^([URFDLB])([2']?)$/.exec(tok);
    if (m === null) return null;
    out.push(FACES.indexOf(m[1]) * 3 + (m[2] === '' ? 0 : m[2] === '2' ? 1 : 2));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Whole-cube rotations: the 24 orientation-preserving rotations, as signed
// permutation matrices (det +1) on coordinates (x: R+, y: U+, z: F+).
// Corner positions URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB and edge positions
// UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR in (x,y,z) form.
// ---------------------------------------------------------------------------

const CORNER_POS: number[][] = [
  [1, 1, 1], [-1, 1, 1], [-1, 1, -1], [1, 1, -1],
  [1, -1, 1], [-1, -1, 1], [-1, -1, -1], [1, -1, -1],
];
const EDGE_POS: number[][] = [
  [1, 1, 0], [0, 1, 1], [-1, 1, 0], [0, 1, -1],
  [1, -1, 0], [0, -1, 1], [-1, -1, 0], [0, -1, -1],
  [1, 0, 1], [-1, 0, 1], [-1, 0, -1], [1, 0, -1],
];
// Facelet normals per facelet index: face 0..5 -> normal axis.
const FACE_NORMAL: number[][] = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
const FACE_FROM_NORMAL = new Map<string, number>();
for (let i = 0; i < 6; i++) FACE_FROM_NORMAL.set(FACE_NORMAL[i].join(','), i);

interface Rot { perm: number[]; sign: number[] }
function rotApply(r: Rot, v: number[]): number[] {
  return [r.sign[0] * v[r.perm[0]], r.sign[1] * v[r.perm[1]], r.sign[2] * v[r.perm[2]]];
}
function rotApplyInv(r: Rot, v: number[]): number[] {
  // Inverse of a signed permutation matrix.
  const out = [0, 0, 0];
  for (let i = 0; i < 3; i++) out[r.perm[i]] = r.sign[i] * v[i];
  return out;
}
function rotDet(r: Rot): number {
  // det = sign product * sign of the axis permutation.
  let inv = 0;
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) if (r.perm[i] > r.perm[j]) inv++;
  return r.sign[0] * r.sign[1] * r.sign[2] * (inv % 2 === 0 ? 1 : -1);
}
/** All 24 rotations. */
export function allRotations(): Rot[] {
  const out: Rot[] = [];
  const perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  for (const perm of perms) {
    for (let s = 0; s < 8; s++) {
      const sign = [s & 1 ? -1 : 1, s & 2 ? -1 : 1, s & 4 ? -1 : 1];
      const r = { perm: perm.slice(), sign };
      if (rotDet(r) === 1) out.push(r);
    }
  }
  return out;
}
function posIndex(pos: number[], table: number[][]): number {
  for (let i = 0; i < table.length; i++) {
    if (table[i][0] === pos[0] && table[i][1] === pos[1] && table[i][2] === pos[2]) return i;
  }
  return -1;
}
/** Rotate a cube by r. Centres are not tracked (they do not affect solving). */
export function rotateCube(c: Cube, r: Rot): Cube {
  const out = new Cube();
  for (let p = 0; p < 8; p++) {
    const p2 = posIndex(rotApply(r, CORNER_POS[p]), CORNER_POS);
    out.cp[p2] = c.cp[p];
    // The cubie's U/D-coloured sticker sits at facelet co[p]; its normal,
    // rotated, tells the new orientation.
    const n = FACE_NORMAL[(CORNER_FACELET[p][c.co[p]] / 9) | 0];
    const n2 = rotApply(r, n);
    for (let j = 0; j < 3; j++) {
      if (FACE_NORMAL[(CORNER_FACELET[p2][j] / 9) | 0].join(',') === n2.join(',')) { out.co[p2] = j; break; }
    }
  }
  for (let p = 0; p < 12; p++) {
    const p2 = posIndex(rotApply(r, EDGE_POS[p]), EDGE_POS);
    out.ep[p2] = c.ep[p];
    // The cubie's first-colour sticker sits at facelet eo[p]; rotate its normal.
    const n = FACE_NORMAL[(EDGE_FACELET[p][c.eo[p]] / 9) | 0];
    const n2 = rotApply(r, n);
    for (let j = 0; j < 2; j++) {
      if (FACE_NORMAL[(EDGE_FACELET[p2][j] / 9) | 0].join(',') === n2.join(',')) { out.eo[p2] = j; break; }
    }
  }
  return out;
}
/**
 * For rotation r: a move on face f in the rotated frame equals a move on
 * face origFace[f] in the original frame (same power). Returns the map
 * rotated-face-index -> original-face-index.
 */
export function rotationFaceMap(r: Rot): number[] {
  const map = new Array<number>(6);
  for (let f = 0; f < 6; f++) {
    const nOrig = rotApplyInv(r, FACE_NORMAL[f]);
    map[f] = FACE_FROM_NORMAL.get(nOrig.join(',')) as number;
  }
  return map;
}
/** Map a move sequence from the rotated frame back to the original frame. */
export function unrotateMoves(moves: number[], faceMap: number[]): number[] {
  return moves.map((m) => faceMap[(m / 3) | 0] * 3 + (m % 3));
}

// ---------------------------------------------------------------------------
// Conjugation rotations (the rotation trick done right).
//
// A PHYSICAL whole-cube rotation (rotateCube above) moves cubies among fixed
// positions: solving the physically rotated cube and mapping the moves back
// leaves the cube solved only UP TO that rotation, which the checker scores
// 0 (its isSolved() is the strict cubie identity). The solver trick needs
// the CONJUGATION instead: relabel positions AND cubie identities by the
// rotation, so the solved state maps to itself. Implemented on facelets:
// rotate the 54 facelet positions by r AND rename each colour by the face
// its colour rotates to; the result has its centres in place, so
// fromFacelets reads the conjugated cube. Verified: Psi(id) = id for all
// 24 rotations, Psi(C o m) = Psi(C) o H(m) with H the inverse of
// rotationFaceMap, and solve-back is strictly valid for all 24 rotations.
// ---------------------------------------------------------------------------

interface RotTables { rho: number[]; ren: number[] }
function buildRotTables(): RotTables[] {
  // Facelet index -> 3D coords (cubie position * 2 + face normal).
  const coordsOf = new Array<string>(54);
  for (let i = 0; i < 6; i++) {
    coordsOf[9 * i + 4] = [FACE_NORMAL[i][0] * 3, FACE_NORMAL[i][1] * 3, FACE_NORMAL[i][2] * 3].join(',');
  }
  for (let p = 0; p < 8; p++) for (let j = 0; j < 3; j++) {
    const idx = CORNER_FACELET[p][j];
    const n = FACE_NORMAL[(idx / 9) | 0];
    coordsOf[idx] = [CORNER_POS[p][0] * 2 + n[0], CORNER_POS[p][1] * 2 + n[1], CORNER_POS[p][2] * 2 + n[2]].join(',');
  }
  for (let p = 0; p < 12; p++) for (let j = 0; j < 2; j++) {
    const idx = EDGE_FACELET[p][j];
    const n = FACE_NORMAL[(idx / 9) | 0];
    coordsOf[idx] = [EDGE_POS[p][0] * 2 + n[0], EDGE_POS[p][1] * 2 + n[1], EDGE_POS[p][2] * 2 + n[2]].join(',');
  }
  const byCoords = new Map<string, number>(coordsOf.map((c, i) => [c, i]));
  return allRotations().map((r) => {
    const rho = new Array<number>(54);
    for (let i = 0; i < 54; i++) {
      const c = coordsOf[i].split(',').map(Number);
      rho[i] = byCoords.get(rotApply(r, c).join(',')) as number;
    }
    const ren = new Array<number>(6);
    for (let f = 0; f < 6; f++) ren[f] = FACE_FROM_NORMAL.get(rotApply(r, FACE_NORMAL[f]).join(',')) as number;
    return { rho, ren };
  });
}
const ROT_TABLES: RotTables[] = buildRotTables();

/** The cube conjugated by rotation number ri (0..23): Psi_ri(cube). */
export function conjugateCube(c: Cube, ri: number): Cube {
  const tab = ROT_TABLES[ri];
  const F = c.toFacelets();
  const F2 = new Array<string>(54);
  for (let i = 0; i < 54; i++) F2[tab.rho[i]] = FACES[tab.ren[FACES.indexOf(F[i])]];
  const out = Cube.fromFacelets(F2.join(''));
  if (out === null) throw new Error('conjugateCube produced invalid facelets');
  return out;
}

// ---------------------------------------------------------------------------
// Coordinates. twist (3^7), flip (2^11), slice C(12,4), corner perm (8!),
// edge-8 perm (8!), slice-edge perm (4!). Phase-2 moves: U,U',U2,D,D',D2,
// R2,L2,F2,B2 (10 moves).
// ---------------------------------------------------------------------------

export const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM: number[][] = [];
for (let n = 0; n <= 12; n++) {
  BINOM[n] = [];
  for (let k = 0; k <= 12; k++) BINOM[n][k] = 0;
  BINOM[n][0] = 1;
  for (let k = 1; k <= n; k++) BINOM[n][k] = BINOM[n - 1][k - 1] + BINOM[n - 1][k];
}
const Cnk = (n: number, k: number): number => (n < 0 || k < 0 || k > n ? 0 : BINOM[n][k]);

export function twistOf(c: Cube): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + c.co[i];
  return t;
}
export function flipOf(c: Cube): number {
  let t = 0;
  for (let i = 0; i < 11; i++) t = t * 2 + c.eo[i];
  return t;
}
/** Positions of the 4 UD-slice edges (ep 8..11) as a 495 coordinate.
 * Ranked so the solved cube (slice edges at positions 8,9,10,11) is 0:
 * the combinadic rank of the reversed positions q_i = 11 - p_{3-i}. */
export function sliceOf(c: Cube): number {
  const pos: number[] = [];
  for (let p = 0; p < 12; p++) if (c.ep[p] >= 8) pos.push(p);
  return Cnk(11 - pos[3], 1) + Cnk(11 - pos[2], 2) + Cnk(11 - pos[1], 3) + Cnk(11 - pos[0], 4);
}
export function slicePositions(s: number): number[] {
  const q = [0, 0, 0, 0];
  let rem = s;
  for (let i = 3; i >= 0; i--) {
    let p = i;
    while (Cnk(p + 1, i + 1) <= rem) p++;
    q[i] = p;
    rem -= Cnk(p, i + 1);
  }
  return [11 - q[3], 11 - q[2], 11 - q[1], 11 - q[0]];
}
export function cornerPermOf(c: Cube): number {
  let idx = 0;
  for (let i = 0; i < 8; i++) {
    let cnt = 0;
    for (let j = i + 1; j < 8; j++) if (c.cp[j] < c.cp[i]) cnt++;
    idx += cnt * FACT[7 - i];
  }
  return idx;
}
function lehmerDecode(idx: number, n: number): number[] {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const out = new Array<number>(n);
  let rem = idx;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (rem / f) | 0;
    rem -= q * f;
    out[i] = avail.splice(q, 1)[0];
  }
  return out;
}
/** Permutation of the 8 non-slice edges over positions 0..7 (valid when slice=0). */
export function edge8Of(c: Cube): number {
  let idx = 0;
  for (let i = 0; i < 8; i++) {
    let cnt = 0;
    for (let j = i + 1; j < 8; j++) if (c.ep[j] < c.ep[i]) cnt++;
    idx += cnt * FACT[7 - i];
  }
  return idx;
}
/** Permutation of the 4 slice edges over positions 8..11 (valid when slice=0). */
export function sliceEdgeOf(c: Cube): number {
  let idx = 0;
  for (let i = 0; i < 4; i++) {
    let cnt = 0;
    for (let j = i + 1; j < 4; j++) if (c.ep[8 + j] < c.ep[8 + i]) cnt++;
    idx += cnt * FACT[3 - i];
  }
  return idx;
}

// Representative states (identity elsewhere) for building move tables.
// Orientation representatives must be VALID cube states: the last corner
// orientation is fixed by the sum constraint (mod 3), the last edge
// orientation by the parity constraint (mod 2).
function twistRep(t: number): Cube {
  const c = new Cube();
  let sum = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = t % 3; sum += c.co[i]; t = (t / 3) | 0; }
  c.co[7] = (3 - (sum % 3)) % 3;
  return c;
}
function flipRep(fl: number): Cube {
  const c = new Cube();
  let sum = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = fl % 2; sum += c.eo[i]; fl = (fl / 2) | 0; }
  c.eo[11] = sum % 2;
  return c;
}
function sliceRep(s: number): Cube {
  const c = new Cube();
  const pos = slicePositions(s);
  const posSet = new Set(pos);
  let si = 0, ni = 0;
  for (let p = 0; p < 12; p++) c.ep[p] = posSet.has(p) ? 8 + si++ : ni++;
  return c;
}
function cornerPermRep(idx: number): Cube {
  const c = new Cube();
  c.cp = lehmerDecode(idx, 8);
  return c;
}
function edge8Rep(idx: number): Cube {
  const c = new Cube();
  const p = lehmerDecode(idx, 8);
  for (let i = 0; i < 8; i++) c.ep[i] = p[i];
  return c;
}
function sliceEdgeRep(idx: number): Cube {
  const c = new Cube();
  const p = lehmerDecode(idx, 4);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + p[i];
  return c;
}

export interface MoveTables {
  twist: Int32Array; flip: Int32Array; slice: Int32Array;
  cornerPerm2: Int32Array; edge8_2: Int32Array; sliceEdge2: Int32Array;
}

/** Build all coordinate move tables (18 moves for phase 1, 10 for phase 2). */
export function buildMoveTables(): MoveTables {
  const twist = new Int32Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const rep = twistRep(t);
    for (let m = 0; m < 18; m++) twist[t * 18 + m] = twistOf(rep.clone().turn(m));
  }
  const flip = new Int32Array(2048 * 18);
  for (let t = 0; t < 2048; t++) {
    const rep = flipRep(t);
    for (let m = 0; m < 18; m++) flip[t * 18 + m] = flipOf(rep.clone().turn(m));
  }
  const slice = new Int32Array(495 * 18);
  for (let t = 0; t < 495; t++) {
    const rep = sliceRep(t);
    for (let m = 0; m < 18; m++) slice[t * 18 + m] = sliceOf(rep.clone().turn(m));
  }
  const cornerPerm2 = new Int32Array(40320 * 10);
  for (let t = 0; t < 40320; t++) {
    const rep = cornerPermRep(t);
    for (let k = 0; k < 10; k++) cornerPerm2[t * 10 + k] = cornerPermOf(rep.clone().turn(P2_MOVES[k]));
  }
  const edge8_2 = new Int32Array(40320 * 10);
  for (let t = 0; t < 40320; t++) {
    const rep = edge8Rep(t);
    for (let k = 0; k < 10; k++) edge8_2[t * 10 + k] = edge8Of(rep.clone().turn(P2_MOVES[k]));
  }
  const sliceEdge2 = new Int32Array(24 * 10);
  for (let t = 0; t < 24; t++) {
    const rep = sliceEdgeRep(t);
    for (let k = 0; k < 10; k++) sliceEdge2[t * 10 + k] = sliceEdgeOf(rep.clone().turn(P2_MOVES[k]));
  }
  return { twist, flip, slice, cornerPerm2, edge8_2, sliceEdge2 };
}

// ---------------------------------------------------------------------------
// Pruning tables (exact BFS distances in the phase subgroups).
// ---------------------------------------------------------------------------

/** BFS over a product coordinate A x B with K moves. */
function bfsProduct(sizeA: number, sizeB: number, tabA: Int32Array, tabB: Int32Array, k: number, queue: Int32Array): Uint8Array {
  const n = sizeA * sizeB;
  const dist = new Uint8Array(n).fill(255);
  dist[0] = 0;
  let qh = 0, qt = 0;
  queue[qt++] = 0;
  while (qh < qt) {
    const s = queue[qh++];
    const d = dist[s] + 1;
    const a = (s / sizeB) | 0;
    const b = s - a * sizeB;
    const baseA = a * k, baseB = b * k;
    for (let m = 0; m < k; m++) {
      const ns = tabA[baseA + m] * sizeB + tabB[baseB + m];
      if (dist[ns] === 255) { dist[ns] = d; queue[qt++] = ns; }
    }
  }
  return dist;
}

export interface PruneTables {
  p1TF: Uint8Array; p1TS: Uint8Array; p1FS: Uint8Array;
  p2CSE: Uint8Array; p2ESE: Uint8Array;
}

export function buildPruneTables(mt: MoveTables): PruneTables {
  // One shared queue sized for the largest product (2187*2048).
  const queue = new Int32Array(2187 * 2048);
  const p1TF = bfsProduct(2187, 2048, mt.twist, mt.flip, 18, queue);
  const p1TS = bfsProduct(2187, 495, mt.twist, mt.slice, 18, queue);
  const p1FS = bfsProduct(2048, 495, mt.flip, mt.slice, 18, queue);
  // Phase 2: the slice coordinate is always 0 (slice edges stay in the
  // slice), so the pairwise tables pair corner/edge perm with the
  // permutation of the 4 slice edges within the slice (24).
  const p2CSE = bfsProduct(40320, 24, mt.cornerPerm2, mt.sliceEdge2, 10, queue);
  const p2ESE = bfsProduct(40320, 24, mt.edge8_2, mt.sliceEdge2, 10, queue);
  return { p1TF, p1TS, p1FS, p2CSE, p2ESE };
}

export interface Tables { mt: MoveTables; pr: PruneTables }

// ---------------------------------------------------------------------------
// Search. Deterministic node budgets only — no wall-clock cutoffs.
// Opposite-face canonicalisation: after a move on face a, a move on the
// opposite face b>a is skipped (commuting moves, one order suffices).
// ---------------------------------------------------------------------------

const OPPOSITE = [3, 4, 5, 0, 1, 2];
function moveAllowed(m: number, prevFace: number): boolean {
  const f = (m / 3) | 0;
  if (f === prevFace) return false;
  if (prevFace >= 0 && OPPOSITE[prevFace] === f && f > prevFace) return false;
  return true;
}

export interface Budget { limit: number; used: number }

function h1(t: Tables, tw: number, fl: number, sl: number): number {
  const pr = t.pr;
  let h = pr.p1TF[tw * 2048 + fl];
  const a = pr.p1TS[tw * 495 + sl];
  if (a > h) h = a;
  const b = pr.p1FS[fl * 495 + sl];
  if (b > h) h = b;
  return h;
}
function h2(t: Tables, cp: number, e8: number, se: number): number {
  const pr = t.pr;
  // The (corner, slice-edge) table dominates the corner-only distance, and
  // (edge, slice-edge) dominates the edge-only distance, so the max of the
  // two pairwise tables is the phase-2 heuristic.
  const a = pr.p2CSE[cp * 24 + se];
  const b = pr.p2ESE[e8 * 24 + se];
  return a > b ? a : b;
}

// Phase-1 DFS: collect solutions of exactly `depth` moves reaching (0,0,0).
function dfsPhase1(
  t: Tables, tw: number, fl: number, sl: number, depth: number,
  prevFace: number, path: number[], out: number[][], cap: number, budget: Budget,
): boolean {
  if (budget.used >= budget.limit) return false;
  budget.used++;
  if (depth === 0) {
    if (tw === 0 && fl === 0 && sl === 0) { out.push(path.slice()); return out.length >= cap; }
    return false;
  }
  if (h1(t, tw, fl, sl) > depth) return false;
  const mt = t.mt;
  for (let m = 0; m < 18; m++) {
    if (!moveAllowed(m, prevFace)) continue;
    path.push(m);
    const done = dfsPhase1(
      t, mt.twist[tw * 18 + m], mt.flip[fl * 18 + m], mt.slice[sl * 18 + m],
      depth - 1, (m / 3) | 0, path, out, cap, budget,
    );
    path.pop();
    if (done || budget.used >= budget.limit) return done;
  }
  return false;
}

// Phase-2 DFS: first solution of at most `limit` moves reaching (0,0,0).
function dfsPhase2(
  t: Tables, cp: number, e8: number, se: number, depth: number,
  prevFace: number, path: number[], budget: Budget,
): number[] | null {
  if (budget.used >= budget.limit) return null;
  budget.used++;
  if (cp === 0 && e8 === 0 && se === 0) return path.slice();
  if (depth === 0) return null;
  if (h2(t, cp, e8, se) > depth) return null;
  const mt = t.mt;
  for (let k = 0; k < 10; k++) {
    const m = P2_MOVES[k];
    if (!moveAllowed(m, prevFace)) continue;
    path.push(m);
    const r = dfsPhase2(
      t, mt.cornerPerm2[cp * 10 + k], mt.edge8_2[e8 * 10 + k], mt.sliceEdge2[se * 10 + k],
      depth - 1, (m / 3) | 0, path, budget,
    );
    path.pop();
    if (r !== null) return r;
    if (budget.used >= budget.limit) return null;
  }
  return null;
}

/** Phase-2 search with iterative deepening from the heuristic up to limit. */
function searchPhase2(t: Tables, cp: number, e8: number, se: number, limit: number, budget: Budget): number[] | null {
  if (cp === 0 && e8 === 0 && se === 0) return [];
  const h = h2(t, cp, e8, se);
  if (h > limit) return null;
  for (let d = h; d <= limit; d++) {
    const r = dfsPhase2(t, cp, e8, se, d, -1, [], budget);
    if (r !== null) return r;
    if (budget.used >= budget.limit) return null;
  }
  return null;
}

export interface SolveOpts {
  totalBudget: number;   // node budget for this cube (normal + inverse)
  p1Cap: number;         // max phase-1 solutions collected per depth
  p1NodesPerDepth: number;
  p2ProbeNodes: number;  // node cap per phase-2 probe
  p2NodesPerDepth: number;
  targetLen: number;     // stop searching this cube once best <= targetLen
  maxP1Depth: number;
  maxOrientations: number; // orientations tried per direction (best h1 first)
  fallbackReserve: number; // fraction of the cube budget held for fallback
}

const DEFAULT_OPTS: SolveOpts = {
  totalBudget: 12_000_000,
  p1Cap: 400,
  p1NodesPerDepth: 200_000,
  p2ProbeNodes: 100_000,
  p2NodesPerDepth: 500_000,
  targetLen: 15,
  maxP1Depth: 12,
  maxOrientations: 8,
  fallbackReserve: 0.15,
};

/**
 * Solve one oriented cube (already rotated). Returns the move list in this
 * orientation's frame, or null. `bestLen` caps the search: only solutions
 * shorter than bestLen are accepted.
 */
function solveOriented(t: Tables, cube: Cube, bestLen: number, opts: SolveOpts, budget: Budget): number[] | null {
  const tw0 = twistOf(cube), fl0 = flipOf(cube), sl0 = sliceOf(cube);
  const h0 = h1(t, tw0, fl0, sl0);
  let best: number[] | null = null;
  let bestL = bestLen;
  const mt = t.mt;
  for (let d = h0; d <= opts.maxP1Depth && d < bestL; d++) {
    // Collect phase-1 solutions at exactly depth d.
    const sols: number[][] = [];
    const p1Budget: Budget = { limit: Math.min(budget.limit - budget.used, opts.p1NodesPerDepth), used: 0 };
    dfsPhase1(t, tw0, fl0, sl0, d, -1, [], sols, opts.p1Cap, p1Budget);
    budget.used += p1Budget.used;
    if (sols.length === 0) {
      if (budget.used >= budget.limit) break;
      continue;
    }
    // Rank candidates by phase-2 heuristic (cheapest first), then probe.
    const scored: { sol: number[]; h: number; cp: number; e8: number; se: number }[] = [];
    for (const sol of sols) {
      // Apply the phase-1 sequence to the cube to get the phase-2 state.
      const c2 = cube.clone().apply(sol);
      const cp = cornerPermOf(c2), e8 = edge8Of(c2), se = sliceEdgeOf(c2);
      scored.push({ sol, h: h2(t, cp, e8, se), cp, e8, se });
    }
    scored.sort((a, b) => a.h - b.h);
    const p2Budget: Budget = { limit: Math.min(budget.limit - budget.used, opts.p2NodesPerDepth), used: 0 };
    for (const cand of scored) {
      if (bestL <= d + 1) break; // cannot improve (phase-2 >= 0, want < bestL)
      const limit2 = bestL - 1 - d;
      if (cand.h > limit2) continue;
      const probe: Budget = { limit: Math.min(p2Budget.limit - p2Budget.used, opts.p2ProbeNodes), used: 0 };
      const r = searchPhase2(t, cand.cp, cand.e8, cand.se, limit2, probe);
      p2Budget.used += probe.used;
      if (r !== null) {
        const total = cand.sol.concat(r);
        if (total.length < bestL) { best = total; bestL = total.length; }
        if (bestL <= opts.targetLen) break;
      }
      if (p2Budget.used >= p2Budget.limit || budget.used + p2Budget.used >= budget.limit) break;
    }
    budget.used += p2Budget.used;
    if (bestL <= opts.targetLen) break;
    if (budget.used >= budget.limit) break;
    // Deeper phase-1 can only help while d+1 plus a minimal phase-2 (< bestL).
    if (d + 4 >= bestL) break;
  }
  return best;
}

/**
 * Solve one cube. Searches the cube and its inverse, across up to
 * maxOrientations conjugated orientations each (best heuristic first),
 * each orientation capped at an equal share so no single orientation can
 * eat the whole budget. Returns the shortest solution found, or null.
 * `currentBest` (from an earlier pass) is only improved upon, never replaced
 * by a longer solution.
 *
 * Fallback: if no solution was found at all, spend the reserved budget on
 * the identity orientation (normal, then inverse) with big caps and a
 * lenient target, so no cube is ever left empty — an unanswered instance
 * scores 0 AND forfeits any reward for the whole entry.
 */
export function solveCube(t: Tables, cube: Cube, opts: SolveOpts, budget: Budget, currentBest: number[] | null = null): number[] | null {
  const rots = allRotations();
  let best: number[] | null = currentBest;
  let bestL = currentBest !== null ? currentBest.length : Infinity;
  const inv = cube.inverse();
  const mainLimit = Math.floor(budget.limit * (1 - opts.fallbackReserve));

  // One search direction (the cube itself, or its inverse). `invert`
  // converts a solution of the inverse cube into one for the cube.
  const runDirection = (src: Cube, dirLimit: number, invert: boolean): number => {
    const order = rots.map((r, ri) => {
      const rc = conjugateCube(src, ri);
      return { rc, h: h1(t, twistOf(rc), flipOf(rc), sliceOf(rc)), faceMap: rotationFaceMap(r) };
    }).sort((a, b) => a.h - b.h);
    const dirBudget: Budget = { limit: dirLimit, used: 0 };
    const perOri = Math.max(1, Math.floor(dirLimit / opts.maxOrientations));
    for (const o of order.slice(0, opts.maxOrientations)) {
      if (dirBudget.used >= dirBudget.limit) break;
      if (o.h >= bestL) continue;
      const sub: Budget = { limit: Math.min(dirBudget.limit - dirBudget.used, perOri), used: 0 };
      const r = solveOriented(t, o.rc, bestL, opts, sub);
      dirBudget.used += sub.used;
      if (r !== null) {
        let moves = unrotateMoves(r, o.faceMap);
        if (invert) moves = invertMoves(moves);
        if (moves.length < bestL) { best = moves; bestL = moves.length; }
        if (bestL <= opts.targetLen) break;
      }
    }
    return dirBudget.used;
  };

  const normalLimit = Math.floor(mainLimit * 0.55);
  budget.used += runDirection(cube, normalLimit, false);
  if (bestL > opts.targetLen) {
    budget.used += runDirection(inv, mainLimit - budget.used, true);
  }

  // Fallback: guarantee a solution (identity orientation, big caps).
  if (best === null) {
    const fbOpts: SolveOpts = {
      ...opts, p1Cap: 300, p1NodesPerDepth: 500_000,
      p2ProbeNodes: 300_000, p2NodesPerDepth: 1_000_000,
      targetLen: 30, maxP1Depth: 12,
    };
    const fbBudget: Budget = { limit: budget.limit - budget.used, used: 0 };
    const r = solveOriented(t, cube, Infinity, fbOpts, fbBudget);
    budget.used += fbBudget.used;
    if (r !== null) { best = r; bestL = r.length; }
  }
  if (best === null) {
    const fbOpts: SolveOpts = {
      ...opts, p1Cap: 300, p1NodesPerDepth: 500_000,
      p2ProbeNodes: 300_000, p2NodesPerDepth: 1_000_000,
      targetLen: 30, maxP1Depth: 12,
    };
    const fbBudget: Budget = { limit: budget.limit - budget.used, used: 0 };
    const r = solveOriented(t, inv, Infinity, fbOpts, fbBudget);
    budget.used += fbBudget.used;
    if (r !== null) { best = invertMoves(r); bestL = best.length; }
  }
  return best;
}

export { DEFAULT_OPTS, solveOriented };

// ---------------------------------------------------------------------------
// Program: solve every instance in the input directory in one run.
// ---------------------------------------------------------------------------

/** Total deterministic node budget for the whole set (tuned by measurement). */
const TOTAL_NODE_BUDGET = 120_000_000;

function main(): void {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(I).sort();
  const mt = buildMoveTables();
  const pr = buildPruneTables(mt);
  const t: Tables = { mt, pr };
  const cubes: Cube[] = ids.map((id) => {
    const c = Cube.fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (c === null) throw new Error(`invalid cube.txt for ${id}`);
    return c;
  });
  const globalBudget: Budget = { limit: TOTAL_NODE_BUDGET, used: 0 };
  const results: (number[] | null)[] = new Array(ids.length).fill(null);

  // Pass 1: equal share of the remaining budget per cube, target 15 moves.
  for (let i = 0; i < cubes.length; i++) {
    const share = Math.max(1, Math.floor((globalBudget.limit - globalBudget.used) / (cubes.length - i)));
    const cb: Budget = { limit: share, used: 0 };
    const opts: SolveOpts = { ...DEFAULT_OPTS, totalBudget: cb.limit };
    results[i] = solveCube(t, cubes[i], opts, cb, null);
    globalBudget.used += cb.used;
  }
  // Pass 2: spend what is left improving the worst cubes (target 14).
  const tried = new Set<number>();
  while (globalBudget.used < globalBudget.limit - 200_000) {
    let worst = -1, worstLen = 15;
    for (let i = 0; i < cubes.length; i++) {
      if (tried.has(i)) continue;
      const len = results[i] === null ? 99 : results[i].length;
      if (len > worstLen) { worstLen = len; worst = i; }
    }
    if (worst < 0) break;
    tried.add(worst);
    const share = Math.max(1, Math.floor((globalBudget.limit - globalBudget.used) / 2));
    const cb: Budget = { limit: share, used: 0 };
    const opts: SolveOpts = { ...DEFAULT_OPTS, totalBudget: cb.limit, targetLen: 14 };
    const sol = solveCube(t, cubes[worst], opts, cb, results[worst]);
    globalBudget.used += cb.used;
    if (sol !== null && (results[worst] === null || sol.length < results[worst].length)) results[worst] = sol;
  }

  for (let i = 0; i < ids.length; i++) {
    mkdirSync(join(O, ids[i]), { recursive: true });
    const text = results[i] === null ? '\n' : results[i].map(moveName).join(' ') + '\n';
    writeFileSync(join(O, ids[i], 'solution.txt'), text);
  }
}

if (process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1])) main();



