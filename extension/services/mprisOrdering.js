/**
 * Pure current-player selection, extracted from Players._pick() in
 * extension/players.js so the ordering can be unit-tested outside GNOME
 * Shell (players.js imports resource:/// modules that plain gjs cannot
 * resolve). Players._pick() delegates to this function.
 *
 * A player without a track title is never picked: a browser keeps its player
 * on the bus, without a track, after the tab that played is gone.
 *
 * Priority: the selected player, then the most-recently-started player among
 * those playing, then the current one if it still has a track, then the
 * first source. Returns null when there is no source.
 *
 * @param {Array} players every known player, {busName, title, playing, startedAt}
 * @param {string} selectedBusName the selected player's bus name, '' to pick by itself
 * @param {object|null} current the current player, if any
 * @returns {object|null} the player that should become current
 */
export function pickCurrent(players, selectedBusName, current) {
    const sources = players.filter(player => player.title);
    const playing = sources.filter(player => player.playing)
        .sort((a, b) => b.startedAt - a.startedAt);
    return sources.find(player => player.busName === selectedBusName) ?? playing[0] ??
        (sources.includes(current) ? current : sources[0]) ?? null;
}
