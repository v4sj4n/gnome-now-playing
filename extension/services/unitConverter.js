// Converts between units. No GI imports, so this stays testable outside the shell.

import {CalculatorError, calculate} from './calculator.js';

// Of each unit: its symbol, how many of the first one it is, and other ways to write it.
// A temperature also has where its zero is.
const inch = 0.0254;
const pound = 0.45359237;
const gallon = 3.785411784;
export const KINDS = [
    {name: 'length', label: 'Length', pair: ['km', 'mi'], units: [
        ['m', 1, 'meter', 'meters', 'metre', 'metres'], ['km', 1000, 'kilometer', 'kilometers', 'kilometre', 'kilometres'],
        ['cm', 0.01, 'centimeter', 'centimeters'], ['mm', 0.001, 'millimeter', 'millimeters'],
        ['in', inch, '"', 'inch', 'inches'], ['ft', 12 * inch, "'", 'foot', 'feet'],
        ['yd', 36 * inch, 'yard', 'yards'], ['mi', 63360 * inch, 'mile', 'miles']]},
    {name: 'weight', label: 'Weight', pair: ['kg', 'lb'], units: [
        ['kg', 1, 'kilo', 'kilos', 'kilogram', 'kilograms'], ['g', 0.001, 'gram', 'grams'],
        ['mg', 1e-6, 'milligram', 'milligrams'], ['t', 1000, 'tonne', 'tonnes'],
        ['lb', pound, 'lbs', 'pound', 'pounds'], ['oz', pound / 16, 'ounce', 'ounces'], ['st', 14 * pound, 'stone']]},
    {name: 'temperature', label: 'Temp', pair: ['°C', '°F'], units: [
        ['K', 1, 'kelvin'], ['°C', 1, 'c', 'celsius'], ['°F', 5 / 9, 'f', 'fahrenheit']],
    zeros: {'°C': 273.15, '°F': 459.67 * 5 / 9}},
    {name: 'volume', label: 'Volume', pair: ['L', 'gal'], units: [
        ['L', 1, 'liter', 'liters', 'litre', 'litres'], ['mL', 0.001, 'milliliter', 'milliliters'],
        ['m³', 1000, 'm3'], ['gal', gallon, 'gallon', 'gallons'], ['pt', gallon / 8, 'pint', 'pints'],
        ['cup', gallon / 16, 'cups'], ['fl oz', gallon / 128, 'floz']]},
    {name: 'area', label: 'Area', pair: ['m²', 'ft²'], units: [
        ['m²', 1, 'm2', 'sqm'], ['km²', 1e6, 'km2'], ['cm²', 1e-4, 'cm2'], ['ha', 1e4, 'hectare', 'hectares'],
        ['ft²', (12 * inch) ** 2, 'ft2', 'sqft'], ['ac', 4046.8564224, 'acre', 'acres'], ['mi²', (63360 * inch) ** 2, 'mi2']]},
    {name: 'speed', label: 'Speed', pair: ['km/h', 'mph'], units: [
        ['m/s', 1, 'mps'], ['km/h', 1 / 3.6, 'kmh', 'kph'], ['mph', 63360 * inch / 3600, 'mi/h'],
        ['ft/s', 12 * inch], ['kn', 1852 / 3600, 'knot', 'knots']]},
    {name: 'data', label: 'Data', pair: ['GB', 'GiB'], units: [
        ['B', 1, 'byte', 'bytes'], ['kB', 1e3], ['MB', 1e6], ['GB', 1e9], ['TB', 1e12],
        ['MiB', 2 ** 20], ['GiB', 2 ** 30], ['TiB', 2 ** 40]]},
    {name: 'time', label: 'Time', pair: ['h', 'min'], units: [
        ['s', 1, 'sec', 'second', 'seconds'], ['min', 60, 'mins', 'minute', 'minutes'],
        ['h', 3600, 'hr', 'hrs', 'hour', 'hours'], ['d', 86400, 'day', 'days'],
        ['wk', 604800, 'week', 'weeks'], ['yr', 31557600, 'year', 'years']]},
];

