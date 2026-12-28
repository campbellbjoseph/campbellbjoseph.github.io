/**
 * KenKen Game - Main entry point
 * Orchestrates puzzle generation, rendering, and gameplay
 */

import { generatePuzzle, generateDailyPuzzle } from './kenken/KenKenGenerator.mjs';
import { encode, decode, parseQueryString, createNewPuzzleUrl } from './kenken/KenKenSerializer.mjs';
import { GameState } from './ui/GameState.mjs';
import { BoardRenderer } from './ui/BoardRenderer.mjs';
import { Controls } from './ui/Controls.mjs';

/**
 * Main game controller
 */
export class KenKenGame {
    constructor() {
        this.puzzle = null;
        this.state = null;
        this.renderer = null;
        this.controls = null;
        this.timerInterval = null;
    }

    /**
     * Initializes the game from URL parameters
     */
    init() {
        const queryString = location.search.substring(1);
        const parsed = parseQueryString(queryString);
        
        switch (parsed.mode) {
            case 'daily':
                this._handleDailyPuzzle(parsed.params);
                break;
            case 'load':
                this._loadPuzzle(parsed.params.puzzleId);
                break;
            case 'generate':
                this._generatePuzzle(parsed.params);
                break;
            case 'error':
                alert(parsed.params.message || 'Invalid puzzle configuration');
                location.href = 'index.html';
                break;
            default:
                console.error('Unknown puzzle mode');
                location.href = 'index.html';
        }
    }

    /**
     * Handles daily puzzle mode
     */
    _handleDailyPuzzle(params) {
        const type = Number(params.type);
        const sizes = [[6, 0], [6, 2], [8, 1]];
        const [x, y] = sizes[type];

        // Local date (YYYY-MM-DD), the same format index.html reads.
        // Read once, so the puzzle and the saved date can't disagree at midnight
        const date = new Date().toLocaleDateString('en-CA');
        const puzzleId = encode(generateDailyPuzzle(x, y, date));

        // Remember that this ID is a daily puzzle, and for which day
        localStorage.setItem(puzzleId, JSON.stringify({ type, date }));
        location.replace(`puzzle.html?0|${puzzleId}`);
    }

    /**
     * Loads a puzzle from encoded ID
     * @param {string} puzzleId 
     */
    _loadPuzzle(puzzleId) {
        console.log('Loading puzzle from ID:', puzzleId.substring(0, 10) + '...');
        this.puzzle = decode(puzzleId);
        this._startGame(puzzleId);
    }

    /**
     * Generates a new puzzle
     * @param {object} params 
     */
    _generatePuzzle(params) {
        console.log('Generating puzzle with params:', params);
        
        const specialFlags = {
            mod: params.mod,
            gcd: params.gcd,
            lcm: params.lcm,
            zero: params.zero,
            hidden: params.hidden
        };
        
        this.puzzle = generatePuzzle(params.n, params.difficulty, specialFlags);
        
        if (!this.puzzle) {
            alert('Failed to generate puzzle. Please try again.');
            location.href = 'index.html';
            return;
        }
        
        const puzzleId = encode(this.puzzle);
        this._startGame(puzzleId);
    }

    /**
     * Starts the game with a loaded/generated puzzle
     * @param {string} puzzleId 
     */
    _startGame(puzzleId) {
        // Initialize state
        this.state = new GameState(this.puzzle);
        
        // Initialize renderer
        this.renderer = new BoardRenderer(this.puzzle, this.state);
        
        // Initialize controls
        this.controls = new Controls(this.state, this.renderer);
        
        // Set up win handler
        this.controls.onWin = (stats) => this._handleWin(stats);
        
        // Render everything
        this._render(puzzleId);
        
        // Start timer
        this._startTimer();
        
        console.log('Game started:', this.puzzle);
    }

