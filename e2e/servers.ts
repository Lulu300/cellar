import { once } from 'node:events';
import { createServer, type AddressInfo, type Server } from 'node:net';
import process from 'node:process';

/** The port of the only server of a serial run. */
const SERIAL_PORT = 4421;

/** One worker per journey is the most that can be busy. */
const MAX_WORKERS = 4;

/** Ports that are free now, all held together so that they differ. */
async function freePorts(count: number): Promise<number[]> {
    const held: Server[] = [];
    for (let i = 0; i < count; i++) {
        const server = createServer().listen(0, '127.0.0.1');
        await once(server, 'listening');
        held.push(server);
    }
    const ports = held.map((server) => (server.address() as AddressInfo).port);
    await Promise.all(held.map((server) => once(server.close(), 'close')));
    return ports;
}

/**
 * The ports of the servers, one per worker: E2E_WORKERS of them, one by default. Playwright loads the
 * config again in each worker, which must find the ports that the runner chose.
 */
async function serverPorts(): Promise<number[]> {
    if (process.env.E2E_PORTS) return process.env.E2E_PORTS.split(',').map(Number);
    const workers = Number(process.env.E2E_WORKERS || 1);
    if (!Number.isInteger(workers) || workers < 1 || workers > MAX_WORKERS) {
        throw new Error(`E2E_WORKERS must be a number from 1 to ${MAX_WORKERS}`);
    }
    const ports = workers === 1 ? [SERIAL_PORT] : await freePorts(workers);
    process.env.E2E_PORTS = ports.join(',');
    return ports;
}

const originOf = (port: number) => `http://localhost:${port}`;

/**
 * The servers to start and the one this process talks to. Each worker has its own, with its own data
 * folder (server.mjs) and setup token: the journeys of a worker share them, one of them wipes the
 * cellar, and another worker's must not.
 */
export async function e2eServers() {
    // Playwright stops the servers on SIGINT only: a SIGTERM, or the SIGHUP of a closed terminal,
    // would leave them running, with their data. In the runner, which starts them, both become a
    // SIGINT.
    if (process.env.TEST_WORKER_INDEX === undefined) {
        // Writing to a closed terminal fails, which would end the runner before the servers have
        // removed their data.
        for (const stream of [process.stdout, process.stderr]) stream.on('error', () => {});
        for (const signal of ['SIGTERM', 'SIGHUP']) {
            process.once(signal, () => process.kill(process.pid, 'SIGINT'));
        }
    }

    const ports = await serverPorts();
    // Set by Playwright in a worker process, before it loads the config.
    const index = Number(process.env.TEST_PARALLEL_INDEX || 0);
    if (index >= ports.length) {
        throw new Error('Set the number of workers with E2E_WORKERS, not --workers');
    }
    // Read from the server logs by the runner before it starts the workers. Unset in the runner
    // itself, where an assignment would store the string "undefined".
    const token = process.env[`SETUP_TOKEN_${index}`];
    if (token) process.env.SETUP_TOKEN = token;

    return {
        workers: ports.length,
        baseURL: originOf(ports[index]),
        webServer: ports.map((port, i) => ({
            name: `server ${i}`,
            command: 'node e2e/server.mjs',
            url: `${originOf(port)}/robots.txt`,
            // Never a server that is already running: it could be serving real data.
            reuseExistingServer: false,
            env: { ORIGIN: originOf(port), PORT: String(port), HOST: '127.0.0.1' },
            // A fresh install logs the token that choosing the first access code takes.
            wait: {
                stdout: new RegExp(
                    `Setup token to choose the first access code: (?<setup_token_${i}>[A-Z0-9-]+)`
                )
            },
            stdout: 'pipe' as const,
            gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 5000 }
        }))
    };
}
