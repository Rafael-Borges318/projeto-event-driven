const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = process.env.PORT || 3000;

// Serve static files from the "public" directory
app.use(express.static(path.join(__dirname, 'public')));

// ==========================================
// 1. EVENT CHANNEL (Pillar 2)
// Decouples event producers (websocket clients)
// from the event consumer (Game Engine).
// Sequential queue processing prevents race conditions.
// ==========================================
class EventChannel {
    constructor() {
        this.queue = [];
        this.listeners = [];
        this.processing = false;
    }

    publish(event) {
        this.queue.push(event);
        this.triggerNext();
    }

    subscribe(listener) {
        this.listeners.push(listener);
    }

    async triggerNext() {
        if (this.processing || this.queue.length === 0) return;
        this.processing = true;

        const event = this.queue.shift();
        for (const listener of this.listeners) {
            try {
                await listener(event);
            } catch (err) {
                console.error("[EventChannel] Error processing event:", err);
            }
        }

        this.processing = false;
        this.triggerNext();
    }
}

const eventChannel = new EventChannel();

// ==========================================
// 2. GAME ENGINE / CONSUMER (Pillar 3)
// Listens to EventChannel, processes events,
// updates the game state, and broadcasts updates.
// ==========================================
class GameEngine {
    constructor(channel) {
        this.channel = channel;
        this.reset();

        // Subscribe GameEngine to the Event Channel
        this.channel.subscribe((event) => this.consumeEvent(event));
    }

    reset() {
        this.state = 'WAITING_FOR_WORD'; // WAITING_FOR_WORD, IN_PROGRESS, PLAYER1_WON, PLAYER2_WON
        this.secretWord = '';
        this.guessedLetters = new Set();
        this.wrongGuesses = 0;
        console.log("[GameEngine] State reset to WAITING_FOR_WORD.");
    }

    consumeEvent(event) {
        console.log("[GameEngine] Consumed event:", event);
        
        switch (event.type) {
            case 'WordChosenEvent':
                this.handleWordChosen(event.word);
                break;
            case 'LetterGuessedEvent':
                this.handleLetterGuessed(event.letter);
                break;
            default:
                console.warn("[GameEngine] Unknown event type:", event.type);
        }
    }

    handleWordChosen(word) {
        if (this.state !== 'WAITING_FOR_WORD') return;

        const cleanWord = word.trim().toUpperCase();
        if (/^[A-Z]+$/.test(cleanWord) && cleanWord.length > 0) {
            this.secretWord = cleanWord;
            this.state = 'IN_PROGRESS';
            console.log(`[GameEngine] Secret word set to: ${this.secretWord}. State: IN_PROGRESS.`);
            broadcastGameState();
        }
    }

    handleLetterGuessed(letter) {
        if (this.state !== 'IN_PROGRESS') return;

        const cleanLetter = letter.trim().toUpperCase().charAt(0);
        if (/^[A-Z]$/.test(cleanLetter)) {
            if (!this.guessedLetters.has(cleanLetter)) {
                this.guessedLetters.add(cleanLetter);

                if (!this.secretWord.includes(cleanLetter)) {
                    this.wrongGuesses++;
                    console.log(`[GameEngine] Wrong guess: ${cleanLetter}. Mistakes: ${this.wrongGuesses}/6`);
                } else {
                    console.log(`[GameEngine] Correct guess: ${cleanLetter}`);
                }

                this.checkEndConditions();
                broadcastGameState();
            }
        }
    }

    checkEndConditions() {
        // Player 2 wins if all letters are guessed
        const allGuessed = [...this.secretWord].every(char => this.guessedLetters.has(char));

        if (allGuessed) {
            this.state = 'PLAYER2_WON';
            console.log("[GameEngine] Player 2 wins! Word guessed.");
        } else if (this.wrongGuesses >= 6) {
            this.state = 'PLAYER1_WON';
            console.log("[GameEngine] Player 1 wins! Hangman completed.");
        }
    }

