/**
 * TTR Pro Tracker - Core Application Logic (v1.5)
 */

// Official Ticket To Ride Scoring Rules Matrix Mapping
const ROUTE_POINTS = { 1: 1, 2: 2, 3: 4, 4: 7, 5: 10, 6: 15 };

// ==========================================
// 1. DATA ACCESS LAYER (DEXIE INSTANCE)
// ==========================================
const db = new Dexie("TTRUltimateTrackerDB");
db.version(3).stores({
  games: 'id, date, status, syncStatus',
  players: 'id, gameId, color, name, syncStatus',
  tickets: 'id, playerId, gameId, syncStatus'
});

// Mock Sync Layer for Version 2 User Accounts
const CloudSyncService = {
  isAuthenticated() { 
    return false; 
  },
  async pushMutation(table, action, data) { 
    return 'synced_local'; 
  }
};

// Global Application State Variables
let activeGameId = null;
let selectedPlayerId = null;
let actionUndoStack = [];
let hasAlertedFinalRound = false; 

// Bootstrap Modal References
const setupModal = new bootstrap.Modal(document.getElementById('setupModal'));
const finalRoundModal = new bootstrap.Modal(document.getElementById('finalRoundModal'));

// ==========================================
// 2. ROUTER LIFECYCLE & STATE ROUTING
//
// This section contains the state routing engine. It looks for any existing active matches 
// on startup. If none are found, it safely routes the user back to the "No Match In Progress" 
// setup screen instead of crashing.
// ==========================================
async function init() {
  // 1. Prioritize ongoing or tallying matches first
  let activeGame = await db.games.where('status').anyOf('active', 'end_game').last();
  
  // 2. Fallback: If no live matches, check if the newest entry is completed
  if (!activeGame) {
    const absoluteNewest = await db.games.orderBy('date').last();
    if (absoluteNewest && absoluteNewest.status === 'completed') {
      activeGame = absoluteNewest;
    }
  }

  // Uniformly hide all layouts before rendering the correct state view
  document.getElementById('activeGameArea').classList.add('d-none');
  document.getElementById('endGameTallyArea').classList.add('d-none');
  document.getElementById('leaderboardArea').classList.add('d-none');
  document.getElementById('noGameArea').classList.add('d-none');
  document.getElementById('lastRoundAlert').classList.add('d-none');

  // If database contains zero matches, show the initialization splash screen
  if (!activeGame) {
    document.getElementById('noGameArea').classList.remove('d-none');
    return;
  }

  activeGameId = activeGame.id;
  
  // Route layout triggers matching current state flag parameter
  if (activeGame.status === 'active') {
    document.getElementById('activeGameArea').classList.remove('d-none');
    const finalRoundReached = await checkFinalRoundStatus();
    if (finalRoundReached) {
      document.getElementById('lastRoundAlert').classList.remove('d-none');
      hasAlertedFinalRound = true;
    } else {
      hasAlertedFinalRound = false;
    }
    await renderScoreboard();
  } else if (activeGame.status === 'end_game') {
    document.getElementById('endGameTallyArea').classList.remove('d-none');
    await renderTicketsTally();
  } else if (activeGame.status === 'completed') {
    document.getElementById('leaderboardArea').classList.remove('d-none');
    await renderFinalLeaderboard();
  }
}

async function checkFinalRoundStatus() {
  const players = await db.players.where('gameId').equals(activeGameId).toArray();
  return players.some(p => p.trainsLeft <= 2);
}

