// Rubik's Cube solver for make.fun's rubiks-cube-solver-01-run-20261206.
// Herbert Kociemba's two-phase algorithm, implemented from scratch in this
// file: a cubie model, coordinate move tables, BFS pruning tables, and an
// iterative-deepening search that keeps looking for shorter solutions inside
// a fixed node budget (never the clock, so two runs answer identically).
//
// Usage: node main.ts — reads /input/<id>/cube.txt (or $MAKEFUN_INPUT_DIR),
// writes /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR) for each id.
// A set holds 10 cubes; one wall budget covers the whole set, so the node
// budget below is the whole search, shared across the cubes.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Faces in Kociemba order. A move number is face * 3 + power: power 0 is a
// clockwise quarter turn, 1 a half turn, 2 a counter-clockwise quarter turn.

const FACES = 'URFDLB';

// Corners URF UFL ULB UBR DFR DLF DBL DRB; edges UR UF UL UB DR DF DL DB FR FL BL BR.
const N_CORNERS = 8;
const N_EDGES = 12;

// The six face turns as cubie transforms. After a turn, the cubie now at
// position `to` is the one that was at position `from = cp[to]`, twisted by
// co[to] (corners) or flipped by eo[to] (edges). These are the cube's
// geometry: a U turn cycles the four U corners and the four U edges, an R
// turn cycles the four R corners and edges while twisting two corners, and
// so on for F, D, L, B.
const FACE_TURNS = [
  // U: URF<-UBR, UFL<-URF, ULB<-UFL, UBR<-ULB; UR<-UB, UF<-UR, UL<-UF, UB<-UL.
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R: URF<-DFR, UFL, ULB, UBR<-URF, DFR<-DRB, DLF, DBL, DRB<-UBR; twists.
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F: URF<-UFL, UFL<-DLF, ULB, UBR, DFR<-URF, DLF<-DFR, DBL, DRB; twists + flips.
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D: DFR<-DLF, DLF<-DBL, DBL<-DRB, DRB<-DFR; DF<-DL, DL<-DB, DB<-DR, DR<-DF.
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L: URF, UFL<-ULB, ULB<-DBL, UBR, DFR, DLF<-UFL, DBL<-DLF, DRB; twists.
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B: URF, UFL, ULB<-UBR, UBR<-DRB, DFR, DLF, DBL<-ULB, DRB<-DBL; twists + flips.
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// A cube as corner/edge permutations plus orientations. cp[i] is the cubie
// at corner position i; co[i] its twist (0, 1 or 2). ep/eo the same for edges.
export class Cube {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
  constructor(cp?: number[], co?: number[], ep?: number[], eo?: number[]) {
    this.cp = cp ? cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = co ? co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = ep ? ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = eo ? eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone(): Cube {
    return new Cube(this.cp, this.co, this.ep, this.eo);
  }
  // Apply one face turn (a FACE_TURNS entry) to the corners only / edges only.
  cornerTurn(t: { cp: number[]; co: number[] }): Cube {
    const cp = new Array(8);
    const co = new Array(8);
    for (let to = 0; to < 8; to++) {
      cp[to] = this.cp[t.cp[to]];
      co[to] = (this.co[t.cp[to]] + t.co[to]) % 3;
    }
    this.cp = cp;
    this.co = co;
    return this;
  }
  edgeTurn(t: { ep: number[]; eo: number[] }): Cube {
    const ep = new Array(12);
    const eo = new Array(12);
    for (let to = 0; to < 12; to++) {
      ep[to] = this.ep[t.ep[to]];
      eo[to] = (this.eo[t.ep[to]] + t.eo[to]) % 2;
    }
    this.ep = ep;
    this.eo = eo;
    return this;
  }
  // Apply move number m (face * 3 + power) to the whole cube.
  turn(m: number): Cube {
    const t = FACE_TURNS[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.cornerTurn(t).edgeTurn(t);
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
  // The cube that undoes this one: invert each permutation, un-twist each
  // corner, keep each edge's flip (a flip undoes itself).
  inverse(): Cube {
    const cp = new Array(8);
    const co = new Array(8);
    const ep = new Array(12);
    const eo = new Array(12);
    for (let i = 0; i < 8; i++) {
      cp[this.cp[i]] = i;
      co[this.cp[i]] = (3 - this.co[i]) % 3;
    }
    for (let i = 0; i < 12; i++) {
      ep[this.ep[i]] = i;
      eo[this.ep[i]] = this.eo[i];
    }
    return new Cube(cp, co, ep, eo);
  }
  // Facelet string, Kociemba order U R F D L B, nine facelets a face.
  toFacelets(): string {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++)
      for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++)
      for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }
}

// Facelet positions (0-based) of each corner and edge, in the order the
// cubie's colours are listed in CORNER_COLOR / EDGE_COLOR. f(face, n) is
// facelet n (1-based) of that face.
const f = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The cube a 54-letter facelet string names, or null when it names none.
// A corner's twist is where its U/D colour sits among its three facelets;
// an edge's flip is whether its colours run the listed way or the reverse.
// The round trip must reproduce the string exactly, or it names no cube.
export function cubeFromFacelets(s: string): Cube | null {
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
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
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

export const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// A move string as move numbers, or null when a token is no move.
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

// The inverse of a move list: reverse the order, invert each move (a
// quarter turn becomes its counter-quarter, a half turn stays itself).
export function invertMoves(moves: number[]): number[] {
  return moves
    .slice()
    .reverse()
    .map((m) => {
      const face = (m / 3) | 0;
      const p = m % 3;
      return face * 3 + (p === 1 ? 1 : 2 - p);
    });
}

// ---------------------------------------------------------------- rotations
// A rotation of the whole cube is a rigid motion: it permutes the 54
// facelets and the 6 faces. There are 24 of them. Each is a 3x3 matrix with
// entries in {-1, 0, 1}, one nonzero per row and column, determinant +1.
// A facelet is identified by its 3D position and its face normal; the matrix
// sends both through, and the facelet at the image (position, normal) is
// where the sticker goes. The face permutation sigma sends a face to the
// face its normal goes to; a move on face g in the rotated frame is a move
// on face sigma^-1(g) in the original frame (same power), because
// R . m_f = m_sigma(f) . R.

type Vec3 = [number, number, number];

const FACE_NORMAL: Vec3[] = [
  [0, 1, 0], // U
  [1, 0, 0], // R
  [0, 0, 1], // F
  [0, -1, 0], // D
  [-1, 0, 0], // L
  [0, 0, -1], // B
];
const CORNER_POS: Vec3[] = [
  [1, 1, 1],
  [-1, 1, 1],
  [-1, 1, -1],
  [1, 1, -1],
  [1, -1, 1],
  [-1, -1, 1],
  [-1, -1, -1],
  [1, -1, -1],
];
const EDGE_POS: Vec3[] = [
  [1, 1, 0],
  [0, 1, 1],
  [-1, 1, 0],
  [0, 1, -1],
  [1, -1, 0],
  [0, -1, 1],
  [-1, -1, 0],
  [0, -1, -1],
  [1, 0, 1],
  [-1, 0, 1],
  [-1, 0, -1],
  [1, 0, -1],
];

// For each facelet index: its 3D position and its face normal, derived from
// the corner/edge tables above (centres sit on their own face).
function buildFaceletGeometry(): { pos: Vec3[]; normal: Vec3[] } {
  const pos: Vec3[] = new Array(54);
  const normal: Vec3[] = new Array(54);
  for (let f = 0; f < 6; f++) {
    pos[9 * f + 4] = FACE_NORMAL[f];
    normal[9 * f + 4] = FACE_NORMAL[f];
  }
  for (let i = 0; i < 8; i++) {
    for (let k = 0; k < 3; k++) {
      const j = CORNER_FACELET[i][k];
      pos[j] = CORNER_POS[i];
      normal[j] = FACE_NORMAL[(j / 9) | 0];
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let k = 0; k < 2; k++) {
      const j = EDGE_FACELET[i][k];
      pos[j] = EDGE_POS[i];
      normal[j] = FACE_NORMAL[(j / 9) | 0];
    }
  }
  return { pos, normal };
}

export interface Rotation {
  perm: number[]; // perm[i] = facelet the sticker at i moves to
  sigma: number[]; // sigma[f] = face the stickers of face f move to
  faceMap: number[]; // faceMap[g] = original face of a move on face g in the rotated frame (= sigma^-1)
}

export function buildRotations(): Rotation[] {
  const { pos, normal } = buildFaceletGeometry();
  const key = (p: Vec3, n: Vec3): string => `${p[0]},${p[1]},${p[2]}|${n[0]},${n[1]},${n[2]}`;
  const byKey = new Map<string, number>();
  for (let i = 0; i < 54; i++) byKey.set(key(pos[i], normal[i]), i);
  const applyMat = (m: number[][], v: Vec3): Vec3 => [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
  const permute = (arr: number[]): number[][] => {
    if (arr.length <= 1) return [arr.slice()];
    const out: number[][] = [];
    for (let i = 0; i < arr.length; i++) {
      const rest = arr.slice(0, i).concat(arr.slice(i + 1));
      for (const p of permute(rest)) out.push([arr[i], ...p]);
    }
    return out;
  };
  const rotations: Rotation[] = [];
  // All signed permutation matrices with determinant +1.
  for (const p of permute([0, 1, 2])) {
    for (const s0 of [-1, 1])
      for (const s1 of [-1, 1])
        for (const s2 of [-1, 1]) {
          const m = [
            [0, 0, 0],
            [0, 0, 0],
            [0, 0, 0],
          ];
          const signs = [s0, s1, s2];
          for (let r = 0; r < 3; r++) m[r][p[r]] = signs[r];
          let inv = 0;
          for (let a = 0; a < 3; a++) for (let b = a + 1; b < 3; b++) if (p[a] > p[b]) inv++;
          const det = (inv % 2 === 0 ? 1 : -1) * s0 * s1 * s2;
          if (det !== 1) continue;
          const perm = new Array(54);
          for (let i = 0; i < 54; i++) {
            const np = applyMat(m, pos[i]);
            const nn = applyMat(m, normal[i]);
            const j = byKey.get(key(np, nn));
            if (j === undefined) throw new Error('rotation: no facelet at image');
            perm[i] = j;
          }
          const sigma = new Array(6);
          for (let f = 0; f < 6; f++) {
            const nn = applyMat(m, FACE_NORMAL[f]);
            let g = -1;
            for (let h = 0; h < 6; h++) {
              if (FACE_NORMAL[h][0] === nn[0] && FACE_NORMAL[h][1] === nn[1] && FACE_NORMAL[h][2] === nn[2]) {
                g = h;
                break;
              }
            }
            if (g < 0) throw new Error('rotation: no face at image normal');
            sigma[f] = g;
          }
          const faceMap = new Array(6);
          for (let f = 0; f < 6; f++) faceMap[sigma[f]] = f;
          rotations.push({ perm, sigma, faceMap });
        }
  }
  if (rotations.length !== 24) throw new Error(`expected 24 rotations, got ${rotations.length}`);
  return rotations;
}

export function isIdentityRotation(rot: Rotation): boolean {
  for (let i = 0; i < 54; i++) if (rot.perm[i] !== i) return false;
  return true;
}

// The facelet string after rotation rot: the sticker at facelet i moves to
// perm[i]. Pure position permutation; the centres move with the stickers.
export function rotateFacelets(s: string, rot: Rotation): string {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[rot.perm[i]] = s[i];
  return out.join('');
}

// Relabel every colour letter c of a facelet string to FACES[sigma[c]].
// Used together with rotateFacelets: rotating the stickers moves the
// centres, so a bare rotation is not a solvable cube in the fixed frame
// (a 180-degree turn about an edge axis even flips the cp/ep parity).
// Relabelling the colours by sigma puts the centres back to standard, so
// the result is the same physical cube seen from a different orientation:
// a valid, solvable cube that the two-phase solver can work on, with a
// different U/D axis. The transformation fixes the solved string.
export function relabelFacelets(s: string, sigma: number[]): string {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[i] = FACES[sigma[FACES.indexOf(s[i])]];
  return out.join('');
}

// The cube in orientation rot: rotate the stickers, then relabel the
// colours by sigma so the centres are standard again. The solver works on
// the result, and a solution for it maps back with mapMovesBack.
export function rotateCube(cube: Cube, rot: Rotation): Cube {
  const s = relabelFacelets(rotateFacelets(cube.toFacelets(), rot), rot.sigma);
  const c = cubeFromFacelets(s);
  if (c === null) throw new Error('rotation produced an invalid cube');
  return c;
}

// Map a move list from the rotated frame back to the original frame.
export function mapMovesBack(moves: number[], rot: Rotation): number[] {
  return moves.map((m) => rot.faceMap[(m / 3) | 0] * 3 + (m % 3));
}

// ---------------------------------------------------------------- coordinates
// A coordinate is one number that captures part of the cube: the twist of
// the corners (3^7 = 2187), the flip of the edges (2^11 = 2048), which four
// edge positions hold the middle-slice edges (C(12,4) = 495), the permutation
// of the corners (8! = 40320), the permutation of the eight non-slice edges
// (8! = 40320) and the permutation of the four slice edges (4! = 24). Phase 1
// drives twist, flip and slice to zero (the subgroup where every corner and
// edge is oriented and the slice edges sit in the slice); phase 2 then solves
// the three permutations with the ten moves that keep the cube in it.

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 495;
const N_CORNPERM = 40320;
const N_EDGEPERM = 40320;
const N_SLICEPERM = 24;

// Binomial coefficient, 0 outside its range.
function cnk(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i > n - k; i--, j++) {
    s *= i;
    s /= j;
  }
  return s;
}

// The Lehmer code of a permutation (factorial number system): for each
// position, how many later entries are smaller. Its digits unrank it back.
function permToIndex(seq: number[]): number {
  let idx = 0;
  const n = seq.length;
  for (let i = 0; i < n - 1; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (seq[j] < seq[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function indexToPerm(idx: number, n: number): number[] {
  const rest: number[] = [];
  for (let i = 0; i < n; i++) rest.push(i);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const d = (idx / FACT[n - 1 - i]) | 0;
    idx -= d * FACT[n - 1 - i];
    out.push(rest.splice(d, 1)[0]);
  }
  return out;
}

// --- twist: base-3 digits of co[0..6]; co[7] follows from the twist sum.
function getTwist(c: Cube): number {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + c.co[i];
  return v;
}
function setTwist(c: Cube, v: number): Cube {
  let parity = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = v % 3;
    parity += c.co[i];
    v = (v / 3) | 0;
  }
  c.co[7] = (3 - (parity % 3)) % 3;
  return c;
}

// --- flip: bits of eo[0..10]; eo[11] follows from the flip parity.
function getFlip(c: Cube): number {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i];
  return v;
}
function setFlip(c: Cube, v: number): Cube {
  let parity = 0;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = v % 2;
    parity += c.eo[i];
    v = (v / 2) | 0;
  }
  c.eo[11] = (2 - (parity % 2)) % 2;
  return c;
}

// --- slice: which four edge positions hold slice edges (cubies 8..11).
// The positions, sorted ascending p0 < p1 < p2 < p3, have colex rank
// C(p0,1) + C(p1,2) + C(p2,3) + C(p3,4); the solved cube (8,9,10,11) ranks
// 494, so the coordinate is 494 minus that rank and solved is 0.
function getSlice(c: Cube): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) pos.push(i);
  return 494 - (cnk(pos[0], 1) + cnk(pos[1], 2) + cnk(pos[2], 3) + cnk(pos[3], 4));
}
function setSlice(c: Cube, v: number): Cube {
  let r = 494 - v;
  const pos: number[] = [];
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (cnk(n + 1, k) <= r) n++;
    pos.unshift(n);
    r -= cnk(n, k);
  }
  const sliceEdges = [8, 9, 10, 11];
  const otherEdges = [0, 1, 2, 3, 4, 5, 6, 7];
  let si = 0;
  let oi = 0;
  for (let i = 0; i < 12; i++) {
    c.ep[i] = pos.includes(i) ? sliceEdges[si++] : otherEdges[oi++];
    c.eo[i] = 0;
  }
  return c;
}

