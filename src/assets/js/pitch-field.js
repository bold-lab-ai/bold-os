// A stepping stone's pitch, written (BoldPitch, project-pitch.js): one box per piece, each an abstract's
// Markdown field (md-field.js: Write | Preview, $LaTeX$), its question as the placeholder, and under it the
// length to aim for with the words so far. The register form shows all five; a project's page one at a time.
window.BoldPitchField = (function(){
  var esc = BOLD.escapeHtml, P = window.BoldPitch;

  function countText(piece, n){ return 'About ' + piece.words + ' words' + (n ? ' · ' + n + ' so far' : ''); }
  function pieceOf(key){ return P.PIECES.filter(function(x){ return x.key === key; })[0]; }

  // One piece's box; `label` false leaves its label to the page (a project's page has it as the heading).
  function pieceHtml(key, value, label){
    var x = pieceOf(key), id = 'pitch-' + key, n = P.words(value);
    return '<div class="field pitch-piece" data-pitch="' + key + '">' +
      (label === false ? '' : '<label for="' + id + '">' + esc(x.label) + '</label>') +
      '<textarea id="' + id + '" class="no-tags md-field" data-md="abstract" data-preview-class="abstract-render mdf-pre" rows="4" maxlength="' + P.MAX_CHARS + '"' +
      (label === false ? ' aria-label="' + esc(x.label) + '"' : '') + ' placeholder="' + esc(x.ask) + '">' + esc(value || '') + '</textarea>' +
      '<div class="pitch-count' + (n > x.words * 1.5 ? ' over' : '') + '" data-pitch-count="' + key + '">' + countText(x, n) + '</div></div>';
  }
  // All five.
  function html(pitch){
    pitch = pitch || {};
    return P.PIECES.map(function(x){ return pieceHtml(x.key, pitch[x.key], true); }).join('');
  }
  // The word counts, live, inside `root`.
  function wire(root){
    Array.prototype.forEach.call(root.querySelectorAll('.pitch-piece'), function(box){
      var key = box.getAttribute('data-pitch'), x = pieceOf(key), ta = box.querySelector('textarea'), out = box.querySelector('.pitch-count');
      ta.addEventListener('input', function(){
        var n = P.words(ta.value);
        out.textContent = countText(x, n);
        out.classList.toggle('over', n > x.words * 1.5);
      });
    });
  }
  // What's written inside `root`: { problem, why, … } (only the pieces it has).
  function read(root){
    var out = {};
    Array.prototype.forEach.call(root.querySelectorAll('.pitch-piece'), function(box){ out[box.getAttribute('data-pitch')] = box.querySelector('textarea').value.trim(); });
    return out;
  }
  return { html: html, pieceHtml: pieceHtml, wire: wire, read: read };
})();
