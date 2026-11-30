/* ============================================================
   Masterchessis — coach.js
   Entraîneur personnel façon chess.com : avatar flottant, bulle
   de dialogue et synthèse vocale (Web Speech API, français).
   Utilisé par les leçons, les puzzles et les parties.
   ============================================================ */
(function () {
  'use strict';

  const DEFAULTS = { enabled: true, voice: true, rate: 1, voiceURI: '' };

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
    'Sécurise ton roi avant d’ouvrir le jeu : le roque est ton meilleur ami.'
  ];

  const Coach = {
    prefs: null,
    _voices: [],
    _tipIdx: 0,
    _hideTimer: null,
    _sessionGreeted: false,

    init() {
      if (this._mounted) return;
      let stored = {};
      try { stored = Storage.get('coachPrefs', {}) || {}; } catch (e) { stored = {}; }
      this.prefs = Object.assign({}, DEFAULTS, stored);
      this._mount();
      this._loadVoices();
      if (typeof window.speechSynthesis !== 'undefined' && window.speechSynthesis) {
        try {
          window.speechSynthesis.onvoiceschanged = () => this._loadVoices();
        } catch (e) {}
      }
      // Certains navigateurs bloquent la voix avant une interaction :
      // on rejoue le dernier message au premier geste si nécessaire.
      const unlock = () => {
        if (!this._spokeOk && this._lastText) this.speak(this._lastText);
        window.removeEventListener('pointerdown', unlock);
        window.removeEventListener('keydown', unlock);
      };
      window.addEventListener('pointerdown', unlock);
      window.addEventListener('keydown', unlock);
      setTimeout(() => this.greet(), 1600);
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
          <label class="coach-switch">
            <input type="checkbox" id="coachVoiceToggle">
            <span>Voix activée</span>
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
            <button class="btn btn-sm btn-primary" id="coachTest" type="button">🔊 Tester la voix</button>
            <button class="btn btn-sm" id="coachTipBtn" type="button">💡 Nouveau conseil</button>
          </div>
          <p class="coach-note">Le coach s’exprime à voix haute en français. Votre navigateur choisit la meilleure voix disponible.</p>
        </div>
        <div class="coach-float-bubble" id="coachFloatBubble" role="status" aria-live="polite">
          <span id="coachFloatText"></span>
          <button class="coach-float-close" id="coachFloatClose" type="button" aria-label="Fermer le message">✕</button>
        </div>
        <button class="coach-fab" id="coachFab" type="button" aria-label="Ouvrir le coach vocal" title="Coach vocal">
          <span class="coach-fab-avatar">🧙‍♂️</span>
          <span class="coach-fab-wave" aria-hidden="true"><i></i><i></i><i></i></span>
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

      wrap.querySelector('#coachFab').addEventListener('click', () => this.togglePanel());
      wrap.querySelector('#coachPanelClose').addEventListener('click', () => this.closePanel());
      wrap.querySelector('#coachFloatClose').addEventListener('click', () => this.hideBubble());
      wrap.querySelector('#coachTest').addEventListener('click', () => {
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
      });

      const rate = wrap.querySelector('#coachRate');
      rate.value = this.prefs.rate || 1;
      wrap.querySelector('#coachRateVal').textContent = Number(rate.value).toFixed(1) + '×';
      rate.addEventListener('input', () => {
        this.prefs.rate = parseFloat(rate.value) || 1;
        wrap.querySelector('#coachRateVal').textContent = this.prefs.rate.toFixed(1) + '×';
        this._save();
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
      this.fab.setAttribute('aria-expanded', open ? 'true' : 'false');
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
      this.say(`${hello} ! Moi c’est ton coach.${suffix} Choisis une leçon, un puzzle ou une partie, je te suis.`, { speak: true, ms: 9000 });
    },

    /* ------------------------------ Voix ------------------------------ */
    _loadVoices() {
      this._voices = [];
      try {
        this._voices = window.speechSynthesis ? (window.speechSynthesis.getVoices() || []) : [];
      } catch (e) { this._voices = []; }
      this._populateVoices();
    },

    _frVoices() {
      const fr = this._voices.filter(v => /^fr(-|_|$)/i.test(v.lang || '') || /français|french/i.test(v.name || ''));
      return fr.length ? fr : this._voices;
    },

    _populateVoices() {
      if (!this.voiceSelect) return;
      const list = this._frVoices();
      const current = this.prefs.voiceURI || '';
      const options = ['<option value="">Automatique (français)</option>'];
      list.forEach(v => {
        const selected = v.voiceURI === current ? ' selected' : '';
        options.push(`<option value="${v.voiceURI}"${selected}>${v.name} — ${v.lang}</option>`);
      });
      this.voiceSelect.innerHTML = options.join('');
      if (current && !list.some(v => v.voiceURI === current)) this.voiceSelect.value = '';
    },

    speak(text) {
      if (!text) return;
      if (!this.prefs || this.prefs.voice === false) return;
      const synth = window.speechSynthesis;
      if (!synth || typeof window.SpeechSynthesisUtterance === 'undefined') return;
      try {
        this._lastText = String(text);
        synth.cancel();
        const u = new SpeechSynthesisUtterance(String(text));
        u.lang = 'fr-FR';
        u.rate = Math.min(1.4, Math.max(0.6, Number(this.prefs.rate) || 1));
        u.pitch = 1.05;
        u.volume = 1;
        const list = this._frVoices();
        let voice = null;
        if (this.prefs.voiceURI) voice = list.find(v => v.voiceURI === this.prefs.voiceURI);
        if (!voice) voice = list.find(v => /^fr(-|_|$)/i.test(v.lang || '')) || list[0];
        if (voice) u.voice = voice;
        if (this.fab) this.fab.classList.add('speaking');
        u.onstart = () => { this._spokeOk = true; };
        u.onend = () => { if (this.fab) this.fab.classList.remove('speaking'); };
        u.onerror = () => { if (this.fab) this.fab.classList.remove('speaking'); };
        synth.speak(u);
      } catch (e) {
        if (this.fab) this.fab.classList.remove('speaking');
      }
    },

    stop() {
      try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) {}
      if (this.fab) this.fab.classList.remove('speaking');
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

    _save() {
      try { Storage.set('coachPrefs', this.prefs); } catch (e) {}
    }
  };

  window.Coach = Coach;
})();
