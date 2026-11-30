const test=require('node:test'),assert=require('node:assert/strict');
const {channelName,membership,sameSources}=require('../functions/pan-projects');
test('pan and normal conversion changes only the prefix; invalid channel names are rejected',()=>{
 assert.equal(channelName('#proj-continual-learning','pan'),'pan-continual-learning');
 assert.equal(channelName('pan-continual-learning','normal'),'proj-continual-learning');
 assert.equal(channelName('continual-learning','pan'),'pan-continual-learning');
 assert.equal(channelName(' Continual Learning ','pan'),'pan-continual-learning');
 assert.equal(channelName('x'.repeat(76),'pan').length,80);
 for(const bad of ['', 'pan-', 'x'.repeat(77),'<script>'])assert.throws(()=>channelName(bad,'pan'));
});
test('effective membership preserves independent explicit and overlapping project sources',()=>{
 const x=membership(['LEAD@example.com','lead@example.com'],[{id:'a',members:['one@example.com','both@example.com']},{id:'b',members:['both@example.com','two@example.com']}]);
 assert.deepEqual(x.members,['both@example.com','lead@example.com','one@example.com','two@example.com']);
 assert.deepEqual(x.sources['both@example.com'],['a','b']);
 const unlinked=membership(['lead@example.com'],[{id:'b',members:['both@example.com','two@example.com']}]);
 assert.equal(unlinked.members.includes('one@example.com'),false);assert.equal(unlinked.members.includes('both@example.com'),true);
 assert.deepEqual(membership(['lead@example.com','one@example.com'],[]).members,['lead@example.com','one@example.com']);
});

test('membership-source comparison ignores Firestore map and source ordering',()=>{
 assert.equal(sameSources({a:['explicit','p'],b:['q']},{b:['q'],a:['p','explicit']}),true);
 assert.equal(sameSources({a:['p']},{a:['p','q']}),false);
 assert.equal(sameSources({a:['p']},{b:['p']}),false);
});
