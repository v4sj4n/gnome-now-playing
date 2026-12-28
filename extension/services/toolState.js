import {ConverterState} from './unitConverter.js';

/** What the tools in Utilities were last used for. Kept while their tab is closed, not saved. */
export class ToolState {
    constructor() {
        this.tool = 'note';
        this.expression = '';
        /** The last calculation that was copied, or an empty text. */
        this.earlier = '';
        this.converter = new ConverterState();
        /** Null follows the link that was copied last. */
        this.qrText = null;
    }

    showQr(text, panel) {
        this.tool = 'qr';
        this.qrText = text;
        panel.setTab('utilities');
    }
}