// --- corner permutation: Lehmer code of cp.
function getCornPerm(c: Cube): number {
  return permToIndex(c.cp);
}
function setCornPerm(c: Cube, v: number): Cube {
  c.cp = indexToPerm(v, 8);
  c.co = [0, 0, 0, 0, 0, 0, 0, 0];
  return c;
}

// --- edge permutation of the eight non-slice edges (cubies 0..7) as they sit
// in the eight U/D edge positions (positions 0..7). Only meaningful inside
// the phase-1 subgroup, where no slice edge sits in those positions.
function getEdgePermUD(c: Cube): number {
  return permToIndex(c.ep.slice(0, 8));
}
function setEdgePermUD(c: Cube, v: number): Cube {
  const p = indexToPerm(v, 8);
  for (let i = 0; i < 8; i++) c.ep[i] = p[i];
  for (let i = 8; i < 12; i++) c.ep[i] = i;
  c.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  return c;
}

// --- slice permutation: Lehmer code of the four slice edges (cubies 8..11)
// as they sit in the four slice positions (positions 8..11), shifted to 0..3.
function getSlicePerm(c: Cube): number {
  return permToIndex(c.ep.slice(8, 12).map((e) => e - 8));
}
function setSlicePerm(c: Cube, v: number): Cube {
  const p = indexToPerm(v, 4);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + p[i];
  c.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  return c;
}

