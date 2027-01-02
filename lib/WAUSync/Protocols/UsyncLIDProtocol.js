import { getBinaryNodeChild } from '../../WABinary/index.js';
export class USyncLIDProtocol {
    constructor() {
        this.name = 'lid';
    }
    getQueryElement() {
        return {
            tag: 'lid',
            attrs: {}
        };
    }
    getUserElement(user) {
        if (user.lid) {
            return {
                tag: 'lid',
                attrs: { jid: user.lid }
            };
        }
        else {
            return null;
        }
    }
    parser(node) {
        if (node.tag === 'lid') {
            if (getBinaryNodeChild(node, 'error')) {
                return null;
            }
            return node.attrs.val || null;
        }
        return null;
    }
}
//# sourceMappingURL=UsyncLIDProtocol.js.map