    /**
     * Renders all game elements
     * @param {string} puzzleId 
     */
    _render(puzzleId) {
        const boardEl = document.getElementById('board');
        const digitsEl = document.getElementById('digits');
        const buttonsEl = document.getElementById('buttons');
        const solvingEl = document.getElementById('solving');
        const titleEl = document.getElementById('title');
        const noteDivEl = document.getElementById('note-div');
        
        // Initialize and render board
        this.renderer.initBoard(boardEl);
        this.renderer.renderBoard();
        
        // Render digits
        this.renderer.renderDigits(digitsEl);
        
        // Initialize mode indicator (shows "Entering numbers." by default)
        this.renderer.initModeIndicator(noteDivEl);
        
        // Render controls
        this.renderer.renderControls(buttonsEl, {
            onSubmit: () => this.controls.checkMistakes(),
            onDelete: () => {
                if (this.state.isDeleting) {
                    this.controls._stopDeleting();
                } else {
                    this.controls.startDeleting();
                }
            },
            onNote: () => {
                if (this.state.isTakingNotes) {
                    this.controls._stopNotes();
                } else {
                    this.controls.startNotes();
                }
            },
            onHover: () => this.controls.toggleHoverMode(),
            onHint: () => this.controls.useHint(),
            onReset: () => this.controls.reset()
        });
        
        // Render pause button
        this.renderer.renderPauseButton(titleEl, () => this.controls.pause());
        
        // Render puzzle ID
        this.renderer.renderPuzzleId(solvingEl, puzzleId);
        
        // Render hidden clue input if needed
        if (this.puzzle.specialFlags.hidden) {
            this.renderer.renderHiddenClueInput(solvingEl);
        }
        
        // Initialize controls
        this.controls.init();
        
        // Set up copy button
        this._setupCopyButton(puzzleId);
    }

    /**
     * Sets up the copy puzzle ID button
     * @param {string} puzzleId 
     */
    _setupCopyButton(puzzleId) {
        const copyButton = document.getElementById('copybutton');
        if (copyButton) {
            copyButton.onclick = () => {
                navigator.clipboard.writeText(puzzleId);
                copyButton.textContent = 'Copied!';
            };
        }
    }

    /**
     * Starts the game timer
     */
    _startTimer() {
        this.state.startTimer();
        
        this.timerInterval = setInterval(() => {
            if (!this.state.isWon && !this.state.isPaused) {
                const time = this.state.getFormattedTime();
                this.renderer.updateTimer(time.minutes, time.seconds);
            }
        }, 1000);
    }

    /**
     * Handles win condition
     * @param {object} stats 
     */
    _handleWin(stats) {
        if (this.timerInterval) {
            clearInterval(this.timerInterval);
        }
        this.controls.destroy();

        this.renderer.showWinScreen(
            stats,
            () => this._playAgain(),
            () => this._tryAgain()
        );

        this._recordDailyWin();
    }

    _recordDailyWin() {
        const parsed = parseQueryString(location.search.substring(1));
        if (parsed.mode !== 'load') return;

        const info = JSON.parse(localStorage.getItem(parsed.params.puzzleId));
        if (!info?.date) return; // not a daily puzzle

        this._recordDailyTime(info);

        const progress = JSON.parse(localStorage.getItem('dailyProgress')) || {};
        const solved = new Set(progress[info.date]);
        const required = ['kenken-0', 'kenken-1', 'kenken-2'];
        const wasComplete = required.every(id => solved.has(id));

        solved.add(`kenken-${info.type}`);
        progress[info.date] = [...solved];
        localStorage.setItem('dailyProgress', JSON.stringify(progress));

        if (!wasComplete && required.every(id => solved.has(id))) {
            // Short delay so the win screen appears first
            setTimeout(() => alert('🎉 You solved all the daily KenKens! Return to the menu to see your prize!'), 300);
        }
    }

    /**
     * Saves how long a daily puzzle took. Only the first solve counts,
     * so replaying a solved puzzle can't improve the time.
     * @param {{type: number, date: string}} info
     */
    _recordDailyTime(info) {
        const times = JSON.parse(localStorage.getItem('dailyTimes')) || {};
        const day = times[info.date] || {};
        const id = `kenken-${info.type}`;
        const progress = JSON.parse(localStorage.getItem('dailyProgress')) || {};
        if (day[id] || progress[info.date]?.includes(id)) return;

        const { minutes, seconds } = this.state.getFormattedTime();
        day[id] = `${Number(minutes)}:${String(seconds).padStart(2, '0')}`;
        times[info.date] = day;
        localStorage.setItem('dailyTimes', JSON.stringify(times));
    }

    /**
     * Plays again with same settings
     */
    _playAgain() {
        location.href = createNewPuzzleUrl(this.puzzle);
    }

    /**
     * Tries the same puzzle again
     */
    _tryAgain() {
        const puzzleId = document.getElementById('uid')?.dataset?.value;
        if (puzzleId) {
            location.href = `puzzle.html?0|${puzzleId}`;
        }
    }
}

// Auto-initialize when DOM is ready
window.addEventListener('DOMContentLoaded', () => {
    const game = new KenKenGame();
    game.init();
});