// ==========================================
// 3. DYNAMIC HTML RENDERING LOOPS (PART A)
//
// This section manages the live game board. It maps card blocks for active players, 
// handles custom name edits via the pencil icons, and changes layout tracking metrics 
// when a card container element is selected.
// ==========================================
async function renderScoreboard() {
  const players = await db.players.where('gameId').equals(activeGameId).toArray();
  const grid = document.getElementById('playersGrid');
  grid.innerHTML = '';
  
  let finalRoundTriggered = false;

  players.forEach(player => {
    if (player.trainsLeft <= 2) finalRoundTriggered = true;
    
    const isSelected = player.id === selectedPlayerId ? 'border border-dark border-3 shadow-lg' : 'opacity-75';
    const card = document.createElement('div');
    card.className = 'col-12';
    
    const uppercaseColor = player.color.charAt(0).toUpperCase() + player.color.slice(1);
    const displayName = player.name || (uppercaseColor + ' Player');
    
    const wrapDiv = document.createElement('div');
    wrapDiv.className = 'card bg-player-' + player.color + ' ' + isSelected;
    wrapDiv.style.cursor = 'pointer';
    
    const bodyDiv = document.createElement('div');
    bodyDiv.className = 'card-body d-flex justify-content-between align-items-center py-2';
    
    const contentDiv = document.createElement('div');
    contentDiv.className = 'flex-grow-1 min-w-0 pe-2';
    
    const nameFlex = document.createElement('div');
    nameFlex.className = 'd-flex align-items-center gap-2 mb-1';
    
    const h5 = document.createElement('h5');
    h5.className = 'm-0 text-truncate fw-bold';
    h5.textContent = displayName;
    
    const editBtn = document.createElement('button');
    editBtn.className = 'edit-name-btn text-white-50';
    editBtn.title = 'Edit Name';
    editBtn.textContent = '✏️';
    
    nameFlex.appendChild(h5);
    nameFlex.appendChild(editBtn);
    
    const smallText = document.createElement('small');
    smallText.className = 'opacity-75';
    smallText.innerHTML = 'Trains Left: <strong>' + player.trainsLeft + '</strong> <span class="text-capitalize small">(' + player.color + ')</span>';
    
    contentDiv.appendChild(nameFlex);
    contentDiv.appendChild(smallText);
    
    const h2Score = document.createElement('h2');
    h2Score.className = 'm-0 fw-bold flex-shrink-0';
    h2Score.innerHTML = player.score + ' <span class="fs-6">pts</span>';
    
    bodyDiv.appendChild(contentDiv);
    bodyDiv.appendChild(h2Score);
    wrapDiv.appendChild(bodyDiv);
    card.appendChild(wrapDiv);

    editBtn.addEventListener('click', async (e) => {
      e.stopPropagation(); 
      const pData = await db.players.get(player.id);
      const newName = prompt('Enter custom name for the ' + pData.color + ' player:', pData.name || "");
      if (newName !== null) {
        const cleanedName = newName.trim();
        await db.players.update(player.id, { name: cleanedName });
        await CloudSyncService.pushMutation('players', 'UPDATE', { id: player.id, name: cleanedName });
        if (selectedPlayerId === player.id) {
          const defaultLabel = pData.color.charAt(0).toUpperCase() + pData.color.slice(1) + ' Player';
          document.getElementById('selectedPlayerName').innerText = cleanedName || defaultLabel;
        }
        await renderScoreboard();
      }
    });

    wrapDiv.addEventListener('click', () => {
      selectedPlayerId = player.id;
      document.getElementById('scoringPanel').classList.remove('d-none');
      document.getElementById('selectedPlayerName').innerText = player.name || (player.color.charAt(0).toUpperCase() + player.color.slice(1) + ' Player');
      document.getElementById('selectedPlayerTrains').innerText = player.trainsLeft + ' Trains Left';
      renderScoreboard();
    });
    
    grid.appendChild(card);
  });

  if (finalRoundTriggered) {
    document.getElementById('lastRoundAlert').classList.remove('d-none');
  } else {
    document.getElementById('lastRoundAlert').classList.add('d-none');
    hasAlertedFinalRound = false; 
  }
}

