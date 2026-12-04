const args = process.argv.slice(2);
if (args.some((flag, i) => (flag === '--engine' || flag === '--problem-read') && args[i + 1] === 'gemini')) await import('./mvp-gemini-cli.js');
else if (args.includes('--source')) await import('./mvp-pairs-cli.js');
else await import('./mvp-cli.js');
