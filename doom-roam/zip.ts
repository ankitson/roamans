// A zip archive with its files stored as they are: UZDoom's saves are zips themselves, so nothing is gained by packing.

export type ZipFile = { readonly name: string; readonly at: Date; readonly contents: Uint8Array };

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
/** Names are UTF-8. */
const UTF8 = 0x0800;

/** The archive's bytes; a name's `/` makes folders. */
export function zipOf(files: readonly ZipFile[]): Uint8Array<ArrayBuffer> {
	const parts: Uint8Array[] = [];
	const central: Uint8Array[] = [];
	let offset = 0;
	for (const { name, at, contents } of files) {
		const named = new TextEncoder().encode(name);
		// What both headers have: version, flags, stored, time, date, checksum, both sizes, the name's length, no extra.
		const shared = new Uint8Array(26);
		const view = new DataView(shared.buffer);
		view.setUint16(0, 20, true);
		view.setUint16(2, UTF8, true);
		view.setUint16(6, (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1), true);
		view.setUint16(8, ((at.getFullYear() - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(), true);
		view.setUint32(10, crc32(contents), true);
		view.setUint32(14, contents.length, true);
		view.setUint32(18, contents.length, true);
		view.setUint16(22, named.length, true);
		const local = [numbers([LOCAL, 4]), shared, named, contents];
		central.push(numbers([CENTRAL, 4], [20, 2]), shared, numbers([0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]), named);
		parts.push(...local);
		offset += lengthOf(local);
	}
	const size = lengthOf(central);
	const count = files.length;
	const end = numbers([END, 4], [0, 2], [0, 2], [count, 2], [count, 2], [size, 4], [offset, 4], [0, 2]);
	return joined([...parts, ...central, end]);
}

/** Each number in its count of bytes, the lowest first. */
function numbers(...fields: readonly (readonly [value: number, bytes: 2 | 4])[]): Uint8Array {
	return Uint8Array.from(
		fields.flatMap(([value, bytes]) => Array.from({ length: bytes }, (_, i) => (value >>> (8 * i)) & 0xff)),
	);
}

const lengthOf = (parts: readonly Uint8Array[]) => parts.reduce((sum, { length }) => sum + length, 0);

function joined(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
	const all = new Uint8Array(lengthOf(parts));
	let at = 0;
	for (const part of parts) {
		all.set(part, at);
		at += part.length;
	}
	return all;
}

function crc32(bytes: Uint8Array): number {
	let crc = -1;
	for (const byte of bytes) {
		crc ^= byte;
		for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
	}
	return ~crc >>> 0;
}
