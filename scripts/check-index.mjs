import { execFileSync } from 'node:child_process';

// Read names from the index, including forced additions and partially staged changes. Never open
// a file in a data directory, even when reporting a problem with it.
const dataPaths = ['data', 'docker-data', 'static/uploads', 'csv-imports'];
const paths = execFileSync(
    'git',
    ['ls-files', '-z', '--', ...dataPaths.map((dir) => `:(top,icase,literal)${dir}`)],
    { encoding: 'utf8' }
)
    .split('\0')
    .filter(Boolean);

if (paths.length) {
    console.error(
        'Remove runtime data from the Git index:',
        paths.map((path) => JSON.stringify(path)).join(', ')
    );
    process.exitCode = 1;
}
