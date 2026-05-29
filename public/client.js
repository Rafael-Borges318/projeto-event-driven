// Establish WebSocket connection
const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
const socket = new WebSocket(`${wsProtocol}//${window.location.host}`);

// Client state variables
let myRole = 'spectator';
let currentGameState = null;

// DOM Elements
const p1Status = document.getElementById('p1-status');
const p2Status = document.getElementById('p2-status');
const roleBanner = document.getElementById('role-banner');
const wordDisplay = document.getElementById('word-display');
const mistakeCount = document.getElementById('mistake-count');

// Screens
const screenChooseWord = document.getElementById('screen-choose-word');
const screenGuessing = document.getElementById('screen-guessing');
const screenWaiting = document.getElementById('screen-waiting');
const waitingMessage = document.getElementById('waiting-message');

// Actions
const secretWordInput = document.getElementById('secret-word-input');
const submitWordBtn = document.getElementById('submit-word-btn');
const turnPrompt = document.getElementById('turn-prompt');
const keyboardContainer = document.getElementById('keyboard');

// Overlay / Modal
const gameOverOverlay = document.getElementById('game-over-overlay');
const gameResultTitle = document.getElementById('game-result-title');
const gameResultMessage = document.getElementById('game-result-message');
const revealedWord = document.getElementById('revealed-word');
const restartBtn = document.getElementById('restart-btn');

// Hangman SVG body parts in order of mistakes
const bodyParts = [
    'part-head',
    'part-torso',
    'part-left-arm',
    'part-right-arm',
    'part-left-leg',
    'part-right-leg'
];

// Initialize virtual keyboard A-Z
function createKeyboard() {
    keyboardContainer.innerHTML = '';
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    for (let char of letters) {
        const keyBtn = document.createElement('button');
        keyBtn.textContent = char;
        keyBtn.id = `key-${char}`;
        keyBtn.className = 'key';
        keyBtn.disabled = true; // Disabled until game starts and role matches
        keyBtn.addEventListener('click', () => makeGuess(char));
        keyboardContainer.appendChild(keyBtn);
    }
}

createKeyboard();

// Send word selection (Player 1)
function submitSecretWord() {
    const word = secretWordInput.value.trim().toUpperCase();
    if (!/^[A-Z]+$/.test(word)) {
        alert("Please enter a valid word containing only letters (A-Z).");
        return;
    }
    
    // Produce event
    socket.send(JSON.stringify({
        type: 'WordChosenEvent',
        word: word
    }));
    secretWordInput.value = '';
}

submitWordBtn.addEventListener('click', submitSecretWord);
secretWordInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitSecretWord();
});

// Send guess (Player 2)
function makeGuess(letter) {
    if (myRole !== 'player2' || !currentGameState || currentGameState.state !== 'IN_PROGRESS') return;
    if (currentGameState.guessedLetters.includes(letter)) return;

    // Produce event
    socket.send(JSON.stringify({
        type: 'LetterGuessedEvent',
        letter: letter
    }));
}

// Physical keyboard listener for Player 2
document.addEventListener('keydown', (e) => {
    // Only capture A-Z keystrokes if the guesser is active and not focused on inputs
    if (myRole === 'player2' && currentGameState && currentGameState.state === 'IN_PROGRESS') {
        const key = e.key.toUpperCase();
        if (/^[A-Z]$/.test(key)) {
            makeGuess(key);
        }
    }
});

// Request game restart
restartBtn.addEventListener('click', () => {
    socket.send(JSON.stringify({
        type: 'ResetGameEvent'
    }));
    gameOverOverlay.classList.add('hidden');
    gameOverOverlay.classList.remove('visible');
});

// Handle incoming messages from the server
socket.addEventListener('message', (messageEvent) => {
    try {
        const message = JSON.parse(messageEvent.data);
        
        if (message.type === 'RoleAssignment') {
            handleRoleAssignment(message.data.role);
        } else if (message.type === 'GameStateUpdate') {
            handleGameStateUpdate(message.data);
        }
    } catch (err) {
        console.error("Error parsing message from server:", err);
    }
});

function handleRoleAssignment(role) {
    myRole = role;
    
    let roleText = "";
    let roleClass = "";
    
    if (role === 'player1') {
        roleText = "YOU ARE PLAYER 1 (WORD CHOOSER)";
        roleClass = "role-p1";
        document.body.style.setProperty('--clr-theme', 'var(--clr-cyan)');
    } else if (role === 'player2') {
        roleText = "YOU ARE PLAYER 2 (WORD GUESSER)";
        roleClass = "role-p2";
        document.body.style.setProperty('--clr-theme', 'var(--clr-purple)');
    } else {
        roleText = "YOU ARE A SPECTATOR";
        roleClass = "role-spec";
    }

    roleBanner.className = `role-banner ${roleClass}`;
    roleBanner.textContent = roleText;
    
    console.log(`Role assigned: ${role}`);
}

