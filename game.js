'use strict';

(() => {
  const SIZE = 10;
  const COLS = 'ABCDEFGHIJ';
  const SHIP_DEFS = Object.freeze([
    Object.freeze({ id: 'carrier', name: 'Carrier', size: 5 }),
    Object.freeze({ id: 'battleship', name: 'Battleship', size: 4 }),
    Object.freeze({ id: 'cruiser', name: 'Cruiser', size: 3 }),
    Object.freeze({ id: 'submarine', name: 'Submarine', size: 3 }),
    Object.freeze({ id: 'destroyer', name: 'Destroyer', size: 2 }),
  ]);
  const TOTAL_SHIP_CELLS = SHIP_DEFS.reduce((sum, def) => sum + def.size, 0);
  const ENEMY_DELAY = 900;
  const OVERLAY_DELAY = 1000;

  const els = {
    playerBoard: document.getElementById('player-board'),
    enemyBoard: document.getElementById('enemy-board'),
    playerFleet: document.getElementById('player-fleet'),
    enemyFleet: document.getElementById('enemy-fleet'),
    playerPanel: document.getElementById('player-panel'),
    enemyPanel: document.getElementById('enemy-panel'),
    playerBadge: document.getElementById('player-badge'),
    enemyBadge: document.getElementById('enemy-badge'),
    statusbar: document.getElementById('statusbar'),
    statusIcon: document.getElementById('status-icon'),
    statusText: document.getElementById('status-text'),
    dock: document.getElementById('placement-dock'),
    shipDock: document.getElementById('ship-dock'),
    rotateBtn: document.getElementById('rotate-btn'),
    randomBtn: document.getElementById('random-btn'),
    clearBtn: document.getElementById('clear-btn'),
    startBtn: document.getElementById('start-btn'),
    newGameBtn: document.getElementById('new-game-btn'),
    soundBtn: document.getElementById('sound-btn'),
    overlay: document.getElementById('overlay'),
    resultModal: document.getElementById('result-modal'),
    resultIcon: document.getElementById('result-icon'),
    resultTitle: document.getElementById('result-title'),
    resultSub: document.getElementById('result-sub'),
    resultStats: document.getElementById('result-stats'),
    playAgainBtn: document.getElementById('play-again-btn'),
    setupBtn: document.getElementById('setup-btn'),
  };

  const state = {
    phase: 'placement', // placement | battle | over
    turn: 'player',
    generation: 0,
    player: createBoard(),
    enemy: createBoard(),
    selectedShipId: null,
    orientation: 'h',
    hover: null,
    difficulty: 'normal',
    soundOn: true,
    stats: freshStats(),
    lastPlayerShot: null,
    lastEnemyShot: null,
    revealEnemy: false,
  };

  const ai = {
    unresolved: new Set(),
    targets: [],

    reset() {
      this.unresolved.clear();
      this.targets = [];
    },

    choose(board, difficulty) {
      if (difficulty !== 'easy' && this.targets.length) {
        const open = this.targets.filter(([r, c]) => !board.shots[r][c]);
        if (open.length) return pickRandom(open);
      }

      const all = [];
      for (let r = 0; r < SIZE; r++) {
        for (let c = 0; c < SIZE; c++) {
          if (!board.shots[r][c]) all.push([r, c]);
        }
      }

      if (difficulty === 'hard') {
        const evenParity = all.filter(([r, c]) => (r + c) % 2 === 0);
        if (evenParity.length) return pickRandom(evenParity);
      }

      return pickRandom(all);
    },

    // Only uses information from its own shots — no peeking at the player's fleet.
    record(result, row, col, board) {
      if (!result.hit) return;
      if (result.sunk) {
        result.ship.cells.forEach(([r, c]) => this.unresolved.delete(`${r},${c}`));
      } else {
        this.unresolved.add(`${row},${col}`);
      }
      this.rebuild(board);
    },

    rebuild(board) {
      const seen = new Set();
      const targets = [];
      for (const key of this.unresolved) {
        const [r, c] = key.split(',').map(Number);
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const rr = r + dr;
          const cc = c + dc;
          if (!inBounds(rr, cc) || board.shots[rr][cc]) continue;
          const k = `${rr},${cc}`;
          if (seen.has(k)) continue;
          seen.add(k);
          targets.push([rr, cc]);
        }
      }
      this.targets = targets;
    },
  };

  const Sound = (() => {
    let ctx = null;
    let master = null;

    function ensure() {
      if (!state.soundOn) return null;
      if (!ctx) {
        const AudioCtor = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtor) return null;
        ctx = new AudioCtor();
        master = ctx.createGain();
        master.gain.value = 0.6;
        master.connect(ctx.destination);
      }
      if (ctx.state === 'suspended') ctx.resume();
      return ctx;
    }

    function tone(freq, dur, { type = 'sine', gain = 0.08, slideTo = null, delay = 0 } = {}) {
      const c = ensure();
      if (!c) return;
      const t0 = c.currentTime + delay;
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g).connect(master);
      osc.start(t0);
      osc.stop(t0 + dur + 0.05);
    }

    function noise(dur, cutoff, gain = 0.2, delay = 0) {
      const c = ensure();
      if (!c) return;
      const t0 = c.currentTime + delay;
      const length = Math.max(1, Math.floor(c.sampleRate * dur));
      const buffer = c.createBuffer(1, length, c.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        const attack = Math.min(1, i / (c.sampleRate * 0.005));
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 1.7) * attack;
      }
      const src = c.createBufferSource();
      src.buffer = buffer;
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = cutoff;
      const g = c.createGain();
      g.gain.value = gain;
      src.connect(lp).connect(g).connect(master);
      src.start(t0);
    }

    return {
      click() {
        tone(660, 0.05, { type: 'triangle', gain: 0.03 });
      },
      pickup() {
        tone(430, 0.07, { type: 'triangle', gain: 0.04 });
      },
      place() {
        tone(520, 0.08, { gain: 0.05 });
        tone(780, 0.1, { gain: 0.04, delay: 0.06 });
      },
      deny() {
        tone(180, 0.16, { type: 'square', gain: 0.03, slideTo: 120 });
      },
      miss() {
        tone(420, 0.18, { gain: 0.06, slideTo: 180 });
        noise(0.18, 900, 0.07);
      },
      hit() {
        noise(0.5, 800, 0.25);
        tone(110, 0.4, { gain: 0.16, slideTo: 45 });
      },
      sunk() {
        noise(0.8, 500, 0.3);
        tone(90, 0.7, { type: 'sawtooth', gain: 0.09, slideTo: 35 });
        tone(65, 0.9, { gain: 0.18, slideTo: 30, delay: 0.08 });
      },
      start() {
        tone(220, 0.18, { type: 'sawtooth', gain: 0.05 });
        tone(330, 0.22, { type: 'sawtooth', gain: 0.045, delay: 0.16 });
        tone(440, 0.3, { type: 'sawtooth', gain: 0.04, delay: 0.32 });
      },
      win() {
        [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
          tone(freq, 0.35, { type: 'triangle', gain: 0.07, delay: i * 0.12 });
        });
      },
      lose() {
        [392, 329.63, 261.63, 196].forEach((freq, i) => {
          tone(freq, 0.4, { gain: 0.06, delay: i * 0.16 });
        });
      },
    };
  })();

  // ---------- Model helpers ----------

  function createBoard() {
    return {
      ships: [],
      grid: Array.from({ length: SIZE }, () => Array(SIZE).fill(null)),
      shots: Array.from({ length: SIZE }, () => Array(SIZE).fill(null)),
    };
  }

  function freshStats() {
    return { playerShots: 0, playerHits: 0, enemyShots: 0, enemyHits: 0 };
  }

  function inBounds(r, c) {
    return r >= 0 && c >= 0 && r < SIZE && c < SIZE;
  }

  function randInt(n) {
    return Math.floor(Math.random() * n);
  }

  function pickRandom(list) {
    return list[randInt(list.length)];
  }

  function shipCells(size, row, col, orientation) {
    const cells = [];
    for (let i = 0; i < size; i++) {
      cells.push(orientation === 'h' ? [row, col + i] : [row + i, col]);
    }
    return cells;
  }

  function shipById(board, id) {
    return board.ships.find((ship) => ship.id === id) || null;
  }

  function canPlace(board, size, row, col, orientation) {
    return shipCells(size, row, col, orientation).every(
      ([r, c]) => inBounds(r, c) && !board.grid[r][c]
    );
  }

  function placeShip(board, def, row, col, orientation) {
    const cells = shipCells(def.size, row, col, orientation);
    const ship = {
      id: def.id,
      name: def.name,
      size: def.size,
      cells,
      orientation,
      hits: 0,
      sunk: false,
    };
    cells.forEach(([r, c]) => {
      board.grid[r][c] = ship.id;
    });
    board.ships.push(ship);
    return ship;
  }

  function clearFleet(board) {
    board.ships = [];
    board.grid = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
  }

  function randomPlaceFleet(board) {
    let guard = 0;
    while (board.ships.length < SHIP_DEFS.length) {
      if (++guard > 5000) {
        clearFleet(board);
        guard = 0;
        continue;
      }
      const def = SHIP_DEFS[board.ships.length];
      const orientation = Math.random() < 0.5 ? 'h' : 'v';
      const maxRow = orientation === 'v' ? SIZE - def.size : SIZE - 1;
      const maxCol = orientation === 'h' ? SIZE - def.size : SIZE - 1;
      const row = randInt(maxRow + 1);
      const col = randInt(maxCol + 1);
      if (canPlace(board, def.size, row, col, orientation)) {
        placeShip(board, def, row, col, orientation);
      }
    }
  }

  function fireAt(board, row, col) {
    const shipId = board.grid[row][col];
    const ship = shipId ? shipById(board, shipId) : null;
    const hit = Boolean(ship);
    board.shots[row][col] = { hit, shipId: ship ? ship.id : null };

    let sunk = false;
    if (ship) {
      ship.hits += 1;
      if (ship.hits >= ship.size) {
        ship.sunk = true;
        sunk = true;
      }
    }

    const fleetSunk = board.ships.length > 0 && board.ships.every((s) => s.sunk);
    return { hit, ship, sunk, fleetSunk };
  }

  // ---------- Rendering ----------

  function renderAll() {
    renderBoard('player');
    renderBoard('enemy');
    renderFleets();
    renderDock();
    updateTurnUI();
  }

  function renderBoard(side) {
    const isPlayerSide = side === 'player';
    const board = isPlayerSide ? state.player : state.enemy;
    const boardEl = isPlayerSide ? els.playerBoard : els.enemyBoard;
    const frag = document.createDocumentFragment();

    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'cell';
        cell.dataset.r = String(r);
        cell.dataset.c = String(c);

        const shipId = board.grid[r][c];
        const ship = shipId ? shipById(board, shipId) : null;
        const shot = board.shots[r][c];
        const showShip = Boolean(ship) && (isPlayerSide || ship.sunk || state.revealEnemy);
        const coord = `${COLS[c]}${r + 1}`;

        if (showShip) {
          applyShipClasses(cell, ship, r, c);
          if (!isPlayerSide && !shot) cell.classList.add('revealed');
        }

        if (shot) {
          cell.classList.add(shot.hit ? 'hit' : 'miss');
          if (ship && ship.sunk) cell.classList.add('sunk');
          const lastShot = isPlayerSide ? state.lastEnemyShot : state.lastPlayerShot;
          if (lastShot && lastShot[0] === r && lastShot[1] === c) {
            cell.classList.add('last-shot');
          }
          cell.disabled = true;
          cell.setAttribute('aria-label', `${coord} — ${shot.hit ? 'hit' : 'miss'}`);
        } else {
          const own = isPlayerSide && ship ? `, ${ship.name}` : '';
          cell.setAttribute('aria-label', `${coord}${own} — not fired on`);
          if (!isPlayerSide && state.phase === 'battle' && state.turn === 'player') {
            cell.title = `Fire at ${coord}`;
          }
        }

        frag.appendChild(cell);
      }
    }

    boardEl.replaceChildren(frag);
  }

  function applyShipClasses(cell, ship, r, c) {
    cell.classList.add('ship');
    const horizontal = ship.orientation === 'h';
    cell.classList.add(horizontal ? 'ship-h' : 'ship-v');
    const idx = ship.cells.findIndex(([sr, sc]) => sr === r && sc === c);
    if (idx === 0) cell.classList.add('cap-start');
    if (idx === ship.cells.length - 1) cell.classList.add('cap-end');
    if (ship.sunk) cell.classList.add('sunk');
  }

  function renderFleets() {
    renderFleet('player');
    renderFleet('enemy');
  }

  function renderFleet(side) {
    const isPlayerSide = side === 'player';
    const board = isPlayerSide ? state.player : state.enemy;
    const container = isPlayerSide ? els.playerFleet : els.enemyFleet;
    const frag = document.createDocumentFragment();

    for (const def of SHIP_DEFS) {
      const ship = shipById(board, def.id);
      const row = document.createElement('div');
      row.className = 'fleet-row';
      if (ship && ship.sunk) row.classList.add('sunk');
      if (!ship) row.classList.add('unplaced');

      const name = document.createElement('span');
      name.className = 'fleet-name';
      name.textContent = def.name;

      const pips = document.createElement('span');
      pips.className = 'pips';
      for (let i = 0; i < def.size; i++) pips.appendChild(document.createElement('i'));

      const status = document.createElement('span');
      status.className = 'fleet-status';
      if (!ship) status.textContent = 'UNPLACED';
      else if (ship.sunk) status.textContent = 'SUNK';
      else if (isPlayerSide && state.phase === 'placement') status.textContent = 'READY';
      else status.textContent = 'AFLOAT';

      row.append(name, pips, status);
      frag.appendChild(row);
    }

    container.replaceChildren(frag);
  }

  function renderDock() {
    const frag = document.createDocumentFragment();

    for (const def of SHIP_DEFS) {
      const placed = Boolean(shipById(state.player, def.id));
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'ship-card';
      card.dataset.ship = def.id;
      card.disabled = state.phase !== 'placement';
      if (placed) card.classList.add('placed');
      if (state.selectedShipId === def.id) card.classList.add('selected');
      card.setAttribute('aria-pressed', String(state.selectedShipId === def.id));
      card.setAttribute(
        'aria-label',
        `${def.name}, ${def.size} squares${placed ? ', placed' : ''}`
      );

      const head = document.createElement('span');
      head.className = 'ship-card-head';
      const name = document.createElement('span');
      name.className = 'ship-name';
      name.textContent = def.name;
      const size = document.createElement('span');
      size.className = 'ship-size';
      size.textContent = `${def.size}`;
      head.append(name, size);

      const pips = document.createElement('span');
      pips.className = 'pips';
      for (let i = 0; i < def.size; i++) pips.appendChild(document.createElement('i'));

      card.append(head, pips);
      frag.appendChild(card);
    }

    els.shipDock.replaceChildren(frag);
    els.startBtn.disabled =
      state.phase !== 'placement' || state.player.ships.length !== SHIP_DEFS.length;
    els.clearBtn.disabled = state.phase !== 'placement' || state.player.ships.length === 0;
    els.rotateBtn.textContent = state.orientation === 'h' ? '↻ Rotate · H' : '↻ Rotate · V';
    els.rotateBtn.setAttribute(
      'aria-label',
      `Rotate ship to ${state.orientation === 'h' ? 'vertical' : 'horizontal'}`
    );
  }

  function updateTurnUI() {
    els.playerBadge.classList.remove('active');
    els.enemyBadge.classList.remove('active');
    els.playerPanel.classList.remove('focus', 'alert');
    els.enemyPanel.classList.remove('focus', 'alert');
    els.enemyBoard.classList.remove('live');
    els.playerBoard.classList.remove('placing');

    if (state.phase === 'placement') {
      els.playerBadge.textContent = 'SETUP';
      els.enemyBadge.textContent = 'STANDBY';
      els.playerBoard.classList.add('placing');
    } else if (state.phase === 'battle') {
      if (state.turn === 'player') {
        els.playerBadge.textContent = 'YOUR TURN';
        els.playerBadge.classList.add('active');
        els.enemyBadge.textContent = 'WAITING';
        els.enemyPanel.classList.add('focus');
        els.enemyBoard.classList.add('live');
      } else {
        els.playerBadge.textContent = 'WAITING';
        els.enemyBadge.textContent = 'ENEMY TURN';
        els.enemyBadge.classList.add('active');
        els.playerPanel.classList.add('alert');
      }
    } else {
      els.playerBadge.textContent = 'GAME OVER';
      els.enemyBadge.textContent = 'GAME OVER';
    }
  }

  function setStatus(icon, text, tone = '') {
    els.statusIcon.textContent = icon;
    els.statusText.textContent = text;
    els.statusbar.dataset.tone = tone;
  }

  // ---------- Placement ----------

  function getCell(side, r, c) {
    const boardEl = side === 'player' ? els.playerBoard : els.enemyBoard;
    return boardEl.querySelector(`.cell[data-r="${r}"][data-c="${c}"]`);
  }

  function clearPreview() {
    els.playerBoard.querySelectorAll('.preview-ok, .preview-bad').forEach((el) => {
      el.classList.remove('preview-ok', 'preview-bad');
    });
  }

  function paintPreview(row, col) {
    clearPreview();
    if (state.phase !== 'placement' || !state.selectedShipId) return;
    const def = SHIP_DEFS.find((d) => d.id === state.selectedShipId);
    if (!def) return;

    const cells = shipCells(def.size, row, col, state.orientation);
    const inside = cells.filter(([r, c]) => inBounds(r, c));
    const valid =
      inside.length === cells.length && inside.every(([r, c]) => !state.player.grid[r][c]);

    for (const [r, c] of inside) {
      const cell = getCell('player', r, c);
      if (cell) cell.classList.add(valid ? 'preview-ok' : 'preview-bad');
    }
  }

  function removePlayerShip(id) {
    const idx = state.player.ships.findIndex((ship) => ship.id === id);
    if (idx === -1) return;
    const [ship] = state.player.ships.splice(idx, 1);
    ship.cells.forEach(([r, c]) => {
      state.player.grid[r][c] = null;
    });
  }

  function handlePlayerBoardClick(event) {
    if (state.phase !== 'placement') return;
    const cell = event.target.closest('.cell');
    if (!cell || !els.playerBoard.contains(cell)) return;

    const row = Number(cell.dataset.r);
    const col = Number(cell.dataset.c);
    const existingId = state.player.grid[row][col];

    if (existingId) {
      removePlayerShip(existingId);
      state.selectedShipId = existingId;
      state.hover = null;
      Sound.pickup();
      setStatus('⚓', 'Ship picked up. Click your waters to reposition it.');
      renderAll();
      return;
    }

    if (!state.selectedShipId) {
      Sound.deny();
      setStatus('⚓', 'Pick a ship from the dock, then click a square to place it.');
      return;
    }

    const def = SHIP_DEFS.find((d) => d.id === state.selectedShipId);
    if (!def) return;

    if (!canPlace(state.player, def.size, row, col, state.orientation)) {
      Sound.deny();
      els.playerBoard.classList.remove('nudge');
      void els.playerBoard.offsetWidth;
      els.playerBoard.classList.add('nudge');
      setStatus('⚠️', 'That spot is blocked. Ships can’t overlap or leave the grid.');
      return;
    }

    placeShip(state.player, def, row, col, state.orientation);
    Sound.place();
    const nextUnplaced = SHIP_DEFS.find((d) => !shipById(state.player, d.id));
    state.selectedShipId = nextUnplaced ? nextUnplaced.id : null;
    state.hover = null;

    if (nextUnplaced) {
      setStatus('🚢', `${def.name} deployed. Now place your ${nextUnplaced.name}.`);
    } else {
      setStatus('🎯', 'Fleet deployed! Hit “Start Battle” when you’re ready.');
    }
    renderAll();
  }

  function handlePlayerBoardOver(event) {
    if (state.phase !== 'placement' || !state.selectedShipId) return;
    const cell = event.target.closest('.cell');
    if (!cell) return;
    const row = Number(cell.dataset.r);
    const col = Number(cell.dataset.c);
    state.hover = { row, col };
    paintPreview(row, col);
  }

  function handlePlayerBoardLeave() {
    state.hover = null;
    clearPreview();
  }

  function handleShipDockClick(event) {
    if (state.phase !== 'placement') return;
    const card = event.target.closest('.ship-card');
    if (!card) return;
    const id = card.dataset.ship;

    if (state.selectedShipId === id) {
      state.selectedShipId = null;
      Sound.click();
      setStatus('⚓', 'Selection cleared. Pick a ship card to deploy it.');
    } else {
      if (shipById(state.player, id)) removePlayerShip(id);
      state.selectedShipId = id;
      state.hover = null;
      Sound.pickup();
      const def = SHIP_DEFS.find((d) => d.id === id);
      setStatus('🚢', `${def.name} selected. Click your waters to place it — press R to rotate.`);
    }
    clearPreview();
    renderAll();
  }

  function randomizeFleet() {
    if (state.phase !== 'placement') return;
    clearFleet(state.player);
    randomPlaceFleet(state.player);
    state.selectedShipId = null;
    state.hover = null;
    Sound.place();
    setStatus('🎲', 'New layout generated. Hit “Start Battle” when ready.');
    renderAll();
  }

  function clearPlayerFleet() {
    if (state.phase !== 'placement') return;
    clearFleet(state.player);
    state.selectedShipId = SHIP_DEFS[0].id;
    state.hover = null;
    Sound.pickup();
    setStatus('⚓', 'Cleared. Select a ship and click your waters to place it.');
    renderAll();
  }

  function rotateShip() {
    if (state.phase !== 'placement') return;
    state.orientation = state.orientation === 'h' ? 'v' : 'h';
    Sound.click();
    renderDock();
    if (state.hover) paintPreview(state.hover.row, state.hover.col);
  }

  // ---------- Battle ----------

  function handleEnemyBoardClick(event) {
    if (state.phase !== 'battle' || state.turn !== 'player') return;
    const cell = event.target.closest('.cell');
    if (!cell || cell.disabled) return;
    const row = Number(cell.dataset.r);
    const col = Number(cell.dataset.c);
    if (state.enemy.shots[row][col]) return;
    playerFire(row, col);
  }

  function playerFire(row, col) {
    state.turn = 'enemy'; // lock input immediately
    const result = fireAt(state.enemy, row, col);
    state.stats.playerShots += 1;
    if (result.hit) state.stats.playerHits += 1;
    state.lastPlayerShot = [row, col];

    if (result.hit) Sound.hit();
    else Sound.miss();
    if (result.sunk) Sound.sunk();

    renderBoard('enemy');
    renderFleet('enemy');
    updateTurnUI();

    if (result.hit) {
      floatText('enemy', row, col, result.sunk ? 'SUNK!' : 'HIT!', result.sunk ? 'sunk' : 'hit');
    } else {
      floatText('enemy', row, col, 'MISS', 'miss');
    }

    if (result.fleetSunk) {
      endGame('win');
      return;
    }

    if (result.sunk) {
      setStatus('☠️', `You sank the enemy ${result.ship.name}! The enemy is returning fire…`, 'player');
    } else if (result.hit) {
      setStatus('💥', 'Direct hit! Enemy ship damaged. The enemy is returning fire…', 'player');
    } else {
      setStatus('🌊', 'Miss — the shell splashes into open water. Enemy is returning fire…', 'player');
    }

    scheduleEnemyShot();
  }

  function scheduleEnemyShot() {
    const gen = state.generation;
    window.setTimeout(() => {
      if (gen !== state.generation || state.phase !== 'battle' || state.turn !== 'enemy') return;
      enemyFire();
    }, ENEMY_DELAY);
  }

  function enemyFire() {
    const [row, col] = ai.choose(state.player, state.difficulty);
    const result = fireAt(state.player, row, col);
    state.stats.enemyShots += 1;
    if (result.hit) state.stats.enemyHits += 1;
    state.lastEnemyShot = [row, col];
    ai.record(result, row, col, state.player);

    if (result.hit) {
      Sound.hit();
      nudgePanel(els.playerPanel);
    } else {
      Sound.miss();
    }
    if (result.sunk) Sound.sunk();

    renderBoard('player');
    renderFleet('player');

    if (result.hit) {
      floatText('player', row, col, result.sunk ? 'SUNK!' : 'HIT!', result.sunk ? 'sunk' : 'hit');
    } else {
      floatText('player', row, col, 'MISS', 'miss');
    }

    if (result.fleetSunk) {
      endGame('lose');
      return;
    }

    state.turn = 'player';
    updateTurnUI();

    const coord = `${COLS[col]}${row + 1}`;
    if (result.sunk) {
      setStatus('🔥', `The enemy sank your ${result.ship.name} at ${coord}! Your turn — strike back!`, 'enemy');
    } else if (result.hit) {
      setStatus('🔥', `The enemy hit your ${result.ship.name} at ${coord}! Your turn — strike back!`, 'enemy');
    } else {
      setStatus('🌊', `Enemy fired at ${coord} and missed. Your turn — fire at the enemy grid!`);
    }
  }

  function nudgePanel(panel) {
    panel.classList.remove('shake');
    void panel.offsetWidth;
    panel.classList.add('shake');
    window.setTimeout(() => panel.classList.remove('shake'), 450);
  }

  function floatText(side, row, col, text, kind = '') {
    const cell = getCell(side, row, col);
    if (!cell) return;
    const span = document.createElement('span');
    span.className = `float-text ${kind}`.trim();
    span.textContent = text;
    cell.appendChild(span);
    span.addEventListener('animationend', () => span.remove(), { once: true });
  }

  function startBattle() {
    if (state.phase !== 'placement') return;
    if (state.player.ships.length !== SHIP_DEFS.length) {
      Sound.deny();
      setStatus('⚠️', 'Place all five ships before starting the battle.');
      return;
    }

    state.phase = 'battle';
    state.turn = 'player';
    state.generation += 1;
    state.stats = freshStats();
    state.lastPlayerShot = null;
    state.lastEnemyShot = null;
    state.revealEnemy = false;
    state.player.shots = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
    state.enemy.shots = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
    state.player.ships.forEach((ship) => {
      ship.hits = 0;
      ship.sunk = false;
    });
    state.enemy.ships.forEach((ship) => {
      ship.hits = 0;
      ship.sunk = false;
    });
    ai.reset();

    els.dock.hidden = true;
    Sound.start();
    setStatus('🎯', 'Battle stations! Your turn — fire at the enemy grid.', 'player');
    renderAll();
    const firstTarget = els.enemyBoard.querySelector('.cell:not(:disabled)');
    if (firstTarget) firstTarget.focus({ preventScroll: true });
  }

  function endGame(result) {
    state.phase = 'over';
    state.revealEnemy = true;
    renderBoard('enemy');
    renderBoard('player');
    renderFleets();
    updateTurnUI();

    if (result === 'win') {
      setStatus('🏆', 'Victory! The enemy fleet rests on the ocean floor.', 'win');
      Sound.win();
    } else {
      setStatus('💀', 'Defeat. Your fleet has been wiped out.', 'lose');
      Sound.lose();
    }

    const gen = state.generation;
    window.setTimeout(() => {
      if (gen === state.generation) showResult(result);
    }, OVERLAY_DELAY);
  }

  function showResult(result) {
    const win = result === 'win';
    const st = state.stats;
    const accuracy = (hits, shots) => (shots ? Math.round((hits / shots) * 100) : 0);
    const shipsLeft = state.player.ships.filter((ship) => !ship.sunk).length;

    els.resultModal.classList.toggle('victory', win);
    els.resultModal.classList.toggle('defeat', !win);
    els.resultIcon.textContent = win ? '🏆' : '💀';
    els.resultTitle.textContent = win ? 'Victory' : 'Defeat';
    els.resultSub.textContent = win
      ? 'Enemy fleet destroyed. The seas are yours, Admiral.'
      : 'Your fleet has been sunk. The enemy controls these waters.';
    els.resultStats.innerHTML = `
      <div class="stat"><span class="stat-value">${st.playerShots}</span><span class="stat-label">Your shots</span></div>
      <div class="stat"><span class="stat-value">${accuracy(st.playerHits, st.playerShots)}%</span><span class="stat-label">Your accuracy</span></div>
      <div class="stat"><span class="stat-value">${shipsLeft}/5</span><span class="stat-label">Ships left</span></div>
      <div class="stat"><span class="stat-value">${st.enemyShots}</span><span class="stat-label">Enemy shots</span></div>`;
    els.overlay.classList.remove('is-hidden');
    els.overlay.setAttribute('aria-hidden', 'false');
    els.playAgainBtn.focus();
  }

  // ---------- Game lifecycle ----------

  function newGame({ focusStart = false } = {}) {
    state.generation += 1;
    state.phase = 'placement';
    state.turn = 'player';
    state.player = createBoard();
    state.enemy = createBoard();
    randomPlaceFleet(state.enemy);
    randomPlaceFleet(state.player);
    state.selectedShipId = null;
    state.orientation = 'h';
    state.hover = null;
    state.stats = freshStats();
    state.lastPlayerShot = null;
    state.lastEnemyShot = null;
    state.revealEnemy = false;
    ai.reset();

    els.overlay.classList.add('is-hidden');
    els.overlay.setAttribute('aria-hidden', 'true');
    els.dock.hidden = false;
    setStatus(
      '⚓',
      'Fleet auto-deployed. Rearrange ships or hit “Start Battle”.'
    );
    renderAll();
    if (focusStart) els.startBtn.focus();
  }

  function playAgain() {
    newGame();
    startBattle();
  }

  function toggleSound() {
    state.soundOn = !state.soundOn;
    els.soundBtn.classList.toggle('muted', !state.soundOn);
    els.soundBtn.setAttribute('aria-pressed', String(state.soundOn));
    els.soundBtn.innerHTML = state.soundOn ? '🔊<span>Sound</span>' : '🔇<span>Muted</span>';
    if (state.soundOn) Sound.click();
  }

  function handleDifficultyClick(event) {
    const btn = event.target.closest('[data-difficulty]');
    if (!btn) return;
    state.difficulty = btn.dataset.difficulty;
    els.dock.querySelectorAll('[data-difficulty]').forEach((b) => {
      b.classList.toggle('active', b === btn);
      b.setAttribute('aria-pressed', String(b === btn));
    });
    Sound.click();
  }

  function init() {
    els.playerBoard.addEventListener('click', handlePlayerBoardClick);
    els.enemyBoard.addEventListener('click', handleEnemyBoardClick);
    els.playerBoard.addEventListener('pointerover', handlePlayerBoardOver);
    els.playerBoard.addEventListener('pointerleave', handlePlayerBoardLeave);
    els.playerBoard.addEventListener('contextmenu', (event) => {
      if (state.phase !== 'placement') return;
      event.preventDefault();
      rotateShip();
    });

    els.shipDock.addEventListener('click', handleShipDockClick);
    els.dock.addEventListener('click', handleDifficultyClick);
    els.rotateBtn.addEventListener('click', rotateShip);
    els.randomBtn.addEventListener('click', randomizeFleet);
    els.clearBtn.addEventListener('click', clearPlayerFleet);
    els.startBtn.addEventListener('click', startBattle);
    els.newGameBtn.addEventListener('click', () => {
      Sound.click();
      newGame({ focusStart: true });
    });
    els.soundBtn.addEventListener('click', toggleSound);
    els.playAgainBtn.addEventListener('click', () => {
      Sound.click();
      playAgain();
    });
    els.setupBtn.addEventListener('click', () => {
      Sound.click();
      newGame({ focusStart: true });
    });

    document.addEventListener('keydown', (event) => {
      if (state.phase !== 'placement') return;
      if ((event.key === 'r' || event.key === 'R') && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        rotateShip();
      }
    });

    newGame();
    updateSoundButton();
  }

  function updateSoundButton() {
    els.soundBtn.setAttribute('aria-pressed', String(state.soundOn));
    els.soundBtn.innerHTML = state.soundOn ? '🔊<span>Sound</span>' : '🔇<span>Muted</span>';
  }

  // Expose a small read-only snapshot for automated checks.
  window.battleshipStats = () => ({
    phase: state.phase,
    turn: state.turn,
    totalShipCells: TOTAL_SHIP_CELLS,
    playerShips: state.player.ships.map((s) => ({ id: s.id, cells: s.cells, sunk: s.sunk })),
    enemyShots: state.stats.enemyShots,
    playerShots: state.stats.playerShots,
  });

  init();
})();
