import {greeting} from '../extension/services/greeting.js';

for (const [hour, expected] of [
    [0, 'Good morning'], [11, 'Good morning'], [12, 'Good day'],
    [17, 'Good day'], [18, 'Good evening'], [23, 'Good evening'],
]) {
    if (greeting(hour, ' Alex Morgan ', 'alex') !== `${expected}, Alex Morgan`)
        throw new Error(`Unexpected greeting at hour ${hour}`);
    print(`PASS greeting at hour ${hour}`);
}

for (const name of [null, '', '  ', 'Unknown']) {
    if (greeting(9, name, 'alex') !== 'Good morning, alex')
        throw new Error('Expected login name fallback');
}
print('PASS account name fallback');
