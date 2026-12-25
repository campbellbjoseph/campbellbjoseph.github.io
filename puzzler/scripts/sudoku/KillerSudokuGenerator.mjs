/**
 * Killer Sudoku puzzle generation
 */

import { createEmptyGrid, isValidCoord, shuffleArray, cloneGrid } from '../core/Grid.mjs';
import { RowColumnUniqueness, BoxUniqueness, DiagonalUniqueness, CompositeConstraint } from '../core/Constraint.mjs';
import { createPossibleValuesMap } from '../core/Solver.mjs';
import { KillerSolver } from './KillerSolver.mjs';
import { KillerCageConstraint } from './SudokuConstraints.mjs';

/**
 * Box dimension configurations for different grid sizes
 */
const BOX_CONFIGS = {
    4: { rows: 2, cols: 2 },
    6: { rows: 2, cols: 3 },
    9: { rows: 3, cols: 3 },
    12: { rows: 3, cols: 4 }
};

/**
 * Difficulty settings for cage sizes
 */
const DIFFICULTY_CAGE_SIZES = {
    0: [1, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3],           // Easy - reduced single cells
    1: [1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 3, 4, 4],         // Medium - no single cells
    2: [1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 3, 3, 4, 4, 4, 5]      // Hard - no single cells
};

/**
 * Represents a cage in a Killer Sudoku puzzle
 */
export class KillerCage {
    /**
     * @param {number} id - Unique cage identifier
     * @param {[number, number][]} cells - Array of [row, col] coordinates
     * @param {number} target - Target sum
     */
    constructor(id, cells, target = null) {
        this.id = id;
        this.cells = cells;
        this.target = target;
    }
}

/**
 * Represents a complete Killer Sudoku puzzle
 */
export class KillerSudokuPuzzle {
    /**
     * @param {number} n - Grid size
     * @param {number} boxRows - Rows per box
     * @param {number} boxCols - Columns per box
     * @param {KillerCage[]} cages - Array of cages
     * @param {number[][]} solution - Solution grid
     * @param {number} difficulty - Difficulty level (0-2)
     * @param {boolean} sudokuX - Whether this is a Sudoku X (diagonal constraints)
     */
    constructor(n, boxRows, boxCols, cages, solution, difficulty, sudokuX = false) {
        this.n = n;
        this.boxRows = boxRows;
        this.boxCols = boxCols;
        this.cages = cages;
        this.solution = solution;
        this.difficulty = difficulty;
        
        // For compatibility with UI
        this.specialFlags = {
            mod: false,
            gcd: false,
            lcm: false,
            zero: false,
            hidden: false,
            sudokuX: sudokuX
        };
    }

    /**
     * Gets the cage grid (cell -> cage id mapping)
     * @returns {number[][]}
     */
    getCageGrid() {
        const grid = createEmptyGrid(this.n);
        for (const cage of this.cages) {
            for (const [r, c] of cage.cells) {
                grid[r][c] = cage.id;
            }
        }
        return grid;
    }

    /**
     * Gets cage by cell coordinate
     * @param {number} row 
     * @param {number} col 
     * @returns {KillerCage|null}
     */
    getCageAt(row, col) {
        return this.cages.find(cage => 
            cage.cells.some(([r, c]) => r === row && c === col)
        ) || null;
    }
}

/**
 * Generates a valid Sudoku grid using backtracking
 * @param {number} n - Grid size
 * @param {number} boxRows - Rows per box
 * @param {number} boxCols - Columns per box
 * @param {boolean} sudokuX - Whether to enforce diagonal constraints
 * @returns {number[][]|null} Valid Sudoku grid or null if failed
 */
export function generateSudokuGrid(n, boxRows, boxCols, sudokuX = false) {
    const grid = createEmptyGrid(n);
    const rowConstraint = new RowColumnUniqueness();
    const boxConstraint = new BoxUniqueness(boxRows, boxCols);
    const diagonalConstraint = sudokuX ? new DiagonalUniqueness() : null;
    
    // Create array of all values and shuffle for randomness
    const values = Array.from({ length: n }, (_, i) => i + 1);
    
    function solve(row, col) {
        if (row === n) {
            return true; // Filled all rows
        }
        
        const nextCol = (col + 1) % n;
        const nextRow = col + 1 === n ? row + 1 : row;
        
        // Shuffle values for this cell
        const shuffledValues = [...values];
        shuffleArray(shuffledValues);
        
        for (const value of shuffledValues) {
            if (rowConstraint.canPlace(grid, [row, col], value, n) &&
                boxConstraint.canPlace(grid, [row, col], value, n) &&
                (!diagonalConstraint || diagonalConstraint.canPlace(grid, [row, col], value, n))) {
                grid[row][col] = value;
                
                if (solve(nextRow, nextCol)) {
                    return true;
                }
                
                grid[row][col] = -1;
            }
        }
        
        return false;
    }
    
    if (solve(0, 0)) {
        return grid;
    }
    
    return null;
}

