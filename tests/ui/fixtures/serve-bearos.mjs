import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(
    process.env.BEAROS_UI_DIST ?? fileURLToPath(new URL('../../../bearos-webui/dist', import.meta.url)),
);
const index = await readFile(resolve(root, 'index.html'), 'utf8');
const types = {
    '.css': 'text/css',
    '.js': 'text/javascript',
    '.json': 'application/json',
    '.svg': 'image/svg+xml',
};

createServer(async (request, response) => {
    const pathname = new URL(request.url, 'http://127.0.0.1:4380').pathname;
    const [, mount, relative] = pathname.match(/^\/(admin|account)(?:\/(.*))?$/) ?? [];
    if (!mount) {
        response.writeHead(404).end();
        return;
    }

    // Match Stalwart's base tag replacement when it mounts the shipped UI.
    if (!relative || !extname(relative) || relative === 'index.html') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(index.replace('<base href="/"', `<base href="/${mount}/"`));
        return;
    }

    const file = resolve(root, relative);
    if (!file.startsWith(root + sep)) {
        response.writeHead(404).end();
        return;
    }
    try {
        const body = await readFile(file);
        response.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' });
        response.end(body);
    } catch {
        response.writeHead(404).end();
    }
}).listen(4380, '127.0.0.1');
