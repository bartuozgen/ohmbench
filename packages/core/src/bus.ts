export function expandBus(label: string): string[] {
    return label.split(',').flatMap(part => {
        const m = /^(.*?)\[(-?\d+):(-?\d+)\](.*)$/.exec(part);
        if (!m)
            return [part];
        const a = Number(m[2]), b = Number(m[3]);
        if (Math.abs(b - a) > 65535)
            throw new Error('Bus exceeds 65536 bits');
        return Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => m[1] + '[' + (a + i * Math.sign(b - a)) + ']' + m[4]);
    });
}
