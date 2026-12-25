/**
 * Fast Killer Sudoku solver: bitmask candidates, constraint propagation,
 * and "45 rule" sums. Digits may repeat in a cage where Sudoku rules allow it.
 */

const MAX_EXACT_CELLS = 6; // larger sum groups only get a min/max check

const bitValue = (mask) => 32 - Math.clz32(mask); // highest digit in mask
const lowValue = (mask) => bitValue(mask & -mask);

function popCount(mask) {
    let count = 0;
    for (; mask; mask &= mask - 1) count++;
    return count;
}

export class KillerSolver {
    constructor(n, boxRows, boxCols, cages, sudokuX = false) {
        this.n = n;
        const cellCount = n * n;

        // Units: every group that must contain each digit exactly once
        const rows = [], cols = [], boxes = [];
        for (let i = 0; i < n; i++) {
            rows.push(Array.from({ length: n }, (_, c) => i * n + c));
            cols.push(Array.from({ length: n }, (_, r) => r * n + i));
        }
        for (let br = 0; br < n; br += boxRows) {
            for (let bc = 0; bc < n; bc += boxCols) {
                const box = [];
                for (let r = br; r < br + boxRows; r++) {
                    for (let c = bc; c < bc + boxCols; c++) box.push(r * n + c);
                }
                boxes.push(box);
            }
        }
        this.units = [...rows, ...cols, ...boxes];
        if (sudokuX) {
            this.units.push(Array.from({ length: n }, (_, i) => i * n + i));
            this.units.push(Array.from({ length: n }, (_, i) => i * n + n - 1 - i));
        }

        const peerSets = Array.from({ length: cellCount }, () => new Set());
        for (const unit of this.units) {
            for (const a of unit) {
                for (const b of unit) if (a !== b) peerSets[a].add(b);
            }
        }
        this.peers = peerSets.map(s => [...s]);
        this.isPeer = peerSets;

        // Sum groups: the real cages, plus sums implied by the 45 rule
        this.sums = [];
        const seen = new Set();
        const addSum = (cells, target) => {
            const key = [...cells].sort((a, b) => a - b).join(',');
            if (cells.length === 0 || seen.has(key)) return;
            seen.add(key);
            this.sums.push({ cells, target });
        };

        const real = cages.map(cage => ({
            cells: cage.cells.map(([r, c]) => r * n + c),
            target: cage.target
        }));
        real.forEach(cage => addSum(cage.cells, cage.target));

        const unitTotal = (n * (n + 1)) / 2;
        const regions = this.units.map(cells => ({ cells, total: unitTotal }));
        // Blocks of 2 to 4 neighbouring rows or columns
        for (const lines of [rows, cols]) {
            for (let size = 2; size <= 4; size++) {
                for (let start = 0; start + size <= n; start++) {
                    regions.push({
                        cells: lines.slice(start, start + size).flat(),
                        total: size * unitTotal
                    });
                }
            }
        }

        for (const { cells, total } of regions) {
            const region = new Set(cells);
            const inside = real.filter(k => k.cells.every(i => region.has(i)));
            const touching = real.filter(k => k.cells.some(i => region.has(i)));

            // Innies: region cells not covered by cages fully inside it
            const covered = new Set(inside.flatMap(k => k.cells));
            const innies = cells.filter(i => !covered.has(i));
            if (innies.length <= MAX_EXACT_CELLS) {
                addSum(innies, total - inside.reduce((s, k) => s + k.target, 0));
            }

            // Outies: cells sticking out of the cages that touch it
            const outies = touching.flatMap(k => k.cells).filter(i => !region.has(i));
            if (outies.length <= MAX_EXACT_CELLS) {
                addSum(outies, touching.reduce((s, k) => s + k.target, 0) - total);
            }
        }

        this.sumsOfCell = Array.from({ length: cellCount }, () => []);
        this.sums.forEach((sum, index) => {
            for (const i of sum.cells) this.sumsOfCell[i].push(index);
        });
    }