// ==========================================
// 3. DYNAMIC HTML RENDERING LOOPS (PART B)
//
// This part handles Step 2 (logging and validating tickets at the end of the game) and 
// Step 3 (rendering the final leaderboard sorting order). It includes an integrated 
// Back to Scoring Board option to protect players from accidental view shifts.
// ==========================================
async function renderTicketsTally() {
  const container = document.getElementById('tallyTicketsContainer');
  container.innerHTML = '';
  
  const players = await db.players.where('gameId').equals(activeGameId).toArray();
  
  for (const player of players) {
    const pSection = document.createElement('div');
    pSection.className = 'card mb-3 border-2 border-player-' + player.color;
    
    const tickets = await db.tickets.where('playerId').equals(player.id).toArray();
    const playerHeaderName = player.name || (player.color.charAt(0).toUpperCase() + player.color.slice(1) + ' Player');

    const header = document.createElement('div');
    header.className = 'card-header bg-player-' + player.color + ' fw-bold d-flex justify-content-between align-items-center';
    header.innerHTML = '<span class="text-truncate">' + playerHeaderName + '</span>';
    
    const body = document.createElement('div');
    body.className = 'p-2 card-body';
    
    const form = document.createElement('form');
    form.className = 'input-group input-group-sm mb-3';
    form.innerHTML = '<input type="text" class="form-control" placeholder="Route (e.g. Chicago to Boston)" required>' +
                     '<input type="number" class="form-control" placeholder="Value" style="max-width: 75px;" min="1" required>' +
                     '<button class="btn btn-dark" type="submit">+ Add Ticket</button>';
                     
    const wrapper = document.createElement('div');
    
    if (tickets.length === 0) {
      wrapper.innerHTML = '<p class="text-muted small m-0 py-1 text-center">No destination tickets logged for this player yet.</p>';
    } else {
      tickets.forEach(t => {
        const checkedSuccess = t.status !== 'failed' ? 'checked' : '';
        const checkedFail = t.status === 'failed' ? 'checked' : '';
        
        const row = document.createElement('div');
        row.className = 'd-flex justify-content-between align-items-center bg-light text-dark p-2 mb-1 rounded border';
        row.innerHTML = '<span><strong>' + t.route + '</strong> (' + t.value + ' pts)</span>' +
                        '<div class="d-flex align-items-center gap-2">' +
                          '<div class="btn-group btn-group-sm">' +
                            '<input type="radio" class="btn-check" name="status-' + t.id + '" id="success-' + t.id + '" value="success" ' + checkedSuccess + '>' +
                            '<label class="btn btn-outline-success" for="success-' + t.id + '">✓ Complete</label>' +
                            '<input type="radio" class="btn-check" name="status-' + t.id + '" id="fail-' + t.id + '" value="failed" ' + checkedFail + '>' +
                            '<label class="btn btn-outline-danger" for="fail-' + t.id + '">✗ Failed</label>' +
                          '</div>' +
                          '<button class="btn btn-sm btn-outline-danger delete-ticket-btn" data-ticket-id="' + t.id + '">×</button>' +
                        '</div>';
                        
        row.querySelector('.delete-ticket-btn').addEventListener('click', async () => {
          await db.tickets.delete(t.id);
          await CloudSyncService.pushMutation('tickets', 'DELETE', { id: t.id });
          await renderTicketsTally();
        });
        
        wrapper.appendChild(row);
      });
    }
    
    body.appendChild(form);
    body.appendChild(wrapper);
    pSection.appendChild(header);
    pSection.appendChild(body);
    container.appendChild(pSection);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const inputs = form.querySelectorAll('input');
      const route = inputs[0].value.trim();
      const value = parseInt(inputs[1].value);

      const newTicket = {
        id: crypto.randomUUID(),
        gameId: activeGameId,
        playerId: player.id,
        route: route,
        value: value,
        status: 'success'
      };

      await db.tickets.add(newTicket);
      await CloudSyncService.pushMutation('tickets', 'INSERT', newTicket);
      await renderTicketsTally();
    });
  }

  // Safety Return Navigator Option
  if (!document.getElementById('btnReturnToScoring')) {
    const backBtn = document.createElement('button');
    backBtn.id = 'btnReturnToScoring';
    backBtn.className = 'btn btn-outline-secondary btn-sm w-100 mt-2';
    backBtn.textContent = '◀ Back to Scoring Board';
    backBtn.addEventListener('click', async () => {
      await db.games.update(activeGameId, { status: 'active' });
      await init();
    });
    container.appendChild(backBtn);
  }
}

async function renderFinalLeaderboard() {
  const players = await db.players.where('gameId').equals(activeGameId).toArray();
  players.sort((a, b) => b.score - a.score);

  const list = document.getElementById('leaderboardList');
  list.innerHTML = '';

  players.forEach((p, index) => {
    const medal = index === 0 ? '🏆' : index === 1 ? '🥈' : index === 2 ? '🥉' : '🎖️';
    const item = document.createElement('div');
    item.className = 'list-group-item d-flex justify-content-between align-items-center bg-player-' + p.color + ' p-3 fw-bold my-1 rounded border-0 shadow-sm';
    
    const playerName = p.name || (p.color.charAt(0).toUpperCase() + p.color.slice(1) + ' Player');
    
    item.innerHTML = '<div><span class="fs-4 me-2">' + medal + '</span><span class="fs-5">' + playerName + '</span></div>' +
                     '<span class="badge bg-white text-dark rounded-pill fs-5 py-2 px-3">' + p.score + ' pts</span>';
    list.appendChild(item);
  });
}

