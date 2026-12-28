// Pure clipboard history rules, extracted from ClipboardStore so they can be
// unit-tested outside GNOME Shell (the store module imports resource:/// shell
// modules and gi://Meta/St that plain gjs cannot load). No GI imports here.

// Text payloads are read at most this many bytes (64 KB).
export const MAX_TEXT_BYTES = 64 * 1024;

// Password-manager MIME hints, lowercased. A mimetype matches when it equals
// a hint or ends with '/' + hint, so both the bare 'x-kde-passwordmanagerhint'
// and the full 'application/x-kde-passwordmanagerhint' are caught.
const PASSWORD_HINTS = ['x-kde-passwordmanagerhint', 'application/x-gnome-password'];

/** True when any offered mimetype is a password-manager hint. */
export function hasSensitiveMime(mimetypes) {
    return mimetypes.some(mime => {
        const lower = mime.toLowerCase();
        return PASSWORD_HINTS.some(hint => lower === hint || lower.endsWith(`/${hint}`));
    });
}

/** True when a captured text payload is non-empty and within MAX_TEXT_BYTES. */
export function acceptsTextPayload(bytes) {
    return !!bytes?.length && bytes.length <= MAX_TEXT_BYTES;
}

/** True when a captured image payload is non-empty and within maxBytes. */
export function acceptsImagePayload(bytes, maxBytes) {
    return !!bytes?.length && bytes.length <= maxBytes;
}

/**
 * Normalizes captured text: strips NUL bytes and trims. Returns null when
 * nothing but whitespace is left.
 */
export function cleanText(text) {
    const cleaned = text.replace(/\0/g, '').trim();
    return cleaned || null;
}

/** True when re-copying text would duplicate the newest text entry. */
export function isDuplicateText(entries, text) {
    return entries[0]?.type === 'text' && entries[0].text === text;
}

/** The category an entry is listed under: 'image', 'link' or 'text'. */
export function entryCategory(entry) {
    if (entry.type === 'image')
        return 'image';
    return /^(?:[a-z][a-z0-9+.-]*:\/\/|mailto:|www\.)\S+$/i.test(entry.text ?? '') ? 'link' : 'text';
}

/** Whether a search finds an entry. There is nothing to find in an image. */
export function matchesQuery(entry, query) {
    return !query || (entry.type === 'text' && !!entry.text?.toLowerCase().includes(query.toLowerCase()));
}

/**
 * Enforces the two FIFO bounds on a newest-first entry list: keeps the first
 * maxTexts text entries and the first maxImages image entries, evicting the
 * older rest. Pinned entries always stay, and do not count. Returns {kept, evicted}; does not mutate the input.
 */
export function trimEntries(entries, maxTexts, maxImages) {
    let texts = 0;
    let images = 0;
    const kept = [];
    const evicted = [];
    for (const entry of entries) {
        if (entry.pinned) {
            kept.push(entry);
            continue;
        }
        const count = entry.type === 'text' ? ++texts : ++images;
        const max = entry.type === 'text' ? maxTexts : maxImages;
        (count <= max ? kept : evicted).push(entry);
    }
    return {kept, evicted};
}

/** Serializes the entry list for the on-disk index.json. */
export function serializeEntries(entries) {
    return JSON.stringify(entries);
}

/**
 * Parses a stored index.json back into entries, dropping malformed ones.
 * Returns null when the content is not a JSON array, so the caller can keep
 * its current state.
 */
export function parseEntries(json) {
    let index;
    try {
        index = JSON.parse(json);
    } catch {
        return null;
    }
    if (!Array.isArray(index))
        return null;
    return index.filter(entry => entry && typeof entry.id === 'string' &&
        (entry.type === 'text' || entry.type === 'image'));
}
