// Pure helpers for the collapsed notch pill: which task wins the pill, how long it has
// been running, and which secondary tasks get a dot badge. No GI imports, so this stays
// unit-testable outside the shell.

// Dot colors for the secondary indicators, keyed by the task they stand for.
export const DOT_COLORS = {
    media: '#3584e4',
    pomodoro: '#e66100',
};

/** The task that owns the pill: AI waiting > AI working > media > pomodoro > idle. */
export function rankPriority({aiWaiting, aiWorking, mediaPlaying, pomodoroRunning}) {
    if (aiWaiting)
        return 'ai-waiting';
    if (aiWorking)
        return 'ai-working';
    if (mediaPlaying)
        return 'media';
    if (pomodoroRunning)
        return 'pomodoro';
    return 'idle';
}

/** Whole minutes since `startedAtMs`, as a compact label like "4m". */
export function formatElapsedMinutes(startedAtMs, nowMs = Date.now()) {
    const minutes = Math.floor(Math.max(0, nowMs - startedAtMs) / 60000);
    return `${minutes}m`;
}

/**
 * The dot colors shown beside the pill wings for tasks that are active but did not win
 * the priority, in priority order. The primary task never gets a dot of its own.
 */
export function getDotBadges({mediaPlaying, pomodoroRunning, primaryPriority}) {
    const dots = [];
    if (mediaPlaying && primaryPriority !== 'media')
        dots.push(DOT_COLORS.media);
    if (pomodoroRunning && primaryPriority !== 'pomodoro')
        dots.push(DOT_COLORS.pomodoro);
    return dots;
}