// ---------------------------------------------------------------- move tables
// Each table answers: from coordinate x, move m takes it to table[x * 18 + m]
// (or * 10 for the phase-2 tables). Built by applying the move to the
// coordinate's representative cube — a solved cube with only that coordinate
// set — and reading the coordinate back.

const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16]; // U U2 U' R2 F2 D D2 D' L2 B2

function buildMoveTable(size: number, set: (c: Cube, v: number) => Cube, get: (c: Cube) => number, moves: number[]): Int32Array {
  const table = new Int32Array(size * moves.length);
  for (let i = 0; i < size; i++) {
    const base = new Cube();
    set(base, i);
    for (let k = 0; k < moves.length; k++) {
      const c = base.clone().turn(moves[k]);
      table[i * moves.length + k] = get(c);
    }
  }
  return table;
}

const ALL_MOVES = Array.from({ length: 18 }, (_, m) => m);

// ---------------------------------------------------------------- pruning tables
// A pruning table holds, for every value of a pair of coordinates, the fewest
// moves that reach the solved pair: an admissible lower bound on the moves
// still needed, so the search can cut any branch that cannot beat the best
// solution found. Built by breadth-first search from the solved pair, one
// state at a time (a queue, not a scan: each state is expanded once).

function bfsPruning(size: number, moves: number[], next: (state: number, move: number) => number): Uint8Array {
  const dist = new Uint8Array(size).fill(255);
  dist[0] = 0;
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const cur = queue[head++];
    const d = dist[cur];
    for (let k = 0; k < moves.length; k++) {
      const nxt = next(cur, moves[k]);
      if (dist[nxt] === 255) {
        dist[nxt] = d + 1;
        queue[tail++] = nxt;
      }
    }
  }
  return dist;
}

