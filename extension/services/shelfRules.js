// Pure rules of the shelf: which dropped URIs it takes, how its list is stored, and the names
// and texts around it. No GI imports, so this stays unit-testable outside the shell.

export const MAX_ITEMS = 100;

/** The local files in a text/uri-list, in order and without repeats. */
export function parseUriList(text) {
    const uris = text.split(/\r?\n/)
        .map(line => line.trim())
        .filter(line => line.startsWith('file:///'));
    return [...new Set(uris)];
}

/** What goes on the clipboard; the format ends every line with CRLF. */
export function toUriList(uris) {
    return uris.map(uri => `${uri}\r\n`).join('');
}

export function serializeShelf(uris) {
    return JSON.stringify({version: 1, uris});
}

/** The stored URIs, or null when the file is not a shelf. */
export function parseShelf(text) {
    try {
        const {version, uris} = JSON.parse(text);
        if (version !== 1 || !Array.isArray(uris))
            return null;
        return parseUriList(uris.filter(uri => typeof uri === 'string').join('\n')).slice(0, MAX_ITEMS);
    } catch {
        return null;
    }
}

/** "photo.jpg" as "photo (2).jpg", for a folder that already has the first. */
export function numberedName(name, n) {
    const dot = name.lastIndexOf('.');
    return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
}

export function countLabel(n) {
    return n === 1 ? '1 item' : `${n} items`;
}

/** One line on a PolyDrop transfer, from its state on the bus. */
export function transferStatus({state, size, done, code, hint}) {
    switch (state) {
    case 'waiting':
        return code ? `Waiting for an answer · code ${code}` : 'Waiting for an answer';
    case 'transferring':
        return size > 0 ? `Sending ${Math.min(100, Math.floor(100 * done / size))}%` : 'Sending';
    case 'completed':
        return 'Sent';
    default:
        return hint || {declined: 'Declined', expired: 'No answer', cancelled: 'Cancelled'}[state] || 'Not sent';
    }
}
