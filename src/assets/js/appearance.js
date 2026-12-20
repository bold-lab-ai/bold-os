// Personal colours and fonts. Runs in the head so the first paint uses this browser's choices.
(function(){
  var KEY = 'boldAppearance', root = document.documentElement;
  var fonts = {
    'EB Garamond': "'EB Garamond', Georgia, 'Times New Roman', serif",
    'Cabin': "'Cabin', system-ui, sans-serif",
    'Georgia': 'Georgia, serif',
    'Times New Roman': "'Times New Roman', Times, serif",
    'Arial': 'Arial, Helvetica, sans-serif',
    'System': 'system-ui, sans-serif',
    'Monospace': 'ui-monospace, Menlo, Consolas, monospace'
  };

  // Only recognised font names and six-digit colours may reach CSS, including from storage.
  function clean(x){
    var out = {};
    ['reading', 'interface'].forEach(function(k){
      if (x && typeof x[k] === 'string' && Object.hasOwn(fonts, x[k])) out[k] = x[k];
    });
    ['primary', 'secondary'].forEach(function(k){
      if (x && typeof x[k] === 'string' && /^#[0-9a-f]{6}$/i.test(x[k])) out[k] = x[k].toLowerCase();
    });
    return out;
  }
  function read(){
    try { return clean(JSON.parse(localStorage.getItem(KEY))); } catch (e){ return {}; }
  }

  function rgb(hex){
    return hex.slice(1).match(/../g).map(function(c){ return parseInt(c, 16); });
  }
  function luminance(channels){
    var c = channels.map(function(v){
      v /= 255;
      return v <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4);
    });
    return .2126 * c[0] + .7152 * c[1] + .0722 * c[2];
  }
  // Keep the chosen colour if it reads at 4.5:1. Otherwise shade it towards black or white
  // against the darkest light ground (wash) or lightest dark ground (surface).
  function readable(hex, styles){
    var dark = root.getAttribute('data-theme') === 'dark';
    var ground = styles.getPropertyValue(dark ? '--surface' : '--wash').trim();
    if (!/^#[0-9a-f]{6}$/i.test(ground)) return hex;
    var source = rgb(hex), bg = luminance(rgb(ground)) + .05;
    for (var i = 0; i <= 100; i++) {
      var c = source.map(function(v){ return Math.round(v + ((dark ? 255 : 0) - v) * i / 100); });
      var fg = luminance(c) + .05;
      if ((dark ? fg / bg : bg / fg) >= 4.5) return '#' + c.map(function(v){ return v.toString(16).padStart(2, '0'); }).join('');
    }
    return hex;
  }

  var current = read();
  function apply(){
    var styles = (current.primary || current.secondary) && getComputedStyle(root);
    ['primary', 'secondary'].forEach(function(k){
      var colour = current[k] && readable(current[k], styles);
      root.style.setProperty('--user-' + k, colour || '');
      root.toggleAttribute('data-' + k, !!colour);
    });
    root.style.setProperty('--reading-font', fonts[current.reading] || '');
    root.style.setProperty('--interface-font', fonts[current.interface] || '');
  }
  BOLD.appearance = {
    fonts: fonts,
    readable: readable,
    get: function(){ return Object.assign({}, current); },
    save: function(next){
      current = clean(next);
      apply();
      try {
        if (Object.keys(current).length) localStorage.setItem(KEY, JSON.stringify(current));
        else localStorage.removeItem(KEY);
        return true;
      } catch (e){ return false; }
    }
  };
  apply();
  document.addEventListener('bold:theme', apply);
  window.addEventListener('storage', function(e){
    if (e.key !== KEY && e.key !== null) return;
    current = read();
    apply();
    document.dispatchEvent(new Event('bold:appearance'));
  });
})();
