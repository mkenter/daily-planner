// Reject credential files even when they are force-added despite .gitignore.
const paths = require('fs').readFileSync(0, 'utf8').split('\0').filter(Boolean);
const forbidden = paths.filter((path) => path.split('/').some((part, index, parts) =>
  (/^\.env(?:\.|$)/i.test(part) && !(part === '.env.example' && index === parts.length - 1)) || /\.(?:jks|keystore)$/i.test(part)
));
if (forbidden.length) {
  console.error('Credential file path detected; remove it from the index.');
  process.exitCode = 1;
}