    /**
     * Searches for up to `limit` solutions.
     * @returns {{solutions: number[][][], aborted: boolean}} aborted means
     *          the node budget ran out, so the answer is incomplete
     */
    solve(limit = 2, maxNodes = Infinity) {
        const { n } = this;
        const solutions = [];
        let nodes = 0;
        let aborted = false;

        const search = (domains) => {
            if (!this._propagate(domains)) return;

            let best = -1, bestSize = Infinity;
            for (let i = 0; i < domains.length; i++) {
                const size = popCount(domains[i]);
                if (size > 1 && size < bestSize) {
                    best = i;
                    bestSize = size;
                }
            }

            if (best === -1) {
                solutions.push(Array.from({ length: n }, (_, r) =>
                    Array.from({ length: n }, (_, c) => lowValue(domains[r * n + c]))));
                return;
            }

            for (let mask = domains[best]; mask; mask &= mask - 1) {
                if (solutions.length >= limit || aborted) return;
                if (++nodes > maxNodes) {
                    aborted = true;
                    return;
                }
                const next = domains.slice();
                next[best] = mask & -mask;
                search(next);
            }
        };

        search(new Int32Array(n * n).fill((1 << n) - 1));
        return { solutions, aborted };
    }

    /** Narrows candidates until nothing changes. False means contradiction. */
    _propagate(domains) {
        const done = new Uint8Array(domains.length);
        const dirty = new Set(this.sums.keys());

        const restrict = (i, mask) => {
            const next = domains[i] & mask;
            if (next === domains[i]) return true;
            domains[i] = next;
            for (const s of this.sumsOfCell[i]) dirty.add(s);
            return next !== 0;
        };

        for (;;) {
            let progressed = false;

            // A solved cell removes its digit from every cell it can see
            for (let i = 0; i < domains.length; i++) {
                if (done[i] || (domains[i] & (domains[i] - 1))) continue;
                done[i] = 1;
                progressed = true;
                for (const p of this.peers[i]) {
                    if (!restrict(p, ~domains[i])) return false;
                }
            }
            if (progressed) continue;

            // A digit with only one possible place in a unit goes there
            const all = (1 << this.n) - 1;
            for (const unit of this.units) {
                let once = 0, twice = 0;
                for (const i of unit) {
                    twice |= once & domains[i];
                    once |= domains[i];
                }
                if (once !== all) return false;
                const single = once & ~twice;
                if (!single) continue;
                for (const i of unit) {
                    const hit = domains[i] & single;
                    if (hit && hit !== domains[i]) {
                        if (hit & (hit - 1)) return false;
                        restrict(i, hit);
                        progressed = true;
                    }
                }
            }
            if (progressed) continue;

            if (dirty.size === 0) return true;
            const index = dirty.values().next().value;
            dirty.delete(index);
            if (!this._pruneSum(this.sums[index], domains, restrict)) return false;
        }
    }

    _pruneSum({ cells, target }, domains, restrict) {
        const count = cells.length;

        if (count > MAX_EXACT_CELLS) {
            let min = 0, max = 0;
            for (const i of cells) {
                min += lowValue(domains[i]);
                max += bitValue(domains[i]);
            }
            if (target < min || target > max) return false;
            for (const i of cells) {
                const low = target - (max - bitValue(domains[i]));
                const high = target - (min - lowValue(domains[i]));
                let allowed = 0;
                for (let v = Math.max(1, low); v <= Math.min(this.n, high); v++) {
                    allowed |= 1 << (v - 1);
                }
                if (!restrict(i, allowed)) return false;
            }
            return true;
        }

        // Small groups: try every assignment and keep digits that appear in one
        const restMin = new Array(count + 1).fill(0);
        const restMax = new Array(count + 1).fill(0);
        for (let k = count - 1; k >= 0; k--) {
            restMin[k] = restMin[k + 1] + lowValue(domains[cells[k]]);
            restMax[k] = restMax[k + 1] + bitValue(domains[cells[k]]);
        }

        const supported = new Array(count).fill(0);
        const chosen = new Array(count);
        const place = (k, remaining) => {
            if (k === count) {
                for (let j = 0; j < count; j++) supported[j] |= 1 << (chosen[j] - 1);
                return;
            }
            for (let mask = domains[cells[k]]; mask; mask &= mask - 1) {
                const v = lowValue(mask);
                const left = remaining - v;
                if (left < restMin[k + 1] || left > restMax[k + 1]) continue;
                let clash = false;
                for (let j = 0; j < k; j++) {
                    if (chosen[j] === v && this.isPeer[cells[k]].has(cells[j])) {
                        clash = true;
                        break;
                    }
                }
                if (clash) continue;
                chosen[k] = v;
                place(k + 1, left);
            }
        };
        place(0, target);

        return cells.every((i, k) => restrict(i, supported[k]));
    }
}