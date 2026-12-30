// SPDX-License-Identifier: GPL-2.0-or-later
// RFC 7541 Appendix B Huffman codes for ASCII symbols 32..126 and EOS (256)
const HUFFMAN_ASCII = [
    [32, 0x14, 6], [33, 0x3f8, 10], [34, 0x3f9, 10], [35, 0xffa, 12], [36, 0x1ff9, 13], [37, 0x15, 6],
    [38, 0xf8, 8], [39, 0x7fa, 11], [40, 0x3fa, 10], [41, 0x3fb, 10], [42, 0xf9, 8], [43, 0x7fb, 11],
    [44, 0xfa, 8], [45, 0x16, 6], [46, 0x17, 6], [47, 0x18, 6], [48, 0x0, 5], [49, 0x1, 5], [50, 0x2, 5],
    [51, 0x19, 6], [52, 0x1a, 6], [53, 0x1b, 6], [54, 0x1c, 6], [55, 0x1d, 6], [56, 0x1e, 6], [57, 0x1f, 6],
    [58, 0x5c, 7], [59, 0xfb, 8], [60, 0x7ffc, 15], [61, 0x20, 6], [62, 0xffb, 12], [63, 0x3fc, 10],
    [64, 0x1ffa, 13], [65, 0x21, 6], [66, 0x5d, 7], [67, 0x5e, 7], [68, 0x5f, 7], [69, 0x60, 7],
    [70, 0x61, 7], [71, 0x62, 7], [72, 0x63, 7], [73, 0x64, 7], [74, 0x65, 7], [75, 0x66, 7],
    [76, 0x67, 7], [77, 0x68, 7], [78, 0x69, 7], [79, 0x6a, 7], [80, 0x6b, 7], [81, 0x6c, 7],
    [82, 0x6d, 7], [83, 0x6e, 7], [84, 0x6f, 7], [85, 0x70, 7], [86, 0x71, 7], [87, 0x72, 7],
    [88, 0xfc, 8], [89, 0x73, 7], [90, 0xfd, 8], [91, 0x1ffb, 13], [92, 0x7fff0, 19], [93, 0x1ffc, 13],
    [94, 0x3ffc, 14], [95, 0x22, 6], [96, 0x7ffd, 15], [97, 0x3, 5], [98, 0x23, 6], [99, 0x4, 5],
    [100, 0x24, 6], [101, 0x5, 5], [102, 0x25, 6], [103, 0x26, 6], [104, 0x27, 6], [105, 0x6, 5],
    [106, 0x74, 7], [107, 0x75, 7], [108, 0x28, 6], [109, 0x29, 6], [110, 0x2a, 6], [111, 0x7, 5],
    [112, 0x2b, 6], [113, 0x76, 7], [114, 0x2c, 6], [115, 0x8, 5], [116, 0x9, 5], [117, 0x2d, 6],
    [118, 0x77, 7], [119, 0x78, 7], [120, 0x79, 7], [121, 0x7a, 7], [122, 0x7b, 7], [123, 0x7ffe, 15],
    [124, 0x7fc, 11], [125, 0x3ffd, 14], [126, 0x1ffd, 13],
];

const CONTROL_CODES = [
    [0, 0x1ff8, 13], [1, 0x7fffd8, 23], [9, 0xffffea, 24], [10, 0x3ffffffc, 30], [13, 0x3ffffffd, 30],
    [256, 0x3fffffff, 30],
];

const BY_SYM = new Map();
for (const entry of [...HUFFMAN_ASCII, ...CONTROL_CODES])
    BY_SYM.set(entry[0], entry);

let trieRoot = null;

function getTrie() {
    if (trieRoot)
        return trieRoot;
    const root = {sym: -1, 0: null, 1: null};
    for (const [sym, code, len] of [...HUFFMAN_ASCII, ...CONTROL_CODES]) {
        let node = root;
        for (let bit = len - 1; bit >= 0; bit--) {
            const b = (code >>> bit) & 1;
            if (!node[b])
                node[b] = {sym: -1, 0: null, 1: null};
            node = node[b];
        }
        node.sym = sym;
    }
    trieRoot = root;
    return root;
}

export function decodeHuffman(bytes) {
    const root = getTrie();
    const out = [];
    let node = root;
    let ones = 0;
    let bitsSinceSym = 0;
    for (let i = 0; i < bytes.length; i++) {
        const byte = bytes[i];
        for (let shift = 7; shift >= 0; shift--) {
            const bit = (byte >>> shift) & 1;
            node = node[bit];
            bitsSinceSym++;
            ones = bit === 1 ? ones + 1 : 0;
            if (!node)
                throw new Error('Invalid HPACK Huffman code');
            if (node.sym === 256)
                throw new Error('Unexpected HPACK EOS symbol');
            if (node.sym >= 0) {
                out.push(node.sym);
                node = root;
                bitsSinceSym = 0;
                ones = 0;
            }
        }
    }
    if (bitsSinceSym > 7 || ones !== bitsSinceSym)
        throw new Error('Invalid HPACK Huffman padding');
    return out;
}

export function encodeHuffman(str) {
    const out = [];
    let acc = 0;
    let bits = 0;
    for (let i = 0; i < str.length; i++) {
        const sym = str.charCodeAt(i);
        const entry = BY_SYM.get(sym);
        if (!entry)
            return null;
        const [, code, len] = entry;
        for (let b = len - 1; b >= 0; b--) {
            acc = (acc << 1) | ((code >>> b) & 1);
            bits++;
            if (bits === 8) {
                out.push(acc);
                acc = 0;
                bits = 0;
            }
        }
    }
    if (bits > 0)
        out.push((acc << (8 - bits)) | ((1 << (8 - bits)) - 1));
    return new Uint8Array(out);
}
