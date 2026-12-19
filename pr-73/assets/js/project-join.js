// The Projects page's join button, as one plain function (no DOM, no Firebase), so it can be
// tested (tests/projects-join.test.cjs): a project the viewer is already on (`joined`, from
// getAllProjects) offers to leave it, as whoever joined it or one of its authors (`via` 'joined' or
// 'author'; leaving takes them off its authors too), greyed out with the reason for its submitter
// and the authors of its paper past registration, who stay on it. Below Projects' View
// (BOLD-associate: `ask`), it asks to join, and the owner accepts; PAN-BOLD (`talk`) talks to the owner on
// Slack first, who adds them; `asked`: waiting on them;
// `invited`: an invitation of theirs to answer (on the project's page).
// Leaving, on the Projects page and the project's own: its confirmation (leaveConfirm) and what to
// say when it fails (leaveError).
(function(root){
  root.BoldProjectJoin = {
    joinState: function(p){
      if (p && p.joined) {
        if (p.via === 'joined') return { label: 'Leave the project', disabled: false, title: '', leave: true };
        if (p.via === 'author') return { label: 'Leave the project', disabled: false, title: 'Takes you off its authors too', leave: true, author: true };
        if (p.via === 'submitter') return { label: 'Leave the project', disabled: true, title: 'You registered it, so you stay on it' };
        if (p.via === 'paper') return { label: 'Leave the project', disabled: true, title: 'You’re an author of its paper, past registration: its authors can’t change now' };
        return { label: 'Joined', disabled: true, title: 'You’re on this project' };
      }
      if (p && p.invited) return { label: 'You’re invited', disabled: false, title: 'Join it or decline, on its page', invite: p.invited };
      // PAN-BOLD: a conversation with its owner first, who adds them (2026-11-03).
      if (p && p.talk) return { label: 'Talk to the lead', disabled: false, title: 'A Slack message to ' + (p.talk.name || 'the lead') + ': they add you if it fits', talk: p.talk };
      if (p && p.asked) return { label: 'Asked', disabled: true, title: 'Its owner decides' };
      if (p && p.ask) return { label: 'Ask to join', disabled: false, title: 'Its owner decides', ask: true };
      return { label: 'Join the project', disabled: false, title: '' };
    },

    // What to say when leaving `title` failed (err from projectWorkspace's 'leave'): the server's own
    // reason when it gave one; otherwise what probably happened and what to do.
    leaveError: function(err, title){
      var what = 'Couldn’t leave “' + (title || 'the project') + '”';
      var code = String(err && err.code || '').replace(/^functions\//, ''), m = String(err && err.message || '').trim();
      if (err && err.details && err.details.left) return m;   // left, with something after it failing
      if (code === 'unavailable' || code === 'deadline-exceeded') return what + ': BOLD.OS didn’t answer in time. Reload the page to see whether you’re still on it, and try again.';
      if (code === 'unauthenticated') return what + ': you’re signed out. Sign in again and try again.';
      if (!m || /^internal$/i.test(m)) return what + ': something went wrong on BOLD.OS’s side. Reload the page and try again; if it keeps failing, report it with /bug in Slack.';
      return what + ': ' + m.charAt(0).toLowerCase() + m.slice(1);
    },

    // The confirmation before leaving (BOLD.confirmAlways): `author`, one of its authors; `meeting`,
    // whether it has one (undefined: not known).
    leaveConfirm: function(title, author, meeting){
      return { title: 'Leave “' + (title || 'this project') + '”?', go: 'Leave', effects: [
        author ? 'Take you off its authors' : '',
        meeting === false ? '' : 'Take you off its meeting on Google Calendar' + (meeting ? '' : ', if it has one'),
        'Remove your access to its private workspace, shared Google Drive files, slides and notes'].filter(Boolean) };
    }
  };
})(this);
