/* ============================================================
   Masterchessis — coach.js
   Entraîneur personnel façon chess.com : avatar flottant, bulle
   de dialogue et synthèse vocale française (Web Speech API).

   Moteur vocal volontairement blindé car speechSynthesis est
   capricieux selon les navigateurs :
   - les voix arrivent en asynchrones (voiceschanged) ;
   - Chrome/Safari exigent un geste utilisateur avant de parler ;
   - Chrome coupe les longues phrases après ~15 s ;
   - certains navigateurs n'exposent aucune voix française.

   Stratégie : on parle toujours dans l'éventail d'un geste
   utilisateur (déverrouillage persistant), on découpe les textes
   en phrases courtes, on relance le moteur en tâche de fond et on
   affiche un statut clair dans l'interface.
   ============================================================ */
(function () {
  'use strict';

  const DEFAULTS = { enabled: true, voice: true, rate: 1, voiceURI: '', announceMoves: true };

  const TIPS = [
    'Avant chaque coup, demande-toi : quelles sont les menaces de mon adversaire ?',
    'Développe tes pièces vers le centre avant de lancer une attaque.',
    'Un cavalier au bord de l’échiquier est un cavalier qui dort.',
    'Dans les finales, active ton roi : c’est une pièce d’attaque.',
    'Échange les pièces quand tu es en avance matériel, pas quand tu attaques.',
    'Cherche toujours les clouages et les enfilades : ils paralysent l’adversaire.',
    'Après chaque partie, note une seule erreur à corriger. C’est plus efficace.',
    'Un pion passé doit être poussé : il menace de devenir une dame.',
    'Ne joue jamais un coup sans te demander ce qu’il change dans la position.',
    'Sécurise ton roi avant d’ouvrir le jeu : le roque est ton meilleur ami.',
    'Contrôle les cases centrales avec tes pions avant de sortir les pièces lourdes.',
    'Un clouage est plus fort qu’une fourchette : la pièce clouée ne peut plus bouger.',
    'En finale, la règle du carré te dit si un roi peut rattraper un pion passé.',
    'Deux tours actives valent souvent mieux qu’une dame passive en finale.',
    'Ne capture jamais automatiquement : vérifie d’abord ce que la capture t’apporte.'
  ];

  const FILE_NAMES = { a: 'a', b: 'bé', c: 'cé', d: 'dé', e: 'e', f: 'effe', g: 'gé', h: 'ache' };
  const RANK_NAMES = { 1: 'un', 2: 'deux', 3: 'trois', 4: 'quatre', 5: 'cinq', 6: 'six', 7: 'sept', 8: 'huit' };
  const PIECE_NAMES = { K: 'roi', Q: 'dame', R: 'tour', B: 'fou', N: 'cavalier', P: 'pion' };

  const Coach = {
    prefs: null,
    _voices: [],
    _voicesReady: false,
    _tipIdx: 0,
    _hideTimer: null,
    _sessionGreeted: false,
    _mounted: false,
    _unlocked: false,
    _blocked: false,
    _speaking: false,
    _runToken: 0,
    _queue: [],
    _pendingText: '',
    _keepAlive: null,

    init() {
      if (this._mounted) return;
      let stored = {};
      try { stored = Storage.get('coachPrefs', {}) || {}; } catch (e) { stored = {}; }
      this.prefs = Object.assign({}, DEFAULTS, stored);
      this._mount();
      this._loadVoices(true);
      this._watchVoices();
      this._bindUnlock();
      this._updateVoiceStatus();
      setTimeout(() => this.greet(), 1200);
    },

    /* ------------------------------ UI ------------------------------ */
    _mount() {
      if (document.getElementById('coachWidget')) { this._mounted = true; return; }
      const wrap = document.createElement('div');
      wrap.className = 'coach-widget';
      wrap.id = 'coachWidget';
      wrap.innerHTML = `
        <div class="coach-panel" id="coachPanel" role="dialog" aria-label="Coach vocal">
          <div class="coach-panel-head">
            <div class="coach-panel-avatar">🧙‍♂️</div>
            <div class="coach-panel-id">
              <b>Coach Masterchess</b>
              <small>Entraîneur vocal</small>
            </div>
            <button class="coach-panel-close" id="coachPanelClose" type="button" aria-label="Fermer">✕</button>
          </div>
          <p class="coach-panel-msg" id="coachPanelMsg">Salut, moi c’est ton coach. Je t’accompagne pendant les leçons, les puzzles et les parties.</p>
          <div class="coach-voice-status" id="coachVoiceStatus" role="status" aria-live="polite">Voix prête.</div>
          <label class="coach-switch">
            <input type="checkbox" id="coachVoiceToggle">
            <span>Voix activée</span>
          </label>
          <label class="coach-switch">
            <input type="checkbox" id="coachAnnounceToggle">
            <span>Annoncer les coups de l’adversaire</span>
          </label>
          <div class="coach-setting">
            <label for="coachRate">Débit <span id="coachRateVal">1.0×</span></label>
            <input type="range" id="coachRate" min="0.7" max="1.3" step="0.05">
          </div>
          <div class="coach-setting">
            <label for="coachVoiceSelect">Voix française</label>
            <select id="coachVoiceSelect" class="input"></select>
          </div>
          <div class="coach-panel-actions">
            <button class="btn btn-sm btn-primary" id="coachEnable" type="button">🔊 Activer la voix</button>
            <button class="btn btn-sm" id="coachTest" type="button">🧪 Tester</button>
            <button class="btn btn-sm" id="coachTipBtn" type="button">💡 Conseil</button>
          </div>
          <p class="coach-note">Le coach s’exprime à voix haute en français. Astuce : un clic sur le site débloque la voix si votre navigateur la bloque au démarrage.</p>
        </div>
        <div class="coach-float-bubble" id="coachFloatBubble" role="status" aria-live="polite">
          <span id="coachFloatText"></span>
          <button class="coach-float-close" id="coachFloatClose" type="button" aria-label="Fermer le message">✕</button>
        </div>
        <button class="coach-fab" id="coachFab" type="button" aria-label="Ouvrir le coach vocal" title="Coach vocal" aria-expanded="false">
          <span class="coach-fab-avatar">🧙‍♂️</span>
          <span class="coach-fab-wave" aria-hidden="true"><i></i><i></i><i></i></span>
          <span class="coach-fab-mute" id="coachFabMute" aria-hidden="true">🔇</span>
        </button>
      `;
      document.body.appendChild(wrap);
      this._mounted = true;
      this.el = wrap;
      this.panel = wrap.querySelector('#coachPanel');
      this.bubble = wrap.querySelector('#coachFloatBubble');
      this.bubbleText = wrap.querySelector('#coachFloatText');
      this.panelMsg = wrap.querySelector('#coachPanelMsg');
      this.fab = wrap.querySelector('#coachFab');
      this.statusEl = wrap.querySelector('#coachVoiceStatus');
      this.muteBadge = wrap.querySelector('#coachFabMute');

      wrap.querySelector('#coachFab').addEventListener('click', () => {
        this._unlockFromGesture();
        this.togglePanel();
      });
      wrap.querySelector('#coachPanelClose').addEventListener('click', () => this.closePanel());
      wrap.querySelector('#coachFloatClose').addEventListener('click', () => this.hideBubble());
      wrap.querySelector('#coachEnable').addEventListener('click', () => {
        this.setPrefs({ voice: true });
        this._unlockFromGesture(true);
        this.say('Parfait, la voix est active. Ensemble, on va progresser aux échecs.', { speak: true, ms: 6000 });
      });
      wrap.querySelector('#coachTest').addEventListener('click', () => {
        this.setPrefs({ voice: true });
        this._unlockFromGesture(true);
        this.say('Bonjour ! Je suis ton coach. Ensemble, on va progresser aux échecs.', { speak: true, ms: 6000 });
      });
      wrap.querySelector('#coachTipBtn').addEventListener('click', () => {
        this.say(this.nextTip(), { speak: true, ms: 8000 });
      });

      const voiceToggle = wrap.querySelector('#coachVoiceToggle');
      voiceToggle.checked = this.prefs.voice !== false;
      voiceToggle.addEventListener('change', () => {
        this.prefs.voice = voiceToggle.checked;
        if (!this.prefs.voice) this.stop();
        this._save();
        this._updateVoiceStatus();
      });

      const announceToggle = wrap.querySelector('#coachAnnounceToggle');
      announceToggle.checked = this.prefs.announceMoves !== false;
      announceToggle.addEventListener('change', () => {
        this.prefs.announceMoves = announceToggle.checked;
        this._save();
      });

      const rate = wrap.querySelector('#coachRate');
      rate.value = this.prefs.rate || 1;
      wrap.querySelector('#coachRateVal').textContent = Number(rate.value).toFixed(1) + '×';
      rate.addEventListener('input', () => {
        this.prefs.rate = parseFloat(rate.value) || 1;
        wrap.querySelector('#coachRateVal').textContent = this.prefs.rate.toFixed(1) + '×';
        this._save();
      });
      rate.addEventListener('change', () => {
        this.say('Voilà pour le débit.', { speak: true, ms: 2500 });
      });

      const voiceSelect = wrap.querySelector('#coachVoiceSelect');
      voiceSelect.addEventListener('change', () => {
        this.prefs.voiceURI = voiceSelect.value;
        this._save();
        this.say('Voix choisie. On continue !', { speak: true, ms: 3000 });
      });
      this.voiceSelect = voiceSelect;
      this._populateVoices();
    },

    togglePanel() {
      if (!this.panel) return;
      const open = this.panel.classList.toggle('open');
      if (this.fab) this.fab.setAttribute('aria-expanded', open ? 'true' : 'false');
    },

    closePanel() {
      if (this.panel) this.panel.classList.remove('open');
      if (this.fab) this.fab.setAttribute('aria-expanded', 'false');
    },

    /* ------------------------------ Messages ------------------------------ */
    say(text, opts) {
      if (!text) return;
      opts = opts || {};
      const clean = String(text);
      if (this.bubbleText) this.bubbleText.textContent = clean;
      if (this.panelMsg) this.panelMsg.textContent = clean;
      if (this.bubble) {
        this.bubble.classList.add('show');
        this.bubble.dataset.mood = opts.mood || 'info';
      }
      if (this._hideTimer) clearTimeout(this._hideTimer);
      if (opts.sticky !== true) {
        this._hideTimer = setTimeout(() => this.hideBubble(), opts.ms || 7000);
      }
      if (opts.speak !== false) this.speak(clean);
    },

    hideBubble() {
      if (this.bubble) this.bubble.classList.remove('show');
      if (this._hideTimer) { clearTimeout(this._hideTimer); this._hideTimer = null; }
    },

    nextTip() {
      this._tipIdx = (this._tipIdx + 1) % TIPS.length;
      return TIPS[this._tipIdx];
    },

    greet() {
      if (this._sessionGreeted) return;
      this._sessionGreeted = true;
      try { if (sessionStorage.getItem('coachGreeted') === '1') return; sessionStorage.setItem('coachGreeted', '1'); } catch (e) {}
      const hour = new Date().getHours();
      const hello = hour < 12 ? 'Bonjour' : hour < 18 ? 'Bon après-midi' : 'Bonsoir';
      let streak = 0;
      try { streak = Storage.getStreak().count || 0; } catch (e) {}
      const suffix = streak > 1 ? ` Série de ${streak} jours, continue !` : ' Prêt à progresser aujourd’hui ?';
      const text = `${hello} ! Moi c’est ton coach.${suffix} Choisis une leçon, un puzzle ou une partie, je te suis.`;
      // On affiche le message tout de suite, la voix partira au premier geste
      // si le navigateur la bloque au chargement.
      this.say(text, { speak: true, ms: 9000 });
      if (!this._unlocked) this._updateVoiceStatus();
    },

    /* ------------------- Déverrouillage de la voix ------------------- */
    _bindUnlock() {
      if (this._unlockBound) return;
      this._unlockBound = true;
      this._gestureHandler = () => {
        this._unlockFromGesture();
        // On garde les écouteurs : un second geste peut être nécessaire
        // sur certains navigateurs mobiles. On les retire après succès.
      };
      document.addEventListener('pointerdown', this._gestureHandler, true);
      document.addEventListener('keydown', this._gestureHandler, true);
      document.addEventListener('touchstart', this._gestureHandler, true);
    },

    _unlockFromGesture(force) {
      if (!this.prefs || this.prefs.voice === false) return;
      const synth = window.speechSynthesis;
      if (!synth) return;
      // Tout doit se faire de façon synchrone dans le geste : c'est la
      // règle imposée par Chrome et surtout par Safari sur iOS.
      if (this._pendingText) {
        const pending = this._pendingText;
        this._pendingText = '';
        this._unlocked = true;
        this._blocked = false;
        this.speak(pending);
      } else if (!this._unlocked || force) {
        try {
          // Une utterance inaudible « réveille » le moteur sans bruit.
          const u = new SpeechSynthesisUtterance(' ');
          u.volume = 0;
          u.lang = 'fr-FR';
          synth.speak(u);
          if (synth.resume) synth.resume();
        } catch (e) {}
        this._unlocked = true;
        this._blocked = false;
      }
      this._updateVoiceStatus();
    },

    /* ------------------------------ Voix ------------------------------ */
    _watchVoices() {
      const synth = window.speechSynthesis;
      if (!synth) return;
      try {
        if (typeof synth.onvoiceschanged !== 'undefined') {
          synth.onvoiceschanged = () => this._loadVoices(false);
        }
      } catch (e) {}
      // Certains moteurs ne déclenchent jamais voiceschanged : on relit
      // la liste quelques fois au démarrage.
      let tries = 0;
      const retry = () => {
        if (this._voicesReady || tries >= 8) return;
        tries++;
        this._loadVoices(false);
        if (!this._voicesReady) setTimeout(retry, 350);
      };
      setTimeout(retry, 350);
    },

    _loadVoices(initial) {
      if (!window.speechSynthesis) { this._voices = []; this._updateVoiceStatus(); return; }
      let list = [];
      try { list = window.speechSynthesis.getVoices() || []; } catch (e) { list = []; }
      if (list.length) {
        this._voices = list;
        this._voicesReady = true;
      } else if (initial) {
        this._voices = list;
      }
      this._populateVoices();
      this._updateVoiceStatus();
    },

    _frVoices() {
      const norm = (v) => ((v.lang || '') + ' ' + (v.name || '')).toLowerCase();
      const fr = this._voices.filter(v => /^fr([-_]|$)/i.test(v.lang || '') || /français|french|fr[-_]fr/i.test(norm(v)));
      return fr.length ? fr : this._voices;
    },

    _populateVoices() {
      if (!this.voiceSelect) return;
      const list = this._frVoices();
      const current = this.prefs.voiceURI || '';
      const options = ['<option value="">Automatique (français)</option>'];
      list.forEach(v => {
        const selected = v.voiceURI === current ? ' selected' : '';
        const tag = v.localService === false ? ' ☁' : '';
        options.push(`<option value="${this._escapeAttr(v.voiceURI)}"${selected}>${this._escapeAttr(v.name)} — ${this._escapeAttr(v.lang)}${tag}</option>`);
      });
      this.voiceSelect.innerHTML = options.join('');
      if (current && !list.some(v => v.voiceURI === current)) this.voiceSelect.value = '';
    },

    _escapeAttr(s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    },

    _pickVoice() {
      const list = this._frVoices();
      if (!list.length) return null;
      if (this.prefs.voiceURI) {
        const chosen = list.find(v => v.voiceURI === this.prefs.voiceURI);
        if (chosen) return chosen;
      }
      // Préférer une voix française locale (fonctionne hors-ligne et
      // sans coupure réseau), puis une voix fr-FR, puis la première.
      return list.find(v => /^fr([-_])?FR/i.test(v.lang || '') && v.localService)
        || list.find(v => /^fr([-_])?FR/i.test(v.lang || ''))
        || list.find(v => /^fr([-_]|$)/i.test(v.lang || ''))
        || list[0];
    },

    _chunkText(text) {
      const clean = String(text)
        .replace(/\s+/g, ' ')
        .replace(/[“”«»]/g, '"')
        .trim();
      if (!clean) return [];
      // Protège les nombres décimaux (« +1.2 ») pour ne pas couper au point.
      const guarded = clean.replace(/(\d)\.(\d)/g, '$1\u0001$2');
      // Découpe aux fins de phrases puis regroupe pour rester sous ~160
      // caractères : Chrome coupe les utterances longues après ~15 s.
      const sentences = guarded.match(/[^.!?…]+[.!?…]*/g) || [guarded];
      const chunks = [];
      let current = '';
      sentences.forEach(sentence => {
        const s = sentence.trim();
        if (!s) return;
        if ((current + ' ' + s).trim().length > 160 && current) {
          chunks.push(current.trim());
          current = s;
        } else {
          current = (current + ' ' + s).trim();
        }
      });
      if (current) chunks.push(current.trim());
      // Sécurité : une phrase unique trop longue est redécoupée.
      return chunks.flatMap(c => {
        if (c.length <= 180) return [c];
        const parts = [];
        for (let i = 0; i < c.length; i += 160) parts.push(c.slice(i, i + 160));
        return parts;
      }).map(c => c.replace(/\u0001/g, '.'));
    },

    speak(text) {
      if (!text) return;
      if (!this.prefs || this.prefs.voice === false) return;
      const synth = window.speechSynthesis;
      if (!synth || typeof window.SpeechSynthesisUtterance === 'undefined') {
        this._updateVoiceStatus();
        return;
      }
      this._lastText = String(text);
      const chunks = this._chunkText(text);
      if (!chunks.length) return;

      // Nouvelle prise de parole : on invalide les callbacks en cours
      // puis on coupe l'utterance précédente pour éviter le chevauchement.
      this._runToken++;
      this._stopKeepAlive();
      this._speaking = false;
      try {
        if (synth.speaking || synth.pending) synth.cancel();
      } catch (e) {}
      this._queue = chunks;
      this._pendingText = String(text);

      // Toujours tenter : sur beaucoup de navigateurs desktop, parler
      // sans geste fonctionne. Si c'est refusé, on garde le texte en
      // attente pour le premier geste utilisateur.
      this._speakQueue();
      this._updateVoiceStatus();
    },

    _speakQueue() {
      const synth = window.speechSynthesis;
      if (!synth) return;
      if (!this._queue.length) {
        this._finishSpeech();
        return;
      }
      const token = this._runToken;
      const chunk = this._queue.shift();
      try {
        const u = new SpeechSynthesisUtterance(chunk);
        u.lang = 'fr-FR';
        u.rate = Math.min(1.5, Math.max(0.6, Number(this.prefs.rate) || 1));
        u.pitch = 1.05;
        u.volume = 1;
        const voice = this._pickVoice();
        if (voice) u.voice = voice;

        u.onstart = () => {
          if (token !== this._runToken) return;
          this._speaking = true;
          this._unlocked = true;
          this._blocked = false;
          this._pendingText = '';
          if (this.fab) this.fab.classList.add('speaking');
          this._startKeepAlive();
          this._updateVoiceStatus();
        };
        u.onend = () => {
          if (token !== this._runToken) return;
          if (this.fab) this.fab.classList.remove('speaking');
          this._speaking = false;
          // Relance le morceau suivant de la même intervention.
          this._speakQueue();
        };
        u.onerror = (ev) => {
          if (token !== this._runToken) return;
          if (this.fab) this.fab.classList.remove('speaking');
          this._speaking = false;
          const err = ev && ev.error;
          if (err === 'interrupted' || err === 'canceled') return;
          if (err === 'not-allowed') {
            this._blocked = true;
            this._unlocked = false;
            this._pendingText = this._lastText || '';
            this._updateVoiceStatus();
            return;
          }
          // voix indisponible / réseau : on ne bloque pas l'interface.
          this._updateVoiceStatus(err);
        };

        if (synth.paused) { try { synth.resume(); } catch (e) {} }
        synth.speak(u);
      } catch (e) {
        this._finishSpeech();
      }
    },

    _startKeepAlive() {
      this._stopKeepAlive();
      const synth = window.speechSynthesis;
      if (!synth) return;
      // Contourne la coupure de Chrome (~15 s) sans hacher les phrases.
      this._keepAlive = setInterval(() => {
        try {
          if (synth.speaking && !synth.paused) {
            synth.pause();
            synth.resume();
          }
        } catch (e) {}
      }, 9000);
    },

    _stopKeepAlive() {
      if (this._keepAlive) { clearInterval(this._keepAlive); this._keepAlive = null; }
    },

    _finishSpeech() {
      this._stopKeepAlive();
      if (this.fab) this.fab.classList.remove('speaking');
      this._speaking = false;
      this._updateVoiceStatus();
    },

    stop() {
      this._runToken++;
      this._queue = [];
      this._pendingText = '';
      try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) {}
      this._finishSpeech();
    },

    _updateVoiceStatus(errorType) {
      if (!this.statusEl) return;
      let text = '';
      let cls = '';
      if (this.prefs && this.prefs.voice === false) {
        text = 'Voix désactivée.';
        cls = 'muted';
      } else if (!window.speechSynthesis) {
        text = 'Synthèse vocale non prise en charge par ce navigateur.';
        cls = 'unavailable';
      } else if (errorType === 'network') {
        text = 'Voix en ligne indisponible. Choisissez une voix locale.';
        cls = 'warn';
      } else if (errorType === 'voice-unavailable' || errorType === 'language-unavailable') {
        text = 'Aucune voix française disponible sur cet appareil.';
        cls = 'warn';
      } else if (this._blocked) {
        text = 'Cliquez ici ou sur « Activer la voix » pour autoriser le son.';
        cls = 'warn';
      } else if (this._speaking) {
        text = 'Le coach parle…';
        cls = 'speaking';
      } else if (this._unlocked) {
        text = 'Voix prête.';
        cls = 'ready';
      } else {
        text = 'Cliquez pour activer la voix du coach.';
        cls = 'idle';
      }
      this.statusEl.textContent = text;
      this.statusEl.dataset.state = cls;
      const muted = (this.prefs && this.prefs.voice === false) || this._blocked || !window.speechSynthesis
        || (!this._unlocked && this.prefs && this.prefs.voice !== false);
      if (this.muteBadge) this.muteBadge.style.display = muted ? 'grid' : 'none';
      if (this.fab) this.fab.classList.toggle('voice-blocked', !!this._blocked);
    },

    /* ---------------------- Annonces de jeu ---------------------- */
    _spokenSquare(sq) {
      if (!sq || sq.length < 2) return sq || '';
      return (FILE_NAMES[sq[0]] || sq[0]) + ' ' + (RANK_NAMES[sq[1]] || sq[1]);
    },

    describeMove(san) {
      if (!san) return '';
      let s = String(san).trim();
      let end = '';
      if (s.includes('#')) { end = ' échec et mat'; s = s.replace('#', ''); }
      else if (s.includes('+')) { end = ' échec'; s = s.replace(/\+/g, ''); }
      if (s === 'O-O' || s === '0-0') return 'petit roque' + end;
      if (s === 'O-O-O' || s === '0-0-0') return 'grand roque' + end;
      const promo = s.match(/=([QRBN])/);
      if (promo) s = s.replace('=' + promo[1], '');
      const pieceLetter = PIECE_NAMES[s[0]] ? s[0] : null;
      let body = pieceLetter ? s.slice(1) : s;
      let out = pieceLetter ? PIECE_NAMES[pieceLetter] : 'pion';
      const capture = body.includes('x');
      body = body.replace('x', '');
      const square = body.match(/([a-h][1-8])$/);
      const origin = square ? body.slice(0, body.length - 2) : body;
      if (origin) out += ' ' + this._spokenSquare(origin).split(' ')[0];
      if (capture) {
        out += ' prend ' + (square ? this._spokenSquare(square[1]) : '');
      } else {
        out += ' va en ' + (square ? this._spokenSquare(square[1]) : '');
      }
      if (promo) out += ', promotion ' + PIECE_NAMES[promo[1]];
      return out.replace(/\s+/g, ' ').trim() + end;
    },

    announceMove(san, opts) {
      opts = opts || {};
      if (!this.prefs) return;
      if (opts.opponent && this.prefs.announceMoves === false) return;
      const desc = this.describeMove(san);
      if (!desc) return;
      const prefix = opts.opponent ? 'Coup adverse : ' : '';
      this.say(prefix + desc + '.', { speak: true, ms: opts.ms || 4500, mood: opts.mood });
    },

    announceEval(scoreText, bestSan) {
      const parts = [];
      if (scoreText) parts.push('Évaluation ' + scoreText + '.');
      if (bestSan) parts.push('Meilleur coup : ' + this.describeMove(bestSan) + '.');
      if (!parts.length) return;
      this.say(parts.join(' '), { speak: true, ms: 6000 });
    },

    /* ------------------------------ Contexte ------------------------------ */
    onLessonStep(text) {
      if (text) this.say(text, { speak: true, ms: 9000 });
    },
    onLessonSuccess(text) {
      this.say(text || 'Excellent coup ! Tu appliques parfaitement l’idée de la leçon.', { speak: true, mood: 'success', ms: 6500 });
    },
    onLessonError(hint) {
      this.say(hint ? 'Pas tout à fait. ' + hint : 'Pas tout à fait. Observe les pièces non défendues et réessaie.', { speak: true, mood: 'warn', ms: 7000 });
    },
    onPuzzleSolved(eloGain, streak) {
      const parts = ['Bravo, puzzle résolu !'];
      if (eloGain) parts.push(`Plus ${eloGain} points Elo.`);
      if (streak > 1) parts.push(`Série de ${streak} !`);
      this.say(parts.join(' '), { speak: true, mood: 'success', ms: 5500 });
    },
    onPuzzleFailed(solution) {
      this.say('Raté cette fois. La solution était ' + solution + '. Revois le motif, c’est comme ça qu’on progresse.', { speak: true, mood: 'warn', ms: 8000 });
    },
    onMove(text) {
      this.say(text, { speak: true, ms: 5000 });
    },

    setPrefs(patch) {
      if (!this.prefs) return;
      Object.assign(this.prefs, patch || {});
      if (this.prefs.voice === false) this.stop();
      this._save();
      if (this.el) {
        const vt = this.el.querySelector('#coachVoiceToggle');
        const at = this.el.querySelector('#coachAnnounceToggle');
        if (vt) vt.checked = this.prefs.voice !== false;
        if (at) at.checked = this.prefs.announceMoves !== false;
      }
      this._updateVoiceStatus();
    },

    testVoice() {
      this.setPrefs({ voice: true });
      this._unlockFromGesture(true);
      this.say('Test de la voix du coach : un, deux, trois. Si vous m’entendez, tout fonctionne !', { speak: true, ms: 6000 });
    },

    _save() {
      try { Storage.set('coachPrefs', this.prefs); } catch (e) {}
    }
  };

  window.Coach = Coach;
})();
