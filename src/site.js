import suffixes from './suffixes.js';

const rules = new Set(suffixes.split('\n'));

// PSL prevailing rule including wildcard and exception entries. An unknown
// suffix has the implicit "*" rule. Callers pass canonical ASCII hostnames.
export function site(host) {
  const labels = host.split('.');
  let size = 1;
  for (let i = 0; i < labels.length; ++i) {
    const suffix = labels.slice(i).join('.');
    const length = labels.length - i;
    if (rules.has('!' + suffix)) {
      size = length - 1;
      break;
    }
    if (i && rules.has('*.' + suffix)) size = Math.max(size, length + 1);
    if (rules.has(suffix)) size = Math.max(size, length);
  }
  return labels.slice(-size - 1).join('.');
}
