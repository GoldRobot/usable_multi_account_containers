// Regenerate from a publicly released publicsuffix.org list, including private rules.
import { readFileSync, writeFileSync } from 'node:fs';
import { domainToASCII } from 'node:url';
const data = readFileSync(process.argv[2], 'utf8');
if (!data.includes('// ===END PRIVATE DOMAINS===')) throw Error('Incomplete PSL');
const rules = data.split(/\r?\n/).filter(x=>x && !x.startsWith('//')).map(x=>{
  const prefix = x.match(/^(!|\*\.)/)?.[0] ?? '';
  const domain = domainToASCII(x.slice(prefix.length));
  if (!domain || !/^[a-z0-9._-]+$/.test(domain)) throw Error('Bad PSL rule');
  return prefix+domain;
});
const info = data.split('\n').filter(l=>/^\/\/ (VERSION|COMMIT):/.test(l)).join('\n');
writeFileSync('src/suffixes.js', data.split('\n').slice(0,3).join('\n')+'\n// https://publicsuffix.org/list/public_suffix_list.dat\n'+info+
  '\nexport default `'+rules.join('\n')+'`;\n');
