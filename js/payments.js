/* ============================================================
   Masterchessis — payments.js
   Abonnement Pro : tarifs clairs, paiement PayPal / carte bancaire
   et virement UBA. Les demandes sont vérifiées par l'administrateur.

   ⚙️ CONFIGURATION PROPRIÉTAIRE DU SITE
   - PayPal : compte princewando7@gmail.com
   - UBA : renseignez le titulaire et le numéro de compte ci-dessous.
   ============================================================ */
(function () {
  'use strict';

  const CONFIG = {
    paypalEmail: 'princewando7@gmail.com',
    paypalMe: 'https://www.paypal.com/paypalme/princewando7',
    paypalCheckout: 'https://www.paypal.com/cgi-bin/webscr?cmd=_xclick',
    bank: {
      enabled: false,
      bankName: 'UBA (United Bank for Africa)',
      holder: 'À renseigner (titulaire du compte)',
      account: 'À renseigner (numéro de compte)',
      swift: '',
      note: 'Virement ou dépôt sur le compte UBA. Indiquez votre pseudo dans le motif.'
    }
  };

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const token = () => localStorage.getItem('masterchess_jwt') || '';
  const logged = () => !!token();
  const user = () => (window.Storage ? Storage.getProfile() : {});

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

  const PLANS = {
    monthly: { id: 'monthly', label: 'Mensuel', price: 1, period: '/mois', note: '~2 800 FC', badge: '' },
    yearly: { id: 'yearly', label: 'Annuel', price: 10, period: '/an', note: 'Meilleure offre · -20%', badge: '-20%' }
  };

  const FREE_FEATURES = [
    'Parties contre l’IA (10 niveaux)',
    'Multijoueur, amis et communauté',
    'Puzzles tactiques et puzzle du jour',
    'Leçons débutant et ouvertures de base',
    'Analyse standard (profondeur 10)',
    'Tournois gratuits + création gratuite'
  ];
  const PRO_FEATURES = [
    'Tout le gratuit, sans limite',
    'Analyse Pro (profondeur 18+)',
    'Bilan de partie Pro après chaque match',
    'Puzzles illimités et Puzzle Rush avancé',
    'Leçons intermédiaires et avancées',
    'Créer et jouer les tournois Pro 💎',
    'Badge Pro, zéro publicité, accès prioritaire'
  ];

  const Payments = {
    plans: PLANS,
    config: CONFIG,
    state: { plan: 'yearly', method: 'paypal', payments: [] },

    async openPricing() {
      if (window.Storage && Storage.isPro() && !Storage.isAdmin()) {
        if (window.ChessUI) ChessUI.toast('Vous êtes déjà membre Pro. Merci pour votre soutien ! 💎', 'success');
      }
      this.close();
      const modal = document.createElement('div');
      modal.className = 'modal-overlay pricing-overlay';
      modal.id = 'pricingModal';
      modal.innerHTML = `
        <div class="pricing-modal" role="dialog" aria-modal="true" aria-label="Abonnement Masterchessis Pro">
          <button class="pricing-close" id="pricingClose" aria-label="Fermer">✕</button>
          <header class="pricing-hero">
            <span class="community-kicker">MASTERCHESSIS PRO</span>
            <h2>Progressez plus vite.<br><em>Soutenez le club.</em></h2>
            <p>Le jeu, les puzzles et les tournois gratuits restent gratuits. Pro débloque les outils avancés et les compétitions Pro.</p>
          </header>

          <div class="pricing-grid">
            <section class="pricing-column free">
              <div class="pricing-column-head">
                <span class="pricing-badge">GRATUIT</span>
                <div class="pricing-price">0$ <small>pour toujours</small></div>
              </div>
              <ul>${FREE_FEATURES.map(f => `<li><span>✓</span>${esc(f)}</li>`).join('')}</ul>
            </section>
            <section class="pricing-column pro">
              <div class="pricing-column-head">
                <span class="pricing-badge gold">💎 PRO</span>
                <div class="pricing-price">1$ <small>/mois</small></div>
              </div>
              <ul>${PRO_FEATURES.map(f => `<li><span>✦</span>${esc(f)}</li>`).join('')}</ul>
            </section>
          </div>

          <div class="pricing-plan-row">
            ${Object.values(PLANS).map(p => `
              <button class="pricing-plan ${p.id === this.state.plan ? 'selected' : ''}" data-plan="${p.id}">
                ${p.badge ? `<span class="pricing-plan-badge">${p.badge}</span>` : ''}
                <span class="pricing-plan-label">${p.label}</span>
                <span class="pricing-plan-price">${p.price}$ <small>${p.period}</small></span>
                <span class="pricing-plan-note">${p.note}</span>
              </button>`).join('')}
          </div>

          <div id="paymentMine" class="payment-mine"></div>

          <div class="payment-flow">
            <h3>Comment payer ?</h3>
            <div class="payment-methods-grid">
              <button class="payment-method ${this.state.method === 'paypal' ? 'selected' : ''}" data-method="paypal">
                <span class="pm-icon">🅿️</span>
                <b>PayPal</b>
                <small>Compte PayPal : ${esc(CONFIG.paypalEmail)}</small>
              </button>
              <button class="payment-method ${this.state.method === 'card' ? 'selected' : ''}" data-method="card">
                <span class="pm-icon">💳</span>
                <b>Carte bancaire</b>
                <small>Via PayPal — sans compte PayPal</small>
              </button>
              ${CONFIG.bank.enabled ? `
                <button class="payment-method ${this.state.method === 'uba' ? 'selected' : ''}" data-method="uba">
                  <span class="pm-icon">🏦</span>
                  <b>Virement UBA</b>
                  <small>${esc(CONFIG.bank.bankName)}</small>
                </button>` : ''}
            </div>
            <div id="paymentInstructions" class="payment-instructions"></div>
            <div id="paymentForm"></div>
          </div>

          <p class="pricing-footnote">Paiement vérifié manuellement par l'administrateur. Votre compte Pro est activé après validation de la preuve de paiement.</p>
        </div>
      `;
      document.body.appendChild(modal);
      document.body.classList.add('modal-open');
      modal.addEventListener('click', (e) => { if (e.target === modal) this.close(); });
      modal.querySelector('#pricingClose').addEventListener('click', () => this.close());

      modal.querySelectorAll('.pricing-plan').forEach(btn => {
        btn.addEventListener('click', () => {
          this.state.plan = btn.dataset.plan;
          modal.querySelectorAll('.pricing-plan').forEach(b => b.classList.toggle('selected', b === btn));
          this._renderMethod(modal);
        });
      });
      modal.querySelectorAll('.payment-method').forEach(btn => {
        btn.addEventListener('click', () => {
          this.state.method = btn.dataset.method;
          modal.querySelectorAll('.payment-method').forEach(b => b.classList.toggle('selected', b === btn));
          this._renderMethod(modal);
        });
      });

      this._renderMethod(modal);
      this._loadMine(modal);
    },

    close() {
      const existing = document.getElementById('pricingModal');
      if (existing) existing.remove();
      document.body.classList.remove('modal-open');
    },

    _plan() {
      return PLANS[this.state.plan] || PLANS.yearly;
    },

    _renderMethod(modal) {
      const plan = this._plan();
      const method = this.state.method;
      const instructions = modal.querySelector('#paymentInstructions');
      const form = modal.querySelector('#paymentForm');
      const amount = plan.price + '$';
      let how = '';
      let link = '';
      let linkLabel = '';
      const paypalLink = CONFIG.paypalCheckout +
        '&business=' + encodeURIComponent(CONFIG.paypalEmail) +
        '&item_name=' + encodeURIComponent('Masterchessis Pro - ' + plan.label) +
        '&currency_code=USD&amount=' + plan.price;
      if (method === 'paypal') {
        how = `Envoyez <b>${amount}</b> à <b>${esc(CONFIG.paypalEmail)}</b> via PayPal.`;
        link = paypalLink;
        linkLabel = 'Ouvrir PayPal';
      } else if (method === 'card') {
        how = `Payez <b>${amount}</b> par carte bancaire grâce au paiement sécurisé PayPal. Aucun compte PayPal n'est nécessaire : choisissez « Payer par carte » sur la page.`;
        link = paypalLink;
        linkLabel = 'Payer par carte';
      } else {
        how = `Effectuez un virement ou un dépôt de <b>${amount}</b> sur le compte <b>${esc(CONFIG.bank.bankName)}</b>.`;
      }

      let bankHtml = '';
      if (method === 'uba') {
        const incomplete = /renseigner/i.test(CONFIG.bank.account) || /renseigner/i.test(CONFIG.bank.holder);
        bankHtml = `
          <div class="bank-details">
            <div><span>Banque</span><b>${esc(CONFIG.bank.bankName)}</b></div>
            <div><span>Titulaire</span><b>${esc(CONFIG.bank.holder)}</b></div>
            <div><span>Numéro de compte</span><b>${esc(CONFIG.bank.account)}</b></div>
            ${CONFIG.bank.swift ? `<div><span>SWIFT</span><b>${esc(CONFIG.bank.swift)}</b></div>` : ''}
          </div>
          ${incomplete ? '<p class="text-danger" style="font-size:12px">⚠️ Coordonnées bancaires à compléter par l’administrateur. Utilisez PayPal en attendant.</p>' : ''}
        `;
      }

      instructions.innerHTML = `
        <div class="payment-instruction">
          <p>${how}</p>
          ${bankHtml}
          ${link ? `<a class="btn btn-primary btn-block" href="${link}" target="_blank" rel="noopener">${linkLabel} ↗</a>` : ''}
          <p class="text-muted" style="font-size:12px">Montant : <b>${amount}</b> · Formule : <b>${plan.label}</b> · Référence conseillée : <b>MC-${esc((user().username || 'PRO').toUpperCase())}</b></p>
        </div>
      `;

      if (window.Storage && Storage.isPro() && !Storage.isAdmin()) {
        form.innerHTML = `<div class="payment-success">✅ Votre compte est déjà Pro. Merci de soutenir Masterchessis !</div>`;
        return;
      }
      if (!logged()) {
        form.innerHTML = `
          <div class="payment-login-cta">
            <p class="text-secondary mb-10">Connectez-vous pour associer votre abonnement Pro à votre compte.</p>
            <button class="btn btn-cta btn-block" id="payLoginBtn">Se connecter / créer un compte</button>
          </div>`;
        const btn = form.querySelector('#payLoginBtn');
        if (btn) btn.addEventListener('click', () => {
          if (window.Auth) Auth.openModal('login', { after: () => this.openPricing() });
        });
        return;
      }
      form.innerHTML = `
        <div class="payment-proof">
          <h3 class="mb-10">J'ai effectué le paiement</h3>
          <p class="text-muted mb-10" style="font-size:12px">Indiquez la référence de transaction ou un détail permettant de vérifier le paiement.</p>
          <div class="form-group">
            <label>Référence / ID de transaction *</label>
            <input class="input" id="paymentRef" maxlength="120" placeholder="Ex : PayPal 8AB12345CD / dépôt UBA 2026...">
          </div>
          <div class="form-group">
            <label>Note (optionnel)</label>
            <input class="input" id="paymentNote" maxlength="400" placeholder="Pseudo, date, numéro de reçu…">
          </div>
          <button class="btn btn-cta btn-block" id="submitPayment">Envoyer ma preuve de paiement</button>
          <div id="paymentError" class="text-danger mt-10" style="font-size:12px;min-height:16px"></div>
        </div>
      `;
      form.querySelector('#submitPayment').addEventListener('click', async () => {
        const ref = form.querySelector('#paymentRef').value.trim();
        const note = form.querySelector('#paymentNote').value.trim();
        const err = form.querySelector('#paymentError');
        const btn = form.querySelector('#submitPayment');
        err.textContent = '';
        if (!ref) { err.textContent = 'La référence de transaction est requise.'; return; }
        btn.disabled = true;
        btn.textContent = 'Envoi…';
        try {
          await api('/api/payments/request', {
            method: 'POST',
            body: JSON.stringify({ plan: plan.id, method, reference: ref, note })
          });
          if (window.ChessUI) ChessUI.toast('Paiement envoyé. L’administrateur va vérifier et activer Pro.', 'success', 5000);
          this._loadMine(modal);
        } catch (e) {
          err.textContent = e.message;
          btn.disabled = false;
          btn.textContent = 'Envoyer ma preuve de paiement';
        }
      });
    },

    async _loadMine(modal) {
      const box = modal && modal.querySelector('#paymentMine');
      if (!box || !logged()) return;
      try {
        const data = await api('/api/payments/mine');
        const list = data.payments || [];
        if (!list.length) { box.innerHTML = ''; return; }
        if (list.some(p => p.status === 'approved') && window.Auth && !Storage.isPro()) {
          Auth.restore().then(() => { if (window.App) App._updateUserChip(); }).catch(() => {});
        }
        const statusLabel = { pending: '⏳ En vérification', approved: '✅ Validé', rejected: '❌ Refusé' };
        box.innerHTML = `
          <div class="payment-history">
            <h3>📜 Vos demandes de paiement</h3>
            ${list.slice(0, 5).map(p => `
              <div class="payment-history-row">
                <span>${esc((PLANS[p.plan] || { label: p.plan }).label)} · ${esc(p.method)}</span>
                <span>${Number(p.amount_usd || 0)}$</span>
                <span class="badge ${p.status === 'approved' ? 'badge-green' : p.status === 'rejected' ? 'badge-red' : 'badge-blue'}">${statusLabel[p.status] || p.status}</span>
              </div>`).join('')}
          </div>
        `;
      } catch (e) {
        box.innerHTML = '';
      }
    },

    async myStatus() {
      if (!logged()) return null;
      try {
        return await api('/api/payments/mine');
      } catch (e) {
        return null;
      }
    }
  };

  window.Payments = Payments;
})();