// ==========================================
// 4. EVENT INTERACTION DISPATCH HANDLERS
// 
// This final section wires up all the button clicks, form submissions, and the automatic modal alert 
// system when a player drops to 2 or fewer trains. It also contains the Factory Reset app-purging handler 
// to safely wipe browser memory frames when starting fresh.
// ==========================================
document.querySelectorAll('.btn-route').forEach(button => {
  button.addEventListener('click', async () => {
    if (!selectedPlayerId) return;
    const length = parseInt(button.getAttribute('data-length'));
    const points = ROUTE_POINTS[length];

    const player = await db.players.get(selectedPlayerId);
    if (player.trainsLeft < length) return alert("Insufficient trains!");

    const finalTrainsCount = player.trainsLeft - length;
    const updatedData = { score: player.score + points, trainsLeft: finalTrainsCount };
    actionUndoStack.push({ playerId: player.id, addedPoints: points, usedTrains: length });
    
    await db.players.update(selectedPlayerId, updatedData);
    await CloudSyncService.pushMutation('players', 'UPDATE', { id: selectedPlayerId, ...updatedData });
    
    document.getElementById('selectedPlayerTrains').innerText = finalTrainsCount + ' Trains Left';
    
    // Core End Game State Check Rule Triggers
    if (finalTrainsCount <= 2 && !hasAlertedFinalRound) {
      const uppercaseColor = player.color.charAt(0).toUpperCase() + player.color.slice(1);
      document.getElementById('alertPlayerName').innerText = player.name || (uppercaseColor + ' Player');
      document.getElementById('alertTrainsCount').innerText = finalTrainsCount;
      finalRoundModal.show();
      hasAlertedFinalRound = true;
    }

    await renderScoreboard();
  });
});

document.getElementById('btnBonus10').addEventListener('click', async () => {
  if (!selectedPlayerId) return;
  const player = await db.players.get(selectedPlayerId);
  const updatedData = { score: player.score + 10 };

  actionUndoStack.push({ playerId: player.id, addedPoints: 10, usedTrains: 0 });
  
  await db.players.update(selectedPlayerId, updatedData);
  await CloudSyncService.pushMutation('players', 'UPDATE', { id: selectedPlayerId, ...updatedData });
  await renderScoreboard();
});

document.getElementById('btnUndo').addEventListener('click', async () => {
  const lastAction = actionUndoStack.pop();
  if (!lastAction) return alert("Nothing left to undo!");
  const p = await db.players.get(lastAction.playerId);
  
  const rolledBackData = {
    score: Math.max(0, p.score - lastAction.addedPoints),
    trainsLeft: p.trainsLeft + lastAction.usedTrains
  };

  await db.players.update(lastAction.playerId, rolledBackData);
  await CloudSyncService.pushMutation('players', 'UPDATE', { id: lastAction.playerId, ...rolledBackData });
  await renderScoreboard();
});

document.getElementById('btnTriggerEndGame').addEventListener('click', async () => {
  if (confirm("Transition to final tickets calculation? This stops active route score updates.")) {
    await db.games.update(activeGameId, { status: 'end_game' });
    await CloudSyncService.pushMutation('games', 'UPDATE', { id: activeGameId, status: 'end_game' });
    await init();
  }
});

document.getElementById('btnCalculateFinalScores').addEventListener('click', async () => {
  const tickets = await db.tickets.where('gameId').equals(activeGameId).toArray();
  
  await db.transaction('rw', db.players, db.tickets, db.games, async () => {
    for (const t of tickets) {
      const selectedRadio = document.querySelector('input[name="status-' + t.id + '"]:checked');
      const status = selectedRadio ? selectedRadio.value : 'success';
      
      await db.tickets.update(t.id, { status: status });
      const player = await db.players.get(t.playerId);
      
      const pointAdjustment = (status === 'success') ? t.value : -t.value;
      const updatedPlayerObj = { score: player.score + pointAdjustment };
      
      await db.players.update(t.playerId, updatedPlayerObj);
      await CloudSyncService.pushMutation('tickets', 'UPDATE', { id: t.id, status: status });
      await CloudSyncService.pushMutation('players', 'UPDATE', { id: t.playerId, ...updatedPlayerObj });
    }
    await db.games.update(activeGameId, { status: 'completed' });
    await CloudSyncService.pushMutation('games', 'UPDATE', { id: activeGameId, status: 'completed' });
  });
  await init();
});

document.getElementById('btnStartSetup').addEventListener('click', () => setupModal.show());
document.getElementById('btnResetToNew').addEventListener('click', () => setupModal.show());

document.getElementById('btnNewGame').addEventListener('click', async () => {
  if (confirm("Discard or close the current scoreboard context session?")) {
    await db.games.where('status').anyOf('active', 'end_game').modify({ status: 'completed' });
    selectedPlayerId = null;
    actionUndoStack = [];
    hasAlertedFinalRound = false;
    document.getElementById('scoringPanel').classList.add('d-none');
    setupModal.show();
  }
});

