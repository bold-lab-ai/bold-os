// The card and profile IDs stay in this browser. Only the invitation ID goes to the lookup.
window.BoldOpenReview = (function(){
  var esc = BOLD.escapeHtml;
  function invitation(board){
    if (!board) return '';
    var id = board.openReviewInvitation;
    if (!id) {
      try {
        var url = new URL(board.submissionSystem);
        if (!/^https:\/\/(www\.)?openreview\.net$/.test(url.origin)) return '';
        id = url.searchParams.get('id') || '';
        if (id && /^\/group\/?$/.test(url.pathname) && id.indexOf('/-/') < 0) id += '/-/Submission';
        else if (!/^\/invitation\/?$/.test(url.pathname)) return '';
      } catch (e){ return ''; }
    }
    return id.length <= 300 && /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*\/-\/[A-Za-z0-9._-]+$/.test(id) ? id : '';
  }

  async function profiles(db, authors){
    return Promise.all(authors.map(async function(a){
      var email = String(a && a.email || '').trim().toLowerCase();
      var author = { name: a && a.name || 'Unnamed author', id: '' };
      if (email && email.indexOf('/') < 0) {
        try {
          var doc = await db.collection('members').doc(email).get();
          author.id = (doc.data() || {}).openReviewId || '';
        } catch (e){ author.unavailable = true; }
      }
      return author;
    }));
  }

  function authorsHtml(authors, namesOnly){
    if (!authors.length) return '<p class="or-warning">Add the authors to the card.</p>';
    if (namesOnly) return BOLD.copyBoxHtml(authors.map(function(a){ return a.name; }).join(', '));
    return authors.map(function(a){
      return '<p>' + esc(a.name) + '</p>' + (a.id ? BOLD.copyBoxHtml(a.id) :
        '<p class="or-warning">' + (a.unavailable ? 'Profile unavailable. Check this ID manually.' :
          'Missing ID. Ask this author to add it on their BOLD.OS profile.') + '</p>');
    }).join('');
  }

  function fieldHtml(f, card, authors){
    var key = f.key.toLowerCase(), text = '', body = '';
    if (key === 'authors' || key === 'authorids') body = authorsHtml(authors, key === 'authors' && f.type === 'string[]');
    else if (f.type === 'file') {
      var limits = (f.extensions || []).join(', ') + (f.maxSize ? ' up to ' + f.maxSize + ' MB' : '');
      body = '<p>Upload on OpenReview' + (limits ? ' (' + esc(limits.trim()) + ')' : '') + '.</p>';
    } else if (key === 'title') text = card.title;
    else if (key === 'abstract') text = card.abstractText || card.abstract;
    else if (key === 'keywords') text = (card.keywords || []).join(', ');
    else if (key === 'tldr' || key === 'tl_dr') text = card.tldr == null ? card.TLDR : card.tldr;
    else body = '<p>Answer on OpenReview.</p>';
    if (!body) {
      body = text ? BOLD.copyBoxHtml(text) : '<p class="or-warning">Missing from the card.</p>';
      if (f.maxLength) {
        var n = Array.from(text || '').length, over = n - f.maxLength;
        body += '<p' + (over > 0 ? ' class="or-warning"' : '') + '>' + n + ' / ' + f.maxLength + ' characters' +
          (over > 0 ? ' · ' + over + ' over the limit' : '') + '</p>';
      }
    }
    var meta = f.required == null ? '' : (f.required ? 'Required' : 'Optional') + (f.type ? ' · ' + f.type : '');
    var label = f.label || f.key;
    var description = esc(f.description || '');
    if (description.length > 200) description = '<details><summary>Venue instructions</summary><p>' + description + '</p></details>';
    else if (description) description = '<p>' + description + '</p>';
    return '<section><h3>' + esc(label.charAt(0).toUpperCase() + label.slice(1)) + ' <small>' + esc(meta) + '</small></h3>' +
      description + body +
      (f.options && f.options.length ? '<details><summary>Choices</summary><ul>' +
        f.options.map(function(s){ return '<li>' + esc(s) + '</li>'; }).join('') + '</ul></details>' : '') + '</section>';
  }

  function status(form){
    var now = Date.now();
    if (form.expires && now >= form.expires) return 'This invitation has expired. These fields are for reference only.';
    if (form.opens && now < form.opens) return 'Submissions open ' + new Date(form.opens).toLocaleString() + '.';
    if (form.due && now >= form.due) return 'The stated deadline has passed. Check the venue before continuing.';
    return form.due ? 'Deadline ' + new Date(form.due).toLocaleString() : 'Check the deadline with the venue.';
  }

  function open(db, card, id){
    var dialog = document.createElement('dialog');
    dialog.className = 'confirm-dialog or-prep';
    dialog.setAttribute('aria-labelledby', 'orTitle');
    dialog.innerHTML = '<header><h2 id="orTitle">Prepare for OpenReview</h2><button class="btn-text" type="button" data-close>Close</button></header>' +
      '<p>Copy these fields into OpenReview yourself. Nothing is submitted here.</p><p>' + esc(id) + '</p>' +
      '<button class="btn-box" type="button" data-check>Check venue requirements</button>' +
      '<p role="status">Showing the card only. Venue requirements haven’t been checked.</p><div data-fields>Loading authors…</div>';
    document.body.appendChild(dialog);
    dialog.addEventListener('close', function(){ dialog.remove(); });
    dialog.querySelector('[data-close]').onclick = function(){ dialog.close(); };
    dialog.showModal();
    var check = dialog.querySelector('[data-check]'), message = dialog.querySelector('[role=status]');
    var fields = ['Title', 'Authors', 'Abstract', 'Keywords', 'TLDR'].map(function(key){ return { key: key }; });
    var authors;
    function draw(){
      if (dialog.open && authors) dialog.querySelector('[data-fields]').innerHTML = fields.map(function(f){
        return fieldHtml(f, card, authors);
      }).join('');
    }
    profiles(db, card.authors || []).then(function(list){ authors = list; draw(); });
    check.onclick = async function(){
      var yes = await BOLD.confirmAction({ title: 'Check the public submission form?', always: true, go: 'Check requirements',
        effects: ['Send only the invitation ID ' + id + ' to OpenReview. Your paper and author details stay here.'] });
      if (!yes || !dialog.open) return;
      check.disabled = true;
      message.textContent = 'Checking the venue…';
      try {
        var lookup = BOLD.getApp().functions('europe-west2').httpsCallable('openReviewFields');
        var form = (await lookup({ invitationId: id })).data;
        fields = form.fields;
        message.textContent = status(form);
        check.hidden = true;
        draw();
      } catch (err){
        message.textContent = (err.code === 'functions/not-found' ? 'No public submission form was found.' : 'Couldn’t load the public submission form.') +
          ' Showing only the card. Check the venue’s invitation ID or try again later.';
        check.disabled = false;
      }
    };
  }
  return { invitation: invitation, open: open };
})();
