/* ============================================================
   Masterchessis — game.js
   Modes de jeu : vs IA, hot-seat, en ligne, horloges, liste
   des coups, détection de fin, sauvegarde historique
   ============================================================ */
(function () {
  'use strict';

  const Game = {
    mode: 'ai',           // 'ai' | 'hot' | 'online'
    chess: null,
    board: null,
    container: null,
    settings: { level: 5, time: 10, increment: 0, color: 'w' },
    playerColor: 'w',
    aiThinking: false,
    gameOver: false,
    gameToken: 0,
    clock: { w: null, b: null, active: null, timer: null },
    moveList: [],
    online: null, // gestionnaire online.js
    onStatusChange: null,
    onClockChange: null,
    onMoveListChange: null,
    captured: { w: [], b: [] },
    result: null,

    // ---------- Initialisation ----------
    create(cfg) {
      this.container = cfg.container;
      this.settings = Object.assign({}, this.settings, cfg.settings || {});
      this.mode = cfg.mode || 'ai';
      if (this.mode === 'online') {
        this.online = cfg.online;
        this.playerColor = this.online ? this.online.myColor : 'w';
        this.roomCode = this.online ? this.online.myId : null;
      } else {
        this.playerColor = (this.mode === 'ai') ? this.settings.color : 'w';
      }

      this.chess = Engine.newGame();
      this.gameOver = false;
      this.result = null;
      this.moveList = [];
      this.fenHistory = [this.chess.fen()];
      this.captured = { w: [], b: [] };
      this.aiThinking = false;
      this.gameToken = (this.gameToken || 0) + 1;

      this._initClock();
      this._buildUI();
      this._bindBoard();
      this._startClocks();

      // IA commence si elle joue les blancs
      if (this.mode === 'ai' && this.playerColor === 'b') {
        this._scheduleAiMove(600);
      }
      return this;
    },

    // ---------- Horloge ----------
    _initClock() {
      const t = this.settings.time;
      this.clock = {
        w: { total: t * 60, inc: this.settings.increment || 0 },
        b: { total: t * 60, inc: this.settings.increment || 0 },
        active: null,
        timer: null
      };
    },

    _startClocks() {
      this.stopClock();
      const turn = this.chess.turn();
      this.clock.active = turn;
      this._tick();
      this.clock.timer = setInterval(() => this._tick(), 200);
    },

    _tick() {
      if (this.gameOver || !this.clock.active) return;
      const c = this.clock[this.clock.active];
      c.total -= 0.2;
      if (c.total <= 0) {
        c.total = 0;
        this._timeout(this.clock.active);
      }
      if (this.onClockChange) this.onClockChange(this.clock);
    },

    stopClock() {
      if (this.clock.timer) { clearInterval(this.clock.timer); this.clock.timer = null; }
      this.clock.active = null;
    },

    _timeout(color) {
      if (this.mode === 'online' && this.online && color === this.playerColor && this.online.sendResign) this.online.sendResign();
      this._endGame({
        result: color === 'w' ? '0-1' : '1-0',
        reason: 'Temps écoulé'
      });
    },

    _switchTurn() {
      const turn = this.chess.turn();
      this.clock.active = turn;
      // incrément
      const prev = turn === 'w' ? 'b' : 'w';
      this.clock[prev].total += this.clock[prev].inc;
      if (this.onClockChange) this.onClockChange(this.clock);
    },

    // ---------- UI ----------
    _buildUI() {
      this.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'board-wrap';
      this.container.appendChild(wrap);

      // Board
      const boardCol = document.createElement('div');
      boardCol.className = 'board-col';
      const bContainer = document.createElement('div');
      bContainer.id = 'boardContainer';
      boardCol.appendChild(bContainer);
      wrap.appendChild(boardCol);

      // Side panel
      const side = document.createElement('div');
      side.className = 'side-panel';
      this.sidePanel = side;
      wrap.appendChild(side);

      this.boardContainer = bContainer;
      const prefs = Storage.getPrefs();
      this.board = new ChessBoard({
        container: bContainer,
        chess: this.chess,
        interactive: true,
        orientation: this.playerColor,
        showCoords: prefs.showCoords,
        showLegalMoves: prefs.showLegalMoves,
        autoPromote: prefs.autoPromote,
        onMove: (move) => this._onPlayerMove(move)
      });

      this._renderSidePanel();
    },

    _renderSidePanel() {
      const s = this.sidePanel;
      s.innerHTML = '';
      const names = this._playerNames();
      const ratings = this._playerRatings();

      // Player cards + clocks (keys w/b selon la couleur réelle)
      const topClockKey = this.playerColor === 'w' ? 'b' : 'w';
      const bottomClockKey = this.playerColor;
      const cardTop = this._playerCard(names.top, ratings.top, topClockKey);
      const status = document.createElement('div');
      status.className = 'status-banner';
      status.id = 'gameStatus';
      status.textContent = 'Partie en cours';
      this.statusBanner = status;
      const cardBottom = this._playerCard(names.bottom, ratings.bottom, bottomClockKey);
      s.appendChild(cardTop);
      s.appendChild(status);
      s.appendChild(cardBottom);

      // Game info / move list
      const info = document.createElement('div');
      info.className = 'game-info';
      info.innerHTML = '<div class="game-info-title"><span>Coups</span><span class="badge">' + this._modeLabel() + '</span></div>';
      const ml = document.createElement('div');
      ml.className = 'move-list';
      ml.id = 'moveList';
      info.appendChild(ml);
      s.appendChild(info);

      // Controls
      const controls = document.createElement('div');
      controls.className = 'game-controls';
      controls.innerHTML = `
        <button class="btn btn-sm" id="btnUndo">↩ Annuler</button>
        <button class="btn btn-sm" id="btnResign">Éd. défaite</button>
        <button class="btn btn-sm" id="btnDraw" title="Proposer nulle">½</button>
        <button class="btn btn-sm" id="btnNew">Nouvelle</button>
        <button class="btn btn-sm" id="btnPgn" title="Copier la notation PGN">📋 PGN</button>
        <button class="btn btn-sm" id="btnFlip">⇄</button>
        <button class="btn btn-sm" id="btnCoachHint" title="Demander un conseil au coach vocal">🦉 Conseil</button>
        <button class="btn btn-sm btn-primary" id="btnBilan" style="display:none;background:var(--gold);color:#000;font-weight:bold;grid-column: span 2">📊 Bilan de Partie</button>
      `;
      s.appendChild(controls);

      if (this.mode === 'online') {
        const undo = controls.querySelector('#btnUndo');
        const newBtn = controls.querySelector('#btnNew');
        if (undo) undo.style.display = 'none';
        if (newBtn) newBtn.style.display = 'none';
        const chat = document.createElement('div');
        chat.className = 'game-chat';
        chat.innerHTML = `
          <div class="game-chat-head"><span>💬 Chat de partie</span><span class="live-pill"><span></span> LIVE</span></div>
          <div class="game-chat-messages" id="gameChatMessages"><div class="chat-system">Restez fair-play. Le chat est visible par les deux joueurs.</div></div>
          <form class="game-chat-form" id="gameChatForm">
            <input class="input" id="gameChatInput" maxlength="200" placeholder="Écrire un message…" autocomplete="off">
            <button class="btn btn-primary btn-sm" type="submit">➤</button>
          </form>
        `;
        s.appendChild(chat);
        this.chatMessagesEl = chat.querySelector('#gameChatMessages');
        const chatForm = chat.querySelector('#gameChatForm');
        chatForm.addEventListener('submit', (e) => {
          e.preventDefault();
          const input = chat.querySelector('#gameChatInput');
          const text = input.value.trim();
          if (!text || !this.online) return;
          Storage.set('chatUsed', true);
          this.online.sendChat(text);
          this.addChatMessage(text, this._profileName(), true);
          input.value = '';
        });
      }

      this.moveListEl = ml;
      this._bindControls();
    },

    _playerCard(name, rating, clockKey) {
      const card = document.createElement('div');
      card.className = 'player-card';
      
      const p = Storage.getProfile();
      const isUser = (name === p.name);
      let avatarHtml = '';
      
      if (isUser && p.photo) {
        avatarHtml = `<div class="avatar" style="background:transparent"><img src="${p.photo}" style="width:100%;height:100%;border-radius:50%;object-fit:cover"></div>`;
      } else if (this.mode === 'ai' && !isUser && this.settings.bot) {
        avatarHtml = `<div class="avatar" style="font-size:24px;background:rgba(255,255,255,0.08);border:1px solid var(--accent)">${this.settings.bot.avatar || '🤖'}</div>`;
      } else {
        const letter = (name || '?').charAt(0).toUpperCase();
        avatarHtml = `<div class="avatar">${letter}</div>`;
      }
      
      card.innerHTML = `
        ${avatarHtml}
        <div class="player-meta">
          <div class="player-name">${name}</div>
          <div class="player-rating">${rating}</div>
        </div>
        <div class="clock" data-clock="${clockKey}">--:--</div>
      `;
      return card;
    },

    _playerNames() {
      if (this.mode === 'ai') {
        const bot = this.settings.bot;
        const aiName = bot ? `${bot.avatar} ${bot.name}` : 'IA Masterchess';
        return this.playerColor === 'w'
          ? { top: aiName, bottom: this._profileName() }
          : { top: this._profileName(), bottom: aiName };
      }
      if (this.mode === 'online') {
        const me = this._profileName();
        const opp = this.online ? this.online.opponentName : 'Adversaire';
        return this.playerColor === 'w'
          ? { top: opp, bottom: me }
          : { top: me, bottom: opp };
      }
      return { top: 'Joueur 1', bottom: 'Joueur 2' };
    },

    _playerRatings() {
      if (this.mode === 'ai') {
        const bot = this.settings.bot;
        if (bot) {
          const aiRating = `Bot (${bot.elo} Elo)`;
          return this.playerColor === 'w'
            ? { top: aiRating, bottom: this._eloRating() }
            : { top: this._eloRating(), bottom: aiRating };
        }
        const levels = { 1: 400, 2: 600, 3: 800, 4: 1000, 5: 1200, 6: 1400, 7: 1600, 8: 1800, 9: 2000, 10: 2200 };
        const lvl = this.settings.level || 5;
        const aiRating = 'Niv. ' + lvl + ' (' + (levels[lvl] || 1200) + ')';
        return this.playerColor === 'w'
          ? { top: aiRating, bottom: this._eloRating() }
          : { top: this._eloRating(), bottom: aiRating };
      }
      if (this.mode === 'online') {
        const me = this._eloRating();
        const opp = this.online ? (this.online.opponentRating || '?') : '?';
        return this.playerColor === 'w' ? { top: opp, bottom: me } : { top: me, bottom: opp };
      }
      return { top: '—', bottom: '—' };
    },

    _profileName() {
      const p = Storage.getProfile();
      return p.name || 'Invité';
    },

    _eloRating() {
      const elo = Storage.getElo();
      return elo.rapid || 1200;
    },

    _modeLabel() {
      const labels = { ai: 'vs IA', hot: 'Local ×2', online: 'En ligne' };
      return labels[this.mode] || this.mode;
    },

    _bindControls() {
      const undo = this.sidePanel.querySelector('#btnUndo');
      const resign = this.sidePanel.querySelector('#btnResign');
      const draw = this.sidePanel.querySelector('#btnDraw');
      const newBtn = this.sidePanel.querySelector('#btnNew');
      const pgnBtn = this.sidePanel.querySelector('#btnPgn');
      const flip = this.sidePanel.querySelector('#btnFlip');
      const coachHint = this.sidePanel.querySelector('#btnCoachHint');
      const bilan = this.sidePanel.querySelector('#btnBilan');

      undo.addEventListener('click', () => this.undoMove());
      resign.addEventListener('click', () => this._resign());
      draw.addEventListener('click', () => this._offerDraw());
      newBtn.addEventListener('click', () => this._newGame());
      pgnBtn.addEventListener('click', () => this.copyPgn());
      flip.addEventListener('click', () => this.board.flip());
      if (coachHint) coachHint.addEventListener('click', () => this._askCoach());
      if (bilan) {
        bilan.addEventListener('click', () => {
          if (window.App && typeof window.App.showGameReview === 'function') {
            window.App.showGameReview(this);
          } else {
            alert('Analyse en cours d\'initialisation...');
          }
        });
      }
    },

    copyPgn() {
      const pgn = this.chess.pgn() || '(aucun coup joué)';
      const done = () => window.ChessUI && ChessUI.toast('PGN copié dans le presse-papiers', 'success');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(pgn).then(done).catch(() => this._downloadPgn(pgn));
      } else {
        this._downloadPgn(pgn);
      }
    },

    _downloadPgn(pgn) {
      try {
        const blob = new Blob([pgn], { type: 'application/x-chess-pgn' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'masterchessis-partie.pgn';
        a.click();
        URL.revokeObjectURL(url);
        if (window.ChessUI) ChessUI.toast('Fichier PGN téléchargé', 'success');
      } catch (e) {
        if (window.ChessUI) ChessUI.toast('Impossible d\'exporter le PGN', 'error');
      }
    },

    _askCoach() {
      if (!window.Coach) return;
      if (this.gameOver) {
        Coach.say('La partie est terminée. Lance une nouvelle partie, je te suis.', { speak: true, ms: 5000 });
        return;
      }
      if (this.aiThinking || (this.chess.turn() !== this.playerColor && this.mode !== 'hot')) {
        Coach.say('Patience, ce n’est pas encore à toi de jouer.', { speak: true, ms: 3500 });
        return;
      }
      Coach.say('Je regarde la position…', { speak: false });
      const level = this.mode === 'ai' ? (this.settings.level || 5) : 6;
      Engine.getBestMove(this.chess.fen(), { level, timeout: 4000 }).then((move) => {
        const san = move && move.san ? move.san : move;
        if (typeof san !== 'string' || !san) {
          Coach.say('Je ne vois pas de coup net. Améliore ta pièce la moins active.', { speak: true, ms: 6000 });
          return;
        }
        Coach.say('Je te suggère ' + san + '. Demande-toi ce que ce coup menace ou défend.', { speak: true, ms: 7000 });
      }).catch(() => {
        Coach.say('Je n’ai pas pu analyser la position. Vérifie les échecs et les captures possibles.', { speak: true, ms: 6000 });
      });
    },

    _coachOnMove(move, by) {
      if (!window.Coach || !move) return;
      const san = move.san || '';
      if (by === 'player') {
        if (san.includes('#')) { Coach.say('Magnifique, c’est mat !', { speak: true, mood: 'success', ms: 5000 }); return; }
        if (san.includes('+')) { Coach.say('Échec ! Tu forces le roi à réagir.', { speak: true, mood: 'info', ms: 4000 }); return; }
        if (move.promotion) { Coach.say('Promotion ! Une nouvelle dame peut faire basculer la partie.', { speak: true, mood: 'success', ms: 5000 }); return; }
        if (move.flags && (move.flags.includes('k') || move.flags.includes('q'))) { Coach.say('Bon roque : ton roi est en sécurité.', { speak: true, ms: 4000 }); return; }
        if (move.captured && Math.random() < 0.4) { Coach.say('Bonne capture, tu gagnes du matériel.', { speak: true, ms: 3500 }); return; }
        if (Coach.announceMove) Coach.announceMove(san, { opponent: false });
      } else {
        if (san.includes('+')) {
          Coach.say('Attention, ton roi est en échec. ' + (Coach.describeMove ? Coach.describeMove(san) + '.' : 'Pare la menace avant tout.'), { speak: true, mood: 'warn', ms: 5000 });
          return;
        }
        if (Coach.announceMove) Coach.announceMove(san, { opponent: true });
        else if (san.includes('#')) Coach.say('Échec et mat. La partie est terminée.', { speak: true, mood: 'warn', ms: 5000 });
      }
    },

    _coachEndGame(obj) {
      if (!window.Coach) return;
      if (this.mode === 'hot') {
        Coach.say(obj.result === '½-½' ? 'Partie nulle, bien joué aux deux.' : 'Partie terminée, bravo !', { speak: true, ms: 5000 });
        return;
      }
      if (obj.result === '½-½') { Coach.say('Nulle solide. Tu as bien résisté.', { speak: true, mood: 'info', ms: 5000 }); return; }
      const myColor = this.playerColor;
      const isWin = obj.result === '1-0' ? myColor === 'w' : myColor === 'b';
      if (isWin) Coach.say('Bravo, victoire ! Prends un instant pour revoir le coup décisif.', { speak: true, mood: 'success', ms: 6000 });
      else Coach.say('Défaite, mais chaque partie est une leçon. Analyse-la pour progresser.', { speak: true, mood: 'warn', ms: 6000 });
    },

    _bindBoard() {
      // interactions gérées par ChessBoard
    },

    // ---------- Mouvements ----------
    _onPlayerMove(move) {
      if (this.gameOver) return;

      // En mode online : n'autoriser que le camp du joueur
      if (this.mode === 'online' && move.color !== this.playerColor) return;
      // En mode IA : n'autoriser que le camp du joueur
      if (this.mode === 'ai' && move.color !== this.playerColor) return;

      this._postMove(move);
    },

    _postMove(move) {
      this.moveList.push(move.san);
      this.fenHistory.push(this.chess.fen());
      this._trackCaptured(move);
      this._renderMoveList();
      this._switchTurn();
      if (this._checkEnd()) return;
      this._coachOnMove(move, 'player');

      if (this.mode === 'ai' && this.chess.turn() !== this.playerColor) {
        this.aiMove();
      }
    },

    _trackCaptured(move) {
      if (move.captured) {
        const capturedBy = move.color;
        this.captured[capturedBy].push(move.captured);
      }
    },

    _aiThinkMinDelay() {
      const level = parseInt(this.settings.level, 10) || 5;
      if (level <= 2) return 550;
      if (level <= 4) return 750;
      if (level <= 6) return 1000;
      if (level <= 8) return 1300;
      return 1600;
    },

    _scheduleAiMove(delay) {
      if (this.gameOver) return;
      const token = this.gameToken;
      setTimeout(() => {
        if (this.gameOver || token !== this.gameToken) return;
        this.aiMove();
      }, delay == null ? 400 : delay);
    },

    aiMove() {
      if (this.gameOver || this.aiThinking) return;
      this.aiThinking = true;
      const token = this.gameToken;
      const startedAt = Date.now();
      const minDelay = this._aiThinkMinDelay();
      if (this.statusBanner) this.statusBanner.textContent = "L'ordinateur réfléchit…";

      Engine.getBestMove(this.chess.fen(), { level: this.settings.level })
        .then((move) => {
          if (token !== this.gameToken || this.gameOver) { this.aiThinking = false; return; }
          const wait = Math.max(0, minDelay - (Date.now() - startedAt));
          setTimeout(() => {
            if (token !== this.gameToken || this.gameOver) return;
            this.aiThinking = false;
            this._applyAiMove(move);
          }, wait);
        })
        .catch((err) => {
          if (token !== this.gameToken) return;
          this.aiThinking = false;
          console.warn('Moteur IA indisponible:', err && err.message ? err.message : err);
          if (!this.gameOver) {
            if (this.statusBanner) this.statusBanner.textContent = 'À vous de jouer';
            this._checkEnd();
          }
        });
    },

    _applyAiMove(move) {
      if (!move) { this._checkEnd(); return; }

      let m = null;
      try {
        if (typeof move === 'object' && move !== null) {
          m = this.chess.move(move);
        } else if (typeof move === 'string') {
          m = this.chess.move(move);
          if (!m && move.length >= 4) {
            m = this.chess.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] || 'q' });
          }
        }
      } catch (e) { m = null; }

      if (m) {
        this.board.setChess(this.chess);
        this.board.highlightLastMove(m.from, m.to);
        this.moveList.push(m.san);
        this.fenHistory.push(this.chess.fen());
        this._trackCaptured(m);
        this._renderMoveList();
        this._switchTurn();
        if (this.statusBanner) this.statusBanner.textContent = 'À vous de jouer';
        const ended = this._checkEnd();
        if (!ended) this._coachOnMove(m, 'ai');
      } else {
        console.warn('Coup IA non valide:', move);
        this._checkEnd();
      }
    },

    undoMove() {
      this.gameToken = (this.gameToken || 0) + 1;
      this.aiThinking = false;
      if (this.mode === 'ai') {
        // Annuler le coup de l'IA puis celui du joueur, sans dépasser le début de partie
        for (let i = 0; i < 2; i++) {
          const undone = this.chess.undo();
          if (!undone) break;
          if (this.moveList.length) this.moveList.pop();
          if (this.fenHistory.length > 1) this.fenHistory.pop();
          if (this.chess.turn() === this.playerColor) break;
        }
      } else {
        this.chess.undo();
        if (this.moveList.length) this.moveList.pop();
        if (this.fenHistory.length > 1) this.fenHistory.pop();
      }
      this.gameOver = false;
      this.result = null;
      this._renderMoveList();
      this.board.resetBoard();
      this.board.setChess(this.chess);
      this._startClocks();
      this.statusBanner.textContent = 'Coup annulé';
      if (this.mode === 'ai' && this.chess.turn() !== this.playerColor) {
        this._scheduleAiMove(500);
      }
    },

    _checkEnd() {
      if (this.chess.isCheckmate()) {
        const winner = this.chess.turn() === 'w' ? 'b' : 'w';
        this._endGame({ result: winner === 'w' ? '1-0' : '0-1', reason: 'Échec et mat' });
        return true;
      }
      if (this.chess.isStalemate()) {
        this._endGame({ result: '½-½', reason: 'Pat (stalemate)' });
        return true;
      }
      if (this.chess.isDraw()) {
        this._endGame({ result: '½-½', reason: 'Nulle' });
        return true;
      }
      if (this.chess.isThreefoldRepetition()) {
        this._endGame({ result: '½-½', reason: 'Répétition' });
        return true;
      }
      if (this.chess.isInsufficientMaterial()) {
        this._endGame({ result: '½-½', reason: 'Matériel insuffisant' });
        return true;
      }
      return false;
    },

    _endGame(obj) {
      this.gameOver = true;
      this.result = obj;
      this.stopClock();
      this._renderStatus();
      this._saveResult(obj);
      this._coachEndGame(obj);
      if (this.onStatusChange) this.onStatusChange(obj);
      
      const bilanBtn = this.sidePanel.querySelector('#btnBilan');
      if (bilanBtn) bilanBtn.style.display = 'grid';

      if (this.mode === 'online') {
        let box = this.sidePanel.querySelector('.rematch-box');
        if (!box) {
          box = document.createElement('div');
          box.className = 'rematch-box';
          box.innerHTML = `
            <button class="btn btn-primary btn-sm" id="btnRematch">🔁 Revanche</button>
            <button class="btn btn-secondary btn-sm" id="btnAddOpponent">＋ Ajouter l’adversaire</button>
          `;
          this.sidePanel.appendChild(box);
        }
        box.style.display = 'flex';
        const rematch = box.querySelector('#btnRematch');
        if (rematch && !rematch._bound) {
          rematch._bound = true;
          rematch.addEventListener('click', () => {
            this.online.sendRematch();
            rematch.textContent = '⏳ En attente…';
            rematch.disabled = true;
            if (window.ChessUI) ChessUI.toast('Proposition de revanche envoyée', 'info');
          });
        }
        const add = box.querySelector('#btnAddOpponent');
        if (add && !add._bound) {
          add._bound = true;
          add.addEventListener('click', () => {
            if (window.Social) Social.addFriend(this.online.opponentName);
          });
        }
      }
    },

    _renderStatus() {
      if (!this.result) {
        this.statusBanner.textContent = 'Partie en cours';
        this.statusBanner.className = 'status-banner';
        return;
      }
      const r = this.result;
      let cls = 'draw', txt = r.reason + ' — Nulle';
      if (r.result === '1-0') { cls = 'win'; txt = r.reason + ' — Victoire des Blancs'; }
      else if (r.result === '0-1') { cls = 'lose'; txt = r.reason + ' — Victoire des Noirs'; }
      this.statusBanner.textContent = txt;
      this.statusBanner.className = 'status-banner ' + cls;
    },

    _saveResult(obj) {
      const myColor = this.playerColor;
      const isWin = obj.result === '1-0' ? myColor === 'w' : myColor === 'b';
      const isLoss = obj.result !== '½-½' && !isWin;
      const isDraw = obj.result === '½-½';

const s = Storage.getStats();
      const patch = { games: s.games + 1 };
      if (this.mode === 'ai') {
        if (isWin) patch.aiWins = s.aiWins + 1;
        else if (isLoss) patch.aiLosses = s.aiLosses + 1;
        else patch.aiDraws = s.aiDraws + 1;
      } else if (this.mode === 'online') {
        if (isWin) patch.onlineWins = s.onlineWins + 1;
        else if (isLoss) patch.onlineLosses = s.onlineLosses + 1;
        else patch.onlineDraws = s.onlineDraws + 1;
      }
      if (isWin) patch.wins = s.wins + 1;
      else if (isLoss) patch.losses = s.losses + 1;
      else patch.draws = s.draws + 1;
      patch.totalMoves = s.totalMoves + this.moveList.length;
      Storage.updateStats(patch);

      // Statistiques d'activité (visites, parties par mode, coups)
      Storage.bumpActivity('gamesPlayed');
      Storage.bumpActivity(this.mode === 'ai' ? 'aiGames' : this.mode === 'online' ? 'onlineGames' : 'localGames');
      Storage.bumpActivity('movesPlayed');
      Storage.updateActivity({ movesPlayed: (Storage.getActivity().movesPlayed || 0) + Math.max(0, this.moveList.length - 1) });

      // Mesure GA4 : fin de partie
      if (window.gtag) {
        window.gtag('event', 'game_end', {
          mode: this.mode,
          result: obj.result,
          moves: this.moveList.length
        });
      }

      // Elo
      const elo = Storage.getElo();
      const delta = isWin ? 10 : isLoss ? -10 : 0;
      elo.rapid = Math.max(100, elo.rapid + delta);
      Storage.setElo(elo);

      Storage.addGame({
        mode: this.mode,
        result: obj.result,
        reason: obj.reason,
        moves: this.moveList.length,
        pgn: this.chess.pgn(),
        opponent: this._playerNames().top,
        color: this.playerColor
      });

      if (isWin && window.ChessUI && ChessUI.confetti) ChessUI.confetti();
    },

    _resign() {
      const resigned = this.chess.turn();
      const winner = resigned === 'w' ? 'b' : 'w';
      this._endGame({ result: winner === 'w' ? '1-0' : '0-1', reason: 'Abandon' });
    },

    _offerDraw() {
      this._endGame({ result: '½-½', reason: 'Nulle par accord' });
    },

    _newGame() {
      this.chess = Engine.newGame();
      this.gameOver = false;
      this.result = null;
      this.moveList = [];
      this.fenHistory = [this.chess.fen()];
      this.captured = { w: [], b: [] };
      this.aiThinking = false;
      this.gameToken = (this.gameToken || 0) + 1;
      this._initClock();
      this.board.setChess(this.chess);
      this.board.resetBoard();
      this._renderMoveList();
      this._startClocks();
      this.statusBanner.textContent = 'Partie en cours';
      this.statusBanner.className = 'status-banner';
      if (this.mode === 'ai' && this.playerColor === 'b') {
        this._scheduleAiMove(600);
      }
    },

    addChatMessage(text, name, own) {
      if (!this.chatMessagesEl) return;
      const el = document.createElement('div');
      el.className = 'game-chat-message' + (own ? ' mine' : '');
      const time = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
      const meta = document.createElement('div');
      meta.className = 'chat-meta';
      const who = document.createElement('b');
      who.textContent = String(name || 'Adversaire');
      const stamp = document.createElement('time');
      stamp.textContent = time;
      meta.append(who, stamp);
      const body = document.createElement('div');
      body.textContent = String(text);
      el.append(meta, body);
      this.chatMessagesEl.appendChild(el);
      this.chatMessagesEl.scrollTop = this.chatMessagesEl.scrollHeight;
    },

    _renderMoveList() {
      if (!this.moveListEl) return;
      this.moveListEl.innerHTML = '';
      const rows = [];
      for (let i = 0; i < this.moveList.length; i += 2) {
        const row = document.createElement('div');
        row.className = 'move-row';
        const num = document.createElement('span');
        num.className = 'move-num';
        num.textContent = (i / 2 + 1) + '.';
        row.appendChild(num);
        const w = document.createElement('span');
        w.className = 'move-san';
        w.textContent = this.moveList[i];
        row.appendChild(w);
        if (this.moveList[i + 1]) {
          const b = document.createElement('span');
          b.className = 'move-san';
          b.textContent = this.moveList[i + 1];
          row.appendChild(b);
        }
        rows.push(row);
      }
      rows.forEach(r => this.moveListEl.appendChild(r));
      this.moveListEl.scrollTop = this.moveListEl.scrollHeight;
    },

    // Chrono affichage
    updateClockDisplay() {
      const cards = this.sidePanel.querySelectorAll('.clock[data-clock]');
      cards.forEach(c => {
        const key = c.dataset.clock;
        const ck = this.clock[key];
        if (!ck) return;
        const m = Math.floor(ck.total / 60);
        const s = Math.floor(ck.total % 60);
        c.textContent = m + ':' + (s < 10 ? '0' : '') + s;
        c.classList.toggle('active', this.clock.active === key);
        c.classList.toggle('low', ck.total < 30);
      });
    },

    destroy() {
      this.gameOver = true;
      this.aiThinking = false;
      this.gameToken = (this.gameToken || 0) + 1;
      this.stopClock();
      if (this.online && this.online.leaveGame) this.online.leaveGame(this.roomCode);
    },

    playerColor() { return this.playerColor; }
  };

  window.ChessGame = window.Game = Game;
})();