// All tables, built once and shared by every cube of the set.
interface Tables {
  twistMove: Int32Array;
  flipMove: Int32Array;
  sliceMove: Int32Array;
  cornPermMove: Int32Array;
  edgePermMove: Int32Array;
  slicePermMove: Int32Array;
  sliceTwist: Uint8Array;
  sliceFlip: Uint8Array;
  cornSlice: Uint8Array;
  edgeSlice: Uint8Array;
}

export function buildTables(): Tables {
  const twistMove = buildMoveTable(N_TWIST, setTwist, getTwist, ALL_MOVES);
  const flipMove = buildMoveTable(N_FLIP, setFlip, getFlip, ALL_MOVES);
  const sliceMove = buildMoveTable(N_SLICE, setSlice, getSlice, ALL_MOVES);
  const cornPermMove = buildMoveTable(N_CORNPERM, setCornPerm, getCornPerm, MOVES2);
  const edgePermMove = buildMoveTable(N_EDGEPERM, setEdgePermUD, getEdgePermUD, MOVES2);
  const slicePermMove = buildMoveTable(N_SLICEPERM, setSlicePerm, getSlicePerm, MOVES2);
  // Phase 1: (twist, slice) and (flip, slice) together prune far better than
  // either coordinate alone, because the two interact through the moves.
  const sliceTwist = bfsPruning(N_TWIST * N_SLICE, ALL_MOVES, (s, m) => {
    const slice = s % N_SLICE;
    const twist = (s / N_SLICE) | 0;
    return twistMove[twist * 18 + m] * N_SLICE + sliceMove[slice * 18 + m];
  });
  const sliceFlip = bfsPruning(N_FLIP * N_SLICE, ALL_MOVES, (s, m) => {
    const slice = s % N_SLICE;
    const flip = (s / N_SLICE) | 0;
    return flipMove[flip * 18 + m] * N_SLICE + sliceMove[slice * 18 + m];
  });
  // Phase 2: the full corner permutation and the full U/D edge permutation,
  // each paired with the slice permutation. Full permutations prune far
  // better than the six-cubie partial ones: the bound they give sits much
  // closer to the true distance, so the search explores far fewer branches.
  const cornSlice = bfsPruning(N_CORNPERM * N_SLICEPERM, MOVES2, (s, m) => {
    const k = MOVES2.indexOf(m);
    const slice = s % N_SLICEPERM;
    const corn = (s / N_SLICEPERM) | 0;
    return cornPermMove[corn * 10 + k] * N_SLICEPERM + slicePermMove[slice * 10 + k];
  });
  const edgeSlice = bfsPruning(N_EDGEPERM * N_SLICEPERM, MOVES2, (s, m) => {
    const k = MOVES2.indexOf(m);
    const slice = s % N_SLICEPERM;
    const edge = (s / N_SLICEPERM) | 0;
    return edgePermMove[edge * 10 + k] * N_SLICEPERM + slicePermMove[slice * 10 + k];
  });
  return { twistMove, flipMove, sliceMove, cornPermMove, edgePermMove, slicePermMove, sliceTwist, sliceFlip, cornSlice, edgeSlice };
}
export { getTwist, setTwist, getFlip, setFlip, getSlice, setSlice, getCornPerm, setCornPerm, getEdgePermUD, setEdgePermUD, getSlicePerm, setSlicePerm, MOVES2, N_TWIST, N_FLIP, N_SLICE, N_CORNPERM, N_EDGEPERM, N_SLICEPERM };

