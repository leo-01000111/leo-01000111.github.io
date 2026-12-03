/* Karty pracy menu on /korepetycje/: track tabs + right-click "copy link" menu. */
(function(){
  'use strict';
  var sec = document.getElementById('karty-pracy');
  if(!sec) return;
  var tabs = Array.prototype.slice.call(sec.querySelectorAll('.karty-tab'));
  var menu = document.getElementById('kartyMenu');
  var toast = document.getElementById('kartyToast');
  var current = null, toastTimer = 0;

  /* select(null) collapses every panel; the page starts that way */
  function select(tab){
    tabs.forEach(function(t, i){
      var on = t === tab;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on || (!tab && i === 0) ? 0 : -1;
      var p = document.getElementById(t.getAttribute('aria-controls'));
      if(p) p.hidden = !on;
    });
  }
  function selected(){
    for(var i = 0; i < tabs.length; i++) if(tabs[i].getAttribute('aria-selected') === 'true') return tabs[i];
    return null;
  }
  select(selected());
  tabs.forEach(function(t, i){
    t.addEventListener('click', function(){ select(selected() === t ? null : t); });
    t.addEventListener('keydown', function(e){
      var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if(!d) return;
      var n = tabs[(i + d + tabs.length) % tabs.length];
      select(n); n.focus();
    });
  });

  function isEn(){ return document.body.classList.contains('lang-en'); }

  function showToast(msg){
    toast.textContent = msg;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function(){ toast.hidden = true; }, 1800);
  }

  function copy(text){
    function fallback(){
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try{ ok = document.execCommand('copy'); }catch(e){}
      document.body.removeChild(ta);
      return ok;
    }
    var done = function(ok){
      showToast(ok ? (isEn() ? 'Link copied' : 'Skopiowano link') : text);
    };
    if(navigator.clipboard && window.isSecureContext){
      navigator.clipboard.writeText(text).then(function(){ done(true); }, function(){ done(fallback()); });
    } else done(fallback());
  }

  function hide(){ menu.hidden = true; current = null; }

  function openMenu(link, x, y){
    current = link;
    menu.hidden = false;
    var w = menu.offsetWidth, h = menu.offsetHeight;
    var left = Math.min(x, window.innerWidth - w - 8);
    var top = Math.min(y, window.innerHeight - h - 8);
    menu.style.left = Math.max(8, left) + 'px';
    menu.style.top = Math.max(8, top) + 'px';
    menu.querySelector('button').focus({preventScroll:true});
  }

  sec.addEventListener('contextmenu', function(e){
    var link = e.target.closest('.karta, .karty-series-head');
    if(!link) return;
    e.preventDefault();
    openMenu(link, e.clientX, e.clientY);
  });

  menu.addEventListener('click', function(e){
    var b = e.target.closest('button');
    if(!b || !current) return;
    var url = current.getAttribute('data-url') || current.href;
    if(b.getAttribute('data-act') === 'copy') copy(url);
    else window.open(current.href || url, '_blank', 'noopener');
    hide();
  });
  menu.addEventListener('keydown', function(e){
    var items = Array.prototype.slice.call(menu.querySelectorAll('button'));
    var i = items.indexOf(document.activeElement);
    if(e.key === 'ArrowDown' || e.key === 'ArrowUp'){
      e.preventDefault();
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
    }
  });
  document.addEventListener('mousedown', function(e){ if(!menu.hidden && !menu.contains(e.target)) hide(); });
  document.addEventListener('keydown', function(e){ if(e.key === 'Escape' && !menu.hidden){ var c = current; hide(); if(c) c.focus(); } });
  window.addEventListener('scroll', function(){ if(!menu.hidden) hide(); }, {passive:true});
  window.addEventListener('resize', hide);
  window.addEventListener('blur', hide);

  /* progress saved by each sheet: "12/87" next to the sheet in the menu */
  Array.prototype.forEach.call(sec.querySelectorAll('.karta-prog'), function(el){
    var sc = null;
    try{ sc = JSON.parse(localStorage.getItem('karty-score:' + el.getAttribute('data-id')) || 'null'); }catch(e){}
    if(!sc || !sc.ok) return;
    el.textContent = sc.ok + '/' + sc.n;
    el.title = isEn() ? 'Your correct answers' : 'Twoje dobre odpowiedzi';
    if(sc.ok === sc.n) el.classList.add('is-done');
    el.hidden = false;
  });

  /* deep links: #karty-e8 etc. picks a tab; #seria-<id> picks its tab and opens the series */
  function route(){
    var h = location.hash, m = h.match(/^#karty-(\w+)$/);
    if(m){
      var t = document.getElementById('ktab-' + m[1]);
      if(t) select(t);
      return;
    }
    if(/^#seria-[\w-]+$/.test(h)){
      var g = document.getElementById(h.slice(1));
      if(!g) return;
      var panel = g.closest('.karty-panel');
      var tab = panel && document.getElementById(panel.getAttribute('aria-labelledby'));
      if(tab) select(tab);
      g.open = true;
      setTimeout(function(){ g.scrollIntoView({block:'start'}); }, 30);
    }
  }
  route();
  window.addEventListener('hashchange', route);

  /* search: filters sheets across all tracks; series open to show matching parts */
  var input = document.getElementById('kartySearch');
  var noRes = document.getElementById('kartyNoResults');
  if(!input) return;
  var panels = tabs.map(function(t){ return document.getElementById(t.getAttribute('aria-controls')); });
  var before = null;              // tab that was open when the search started
  var opened = [];                // series this search opened

  /* a heading per panel, shown only while searching (results come from every track) */
  panels.forEach(function(p, i){
    if(!p) return;
    var h = document.createElement('h3');
    h.className = 'karty-panel-h';
    h.innerHTML = tabs[i].innerHTML;
    p.insertBefore(h, p.firstChild);
  });

  function norm(s){
    return (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l').replace(/Ł/g, 'l').toLowerCase();
  }
  function text(el, sel){
    return Array.prototype.map.call(el.querySelectorAll(sel), function(x){ return x.textContent; }).join(' ');
  }

  function clear(){
    sec.classList.remove('karty-searching');
    Array.prototype.forEach.call(sec.querySelectorAll('.karty-list li'), function(li){ li.hidden = false; });
    opened.forEach(function(g){ g.open = false; });
    opened = [];
    noRes.hidden = true;
    select(before);
    before = null;
  }

  function search(){
    var q = norm(input.value.trim());
    if(!q){ if(sec.classList.contains('karty-searching')) clear(); return; }
    if(!sec.classList.contains('karty-searching')){ before = selected(); sec.classList.add('karty-searching'); }
    var words = q.split(/\s+/);
    function hit(s){ s = norm(s); return words.every(function(w){ return s.indexOf(w) !== -1; }); }
    var total = 0;
    panels.forEach(function(p){
      if(!p) return;
      var n = 0;
      Array.prototype.forEach.call(p.querySelectorAll('.karty-list > li'), function(li){
        var g = li.querySelector('.karty-series');
        if(!g){
          li.hidden = !hit(text(li, '.karta-title, .karta-desc'));
          if(!li.hidden) n++;
          return;
        }
        /* a series: whole series if its title matches; else the matching parts;
           else (only the description matches) the whole series */
        var parts = Array.prototype.slice.call(g.querySelectorAll('.karty-series-list > li'));
        var whole = hit(text(g, '.karty-series-head .karta-title'));
        if(!whole && !parts.some(function(pl){ return hit(text(pl, '.karta-title')); }))
          whole = hit(text(g, '.karty-series-head .karta-desc'));
        var m = 0;
        parts.forEach(function(pl){
          pl.hidden = !whole && !hit(text(pl, '.karta-title'));
          if(!pl.hidden) m++;
        });
        li.hidden = m === 0;
        if(m && !whole && !g.open){ g.open = true; opened.push(g); }
        if(m) n++;
      });
      p.hidden = n === 0;
      total += n;
    });
    noRes.hidden = total > 0;
  }

  input.addEventListener('input', search);
  input.addEventListener('keydown', function(e){
    if(e.key === 'Escape' && input.value){ input.value = ''; search(); }
  });
})();