document.getElementById('btnConfirmSetup').addEventListener('click', async () => {
  const checkedColors = Array.from(document.querySelectorAll('#setupForm input[type="checkbox"]:checked')).map(el => el.value);
  if (checkedColors.length === 0) return document.getElementById('setupError').classList.remove('d-none');
  
  selectedPlayerId = null;
  actionUndoStack = [];
  hasAlertedFinalRound = false;

  activeGameId = crypto.randomUUID();
  const newGameObj = { id: activeGameId, date: Date.now(), status: 'active' };

  await db.transaction('rw', db.games, db.players, async () => {
    await db.games.add(newGameObj);
    await CloudSyncService.pushMutation('games', 'INSERT', newGameObj);

    for (const color of checkedColors) {
      const newPlayerObj = { id: crypto.randomUUID(), gameId: activeGameId, color: color, name: '', score: 0, trainsLeft: 45 };
      await db.players.add(newPlayerObj);
      await CloudSyncService.pushMutation('players', 'INSERT', newPlayerObj);
    }
  });
  setupModal.hide();
  await init();
});

document.getElementById('btnFactoryReset').addEventListener('click', async () => {
  if (confirm("This will permanently wipe all local game history and player files. Are you sure?")) {
    await db.delete(); 
    location.reload(); 
  }
});

// ==========================================
// 5. HISTORICAL RECORDS ENGINE
// ==========================================
async function renderMatchHistory() {
  const sidebarBody = document.getElementById('historySidebarBody');
  sidebarBody.innerHTML = '';

  // Grab all completed games, ordered chronologically
  const completedGames = await db.games.where('status').equals('completed').toArray();
  
  if (completedGames.length === 0) {
    sidebarBody.innerHTML = '<p class="text-muted text-center py-4">No completed match archives detected.</p>';
    return;
  }

  // Reverse array to show the most recent games at the top
  completedGames.reverse();

  for (const game of completedGames) {
    // Look up players associated with this specific match history entry
    const gamePlayers = await db.players.where('gameId').equals(game.id).toArray();
    gamePlayers.sort((a, b) => b.score - a.score);

    const matchCard = document.createElement('div');
    matchCard.className = 'card bg-secondary text-white mb-3 shadow-sm border-0';

    const formattedDate = new Date(game.date).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });

    const winnerName = gamePlayers[0] ? (gamePlayers[0].name || gamePlayers[0].color) : 'Unknown';
    const winnerColor = gamePlayers[0] ? gamePlayers[0].color : 'muted';
    const winnerScore = gamePlayers[0] ? gamePlayers[0].score : 0;

    matchCard.innerHTML = `
      <div class="card-header d-flex justify-content-between align-items-center bg-dark text-white-50 py-2 small">
        <span>📅 ${formattedDate}</span>
        <button class="btn btn-sm btn-outline-danger py-0 px-1 delete-history-btn" data-game-id="${game.id}">Delete</button>
      </div>
      <div class="card-body p-2">
        <h6 class="card-title fw-bold text-warning m-0 mb-2">🏆 Winner: <span class="text-capitalize">${winnerName}</span> (${winnerScore} pts)</h6>
        <div class="player-scores-list small opacity-75"></div>
      </div>
    `;

    // Append standard list lines for runner up scores breakdown metrics
    const scoresList = matchCard.querySelector('.player-scores-list');
    gamePlayers.forEach((p, idx) => {
      const pLabel = p.name || (p.color.charAt(0).toUpperCase() + p.color.slice(1) + ' Player');
      const scoreLine = document.createElement('div');
      scoreLine.className = 'd-flex justify-content-between border-bottom border-dark py-1';
      scoreLine.innerHTML = `<span>${idx + 1}. <span class="text-capitalize">${pLabel}</span></span> <strong>${p.score} pts</strong>`;
      scoresList.appendChild(scoreLine);
    });

    // Delete single match log completely out of local IndexedDB tables
    matchCard.querySelector('.delete-history-btn').addEventListener('click', async (e) => {
      e.stopPropagation();
      if (confirm("Permanently wipe this entry out of your historical records logs?")) {
        await db.transaction('rw', db.games, db.players, db.tickets, async () => {
          await db.games.delete(game.id);
          await db.players.where('gameId').equals(game.id).delete();
          await db.tickets.where('gameId').equals(game.id).delete();
        });
        await renderMatchHistory();
      }
    });

    sidebarBody.appendChild(matchCard);
  }
}


// Global Event Initialization Run
window.addEventListener('DOMContentLoaded', () => {
  init();
  
  // Listen for the sidebar opening to update the list elements automatically
  const sidebarEl = document.getElementById('historySidebar');
  sidebarEl.addEventListener('show.bs.offcanvas', renderMatchHistory);
});

