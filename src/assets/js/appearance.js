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
    ['lightBase', 'darkBase', 'secondary'].forEach(function(k){
      if (x && typeof x[k] === 'string' && /^#[0-9a-f]{6}$/i.test(x[k])) out[k] = x[k].toLowerCase();
    });
    return out;
  }
  function read(){
    try {
      var saved = JSON.parse(localStorage.getItem(KEY));
      // The first preview used primary for controls. Never turn that accent into a background.
      if (saved && saved.primary && !saved.secondary) saved.secondary = saved.primary;
      return clean(saved);
    } catch (e){ return {}; }
  }
  function primaryKey(){ return root.getAttribute('data-theme') === 'dark' ? 'darkBase' : 'lightBase'; }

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
  function mix(channels, end, amount){
    return channels.map(function(v){ return Math.round(v + (end - v) * amount); });
  }
  function hex(channels){
    return '#' + channels.map(function(v){ return v.toString(16).padStart(2, '0'); }).join('');
  }

  // Preserve the exact base. Choose the text polarity with the higher contrast, even
  // if someone picks a dark background for Light, or a light background for Dark.
  function grounds(base){
    var paper = rgb(base), level = luminance(paper);
    var dark = 1.05 / (level + .05) > (level + .05) / .05;
    // Near mid-grey, tint panels away from the text so all three grounds stay readable.
    var panelTint = dark && level > .1 ? 0 : 255;
    var surface = mix(paper, panelTint, dark ? .08 : .55);
    var wash = mix(paper, level > .25 ? 0 : panelTint, .04);
    return { dark: dark, paper: base, surface: hex(surface), wash: hex(wash) };
  }

  // Adjust text and accents against the least contrasting of the page, panels and menus.
  function role(name){
    var value = getComputedStyle(root).getPropertyValue('--' + name).trim();
    return value.length === 4 ? value.replace(/[0-9a-f]/gi, '$&$&') : value;
  }
  var current = read(), dark, background;
  function contrastGround(palette){
    var surfaces = ['paper', 'surface', 'wash'].map(function(k){ return palette ? palette[k] : role(k); });
    if (!surfaces.every(function(v){ return /^#[0-9a-f]{6}$/i.test(v); })) return null;
    var levels = surfaces.map(function(v){ return luminance(rgb(v)); });
    return (dark ? Math.max.apply(null, levels) : Math.min.apply(null, levels)) + .05;
  }
  function readable(colour, target){
    // Pages using the defaults only need this calculation for the preset swatches.
    if (!background) background = contrastGround();
    if (!background || !/^#[0-9a-f]{6}$/i.test(colour)) return colour;
    var source = rgb(colour), c;
    for (var i = 0; i <= 100; i++) {
      c = mix(source, dark ? 255 : 0, i / 100);
      var fg = luminance(c) + .05;
      if ((dark ? fg / background : background / fg) >= (target || 4.5)) break;
    }
    return hex(c);
  }
  function apply(){
    root.style.setProperty('--reading-font', fonts[current.reading] || '');
    root.style.setProperty('--interface-font', fonts[current.interface] || '');
    var base = current[primaryKey()], secondary = current.secondary;
    var theme = root.getAttribute('data-theme');
    var palette = base && theme !== 'lamp' ? grounds(base) : null;
    dark = palette ? palette.dark : theme === 'dark';
    if (palette) root.setAttribute('data-base', dark ? 'dark' : 'light');
    else root.removeAttribute('data-base');

    // Read the stock roles for this palette without the previous custom colours.
    root.removeAttribute('data-primary');
    root.removeAttribute('data-secondary');
    var colours = {};
    background = palette ? contrastGround(palette) : null;
    if (palette) {
      colours.primary = base;
      colours.surface = palette.surface;
      colours.wash = palette.wash;
      colours.ink = readable(role('ink'), 9);
      colours['ink-soft'] = readable(role('ink-soft'), 7);
      colours.muted = readable(role('muted'));
    }
    if (theme !== 'lamp' && (palette || secondary)) {
      colours.secondary = readable(secondary || role('accent'));
    }
    ['primary', 'surface', 'wash', 'ink', 'ink-soft', 'muted', 'secondary'].forEach(function(k){
      root.style.setProperty('--user-' + k, colours[k] || '');
    });
    root.toggleAttribute('data-primary', !!palette);
    root.toggleAttribute('data-secondary', !!colours.secondary);
  }
  BOLD.appearance = {
    fonts: fonts,
    primaryKey: primaryKey,
    role: role,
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
