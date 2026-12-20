// appearance.html: the masthead owns the theme (including Auto). Colours and type are
// independent preferences, applied to every page by appearance.js.
(function(){
  var prefs = BOLD.appearance, root = document.documentElement;
  var $ = function(id){ return document.getElementById(id); };
  var note = $('appearanceNote'), saved = note.textContent;
  var modes = document.querySelectorAll('.ap-modes input');
  var colours = document.querySelectorAll('.ap-colour');
  var defaults = { reading: 'EB Garamond', interface: 'Cabin' };
  var palette = [
    ['Default', ''], ['Blue', '#2857ae'], ['Teal', '#176b66'], ['Forest', '#386438'],
    ['Ochre', '#895613'], ['Rust', '#a43e24'], ['Berry', '#a52958'], ['Violet', '#6946ad']
  ];

  function status(ok){
    var message = ok ? saved : 'This browser couldn’t save your changes. They apply only to this page.';
    if (note.textContent !== message) note.textContent = message;
  }
  function save(next){
    status(prefs.save(next));
    show();
  }
  function change(key, value){
    var next = prefs.get();
    next[key] = value;
    save(next);
  }
  function showPalette(){
    var styles = getComputedStyle(root);
    document.querySelectorAll('.ap-swatches button').forEach(function(button){
      if (button.value) button.style.setProperty('--swatch', prefs.readable(button.value, styles));
    });
  }
  function show(){
    var values = prefs.get(), styles = getComputedStyle(root), adjustments = [];
    modes.forEach(function(el){ el.checked = el.value === BOLD.themeMode(); });
    colours.forEach(function(row){
      var key = row.dataset.colour, input = $(key + 'Hex');
      var used = styles.getPropertyValue(key === 'primary' ? '--accent' : '--link').trim();
      if (used.length === 4) used = used.replace(/[0-9a-f]/gi, '$&$&');
      var value = values[key] || used;
      $(key).value = value;
      if (document.activeElement !== input) input.value = value.toUpperCase();
      row.querySelectorAll('button').forEach(function(button){
        button.setAttribute('aria-pressed', String(button.value === (values[key] || '')));
      });
      if (value !== used) adjustments.push(key + ' ' + used.toUpperCase());
    });
    $('contrastNote').textContent = adjustments.length ? 'Adjusted for contrast — ' + adjustments.join(', ') + '.' : 'Shades adjust to keep text readable.';
    Object.keys(defaults).forEach(function(key){
      var select = $(key);
      select.value = values[key] || defaults[key];
      select.style.fontFamily = prefs.fonts[select.value];
    });
  }

  modes.forEach(function(el){
    el.addEventListener('change', function(){ status(BOLD.setTheme(el.value)); });
  });
  colours.forEach(function(row){
    var key = row.dataset.colour, picker = $(key), input = $(key + 'Hex');
    palette.forEach(function(pair){
      var button = document.createElement('button');
      button.type = 'button';
      button.title = pair[0] + ' ' + key + ' colour';
      button.setAttribute('aria-label', button.title);
      button.value = pair[1];
      button.addEventListener('click', function(){ change(key, button.value); });
      row.querySelector('.ap-swatches').appendChild(button);
    });
    picker.addEventListener('input', function(){ change(key, picker.value); });
    // Apply six digits as they are typed. Wait until the field is committed for #RGB.
    function editHex(e){
      var done = e.type === 'change';
      var hex = input.value.trim().replace(/^#/, '');
      if (done && hex.length === 3) hex = hex.replace(/./g, '$&$&');
      if (/^[0-9a-f]{6}$/i.test(hex)) {
        var value = '#' + hex.toLowerCase();
        if (value !== picker.value) change(key, value);
      } else if (done) {
        note.textContent = 'Enter a hex colour such as #2857AE. Your previous colour is still in use.';
      }
    }
    input.addEventListener('input', editHex);
    input.addEventListener('change', editHex);
    input.addEventListener('blur', show);
    input.addEventListener('keydown', function(e){
      if (e.key === 'Escape') input.value = picker.value;
      if (e.key === 'Enter' || e.key === 'Escape') input.blur();
    });
  });
  Object.keys(defaults).forEach(function(key){
    var select = $(key);
    Object.keys(prefs.fonts).forEach(function(name){
      var option = new Option(name, name);
      option.style.fontFamily = prefs.fonts[name];
      select.add(option);
    });
    select.addEventListener('change', function(){
      change(key, select.value === defaults[key] ? '' : select.value);
    });
  });
  $('restoreAppearance').addEventListener('click', function(){ save({}); });
  document.addEventListener('bold:appearance', show);
  document.addEventListener('bold:theme', show);
  document.addEventListener('bold:theme', showPalette);
  showPalette();
  show();
})();
