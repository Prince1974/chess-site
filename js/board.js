/* ============================================================
   Masterchessis — board.js
   Plateau interactif : rendu 8x8, pièces unicode, coordonnées,
   sélection, mouvements, animation, promotion, DRAG & DROP
   ============================================================ */
(function () {
  'use strict';

  const PieceUnicode = {
    w: { k: '♔', q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' },
    b: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' }
  };

  class ChessBoard {
    constructor(cfg) {
      this.container = cfg.container;
      this.chess = cfg.chess;
      this.interactive = cfg.interactive !== false;
      this.orientation = cfg.orientation || 'w';
      this.onMove = cfg.onMove || null;
      this.onSelect = cfg.onSelect || null;
      this.onClearSelect = cfg.onClearSelect || null;
      this.showCoords = cfg.showCoords !== false;
      this.showLegalMoves = cfg.showLegalMoves !== false;
      this.autoPromote = cfg.autoPromote !== false;
      this.selected = null;
      this.legalTargets = new Set();
      this.lastMove = null;
      this.checkSquare = null;
      this.pendingPromotion = null;

      // --- Flèches & Surlignages (Clic droit style Chess.com) ---
      this.markedSquares = new Set();
      this.arrows = [];
      this.rightClickFrom = null;

      // --- État du drag & drop ---
      this.dragging = false;
      this.dragData = null; // { from, piece, color, type, element, clone }
      this.ghostElement = null; // clone de la pièce qui suit la souris
      this.dropTarget = null; // case de destination survolée

      this.flipped = false;
      this._keyboardActive = false;
      this._kbHelpAnnounced = false;
      this._focusSquare = cfg.focusSquare || (this.orientation === 'w' ? 'e2' : 'e7');
      this._build();
      this.render();
      if (this.interactive) this._attachEvents();
    }

    _build() {
      this.container.classList.add('board-container');
      this.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'board';
      wrap.style.position = 'relative';
      wrap.setAttribute('role', 'grid');
      wrap.setAttribute('aria-label', 'Échiquier interactif');
      wrap.setAttribute('aria-rowcount', '8');
      wrap.setAttribute('aria-colcount', '8');
      this.boardEl = wrap;
      this.container.appendChild(wrap);
      this.squares = {};
      const files = 'abcdefgh'.split('');
      const ranks = '87654321'.split('');

      for (const rank of ranks) {
        const row = document.createElement('div');
        row.className = 'board-row';
        row.setAttribute('role', 'row');
        wrap.appendChild(row);
        for (const file of files) {
          const sq = file + rank;
          const cell = document.createElement('div');
          const isLight = (files.indexOf(file) + ranks.indexOf(rank)) % 2 === 1;
          cell.className = 'square ' + (isLight ? 'light' : 'dark');
          cell.dataset.square = sq;
          cell.setAttribute('role', 'gridcell');
          cell.setAttribute('aria-label', sq);
          cell.setAttribute('aria-rowindex', String(ranks.indexOf(rank) + 1));
          cell.setAttribute('aria-colindex', String(files.indexOf(file) + 1));
          cell.tabIndex = sq === this._focusSquare ? 0 : -1;
          row.appendChild(cell);
          if (this.showCoords) {
            if (rank === '8') {
              const y = document.createElement('span');
              y.className = 'coord y ' + (isLight ? 'dark-coord' : 'light-coord');
              y.textContent = file;
              y.setAttribute('aria-hidden', 'true');
              cell.appendChild(y);
            }
            if (file === 'a') {
              const x = document.createElement('span');
              x.className = 'coord x ' + (isLight ? 'dark-coord' : 'light-coord');
              x.textContent = rank;
              x.setAttribute('aria-hidden', 'true');
              cell.appendChild(x);
            }
          }
          this.squares[sq] = cell;
        }
      }

      if (!this.interactive) {
        wrap.setAttribute('role', 'img');
        wrap.setAttribute('aria-label', 'Diagramme d’échecs');
        wrap.removeAttribute('aria-rowcount');
        wrap.removeAttribute('aria-colcount');
        for (const s in this.squares) {
          this.squares[s].removeAttribute('role');
          this.squares[s].tabIndex = -1;
        }
        wrap.querySelectorAll('.board-row').forEach(row => row.removeAttribute('role'));
      }

      // Région live pour les lecteurs d'écran (sélection, coups légaux)
      if (!this._liveEl) {
        this._liveEl = document.createElement('div');
        this._liveEl.className = 'sr-only';
        this._liveEl.setAttribute('aria-live', 'polite');
        this._liveEl.setAttribute('aria-atomic', 'true');
      }
      this.container.appendChild(this._liveEl);

      // SVG Overlay pour flèches et surlignages
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'board-svg-layer');
      svg.style.position = 'absolute';
      svg.style.top = '0';
      svg.style.left = '0';
      svg.style.width = '100%';
      svg.style.height = '100%';
      svg.style.pointerEvents = 'none';
      svg.style.zIndex = '15';
      svg.innerHTML = `
        <defs>
          <marker id="arrowhead" markerWidth="6" markerHeight="6" refX="4" refY="3" orient="auto">
            <polygon points="0 0, 6 3, 0 6" fill="rgba(235, 97, 80, 0.85)" />
          </marker>
          <marker id="arrowhead-green" markerWidth="6" markerHeight="6" refX="4" refY="3" orient="auto">
            <polygon points="0 0, 6 3, 0 6" fill="rgba(129, 182, 76, 0.85)" />
          </marker>
        </defs>
      `;
      wrap.appendChild(svg);
      this.svgEl = svg;
    }

    setChess(chess) {
      this.chess = chess;
      this.clearSelection();
      this.lastMove = null;
      this.checkSquare = null;
      this.render();
    }

    setOrientation(o) {
      this.orientation = o;
      this.clearSelection();
      this.render();
    }

    flip() {
      this.flipped = !this.flipped;
      this.clearSelection();
      this._updateBoardClass();
      this.render();
    }

    _updateBoardClass() {
      const o = this.flipped ? (this.orientation === 'w' ? 'b' : 'w') : this.orientation;
      const flip = (o === 'b');
      this.boardEl.classList.toggle('flipped', flip);
    }

    clearSelection() {
      this.selected = null;
      this.legalTargets.clear();
      if (this.onClearSelect) this.onClearSelect();
    }

    // ---- Événements souris et tactiles ----
    _attachEvents() {
      // Désactiver le menu contextuel par défaut pour permettre le dessin au clic droit
      this.container.addEventListener('contextmenu', (e) => e.preventDefault());

      // ---- Navigation clavier (accessibilité) ----
      this.boardEl.addEventListener('keydown', (e) => this._onKeyDown(e));
      this.boardEl.addEventListener('focusin', (e) => {
        const cell = e.target.closest && e.target.closest('.square');
        if (!cell) return;
        this._focusSquare = cell.dataset.square;
        if (!this._kbHelpAnnounced) {
          this._kbHelpAnnounced = true;
          this._announce('Échiquier. Flèches pour vous déplacer, touches a à h et 1 à 8 pour aller à une case, Entrée pour sélectionner ou jouer, Échap pour annuler, P pour entendre la position.');
        }
      });

      // Clic (conservé pour rétrocompatibilité)
      this.container.addEventListener('click', (e) => {
        const cell = e.target.closest('.square');
        if (!cell) return;
        const sq = cell.dataset.square;
        // Ne pas traiter un clic pendant un drag
        if (this.dragging) return;
        this._setFocus(sq, false);
        this._handleClick(sq);
      });

      // Événements de souris pour le drag & le dessin au clic droit
      this.container.addEventListener('mousedown', (e) => {
        const cell = e.target.closest('.square');
        if (!cell) return;
        const sq = cell.dataset.square;

        if (e.button === 2) {
          // Clic droit : Début du tracé de flèche ou surlignage
          this.rightClickFrom = sq;
          e.preventDefault();
          return;
        }

        if (e.button === 0) {
          // Clic gauche : Effacer les dessins si présents
          if (this.markedSquares.size > 0 || this.arrows.length > 0) {
            this.clearDrawings();
          }
          this._onPointerDown(e, sq, 'mouse');
        }
      });

      // Relâchement du clic droit pour finaliser le dessin
      document.addEventListener('mouseup', (e) => {
        if (e.button === 2 && this.rightClickFrom) {
          const target = document.elementFromPoint(e.clientX, e.clientY);
          const cell = target?.closest('.square');
          if (cell) {
            const to = cell.dataset.square;
            if (this.rightClickFrom === to) {
              // Case identique : toggle surlignage
              if (this.markedSquares.has(to)) this.markedSquares.delete(to);
              else this.markedSquares.add(to);
            } else {
              // Case différente : toggle flèche
              const idx = this.arrows.findIndex(a => a.from === this.rightClickFrom && a.to === to);
              if (idx >= 0) this.arrows.splice(idx, 1);
              else this.arrows.push({ from: this.rightClickFrom, to });
            }
            this._renderDrawings();
          }
          this.rightClickFrom = null;
        }

        if (this.dragging) {
          this._onPointerUp(e.clientX, e.clientY);
        }
      });

      // Mouvement de la souris (suivi du ghost)
      document.addEventListener('mousemove', (e) => {
        if (!this.dragging) return;
        e.preventDefault();
        this._onPointerMove(e.clientX, e.clientY);
      });

      // Événements tactiles
      this.container.addEventListener('touchstart', (e) => {
        const touch = e.touches[0];
        const target = document.elementFromPoint(touch.clientX, touch.clientY);
        const cell = target?.closest('.square');
        if (!cell) return;
        const sq = cell.dataset.square;
        // Simuler un pointer down
        this._onPointerDown(e, sq, 'touch');
      }, { passive: false });

      document.addEventListener('touchmove', (e) => {
        if (!this.dragging) return;
        e.preventDefault();
        const touch = e.touches[0];
        this._onPointerMove(touch.clientX, touch.clientY);
      }, { passive: false });

      document.addEventListener('touchend', (e) => {
        if (!this.dragging) return;
        const touch = e.changedTouches[0];
        this._onPointerUp(touch.clientX, touch.clientY);
        e.preventDefault();
      }, { passive: false });
    }

    // ---- Gestion du drag ----
    _onPointerDown(e, sq, type) {
      this._keyboardActive = false;
      if (this.pendingPromotion) return;
      if (this.chess.isGameOver()) return;
      const piece = this.chess.get(sq);
      if (!piece || piece.color !== this.chess.turn()) return;

      // On commence le drag
      this.dragging = true;
      this.dragData = { from: sq, piece };
      // Créer le ghost
      const cell = this.squares[sq];
      const pieceEl = cell?.querySelector('.piece');
      if (!pieceEl) {
        // Pas de pièce affichée, annuler
        this.dragging = false;
        return;
      }
      // Créer un clone du span de la pièce
      const clone = pieceEl.cloneNode(true);
      const rect = pieceEl.getBoundingClientRect();
      
      clone.style.position = 'fixed';
      clone.style.pointerEvents = 'none';
      clone.style.zIndex = '1000';
      clone.style.width = rect.width + 'px';
      clone.style.height = rect.height + 'px';
      clone.style.fontSize = window.getComputedStyle(pieceEl).fontSize;
      clone.style.display = 'flex';
      clone.style.alignItems = 'center';
      clone.style.justifyContent = 'center';
      clone.style.transform = 'translate(-50%, -50%)';
      clone.style.transition = 'none';
      clone.style.opacity = '0.9';
      document.body.appendChild(clone);
      this.ghostElement = clone;

      // Masquer la pièce originale (pour l'instant)
      pieceEl.style.visibility = 'hidden';

      // On sélectionne la case (pour afficher les coups légaux)
      this.selected = sq;
      this._computeLegalTargets(sq);
      this.render();
      if (this.onSelect) this.onSelect(sq, this.legalTargets);

      // Mettre à jour la position du ghost
      const ev = type === 'mouse' ? e : e.touches[0];
      if (ev) {
        this._updateGhostPosition(ev.clientX, ev.clientY);
      }
    }

    _updateGhostPosition(clientX, clientY) {
      if (!this.ghostElement) return;
      this.ghostElement.style.left = clientX + 'px';
      this.ghostElement.style.top = clientY + 'px';
    }

    _onPointerMove(clientX, clientY) {
      this._updateGhostPosition(clientX, clientY);
      // Calculer la case survolée
      const el = document.elementFromPoint(clientX, clientY);
      const cell = el?.closest('.square');
      const sq = cell?.dataset.square;
      this.dropTarget = sq || null;
      // Mettre en évidence visuelle (optionnel)
      if (sq) {
        // On peut surligner la case survolée si c'est une cible légale
        // (on le fait via render)
        this.render();
        // Ajouter une classe temporaire pour le survol
        const targetCell = this.squares[sq];
        if (targetCell) {
          targetCell.classList.add('hover');
        }
      }
    }

    _onPointerUp(clientX, clientY) {
      // Nettoyer ghost
      if (this.ghostElement) {
        this.ghostElement.remove();
        this.ghostElement = null;
      }

      // Restaurer la visibilité de la pièce d'origine
      if (this.dragData) {
        const from = this.dragData.from;
        const cell = this.squares[from];
        const pieceEl = cell?.querySelector('.piece');
        if (pieceEl) pieceEl.style.visibility = 'visible';
      }

      // Déterminer la case de drop
      let target = this.dropTarget;
      if (!target) {
        // Si aucun survol, on essaie de déterminer la case sous le pointeur
        const el = document.elementFromPoint(clientX, clientY);
        const cell = el?.closest('.square');
        target = cell?.dataset.square || null;
      }

      // Exécuter le mouvement si la case est légale
      const from = this.dragData?.from;
      if (from && target && this.legalTargets.has(target)) {
        this._tryMove(from, target);
      } else {
        // Snapback : on remet la pièce (déjà visible) et on efface la sélection
        this.clearSelection();
        this.render();
      }

      // Nettoyer l'état du drag
      this.dragging = false;
      this.dragData = null;
      this.dropTarget = null;
      this.render(); // pour supprimer les surlignages
    }

    // ---- Clic (hérité) ----
    _handleClick(sq) {
      if (this.chess.isGameOver()) return;
      const piece = this.chess.get(sq);

      if (this.pendingPromotion) return;

      if (piece && piece.color === this.chess.turn()) {
        this.selected = sq;
        this._computeLegalTargets(sq);
        this.render();
        this._announce(this._squareLabel(sq) + '. ' + this.legalTargets.size + ' coup(s) possible(s).');
        if (this.onSelect) this.onSelect(sq, this.legalTargets);
        return;
      }

      if (this.selected && this.legalTargets.has(sq)) {
        const from = this.selected;
        this._tryMove(from, sq);
        return;
      }

      if (this.selected) {
        this.clearSelection();
        this.render();
        this._announce(this._squareLabel(sq) + '. Sélection annulée.');
      }
    }

    _onKeyDown(e) {
      this._keyboardActive = true;
      const files = 'abcdefgh';
      const ranks = '12345678';
      const sq = this._focusSquare;
      if (!sq) return;
      let f = files.indexOf(sq[0]);
      let r = ranks.indexOf(sq[1]);
      const flipped = this.boardEl.classList.contains('flipped');
      let handled = true;
      const lower = String(e.key || '').toLowerCase();

      // Accès direct par coordonnée : touches a-h (colonne) et 1-8 (rangée)
      if (lower.length === 1 && files.includes(lower)) {
        e.preventDefault();
        e.stopPropagation();
        this._setFocus(lower + sq[1], true);
        this._announce(this._squareLabel(lower + sq[1]));
        return;
      }
      if (lower.length === 1 && ranks.includes(lower)) {
        e.preventDefault();
        e.stopPropagation();
        this._setFocus(sq[0] + lower, true);
        this._announce(this._squareLabel(sq[0] + lower));
        return;
      }
      if (lower === 'p') {
        e.preventDefault();
        e.stopPropagation();
        this._announce(this._describePosition());
        return;
      }

      switch (e.key) {
        case 'ArrowUp': r += flipped ? -1 : 1; break;
        case 'ArrowDown': r += flipped ? 1 : -1; break;
        case 'ArrowRight': f += flipped ? -1 : 1; break;
        case 'ArrowLeft': f += flipped ? 1 : -1; break;
        case 'Home': f = 0; break;
        case 'End': f = 7; break;
        case 'Enter':
        case ' ':
          e.preventDefault();
          e.stopPropagation();
          if (this.interactive) this._handleClick(sq);
          return;
        case 'Escape':
          e.preventDefault();
          this.clearSelection();
          this.render();
          this._setFocus(sq, true);
          return;
        default:
          handled = false;
      }
      if (!handled) return;
      e.preventDefault();
      e.stopPropagation();
      f = Math.max(0, Math.min(7, f));
      r = Math.max(0, Math.min(7, r));
      this._setFocus(files[f] + ranks[r], true);
    }

    _setFocus(sq, doFocus) {
      if (!this.squares[sq]) return;
      this._focusSquare = sq;
      for (const s in this.squares) this.squares[s].tabIndex = s === sq ? 0 : -1;
      if (doFocus) {
        try { this.squares[sq].focus({ preventScroll: true }); }
        catch (err) { this.squares[sq].focus(); }
      }
    }

    _squareLabel(sq) {
      const piece = this.chess.get(sq);
      const names = {
        w: { k: 'roi blanc', q: 'dame blanche', r: 'tour blanche', b: 'fou blanc', n: 'cavalier blanc', p: 'pion blanc' },
        b: { k: 'roi noir', q: 'dame noire', r: 'tour noire', b: 'fou noir', n: 'cavalier noir', p: 'pion noir' }
      };
      let label = sq + ', ' + (piece ? names[piece.color][piece.type] : 'case vide');
      if (this.checkSquare === sq) label += ', échec';
      if (this.selected === sq) label += ', sélectionnée';
      if (this.selected && this.legalTargets.has(sq)) {
        label += piece ? ', capture possible' : ', coup légal';
      }
      if (this.lastMove && this.lastMove.to === sq) label += ', dernier coup';
      return label;
    }

    _announce(text) {
      if (!this._liveEl) return;
      this._liveEl.textContent = '';
      this._liveEl.textContent = text;
    }

    _describePosition() {
      const names = {
        k: { w: 'roi blanc', b: 'roi noir' },
        q: { w: 'dame blanche', b: 'dame noire' },
        r: { w: 'tour blanche', b: 'tour noire' },
        b: { w: 'fou blanc', b: 'fou noir' },
        n: { w: 'cavalier blanc', b: 'cavalier noir' },
        p: { w: 'pion blanc', b: 'pion noir' }
      };
      const groups = { w: [], b: [] };
      for (const sq of Object.keys(this.squares)) {
        const piece = this.chess.get(sq);
        if (piece) groups[piece.color].push(names[piece.type][piece.color] + ' en ' + sq);
      }
      const trait = this.chess.turn() === 'w' ? 'aux blancs' : 'aux noirs';
      let text = 'Position. Blancs : ' + (groups.w.join(', ') || 'aucune pièce') +
        '. Noirs : ' + (groups.b.join(', ') || 'aucune pièce') +
        '. Trait ' + trait + '.';
      if (this.chess.inCheck()) text += ' Le roi est en échec.';
      if (this.lastMove) text += ' Dernier coup de ' + this.lastMove.from + ' à ' + this.lastMove.to + '.';
      return text;
    }

    _computeLegalTargets(from) {
      this.legalTargets.clear();
      const moves = this.chess.moves({ square: from, verbose: true });
      moves.forEach(m => this.legalTargets.add(m.to));
    }

    _tryMove(from, to) {
      const piece = this.chess.get(from);
      const isPromotion = piece && piece.type === 'p' &&
        ((piece.color === 'w' && to[1] === '8') || (piece.color === 'b' && to[1] === '1'));

      if (isPromotion && this.autoPromote) {
        this._executeMove(from, to, 'q');
        return;
      }

      if (isPromotion) {
        this.pendingPromotion = { from, to, color: piece.color };
        this._showPromotionBar(from, to, piece.color);
        return;
      }

      this._executeMove(from, to, 'q');
    }

    _showPromotionBar(from, to, color) {
      if (!this.promotionBarEl) {
        this.promotionBarEl = document.createElement('div');
        this.promotionBarEl.className = 'promo-bar';
        this.promotionBarEl.setAttribute('role', 'dialog');
        this.promotionBarEl.setAttribute('aria-label', 'Choisir une pièce de promotion');
        this.promotionBarEl.addEventListener('keydown', (e) => {
          if (e.key !== 'Escape') return;
          e.preventDefault();
          this.promotionBarEl.innerHTML = '';
          this.pendingPromotion = null;
          this._setFocus(from, true);
        });
        this.boardEl.appendChild(this.promotionBarEl);
      }
      this.promotionBarEl.innerHTML = '';
      const choices = [
        { type: 'q', name: 'dame' },
        { type: 'r', name: 'tour' },
        { type: 'b', name: 'fou' },
        { type: 'n', name: 'cavalier' }
      ];
      let firstBtn = null;
      choices.forEach(c => {
        const btn = document.createElement('button');
        btn.className = 'promo-btn';
        btn.type = 'button';
        btn.textContent = PieceUnicode[color][c.type];
        btn.setAttribute('aria-label', 'Promouvoir en ' + c.name);
        btn.addEventListener('click', () => {
          this.promotionBarEl.innerHTML = '';
          this.pendingPromotion = null;
          this._executeMove(from, to, c.type);
        });
        this.promotionBarEl.appendChild(btn);
        if (!firstBtn) firstBtn = btn;
      });
      if (firstBtn) {
        try { firstBtn.focus({ preventScroll: true }); } catch (err) { firstBtn.focus(); }
      }
    }

    _executeMove(from, to, promotion) {
      this.clearSelection();
      let move = null;
      try {
        move = this.chess.move({ from, to, promotion });
      } catch (err) {
        move = null;
      }
      if (move) {
        this.lastMove = { from: move.from, to: move.to };
        this.checkSquare = null;
        if (this.chess.inCheck()) {
          const turn = this.chess.turn();
          const board = this.chess.board();
          for (let r = 0; r < 8; r++) {
            for (let f = 0; f < 8; f++) {
              const p = board[r][f];
              if (p && p.type === 'k' && p.color === turn) {
                this.checkSquare = p.square;
              }
            }
          }
        }
        this.render();
        let spoken = 'Coup joué : ' + move.san;
        if (this.chess.isCheckmate()) spoken += ', échec et mat';
        else if (this.chess.isStalemate()) spoken += ', pat, partie nulle';
        else if (this.chess.isDraw()) spoken += ', partie nulle';
        else if (this.chess.inCheck()) spoken += ', échec';
        this._announce(spoken + '.');
        if (this._keyboardActive) this._setFocus(move.to, true);
        if (this.onMove) this.onMove(move);
      } else {
        this.render();
      }
    }

    _renderSquare(sq) {
      const cell = this.squares[sq];
      if (!cell) return;
      cell.classList.remove('selected', 'move-target', 'capturable', 'last-move-from', 'last-move-to', 'check', 'hint', 'hover');

      const piece = this.chess.get(sq);

      if (this.lastMove) {
        if (this.lastMove.from === sq) cell.classList.add('last-move-from');
        if (this.lastMove.to === sq) cell.classList.add('last-move-to');
      }

      if (this.checkSquare === sq) cell.classList.add('check');

      if (this.selected === sq) {
        cell.classList.add('selected');
      }
      if (this.selected && this.legalTargets.has(sq)) {
        if (piece) cell.classList.add('capturable');
        else cell.classList.add('move-target');
      }

      // Survol (hover) pendant le drag
      if (this.dragging && this.dropTarget === sq && this.legalTargets.has(sq)) {
        cell.classList.add('hover');
      }

      let pieceEl = cell.querySelector('.piece');
      if (piece) {
        if (!pieceEl) {
          pieceEl = document.createElement('div');
          pieceEl.className = 'piece ' + piece.color;
          pieceEl.innerHTML = '<span></span>';
          cell.appendChild(pieceEl);
        }
        pieceEl.className = 'piece ' + piece.color;
        pieceEl.querySelector('span').textContent = PieceUnicode[piece.color][piece.type];
        pieceEl.style.visibility = 'visible';
      } else if (pieceEl) {
        pieceEl.style.visibility = 'hidden';
      }

      const flipped = this.boardEl.classList.contains('flipped');
      const fileIdx = 'abcdefgh'.indexOf(sq[0]);
      const rankNum = parseInt(sq[1], 10);
      cell.setAttribute('aria-rowindex', String(flipped ? rankNum : 8 - rankNum + 1));
      cell.setAttribute('aria-colindex', String(flipped ? 8 - fileIdx : fileIdx + 1));
      cell.setAttribute('aria-label', this._squareLabel(sq));
      cell.setAttribute('aria-selected', this.selected === sq ? 'true' : 'false');
      cell.tabIndex = this.interactive && sq === this._focusSquare ? 0 : -1;
    }

    render() {
      if (!this.boardEl) return;
      this._updateBoardClass();
      const files = 'abcdefgh'.split('');
      const ranks = '87654321'.split('');
      for (const rank of ranks) {
        for (const file of files) {
          this._renderSquare(file + rank);
        }
      }
    }

    makeMove(move) {
      this.lastMove = { from: move.from, to: move.to };
      this.checkSquare = null;
      this.clearSelection();
      this.render();
    }

    highlightLastMove(from, to) {
      this.lastMove = { from, to };
      this.render();
    }

    highlightCheck(square) {
      this.checkSquare = square;
      this.render();
    }

    flashError(square) {
      const cell = this.squares[square];
      if (!cell) return;
      cell.classList.add('flash-error');
      setTimeout(() => cell.classList.remove('flash-error'), 350);
    }

    clearDrawings() {
      this.markedSquares.clear();
      this.arrows = [];
      this._renderDrawings();
    }

    _renderDrawings() {
      if (!this.svgEl || !this.boardEl) return;
      const bRect = this.boardEl.getBoundingClientRect();
      if (bRect.width === 0 || bRect.height === 0) return;

      const defs = `
        <defs>
          <marker id="arrowhead" markerWidth="6" markerHeight="6" refX="4" refY="3" orient="auto">
            <polygon points="0 0, 6 3, 0 6" fill="rgba(235, 97, 80, 0.85)" />
          </marker>
        </defs>
      `;

      let svgContent = defs;

      // 1. Dessiner les surlignages de case
      this.markedSquares.forEach(sq => {
        const cell = this.squares[sq];
        if (!cell) return;
        const cRect = cell.getBoundingClientRect();
        const x = cRect.left - bRect.left;
        const y = cRect.top - bRect.top;
        svgContent += `<rect x="${x}" y="${y}" width="${cRect.width}" height="${cRect.height}" fill="rgba(235, 97, 80, 0.45)" rx="4" />`;
      });

      // 2. Dessiner les flèches
      this.arrows.forEach(a => {
        const fromCell = this.squares[a.from];
        const toCell = this.squares[a.to];
        if (!fromCell || !toCell) return;

        const fRect = fromCell.getBoundingClientRect();
        const tRect = toCell.getBoundingClientRect();

        const x1 = (fRect.left + fRect.right) / 2 - bRect.left;
        const y1 = (fRect.top + fRect.bottom) / 2 - bRect.top;
        const x2 = (tRect.left + tRect.right) / 2 - bRect.left;
        const y2 = (tRect.top + tRect.bottom) / 2 - bRect.top;

        // Raccourcir légèrement pour laisser de la place à la tête de flèche
        const dx = x2 - x1;
        const dy = y2 - y1;
        const dist = Math.hypot(dx, dy);
        if (dist === 0) return;

        const shorten = Math.min(15, dist * 0.15);
        const targetX = x2 - (dx / dist) * shorten;
        const targetY = y2 - (dy / dist) * shorten;

        svgContent += `<line x1="${x1}" y1="${y1}" x2="${targetX}" y2="${targetY}" stroke="rgba(235, 97, 80, 0.85)" stroke-width="8" stroke-linecap="round" marker-end="url(#arrowhead)" />`;
      });

      this.svgEl.innerHTML = svgContent;
    }

    resetBoard() {
      this.lastMove = null;
      this.checkSquare = null;
      this.clearSelection();
      this.clearDrawings();
      this.render();
    }
  }

  window.ChessBoard = ChessBoard;
  window.ChessBoardUnicode = PieceUnicode;
})();
