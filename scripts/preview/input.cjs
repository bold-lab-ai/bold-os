'use strict';
// node input.cjs <pr.json> <files.txt> <described.json>: what plan.cjs is given, from GitHub's answers.
const fs = require('node:fs');
const [, , pr, files, described] = process.argv;
const p = JSON.parse(fs.readFileSync(pr, 'utf8'));
process.stdout.write(JSON.stringify({
  pr: p.number, body: p.body || '',
  files: fs.readFileSync(files, 'utf8').split('\n').filter(Boolean),
  described: JSON.parse(fs.readFileSync(described, 'utf8')),
}));