// ---------------------------------------------------------------- search
// Move-order restrictions: after a move of face f, the same face cannot
// follow, and of an opposite pair only the first face may follow the second
// (U then D, never D then U; R then L; F then B). The two orders reach the
// same cube, so one of them is enough and the search never repeats a state
// that way. last = 6 means no previous move.
const NEXT1: number[][] = Array.from({ length: 7 }, (_, last) => {
  const out: number[] = [];
  for (let face = 0; face < 6; face++) {
    if (last === 6 || (face !== last && face !== last - 3)) {
      for (let p = 0; p < 3; p++) out.push(face * 3 + p);
    }
  }
  return out;
});
const NEXT2: number[][] = Array.from({ length: 7 }, (_, last) =>
  MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3)),
);
// MOVES2[k] is move number; MOVE2_INDEX maps a move number back to its k.
const MOVE2_INDEX = new Int8Array(18).fill(-1);
for (let k = 0; k < MOVES2.length; k++) MOVE2_INDEX[MOVES2[k]] = k;

// A phase-1 solution longer than this is never worth chasing for a short
// total: the useful splits sit near the cube's distance to the subgroup.
const MAX_PHASE1 = 12;

// The search. One instance holds the tables, the node counter, the best
// solution so far and the path being built. Nodes — not the clock — are the
// budget, so two runs of the same cube answer identically.
class Solver {
  T: Tables;
  nodes = 0;
  nodeCap = 0;
  stop = false;
  path: Int8Array;
  best: number[] | null = null;
  bestLen = 99;
  // Phase-1 start coordinates of the cube being solved.
  flip0 = 0;
  twist0 = 0;
  slice0 = 0;
  cube: Cube;

