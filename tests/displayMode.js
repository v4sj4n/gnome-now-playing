import {displayMode, setDisplayMode} from '../extension/services/displayMode.js';
import {openingTab} from '../extension/services/pillPriority.js';

function equal(actual, expected, name) {
    if (actual !== expected)
        throw new Error(`${name}: expected ${expected}, got ${actual}`);
    print(`PASS ${name}`);
}

const original = {'eDP-1': 'notch'};
const both = setDisplayMode(original, 'DP-3', 'indicator');
equal(displayMode(both, 'eDP-1'), 'notch', 'an external override keeps the built-in choice');
equal(displayMode(both, 'DP-3'), 'indicator', 'the external display can use a compact indicator');
equal(displayMode(original, 'DP-3'), 'auto', 'editing the mapping leaves the old value intact');
equal(displayMode(both, 'HDMI-A-1'), 'auto', 'a new connector follows automatic placement');
equal(displayMode({'DP-3': 'unknown'}, 'DP-3'), 'auto', 'unknown modes fall back to automatic');
const reset = setDisplayMode(both, 'eDP-1', 'auto');
equal(Object.hasOwn(reset, 'eDP-1'), false, 'automatic clears only the selected connector');
equal(displayMode(reset, 'DP-3'), 'indicator', 'reset preserves disconnected monitors');

for (const [priority, tab] of [
    ['ai-working', 'ai'], ['ai-waiting', 'ai'], ['media', 'media'], ['pomodoro', 'utilities'], ['idle', 'home'],
]) {
    equal(openingTab(priority, true), 'home', `dashboard opens for ${priority}`);
    equal(openingTab(priority, false), tab, `follow mode handles ${priority}`);
}
