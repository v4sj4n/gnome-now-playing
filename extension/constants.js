// Shared constants — extracted from inline strings to prevent typos and ease refactoring.

// CSS class names used across multiple files.
export const CSS = {
    BAR_BUTTON: 'np-bar-button',
    WRAPPED: 'np-wrapped',
    BELOW_NOTCH: 'np-below-notch',
    PANEL: 'np-panel',
    CONTENT: 'np-content',
    TABBAR: 'np-tabbar',
    TAB: 'np-tab',
    TAB_BOX: 'np-tab-box',
    TAB_CONTENT: 'np-tab-content',
    BMS_BLUR_SKIP: 'bms-popup-blur-skip',
    LIQUID_MORPHING: 'np-liquid-morphing',
    WINGS_HIDDEN: 'np-wings-hidden',
    EXTRA_NOTCH: 'np-extra-notch',
    VEME: 'np-veme',
    VEME_LIGHT: 'np-veme-light',
    WAVE: 'np-wave',
    TRACK: 'np-track',
};

// Pill priority states.
export const PRIORITY = {
    IDLE: 'idle',
    MEDIA: 'media',
    POMODORO: 'pomodoro',
    AI_WAITING: 'ai-waiting',
    AI_WORKING: 'ai-working',
};

// Agent session states.
export const SESSION_STATE = {
    WORKING: 'working',
    WAITING: 'waiting',
    DONE: 'done',
    FAILED: 'failed',
};

// Pomodoro timer states.
export const POMODORO_STATE = {
    IDLE: 'idle',
    RUNNING: 'running',
    PAUSED: 'paused',
    COMPLETED: 'completed',
};

// Fan control modes.
export const FAN_MODE = {
    AUTO: 'auto',
    MANUAL: 'manual',
};

// Tab names.
export const TAB = {
    HOME: 'home',
    MEDIA: 'media',
    UTILITIES: 'utilities',
    SHELF: 'shelf',
    CLIPBOARD: 'clipboard',
    MONITOR: 'monitor',
    AI: 'ai',
};
