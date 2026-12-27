// Reads the settings of the joy2con driver, where it notes when each Joy-Con has last connected.

export const SIDES = ['left', 'right'];

/** The controllers in the driver's settings, as a map from their address. */
export function parseControllers(text) {
    const known = new Map();
    let controllers;
    try {
        controllers = JSON.parse(text)?.controllers;
    } catch {
        return known;
    }
    for (const [address, controller] of Object.entries(controllers ?? {})) {
        if (SIDES.includes(controller?.side)) {
            known.set(address, {
                side: controller.side,
                lastSeen: Number(controller.last_seen) || 0,
            });
        }
    }
    return known;
}

/** The sides that have connected between two readings of the settings. */
export function newlyConnected(before, after) {
    return [...after].filter(([address, {lastSeen}]) => lastSeen > (before.get(address)?.lastSeen ?? 0))
        .map(([, {side}]) => side);
}

/** The sides that have disconnected between two readings of the live state. */
export function newlyDisconnected(before, after) {
    return before.filter(side => !after.includes(side));
}
