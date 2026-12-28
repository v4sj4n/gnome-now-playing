import System from 'system';
import {CalculatorError, calculate} from '../extension/services/calculator.js';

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

for (const [text, expected] of [
    ['', ''], ['   ', ''], ['7', '7'], ['45 * 1.2', '54'], ['1920/16', '120'], ['2+3*4', '14'], ['(2+3)*4', '20'],
    ['10-4-3', '3'], ['100/10/2', '5'], ['0.1+0.2', '0.3'], ['.5*4', '2'], ['-2^2', '-4'], ['2^3^2', '512'],
    ['2**3', '8'], ['2^-1', '0.5'], ['5--3', '8'], ['3×4', '12'], ['12÷4', '3'], ['5−2', '3'], ['1e3+1', '1001'],
    ['50%', '0.5'], ['200+10%', '220'], ['200-10%', '180'], ['200*10%', '20'], ['200+10%*2', '200.2'], ['0*-1', '0'],
    ['100 + (5+5)%', '110'], ['1/3', '0.333333333333'],
])
    test(`${text || 'nothing'} = ${expected || 'nothing'}`, () => {
        const actual = calculate(text);
        if (actual !== expected)
            throw new Error(`got ${actual}`);
    });

for (const text of ['2+', '(2+3', '2+3)', '2 3', '5/0', '1,5', 'abc', 'print(1)', '9^9^9^9', '(0-1)^0.5', '1'.repeat(300)])
    test(`${text.slice(0, 20)} is refused`, () => {
        try {
            calculate(text);
        } catch (error) {
            if (error instanceof CalculatorError)
                return;
            throw error;
        }
        throw new Error('it was accepted');
    });

if (failures)
    System.exit(1);
