// The part of the protocol of Sony headphones that tells their colour. A message is
// 0x3e, escaped (type, sequence number, length in 4 bytes, payload, sum), 0x3c. Each one is
// acknowledged with the other sequence number. As documented by
// https://github.com/mos9527/SonyHeadphonesClient (MIT).

export const SONY_UUID = '956c7b26-d49a-4ba8-b03f-b17d393cb6e2';
export const ACK = 0x01;
export const COMMAND = 0x0c;
export const HELLO = [0x00, 0x00];
export const ASK_COLOR = [0x04, 0x03];

const [START, END, ESCAPE] = [0x3e, 0x3c, 0x3d];
const COLORS = [null, 'black', 'white', 'silver', 'red', 'blue', 'pink', 'yellow', 'green', 'gray', 'gold',
    'cream', 'orange', 'brown', 'violet'];
// Nothing that is asked for here is longer.
const MAX_LENGTH = 4096;

const sum = bytes => bytes.reduce((total, byte) => total + byte, 0) & 0xff;

export function encode(type, sequence, payload = []) {
    const body = [type, sequence, 0, 0, payload.length >> 8, payload.length & 0xff, ...payload];
    const escaped = [...body, sum(body)].flatMap(byte =>
        byte >= END && byte <= START ? [ESCAPE, byte & 0xef] : [byte]);
    return new Uint8Array([START, ...escaped, END]);
}

/** Takes bytes as they come, and gives the messages that are complete: {type, sequence, payload}. */
export class Decoder {
    push(bytes) {
        const messages = [];
        for (const byte of bytes) {
            if (byte === START) {
                this._body = [];
                this._escape = false;
            } else if (!this._body) {
                continue;
            } else if (byte === END) {
                const body = this._body;
                this._body = null;
                const [type, sequence, a, b, c, d] = body;
                if (body.length >= 7 && sum(body.slice(0, -1)) === body.at(-1) &&
                    a * 2 ** 24 + (b << 16) + (c << 8) + d === body.length - 7)
                    messages.push({type, sequence, payload: body.slice(6, -1)});
            } else if (byte === ESCAPE) {
                this._escape = true;
            } else {
                this._body.push(this._escape ? byte | 0x10 : byte);
                this._escape = false;
                if (this._body.length > MAX_LENGTH)
                    this._body = null;
            }
        }
        return messages;
    }
}

/** The colour in an answer to ASK_COLOR, null when it is unknown, undefined for any other message. */
export function parseColor(payload) {
    if (payload[0] !== 0x05 || payload[1] !== 0x03 || payload.length < 4)
        return undefined;
    // From 0x11, the same colours again.
    return COLORS[payload[3] > 0x10 ? payload[3] - 0x10 : payload[3]] ?? null;
}
