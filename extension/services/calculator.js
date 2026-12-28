// A small calculator without eval: + - * / ^, brackets and percentages. No GI imports, so
// this stays testable outside the shell.

/** What cannot be calculated; the message is for the user. */
export class CalculatorError extends Error {}

const SYMBOLS = {'×': '*', '·': '*', '÷': '/', '−': '-', '–': '-', '**': '^'};
const TOKEN = /\s*(?:(\d+(?:\.\d*)?(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)|(\*\*|[-+*/^()%×·÷−–]))/iy;
const MAX_LENGTH = 200;

function tokenize(text) {
    if (text.length > MAX_LENGTH)
        throw new CalculatorError('Too long to calculate');
    if (text.includes(','))
        throw new CalculatorError('Use a point for decimals');
    const tokens = [];
    const source = text.trimEnd();
    TOKEN.lastIndex = 0;
    while (TOKEN.lastIndex < source.length) {
        const match = TOKEN.exec(source);
        if (!match)
            throw new CalculatorError('Only numbers and + - * / ^ % ( )');
        tokens.push(match[1] === undefined ? SYMBOLS[match[2]] ?? match[2] : Number(match[1]));
    }
    return tokens;
}

class Parser {
    constructor(tokens) {
        this._tokens = tokens;
        this._index = 0;
    }

    _take(...symbols) {
        const token = this._tokens[this._index];
        if (!symbols.includes(token))
            return null;
        this._index++;
        return token;
    }

    parse() {
        const value = this._sum();
        if (this._index < this._tokens.length)
            throw new CalculatorError('Not finished yet');
        return value;
    }

    // A percentage that is added or taken off is one of what stands before it: 200 + 10% is 220.
    _sum() {
        let {value} = this._product();
        for (let sign = this._take('+', '-'); sign; sign = this._take('+', '-')) {
            const right = this._product();
            const amount = right.percent ? value * right.value : right.value;
            value = sign === '+' ? value + amount : value - amount;
        }
        return value;
    }

    _product() {
        let {value, percent} = this._signed();
        for (let sign = this._take('*', '/'); sign; sign = this._take('*', '/')) {
            const right = this._signed().value;
            if (sign === '/' && right === 0)
                throw new CalculatorError('Cannot divide by zero');
            value = sign === '*' ? value * right : value / right;
            percent = false;
        }
        return {value, percent};
    }

    _signed() {
        const sign = this._take('+', '-');
        if (!sign)
            return this._power();
        const {value, percent} = this._signed();
        return {value: sign === '-' ? -value : value, percent};
    }

    // Before the sign, and from the right: -2^2 is -4, 2^3^2 is 512.
    _power() {
        const base = this._atom();
        if (!this._take('^'))
            return base;
        return {value: base.value ** this._signed().value, percent: false};
    }

    _atom() {
        let value = this._tokens[this._index];
        if (typeof value === 'number') {
            this._index++;
        } else if (this._take('(')) {
            value = this._sum();
            if (!this._take(')'))
                throw new CalculatorError('Not finished yet');
        } else {
            throw new CalculatorError('Not finished yet');
        }
        let percent = false;
        while (this._take('%')) {
            value /= 100;
            percent = true;
        }
        return {value, percent};
    }
}

/** The result as text, or an empty one if there is nothing to calculate. Throws a CalculatorError. */
export function calculate(text) {
    const tokens = tokenize(text);
    if (!tokens.length)
        return '';
    const value = new Parser(tokens).parse();
    if (!Number.isFinite(value))
        throw new CalculatorError(Number.isNaN(value) ? 'No real result' : 'Too large');
    // Without the noise of binary fractions, as in 0.1 + 0.2; and no negative zero.
    return String(Number(value.toPrecision(12)) + 0);
}