const byName = new Map();
for (const kind of KINDS) {
    for (const [symbol, , ...others] of kind.units) {
        for (const name of [symbol, ...others])
            byName.set(name.toLowerCase(), {kind: kind.name, unit: symbol});
    }
}
// So that "km" is not taken for "m".
const names = [...byName.keys()].sort((a, b) => b.length - a.length);

function trailingUnit(text) {
    const lower = text.toLowerCase();
    const name = names.find(candidate => lower.endsWith(candidate) &&
        !/[\p{L}/°]/u.test(lower.at(-candidate.length - 1) ?? ''));
    return name ? {...byName.get(name), amount: text.slice(0, -name.length).trim()} : null;
}

/**
 * Takes "5 km to mi" apart.
 *
 * @returns {{amount: string, kind?: string, from?: string, to?: string}} only the amount
 *   if no unit was written, and no `to` if there was only one
 */
export function parseConversion(text) {
    const source = text.trim();
    for (const match of source.matchAll(/\s(?:to|in|as)(?=\s)|=|→/gi)) {
        const from = trailingUnit(source.slice(0, match.index).trim());
        const to = byName.get(source.slice(match.index + match[0].length).trim().toLowerCase());
        if (from && to && from.kind === to.kind)
            return {amount: from.amount, kind: from.kind, from: from.unit, to: to.unit};
    }
    const only = trailingUnit(source);
    return only ? {amount: only.amount, kind: only.kind, from: only.unit} : {amount: source};
}

/** The converted amount, which may be a calculation, as text; an empty one without an amount. Throws a CalculatorError. */
export function convert(amount, kindName, from, to) {
    const text = calculate(amount);
    if (!text)
        return '';
    const {units, zeros = {}} = KINDS.find(({name}) => name === kindName);
    const factor = symbol => units.find(([unit]) => unit === symbol)[1];
    const base = Number(text) * factor(from) + (zeros[from] ?? 0);
    if (kindName === 'temperature' && base < -1e-9)
        throw new CalculatorError('Colder than absolute zero');
    const value = (base - (zeros[to] ?? 0)) / factor(to);
    if (!Number.isFinite(value))
        throw new CalculatorError('Too large');
    // Taking the zeros off leaves noise in the last digits of a temperature near its own.
    const clean = Object.keys(zeros).length ? Number(value.toFixed(9)) : value;
    return String(Number(clean.toPrecision(8)) + 0);
}

/** What the converter is set to. Each kind remembers its own two units. */
export class ConverterState {
    constructor() {
        this.text = '1';
        this.kind = 'length';
        this._pairs = new Map(KINDS.map(({name, pair}) => [name, [...pair]]));
    }

    get from() {
        return this._pairs.get(this.kind)[0];
    }

    get to() {
        return this._pairs.get(this.kind)[1];
    }

    get amount() {
        return parseConversion(this.text).amount;
    }

    /** Units in the text choose the ones to convert between. */
    type(text) {
        this.text = text;
        const {kind, from, to} = parseConversion(text);
        if (!kind)
            return;
        this.kind = kind;
        this._choose(from, to);
    }

    // The other one makes way if it is the same.
    _choose(from, to) {
        const pair = this._pairs.get(this.kind);
        const [oldFrom, oldTo] = pair;
        pair[0] = from ?? (to === oldFrom ? oldTo : oldFrom);
        pair[1] = to ?? (from === oldTo ? oldFrom : oldTo);
    }

    setKind(kind) {
        this.text = this.amount;
        this.kind = kind;
    }

    setFrom(unit) {
        this.text = this.amount;
        this._choose(unit, null);
    }

    setTo(unit) {
        this.text = this.amount;
        this._choose(null, unit);
    }

    swap() {
        this.setFrom(this.to);
    }

    /** Throws a CalculatorError. */
    get result() {
        return convert(this.amount, this.kind, this.from, this.to);
    }
}
