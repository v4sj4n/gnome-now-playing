// The shape of each song, recorded while it plays: how loud it was in every part that has been heard.

export const PARTS = 216;
// Songs kept until the shell restarts, the ones heard last.
const MAX_SONGS = 100;
// The live bars follow the sound within this many seconds.
const LIVE = 0.08;

export class Fingerprint {
    constructor() {
        this._sums = new Float64Array(PARTS);
        this._seconds = new Float64Array(PARTS);
        /** What is heard right now, 0..1. */
        this.live = 0;
    }

    /** Adds `seconds` of sound with the loudness `level` at `progress`, 0..1, of the song. */
    record(progress, level, seconds) {
        if (!(progress >= 0 && progress <= 1) || !(level >= 0) || !(seconds > 0))
            return;
        const part = Math.min(PARTS - 1, Math.floor(progress * PARTS));
        this._sums[part] += level * seconds;
        this._seconds[part] += seconds;
        const target = Math.min(1, level / (this._loudest() || 1));
        this.live += (target - this.live) * (1 - Math.exp(-seconds / LIVE));
    }

    _level(part) {
        return this._seconds[part] ? this._sums[part] / this._seconds[part] : 0;
    }

    _loudest() {
        let loudest = 0;
        for (let part = 0; part < PARTS; part++)
            loudest = Math.max(loudest, this._level(part));
        return loudest;
    }

    /** The heights of `count` bars, 0..1, and 0 for those of which nothing has been heard. */
    heights(count = PARTS) {
        const levels = Array.from({length: count}, (_, bar) => {
            const from = Math.floor(bar * PARTS / count);
            const to = Math.max(from + 1, Math.floor((bar + 1) * PARTS / count));
            let [sum, seconds] = [0, 0];
            for (let part = from; part < to; part++) {
                sum += this._sums[part];
                seconds += this._seconds[part];
            }
            return seconds ? sum / seconds : 0;
        });
        const loudest = Math.max(...levels);
        // Squared, because the parts of a song differ little in loudness.
        return levels.map(level => loudest ? (level / loudest) ** 2 : 0);
    }
}

export class Fingerprints {
    constructor() {
        this._songs = new Map();
    }

    /** The fingerprint of what a player plays, an empty one for a new song. */
    of({artist, title, length}) {
        const key = JSON.stringify([artist, title, Math.round(length)]);
        const song = this._songs.get(key) ?? new Fingerprint();
        // Back to the end, as the one heard last.
        this._songs.delete(key);
        this._songs.set(key, song);
        if (this._songs.size > MAX_SONGS)
            this._songs.delete(this._songs.keys().next().value);
        return song;
    }

    /** Takes what the spectrum hears of a player. */
    hear(player, level, seconds) {
        if (player.playing && player.title && player.length > 0)
            this.of(player).record(player.position / player.length, level, seconds);
    }
}
