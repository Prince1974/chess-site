/* ============================================================
   Masterchessis — smoke-test.js
   Test DOM headless avec jsdom : charge le site et vérifie
   que chaque vue se rend sans erreur JS.
   Usage : node smoke-test.js
   ============================================================ */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const root = __dirname;
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

const requiredAssets = [
  'vendor/stockfish/stockfish.wasm.js',
  'vendor/stockfish/stockfish.wasm'
];
for (const asset of requiredAssets) {
  if (!fs.existsSync(path.join(root, asset))) {
    console.error('Asset manquant : ' + asset);
    process.exit(1);
  }
}

// Liste des scripts dans l'ordre du HTML
const scripts = [
  'vendor/chess.min.js',
  'js/audio.js',
  'js/storage.js',
  'js/coach.js',
  'js/engine.js',
  'data/puzzles.js',
  'data/openings.js',
  'data/lessons.js',
  'data/countries.js',
  'js/board.js',
  'js/game.js',
  'js/online.js',
  'js/puzzles.js',
  'js/learn.js',
  'js/analyze.js',
  'js/openings.js',
  'js/review.js',
  'js/auth.js',
  'js/admin.js',
  'js/social.js',
  'js/tournaments.js',
  'js/payments.js',
  'js/app.js'
];

const errors = [];
const virtualConsole = new (require('jsdom').VirtualConsole)();
virtualConsole.on('jsdomError', (err) => {
  errors.push('jsdomError: ' + err.message);
});
virtualConsole.on('error', (msg) => {
  if (String(msg).includes('Stockfish init error')) return;
  errors.push('console.error: ' + msg);
});

const dom = new JSDOM(html, {
  runScripts: 'outside-only',
  url: 'http://localhost/',
  pretendToBeVisual: true,
  virtualConsole
});

const { window } = dom;
const { document } = window;

// jsdom n'implémente pas le défilement : on le neutralise pour les tests.
window.scrollTo = () => {};

// Exécuter tous les scripts dans le contexte du DOM
for (const s of scripts) {
  try {
    const code = fs.readFileSync(path.join(root, s), 'utf8');
    window.eval(code);
  } catch (e) {
    errors.push('Script error in ' + s + ': ' + e.message);
  }
}

// Vérifier que les globaux sont exposés
const globals = ['Chess', 'Sound', 'Storage', 'Coach', 'Engine', 'ChessBoard', 'Game', 'Online', 'Puzzles', 'Learn', 'Analyze', 'Openings', 'Review', 'Auth', 'Admin', 'Social', 'Tournaments', 'Payments', 'Countries', 'app', 'ChessUI', 'PUZZLES', 'OPENINGS', 'LESSONS'];
const missing = globals.filter(g => !window[g]);
if (missing.length) errors.push('Missing globals: ' + missing.join(', '));

// Vérifier les données
if (window.PUZZLES && !window.PUZZLES.length) errors.push('PUZZLES empty');
if (window.OPENINGS && !window.OPENINGS.length) errors.push('OPENINGS empty');
if (window.LESSONS && !window.LESSONS.length) errors.push('LESSONS empty');

// Initialiser l'app
try {
  window.document.addEventListener('DOMContentLoaded', () => {});
  window.App.init();
} catch (e) {
  errors.push('App.init error: ' + e.message);
}

// Vérifier que le coach vocal s'est monté et sait parler sans erreur
if (!document.querySelector('#coachWidget') || !document.querySelector('#coachFab')) {
  errors.push('Coach vocal non monté');
}
try {
  if (window.Coach) window.Coach.say('Test du coach', { speak: true, ms: 10 });
} catch (e) {
  errors.push('Coach.say error: ' + e.message);
}

// Vérifier qu'il y a des sections
const sections = document.querySelectorAll('section[data-view]');
if (sections.length !== 10) errors.push('Expected 10 sections, got ' + sections.length);

// Tester chaque vue via les renderers
const routes = ['home', 'play', 'puzzles', 'learn', 'openings', 'analyze', 'tournaments', 'community', 'profile', 'secret-dashboard'];
for (const route of routes) {
  try {
    window.App.navigate(route);
    const active = document.querySelector('section[data-view].active');
    if (!active) errors.push('No active section for ' + route);
    else if (active.dataset.view !== route) errors.push('Wrong active view for ' + route + ': ' + active.dataset.view);
  } catch (e) {
    errors.push('Navigate error for ' + route + ': ' + e.message);
  }
}

// Vérifier le rendu du home
try {
  window.App.navigate('home');
  const hero = document.querySelector('.hero');
  if (!hero) errors.push('Home hero not rendered');
} catch (e) {
  errors.push('Home render error: ' + e.message);
}

// Fonctionnalités approfondies : révision espacée, graphe d'évaluation, accessibilité
try {
  const dueApi = ['getOpeningProgress', 'recordOpeningPractice', 'isOpeningDue', 'countOpeningsDue', 'getOpeningMastery'];
  const missingDue = dueApi.filter(fn => typeof window.Storage[fn] !== 'function');
  if (missingDue.length) errors.push('Storage ouvertures manquant: ' + missingDue.join(','));
  if (window.Storage.countOpeningsDue(window.OPENINGS) !== 0) errors.push('Aucune ouverture ne devrait être due au départ');
  const sample = window.OPENINGS[0];
  window.Storage.recordOpeningPractice(sample.eco, sample.name, true);
  if (window.Storage.getOpeningMastery(sample.eco, sample.name) !== 1) errors.push('Maîtrise ouverture non enregistrée');
  if (window.Storage.isOpeningDue(sample.eco, sample.name)) errors.push('Une ouverture fraîche ne doit pas être due');
} catch (e) {
  errors.push('Révision ouvertures error: ' + e.message);
}

try {
  const graph = window.Review._evalGraph({
    evals: [0, 20, -30, 40],
    details: [
      { ply: 1, num: 1, color: 'w', played: 'e4', evalAfter: 20, verdict: 'best' },
      { ply: 2, num: 1, color: 'b', played: 'e5', evalAfter: -30, verdict: 'blunder' },
      { ply: 3, num: 2, color: 'w', played: 'Nf3', evalAfter: 40, verdict: 'good' }
    ]
  });
  if (!graph.includes('<svg') || !graph.includes('revg-marker')) errors.push('Graphe évaluation non rendu');
} catch (e) {
  errors.push('Graphe évaluation error: ' + e.message);
}

try {
  const a11y = new window.ChessBoard({ container: document.createElement('div'), chess: new window.Chess() });
  if (a11y.boardEl.getAttribute('role') !== 'grid') errors.push('Plateau sans role grid');
  if (a11y.boardEl.querySelectorAll('.board-row[role="row"]').length !== 8) errors.push('Plateau sans lignes ARIA');
  if (a11y.boardEl.querySelectorAll('[role="gridcell"]').length !== 64) errors.push('Plateau sans 64 gridcells');
  if (typeof a11y._onKeyDown !== 'function') errors.push('Navigation clavier absente');
} catch (e) {
  errors.push('Accessibilité plateau error: ' + e.message);
}

if (errors.length) {
  console.log('❌ TEST FAILED');
  errors.forEach(e => console.log('  - ' + e));
  process.exit(1);
} else {
  console.log('✅ SMOKE TEST PASSED — site se charge et toutes les vues se rendent');
  console.log('   - ' + window.PUZZLES.length + ' puzzles, ' + window.OPENINGS.length + ' ouvertures, ' + window.LESSONS.length + ' leçons');
  console.log('   - Sections : ' + document.querySelectorAll('section[data-view]').length);
  process.exit(0);
}