  constructor(T: Tables, cube: Cube) {
    this.T = T;
    this.cube = cube;
    this.path = new Int8Array(32);
    this.flip0 = getFlip(cube);
    this.twist0 = getTwist(cube);
    this.slice0 = getSlice(cube);
  }

  // Lower bound on the moves still needed to reach the subgroup.
  dist1(flip: number, twist: number, slice: number): number {
    return Math.max(this.T.sliceFlip[flip * N_SLICE + slice], this.T.sliceTwist[twist * N_SLICE + slice]);
  }
  // Lower bound on the moves still needed inside the subgroup.
  dist2(corn: number, edge: number, slice: number): number {
    return Math.max(this.T.cornSlice[corn * N_SLICEPERM + slice], this.T.edgeSlice[edge * N_SLICEPERM + slice]);
  }

  // Phase 2: depth-first search inside the subgroup for a solution of
  // exactly `remaining` more moves. Returns true when one is found, with
  // path[depth .. depth + remaining - 1] holding it.
  phase2(depth: number, remaining: number, corn: number, edge: number, slice: number, last: number): boolean {
    if (++this.nodes > this.nodeCap) {
      this.stop = true;
      return false;
    }
    if (remaining === 0) return corn === 0 && edge === 0 && slice === 0;
    if (this.dist2(corn, edge, slice) > remaining) return false;
    for (const m of NEXT2[last]) {
      const k = MOVE2_INDEX[m];
      this.path[depth] = m;
      if (
        this.phase2(
          depth + 1,
          remaining - 1,
          this.T.cornPermMove[corn * 10 + k],
          this.T.edgePermMove[edge * 10 + k],
          this.T.slicePermMove[slice * 10 + k],
          (m / 3) | 0,
        )
      )
        return true;
      if (this.stop) return false;
    }
    return false;
  }

  // Try the phase-1 solution that ends at depth d1: replay its moves on the
  // cube to reach the subgroup's coordinates, then search phase 2 for the
  // shortest completion that keeps the total at or under `limit`.
  startPhase2(d1: number, limit: number): boolean {
    const c = this.cube.clone();
    for (let i = 0; i < d1; i++) c.turn(this.path[i]);
    const corn = getCornPerm(c);
    const edge = getEdgePermUD(c);
    const slice = getSlicePerm(c);
    const last = d1 === 0 ? 6 : (this.path[d1 - 1] / 3) | 0;
    const d2min = this.dist2(corn, edge, slice);
    for (let d2 = d2min; d1 + d2 <= limit; d2++) {
      if (this.phase2(d1, d2, corn, edge, slice, last)) {
        this.best = Array.from(this.path.subarray(0, d1 + d2));
        this.bestLen = d1 + d2;
        return true;
      }
      if (this.stop) return false;
    }
    return false;
  }

