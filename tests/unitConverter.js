import System from 'system';
import {CalculatorError} from '../extension/services/calculator.js';
import {ConverterState, KINDS, convert} from '../extension/services/unitConverter.js';

let failures = 0;

function test(name, fn) {
    try {
        fn();
        print(`PASS ${name}`);
    } catch (error) {
        failures++;
        print(`FAIL ${name}: ${error.message}`);
    }
}

function equal(actual, expected) {
    if (actual !== expected)
        throw new Error(`expected ${expected}, got ${actual}`);
}

for (const [text, result, unit] of [
    ['10 km to mi', '6.2137119', 'mi'], ['5 in to cm', '12.7', 'cm'], ['5 cm in in', '1.9685039', 'in'],
    ['6 ft in cm', '182.88', 'cm'], ['1e3 m to km', '1', 'km'], ['100km/h to mph', '62.137119', 'mph'],
    ['36 km/h to m/s', '10', 'm/s'], ['32 F to C', '0', '°C'], ['-40 °C to °F', '-40', '°F'], ['100 c to k', '373.15', 'K'],
    ['98.6 fahrenheit to celsius', '37', '°C'], ['0 K to C', '-273.15', '°C'], ['1 GiB to MB', '1073.7418', 'MB'],
    ['1 gal to fl oz', '128', 'fl oz'], ['16 oz = lb', '1', 'lb'], ['(2 + 3) * 2 kg to g', '10000', 'g'],
    ['2 m2 to ft2', '21.527821', 'ft²'], ['90 min to h', '1.5', 'h'], ['5 kg', '11.023113', 'lb'], ['5 lb', '2.2679619', 'kg'],
])
    test(text, () => {
        const state = new ConverterState();
        state.type(text);
        equal(state.result, result);
        equal(state.to, unit);
    });

test('every unit converts to itself', () => {
    for (const {name, units} of KINDS) {
        for (const [unit] of units)
            equal(convert('7', name, unit, unit), '7');
    }
});

test('chips replace the units that were typed', () => {
    const state = new ConverterState();
    state.type('10 km to mi');
    state.setTo('m');
    equal(state.text, '10');
    equal(state.result, '10000');
    state.swap();
    equal(`${state.from} ${state.to}`, 'm km');
    state.setFrom('km');
    equal(`${state.from} ${state.to}`, 'km m');
    state.setKind('weight');
    state.setKind('length');
    equal(`${state.from} ${state.to}`, 'km m');
});

test('nothing gives nothing', () => {
    const state = new ConverterState();
    state.type('');
    equal(state.result, '');
});

for (const text of ['abc', '5 km to kg', '-1 K to C', '5 parsecs to km', '1/0 km'])
    test(`${text} is refused`, () => {
        const state = new ConverterState();
        state.type(text);
        try {
            state.result;
        } catch (error) {
            if (error instanceof CalculatorError)
                return;
            throw error;
        }
        throw new Error('it was accepted');
    });

if (failures)
    System.exit(1);