/**
 * Generates cages using random BFS expansion
 * Cages may hold repeated digits where Sudoku rules allow it
 * @param {number[][]} grid - Solution grid
 * @param {number} n - Grid size
 * @param {number} difficulty - Difficulty level (0-2)
 * @returns {{cageGrid: number[][], cages: KillerCage[]}}
 */
export function generateCages(grid, n, difficulty) {
    const cageGrid = createEmptyGrid(n);
    const cages = [];
    const cageSizes = DIFFICULTY_CAGE_SIZES[difficulty] || DIFFICULTY_CAGE_SIZES[0];
    
    let slotsLeft = n * n;
    let currentCageId = 0;
    
    while (slotsLeft > 0) {
        // Pick random cage size
        const targetSize = cageSizes[Math.floor(Math.random() * cageSizes.length)];
        
        // Find first empty cell
        let root = null;
        for (let r = 0; r < n && !root; r++) {
            for (let c = 0; c < n && !root; c++) {
                if (cageGrid[r][c] === -1) {
                    root = [r, c];
                }
            }
        }
        
        if (!root) break;
        
        // BFS expansion
        const cageCells = [];
        const queue = [root];
        const directions = [[-1, 0], [0, -1], [1, 0], [0, 1]];
        const visited = new Set();
        
        while (queue.length > 0 && cageCells.length < targetSize) {
            const current = queue.shift();
            const [r, c] = current;
            const key = `${r}-${c}`;
            
            if (visited.has(key)) continue;
            visited.add(key);
            
            // Skip if already assigned to a cage
            if (cageGrid[r][c] !== -1) continue;
            
            // Add to cage
            cageCells.push(current);
            cageGrid[r][c] = currentCageId;
            
            // Add neighbors in random order
            const shuffledDirs = [...directions];
            shuffleArray(shuffledDirs);
            
            for (const [dr, dc] of shuffledDirs) {
                const nr = r + dr;
                const nc = c + dc;
                const nkey = `${nr}-${nc}`;
                
                if (isValidCoord([nr, nc], n) && 
                    cageGrid[nr][nc] === -1 && 
                    !visited.has(nkey)) {
                    queue.push([nr, nc]);
                }
            }
        }
        
        // Calculate cage sum
        const sum = cageCells.reduce((acc, [r, c]) => acc + grid[r][c], 0);
        
        cages.push(new KillerCage(currentCageId, cageCells, sum));
        slotsLeft -= cageCells.length;
        currentCageId++;
    }
    
    return { cageGrid, cages };
}

/**
 * Creates constraints for solving/validating Killer Sudoku
 * @param {number} n - Grid size
 * @param {number} boxRows - Rows per box
 * @param {number} boxCols - Columns per box
 * @param {KillerCage[]} cages - Array of cages
 * @param {boolean} sudokuX - Whether to enforce diagonal constraints
 * @returns {CompositeConstraint}
 */
export function createConstraints(n, boxRows, boxCols, cages, sudokuX = false) {
    const composite = new CompositeConstraint();
    
    // Add Sudoku constraints
    composite.add(new RowColumnUniqueness());
    composite.add(new BoxUniqueness(boxRows, boxCols));
    
    // Add diagonal constraint for Sudoku X
    if (sudokuX) {
        composite.add(new DiagonalUniqueness());
    }
    
    // Add cage constraints
    for (const cage of cages) {
        composite.add(new KillerCageConstraint(cage.cells, cage.target));
    }
    
    return composite;
}

/**
 * Precomputes possible values for each cell
 * @param {number} n - Grid size
 * @param {KillerCage[]} cages - Array of cages
 * @returns {Map<string, number[]>}
 */
export function precomputePossibleValues(n, cages) {
    // For Killer Sudoku, all values 1-n are initially possible
    // Cage constraints narrow this down during solving
    return createPossibleValuesMap(n, false, null);
}

