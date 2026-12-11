/* ============================================================
   Masterchessis — tournaments.js
   Création, inscription et suivi des tournois en ligne.
   Formats : élimination directe (knockout) et arena (rondes).
   ============================================================ */
(function () {
  'use strict';

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const token = () => localStorage.getItem('masterchess_jwt') || '';
  const logged = () => !!token();
  const me = () => (window.Storage ? Storage.getProfile().username || Storage.getProfile().name || '' : '');

  async function api(path, opts) {
    opts = opts || {};
    const headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    const t = token();
    if (t) headers.Authorization = 'Bearer ' + t;
    const request = Object.assign({ credentials: 'include', headers }, opts);
    const res = (window.Online && Online.fetchApi)
      ? await Online.fetchApi(path, request)
      : await fetch((window.Online ? Online.getBackendUrl() : '') + path, request);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Erreur serveur');
    return data;
  }

  function fmtDate(value) {
    if (!value) return '—';
    const d = new Date(value);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  const FORMATS = {
    knockout: { label: 'Élimination directe', icon: '🏆' },
    arena: { label: 'Arena (rondes)', icon: '⚡' }
  };
  const STATUS = {
    upcoming: { label: 'À venir', cls: 'badge-blue' },
    live: { label: 'En cours', cls: 'badge-green' },
    finished: { label: 'Terminé', cls: 'badge-gold' }
  };

  const Tournaments = {
    root: null,
    list: [],
    filter: 'all',
    detail: null,
    loading: false,
    error: '',

    async render(sec) {
      this.root = sec;
      this.detail = null;
      this._shell();
      await this.load();
    },

    _shell() {
      this.root.innerHTML = `
        <div class="tournaments-page">
          <section class="tournaments-hero">
            <div>
              <span class="community-kicker">ARÈNE DES TOURNOIS</span>
              <h1>Créez votre tournoi.<br><em>Défiez la communauté.</em></h1>
              <p>Tournois gratuits ou réservés aux membres Pro, élimination directe ou arena : organisez vos compétitions en quelques clics.</p>
              <div class="tournaments-hero-actions">
                <button class="btn btn-primary btn-lg" id="btnCreateTournament">➕ Créer un tournoi</button>
                <button class="btn btn-secondary" id="btnRefreshTournaments">🔄 Actualiser</button>
              </div>
              <p class="tournaments-note">Gratuit : créer et rejoindre un tournoi standard. Pro : tournois privés/Pro et inscription aux tournois Pro.</p>
            </div>
            <div class="tournaments-hero-art" aria-hidden="true">♜</div>
          </section>
          <div class="tournament-tabs" role="tablist">
            ${[['all', 'Tous'], ['upcoming', 'À venir'], ['live', 'En cours'], ['finished', 'Terminés']].map(([k, label]) =>
              `<button class="tournament-tab ${this.filter === k ? 'active' : ''}" data-filter="${k}" role="tab">${label}</button>`
            ).join('')}
          </div>
          <div id="tournamentList" class="tournament-list">
            <div class="card center text-muted p-20">Chargement des tournois…</div>
          </div>
        </div>
      `;
      this.root.querySelector('#btnCreateTournament').addEventListener('click', () => this.openCreate());
      this.root.querySelector('#btnRefreshTournaments').addEventListener('click', () => this.load());
      this.root.querySelectorAll('.tournament-tab').forEach(btn => {
        btn.addEventListener('click', () => {
          this.filter = btn.dataset.filter;
          this.root.querySelectorAll('.tournament-tab').forEach(b => b.classList.toggle('active', b === btn));
          this._renderList();
        });
      });
    },

    async load() {
      this.loading = true;
      this.error = '';
      const box = this.root && this.root.querySelector('#tournamentList');
      if (box) box.innerHTML = '<div class="card center text-muted p-20">Chargement des tournois…</div>';
      try {
        const data = await api('/api/tournaments');
        this.list = data.tournaments || [];
      } catch (e) {
        this.error = e.message || 'Serveur indisponible';
        this.list = [];
      }
      this.loading = false;
      this._renderList();
    },

    _renderList() {
      const box = this.root && this.root.querySelector('#tournamentList');
      if (!box) return;
      if (this.error) {
        box.innerHTML = `<div class="card center p-20">
          <div style="font-size:40px">♜</div>
          <h3 class="mb-10">Tournois momentanément indisponibles</h3>
          <p class="text-muted mb-15">${esc(this.error)}. Vérifiez votre connexion au serveur multijoueur.</p>
          <button class="btn btn-secondary" id="retryTournaments">Réessayer</button>
        </div>`;
        const retry = box.querySelector('#retryTournaments');
        if (retry) retry.addEventListener('click', () => this.load());
        return;
      }
      const list = this.filter === 'all' ? this.list : this.list.filter(t => t.status === this.filter);
      if (!list.length) {
        box.innerHTML = `<div class="card center p-20">
          <div style="font-size:40px">🏟️</div>
          <h3 class="mb-10">Aucun tournoi ${this.filter === 'all' ? 'pour le moment' : 'dans cette catégorie'}</h3>
          <p class="text-muted mb-15">Créez le premier tournoi et invitez la communauté à vous rejoindre.</p>
          <button class="btn btn-primary" id="emptyCreateTournament">Créer un tournoi</button>
        </div>`;
        const btn = box.querySelector('#emptyCreateTournament');
        if (btn) btn.addEventListener('click', () => this.openCreate());
        return;
      }
      box.innerHTML = `<div class="tournament-grid">${list.map(t => this._card(t)).join('')}</div>`;
      box.querySelectorAll('[data-open-tournament]').forEach(el => {
        el.addEventListener('click', () => this.openDetail(parseInt(el.dataset.openTournament, 10)));
      });
    },

    _card(t) {
      const format = FORMATS[t.format] || FORMATS.knockout;
      const status = STATUS[t.status] || STATUS.upcoming;
      const isPro = t.entry_type === 'pro';
      return `
        <article class="tournament-card" data-open-tournament="${t.id}" tabindex="0" role="button">
          <div class="tournament-card-top">
            <span class="badge ${status.cls}">${status.label}</span>
            <span class="badge ${isPro ? 'badge-gold' : 'badge-green'}">${isPro ? '💎 Pro' : '✓ Gratuit'}</span>
          </div>
          <h3>${esc(t.name)}</h3>
          <p class="tournament-desc">${esc(t.description || 'Tournoi d’échecs Masterchessis.')}</p>
          <div class="tournament-meta">
            <span>${format.icon} ${format.label}</span>
            <span>⏱ ${t.time_control}${t.increment ? '+' + t.increment : ''} min</span>
            <span>👥 ${t.players_count || 0}/${t.max_players}</span>
          </div>
          <div class="tournament-card-foot">
            <span class="text-muted">${t.status === 'upcoming' ? 'Début : ' + fmtDate(t.starts_at) : 'Par ' + esc(t.creator_name || '—')}</span>
            <span class="tournament-open">Ouvrir →</span>
          </div>
        </article>
      `;
    },

    openCreate() {
      if (!logged()) {
        if (window.ChessUI) ChessUI.toast('Connectez-vous pour créer un tournoi.', 'info');
        if (window.Auth) Auth.openModal('login', { after: () => this.openCreate() });
        return;
      }
      const modal = document.createElement('div');
      modal.className = 'modal-overlay';
      const soon = new Date(Date.now() + 60 * 60 * 1000);
      const local = new Date(soon.getTime() - soon.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      modal.innerHTML = `
        <div class="card modal-content tournament-modal" role="dialog" aria-modal="true" style="max-width:560px;width:94vw">
          <div class="flex justify-between items-center mb-15">
            <h2 class="m-0">➕ Créer un tournoi</h2>
            <button class="btn btn-sm" id="closeCreateT" aria-label="Fermer">✖</button>
          </div>
          <div class="form-group">
            <label>Nom du tournoi</label>
            <input class="input" id="tName" maxlength="60" placeholder="Ex : Blitz du dimanche">
          </div>
          <div class="form-group">
            <label>Description (optionnel)</label>
            <textarea class="textarea" id="tDesc" rows="2" maxlength="500" placeholder="Règles, récompenses, ambiance…"></textarea>
          </div>
          <div class="grid grid-2 gap-10">
            <div class="form-group">
              <label>Format</label>
              <select class="select" id="tFormat">
                <option value="knockout">🏆 Élimination directe</option>
                <option value="arena">⚡ Arena (rondes)</option>
              </select>
            </div>
            <div class="form-group">
              <label>Accès</label>
              <select class="select" id="tEntry">
                <option value="free">✓ Gratuit pour tous</option>
                <option value="pro">💎 Réservé Pro</option>
              </select>
            </div>
            <div class="form-group">
              <label>Cadence (minutes)</label>
              <select class="select" id="tTime">
                <option value="3">3 min — Blitz</option>
                <option value="5">5 min — Blitz</option>
                <option value="10" selected>10 min — Rapide</option>
                <option value="15">15 min — Classique</option>
                <option value="30">30 min — Classique</option>
              </select>
            </div>
            <div class="form-group">
              <label>Incrément (secondes)</label>
              <select class="select" id="tInc">
                <option value="0" selected>0</option>
                <option value="2">2</option>
                <option value="5">5</option>
                <option value="10">10</option>
              </select>
            </div>
            <div class="form-group">
              <label>Nombre de joueurs max</label>
              <select class="select" id="tMax">
                <option value="4">4 joueurs</option>
                <option value="8" selected>8 joueurs</option>
                <option value="16">16 joueurs</option>
                <option value="32">32 joueurs</option>
              </select>
            </div>
            <div class="form-group">
              <label>Début prévu</label>
              <input class="input" type="datetime-local" id="tStart" value="${local}">
            </div>
          </div>
          <div class="alert alert-info mb-15" style="font-size:12px;padding:10px;border-radius:8px;background:rgba(91,157,255,.08);border:1px solid rgba(91,157,255,.3)">
            Les tournois Pro sont réservés aux membres Pro. Vous pouvez créer un tournoi gratuit sans abonnement.
          </div>
          <div class="flex gap-10 justify-end">
            <button class="btn" id="cancelCreateT">Annuler</button>
            <button class="btn btn-cta" id="submitCreateT">Créer le tournoi</button>
          </div>
          <div id="createTError" class="text-danger mt-10" style="font-size:12px;min-height:16px"></div>
        </div>
      `;
      document.body.appendChild(modal);
      const close = () => modal.remove();
      modal.querySelector('#closeCreateT').addEventListener('click', close);
      modal.querySelector('#cancelCreateT').addEventListener('click', close);
      modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
      modal.querySelector('#submitCreateT').addEventListener('click', async () => {
        const err = modal.querySelector('#createTError');
        err.textContent = '';
        const body = {
          name: modal.querySelector('#tName').value.trim(),
          description: modal.querySelector('#tDesc').value.trim(),
          format: modal.querySelector('#tFormat').value,
          entryType: modal.querySelector('#tEntry').value,
          timeControl: parseInt(modal.querySelector('#tTime').value, 10),
          increment: parseInt(modal.querySelector('#tInc').value, 10),
          maxPlayers: parseInt(modal.querySelector('#tMax').value, 10),
          startsAt: modal.querySelector('#tStart').value || null
        };
        if (body.name.length < 3) { err.textContent = 'Le nom doit contenir au moins 3 caractères.'; return; }
        const btn = modal.querySelector('#submitCreateT');
        btn.disabled = true;
        btn.textContent = 'Création…';
        try {
          const data = await api('/api/tournaments', { method: 'POST', body: JSON.stringify(body) });
          close();
          if (window.ChessUI) ChessUI.toast('Tournoi créé !', 'success');
          await this.load();
          if (data.tournament) this.openDetail(data.tournament.id);
        } catch (e) {
          err.textContent = e.message;
          btn.disabled = false;
          btn.textContent = 'Créer le tournoi';
        }
      });
    },

    async openDetail(id) {
      this.detail = null;
      this.root.innerHTML = '<div class="card center text-muted p-20">Chargement du tournoi…</div>';
      try {
        const data = await api('/api/tournaments/' + id);
        this.detail = data;
        this._renderDetail();
      } catch (e) {
        this.root.innerHTML = `<div class="card center p-20">
          <h3 class="mb-10">Tournoi introuvable</h3>
          <p class="text-muted mb-15">${esc(e.message)}</p>
          <button class="btn btn-secondary" id="backToTList">← Retour aux tournois</button>
        </div>`;
        this.root.querySelector('#backToTList').addEventListener('click', () => this.render(this.root));
      }
    },

    _renderDetail() {
      const data = this.detail;
      if (!data) return;
      const t = data.tournament;
      const players = data.players || [];
      const pairings = data.pairings || [];
      const format = FORMATS[t.format] || FORMATS.knockout;
      const status = STATUS[t.status] || STATUS.upcoming;
      const myName = String(me()).toLowerCase();
      const joined = players.some(p => String(p.username).toLowerCase() === myName);
      const isCreator = t.creator_name && String(t.creator_name).toLowerCase() === myName;
      const isAdmin = window.Storage && Storage.isAdmin();
      const canManage = isCreator || isAdmin;
      const rounds = {};
      for (const p of pairings) {
        const r = Number(p.round) || 1;
        (rounds[r] = rounds[r] || []).push(p);
      }

      const actionButtons = [];
      if (t.status === 'upcoming') {
        if (!joined) actionButtons.push(`<button class="btn btn-primary" id="btnJoinT">➕ S'inscrire (${t.entry_type === 'pro' ? '💎 Pro' : 'Gratuit'})</button>`);
        else actionButtons.push(`<button class="btn btn-secondary" id="btnLeaveT">Quitter le tournoi</button>`);
        if (canManage) actionButtons.push(`<button class="btn btn-cta" id="btnStartT">▶ Lancer le tournoi</button>`);
      }
      if (t.status === 'live' && t.format === 'arena' && canManage) {
        actionButtons.push(`<button class="btn btn-cta" id="btnNextRoundT">▶ Ronde suivante</button>`);
      }
      if (canManage) actionButtons.push(`<button class="btn btn-danger" id="btnDeleteT">Supprimer</button>`);
      actionButtons.push(`<button class="btn btn-secondary" id="btnRefreshDetailT">🔄 Rafraîchir</button>`);

      const bracketHtml = Object.keys(rounds).sort((a, b) => Number(a) - Number(b)).map(r => {
        const list = rounds[r];
        const title = t.format === 'knockout' ? (Number(r) === 1 ? 'Round 1' : 'Round ' + r) : 'Ronde ' + r;
        return `<div class="bracket-round">
          <h4>${title}</h4>
          ${list.map(p => this._pairingRow(t, p, myName)).join('')}
        </div>`;
      }).join('');

      this.root.innerHTML = `
        <div class="tournament-detail">
          <div class="tournament-detail-nav">
            <button class="btn btn-sm btn-secondary" id="backToTList">← Tous les tournois</button>
          </div>
          <header class="tournament-detail-head">
            <div>
              <div class="flex gap-8 items-center mb-10 flex-wrap">
                <span class="badge ${status.cls}">${status.label}</span>
                <span class="badge ${t.entry_type === 'pro' ? 'badge-gold' : 'badge-green'}">${t.entry_type === 'pro' ? '💎 Pro' : '✓ Gratuit'}</span>
                <span class="badge badge-blue">${format.icon} ${format.label}</span>
              </div>
              <h1>${esc(t.name)}</h1>
              <p class="text-secondary">${esc(t.description || 'Tournoi Masterchessis.')}</p>
              <div class="tournament-meta tournament-meta-lg">
                <span>⏱ ${t.time_control}${t.increment ? '+' + t.increment : ''} min</span>
                <span>👥 ${players.length}/${t.max_players} joueurs</span>
                <span>🎯 Organisé par ${esc(t.creator_name || '—')}</span>
                <span>📅 ${t.status === 'upcoming' ? fmtDate(t.starts_at) : 'Lancé'}</span>
              </div>
            </div>
            <div class="tournament-detail-actions">${actionButtons.join('')}</div>
          </header>

          ${t.status === 'finished' && t.winner_username ? `
            <div class="tournament-winner-card">
              <span style="font-size:34px">🏆</span>
              <div><span class="text-muted" style="font-size:12px;text-transform:uppercase">Vainqueur</span><h2 class="m-0">${esc(t.winner_username)}</h2></div>
            </div>` : ''}

          <div class="tournament-detail-grid">
            <section class="card">
              <h3 class="mb-15">👥 Participants (${players.length})</h3>
              ${players.length ? `<div class="tournament-players">${players.map((p, i) => `
                <div class="tournament-player ${p.eliminated ? 'eliminated' : ''}">
                  <span class="tournament-seed">${i + 1}</span>
                  <span class="tournament-player-name">${esc(p.username)} ${p.eliminated ? '· éliminé' : ''}</span>
                  <span class="badge badge-blue">${p.rating || 1200}</span>
                </div>`).join('')}</div>` : '<p class="text-muted">Aucun joueur inscrit pour l’instant.</p>'}
            </section>

            <section class="card">
              <h3 class="mb-15">⚔️ ${t.format === 'knockout' ? 'Tableau' : 'Rencontres'}</h3>
              ${bracketHtml || '<p class="text-muted">Les appariements apparaîtront dès le lancement du tournoi.</p>'}
            </section>
          </div>

          ${data.standings && data.standings.length ? `
            <section class="card mt-20">
              <h3 class="mb-15">📊 Classement Arena</h3>
              <div class="tournament-standings">
                ${data.standings.map((s, i) => `
                  <div class="tournament-standing">
                    <span class="tournament-seed">${i + 1}</span>
                    <span class="flex-1">${esc(s.player.username)}</span>
                    <span class="badge badge-gold">${s.points} pts</span>
                    <span class="text-muted">${s.played} parties</span>
                  </div>`).join('')}
              </div>
            </section>` : ''}
        </div>
      `;

      const bind = (id, fn) => {
        const el = this.root.querySelector('#' + id);
        if (el) el.addEventListener('click', fn);
      };
      bind('backToTList', () => this.render(this.root));
      bind('btnRefreshDetailT', () => this.openDetail(t.id));
      bind('btnJoinT', () => this.join(t.id));
      bind('btnLeaveT', () => this.leave(t.id));
      bind('btnStartT', () => this.start(t.id));
      bind('btnNextRoundT', () => this.nextRound(t.id));
      bind('btnDeleteT', () => this.remove(t.id));
      this.root.querySelectorAll('[data-play-pairing]').forEach(btn => {
        btn.addEventListener('click', () => {
          const pairing = pairings.find(p => Number(p.id) === Number(btn.dataset.playPairing));
          if (pairing) this.play(t, pairing);
        });
      });
    },

    _pairingRow(t, p, myName) {
      const white = p.white_username || 'En attente';
      const black = p.black_username || '—';
      const isMine = String(white).toLowerCase() === myName || String(black).toLowerCase() === myName;
      let result = '';
      if (p.status === 'bye') result = '<span class="badge badge-blue">Bye</span>';
      else if (p.result === '1-0') result = '<span class="badge badge-green">Blancs gagnent</span>';
      else if (p.result === '0-1') result = '<span class="badge badge-green">Noirs gagnent</span>';
      else if (p.result === '1/2-1/2') result = '<span class="badge badge-gold">Nulle</span>';
      else if (p.status === 'completed') result = '<span class="badge badge-green">Terminé</span>';
      else result = '<span class="badge badge-blue">À jouer</span>';
      const canPlay = t.status === 'live' && p.status === 'pending' && isMine && p.room_code && logged();
      return `
        <div class="pairing-row ${isMine ? 'mine' : ''}">
          <div class="pairing-players">
            <span>${esc(white)}</span>
            <span class="pairing-vs">vs</span>
            <span>${esc(black)}</span>
          </div>
          <div class="pairing-actions">
            ${result}
            ${canPlay ? `<button class="btn btn-sm btn-primary" data-play-pairing="${p.id}">▶ Jouer</button>` : ''}
          </div>
        </div>
      `;
    },

    async join(id) {
      if (!logged()) { if (window.Auth) Auth.openModal('login'); return; }
      try {
        await api('/api/tournaments/' + id + '/join', { method: 'POST' });
        if (window.ChessUI) ChessUI.toast('Inscription confirmée !', 'success');
        this.openDetail(id);
      } catch (e) {
        if (window.ChessUI) ChessUI.toast(e.message, 'error');
      }
    },

    async leave(id) {
      if (!confirm('Quitter ce tournoi ?')) return;
      try {
        await api('/api/tournaments/' + id + '/leave', { method: 'POST' });
        if (window.ChessUI) ChessUI.toast('Vous avez quitté le tournoi.', 'info');
        this.openDetail(id);
      } catch (e) {
        if (window.ChessUI) ChessUI.toast(e.message, 'error');
      }
    },

    async start(id) {
      if (!confirm('Lancer le tournoi et générer les appariements ?')) return;
      try {
        await api('/api/tournaments/' + id + '/start', { method: 'POST' });
        if (window.ChessUI) ChessUI.toast('Tournoi lancé !', 'success');
        this.openDetail(id);
      } catch (e) {
        if (window.ChessUI) ChessUI.toast(e.message, 'error');
      }
    },

    async nextRound(id) {
      try {
        await api('/api/tournaments/' + id + '/next-round', { method: 'POST' });
        if (window.ChessUI) ChessUI.toast('Nouvelle ronde générée !', 'success');
        this.openDetail(id);
      } catch (e) {
        if (window.ChessUI) ChessUI.toast(e.message, 'error');
      }
    },

    async remove(id) {
      if (!confirm('Supprimer définitivement ce tournoi ?')) return;
      try {
        await api('/api/tournaments/' + id + '/delete', { method: 'POST' });
        if (window.ChessUI) ChessUI.toast('Tournoi supprimé.', 'info');
        this.detail = null;
        this.render(this.root);
      } catch (e) {
        if (window.ChessUI) ChessUI.toast(e.message, 'error');
      }
    },

    async play(t, pairing) {
      if (!logged()) { if (window.Auth) Auth.openModal('login'); return; }
      if (!pairing.room_code) return;
      if (!window.Online) return;
      if (!Online.enterTournamentRoom) {
        if (window.ChessUI) ChessUI.toast('Module multijoueur non disponible.', 'error');
        return;
      }
      if (window.ChessUI) ChessUI.toast('Connexion à la salle du tournoi…', 'info', 2200);
      window.App.activeTournament = { tournamentId: t.id, pairingId: pairing.id };
      Online.onOpen = () => {
        if (window.App && App.currentRoute !== 'play') App.navigate('play');
        App.startGame('online', { time: t.time_control, increment: t.increment, online: Online });
        if (window.ChessUI) ChessUI.toast('La partie de tournoi commence !', 'success');
      };
      Online.onError = (err) => {
        if (window.ChessUI) ChessUI.toast('Erreur tournoi : ' + (err && err.message ? err.message : 'connexion'), 'error');
      };
      try {
        await Online.enterTournamentRoom(pairing.room_code, { time: t.time_control, inc: t.increment });
        if (Online.myColor === 'w' && !Online.connected) {
          if (window.ChessUI) ChessUI.toast('Salle créée. En attente de votre adversaire…', 'info', 2600);
        }
      } catch (e) {
        window.App.activeTournament = null;
        if (window.ChessUI) ChessUI.toast(e.message || 'Impossible de rejoindre la salle.', 'error');
      }
    },

    async reportResult(result) {
      const ctx = window.App && App.activeTournament;
      if (!ctx || !window.Online) return;
      window.App.activeTournament = null;
      const myName = me();
      const opp = Online.opponentName || 'Adversaire';
      const white = Online.myColor === 'w' ? myName : opp;
      const black = Online.myColor === 'w' ? opp : myName;
      const normalized = (result === '½-½' || result === '1/2-1/2') ? '1/2-1/2' : result;
      try {
        await api(`/api/tournaments/${ctx.tournamentId}/pairings/${ctx.pairingId}/result`, {
          method: 'POST',
          body: JSON.stringify({ result: normalized, whiteUsername: white, blackUsername: black })
        });
        if (window.ChessUI) ChessUI.toast('Résultat du tournoi enregistré.', 'success');
      } catch (e) {
        console.warn('Tournament result', e);
      }
    }
  };

  window.Tournaments = Tournaments;
})();