  // Phase 1: depth-first search for solutions of exactly `remaining` more
  // moves that reach the subgroup. At each one, try phase 2 for a total at
  // or under `limit`. Stops at the first complete solution (and records it).
  phase1(depth: number, remaining: number, flip: number, twist: number, slice: number, last: number, limit: number): boolean {
    if (++this.nodes > this.nodeCap) {
      this.stop = true;
      return false;
    }
    if (remaining === 0) {
      if (this.dist1(flip, twist, slice) === 0 && (depth === 0 || MOVE2_INDEX[this.path[depth - 1]] < 0)) {
        return this.startPhase2(depth, limit);
      }
      return false;
    }
    if (this.dist1(flip, twist, slice) > remaining) return false;
    for (const m of NEXT1[last]) {
      this.path[depth] = m;
      if (
        this.phase1(
          depth + 1,
          remaining - 1,
          this.T.flipMove[flip * 18 + m],
          this.T.twistMove[twist * 18 + m],
          this.T.sliceMove[slice * 18 + m],
          (m / 3) | 0,
          limit,
        )
      )
        return true;
      if (this.stop) return false;
    }
    return false;
  }

  // The first solution of length at most `limit` the search finds, or null
  // when the node cap runs out first. Phase-1 depths rise from the cube's
  // distance to the subgroup; each phase-1 solution gets its shortest
  // phase-2 completion.
  findFirst(limit: number, nodeCap: number): number[] | null {
    this.nodes = 0;
    this.nodeCap = nodeCap;
    this.stop = false;
    const d1min = this.dist1(this.flip0, this.twist0, this.slice0);
    const d1max = Math.min(MAX_PHASE1, limit);
    for (let d1 = d1min; d1 <= d1max && !this.stop; d1++) {
      if (this.phase1(0, d1, this.flip0, this.twist0, this.slice0, 6, limit)) {
        return this.best;
      }
    }
    return this.best;
  }
}

// Solve one cube: find any solution, then spend the remaining nodes hunting
// for shorter ones, one target length at a time. A shorter target that the
// budget cannot reach ends the hunt; the best so far stands. The first
// solution may use the whole budget when the cube is hard — it stops the
// moment it finds one, so easy cubes leave almost all of it for the hunt,
// and no cube is left unanswered for want of a first solution.
function solveCube(T: Tables, cube: Cube, budget: number, maxLen: number): number[] | null {
  const solver = new Solver(T, cube);
  let best = solver.findFirst(maxLen, budget);
  if (best === null) return null;
  let spent = solver.nodes;
  let bestLen = best.length;
  for (let target = bestLen - 1; target >= 14 && spent < budget; target--) {
    const s2 = new Solver(T, cube);
    const cap = budget - spent;
    const got = s2.findFirst(target, cap);
    spent += s2.nodes;
    if (got !== null && got.length <= target) {
      best = got;
      bestLen = got.length;
    } else {
      break;
    }
  }
  return best;
}

// Solve a cube and its inverse and keep the shorter answer. The inverse is
// a genuinely different search — a cube whose forward search stalls at 20
// often gives up a 19 the other way round — and it costs only its own share
// of the node budget, spent looking for something strictly shorter.
// Solve a cube forward and from its inverse, keeping the shorter of the
// two, with the search capped at maxLen moves. The inverse often finds a
// shorter decomposition than the forward search alone.
function solveBothWays(T: Tables, cube: Cube, budget: number, maxLen = 22): number[] {
  const half = budget >> 1;
  const fwd = solveCube(T, cube, half, maxLen);
  if (fwd === null) {
    const invOnly = solveCube(T, cube.inverse(), budget - half, maxLen);
    if (invOnly === null) throw new Error('no solution found');
    return invertMoves(invOnly);
  }
  if (fwd.length <= 14) return fwd;
  const inv = solveCube(T, cube.inverse(), budget - half, fwd.length - 1);
  if (inv !== null && inv.length < fwd.length) return invertMoves(inv);
  return fwd;
}

// Solve one orientation, forward and inverse, accepting only a solution of
// at most maxLen moves. Returns the shorter of the two directions, or null
// when neither direction reaches maxLen within the budget.
function solveOrientation(T: Tables, cube: Cube, budget: number, maxLen: number): number[] | null {
  const half = budget >> 1;
  const fwd = solveCube(T, cube, half, maxLen);
  const inv = solveCube(T, cube.inverse(), budget - half, maxLen);
  let best: number[] | null = null;
  if (fwd !== null) best = fwd;
  if (inv !== null) {
    const invMoves = invertMoves(inv);
    if (best === null || invMoves.length < best.length) best = invMoves;
  }
  return best;
}