    getGameStatePayload() {
        // Build display word showing guessed letters or underscores
        let displayWord = "";
        if (this.state === 'WAITING_FOR_WORD') {
            displayWord = "";
        } else {
            displayWord = [...this.secretWord]
                .map(char => (this.guessedLetters.has(char) || this.state === 'PLAYER1_WON' ? char : '_'))
                .join(' ');
        }

        return {
            state: this.state,
            wrongGuesses: this.wrongGuesses,
            guessedLetters: Array.from(this.guessedLetters),
            displayWord: displayWord,
            secretWord: this.state === 'PLAYER1_WON' || this.state === 'PLAYER2_WON' ? this.secretWord : null,
            player1Connected: !!player1Socket,
            player2Connected: !!player2Socket
        };
    }
}

const gameEngine = new GameEngine(eventChannel);

// ==========================================
// 3. WS PRODUCERS & CONNECTION MANAGER (Pillar 1)
// Translates WS network messages into GameEvents.
// ==========================================
let player1Socket = null;
let player2Socket = null;
const spectators = new Set();

function broadcastGameState() {
    const payload = JSON.stringify({
        type: 'GameStateUpdate',
        data: gameEngine.getGameStatePayload()
    });

    if (player1Socket && player1Socket.readyState === WebSocket.OPEN) {
        player1Socket.send(payload);
    }
    if (player2Socket && player2Socket.readyState === WebSocket.OPEN) {
        player2Socket.send(payload);
    }
    spectators.forEach(ws => {
        if (ws.readyState === WebSocket.OPEN) {
            ws.send(payload);
        }
    });
}

function sendRole(ws, role) {
    ws.send(JSON.stringify({
        type: 'RoleAssignment',
        data: { role }
    }));
}

wss.on('connection', (ws) => {
    console.log("[Server] Client connected.");
    
    // Assign roles dynamically
    let assignedRole = 'spectator';
    if (!player1Socket) {
        player1Socket = ws;
        assignedRole = 'player1';
        console.log("[Server] Player 1 assigned.");
    } else if (!player2Socket) {
        player2Socket = ws;
        assignedRole = 'player2';
        console.log("[Server] Player 2 assigned.");
    } else {
        spectators.add(ws);
        console.log("[Server] Spectator joined.");
    }

    // Send role and initial state
    sendRole(ws, assignedRole);
    ws.send(JSON.stringify({
        type: 'GameStateUpdate',
        data: gameEngine.getGameStatePayload()
    }));

    // Listen for events from this client (Producer)
    ws.on('message', (message) => {
        try {
            const eventPayload = JSON.parse(message);
            
            // Security / validation check:
            // Only player 1 can choose the word. Only player 2 can guess.
            if (eventPayload.type === 'WordChosenEvent' && assignedRole === 'player1') {
                eventChannel.publish({
                    type: 'WordChosenEvent',
                    word: eventPayload.word
                });
            } else if (eventPayload.type === 'LetterGuessedEvent' && assignedRole === 'player2') {
                eventChannel.publish({
                    type: 'LetterGuessedEvent',
                    letter: eventPayload.letter
                });
            } else if (eventPayload.type === 'ResetGameEvent') {
                // Anyone can trigger a reset when game is finished
                if (gameEngine.state === 'PLAYER1_WON' || gameEngine.state === 'PLAYER2_WON') {
                    gameEngine.reset();
                    broadcastGameState();
                }
            }
        } catch (err) {
            console.error("[Server] Error parsing client message:", err);
        }
    });

    ws.on('close', () => {
        console.log(`[Server] Connection closed for ${assignedRole}.`);
        if (ws === player1Socket) {
            player1Socket = null;
            console.log("[Server] Player 1 disconnected. Resetting game...");
            gameEngine.reset();
        } else if (ws === player2Socket) {
            player2Socket = null;
            console.log("[Server] Player 2 disconnected. Resetting game...");
            gameEngine.reset();
        } else {
            spectators.delete(ws);
        }
        broadcastGameState();
    });
});

server.listen(PORT, () => {
    console.log(`[Server] Server running at http://localhost:${PORT}`);
});
