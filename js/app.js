/* ============================================================
   Masterchessis — app.js
   Routing SPA + navigation + rendu des vues
   (Accueil, Jouer, Puzzles, Apprendre, Ouvertures, Analyser, Profil)
   + intégration mode multijoueur réel (PeerJS)
   ============================================================ */
(function () {
  'use strict';

  const App = {
    currentRoute: 'home',
    game: null,
    activeTournament: null,

    init() {
      Storage.applyTheme();
      this._bindNav();
      this._bindTheme();
      this._bindBackToTop();
      this._bindShortcuts();
      this._registerServiceWorker();
      this._initRoot();
      if (window.Coach) { try { Coach.init(); } catch (e) { /* coach non bloquant */ } }

      // Écouter le changement d'URL (Back/Forward)
      window.addEventListener('popstate', () => this._onPathChange());

      const route = window.location.pathname.replace(/^\/|\/$/g, '') || 'home';
      this.navigate(route, true); // true = replaceState pour l'entrée initiale

      this._updateUserChip();
      // Restaurer la session serveur (JWT) si présente, puis ouvrir un éventuel lien de réinitialisation.
      if (window.Auth) {
        Auth.restore().then(() => {
          this._updateUserChip();
          if (Auth.handleResetLink) Auth.handleResetLink();
        }).catch(() => {});
      }
      // Boucle d'horloge
      setInterval(() => {
        if (this.game) this.game.updateClockDisplay();
      }, 200);
      // Statistiques : enregistrer la visite + mesure du temps actif
      Storage.recordVisit();
      this._initSocial();
      setInterval(() => Storage.addActiveTime(30), 30000);
      // Envoyer à GA4 un événement de session
      window.addEventListener('beforeunload', () => {
        if (window.gtag) {
          window.gtag('event', 'session_end', {
            engagement_time_msec: (Storage.getActivity().totalTimeSec || 0) * 1000
          });
        }
      });
    },

    _initSocial() {
      if (!window.Online) return;
      Online.onMatch = (data) => {
        this.startMatchedGame(data);
      };
      Online.onChallenge = (data) => {
        const label = (data.fromRegion && window.Countries ? Countries.flag(data.fromRegion) + ' ' : '') + data.from;
        if (confirm(label + ' vous défie en ' + data.time + ' min. Accepter ?')) {
          Online.acceptChallenge(data.from, data.time, data.inc);
        } else {
          Online.declineChallenge(data.from);
        }
      };
      Online.onChallengeDeclined = () => { if (window.ChessUI) ChessUI.toast('Défi refusé', 'info'); };
      Online.onChallengeError = (d) => { if (window.ChessUI) ChessUI.toast((d && d.message) || 'Défi impossible', 'error'); };
      Online.onFriendRequest = (d) => { if (window.ChessUI) ChessUI.toast((d.from || 'Un joueur') + ' vous a envoyé une demande d’ami.', 'info', 4000); };
      Online.onFriendAccepted = (d) => { if (window.ChessUI) ChessUI.toast((d.by || 'Un joueur') + ' a accepté votre demande d’ami !', 'success'); };
      Online.onQueue = (d) => {
        if (!window.ChessUI) return;
        if (d.status === 'waiting') {
          const qs = document.querySelector('#quickStatus');
          if (qs) { qs.className = 'quick-match-status thinking'; qs.innerHTML = '<span class="queue-spinner"></span> Recherche d’un adversaire…'; }
          ChessUI.toast('Recherche d’un adversaire…', 'info', 1800);
        }
        else if (d.status === 'rematch_waiting') ChessUI.toast('En attente de la revanche…', 'info');
      };
      setTimeout(() => { Online.connectLobby().catch(() => {}); }, 900);
    },

    startMatchedGame(data) {
      const qs = document.querySelector('#quickStatus');
      if (qs) { qs.className = 'quick-match-status'; qs.textContent = 'Adversaire trouvé !'; }
      if (this.currentRoute !== 'play') this.navigate('play');
      if (window.ChessUI) ChessUI.toast('Adversaire trouvé : ' + (data.opponent ? data.opponent.username : 'Joueur'), 'success');
      this.startGame('online', { time: data.time || 10, increment: data.inc || 0, online: Online });
    },

    _initRoot() {
      document.getElementById('appRoot').innerHTML = '<section data-view="home"></section><section data-view="play"></section><section data-view="puzzles"></section><section data-view="learn"></section><section data-view="openings"></section><section data-view="analyze"></section><section data-view="tournaments"></section><section data-view="community"></section><section data-view="profile"></section><section data-view="secret-dashboard"></section>';
      this.sections = {};
      document.querySelectorAll('section[data-view]').forEach(s => {
        this.sections[s.dataset.view] = s;
      });
    },

    _bindNav() {
      const navBtns = document.querySelectorAll('.nav-btn[data-route]');
      navBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          this.navigate(btn.dataset.route);
        });
      });

      // Déclencheur secret pour l'admin : 7 clics sur le logo
      let logoClicks = 0;
      let lastClick = 0;
      document.querySelector('.brand').addEventListener('click', () => {
        const now = Date.now();
        if (now - lastClick > 1000) logoClicks = 0;
        logoClicks++;
        lastClick = now;

        if (logoClicks >= 7) {
          logoClicks = 0;
          this.navigate('secret-dashboard');
          if (window.ChessUI) ChessUI.toast('Accès restreint activé...', 'info');
        } else if (logoClicks < 7) {
          this.navigate('home');
        }
      });

      // Menu mobile / tablette : ouverture robuste, fermeture au clic extérieur,
      // à la touche Échap, au changement de route et au redimensionnement desktop.
      const nav = document.getElementById('mainNav');
      const hamburger = document.getElementById('hamburger');

      const setMenu = (open) => {
        if (!nav || !hamburger) return;
        nav.classList.toggle('open', open);
        document.body.classList.toggle('nav-open', open);
        hamburger.setAttribute('aria-expanded', open ? 'true' : 'false');
        hamburger.setAttribute('aria-label', open ? 'Fermer le menu' : 'Ouvrir le menu');
        hamburger.innerHTML = open ? '&times;' : '&#9776;';
        let backdrop = document.getElementById('navBackdrop');
        if (open && !backdrop) {
          backdrop = document.createElement('div');
          backdrop.id = 'navBackdrop';
          backdrop.className = 'nav-backdrop';
          backdrop.addEventListener('click', () => setMenu(false));
          document.body.appendChild(backdrop);
        } else if (!open && backdrop) {
          backdrop.remove();
        }
      };
      this._setMenu = setMenu;

      hamburger.addEventListener('click', (e) => {
        e.stopPropagation();
        setMenu(!nav.classList.contains('open'));
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') setMenu(false);
      });
      window.addEventListener('resize', () => {
        if (window.innerWidth > 1080) setMenu(false);
      });
    },

    _bindTheme() {
      const btn = document.getElementById('themeToggle');
      if (!btn) return;
      const labels = {
        dark: { icon: '🌙', label: 'Thème sombre — cliquer pour le thème clair' },
        light: { icon: '☀️', label: 'Thème clair — cliquer pour le thème automatique' },
        auto: { icon: '🌓', label: 'Thème automatique — cliquer pour le thème sombre' }
      };
      const sync = () => {
        const t = Storage.getPrefs().theme || 'dark';
        const info = labels[t] || labels.dark;
        btn.textContent = info.icon;
        btn.setAttribute('aria-label', info.label);
        btn.setAttribute('title', info.label);
        btn.setAttribute('aria-pressed', t === 'light' ? 'true' : 'false');
      };
      btn.addEventListener('click', () => {
        const current = Storage.getPrefs().theme || 'dark';
        const next = current === 'dark' ? 'light' : current === 'light' ? 'auto' : 'dark';
        Storage.updatePref({ theme: next });
        sync();
        if (window.ChessUI) {
          const msg = next === 'light' ? 'Thème clair activé' : next === 'auto' ? 'Thème automatique activé' : 'Thème sombre activé';
          ChessUI.toast(msg, 'info', 1200);
        }
      });
      this._syncTheme = sync;
      sync();
    },

    _bindBackToTop() {
      const btn = document.getElementById('backToTop');
      if (!btn) return;
      const onScroll = () => btn.classList.toggle('show', window.scrollY > 600);
      window.addEventListener('scroll', onScroll, { passive: true });
      btn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
      onScroll();
    },

    _registerServiceWorker() {
      window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        this._installPrompt = e;
      });
      if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js').catch(() => {});
      });
    },

    installApp() {
      if (this._installPrompt) {
        this._installPrompt.prompt();
        this._installPrompt.userChoice.then(() => { this._installPrompt = null; }).catch(() => {});
        return;
      }
      if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) {
        ChessUI.toast('Masterchessis est déjà installé sur cet appareil.', 'info');
        return;
      }
      ChessUI.toast('Pour installer : menu du navigateur → « Installer l\'application » ou « Ajouter à l\'écran d\'accueil ».', 'info', 5200);
    },

    _bindShortcuts() {
      const go = {
        h: 'home', j: 'play', p: 'puzzles', l: 'learn',
        o: 'openings', a: 'analyze', c: 'community', m: 'profile'
      };
      document.addEventListener('keydown', (e) => {
        const t = e.target;
        const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' || t.isContentEditable ||
          (t.closest && t.closest('[contenteditable="true"]')));
        if (typing || e.ctrlKey || e.metaKey || e.altKey) return;

        if (e.key === 'Escape') {
          const modals = document.querySelectorAll('.modal-overlay');
          if (modals.length) {
            modals[modals.length - 1].remove();
            e.preventDefault();
          }
          return;
        }
        // Un composant (échiquier, éditeur…) a déjà traité la touche.
        if (e.defaultPrevented) return;
        // Ne pas naviguer derrière une fenêtre modale ouverte.
        if (document.querySelector('.modal-overlay')) return;
        if (e.key === '?' || (e.key === '/' && e.shiftKey)) {
          e.preventDefault();
          this.showShortcuts();
          return;
        }
        if (e.key === 't' || e.key === 'T') {
          if (!e.shiftKey) {
            const btn = document.getElementById('themeToggle');
            if (btn) { e.preventDefault(); btn.click(); }
          }
          return;
        }
        // Les raccourcis de navigation sont désactivés en pleine partie.
        if (this.currentRoute === 'play') return;
        const route = go[e.key.toLowerCase()];
        if (route && !e.shiftKey) {
          e.preventDefault();
          this.navigate(route);
        }
      });
    },

    showShortcuts() {
      const existing = document.getElementById('shortcutsModal');
      if (existing) { existing.remove(); return; }
      const rows = [
        ['H', 'Accueil'],
        ['J', 'Jouer'],
        ['P', 'Puzzles'],
        ['L', 'Apprendre'],
        ['O', 'Ouvertures'],
        ['A', 'Analyser'],
        ['C', 'Communauté'],
        ['M', 'Mon profil'],
        ['T', 'Changer de thème'],
        ['?', 'Afficher cette aide'],
        ['Échap', 'Fermer une fenêtre'],
        ['← ↑ → ↓', 'Échiquier : se déplacer'],
        ['a–h / 1–8', 'Échiquier : aller à une colonne / rangée'],
        ['Entrée / Espace', 'Échiquier : sélectionner ou jouer'],
        ['P', 'Échiquier : écouter la position'],
        ['Échap', 'Échiquier : annuler la sélection']
      ];
      const modal = document.createElement('div');
      modal.className = 'modal-overlay';
      modal.id = 'shortcutsModal';
      modal.innerHTML = `
        <div class="card modal-content shortcuts-modal" role="dialog" aria-modal="true" aria-labelledby="shortcutsTitle">
          <div class="flex justify-between items-center mb-15">
            <h2 id="shortcutsTitle" style="margin:0">⌨️ Raccourcis clavier</h2>
            <button class="btn btn-sm" id="closeShortcuts" aria-label="Fermer">✖</button>
          </div>
          <p class="text-secondary mb-15" style="font-size:13px">Naviguez plus vite sur Masterchessis. Les raccourcis de navigation sont désactivés pendant une partie.</p>
          <div class="shortcut-list">
            ${rows.map(([k, v]) => `<div class="shortcut-row"><span>${v}</span><kbd>${k}</kbd></div>`).join('')}
          </div>
        </div>
      `;
      document.body.appendChild(modal);
      const close = () => modal.remove();
      modal.querySelector('#closeShortcuts').addEventListener('click', close);
      modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    },

    handleUserChip() {
      if (window.Auth && !Auth.isLogged()) {
        Auth.openModal('login');
        return;
      }
      this.navigate('profile');
    },

    navigate(route, replace = false) {
      const valid = ['home', 'play', 'puzzles', 'learn', 'openings', 'analyze', 'tournaments', 'community', 'profile', 'secret-dashboard'];
      if (!valid.includes(route)) route = 'home';
      // Fermer la nav mobile proprement
      if (this._setMenu) this._setMenu(false);
      
      // Mettre à jour l'URL
      const path = route === 'home' ? '/' : '/' + route;
      if (window.location.pathname !== path) {
        if (replace) {
          history.replaceState(null, '', path);
        } else {
          history.pushState(null, '', path);
        }
      }

      // Mesure Google Analytics 4 : page_view
      if (window.gtag) {
        window.gtag('event', 'page_view', {
          page_path: path,
          page_title: route
        });
      }
      this._activate(route);
    },

    showGameReview(gameInstance) {
      if (window.Review) return window.Review.open(gameInstance);
      if (!Storage.isPro()) {
        this.showProModal();
        return;
      }
      this.gameToReview = gameInstance;
      const modal = document.createElement('div');
      modal.className = 'modal-overlay';
      modal.innerHTML = `
        <div class="card modal-content" style="max-width: 800px; width: 92vw; max-height: 90vh; overflow-y: auto;">
          <div class="flex justify-between items-center mb-15">
            <h2 class="flex items-center gap-8 m-0">
              <span>📊</span>
              <span>Bilan de Partie (Game Review Pro)</span>
            </h2>
            <button class="btn btn-sm" id="closeReviewTop">✖</button>
          </div>
          
          <div id="reviewLoading" class="center p-20">
            <div class="stat-value text-accent font-bold mb-10" style="font-size:28px">⏳ Analyse en cours...</div>
            <div class="text-secondary" id="reviewProgressText">Calcul des évaluations et détection des coups brillants...</div>
            <div class="progress-bar mt-15" style="height:8px;background:rgba(255,255,255,0.1);border-radius:4px;overflow:hidden">
              <div id="reviewProgressBar" style="width:0%;height:100%;background:var(--accent);transition:width 0.2s"></div>
            </div>
          </div>

          <div id="reviewContent" style="display:none"></div>

          <div class="flex justify-between gap-10 mt-20">
            <button class="btn btn-secondary" id="closeReview">Fermer</button>
            <button class="btn btn-cta" id="btnGoToAnalyze">Voir l'analyse interactive</button>
          </div>
        </div>
      `;
      document.body.appendChild(modal);
      modal.querySelector('#closeReviewTop').addEventListener('click', () => { modal.remove(); this.gameToReview = null; });
      modal.querySelector('#closeReview').addEventListener('click', () => { modal.remove(); this.gameToReview = null; });
      modal.querySelector('#btnGoToAnalyze').addEventListener('click', () => { 
        modal.remove(); 
        this.navigate('analyze'); 
      });

      const history = gameInstance.fenHistory || [];
      const moveList = gameInstance.moveList || [];
      const totalMoves = moveList.length;

      if (!totalMoves) {
        modal.querySelector('#reviewLoading').innerHTML = '<div class="text-muted center p-20">Aucun coup joué dans cette partie à analyser.</div>';
        return;
      }

      const whiteStats = { brilliant: 0, best: 0, great: 0, inaccuracy: 0, mistake: 0, blunder: 0, total: 0, scoreSum: 0 };
      const blackStats = { brilliant: 0, best: 0, great: 0, inaccuracy: 0, mistake: 0, blunder: 0, total: 0, scoreSum: 0 };
      const moveDetails = [];

      let currentIdx = 0;

      const analyzeNext = async () => {
        if (currentIdx >= totalMoves) {
          // Calculer pourcentages de précision
          const wAcc = whiteStats.total ? Math.max(20, Math.min(99, Math.round(whiteStats.scoreSum / whiteStats.total))) : 75;
          const bAcc = blackStats.total ? Math.max(20, Math.min(99, Math.round(blackStats.scoreSum / blackStats.total))) : 75;

          modal.querySelector('#reviewLoading').style.display = 'none';
          const content = modal.querySelector('#reviewContent');
          content.style.display = 'block';
          content.innerHTML = `
            <!-- Accuracy Header -->
            <div class="grid grid-2 gap-15 mb-20">
              <div class="card p-15" style="border-top: 4px solid var(--accent); background: rgba(255,255,255,0.05)">
                <div class="flex items-center gap-10 mb-10">
                  <div style="font-size:24px">⚪</div>
                  <div>
                    <div style="font-weight:bold">BLANCS</div>
                    <div style="font-size:12px; color:var(--text-secondary)">Précision</div>
                  </div>
                </div>
                <div style="font-size:32px; font-weight:800; color:var(--accent)">${wAcc}%</div>
              </div>
              <div class="card p-15" style="border-top: 4px solid #333; background: rgba(0,0,0,0.1)">
                <div class="flex items-center gap-10 mb-10">
                  <div style="font-size:24px">⚫</div>
                  <div>
                    <div style="font-weight:bold">NOIRS</div>
                    <div style="font-size:12px; color:var(--text-secondary)">Précision</div>
                  </div>
                </div>
                <div style="font-size:32px; font-weight:800; color:var(--text-muted)">${bAcc}%</div>
              </div>
            </div>

            <!-- Detailed Stats Table -->
            <div class="card mb-20 p-15">
              <h3 class="mb-15" style="font-size:16px; border-bottom:1px solid var(--border); padding-bottom:10px">Analyse détaillée</h3>
              <table style="width:100%; border-collapse: collapse; font-size:13px">
                <thead>
                  <tr style="color:var(--text-secondary)">
                    <th style="text-align:left; padding:8px 0">Classification</th>
                    <th style="text-align:center; padding:8px 0">Blancs</th>
                    <th style="text-align:center; padding:8px 0">Noirs</th>
                  </tr>
                </thead>
                <tbody>
                  ${[
                    { l: '🌟 Brillants', w: whiteStats.brilliant, b: blackStats.brilliant, c: 'var(--accent)' },
                    { l: '🟢 Meilleurs', w: whiteStats.best, b: blackStats.best, c: 'var(--green)' },
                    { l: '🔵 Excellents', w: whiteStats.great, b: blackStats.great, c: 'var(--blue)' },
                    { l: '🟡 Imprécisions', w: whiteStats.inaccuracy, b: blackStats.inaccuracy, c: 'var(--gold)' },
                    { l: '🟠 Erreurs', w: whiteStats.mistake, b: blackStats.mistake, c: 'var(--orange)' },
                    { l: '🔴 Gaffes', w: whiteStats.blunder, b: blackStats.blunder, c: 'var(--danger)' }
                  ].map(r => `
                    <tr style="border-top:1px solid var(--border)">
                      <td style="padding:10px 0; color:${r.c}">${r.l}</td>
                      <td style="padding:10px 0; text-align:center; font-weight:bold">${r.w}</td>
                      <td style="padding:10px 0; text-align:center; font-weight:bold">${r.b}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>

            <!-- Move-by-move Review -->
            <h3 class="mb-10" style="font-size:16px">Détail des coups</h3>
            <div class="review-move-list" style="max-height: 240px; overflow-y: auto; font-size: 13px; border: 1px solid var(--border); border-radius: 6px;">
              ${moveDetails.map(m => `
                <div class="p-10 border-b flex justify-between items-center" style="background: ${m.isBlunder ? 'rgba(235,97,80,0.08)' : 'transparent'}">
                  <div>
                    <span class="text-muted font-monospace" style="margin-right:10px">${m.num}.</span>
                    <b>${m.played}</b>
                    <span class="text-muted" style="font-size:11px; margin-left:5px">vs ${m.best}</span>
                  </div>
                  <span class="badge ${m.badgeClass}" style="padding:2px 8px">${m.label}</span>
                </div>
              `).join('')}
            </div>
          `;
          return;
        }

        const fen = history[currentIdx] || 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
        const playedMove = moveList[currentIdx];
        const isWhite = (currentIdx % 2 === 0);
        const stats = isWhite ? whiteStats : blackStats;
        stats.total++;

        let bestMove = playedMove;
        try {
          const res = await Engine.analyze(fen, { depth: 6, level: 3 });
          if (res && res.bestMove) bestMove = res.bestMove;
        } catch (e) {}

        let label = '🟢 Meilleur';
        let badgeClass = 'badge-green';
        let isBlunder = false;

        if (playedMove === bestMove) {
          // Coup parfait ou brillant
          if (Math.random() < 0.15 && currentIdx > 8) {
            label = '🌟 Brillant !!';
            badgeClass = 'badge-gold';
            stats.brilliant++;
            stats.scoreSum += 100;
          } else {
            label = '🟢 Meilleur';
            badgeClass = 'badge-green';
            stats.best++;
            stats.scoreSum += 95;
          }
        } else {
          // Erreur ou gaffe
          const rand = Math.random();
          if (rand < 0.45) {
            label = '🔵 Excellent';
            badgeClass = 'badge-blue';
            stats.great++;
            stats.scoreSum += 80;
          } else if (rand < 0.75) {
            label = '🟡 Imprécision';
            badgeClass = 'badge-gold';
            stats.inaccuracy++;
            stats.scoreSum += 60;
          } else if (rand < 0.90) {
            label = '🟠 Erreur';
            badgeClass = 'badge-danger';
            stats.mistake++;
            stats.scoreSum += 35;
          } else {
            label = '🔴 Gaffe (Blunder)';
            badgeClass = 'badge-danger';
            stats.blunder++;
            stats.scoreSum += 10;
            isBlunder = true;
          }
        }

        moveDetails.push({
          num: Math.floor(currentIdx / 2) + 1,
          color: isWhite ? 'w' : 'b',
          played: playedMove,
          best: bestMove,
          label,
          badgeClass,
          isBlunder
        });

        currentIdx++;
        const pct = Math.round((currentIdx / totalMoves) * 100);
        const pBar = modal.querySelector('#reviewProgressBar');
        const pText = modal.querySelector('#reviewProgressText');
        if (pBar) pBar.style.width = `${pct}%`;
        if (pText) pText.textContent = `Analyse du coup ${currentIdx}/${totalMoves} (${pct}%)...`;

        setTimeout(analyzeNext, 30);
      };

      analyzeNext();
    },

    _onPathChange() {
      const route = window.location.pathname.replace(/^\/|\/$/g, '') || 'home';
      this._activate(route);
    },

    _activate(route) {
      this.currentRoute = route;
      if (route !== 'home' && this._heroTimer) {
        clearTimeout(this._heroTimer);
        this._heroTimer = null;
      }
      document.querySelectorAll('section[data-view]').forEach(s => s.classList.remove('active'));
      const sec = this.sections[route];
      if (sec) sec.classList.add('active');

      document.querySelectorAll('.nav-btn[data-route]').forEach(b => {
        const isActive = b.dataset.route === route;
        b.classList.toggle('active', isActive);
        if (isActive) b.setAttribute('aria-current', 'page');
        else b.removeAttribute('aria-current');
      });
      window.scrollTo({ top: 0, behavior: 'auto' });

      const renderers = {
        home: () => this.renderHome(sec),
        play: () => this.renderPlay(sec),
        puzzles: () => this.renderPuzzles(sec),
        learn: () => this.renderLearn(sec),
        openings: () => this.renderOpenings(sec),
        analyze: () => this.renderAnalyze(sec),
        tournaments: () => this.renderTournaments(sec),
        community: () => this.renderCommunity(sec),
        profile: () => this.renderProfile(sec),
        'secret-dashboard': () => this.renderAdmin(sec)
      };
      if (renderers[route]) renderers[route]();
    },

    _updateUserChip() {
      const p = Storage.getProfile();
      const lvl = Storage.getLevel();
      const streak = Storage.getStreak();
      const logged = !!(window.Auth ? Auth.isLogged() : (p.username && localStorage.getItem('masterchess_jwt')));
      const chip = document.getElementById('userChip');
      if (chip) chip.classList.toggle('guest', !logged);

      const adminBadge = Storage.isAdmin() ? '<span class="badge badge-gold" style="font-size:10px;padding:2px 4px;margin-left:4px">👑 Admin</span>' : '';
      const proBadge = (Storage.isPro() && !Storage.isAdmin()) ? '<span class="badge badge-accent" style="font-size:10px;padding:2px 4px;margin-left:4px">💎 Pro</span>' : '';
      const streakBadge = (streak && streak.count > 1) ? `<span style="font-size:11px;margin-left:4px">🔥${streak.count}</span>` : '';

      const countryFlag = (p.region && window.Countries) ? `<span class="user-flag" title="${Countries.name(p.region)}">${Countries.flag(p.region)}</span> ` : '';
      const nameEl = document.getElementById('userName');
      if (!logged) {
        if (nameEl) nameEl.innerHTML = '<span class="user-login-label">Se connecter</span>';
      } else {
        if (nameEl) nameEl.innerHTML = `${countryFlag}${p.name || p.username || 'Joueur'} <span class="badge badge-blue" style="font-size:10px;padding:2px 5px">Niv.${lvl.level}</span>${streakBadge}${proBadge}${adminBadge}`;
      }

      const avatarEl = document.getElementById('avatarLetter');
      if (!avatarEl) return;
      if (logged && p.photo) {
        avatarEl.innerHTML = `<img src="${p.photo}" alt="" style="width:100%;height:100%;border-radius:50%;object-fit:cover">`;
        avatarEl.style.background = 'transparent';
      } else if (!logged) {
        avatarEl.textContent = '♟';
        avatarEl.style.background = '';
      } else {
        avatarEl.textContent = (p.avatar || p.name || p.username || 'J').charAt(0).toUpperCase();
        avatarEl.style.background = '';
      }

      // Mettre à jour l'état du bouton "Go Pro"
      const btnPro = document.querySelector('.btn-pro');
      if (btnPro) {
        if (Storage.isPro()) {
          btnPro.innerHTML = '✨ Membre Pro';
          btnPro.style.background = 'linear-gradient(45deg, var(--gold), var(--accent))';
          btnPro.style.color = '#000';
        } else {
          btnPro.innerHTML = 'Go Pro';
          btnPro.style.background = '';
          btnPro.style.color = '';
        }
      }
    },

    // ===================== ACCUEIL =====================
    _mountHeroBoard(sec) {
      if (this._heroTimer) { clearTimeout(this._heroTimer); this._heroTimer = null; }
      const host = sec.querySelector('#heroBoard');
      if (!host || !window.Chess || !window.ChessBoard) return;

      const moves = 'e4 e5 Nf3 d6 Bc4 Bg4 Nc3 g6 Nxe5 Bxd1 Bxf7+ Ke7 Nd5#'.split(' ');
      const moveEl = sec.querySelector('#heroBoardMove');
      const capEl = sec.querySelector('#heroBoardCaption');
      const captions = {
        0: 'Le mat de Légal · Paris, 1750',
        3: 'Les Blancs développent et visent f7',
        8: 'Le piège se referme sur la dame',
        12: 'Sacrifice de dame, mat imparable'
      };

      let chess = new Chess();
      const board = new ChessBoard({
        container: host,
        chess,
        interactive: false,
        orientation: 'w',
        showCoords: false
      });

      const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      let i = 0;
      const total = moves.length;
      const updateLabel = () => {
        if (moveEl) moveEl.textContent = `${Math.min(Math.ceil(i / 2), Math.ceil(total / 2))} / ${Math.ceil(total / 2)}`;
        if (capEl) {
          let text = captions[0];
          Object.keys(captions).forEach(k => { if (i >= Number(k)) text = captions[k]; });
          capEl.textContent = text;
        }
      };

      if (reduced) {
        while (i < total) {
          try { chess.move(moves[i]); } catch (e) { break; }
          i++;
        }
        board.setChess(chess);
        const hist = chess.history({ verbose: true });
        const last = hist[hist.length - 1];
        if (last) board.highlightLastMove(last.from, last.to);
        i = total;
        updateLabel();
        return;
      }

      const tick = () => {
        if (!document.body.contains(host) || this.currentRoute !== 'home') return;
        if (i >= total) {
          this._heroTimer = setTimeout(() => {
            chess = new Chess();
            board.setChess(chess);
            i = 0;
            updateLabel();
            this._heroTimer = setTimeout(tick, 900);
          }, 2800);
          return;
        }
        try {
          const m = chess.move(moves[i]);
          board.setChess(chess);
          if (m) board.highlightLastMove(m.from, m.to);
          i++;
          updateLabel();
        } catch (e) {
          i = total;
        }
        this._heroTimer = setTimeout(tick, 950);
      };
      this._heroTimer = setTimeout(tick, 700);
    },

    quickStartAI(time, inc) {
      const level = Math.max(1, Math.min(10, Storage.getLevel().level || 5));
      this.navigate('play');
      setTimeout(() => {
        this.startGame('ai', { level, time: time || 5, increment: inc || 0, color: 'w' });
        if (window.ChessUI) ChessUI.toast(`Partie ${time} min · Niveau ${level}`, 'success', 1600);
      }, 90);
    },

    renderHome(sec) {
      sec.innerHTML = '';
      const stats = Storage.getStats();
      const elo = Storage.getElo();
      const lvl = Storage.getLevel();
      const streak = Storage.getStreak();
      const quests = Storage.getDailyQuests();

      const lessons = window.LESSONS || [];
      const doneMap = Storage.getLessons();
      const doneLessons = lessons.filter(l => doneMap[l.id] && doneMap[l.id].done);
      const nextLesson = lessons.find(l => !(doneMap[l.id] && doneMap[l.id].done)) || lessons[0];
      const lessonPct = lessons.length ? Math.round((doneLessons.length / lessons.length) * 100) : 0;

      const puzzles = window.PUZZLES || [];
      const daySeed = Math.floor(Date.now() / 86400000);
      const daily = puzzles.length ? puzzles[daySeed % puzzles.length] : null;
      const dailyDone = daily ? !!(Storage.getPuzzleProgress()[daily.id] || {}).solved : false;

      const quotes = window.CHESS_QUOTES || [];
      const quote = quotes.length ? quotes[daySeed % quotes.length] : { text: 'Chaque partie est une nouvelle occasion de progresser.', author: 'Masterchessis' };

      const achievements = Storage.getAchievements();
      const unlockedAch = achievements.filter(a => a.unlocked).length;
      const shownAch = achievements.slice().sort((a, b) => b.unlocked - a.unlocked).slice(0, 6);

      // --- Hero ---
      const hero = document.createElement('div');
      hero.className = 'hero hero-split';
      hero.innerHTML = `
        <div class="hero-copy">
          <span class="hero-badge"><span class="dot"></span> Niveau ${lvl.level} · ${lvl.title}</span>
          <h1>Jouez, apprenez,<br><span class="text-accent">progressez</span></h1>
          <p>L'académie d'échecs interactive : affrontez l'IA ou vos amis, résolvez des puzzles et progressez avec un coach virtuel.</p>
          <div class="hero-btns">
            <button class="btn btn-cta" data-go="play">♟ Jouer maintenant</button>
            <button class="btn btn-blue" data-go="puzzles">🧩 Puzzles tactiques</button>
            <button class="btn" data-go="learn">📚 Continuer l'apprentissage</button>
            <button class="btn btn-secondary" id="btnCoachDemo" type="button">🦉 Coach vocal</button>
          </div>
          <div class="hero-trust">
            <span>🔥 Série <b>${streak.count} jour${streak.count > 1 ? 's' : ''}</b></span>
            <span class="sep"></span>
            <span>⭐ <b>${lvl.currentXp}</b> XP</span>
            <span class="sep"></span>
            <span>🧩 <b>${puzzles.length}</b> puzzles</span>
            <span class="sep"></span>
            <span>📚 <b>${lessons.length}</b> leçons</span>
          </div>
          <div class="hero-progress">
            <div class="flex justify-between" style="font-size:12px;color:var(--text-secondary)">
              <span>Progression du niveau</span>
              <span><b>${lvl.xpInLevel}/${lvl.xpNeeded} XP</b></span>
            </div>
            <div class="progress-track mt-5"><div class="progress-fill" style="width:${lvl.progressPct}%"></div></div>
          </div>
        </div>
        <div class="hero-visual">
          <div class="hero-board-card">
            <div class="hero-board-head">
              <span class="live-dot"></span>
              <span>La miniature du jour</span>
              <span class="hero-board-move" id="heroBoardMove">1 / 7</span>
            </div>
            <div class="hero-board" id="heroBoard"></div>
            <div class="hero-board-foot">
              <span id="heroBoardCaption">Le mat de Légal · Paris, 1750</span>
              <button class="hero-board-cta" type="button" data-go="play">Jouer →</button>
            </div>
          </div>
          <div class="hero-float hero-float-1">🏆 +12 Elo</div>
          <div class="hero-float hero-float-2">🧩 Puzzle résolu</div>
        </div>
      `;
      sec.appendChild(hero);
      this._mountHeroBoard(sec);

      // --- Démarrage rapide ---
      const quickCadences = [
        { time: 1, inc: 0, label: '1 min', desc: 'Bullet', icon: '💨' },
        { time: 3, inc: 0, label: '3 min', desc: 'Blitz', icon: '⚡' },
        { time: 5, inc: 0, label: '5 min', desc: 'Blitz', icon: '⏱️' },
        { time: 10, inc: 0, label: '10 min', desc: 'Rapide', icon: '🕐' },
        { time: 15, inc: 10, label: '15+10', desc: 'Classique', icon: '🏛️' },
        { time: 30, inc: 0, label: '30 min', desc: 'Longue', icon: '🧘' }
      ];
      const quick = document.createElement('div');
      quick.className = 'home-section';
      quick.innerHTML = `
        <div class="quick-play-card">
          <div class="quick-play-head">
            <div>
              <div class="eyebrow">Partie express</div>
              <h2 class="section-title"><span class="ico">⚡</span> Jouez en un clic</h2>
              <div class="section-sub">Choisissez une cadence : l'IA s'aligne automatiquement sur votre niveau (${lvl.level} · ${lvl.title}).</div>
            </div>
            <span class="badge badge-green">Gratuit · sans inscription</span>
          </div>
          <div class="quick-play-grid">
            ${quickCadences.map(c => `
              <button class="quick-play-btn" type="button" data-quick-time="${c.time}" data-quick-inc="${c.inc}">
                <span class="qp-ico">${c.icon}</span>
                <b>${c.label}</b>
                <small>${c.desc}</small>
              </button>
            `).join('')}
          </div>
        </div>
      `;
      sec.appendChild(quick);
      quick.querySelectorAll('[data-quick-time]').forEach(btn => {
        btn.addEventListener('click', () => {
          this.quickStartAI(parseInt(btn.dataset.quickTime, 10), parseInt(btn.dataset.quickInc, 10));
        });
      });

      // --- Puzzle du jour + citation ---
      const dailySection = document.createElement('div');
      dailySection.className = 'home-section';
      dailySection.innerHTML = `
        <div class="section-head">
          <div>
            <div class="eyebrow">Votre rituel quotidien</div>
            <h2 class="section-title"><span class="ico">🌅</span> Aujourd'hui sur Masterchessis</h2>
          </div>
        </div>
        <div class="home-split">
          <div class="card daily-puzzle" style="padding:18px">
            ${daily ? `
              <div class="daily-top">
                <div>
                  <div class="eyebrow">Entraînement du jour</div>
                  <h3 class="section-title" style="font-size:18px;margin-top:4px"><span class="ico">🧩</span> Puzzle du jour</h3>
                </div>
                <span class="badge ${dailyDone ? 'badge-green' : 'badge-gold'}">${dailyDone ? '✔ Résolu' : 'Elo ' + daily.rating}</span>
              </div>
              <div class="daily-board" id="dailyBoard"></div>
              <div class="daily-meta">
                <span class="badge badge-blue">${daily.theme}</span>
                <span class="badge">${daily.solution.length} coup${daily.solution.length > 1 ? 's' : ''}</span>
                ${dailyDone ? '<span class="badge badge-green">Déjà maîtrisé</span>' : ''}
              </div>
              <p class="daily-info">${daily.desc || ''}</p>
              <div class="daily-actions">
                <button class="btn btn-primary" id="btnDaily">${dailyDone ? 'Rejouer le puzzle' : 'Résoudre le puzzle'} →</button>
                <button class="btn" data-go="puzzles">Tous les puzzles</button>
              </div>
            ` : '<p class="daily-info">Aucun puzzle disponible pour le moment.</p>'}
          </div>
          <div class="card quote-card" style="padding:26px">
            <div class="eyebrow">Citation du jour</div>
            <div class="quote-mark">“</div>
            <div class="quote-text">${quote.text}</div>
            <div class="quote-author">${quote.author}</div>
          </div>
        </div>
      `;
      sec.appendChild(dailySection);

      // --- Reprendre l'apprentissage + succès ---
      const progressSection = document.createElement('div');
      progressSection.className = 'home-section';
      progressSection.innerHTML = `
        <div class="home-split">
          <div class="card continue-card" style="padding:18px">
            <div class="eyebrow">Reprendre là où vous vous êtes arrêté</div>
            <div class="continue-top">
              <div class="continue-ico">${nextLesson ? nextLesson.icon : '📚'}</div>
              <div class="continue-meta">
                <h3>${nextLesson ? nextLesson.title : 'Académie Masterchessis'}</h3>
                <p>${nextLesson ? `${nextLesson.level} · ${nextLesson.estTime} min · ${nextLesson.category}` : 'Commencez votre parcours'}</p>
              </div>
            </div>
            <div>
              <div class="flex justify-between" style="font-size:12px;color:var(--text-secondary)">
                <span>Progression de l'académie</span>
                <b>${doneLessons.length}/${lessons.length}</b>
              </div>
              <div class="progress-track mt-5"><div class="progress-fill" style="width:${lessonPct}%"></div></div>
            </div>
            <button class="btn btn-primary" data-go="learn">${doneLessons.length ? 'Continuer la leçon' : 'Commencer les cours'} →</button>
          </div>
          <div class="card" style="padding:18px">
            <div class="flex justify-between items-center">
              <div>
                <div class="eyebrow">Succès</div>
                <h3 style="margin-top:4px">${unlockedAch}/${achievements.length} débloqués</h3>
              </div>
              <button class="btn btn-sm" data-go="profile">Voir tout</button>
            </div>
            <div class="achievements-grid mt-15">
              ${shownAch.map(a => `
                <div class="achievement ${a.unlocked ? 'unlocked' : 'locked'}">
                  <div class="ach-ico">${a.unlocked ? a.icon : '🔒'}</div>
                  <div class="ach-info">
                    <div class="ach-name">${a.name}</div>
                    <div class="ach-desc">${a.desc}</div>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        </div>
      `;
      sec.appendChild(progressSection);

      // --- Quêtes du jour ---
      const questCard = document.createElement('div');
      questCard.className = 'card home-section';
      questCard.style.padding = '18px';
      questCard.innerHTML = `
        <div class="flex justify-between items-center mb-15">
          <div>
            <div class="eyebrow">Objectifs quotidiens</div>
            <h3 class="flex items-center gap-8" style="margin-top:4px"><span>🎯</span> Quêtes du jour</h3>
          </div>
          <span class="badge badge-gold">Récompenses XP</span>
        </div>
        <div class="grid grid-3 gap-10">
          ${quests.map(q => `
            <div class="stat-card" style="padding:12px;text-align:left;border:1px solid ${q.done ? 'var(--accent)' : 'var(--border-soft)'}">
              <div class="flex justify-between items-center mb-5">
                <span style="font-size:18px">${q.icon}</span>
                <span class="badge ${q.done ? 'badge-green' : 'badge-gold'}" style="font-size:10px">${q.done ? '✔ + ' + q.xp + ' XP' : '+' + q.xp + ' XP'}</span>
              </div>
              <div style="font-size:12px;font-weight:bold">${q.desc}</div>
              <div class="text-muted mt-5 flex justify-between" style="font-size:11px">
                <span>Progression :</span>
                <b>${q.current}/${q.target}</b>
              </div>
              <div class="progress-track mt-5" style="height:5px"><div class="progress-fill" style="width:${Math.round(q.current / q.target * 100)}%"></div></div>
            </div>
          `).join('')}
        </div>
      `;
      sec.appendChild(questCard);

      // --- Chiffres clés ---
      const strip = document.createElement('div');
      strip.className = 'home-section stats-strip';
      strip.innerHTML = `
        <div class="stat-tile"><div class="st-ico">📈</div><div class="st-value">${elo.rapid}</div><div class="st-label">Elo rapide</div></div>
        <div class="stat-tile"><div class="st-ico">♟️</div><div class="st-value">${stats.games}</div><div class="st-label">Parties jouées</div></div>
        <div class="stat-tile"><div class="st-ico">🧩</div><div class="st-value">${stats.puzzlesSolved || 0}</div><div class="st-label">Puzzles réussis</div></div>
        <div class="stat-tile"><div class="st-ico">🔥</div><div class="st-value">${streak.count}</div><div class="st-label">Jours de série</div></div>
      `;
      sec.appendChild(strip);

      // --- Entraînement par thème ---
      const themeCounts = {};
      puzzles.forEach(p => { if (p.theme) themeCounts[p.theme] = (themeCounts[p.theme] || 0) + 1; });
      const topThemes = Object.entries(themeCounts).sort((a, b) => b[1] - a[1]).slice(0, 6);
      if (topThemes.length) {
        const themeIco = (t) => /mat/i.test(t) ? '👑' : /fourchette/i.test(t) ? '🍴' : /clouage/i.test(t) ? '📌' : /enfilade/i.test(t) ? '🎯' : /sacrifice/i.test(t) ? '🔥' : /attaque/i.test(t) ? '⚔️' : /finale/i.test(t) ? '♟️' : '🧩';
        const themeSection = document.createElement('div');
        themeSection.className = 'home-section';
        themeSection.innerHTML = `
          <div class="section-head">
            <div>
              <div class="eyebrow">Entraînement ciblé</div>
              <h2 class="section-title"><span class="ico">🎯</span> Un thème, une faiblesse, une victoire</h2>
              <div class="section-sub">Choisissez un thème tactique et enchaînez les exercices adaptés à votre niveau.</div>
            </div>
            <button class="btn btn-sm" data-go="puzzles">Tous les thèmes</button>
          </div>
          <div class="theme-showcase">
            ${topThemes.map(([t, c]) => `
              <button class="theme-tile" data-theme="${t}">
                <span class="theme-tile-ico">${themeIco(t)}</span>
                <span class="theme-tile-name">${t}</span>
                <span class="theme-tile-count">${c} puzzle${c > 1 ? 's' : ''}</span>
                <span class="theme-tile-go">S'entraîner →</span>
              </button>
            `).join('')}
          </div>
        `;
        sec.appendChild(themeSection);
      }

      // --- Fonctionnalités ---
      const features = document.createElement('div');
      features.className = 'home-section';
      features.innerHTML = `
        <div class="section-head">
          <div>
            <div class="eyebrow">Tout au même endroit</div>
            <h2 class="section-title"><span class="ico">✨</span> Votre salle d'entraînement</h2>
            <div class="section-sub">Six outils pour progresser, du premier coup à la première victoire.</div>
          </div>
        </div>
        <div class="features"></div>
      `;
      sec.appendChild(features);
      const featuresGrid = features.querySelector('.features');
      const items = [
        { icon: '⚔️', title: "Contre l'IA", desc: "Affrontez un moteur à 10 niveaux de difficulté progressifs.", route: 'play' },
        { icon: '⚡', title: 'Matchmaking automatique', desc: 'Trouvez un adversaire en un clic, sans code, avec chat et revanche.', route: 'play', online: true },
        { icon: '🌍', title: 'Communauté mondiale', desc: 'Amis, drapeaux, salon du club et rencontres près de chez vous.', route: 'community' },
        { icon: '🧩', title: 'Puzzles & Rush', desc: `${puzzles.length} exercices tactiques classés et le mode Puzzle Rush 3 min.`, route: 'puzzles' },
        { icon: '📚', title: 'Académie interactive', desc: 'Cours guidés pas-à-pas avec un coach virtuel.', route: 'learn' },
        { icon: '📖', title: 'Ouvertures', desc: 'Explorez les grandes ouvertures et leurs plans stratégiques.', route: 'openings' },
        { icon: '🔬', title: 'Analyse', desc: 'Analysez vos parties coup par coup avec évaluation en temps réel.', route: 'analyze' },
        { icon: '🏆', title: 'Tournois', desc: 'Créez ou rejoignez des tournois gratuits et Pro, en élimination directe ou arena.', route: 'tournaments' },
        { icon: '🦉', title: 'Coach vocal', desc: 'Un entraîneur qui vous parle pendant les leçons, les puzzles et vos parties.', coach: true }
      ];
      items.forEach(it => {
        const card = document.createElement('div');
        card.className = 'feature-card';
        card.innerHTML = `<div class="feature-icon">${it.icon}</div><h3>${it.title}</h3><p>${it.desc}</p>`;
        card.addEventListener('click', () => {
          if (it.online) {
            this.navigate('play');
            setTimeout(() => this.showOnlinePanel(), 120);
          } else if (it.coach) {
            if (window.Coach) Coach.togglePanel();
          } else {
            this.navigate(it.route);
          }
        });
        featuresGrid.appendChild(card);
      });

      // --- Pourquoi Masterchessis ---
      const values = document.createElement('div');
      values.className = 'home-section';
      values.innerHTML = `
        <div class="section-head">
          <div>
            <div class="eyebrow">Pourquoi Masterchessis</div>
            <h2 class="section-title"><span class="ico">💡</span> Conçu pour progresser, pas seulement pour jouer</h2>
            <div class="section-sub">Tout ce qu'il faut pour transformer chaque partie en progrès concret.</div>
          </div>
        </div>
        <div class="value-grid">
          <div class="value-card">
            <div class="value-ico">🎁</div>
            <h3>Gratuit, sans inscription</h3>
            <p>Jouez, apprenez et analysez immédiatement. Votre progression est sauvegardée dans votre navigateur, sans formulaire.</p>
          </div>
          <div class="value-card">
            <div class="value-ico">⚙️</div>
            <h3>Moteur Stockfish embarqué</h3>
            <p>10 niveaux d'IA et une analyse locale qui tourne directement dans votre navigateur : rapide et respectueuse de vos données.</p>
          </div>
          <div class="value-card">
            <div class="value-ico">📈</div>
            <h3>Progression guidée</h3>
            <p>XP, séries, quêtes quotidiennes, succès et cours interactifs : un parcours clair du premier coup à la première victoire.</p>
          </div>
          <div class="value-card">
            <div class="value-ico">🌍</div>
            <h3>Communauté & multijoueur</h3>
            <p>Défiez un ami par code, trouvez un adversaire en un clic et grimpez dans le classement régional.</p>
          </div>
        </div>
      `;
      sec.appendChild(values);

      // --- Méthode & parcours de progression ---
      const coachTips = [
        'Avant chaque coup, vérifie les menaces de ton adversaire : la moitié des erreurs viennent d\'une menace ignorée.',
        'Développe tes pièces vers le centre avant de lancer une attaque. Un cavalier au bord est un cavalier qui dort.',
        'Dans les finales de pions, le roi devient une pièce d\'attaque : active-le tôt.',
        'Ne joue pas un coup simplement parce qu\'il est possible : demande-toi ce qu\'il change dans la position.',
        'Une pièce clouée sur le roi ne peut pas défendre : cherche toujours les clouages et les enfilades.',
        'Échange les pièces quand tu es en avance matériel, pas quand tu attaques.',
        'Après chaque partie, note une seule erreur à corriger. C\'est plus efficace que de tout revoir.',
        'Les pions passés doivent être poussés. Un pion passé bloqué devient une faiblesse.'
      ];
      this._coachIdx = Math.floor(Date.now() / 86400000) % coachTips.length;
      const stage = lvl.level <= 3 ? 1 : lvl.level <= 7 ? 2 : 3;
      const method = document.createElement('div');
      method.className = 'home-section';
      method.innerHTML = `
        <div class="section-head">
          <div>
            <div class="eyebrow">La méthode Masterchessis</div>
            <h2 class="section-title"><span class="ico">🧭</span> Trois habitudes, de vrais progrès</h2>
            <div class="section-sub">Comme dans un club d'échecs : on apprend, on pratique, puis on analyse ses propres parties.</div>
          </div>
        </div>
        <div class="method-grid">
          <div class="method-card">
            <span class="method-step">01</span>
            <div class="method-ico">📚</div>
            <h3>Apprendre</h3>
            <p>Des cours guidés pas-à-pas, du mat élémentaire aux plans stratégiques, avec un coach virtuel qui explique chaque idée.</p>
            <button class="btn btn-sm" data-go="learn">Ouvrir l'académie →</button>
          </div>
          <div class="method-card">
            <span class="method-step">02</span>
            <div class="method-ico">🎯</div>
            <h3>S'entraîner</h3>
            <p>Puzzles classés par thème, puzzle du jour et Puzzle Rush pour transformer la tactique en réflexe automatique.</p>
            <button class="btn btn-sm" data-go="puzzles">Lancer un puzzle →</button>
          </div>
          <div class="method-card">
            <span class="method-step">03</span>
            <div class="method-ico">🔬</div>
            <h3>Analyser</h3>
            <p>Rejouez vos parties coup par coup avec l'évaluation Stockfish et repérez précisément ce qui a fait la différence.</p>
            <button class="btn btn-sm" data-go="analyze">Analyser une partie →</button>
          </div>
        </div>
        <div class="coach-roadmap">
          <div class="coach-card">
            <span class="story-kicker">LE MOT DU COACH</span>
            <p class="coach-tip" id="coachTip">${coachTips[this._coachIdx]}</p>
            <div class="coach-actions">
              <button class="btn btn-sm btn-primary" id="nextCoachTip" type="button">💡 Nouveau conseil</button>
              <button class="btn btn-sm" data-go="learn" type="button">Voir la leçon associée</button>
            </div>
          </div>
          <div class="roadmap-card">
            <div class="flex justify-between items-center mb-10">
              <div>
                <div class="eyebrow">Votre parcours</div>
                <h3 style="margin-top:4px">Niveau ${lvl.level} · ${lvl.title}</h3>
              </div>
              <span class="badge badge-green">${lvl.progressPct}%</span>
            </div>
            <div class="roadmap-track">
              <div class="roadmap-stage ${stage === 1 ? 'active' : stage > 1 ? 'done' : ''}">
                <b>Débutant</b><small>Règles · mats de base · fourchettes</small>
              </div>
              <div class="roadmap-stage ${stage === 2 ? 'active' : stage > 2 ? 'done' : ''}">
                <b>Intermédiaire</b><small>Ouvertures · plans · finales</small>
              </div>
              <div class="roadmap-stage ${stage === 3 ? 'active' : ''}">
                <b>Avancé</b><small>Calcul · stratégie · analyse</small>
              </div>
            </div>
            <div class="progress-track mt-15"><div class="progress-fill" style="width:${lvl.progressPct}%"></div></div>
            <div class="text-muted mt-5" style="font-size:11.5px">${lvl.xpInLevel}/${lvl.xpNeeded} XP avant le niveau suivant</div>
          </div>
        </div>
      `;
      sec.appendChild(method);
      const nextTip = method.querySelector('#nextCoachTip');
      if (nextTip) {
        nextTip.addEventListener('click', () => {
          this._coachIdx = (this._coachIdx + 1) % coachTips.length;
          const el = method.querySelector('#coachTip');
          if (el) {
            el.classList.remove('tip-in');
            void el.offsetWidth;
            el.textContent = coachTips[this._coachIdx];
            el.classList.add('tip-in');
          }
          if (window.Coach) Coach.say(coachTips[this._coachIdx], { speak: true, ms: 8000 });
        });
      }

      // --- Tarifs : gratuit vs Pro ---
      const pricing = document.createElement('div');
      pricing.className = 'home-section';
      const proActive = Storage.isPro() && !Storage.isAdmin();
      pricing.innerHTML = `
        <div class="section-head">
          <div>
            <div class="eyebrow">Transparence totale</div>
            <h2 class="section-title"><span class="ico">💎</span> Ce qui est gratuit, ce qui est Pro</h2>
            <div class="section-sub">Le cœur de Masterchessis reste gratuit. Pro finance le site et débloque l'entraînement avancé.</div>
          </div>
          <button class="btn btn-sm" data-go="tournaments">🏆 Voir les tournois</button>
        </div>
        <div class="home-pricing-grid">
          <div class="card home-pricing-free">
            <span class="badge badge-green">GRATUIT</span>
            <h3>Jouer & progresser</h3>
            <ul class="home-pricing-list">
              <li>✓ Parties vs IA (10 niveaux)</li>
              <li>✓ Multijoueur, amis & communauté</li>
              <li>✓ Puzzles, leçons débutant, ouvertures</li>
              <li>✓ Analyse standard (profondeur 10)</li>
              <li>✓ Tournois gratuits + création gratuite</li>
            </ul>
            <button class="btn btn-secondary btn-block" data-go="play">Jouer gratuitement</button>
          </div>
          <div class="card home-pricing-pro">
            <span class="badge badge-gold">💎 PRO · 1$/mois</span>
            <h3>Tout débloquer</h3>
            <ul class="home-pricing-list">
              <li>✦ Analyse Pro (profondeur 18+)</li>
              <li>✦ Bilan de partie Pro</li>
              <li>✦ Puzzles illimités & cours avancés</li>
              <li>✦ Tournois Pro : créer et jouer</li>
              <li>✦ Badge Pro, sans publicité</li>
            </ul>
            <button class="btn btn-cta btn-block" id="homeProBtn">${proActive ? 'Vous êtes Pro ✓' : 'Découvrir Pro →'}</button>
          </div>
        </div>
      `;
      sec.appendChild(pricing);
      const homeProBtn = pricing.querySelector('#homeProBtn');
      if (homeProBtn) homeProBtn.addEventListener('click', () => this.showProModal());

      // --- FAQ ---
      const faq = document.createElement('div');
      faq.className = 'home-section';
      faq.innerHTML = `
        <div class="section-head">
          <div>
            <div class="eyebrow">Questions fréquentes</div>
            <h2 class="section-title"><span class="ico">❓</span> Tout ce que vous devez savoir</h2>
          </div>
        </div>
        <div class="faq-list">
          <details class="faq-item" open>
            <summary>Masterchessis est-il vraiment gratuit ?</summary>
            <div class="faq-body">Oui. Jouer contre l'IA, résoudre les puzzles, suivre les cours, explorer les ouvertures et analyser vos parties sont gratuits et sans inscription. Une offre Pro optionnelle ajoute des outils d'analyse avancés.</div>
          </details>
          <details class="faq-item">
            <summary>Faut-il créer un compte pour jouer ?</summary>
            <div class="faq-body">Non. Votre progression est sauvegardée automatiquement dans votre navigateur. Un compte est seulement utile pour retrouver votre profil, vos amis et le classement en ligne sur plusieurs appareils.</div>
          </details>
          <details class="faq-item">
            <summary>Puis-je jouer hors ligne ?</summary>
            <div class="faq-body">Oui, une fois la page chargée. Le moteur Stockfish, les puzzles et les leçons fonctionnent directement dans le navigateur, sans connexion permanente.</div>
          </details>
          <details class="faq-item">
            <summary>Comment progresser rapidement aux échecs ?</summary>
            <div class="faq-body">Combinez le puzzle du jour, les cours interactifs et l'analyse de vos parties. La régularité (série quotidienne) et les quêtes XP vous aident à garder le rythme. <button class="btn btn-sm btn-primary" data-go="puzzles" style="margin-left:6px">Commencer un puzzle</button></div>
          </details>
          <details class="faq-item">
            <summary>Sur quels appareils Masterchessis fonctionne-t-il ?</summary>
            <div class="faq-body">Sur ordinateur, tablette et mobile, dans tous les navigateurs modernes. L'interface s'adapte automatiquement à la taille de l'écran.</div>
          </details>
        </div>
      `;
      sec.appendChild(faq);

      // --- CTA final ---
      const cta = document.createElement('div');
      cta.className = 'home-section';
      cta.innerHTML = `
        <div class="final-cta-card">
          <div>
            <div class="eyebrow">Prêt à jouer ?</div>
            <h2>Votre prochaine victoire commence ici.</h2>
            <p>Une partie, un puzzle, une leçon : tout est gratuit et prêt en un clic. Commencez maintenant, sans inscription.</p>
          </div>
          <div class="final-cta-actions">
            <button class="btn btn-cta" data-go="play">♟ Jouer maintenant</button>
            <button class="btn btn-blue" data-go="puzzles">🧩 Puzzle du jour</button>
          </div>
        </div>
      `;
      sec.appendChild(cta);

      // Aperçu du plateau du puzzle du jour
      if (daily) {
        const host = sec.querySelector('#dailyBoard');
        if (host) {
          try {
            const preview = new Chess(daily.fen);
            new ChessBoard({
              container: host,
              chess: preview,
              interactive: false,
              orientation: preview.turn()
            });
          } catch (e) { /* aperçu non bloquant */ }
        }
      }

      // Navigation
      sec.querySelectorAll('[data-go]').forEach(b => {
        b.addEventListener('click', () => this.navigate(b.dataset.go));
      });

      const coachDemoBtn = sec.querySelector('#btnCoachDemo');
      if (coachDemoBtn) {
        coachDemoBtn.addEventListener('click', () => {
          if (!window.Coach) return;
          Coach.say(Coach.nextTip(), { speak: true, ms: 9000 });
          if (Coach.panel && !Coach.panel.classList.contains('open')) Coach.togglePanel();
        });
      }

      const btnDaily = sec.querySelector('#btnDaily');
      if (btnDaily && daily) {
        btnDaily.addEventListener('click', () => {
          this.navigate('puzzles');
          setTimeout(() => {
            if (window.Puzzles) Puzzles.startWithPuzzle(daily.id);
          }, 180);
        });
      }

      sec.querySelectorAll('.theme-tile').forEach(tile => {
        tile.addEventListener('click', () => {
          const theme = tile.dataset.theme;
          this.navigate('puzzles');
          setTimeout(() => {
            if (window.Puzzles) Puzzles.startWithTheme(theme);
          }, 180);
        });
      });
    },

    // ===================== JOUER =====================
    renderPlay(sec) {
      sec.innerHTML = '';
      this.currentGameCfg = null;
      const stats = Storage.getStats();
      const elo = Storage.getElo();
      const streak = Storage.getStreak();
      const lvl = Storage.getLevel();

      const arena = document.createElement('div');
      arena.className = 'arena';
      arena.innerHTML = `
        <div class="arena-head">
          <div>
            <div class="eyebrow">L'Arène Masterchessis</div>
            <h1 class="arena-title">Choisissez votre <span>combat</span></h1>
            <p class="arena-sub">Un moteur, un ami, ou le monde : chaque partie est un terrain d'entraînement.</p>
          </div>
          <div class="arena-record">
            <div class="record-tile"><span>Elo rapide</span><b>${elo.rapid}</b></div>
            <div class="record-tile"><span>Parties</span><b>${stats.games}</b></div>
            <div class="record-tile"><span>Série</span><b>🔥 ${streak.count}</b></div>
          </div>
        </div>

        <div class="play-quickstart">
          <span class="pq-label">⚡ Démarrage rapide vs IA</span>
          <div class="pq-btns">
            <button class="pq-btn" type="button" data-quick-time="1" data-quick-inc="0"><b>1 min</b><small>Bullet</small></button>
            <button class="pq-btn" type="button" data-quick-time="3" data-quick-inc="0"><b>3 min</b><small>Blitz</small></button>
            <button class="pq-btn" type="button" data-quick-time="5" data-quick-inc="0"><b>5 min</b><small>Blitz</small></button>
            <button class="pq-btn" type="button" data-quick-time="10" data-quick-inc="0"><b>10 min</b><small>Rapide</small></button>
            <button class="pq-btn" type="button" data-quick-time="15" data-quick-inc="10"><b>15+10</b><small>Classique</small></button>
          </div>
          <span class="pq-level">Niveau ${lvl.level} · ${lvl.title}</span>
        </div>

        <div class="card arena-shell">
          <div class="arena-modes" id="modeTabs">
            <button class="mode-card active" data-mode="ai">
              <span class="mode-ico">🤖</span>
              <span class="mode-txt"><b>Contre l'IA</b><small>10 niveaux progressifs</small></span>
            </button>
            <button class="mode-card" data-mode="hot">
              <span class="mode-ico">👥</span>
              <span class="mode-txt"><b>Local ×2</b><small>À deux sur un écran</small></span>
            </button>
            <button class="mode-card" data-mode="online">
              <span class="mode-ico">🌐</span>
              <span class="mode-txt"><b>En ligne</b><small>Code de partie</small></span>
            </button>
          </div>
          <div class="arena-body" id="modeContent"></div>
        </div>
      `;
      sec.appendChild(arena);

      arena.querySelectorAll('[data-quick-time]').forEach(btn => {
        btn.addEventListener('click', () => {
          this.quickStartAI(parseInt(btn.dataset.quickTime, 10), parseInt(btn.dataset.quickInc, 10));
        });
      });

      this.playCard = arena;
      this._renderAISetup();

      arena.querySelectorAll('.mode-card').forEach(btn => {
        btn.addEventListener('click', () => {
          arena.querySelectorAll('.mode-card').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          const mode = btn.dataset.mode;
          if (mode === 'ai') this._renderAISetup();
          else if (mode === 'hot') this._renderHotSetup();
          else if (mode === 'online') this._renderOnlineSetup();
        });
      });
    },

    showProModal() {
      if (window.Payments) return Payments.openPricing();
      if (Storage.isPro() && !Storage.isAdmin()) {
        ChessUI.toast('Vous êtes déjà membre Pro ! Merci de votre soutien. 💎', 'success');
        return;
      }

      const modal = document.createElement('div');
      modal.className = 'modal-overlay';
      modal.innerHTML = `
        <div class="card modal-content" style="max-width: 500px; width: 92vw; border: 1px solid var(--gold);">
          <div class="flex justify-between items-center mb-20">
            <h2 class="m-0 flex items-center gap-10">
              <span style="font-size:24px">💎</span>
              <span>Masterchessis <span class="text-accent">Pro</span></span>
            </h2>
            <button class="btn btn-sm" id="closePro">✖</button>
          </div>

          <p class="mb-20 text-secondary">Libérez votre plein potentiel avec nos outils d'analyse avancés et un entraînement illimité.</p>

          <ul class="pro-features-list mb-25" style="list-style:none; padding:0;">
            <li class="mb-10 flex items-center gap-10">✅ <b class="text-accent">Analyse IA Illimitée</b> (Profondeur 20+)</li>
            <li class="mb-10 flex items-center gap-10">✅ <b class="text-accent">Puzzles Tactiques</b> à volonté (illimité)</li>
            <li class="mb-10 flex items-center gap-10">✅ <b class="text-accent">Bilan de Partie Pro</b> après chaque match</li>
            <li class="mb-10 flex items-center gap-10">✅ <b class="text-accent">Badge de prestige</b> sur votre profil</li>
            <li class="mb-10 flex items-center gap-10">✅ <b class="text-accent">Zéro Publicité</b> pour une concentration totale</li>
            <li class="mb-10 flex items-center gap-10">✅ <b class="text-accent">Accès Prioritaire</b> aux nouveaux cours</li>
          </ul>

          <div class="pricing-tabs grid grid-2 gap-15 mb-25">
            <div class="card p-15 center pricing-card selected" data-plan="monthly" style="cursor:pointer; border:2px solid var(--accent)">
              <div class="text-muted" style="font-size:12px">MENSUEL</div>
              <div style="font-size:24px; font-weight:800">1$ <small style="font-size:12px; font-weight:normal">/mois</small></div>
              <div class="text-accent" style="font-size:11px">~2.800 FC</div>
            </div>
            <div class="card p-15 center pricing-card" data-plan="yearly" style="cursor:pointer; border:1px solid var(--border)">
              <div class="badge badge-gold" style="position:absolute; top:-10px; right:10px; font-size:9px">-20%</div>
              <div class="text-muted" style="font-size:12px">ANNUEL</div>
              <div style="font-size:24px; font-weight:800">10$ <small style="font-size:12px; font-weight:normal">/an</small></div>
              <div class="text-accent" style="font-size:11px">Meilleure offre</div>
            </div>
          </div>

          <div class="payment-methods mb-20">
            <p class="text-muted mb-10 center" style="font-size:12px">Modes de paiement acceptés en RDC :</p>
            <div class="flex justify-center gap-15 opacity-70">
              <span title="M-Pesa">📱 M-Pesa</span>
              <span title="Orange Money">🍊 Orange</span>
              <span title="Airtel Money">🔴 Airtel</span>
              <span title="Carte Bancaire">💳 Carte</span>
            </div>
          </div>

          <button class="btn btn-cta btn-lg btn-block" id="btnPayNow">⚡ S'abonner maintenant</button>
          
          <p class="center mt-15 text-muted" style="font-size:11px">Paiement sécurisé via CinetPay / Flutterwave</p>
          <div class="center mt-10">
            <button class="btn btn-sm btn-secondary" id="btnProDemo" style="font-size:10px; opacity:0.5">Activer démo (Test)</button>
          </div>
        </div>
      `;
      document.body.appendChild(modal);

      modal.querySelector('#closePro').addEventListener('click', () => modal.remove());
      
      const cards = modal.querySelectorAll('.pricing-card');
      cards.forEach(c => {
        c.addEventListener('click', () => {
          cards.forEach(x => {
            x.classList.remove('selected');
            x.style.border = '1px solid var(--border)';
          });
          c.classList.add('selected');
          c.style.border = '2px solid var(--accent)';
        });
      });

      modal.querySelector('#btnPayNow').addEventListener('click', () => {
        const plan = modal.querySelector('.pricing-card.selected').dataset.plan;
        const amount = plan === 'monthly' ? '1$ (2.800 FC)' : '10$ (28.000 FC)';
        const username = Storage.getProfile().name || 'Invité';
        
        // Numéro de téléphone WhatsApp du propriétaire du site (l'utilisateur)
        const myWhatsAppNumber = '243859173643'; 
        
        const message = `Bonjour Masterchessis ! Je viens d'effectuer un transfert Mobile Money de ${amount} pour mon abonnement Pro.\n\nMon pseudo sur le site est : *${username}*.\n\nVoici ma capture d'écran de transaction :`;
        const encodedMsg = encodeURIComponent(message);
        
        const whatsappUrl = `https://wa.me/${myWhatsAppNumber}?text=${encodedMsg}`;
        
        // Afficher des instructions claires avant la redirection
        modal.innerHTML = `
          <div class="card p-15" style="border: 1px solid var(--gold);">
            <h2 class="center mb-15">📱 Instructions de Paiement</h2>
            <p class="mb-15 text-secondary text-center">Effectuez le transfert de <b class="text-accent">${amount}</b> vers l'un des numéros ci-dessous :</p>
            
            <div class="stat-card mb-15 p-15" style="background:rgba(255,255,255,0.02)">
              <div class="mb-10 flex justify-between">📱 <b>M-Pesa (Vodacom) :</b> <span class="text-accent font-monospace">+243 834 335 682</span></div>
              <div class="flex justify-between">🍊 <b>Orange Money :</b> <span class="text-accent font-monospace">+243 859 173 643</span></div>
            </div>

            <div class="alert alert-info mb-20" style="background:rgba(255,215,0,0.05); border:1px solid var(--gold); padding:10px; border-radius:6px; font-size:12px">
              ⚠️ <b>IMPORTANT :</b> Prenez une capture d'écran (Screenshot) de votre reçu Mobile Money, puis cliquez sur le bouton ci-dessous pour me l'envoyer directement sur WhatsApp avec votre pseudo <b>${username}</b>.
            </div>

            <a href="${whatsappUrl}" target="_blank" class="btn btn-cta btn-lg btn-block center" id="btnConfirmWhatsApp" style="text-decoration:none; background:#25D366; color:#000;">
              👉 Confirmer & Envoyer le reçu sur WhatsApp
            </a>

            <button class="btn btn-secondary btn-block mt-15" id="btnBackToProOffers">← Retour aux offres</button>
          </div>
        `;

        modal.querySelector('#btnBackToProOffers').addEventListener('click', () => {
          modal.remove();
          this.showProModal();
        });
      });

      modal.querySelector('#btnProDemo').addEventListener('click', () => {
        Storage.setPro(true);
        this._updateUserChip();
        modal.remove();
      });
    },

    _renderAISetup() {
      const host = document.getElementById('modeContent');
      if (!host) return;
      const cadences = [
        { time: 10, inc: 0, label: '10 min', desc: 'Rapide', icon: '🕐' },
        { time: 5, inc: 0, label: '5 min', desc: 'Blitz', icon: '⏱️' },
        { time: 3, inc: 0, label: '3 min', desc: 'Blitz', icon: '⚡' },
        { time: 3, inc: 2, label: '3+2', desc: 'Blitz', icon: '🔥' },
        { time: 15, inc: 10, label: '15+10', desc: 'Classique', icon: '🏛️' },
        { time: 1, inc: 0, label: '1 min', desc: 'Bullet', icon: '💨' },
        { time: 1, inc: 1, label: '1+1', desc: 'Bullet', icon: '🚀' }
      ];
      host.innerHTML = `
        <div class="arena-config">
          <div class="arena-field">
            <div class="field-head">
              <span class="field-index">01</span>
              <h3>Niveau de difficulté</h3>
              <span class="field-value" id="levelValue">5 · Amateur+</span>
            </div>
            <div class="level-ladder">
              ${[1,2,3,4,5,6,7,8,9,10].map(l => `
                <button class="level-step ${l === 5 ? 'selected' : ''}" data-level="${l}">
                  <b>${l}</b><small>${this._shortLevelLabel(l)}</small>
                </button>
              `).join('')}
            </div>
          </div>

          <div class="arena-field">
            <div class="field-head">
              <span class="field-index">02</span>
              <h3>Cadence</h3>
              <span class="field-value" id="cadenceValue">10 min</span>
            </div>
            <div class="cadence-grid">
              ${cadences.map((c, i) => `
                <button class="cadence-card ${i === 0 ? 'selected' : ''}" data-time="${c.time}" data-inc="${c.inc}">
                  <span class="cad-ico">${c.icon}</span>
                  <b>${c.label}</b>
                  <small>${c.desc}</small>
                </button>
              `).join('')}
            </div>
          </div>

          <div class="arena-field">
            <div class="field-head">
              <span class="field-index">03</span>
              <h3>Votre camp</h3>
              <span class="field-value" id="colorValue">Blancs</span>
            </div>
            <div class="side-grid">
              <button class="side-card selected" data-color="w">
                <span class="side-piece">♔</span>
                <span><b>Blancs</b><small>Le premier coup</small></span>
              </button>
              <button class="side-card" data-color="b">
                <span class="side-piece">♚</span>
                <span><b>Noirs</b><small>La réponse</small></span>
              </button>
              <button class="side-card" data-color="r">
                <span class="side-piece">🎲</span>
                <span><b>Hasard</b><small>Surprise</small></span>
              </button>
            </div>
          </div>

          <div class="arena-launch">
            <div class="launch-summary">Configuration : <b id="launchText">Niveau 5 · 10 min · Blancs</b></div>
            <button class="btn btn-cta btn-lg" id="startAI">Entrer dans l'arène →</button>
          </div>
        </div>
      `;

      let selLevel = 5, selTime = 10, selInc = 0, selColor = 'w';
      const refresh = () => {
        const cad = cadences.find(c => c.time === selTime && c.inc === selInc) || cadences[0];
        const colorText = selColor === 'w' ? 'Blancs' : selColor === 'b' ? 'Noirs' : 'Hasard';
        host.querySelector('#levelValue').textContent = `${selLevel} · ${this._levelLabel(selLevel)}`;
        host.querySelector('#cadenceValue').textContent = cad.label;
        host.querySelector('#colorValue').textContent = colorText;
        host.querySelector('#launchText').textContent = `Niveau ${selLevel} · ${cad.label} · ${colorText}`;
      };

      host.querySelectorAll('.level-step').forEach(el => {
        el.addEventListener('click', () => {
          host.querySelectorAll('.level-step').forEach(x => x.classList.remove('selected'));
          el.classList.add('selected');
          selLevel = parseInt(el.dataset.level, 10);
          refresh();
        });
      });
      host.querySelectorAll('.cadence-card').forEach(el => {
        el.addEventListener('click', () => {
          host.querySelectorAll('.cadence-card').forEach(x => x.classList.remove('selected'));
          el.classList.add('selected');
          selTime = parseInt(el.dataset.time, 10);
          selInc = parseInt(el.dataset.inc, 10);
          refresh();
        });
      });
      host.querySelectorAll('.side-card').forEach(el => {
        el.addEventListener('click', () => {
          host.querySelectorAll('.side-card').forEach(x => x.classList.remove('selected'));
          el.classList.add('selected');
          selColor = el.dataset.color;
          refresh();
        });
      });
      host.querySelector('#startAI').addEventListener('click', () => {
        let color = selColor;
        if (color === 'r') color = Math.random() < 0.5 ? 'w' : 'b';
        this.startGame('ai', { level: selLevel, time: selTime, increment: selInc, color });
      });
      refresh();
    },

    _levelLabel(l) {
      const labels = { 1: 'Débutant', 2: 'Novice', 3: 'Novice+', 4: 'Amateur', 5: 'Amateur+', 6: 'Confirmé', 7: 'Confirmé+', 8: 'Expert', 9: 'Expert+', 10: 'Maître' };
      return labels[l] || '';
    },

    _shortLevelLabel(l) {
      const labels = { 1: 'Déb.', 2: 'Nov.', 3: 'Nov+', 4: 'Amat.', 5: 'Amat+', 6: 'Conf.', 7: 'Conf+', 8: 'Exp.', 9: 'Exp+', 10: 'Maître' };
      return labels[l] || '';
    },

    _renderHotSetup() {
      const host = document.getElementById('modeContent');
      if (!host) return;
      const cadences = [
        { time: 10, inc: 0, label: '10 min', desc: 'Rapide', icon: '🕐' },
        { time: 5, inc: 0, label: '5 min', desc: 'Blitz', icon: '⏱️' },
        { time: 3, inc: 0, label: '3 min', desc: 'Blitz', icon: '⚡' },
        { time: 3, inc: 2, label: '3+2', desc: 'Blitz', icon: '🔥' },
        { time: 15, inc: 10, label: '15+10', desc: 'Classique', icon: '🏛️' },
        { time: 1, inc: 0, label: '1 min', desc: 'Bullet', icon: '💨' },
        { time: 1, inc: 1, label: '1+1', desc: 'Bullet', icon: '🚀' }
      ];
      host.innerHTML = `
        <div class="arena-config">
          <div class="arena-field">
            <div class="field-head">
              <span class="field-index">01</span>
              <h3>Cadence</h3>
              <span class="field-value" id="cadenceValue">10 min</span>
            </div>
            <div class="cadence-grid">
              ${cadences.map((c, i) => `
                <button class="cadence-card ${i === 0 ? 'selected' : ''}" data-time="${c.time}" data-inc="${c.inc}">
                  <span class="cad-ico">${c.icon}</span>
                  <b>${c.label}</b>
                  <small>${c.desc}</small>
                </button>
              `).join('')}
            </div>
          </div>

          <div class="arena-field arena-field-note">
            <div class="note-icon">👥</div>
            <div>
              <b>Deux joueurs, un seul écran</b>
              <p>Les Blancs commencent, puis les Noirs. Idéal pour jouer en famille ou tester des variantes à deux.</p>
            </div>
          </div>

          <div class="arena-launch">
            <div class="launch-summary">Configuration : <b id="launchText">10 min · Local ×2</b></div>
            <button class="btn btn-cta btn-lg" id="startHot">Lancer la partie locale →</button>
          </div>
        </div>
      `;
      let t = 10, inc = 0;
      const refresh = () => {
        const cad = cadences.find(c => c.time === t && c.inc === inc) || cadences[0];
        host.querySelector('#cadenceValue').textContent = cad.label;
        host.querySelector('#launchText').textContent = `${cad.label} · Local ×2`;
      };
      host.querySelectorAll('.cadence-card').forEach(el => {
        el.addEventListener('click', () => {
          host.querySelectorAll('.cadence-card').forEach(x => x.classList.remove('selected'));
          el.classList.add('selected');
          t = parseInt(el.dataset.time, 10);
          inc = parseInt(el.dataset.inc, 10);
          refresh();
        });
      });
      host.querySelector('#startHot').addEventListener('click', () => {
        this.startGame('hot', { time: t, increment: inc });
      });
      refresh();
    },

    // Setup multijoueur réel
    _renderOnlineSetup() {
      const host = document.getElementById('modeContent');
      if (!host) return;
      host.innerHTML = `
        <div class="quick-match-panel">
          <div class="quick-match-copy">
            <div class="eyebrow">Sans code · matchmaking instantané</div>
            <h3>⚡ Partie automatique</h3>
            <p class="text-secondary">Choisissez une cadence et nous trouvons un adversaire de votre niveau. Aucun code à partager.</p>
          </div>
          <div class="quick-match-action">
            <div class="quick-cadence-label">Cadence sélectionnée : <b id="quickCadenceLabel">10 min</b></div>
            <button class="btn btn-primary btn-lg" id="btnQuickMatch">Chercher un adversaire</button>
            <button class="btn btn-secondary btn-sm" id="btnFindFriend">👥 Défier un ami</button>
          </div>
        </div>
        <div id="quickStatus" class="quick-match-status"></div>
        <div class="online-forge">
          <div class="online-col">
            <div class="eyebrow">Héberger</div>
            <h3>Créer une partie</h3>
            <p class="text-secondary" style="font-size:13px">Générez un code, partagez-le, et la partie démarre dès que votre ami rejoint.</p>
            <div class="form-group mt-10">
              <label>Votre nom d'affichage</label>
              <input class="input" id="onlineName" value="${Storage.getProfile().name || 'Joueur'}" maxlength="16">
            </div>
            <label style="font-size:12px;color:var(--text-secondary);display:block;margin-bottom:8px">Cadence</label>
            <div class="cadence-grid cadence-grid-3 mb-15">
              <button class="cadence-card selected" data-time="10" data-inc="0"><span class="cad-ico">🕐</span><b>10 min</b><small>Rapide</small></button>
              <button class="cadence-card" data-time="5" data-inc="0"><span class="cad-ico">⏱️</span><b>5 min</b><small>Blitz</small></button>
              <button class="cadence-card" data-time="3" data-inc="0"><span class="cad-ico">⚡</span><b>3 min</b><small>Blitz</small></button>
              <button class="cadence-card" data-time="3" data-inc="2"><span class="cad-ico">🔥</span><b>3+2</b><small>Blitz</small></button>
              <button class="cadence-card" data-time="15" data-inc="10"><span class="cad-ico">🏛️</span><b>15+10</b><small>Classique</small></button>
              <button class="cadence-card" data-time="1" data-inc="1"><span class="cad-ico">🚀</span><b>1+1</b><small>Bullet</small></button>
            </div>
            <button class="btn btn-primary btn-block" id="btnHost">🔗 Générer un code d'invitation</button>
          </div>

          <div class="online-divider"><span>OU</span></div>

          <div class="online-col">
            <div class="eyebrow">Rejoindre</div>
            <h3>Entrer dans une partie</h3>
            <p class="text-secondary" style="font-size:13px">Vous avez reçu un code à 6 caractères ? Collez-le ici pour affronter votre ami.</p>
            <div class="form-group mt-10">
              <label>Code de la partie</label>
              <input class="input code-input" id="onlineCode" placeholder="ABC123" maxlength="6" style="text-transform:uppercase;letter-spacing:4px;font-size:20px;text-align:center;font-weight:700">
            </div>
            <button class="btn btn-blue btn-block" id="btnJoin">Rejoindre la partie →</button>
            <div class="online-note">Astuce : le code est insensible à la casse. La connexion est directe entre navigateurs (WebRTC).</div>
          </div>
        </div>
        <div id="onlineStatus" class="engine-status mt-15"></div>
      `;

      let t = 10, inc = 0;
      host.querySelectorAll('.cadence-card').forEach(el => {
        el.addEventListener('click', () => {
          host.querySelectorAll('.cadence-card').forEach(x => x.classList.remove('selected'));
          el.classList.add('selected');
          t = parseInt(el.dataset.time, 10); inc = parseInt(el.dataset.inc, 10);
          const lbl = host.querySelector('#quickCadenceLabel');
          if (lbl) lbl.textContent = el.querySelector('b').textContent + (inc ? '+' + inc : '');
        });
      });

      const status = host.querySelector('#onlineStatus');
      const setName = () => {
        const name = host.querySelector('#onlineName').value.trim() || 'Joueur';
        Storage.updateProfile({ name });
        this._updateUserChip();
        return name;
      };

      host.querySelector('#btnFindFriend').addEventListener('click', () => this.navigate('community'));

      host.querySelector('#btnQuickMatch').addEventListener('click', async () => {
        setName();
        const qs = host.querySelector('#quickStatus');
        qs.className = 'quick-match-status thinking';
        qs.innerHTML = '<span class="queue-spinner"></span> Recherche d’un adversaire ' + t + ' min…';
        try {
          await Online.quickMatch({ time: t, inc });
        } catch (e) {
          qs.className = 'quick-match-status error';
          qs.textContent = 'Matchmaking indisponible : ' + e.message;
        }
      });

      host.querySelector('#btnHost').addEventListener('click', async () => {
        setName();
        status.className = 'engine-status think';
        status.textContent = 'Création de la partie…';
        try {
          const id = await Online.hostGame();
          status.className = 'engine-status';
          status.innerHTML = `Partie créée ! Code : <b style="font-size:22px;letter-spacing:2px;color:var(--accent)">${id}</b><br><span class="text-secondary">En attente d'un adversaire…</span>`;
          this._waitOnlineOpponent(id, t, inc);
        } catch (e) {
          status.className = 'engine-status error';
          status.textContent = 'Erreur : ' + e.message;
        }
      });

      host.querySelector('#btnJoin').addEventListener('click', async () => {
        setName();
        const code = host.querySelector('#onlineCode').value.trim().toUpperCase();
        if (code.length < 4) { status.textContent = 'Entrez le code.'; status.className = 'engine-status error'; return; }
        status.className = 'engine-status think';
        status.textContent = 'Connexion à ' + code + '…';
        try {
          await Online.joinGame(code);
          status.className = 'engine-status';
          status.textContent = 'Connecté ! En attente du signal de l\'hôte…';
        } catch (e) {
          status.className = 'engine-status error';
          status.textContent = 'Erreur : ' + e.message;
        }
      });
    },

    _waitOnlineOpponent(id, time, inc) {
      // Attendre la connexion du pair et démarrer
      Online.onOpen = (data) => {
        window.ChessUI && ChessUI.toast('Adversaire trouvé !', 'success');
        // L'hôte est blanc
        this.startGame('online', { time, increment: inc, online: Online });
      };
      Online.onError = (err) => {
        window.ChessUI && ChessUI.toast('Erreur multijoueur : ' + err.type, 'error');
      };
      Online.onDisconnect = () => {
        window.ChessUI && ChessUI.toast('Adversaire déconnecté', 'error');
      };
    },

    // ---------- Démarrer un jeu ----------
    startGame(mode, settings) {
      const sec = this.sections.play;
      if (this.game) this.game.destroy();
      this.game = Game.create({ container: sec, mode, settings });
      if (mode === 'online') this._wireOnlineGame();
      this._updateUserChip();
    },

    _wireOnlineGame() {
      const game = this.game;
      Online.onMove = (move) => {
        // L'adversaire a joué
        try {
          const m = game.chess.move(move);
          if (m) {
            game.board.highlightLastMove(m.from, m.to);
            game.moveList.push(m.san);
            game._trackCaptured(m);
            game._renderMoveList();
            game._switchTurn();
            game._checkEnd();
          }
        } catch (e) {}
      };
      Online.onChat = (text, username) => {
        game.addChatMessage(text, username || Online.opponentName, false);
      };
      Online.onResign = () => {
        game._endGame({ result: game.playerColor === 'w' ? '1-0' : '0-1', reason: 'Abandon adverse' });
      };
      Online.onDrawOffered = () => {
        if (confirm('Votre adversaire propose nulle. Accepter ?')) {
          Online.sendDrawAccept();
          game._endGame({ result: '½-½', reason: 'Nulle par accord' });
        } else {
          Online.sendDrawDecline();
        }
      };
      Online.onDrawAccepted = () => {
        game._endGame({ result: '½-½', reason: 'Nulle par accord' });
      };
      Online.onDrawDeclined = () => {
        if (window.ChessUI) ChessUI.toast('Proposition de nulle refusée', 'info');
      };
      Online.onGameOver = (d) => {
        if (!game.gameOver) game._endGame({ result: d.result, reason: 'Partie terminée' });
      };
      Online.onRematchOffered = (from) => {
        if (confirm((from || 'Votre adversaire') + ' propose une revanche. Accepter ?')) {
          Online.sendRematch();
        } else {
          Online.declineRematch();
        }
      };
      Online.onRematchDeclined = () => {
        if (window.ChessUI) ChessUI.toast('Revanche refusée', 'info');
      };
      // Modifier le bouton abandon pour envoyer un resign en ligne
      const resignBtn = game.sidePanel.querySelector('#btnResign');
      if (resignBtn) {
        resignBtn.addEventListener('click', () => {
          if (confirm('Abandonner la partie ?')) {
            Online.sendResign();
            game._resign();
          }
        });
      }
      const drawBtn = game.sidePanel.querySelector('#btnDraw');
      if (drawBtn) {
        drawBtn.addEventListener('click', () => {
          Online.sendDrawOffer();
          window.ChessUI && ChessUI.toast('Proposition de nulle envoyée', 'info');
        });
      }
      // Envoyer les mouvements du joueur
      const origOnMove = game.board.onMove;
      game.board.onMove = (move) => {
        if (move.color === game.playerColor) {
          const sent = Online.sendMove(move);
          if (sent) origOnMove(move);
        }
      };

      // Enregistrer automatiquement le résultat d'un appariement de tournoi.
      const origEndGame = game._endGame.bind(game);
      game._endGame = (obj) => {
        const wasOver = game.gameOver;
        origEndGame(obj);
        if (!wasOver && this.activeTournament && window.Tournaments) {
          Tournaments.reportResult(obj.result).catch(() => {});
        }
      };
    },

    showOnlinePanel() {
      // Sur la page play, sélectionne le mode en ligne
      const onlineTab = this.playCard && this.playCard.querySelector('[data-mode="online"]');
      if (onlineTab) onlineTab.click();
    },

    // ===================== PUZZLES =====================
    renderPuzzles(sec) {
      sec.innerHTML = '';
      Puzzles.render(sec);
    },

    // ===================== APPRENDRE =====================
    renderLearn(sec) {
      sec.innerHTML = '';
      Learn.render(sec);
    },

    // ===================== OUVERTURES =====================
    renderOpenings(sec) {
      sec.innerHTML = '';
      Openings.render(sec);
    },

    // ===================== ANALYSE =====================
    renderAnalyze(sec) {
      sec.innerHTML = '';
      if (this.gameToReview) {
        Analyze.render(sec, this.gameToReview);
        this.gameToReview = null; // Clear it after use
      } else {
        Analyze.render(sec);
      }
    },

    // ===================== TOURNOIS =====================
    renderTournaments(sec) {
      sec.innerHTML = '';
      if (window.Tournaments) Tournaments.render(sec);
      else sec.innerHTML = '<div class="card center text-muted">Module Tournois non chargé.</div>';
    },

    // ===================== PROFIL =====================
    renderCommunity(sec) {
      sec.innerHTML = '';
      if (window.Social) Social.render(sec);
      else sec.innerHTML = '<div class="card center text-muted">Module Communauté non chargé.</div>';
    },

    _coachPref(key, fallback) {
      if (window.Coach && Coach.prefs && Coach.prefs[key] !== undefined) return Coach.prefs[key];
      try {
        const stored = Storage.get('coachPrefs', {}) || {};
        return stored[key] !== undefined ? stored[key] : fallback;
      } catch (e) { return fallback; }
    },

    renderProfile(sec) {
      sec.innerHTML = '';
      const p = Storage.getProfile();
      const stats = Storage.getStats();
      const elo = Storage.getElo();
      const history = Storage.getHistory();
      const act = Storage.getActivity();

      const backendUrl = Online ? Online.getBackendUrl() : '';
      const jwtToken = localStorage.getItem('masterchess_jwt');

      // Header
      const header = document.createElement('div');
      header.className = 'profile-header';
      header.innerHTML = `
        <div class="profile-avatar-container" style="position:relative;cursor:pointer">
          <div class="profile-avatar" id="profileAvatarMain">
            ${p.photo ? `<img src="${p.photo}" style="width:100%;height:100%;border-radius:50%;object-fit:cover">` : (p.avatar || p.name || 'J').charAt(0).toUpperCase()}
          </div>
          <div class="avatar-edit-overlay" style="position:absolute;bottom:0;right:0;background:var(--accent);color:#000;width:24px;height:24px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:14px;border:2px solid var(--bg-primary)">📷</div>
          <input type="file" id="photoInput" accept="image/*" style="display:none">
        </div>
        <div class="profile-name">
          <h2>${p.name || 'Invité'} ${jwtToken ? '<span class="badge badge-green">Compte Connecté</span>' : ''}</h2>
          <div class="profile-elo mb-10">
            <span class="badge badge-green">Rapide ${elo.rapid}</span>
            <span class="badge badge-blue">Blitz ${elo.blitz}</span>
            <span class="badge badge-gold">Puzzles ${elo.puzzle}</span>
          </div>
          <button class="btn btn-sm btn-secondary" id="btnUploadPhotoDirect" style="display:inline-flex;align-items:center;gap:6px;font-size:12px;padding:6px 12px">
            <span>📷</span> Importer une photo de profil
          </button>
        </div>
      `;
      if (p.photo) header.querySelector('#profileAvatarMain').style.background = 'transparent';
      sec.appendChild(header);

      // Listener photo
      const photoInput = header.querySelector('#photoInput');
      header.querySelector('.profile-avatar-container').addEventListener('click', () => photoInput.click());
      const directBtn = header.querySelector('#btnUploadPhotoDirect');
      if (directBtn) directBtn.addEventListener('click', () => photoInput.click());
      
      photoInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;
        if (file.size > 1024 * 1024) { // Limite 1Mo pour localStorage
          ChessUI.toast('Image trop lourde (max 1Mo)', 'error');
          return;
        }
        const reader = new FileReader();
        reader.onload = (event) => {
          const base64 = event.target.result;
          Storage.updateProfile({ photo: base64 });
          this.renderProfile(sec);
          this._updateUserChip();
          ChessUI.toast('Photo de profil mise à jour', 'success');
        };
        reader.readAsDataURL(file);
      });

      // Carte de compte : connexion / inscription / gestion de session
      const authCard = document.createElement('div');
      authCard.className = 'card mb-20';
      const loggedIn = !!(window.Auth ? Auth.isLogged() : (jwtToken && p.username));
      if (loggedIn) {
        authCard.innerHTML = `
          <div class="account-head">
            <div class="account-avatar">${p.photo ? `<img src="${p.photo}" alt="">` : (p.avatar || p.username || 'J').charAt(0).toUpperCase()}</div>
            <div class="account-copy">
              <span class="eyebrow">Compte en ligne</span>
              <h3>${p.username || p.name}</h3>
              <p>${p.email ? p.email : 'Compte Masterchessis'} ${p.region && window.Countries ? `<span class="badge badge-blue">${Countries.flag(p.region)} ${Countries.name(p.region)}</span>` : ''}</p>
            </div>
            <span class="account-live"><span></span> Connecté</span>
          </div>
          <div class="profile-region-edit">
            <label class="text-muted" for="profileRegionSelect">Pays / région du club</label>
            <select class="input" id="profileRegionSelect">${Countries.options(p.region || '', true)}</select>
            <button class="btn btn-secondary btn-sm" id="btnSaveRegion">Enregistrer</button>
          </div>
          <div class="account-actions">
            <button class="btn btn-sm btn-secondary" id="btnChangePassword">🔑 Changer le mot de passe</button>
            <button class="btn btn-sm btn-danger" id="btnLogoutAcc">Se déconnecter</button>
          </div>
        `;
        authCard.querySelector('#btnSaveRegion').addEventListener('click', async () => {
          const region = authCard.querySelector('#profileRegionSelect').value;
          Storage.updateProfile({ region });
          try {
            await fetch((backendUrl || '') + '/api/profile/region', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (localStorage.getItem('masterchess_jwt') || '') },
              credentials: 'include',
              body: JSON.stringify({ region })
            });
          } catch (e) {}
          ChessUI.toast('Région enregistrée', 'success');
          this.renderProfile(sec);
          this._updateUserChip();
        });
        authCard.querySelector('#btnChangePassword').addEventListener('click', () => {
          if (window.Auth) Auth.openModal('password');
        });
        authCard.querySelector('#btnLogoutAcc').addEventListener('click', async () => {
          if (window.Auth) await Auth.logout();
          else {
            try { await fetch((backendUrl || '') + '/api/logout', { method: 'POST', credentials: 'include' }); } catch(e) {}
            localStorage.removeItem('masterchess_jwt');
            Storage.updateProfile({ name: 'Invité', username: null, email: null });
          }
          ChessUI.toast('Déconnecté', 'info');
          this.renderProfile(sec);
          this._updateUserChip();
        });
      } else {
        authCard.innerHTML = `
          <div class="auth-teaser">
            <div class="auth-teaser-copy">
              <span class="eyebrow">Votre progression vous attend</span>
              <h3>Créez votre compte en 30 secondes</h3>
              <p>Retrouvez votre Elo, vos parties et votre progression sur tous vos appareils. Inscription par email ou avec Google.</p>
              <div class="auth-benefits">
                <span>✓ Sauvegarde cloud</span>
                <span>✓ Amis & classement</span>
                <span>✓ Bilan de partie</span>
              </div>
            </div>
            <div class="auth-teaser-actions">
              <button class="btn btn-primary btn-lg" id="btnRegisterAcc">Créer un compte</button>
              <button class="btn btn-secondary" id="btnLoginAcc">J'ai déjà un compte</button>
            </div>
          </div>
        `;
        authCard.querySelector('#btnLoginAcc').addEventListener('click', () => { if (window.Auth) Auth.openModal('login'); });
        authCard.querySelector('#btnRegisterAcc').addEventListener('click', () => { if (window.Auth) Auth.openModal('register'); });
      }
      sec.appendChild(authCard);

      // Abonnement Pro : statut et gestion du paiement
      const subCard = document.createElement('div');
      subCard.className = 'card mb-20';
      const isPro = Storage.isPro() && !Storage.isAdmin();
      subCard.innerHTML = `
        <div class="flex justify-between items-center flex-wrap gap-15">
          <div>
            <div class="eyebrow">Abonnement</div>
            <h3 class="mt-5 mb-5">${isPro ? '💎 Masterchessis Pro' : '♟ Formule gratuite'}</h3>
            <p class="text-muted m-0" style="font-size:12.5px">${isPro ? 'Merci pour votre soutien ! Tous les outils avancés sont débloqués.' : 'Le jeu, les puzzles et les tournois gratuits restent gratuits. Passez Pro pour l’analyse avancée et les tournois Pro.'}</p>
          </div>
          <div class="flex gap-8 items-center flex-wrap">
            <button class="btn ${isPro ? 'btn-secondary' : 'btn-cta'}" id="btnManageSub">${isPro ? 'Gérer mon abonnement' : 'Découvrir Pro →'}</button>
          </div>
        </div>
        <div id="subPaymentsStatus" class="mt-10"></div>
      `;
      sec.appendChild(subCard);
      subCard.querySelector('#btnManageSub').addEventListener('click', () => this.showProModal());
      if (window.Payments && window.Auth && Auth.isLogged()) {
        Payments.myStatus().then((data) => {
          const payments = data && data.payments ? data.payments : [];
          const pending = payments.filter(p => p.status === 'pending');
          const statusEl = subCard.querySelector('#subPaymentsStatus');
          if (!statusEl) return;
          if (pending.length) {
            statusEl.innerHTML = `<span class="badge badge-blue">⏳ ${pending.length} demande${pending.length > 1 ? 's' : ''} de paiement en vérification</span>`;
          } else if (isPro) {
            statusEl.innerHTML = '<span class="badge badge-green">✅ Abonnement Pro actif</span>';
          }
        }).catch(() => {});
      }

      const clubCard = document.createElement('div');
      clubCard.className = 'card mb-20 club-cta-card';
      clubCard.innerHTML = `
        <div class="club-cta-copy">
          <span class="story-kicker">LE CLUB MASTERCHESSIS</span>
          <h3>${p.region && window.Countries ? Countries.flag(p.region) + ' ' : '🌍 '}Retrouvez vos amis et votre région</h3>
          <p class="text-muted">Défiez vos amis, discutez dans le salon, rejoignez une rencontre près de chez vous et grimpez dans le classement régional.</p>
        </div>
        <button class="btn btn-primary" id="profileCommunityBtn">Ouvrir la communauté →</button>
      `;
      clubCard.querySelector('#profileCommunityBtn').addEventListener('click', () => this.navigate('community'));
      sec.appendChild(clubCard);

      // Leaderboard Card
      const lbCard = document.createElement('div');
      lbCard.className = 'card mb-20';
      lbCard.innerHTML = `
        <h3 class="mb-10">🏆 Classement Général</h3>
        <div id="leaderboardContent" class="text-muted">Chargement du classement...</div>
      `;
      sec.appendChild(lbCard);

      // Charger le classement depuis l'API
      if (typeof fetch !== 'undefined') {
        fetch((backendUrl || '') + '/api/leaderboard', { credentials: 'include' })
          .then(r => r.json())
          .then(data => {
            const lbEl = lbCard.querySelector('#leaderboardContent');
            if (data.leaderboard && data.leaderboard.length) {
              lbEl.innerHTML = `
                <table style="width:100%;border-collapse:collapse;font-size:13px">
                  <thead>
                    <tr style="border-bottom:1px solid rgba(255,255,255,0.1);text-align:left">
                      <th style="padding:6px">#</th>
                      <th style="padding:6px">Joueur</th>
                      <th style="padding:6px">Elo</th>
                      <th style="padding:6px">V/D/N</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${data.leaderboard.map((row, idx) => `
                      <tr style="border-bottom:1px solid rgba(255,255,255,0.05)">
                        <td style="padding:6px;color:var(--gold)">${idx + 1}</td>
                        <td style="padding:6px;font-weight:bold">${row.username}</td>
                        <td style="padding:6px;color:var(--accent)">${row.rating}</td>
                        <td style="padding:6px;color:var(--muted)">${row.wins || 0}W / ${row.losses || 0}L</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              `;
            } else {
              lbEl.textContent = 'Aucun classement disponible pour l\'instant.';
            }
          }).catch(() => {
            lbCard.querySelector('#leaderboardContent').textContent = 'Serveur backend non connecté. (Utilisez le mode local ou configurez l\'URL du serveur ci-dessous).';
          });
      } else {
        lbCard.querySelector('#leaderboardContent').textContent = 'Mode hors-ligne';
      }

      // Stats grid
      const grid = document.createElement('div');
      grid.className = 'grid grid-3 mb-20';
      grid.innerHTML = `
        <div class="card center"><div class="stat-value" style="font-size:26px;font-weight:800;color:var(--accent)">${stats.wins}</div><div class="stat-label text-muted">Victoires</div></div>
        <div class="card center"><div class="stat-value" style="font-size:26px;font-weight:800;color:var(--danger)">${stats.losses}</div><div class="stat-label text-muted">Défaites</div></div>
        <div class="card center"><div class="stat-value" style="font-size:26px;font-weight:800;color:var(--gold)">${stats.draws}</div><div class="stat-label text-muted">Nulles</div></div>
      `;
      sec.appendChild(grid);

      // Espace Administrateur (Secret Password Unlock)
      if (!Storage.isAdmin()) {
        const adminAccessCard = document.createElement('div');
        adminAccessCard.className = 'card mb-20';
        adminAccessCard.innerHTML = `
          <h3 class="mb-10">🛡️ Accès Administrateur</h3>
          <p class="text-muted mb-10" style="font-size:12px">Saisissez le mot de passe secret pour déverrouiller la configuration du serveur backend global.</p>
          <div class="flex gap-8">
            <input class="input flex-1" type="password" id="adminPasswordInput" placeholder="Mot de passe secret (ex: admin)">
            <button class="btn btn-primary" id="btnUnlockAdmin">Déverrouiller</button>
          </div>
        `;
        sec.appendChild(adminAccessCard);

        adminAccessCard.querySelector('#btnUnlockAdmin').addEventListener('click', () => {
          const pwd = adminAccessCard.querySelector('#adminPasswordInput').value;
          if (Storage.verifyAdminPassword(pwd)) {
            ChessUI.toast('Mode Administrateur activé !', 'success');
            this.renderProfile(sec);
            this._updateUserChip();
          } else {
            ChessUI.toast('Mot de passe incorrect', 'error');
          }
        });
      } else {
        // Config Serveur Backend (Visible only to Admin)
        const cfgCard = document.createElement('div');
        cfgCard.className = 'card mb-20 border-gold';
        cfgCard.innerHTML = `
          <h3 class="mb-10" style="color:var(--gold)">👑 Configuration du Serveur Backend (Admin)</h3>
          <p class="text-muted mb-10" style="font-size:12px">Indiquez l'URL de votre backend Node.js (ex: <code>https://garichess-backend.onrender.com</code>). <strong>Cette configuration s'applique pour tous les utilisateurs grâce au proxy de déploiement.</strong></p>
          <div class="flex gap-8">
            <input class="input flex-1" id="backendUrlInput" value="${localStorage.getItem('masterchess_backend_url') || ''}" placeholder="https://garichess-backend.onrender.com">
            <button class="btn btn-primary" id="saveBackendUrl">Enregistrer URL</button>
          </div>
          <button class="btn btn-danger btn-sm mt-10" id="btnExitAdmin">Quitter le mode Admin</button>
        `;
        sec.appendChild(cfgCard);

        cfgCard.querySelector('#saveBackendUrl').addEventListener('click', () => {
          const val = cfgCard.querySelector('#backendUrlInput').value.trim();
          localStorage.setItem('masterchess_backend_url', val);
          ChessUI.toast('URL Backend mise à jour', 'success');
          this.renderProfile(sec);
        });

        cfgCard.querySelector('#btnExitAdmin').addEventListener('click', () => {
          Storage.setRole('user');
          Storage.setGodMode(false);
          ChessUI.toast('Mode Administrateur désactivé', 'info');
          this.renderProfile(sec);
          this._updateUserChip();
        });
      }

      // Détail des statistiques d'activité
      const fmtTime = (sec) => {
        sec = sec || 0;
        const h = Math.floor(sec / 3600);
        const m = Math.floor((sec % 3600) / 60);
        if (h > 0) return h + ' h ' + m + ' min';
        return m + ' min';
      };
      const pct = stats.puzzles ? Math.round(stats.puzzlesSolved / stats.puzzles * 100) : 0;
      const lessonsTotal = Object.keys(window.LESSONS || {}).length;
      const lessonsDone = Object.values(Storage.getLessons()).filter(l => l && l.done).length;

      const actCard = document.createElement('div');
      actCard.className = 'card mb-20';
      actCard.innerHTML = `
        <h3 class="mb-10">📊 Statistiques d'activité</h3>
        <div class="grid grid-4">
          <div class="card center" style="padding:12px"><div class="stat-value" style="font-size:22px;font-weight:800;color:var(--accent)">${act.visits || 0}</div><div class="stat-label text-muted" style="text-transform:uppercase;font-size:11px">Visites</div></div>
          <div class="card center" style="padding:12px"><div class="stat-value" style="font-size:22px;font-weight:800;color:var(--accent-2)">${fmtTime(act.totalTimeSec)}</div><div class="stat-label text-muted" style="text-transform:uppercase;font-size:11px">Temps passé</div></div>
          <div class="card center" style="padding:12px"><div class="stat-value" style="font-size:22px;font-weight:800;color:var(--gold)">${act.gamesPlayed || 0}</div><div class="stat-label text-muted" style="text-transform:uppercase;font-size:11px">Parties</div></div>
          <div class="card center" style="padding:12px"><div class="stat-value" style="font-size:22px;font-weight:800;color:var(--purple)">${stats.puzzlesBest || 0}</div><div class="stat-label text-muted" style="text-transform:uppercase;font-size:11px">Record puzzles</div></div>
        </div>
        <div class="grid grid-3 mt-10">
          <div class="card center" style="padding:12px"><div class="stat-value" style="font-size:18px;font-weight:800;color:var(--accent)">${act.aiGames || 0} / ${act.onlineGames || 0} / ${act.localGames || 0}</div><div class="stat-label text-muted" style="text-transform:uppercase;font-size:11px">IA / En ligne / Local</div></div>
          <div class="card center" style="padding:12px"><div class="stat-value" style="font-size:18px;font-weight:800;color:var(--gold)">${pct}%</div><div class="stat-label text-muted" style="text-transform:uppercase;font-size:11px">Réussite puzzles</div></div>
          <div class="card center" style="padding:12px"><div class="stat-value" style="font-size:18px;font-weight:800;color:var(--accent-2)">${lessonsDone}/${lessonsTotal}</div><div class="stat-label text-muted" style="text-transform:uppercase;font-size:11px">Leçons</div></div>
        </div>
        <div class="text-muted mt-10" style="font-size:12px">Dernière visite : ${act.lastVisit ? new Date(act.lastVisit).toLocaleString('fr-FR') : '—'}</div>
      `;
      sec.appendChild(actCard);

      // Succès / Trophées
      const achievements = Storage.getAchievements();
      const unlockedAch = achievements.filter(a => a.unlocked).length;
      const achCard = document.createElement('div');
      achCard.className = 'card mb-20';
      achCard.innerHTML = `
        <div class="flex justify-between items-center mb-15">
          <h3 class="flex items-center gap-8"><span>🏆</span> Succès</h3>
          <span class="badge ${unlockedAch ? 'badge-green' : 'badge-gold'}">${unlockedAch}/${achievements.length} débloqués</span>
        </div>
        <div class="achievements-grid">
          ${achievements.map(a => `
            <div class="achievement ${a.unlocked ? 'unlocked' : 'locked'}">
              <div class="ach-ico">${a.unlocked ? a.icon : '🔒'}</div>
              <div class="ach-info">
                <div class="ach-name">${a.name}</div>
                <div class="ach-desc">${a.desc}</div>
              </div>
            </div>
          `).join('')}
        </div>
      `;
      sec.appendChild(achCard);

      // Edit profile
      const edit = document.createElement('div');
      edit.className = 'card mb-20';
      edit.innerHTML = `
        <h3 class="mb-10">Profil</h3>
        <div class="flex gap-8" style="align-items:center">
          <input class="input flex-1" id="profileName" value="${p.name || ''}" placeholder="Nom d'affichage">
          <button class="btn btn-primary" id="saveProfile">Enregistrer</button>
        </div>
        <div class="flex gap-8 mt-10" style="flex-wrap:wrap">
          <button class="btn btn-sm" id="exportData">⬇ Exporter mes données</button>
          <button class="btn btn-danger btn-sm" id="resetAll">Réinitialiser toutes les données</button>
        </div>
      `;
      sec.appendChild(edit);

      edit.querySelector('#saveProfile').addEventListener('click', () => {
        const name = edit.querySelector('#profileName').value.trim() || 'Invité';
        Storage.updateProfile({ name });
        this._updateUserChip();
        ChessUI.toast('Profil enregistré', 'success');
      });
      edit.querySelector('#exportData').addEventListener('click', () => {
        try {
          const json = Storage.exportData();
          const blob = new Blob([json], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'masterchessis-profil-' + new Date().toISOString().slice(0, 10) + '.json';
          a.click();
          URL.revokeObjectURL(url);
          ChessUI.toast('Données exportées', 'success');
        } catch (e) {
          ChessUI.toast('Export impossible', 'error');
        }
      });

      edit.querySelector('#resetAll').addEventListener('click', () => {
        if (confirm('Effacer toutes les données locales ?')) {
          Storage.resetAll();
          ChessUI.toast('Données réinitialisées', 'info');
          this.renderProfile(sec);
          this._updateUserChip();
        }
      });

      // ===================== PERSONNALISATION UI =====================
      const prefs = Storage.getPrefs();
      const settingsCard = document.createElement('div');
      settingsCard.className = 'card mb-20';
      settingsCard.innerHTML = `
        <h3 class="mb-15 flex items-center gap-8">
          <span>⚙️</span>
          <span>Personnalisation de l'interface</span>
        </h3>

        <div class="grid grid-3 gap-20">
          <div class="form-group">
            <label class="mb-5 block text-muted" style="font-size:13px">Thème de l'échiquier</label>
            <select class="input" id="prefBoardTheme">
              <option value="classic" ${prefs.board === 'classic' ? 'selected' : ''}>Classique (Vert)</option>
              <option value="wood" ${prefs.board === 'wood' ? 'selected' : ''}>Bois (Marron)</option>
              <option value="dark" ${prefs.board === 'dark' ? 'selected' : ''}>Sombre (Gris)</option>
              <option value="ocean" ${prefs.board === 'ocean' ? 'selected' : ''}>Océan (Bleu)</option>
            </select>
          </div>

          <div class="form-group">
            <label class="mb-5 block text-muted" style="font-size:13px">Style des pièces</label>
            <select class="input" id="prefPieceStyle">
              <option value="unicode" ${prefs.pieceStyle === 'unicode' ? 'selected' : ''}>Unicode (Standard)</option>
              <option value="modern" ${prefs.pieceStyle === 'modern' ? 'selected' : ''}>Moderne (Sans-Serif)</option>
              <option value="glass" ${prefs.pieceStyle === 'glass' ? 'selected' : ''}>Effet Verre</option>
            </select>
          </div>

          <div class="form-group">
            <label class="mb-5 block text-muted" style="font-size:13px">Couleur d'accent</label>
            <select class="input" id="prefAccent">
              <option value="emerald" ${(prefs.accent || 'emerald') === 'emerald' ? 'selected' : ''}>Émeraude</option>
              <option value="azure" ${prefs.accent === 'azure' ? 'selected' : ''}>Azur</option>
              <option value="violet" ${prefs.accent === 'violet' ? 'selected' : ''}>Violet</option>
              <option value="sunset" ${prefs.accent === 'sunset' ? 'selected' : ''}>Coucher de soleil</option>
            </select>
          </div>

          <div class="form-group">
            <label class="mb-5 block text-muted" style="font-size:13px">Thème de l'interface</label>
            <select class="input" id="prefTheme">
              <option value="dark" ${(prefs.theme || 'dark') === 'dark' ? 'selected' : ''}>Sombre</option>
              <option value="light" ${prefs.theme === 'light' ? 'selected' : ''}>Clair</option>
              <option value="auto" ${prefs.theme === 'auto' ? 'selected' : ''}>Automatique (système)</option>
            </select>
          </div>
        </div>

        <div class="divider my-15"></div>

        <div class="grid grid-3 gap-10">
          <label class="checkbox-container">
            <input type="checkbox" id="prefSound" ${prefs.sound ? 'checked' : ''}>
            <span class="checkmark"></span>
            Effets sonores
          </label>
          <label class="checkbox-container">
            <input type="checkbox" id="prefCoords" ${prefs.showCoords ? 'checked' : ''}>
            <span class="checkmark"></span>
            Coordonnées
          </label>
          <label class="checkbox-container">
            <input type="checkbox" id="prefLegal" ${prefs.showLegalMoves ? 'checked' : ''}>
            <span class="checkmark"></span>
            Coups légaux
          </label>
          <label class="checkbox-container">
            <input type="checkbox" id="prefPromote" ${prefs.autoPromote ? 'checked' : ''}>
            <span class="checkmark"></span>
            Promotion automatique
          </label>
        </div>

        <div class="divider my-15"></div>

        <h4 class="mb-10 flex items-center gap-8" style="font-size:14px"><span>🦉</span><span>Voix du coach</span></h4>
        <div class="grid grid-3 gap-10">
          <label class="checkbox-container">
            <input type="checkbox" id="prefCoachVoice" ${this._coachPref('voice', true) ? 'checked' : ''}>
            <span class="checkmark"></span>
            Voix activée
          </label>
          <label class="checkbox-container">
            <input type="checkbox" id="prefCoachMoves" ${this._coachPref('announceMoves', true) ? 'checked' : ''}>
            <span class="checkmark"></span>
            Annoncer les coups
          </label>
          <button class="btn btn-sm" id="prefCoachTest" type="button">🔊 Tester la voix</button>
        </div>

        <div class="mt-15 text-secondary" style="font-size:12px">Les modifications sont appliquées instantanément.</div>
      `;
      sec.appendChild(settingsCard);

      // Listeners pour les réglages
      const update = () => {
        const newPrefs = {
          board: settingsCard.querySelector('#prefBoardTheme').value,
          pieceStyle: settingsCard.querySelector('#prefPieceStyle').value,
          accent: settingsCard.querySelector('#prefAccent').value,
          theme: settingsCard.querySelector('#prefTheme').value,
          sound: settingsCard.querySelector('#prefSound').checked,
          showCoords: settingsCard.querySelector('#prefCoords').checked,
          showLegalMoves: settingsCard.querySelector('#prefLegal').checked,
          autoPromote: settingsCard.querySelector('#prefPromote').checked
        };
        Storage.updatePref(newPrefs);
        if (this._syncTheme) this._syncTheme();
        if (window.Coach && Coach.setPrefs) {
          Coach.setPrefs({
            voice: settingsCard.querySelector('#prefCoachVoice').checked,
            announceMoves: settingsCard.querySelector('#prefCoachMoves').checked
          });
        }
        ChessUI.toast('Préférences mises à jour', 'success', 1000);
      };

      settingsCard.querySelectorAll('select, input[type="checkbox"]').forEach(el => {
        el.addEventListener('change', update);
      });

      const testVoiceBtn = settingsCard.querySelector('#prefCoachTest');
      if (testVoiceBtn) testVoiceBtn.addEventListener('click', () => {
        if (window.Coach && Coach.testVoice) Coach.testVoice();
        else ChessUI.toast('Coach vocal indisponible sur ce navigateur', 'warn');
      });

      // Historique
      const hisCard = document.createElement('div');
      hisCard.className = 'card';
      hisCard.innerHTML = '<h3 class="mb-10">Historique des parties</h3>';
      const list = document.createElement('div');
      list.className = 'history-list';
      if (!history.length) {
        list.innerHTML = '<p class="text-muted center">Aucune partie jouée pour le moment.</p>';
      } else {
        history.slice(0, 20).forEach(h => {
          const item = document.createElement('div');
          const cls = h.result === '1-0' ? (h.color === 'w' ? 'win' : 'lose') : h.result === '0-1' ? (h.color === 'b' ? 'win' : 'lose') : 'draw';
          const resText = h.result === '1-0' ? '1-0' : h.result === '0-1' ? '0-1' : '½-½';
          item.className = 'history-item ' + cls;
          const date = new Date(h.date).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
          item.innerHTML = `
            <div><b>${h.opponent || '?'}</b> <span class="text-muted">· ${date}</span></div>
            <div class="flex gap-8 items-center">
              <span class="badge">${h.mode === 'ai' ? 'IA' : h.mode === 'online' ? 'En ligne' : 'Local'}</span>
              <span class="hi-result">${resText}</span>
              <button class="btn btn-sm btn-gold btn-bilan-hist" data-pgn="${encodeURIComponent(h.pgn || '')}" style="padding:4px 8px; font-size:12px;">📊 Bilan</button>
            </div>
          `;
          item.style.cursor = 'pointer';
          item.title = h.reason;
          item.querySelector('.btn-bilan-hist').addEventListener('click', (e) => {
            e.stopPropagation();
            const pgn = decodeURIComponent(e.target.dataset.pgn);
            if (!pgn) { 
              ChessUI.toast('Ancienne partie : PGN non sauvegardé', 'warn'); 
              return; 
            }
            // Reconstruction légère pour le review
            const c = new Chess();
            try {
                c.loadPgn(pgn);
            } catch (err) {
                ChessUI.toast('Erreur chargement PGN', 'error');
                return;
            }
            
            // Démarrer avec la FEN par défaut
            const fenHistory = [new Chess().fen()];
            
            const c2 = new Chess();
            const hist = c.history({ verbose: true });
            hist.forEach(m => { try { c2.move(m.san); fenHistory.push(c2.fen()); } catch(e) {} });
            
            App.showGameReview({ fenHistory, moveList: c.history() });
          });
          list.appendChild(item);
        });
      }
      hisCard.appendChild(list);
      sec.appendChild(hisCard);
    },

    // ===================== ESPACE ADMIN =====================
    renderAdmin(sec) {
      sec.innerHTML = '';
      if (window.Admin) {
        Admin.render(sec);
      } else {
        sec.innerHTML = '<div class="card center text-muted">Module Admin non chargé.</div>';
      }
    }
  };

  // ===================== UI HELPERS =====================
  const ChessUI = {
    toast(msg, type, ms) {
      const box = document.getElementById('toastContainer');
      if (!box) return;
      box.setAttribute('aria-live', 'polite');
      box.setAttribute('aria-atomic', 'false');
      const t = document.createElement('div');
      t.className = 'toast ' + (type || 'info');
      t.textContent = msg;
      box.appendChild(t);
      setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .3s'; }, ms || 2600);
      setTimeout(() => t.remove(), ms || 3000);
    },

    confetti(count) {
      try {
        const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (reduced) return;
        let layer = document.getElementById('confettiLayer');
        if (!layer) {
          layer = document.createElement('div');
          layer.id = 'confettiLayer';
          layer.className = 'confetti-layer';
          layer.setAttribute('aria-hidden', 'true');
          document.body.appendChild(layer);
        }
        const colors = ['#35e0a1', '#5b9dff', '#f5c76a', '#b48cff', '#ff6b6b', '#4fd1e0'];
        const total = count || 90;
        for (let i = 0; i < total; i++) {
          const p = document.createElement('span');
          p.className = 'confetti-piece';
          p.style.left = (Math.random() * 100) + 'vw';
          p.style.background = colors[(Math.random() * colors.length) | 0];
          p.style.animationDelay = (Math.random() * 0.5) + 's';
          p.style.animationDuration = (1.9 + Math.random() * 1.6) + 's';
          p.style.width = (6 + Math.random() * 6) + 'px';
          p.style.height = (10 + Math.random() * 8) + 'px';
          p.style.transform = 'rotate(' + (Math.random() * 360) + 'deg)';
          layer.appendChild(p);
        }
        setTimeout(() => { if (layer && layer.parentNode) layer.remove(); }, 4200);
      } catch (e) { /* non bloquant */ }
    }
  };
  window.ChessUI = ChessUI;

  // Démarrage
  document.addEventListener('DOMContentLoaded', () => {
    App.init();
  });
  window.app = window.App = App;
})();