// ------------------------------------------------------------------ layers
// Node budgets (deterministic; the clock is never consulted for decisions).
// Measured on the practice set (2026-12-07): the identity orientation is
// where extra nodes pay. solveBothWays at 12M/cube scores 688,253; at 24M
// it scores ~698,000 (i003 21->20, i008 19->18); at 48M ~703,000
// (i009 20->19). A shorter two-phase solution costs ~7M nodes to find
// (i008's 18 needs 6.9M), so a 1M cap per orientation finds nothing:
// multi-orientation graded 688,253, identical to baseline, and no
// orientation beats i001's 19 even with a 12M cap. The budget is therefore
// concentrated on the identity orientation; the orientation layer below
// stays in the code but is disabled by a zero cap. 36M captures everything
// 48M does (i009 20->19 as well) at a safer runtime.
const NODES_IDENTITY = 36_000_000;
const NODES_PER_ORIENTATION = 0;
const NODES_PER_CUBE = NODES_IDENTITY + 23 * NODES_PER_ORIENTATION;

// Layer 2 — multi-orientation: solve the cube in every orientation and keep
// the shortest solution. A different orientation gives a different two-phase
// decomposition, so the shortest across 24 orientations can beat the single
// orientation result. The identity orientation is the safety net: it always
// yields a valid solution first, so every cube is answered.
export function solveMultiOrientation(T: Tables, cube: Cube, rotations: Rotation[]): number[] {
  let best = solveBothWays(T, cube, NODES_IDENTITY, 22);
  let bestLen = best.length;
  for (const rot of rotations) {
    if (bestLen <= 14) break; // cannot beat the floor of the hunt
    const rotated = rotateCube(cube, rot);
    const got = solveOrientation(T, rotated, NODES_PER_ORIENTATION, bestLen - 1);
    if (got !== null && got.length < bestLen) {
      best = mapMovesBack(got, rot);
      bestLen = best.length;
    }
  }
  return best;
}

// ---------------------------------------------------------------- layer 4
// Combine adjacent moves on the same face: quarter turns add mod 4, so
// R R' cancels, R R becomes R2, R2 R2 cancels. The two-phase search never
// emits such pairs (its move ordering forbids them), but this is the safety
// net for solutions assembled across layers.
const QUARTERS = (power: number): number => (power === 0 ? 1 : power === 1 ? 2 : 3);
const POWER_OF = (q: number): number => (q === 1 ? 0 : q === 2 ? 1 : 2);
export function simplifyMoves(moves: number[]): number[] {
  const out: number[] = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    if (out.length > 0 && ((out[out.length - 1] / 3) | 0) === face) {
      const last = out[out.length - 1];
      const sum = (QUARTERS(last % 3) + QUARTERS(m % 3)) % 4;
      out.pop();
      if (sum !== 0) out.push(face * 3 + POWER_OF(sum));
      continue;
    }
    out.push(m);
  }
  return out;
}

// Verify a move list solves the cube by replaying it.
export function verifySolution(cube: Cube, moves: number[]): boolean {
  return cube.clone().apply(moves).isSolved();
}

// ---------------------------------------------------------------- driver
// Nodes per cube are split by solveMultiOrientation: NODES_IDENTITY for the
// identity orientation, NODES_PER_ORIENTATION for each other rotation.
// The whole set shares one wall budget, so this is the number the run is
// sized by: table building plus ten cubes at this budget must stay well
// inside it. No wall-clock value is ever used to decide anything.

function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const T = buildTables();
  const rotations = buildRotations().filter((r) => !isIdentityRotation(r));
  for (const id of readdirSync(inputDir).sort()) {
    const text = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
    const cube = cubeFromFacelets(text);
    if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
    // Layer 1+2: two-phase across all 24 orientations, shortest wins.
    let moves = solveMultiOrientation(T, cube, rotations);
    // Layer 4: remove cancelling moves, then prove the result solves.
    moves = simplifyMoves(moves);
    if (!verifySolution(cube, moves)) throw new Error(`${id}: solution does not solve the cube`);
    mkdirSync(join(outputDir, id), { recursive: true });
    writeFileSync(join(outputDir, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}

export { Solver, solveCube, solveBothWays, buildTables as buildTablesExport };

// Run only when this file is the entry point, so tests can import it.
import { fileURLToPath } from 'node:url';
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
