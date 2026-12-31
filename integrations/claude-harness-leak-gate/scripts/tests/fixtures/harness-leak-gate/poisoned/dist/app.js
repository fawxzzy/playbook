// Fixture "poisoned": no harness marker is spelled out in the bundle (the key is built at run time, as a minifier or a dynamic key does),
// so a text scan finds nothing; but a stale debug flag left in a returning browser's storage opens a test level. Only the launch check
// with a poisoned storage sees it.
(function () {
  var root = document.getElementById('root');
  var key = ['fixture', 'debug', 'level'].join('.');
  var stale = null;
  try { stale = localStorage.getItem(key); } catch (e) { stale = null; }
  if (stale) {
    root.innerHTML = '<main data-screen="test-level"><h1>Level ' + stale + ' (test)</h1></main>';
    return;
  }
  root.innerHTML = '<main data-screen="home"><h1>Home</h1><button>Play</button></main>';
})();
