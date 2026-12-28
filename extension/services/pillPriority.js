// Pure helpers for the collapsed notch pill: which task wins the pill, how long it has
// been running, and which secondary tasks get a dot badge. No GI imports, so this stays
// unit-testable outside the shell.

// Dot colors for the secondary indicators, keyed by the task they stand for.
export const DOT_COLORS = {
    ai: '#c061cb',
    media: '#3584e4',
    pomodoro: '#e66100',
    shelf: '#2ec27e',
    awake: '#f8e45c',
};

export const PRIORITY_TABS = {'ai-waiting': 'ai', 'ai-working': 'ai', media: 'media', pomodoro: 'utilities'};

// How long the panel remembers its tab after it closes.
export const REMEMBER_TAB_MS = 60_000;

/** The tab to open on, or null to stay on the one that was open `closedMs` ago. */
export function openingTab(priority, dashboard, closedMs = Infinity) {
    if (closedMs >= 0 && closedMs < REMEMBER_TAB_MS)
        return null;
    return dashboard ? 'home' : PRIORITY_TABS[priority] ?? 'home';
}

export const PRIORITY_MODES = ['ai', 'waiting', 'music'];

/**
 * The task that owns the pill according to `mode`:
 * - `'ai'` (default): AI waiting > AI working > media > pomodoro > idle.
 * - `'waiting'`: AI waiting > media > AI working > pomodoro > idle.
 * - `'music'`: media > AI waiting > AI working > pomodoro > idle.
 */
export function rankPriority({aiWaiting, aiWorking, mediaPlaying, pomodoroRunning, mode = 'ai'}) {
    if (mode === 'music') {
        if (mediaPlaying)
            return 'media';
        if (aiWaiting)
            return 'ai-waiting';
        if (aiWorking)
            return 'ai-working';
    } else if (mode === 'waiting') {
        if (aiWaiting)
            return 'ai-waiting';
        if (mediaPlaying)
            return 'media';
        if (aiWorking)
            return 'ai-working';
    } else {
        if (aiWaiting)
            return 'ai-waiting';
        if (aiWorking)
            return 'ai-working';
        if (mediaPlaying)
            return 'media';
    }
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
 * the priority, in priority order. The primary task never gets a dot of its own. Files on
 * the shelf and keep awake never win, so they always have theirs.
 */
export function getDotBadges({aiActive = false, mediaPlaying, pomodoroRunning, shelfFilled, awake, primaryPriority}) {
    const dots = [];
    const showingAi = primaryPriority === 'ai-waiting' || primaryPriority === 'ai-working';
    if (aiActive && !showingAi)
        dots.push(DOT_COLORS.ai);
    if (mediaPlaying && primaryPriority !== 'media')
        dots.push(DOT_COLORS.media);
    if (pomodoroRunning && primaryPriority !== 'pomodoro')
        dots.push(DOT_COLORS.pomodoro);
    if (shelfFilled)
        dots.push(DOT_COLORS.shelf);
    if (awake)
        dots.push(DOT_COLORS.awake);
    return dots;
}