/** Splits `cells` into random connected pieces, with sizes drawn from `sizes` */
function partitionRegion(cells, sizes) {
    const minSize = Math.min(...sizes);
    const free = new Map(cells.map(cell => [`${cell[0]}-${cell[1]}`, cell]));
    const neighbours = ([r, c]) => [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]
        .map(([nr, nc]) => free.get(`${nr}-${nc}`))
        .filter(Boolean);
    const pieces = [];

    while (free.size > 0) {
        // Start from the most hemmed-in cell so fewer cells get stranded
        const order = [...free.values()];
        shuffleArray(order);
        order.sort((a, b) => neighbours(a).length - neighbours(b).length);

        const size = sizes[Math.floor(Math.random() * sizes.length)];
        const piece = [order[0]];
        free.delete(`${order[0][0]}-${order[0][1]}`);
        while (piece.length < size) {
            const frontier = piece.flatMap(neighbours);
            if (frontier.length === 0) break;
            const next = frontier[Math.floor(Math.random() * frontier.length)];
            if (!free.delete(`${next[0]}-${next[1]}`)) continue;
            piece.push(next);
        }
        if (piece.length < minSize) return null;
        pieces.push(piece);
    }
    return pieces;
}

/**
 * Redraws the cage containing `cell` together with one neighbouring cage
 * @returns {[number, number][][]|null} New list of cage cell arrays
 */
function redrawAround(layout, cell, sizes) {
    const owner = new Map();
    layout.forEach((cells, i) => cells.forEach(([r, c]) => owner.set(`${r}-${c}`, i)));

    const first = owner.get(`${cell[0]}-${cell[1]}`);
    const adjacent = layout[first]
        .flatMap(([r, c]) => [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]])
        .map(([r, c]) => owner.get(`${r}-${c}`))
        .filter(i => i !== undefined && i !== first);
    const second = adjacent[Math.floor(Math.random() * adjacent.length)];

    const pieces = partitionRegion([...layout[first], ...layout[second]], sizes);
    return pieces && [...layout.filter((_, i) => i !== first && i !== second), ...pieces];
}

/**
 * Generates a valid Killer Sudoku puzzle with exactly one solution
 *
 * Starts from random cages, then keeps redrawing cages around cells where
 * a second solution differs until only the intended solution is left.
 *
 * @param {number} n - Grid size (4, 6 or 9)
 * @param {number} difficulty - Difficulty (0-2)
 * @param {boolean} sudokuX - Whether to enforce diagonal constraints
 * @param {number} maxAttempts - Maximum fresh grids to try
 * @returns {KillerSudokuPuzzle|null}
 */
export function generatePuzzle(n, difficulty, sudokuX = false, maxAttempts = 50) {
    const boxConfig = BOX_CONFIGS[n];
    if (!boxConfig) {
        console.error(`Unsupported grid size: ${n}`);
        return null;
    }

    const { rows: boxRows, cols: boxCols } = boxConfig;
    const sizes = DIFFICULTY_CAGE_SIZES[difficulty] || DIFFICULTY_CAGE_SIZES[0];
    const minSize = Math.min(...sizes);
    const maxCages = 52; // one CHAR_SET character per cage ID

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const solution = generateSudokuGrid(n, boxRows, boxCols, sudokuX);
        if (!solution) continue;

        const toCages = layout => layout.map((cells, id) => new KillerCage(
            id, cells, cells.reduce((sum, [r, c]) => sum + solution[r][c], 0)));

        let layout = generateCages(solution, n, difficulty).cages.map(cage => cage.cells);

        for (let step = 0; step < 400; step++) {
            // Cells where a wrong solution differs from the intended one
            let differing = [];
            const small = layout.some(cells => cells.length < minSize);

            if (layout.length <= maxCages) {
                const solver = new KillerSolver(n, boxRows, boxCols, toCages(layout), sudokuX);
                const { solutions, aborted } = solver.solve(2, 3000);
                const other = solutions.find(grid =>
                    grid.some((row, r) => row.some((v, c) => v !== solution[r][c])));

                if (!other && !aborted && !small) {
                    return new KillerSudokuPuzzle(
                        n, boxRows, boxCols, toCages(layout), solution, difficulty, sudokuX);
                }
                if (other) {
                    other.forEach((row, r) => row.forEach((v, c) => {
                        if (v !== solution[r][c]) differing.push([r, c]);
                    }));
                }
            }

            // Cages below the minimum size get fixed first
            if (small) differing = layout.filter(cells => cells.length < minSize).flat();
            if (differing.length === 0) {
                differing = layout[Math.floor(Math.random() * layout.length)];
            }

            const cell = differing[Math.floor(Math.random() * differing.length)];
            layout = redrawAround(layout, cell, sizes) || layout;
        }
    }

    console.log(`Failed to generate puzzle after ${maxAttempts} attempts`);
    return null;
}

/**
 * Gets box configuration for a grid size
 * @param {number} n - Grid size
 * @returns {{rows: number, cols: number}|null}
 */
export function getBoxConfig(n) {
    return BOX_CONFIGS[n] || null;
}