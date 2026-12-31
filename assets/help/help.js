// Pomocník Orbita: kapitoly, hľadanie bez diakritiky, tmavý vzhľad podľa programu (?theme=dark).
(function () {
  var params = new URLSearchParams(location.search);
  if (params.get('theme') === 'dark') document.documentElement.classList.add('dark');

  var sections = Array.prototype.slice.call(document.querySelectorAll('main section'));
  var nav = document.getElementById('toc');
  var search = document.getElementById('q');
  var results = document.getElementById('results');
  var baseTitle = document.title;

  sections.forEach(function (s) {
    var a = document.createElement('a');
    a.href = '#' + s.id;
    a.textContent = s.querySelector('h2').textContent;
    a.dataset.id = s.id;
    nav.appendChild(a);
  });

  function show(id) {
    var target = sections.filter(function (s) { return s.id === id; })[0] || sections[0];
    results.hidden = true;
    sections.forEach(function (s) { s.classList.toggle('on', s === target); });
    Array.prototype.forEach.call(nav.querySelectorAll('a'), function (a) { a.classList.toggle('on', a.dataset.id === target.id); });
    document.title = target.querySelector('h2').textContent + ' – ' + baseTitle;
    document.querySelector('main').scrollTop = 0;
    // druhý jazyk na tej istej kapitole
    var other = document.getElementById('other-lang');
    if (other) other.href = other.getAttribute('data-base') + location.search + '#' + target.id;
  }

  var fold = function (t) { return t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); };
  var esc = function (t) { var d = document.createElement('div'); d.textContent = t; return d.innerHTML; };

  function find(q) {
    var f = fold(q.trim());
    if (f.length < 2) { show(location.hash.slice(1)); return; }
    sections.forEach(function (s) { s.classList.remove('on'); });
    results.hidden = false;
    results.innerHTML = '';
    var any = false;
    sections.forEach(function (s) {
      var text = s.textContent.replace(/\s+/g, ' ');
      var i = fold(text).indexOf(f);
      if (i < 0) return;
      any = true;
      var a = document.createElement('a');
      a.className = 'hit';
      a.href = '#' + s.id;
      var from = Math.max(0, i - 60);
      var snip = (from ? '…' : '') + text.slice(from, i) + '<mark>' + esc(text.substr(i, f.length)) + '</mark>' + text.slice(i + f.length, i + f.length + 90) + '…';
      a.innerHTML = '<b>' + esc(s.querySelector('h2').textContent) + '</b><span></span>';
      a.querySelector('span').innerHTML = snip.replace(/<(?!\/?mark>)/g, '&lt;');
      a.addEventListener('click', function () { search.value = ''; });
      results.appendChild(a);
    });
    if (!any) results.textContent = results.getAttribute('data-empty');
  }

  search.addEventListener('input', function () { find(search.value); });
  search.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { var first = results.querySelector('a'); if (first) { search.value = ''; location.hash = first.getAttribute('href'); show(first.getAttribute('href').slice(1)); } }
    if (e.key === 'Escape') { search.value = ''; show(location.hash.slice(1)); }
  });
  document.getElementById('print').addEventListener('click', function () { window.print(); });
  document.getElementById('back').addEventListener('click', function () { history.back(); });
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); search.focus(); }
  });
  window.addEventListener('hashchange', function () { show(location.hash.slice(1)); });
  show(location.hash.slice(1));
})();
