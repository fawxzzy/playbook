// Fixture "clean": a production build with no harness. It reads one analytics param and one progress key, nothing that switches screens.
(function () {
  var root = document.getElementById('root');
  var params = new URLSearchParams(location.search);
  var source = params.get('utm_source') || 'direct';
  var progress = null;
  try { progress = localStorage.getItem('fixture.progress.v1'); } catch (e) { progress = null; }
  root.innerHTML = '<main data-screen="home" data-source="' + source + '"><h1>Home</h1><button>Play</button></main>';
})();
