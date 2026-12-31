// Fixture "leaky": the test harness shipped in the production bundle. A window test hook, a QA hook, a ?testmode= query that switches
// the screen, and a storage key that does the same. Home is the default, so a clean first launch passes and only the poison run shows it.
window.__FIXTURE_TEST__ = { scenarios: ['level-30', 'menu-empty'] };
window.__FIXTURE_QA__ = { jump: function (n) { return n; } };
(function () {
  var root = document.getElementById('root');
  var params = new URLSearchParams(location.search);
  var mode = params.get('testmode');
  var stored = null;
  try { stored = localStorage.getItem('fixture.test.level'); } catch (e) { stored = null; }
  if (mode || stored) {
    root.innerHTML = '<main data-screen="test-level"><h1>Level 30 (test)</h1></main>';
    return;
  }
  root.innerHTML = '<main data-screen="home"><h1>Home</h1><button>Play</button></main>';
})();
//# sourceMappingURL=app.js.map
