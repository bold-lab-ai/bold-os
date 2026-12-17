'use strict';
// At most CHAT_DAY answers from BOLD's AI agents a person a day, in Talking to BOLD (bold-llm.js) and where they tag one
// (agent-tags.js) together: chatCounts/{email}.
const HL = require('./home-letter');
const CHAT_DAY = 60;
// Counts one → false once they've had the day's.
async function countChat(db, email){
  const today = HL.londonNow().date, ref = db.collection('chatCounts').doc(email);
  return db.runTransaction(async (tx) => {
    const c = (await tx.get(ref)).data() || {}, n = c.day === today ? (c.n || 0) : 0;
    if (n >= CHAT_DAY) return false;
    tx.set(ref, { day: today, n: n + 1, at: Date.now() });
    return true;
  });
}
module.exports = { countChat, CHAT_DAY };
