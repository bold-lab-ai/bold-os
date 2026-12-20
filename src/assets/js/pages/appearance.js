// appearance.html: the masthead owns the theme (including Auto). Colours and type are
// independent preferences, applied to every page by appearance.js.
(function(){
  var prefs = BOLD.appearance;
  var $ = function(id){ return document.getElementById(id); };
  var note = $('appearanceNote'), saved = note.textContent;
  var modes = document.querySelectorAll('.ap-modes input');
  var colours = document.querySelectorAll('.ap-colour');
  var defaults = { reading: 'EB Garamond', interface: 'Cabin' };
  var palettes = {
    lightBase: [
      ['White', '#ffffff'], ['Mist', '#ebf2fc'], ['Mint', '#e1f3eb'], ['Sage', '#e4eadb'],
      ['Sand', '#f8e9d5'], ['Rose', '#fae5e6'], ['Lilac', '#eee7f8']
    ],
    darkBase: [
      ['Black', '#000000'], ['Slate', '#202733'], ['Teal', '#102e32'], ['Pine', '#162e22'],
      ['Umber', '#32261f'], ['Wine', '#381f2b'], ['Plum', '#291f3c']
    ],
    secondary: [
      ['Blue', '#2857ae'], ['Teal', '#176b66'], ['Forest', '#386438'], ['Ochre', '#895613'],
      ['Rust', '#a43e24'], ['Berry', '#a52958'], ['Violet', '#6946ad']
    ]
  };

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
    next[key === 'primary' ? prefs.primaryKey() : key] = value;
    save(next);
  }
  function swatches(row, key, field, selected){
    var box = row.querySelector('.ap-swatches');
    if (box.dataset.field !== field) {
      box.dataset.field = field;
      box.replaceChildren();
      [['Default', '']].concat(palettes[field]).forEach(function(pair){
        var button = document.createElement('button');
        button.type = 'button';
        button.title = pair[0] + ' ' + key + ' colour';
        button.setAttribute('aria-label', button.title);
        button.value = pair[1];
        button.addEventListener('click', function(){ change(key, button.value); });
        box.appendChild(button);
      });
    }
    box.querySelectorAll('button').forEach(function(button){
      if (button.value) button.style.setProperty('--swatch', key === 'primary' ? button.value : prefs.readable(button.value));
      button.setAttribute('aria-pressed', String(button.value === (selected || '')));
    });
  }
  function show(){
    var values = prefs.get(), base = prefs.primaryKey();
    $('primaryHint').textContent = (base === 'darkBase' ? 'Dark' : 'Light') + ' theme background';
    modes.forEach(function(el){ el.checked = el.value === BOLD.themeMode(); });
    colours.forEach(function(row){
      var key = row.dataset.colour, input = $(key + 'Hex');
      var field = key === 'primary' ? base : key;
      var used = prefs.role(key === 'primary' ? 'paper' : 'accent');
      var value = values[field] || used;
      $(key).value = value;
      if (document.activeElement !== input) input.value = value.toUpperCase();
      swatches(row, key, field, values[field]);
      if (key === 'secondary') $('contrastNote').textContent = value !== used
        ? 'Secondary colour adjusted to ' + used.toUpperCase() + ' for contrast.'
        : 'Text and accents adjust for contrast.';
    });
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
  show();
})();
