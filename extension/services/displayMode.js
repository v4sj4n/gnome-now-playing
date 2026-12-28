// Connector names are shared by GDK (preferences) and Mutter (Shell). Monitor
// numbers change when the primary display changes or a dock is reconnected.
export const DISPLAY_MODES = ['auto', 'notch', 'indicator'];

export function displayMode(overrides, connector) {
    const mode = overrides[connector];
    return DISPLAY_MODES.includes(mode) ? mode : 'auto';
}

export function setDisplayMode(overrides, connector, mode) {
    const next = {...overrides};
    if (mode === 'auto')
        delete next[connector];
    else if (DISPLAY_MODES.includes(mode))
        next[connector] = mode;
    return next;
}

export function monitorMode(settings, monitor) {
    const logical = global.backend.get_monitor_manager().get_logical_monitors()
        .find(item => item.get_number() === monitor?.index);
    const connector = logical?.get_monitors()[0]?.get_connector();
    return displayMode(settings.get_value('monitor-views').recursiveUnpack(), connector);
}
