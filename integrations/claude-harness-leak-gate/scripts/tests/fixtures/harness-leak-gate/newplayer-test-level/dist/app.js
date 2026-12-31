// Fixture "newplayer-test-level": nothing leaks by name and nothing needs a poison, but a brand-new player (empty storage) is sent to a
// preview/test level at once and the address bar is rewritten to a harness URL. This is the shape of the incident: the first screen is not Home.
(function () {
  var root = document.getElementById('root');
  var seen = null;
  try { seen = localStorage.getItem('fixture.progress.v1'); } catch (e) { seen = null; }
  if (!seen) {
    history.replaceState(null, '', '/?previewLevel=5&seed=7');
    root.innerHTML = '<main data-screen="test-level"><h1>Level 5 (demo)</h1></main>';
    return;
  }
  root.innerHTML = '<main data-screen="home"><h1>Home</h1><button>Play</button></main>';
})();