function handleGameStateUpdate(gameState) {
    currentGameState = gameState;

    // 1. Update Connection Badges
    updateConnectionStatus(gameState.player1Connected, gameState.player2Connected);

    // 2. Update Hangman SVG Parts
    updateHangmanVisuals(gameState.wrongGuesses);

    // 3. Update Word Display
    if (gameState.state === 'WAITING_FOR_WORD') {
        wordDisplay.textContent = myRole === 'player1' ? 'READY' : 'WAITING...';
        wordDisplay.style.opacity = 0.5;
    } else {
        wordDisplay.textContent = gameState.displayWord;
        wordDisplay.style.opacity = 1;
    }

    // 4. Update Screen Visibilities
    updateScreenLayout(gameState);
}

function updateConnectionStatus(p1Online, p2Online) {
    if (p1Online) {
        p1Status.classList.remove('offline');
        p1Status.classList.add('online');
    } else {
        p1Status.classList.remove('online');
        p1Status.classList.add('offline');
    }

    if (p2Online) {
        p2Status.classList.remove('offline');
        p2Status.classList.add('online');
    } else {
        p2Status.classList.remove('online');
        p2Status.classList.add('offline');
    }
}

function updateHangmanVisuals(wrongGuesses) {
    mistakeCount.textContent = wrongGuesses;
    
    bodyParts.forEach((partId, index) => {
        const partEl = document.getElementById(partId);
        if (index < wrongGuesses) {
            partEl.classList.remove('hidden');
            partEl.classList.add('visible');
        } else {
            partEl.classList.remove('visible');
            partEl.classList.add('hidden');
        }
    });
}

function updateScreenLayout(gameState) {
    // Hide all screens by default
    screenChooseWord.classList.add('hidden');
    screenGuessing.classList.add('hidden');
    screenWaiting.classList.add('hidden');

    if (gameState.state === 'WAITING_FOR_WORD') {
        if (myRole === 'player1') {
            screenChooseWord.classList.remove('hidden');
        } else {
            screenWaiting.classList.remove('hidden');
            waitingMessage.textContent = "Waiting for Player 1 to choose a word...";
        }
    } else if (gameState.state === 'IN_PROGRESS') {
        screenGuessing.classList.remove('hidden');
        
        // Update turn prompts and keyboard states
        if (myRole === 'player2') {
            turnPrompt.textContent = "YOUR TURN! Click letters or press keys A-Z";
            turnPrompt.style.color = "var(--clr-green)";
        } else if (myRole === 'player1') {
            turnPrompt.textContent = "Player 2 is guessing...";
            turnPrompt.style.color = "var(--clr-cyan)";
        } else {
            turnPrompt.textContent = "Spectating gameplay...";
            turnPrompt.style.color = "var(--clr-text-muted)";
        }

        // Configure virtual keyboard keys
        const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
        for (let char of letters) {
            const btn = document.getElementById(`key-${char}`);
            if (btn) {
                const isGuessed = gameState.guessedLetters.includes(char);
                btn.disabled = (myRole !== 'player2') || isGuessed;
                
                // Add correct/wrong color coding if guessed
                btn.classList.remove('correct', 'wrong');
                if (isGuessed) {
                    const isCorrect = gameState.displayWord.includes(char) || (gameState.secretWord && gameState.secretWord.includes(char));
                    btn.classList.add(isCorrect ? 'correct' : 'wrong');
                }
            }
        }
    } else if (gameState.state === 'PLAYER1_WON' || gameState.state === 'PLAYER2_WON') {
        // Game Over! Display final stats on guessing panel (de-activated)
        screenGuessing.classList.remove('hidden');
        turnPrompt.textContent = "Game Over!";
        turnPrompt.style.color = "var(--clr-red)";
        
        // Disable all keyboard keys
        const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
        for (let char of letters) {
            const btn = document.getElementById(`key-${char}`);
            if (btn) {
                btn.disabled = true;
                const isGuessed = gameState.guessedLetters.includes(char);
                btn.classList.remove('correct', 'wrong');
                if (isGuessed) {
                    const isCorrect = gameState.secretWord.includes(char);
                    btn.classList.add(isCorrect ? 'correct' : 'wrong');
                }
            }
        }

        // Render Game Over Modal Overlay
        showGameOverModal(gameState);
    }
}

function showGameOverModal(gameState) {
    if (gameState.state === 'PLAYER2_WON') {
        gameResultTitle.textContent = "Victory!";
        gameResultTitle.style.color = "var(--clr-green)";
        gameResultMessage.textContent = "Player 2 successfully guessed the secret word!";
    } else {
        gameResultTitle.textContent = "Game Over!";
        gameResultTitle.style.color = "var(--clr-red)";
        gameResultMessage.textContent = "Player 2 was hanged! Player 1 wins.";
    }

    revealedWord.textContent = gameState.secretWord || '';
    
    gameOverOverlay.classList.remove('hidden');
    // Allow slight browser layout cycle to trigger CSS opacity transitions
    setTimeout(() => {
        gameOverOverlay.classList.add('visible');
    }, 50);
}

// Handle socket errors or disconnection
socket.addEventListener('close', () => {
    roleBanner.textContent = "DISCONNECTED FROM SERVER";
    roleBanner.className = "role-banner role-spec";
    roleBanner.style.backgroundColor = "var(--clr-red)";
    roleBanner.style.color = "#fff";
    
    screenChooseWord.classList.add('hidden');
    screenGuessing.classList.add('hidden');
    screenWaiting.classList.remove('hidden');
    waitingMessage.textContent = "Lost connection to the server. Trying to reconnect...";
});
