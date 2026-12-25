// The scene's hand-made pictures, all computed, no image files: seamless noise on a sphere, a texture per planet from
// its id, spheres lit per pixel from a texture (so planets really turn), the nebula and the sun's rays.

/** A colour, 0 to 255 a channel. */
export type Rgb = readonly [number, number, number];

/** A small seeded random source (mulberry32): the same seed draws the same planet on every device. */
export function randomOf(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** A text's seed (FNV-1a). */
export function seedOf(text: string): number {
	let hash = 2166136261;
	for (let at = 0; at < text.length; at++) hash = Math.imul(hash ^ text.charCodeAt(at), 16777619);
	return hash >>> 0;
}

/** A lattice point's value, 0 to 1. */
function lattice(x: number, y: number, z: number, seed: number): number {
	let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1440662683) ^ seed;
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise at a point, 0 to 1. */
function noise(x: number, y: number, z: number, seed: number): number {
	const [x0, y0, z0] = [Math.floor(x), Math.floor(y), Math.floor(z)];
	const [fx, fy, fz] = [x - x0, y - y0, z - z0];
	const [u, v, w] = [fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy), fz * fz * (3 - 2 * fz)];
	const near = mix(
		mix(lattice(x0, y0, z0, seed), lattice(x0 + 1, y0, z0, seed), u),
		mix(lattice(x0, y0 + 1, z0, seed), lattice(x0 + 1, y0 + 1, z0, seed), u),
		v,
	);
	const far = mix(
		mix(lattice(x0, y0, z0 + 1, seed), lattice(x0 + 1, y0, z0 + 1, seed), u),
		mix(lattice(x0, y0 + 1, z0 + 1, seed), lattice(x0 + 1, y0 + 1, z0 + 1, seed), u),
		v,
	);
	return mix(near, far, w);
}

/** Layered noise, 0 to 1. */
function fbm(x: number, y: number, z: number, seed: number, octaves: number): number {
	let [sum, size, scale, total] = [0, 0.5, 1, 0];
	for (let octave = 0; octave < octaves; octave++) {
		sum += size * noise(x * scale, y * scale, z * scale, seed + octave * 101);
		total += size;
		size *= 0.5;
		scale *= 2.03;
	}
	return sum / total;
}

export function mix(a: number, b: number, t: number): number {
	return a + (b - a) * t;
}

export function clamp(value: number, low: number, high: number): number {
	return Math.min(high, Math.max(low, value));
}

function smooth(low: number, high: number, value: number): number {
	const t = clamp((value - low) / (high - low), 0, 1);
	return t * t * (3 - 2 * t);
}

/** The colour at `t` (0 to 1) along `stops`. */
function ramp(stops: readonly Rgb[], t: number): Rgb {
	const at = clamp(t, 0, 0.9999) * (stops.length - 1);
	const index = Math.floor(at);
	const [from, to] = [stops[index]!, stops[index + 1]!];
	const part = at - index;
	return [mix(from[0], to[0], part), mix(from[1], to[1], part), mix(from[2], to[2], part)];
}

/** How a planet's surface is drawn. */
type Surface = "gas" | "rock" | "ocean" | "ice";

/** A planet's palette: its surface, its colours from low to high, its air. */
type Palette = { readonly surface: Surface; readonly stops: readonly Rgb[]; readonly air: Rgb };

const PALETTES: readonly Palette[] = [
	{
		surface: "gas",
		stops: [
			[92, 38, 74],
			[214, 94, 88],
			[255, 178, 122],
			[255, 232, 196],
		],
		air: [255, 164, 130],
	},
	{
		surface: "gas",
		stops: [
			[26, 38, 110],
			[64, 96, 214],
			[128, 176, 255],
			[222, 238, 255],
		],
		air: [120, 160, 255],
	},
	{
		surface: "gas",
		stops: [
			[58, 24, 108],
			[138, 70, 214],
			[226, 140, 240],
			[255, 218, 250],
		],
		air: [206, 130, 255],
	},
	{
		surface: "gas",
		stops: [
			[104, 66, 32],
			[198, 142, 84],
			[240, 206, 150],
			[255, 244, 218],
		],
		air: [255, 214, 150],
	},
	{
		surface: "ocean",
		stops: [
			[8, 32, 92],
			[18, 92, 168],
			[62, 160, 112],
			[216, 206, 150],
		],
		air: [110, 190, 255],
	},
	{
		surface: "ocean",
		stops: [
			[4, 52, 74],
			[10, 130, 146],
			[238, 142, 116],
			[255, 214, 180],
		],
		air: [96, 236, 226],
	},
	{
		surface: "ocean",
		stops: [
			[36, 14, 78],
			[80, 44, 160],
			[240, 110, 160],
			[255, 206, 214],
		],
		air: [214, 130, 255],
	},
	{
		surface: "rock",
		stops: [
			[62, 20, 20],
			[152, 58, 36],
			[224, 118, 66],
			[255, 196, 140],
		],
		air: [255, 140, 96],
	},
	{
		surface: "rock",
		stops: [
			[22, 54, 48],
			[46, 122, 96],
			[136, 200, 132],
			[232, 244, 190],
		],
		air: [140, 244, 180],
	},
	{
		surface: "ice",
		stops: [
			[60, 104, 156],
			[128, 188, 226],
			[204, 236, 250],
			[255, 255, 255],
		],
		air: [180, 232, 255],
	},
];

/** A surface wrapped around a sphere: `width` × `height` pixels, longitude by latitude. */
export type Texture = { readonly width: number; readonly height: number; readonly pixels: Uint8ClampedArray };

const TEXTURE_WIDTH = 192;
const TEXTURE_HEIGHT = 96;

/** What a planet looks like, from its id alone. */
export type Look = {
	readonly texture: Texture;
	readonly air: Rgb;
	/** Its size among the planets, 0 to 1. */
	readonly size: number;
	readonly spin: number;
	readonly lean: number;
	/** Its rings' colour, for the few that have them. */
	readonly ring: Rgb | undefined;
};

/** The look of the planet seeded `seed`. */
export function lookOf(seed: number): Look {
	const random = randomOf(seed);
	const palette = PALETTES[Math.floor(random() * PALETTES.length)]!;
	const size = random();
	return {
		texture: textureOf(palette, seed),
		air: palette.air,
		size,
		spin: (0.12 + random() * 0.22) * (random() < 0.2 ? -1 : 1),
		lean: (random() - 0.5) * 1.1,
		ring: (palette.surface === "gas" && random() < 0.6) || random() < 0.12 ? palette.stops[2] : undefined,
	};
}

/** Paints `palette`'s surface. */
function textureOf(palette: Palette, seed: number): Texture {
	return paint((x, y, z) => {
		const grain = fbm(x * 2.2, y * 2.2, z * 2.2, seed, 5);
		switch (palette.surface) {
			case "gas": {
				const swirl = fbm(x * 1.6, y * 4.5, z * 1.6, seed + 7, 4) - 0.5;
				const band = 0.5 + 0.5 * Math.sin(y * 11 + swirl * 6.5);
				return ramp(palette.stops, band * 0.72 + grain * 0.28);
			}
			case "ocean": {
				const cloud = smooth(0.54, 0.74, fbm(x * 3 + 9, y * 5, z * 3, seed + 31, 5));
				const height = fbm(x * 1.7, y * 1.7, z * 1.7, seed + 3, 5);
				const land = height > 0.52;
				const base = land
					? ramp(palette.stops.slice(2), (height - 0.52) * 4)
					: ramp(palette.stops.slice(0, 2), height * 1.8);
				const cap = smooth(0.8, 0.92, Math.abs(y) + (grain - 0.5) * 0.25);
				const white = Math.max(cloud * 0.85, cap);
				return [mix(base[0], 255, white), mix(base[1], 255, white), mix(base[2], 255, white)];
			}
			case "ice": {
				const crack = 1 - Math.abs(fbm(x * 3, y * 3, z * 3, seed + 13, 4) - 0.5) * 9;
				return ramp(palette.stops, 0.35 + grain * 0.75 - Math.max(0, crack) * 0.4);
			}
			case "rock": {
				const ridge = Math.abs(fbm(x * 3.2, y * 3.2, z * 3.2, seed + 5, 5) - 0.5) * 3;
				return ramp(palette.stops, smooth(0.25, 0.75, grain) * 0.75 + ridge * 0.3);
			}
		}
	});
}

/** The sun's churning surface: two of these turn against each other. */
export function sunTexture(seed: number): Texture {
	const stops: readonly Rgb[] = [
		[196, 40, 60],
		[255, 106, 50],
		[255, 186, 84],
		[255, 246, 214],
	];
	return paint((x, y, z) => {
		const bend = fbm(x * 2, y * 2, z * 2, seed, 4) * 2.4;
		return ramp(stops, smooth(0.28, 0.72, fbm(x * 3 + bend, y * 3 + bend, z * 3, seed + 17, 5)));
	});
}

/** A texture painted by `colour` at each point of the unit sphere: seamless, as the noise is the sphere's own. */
function paint(colour: (x: number, y: number, z: number) => Rgb): Texture {
	const pixels = new Uint8ClampedArray(TEXTURE_WIDTH * TEXTURE_HEIGHT * 3);
	for (let row = 0; row < TEXTURE_HEIGHT; row++) {
		const latitude = (row / (TEXTURE_HEIGHT - 1) - 0.5) * Math.PI;
		for (let column = 0; column < TEXTURE_WIDTH; column++) {
			const longitude = (column / TEXTURE_WIDTH) * Math.PI * 2;
			const flat = Math.cos(latitude);
			pixels.set(
				colour(flat * Math.cos(longitude), Math.sin(latitude), flat * Math.sin(longitude)),
				(row * TEXTURE_WIDTH + column) * 3,
			);
		}
	}
	return { width: TEXTURE_WIDTH, height: TEXTURE_HEIGHT, pixels };
}

/** A canvas `width` × `height` with its context; `undefined` where the browser gives none. */
export function canvasOf(
	width: number,
	height: number,
): { readonly canvas: HTMLCanvasElement; readonly context: CanvasRenderingContext2D } | undefined {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext("2d");
	return context === null ? undefined : { canvas, context };
}

/** Where light comes from, in the view: x right, y down, z to the viewer. */
export type Light = readonly [number, number, number];

/**
 * A turning ball in a canvas of its own: each pixel's place on the sphere is worked out once, so a turn only looks its
 * texture up and lights it.
 */
export class Sphere {
	readonly canvas: HTMLCanvasElement;
	readonly #context: CanvasRenderingContext2D;
	readonly #image: ImageData;
	readonly #size: number;
	/** Per pixel: longitude (0 to 1), the texture's row, the surface's direction, its cover at the edge. */
	readonly #longitudes: Float32Array;
	readonly #rows: Uint8Array;
	readonly #normals: Float32Array;
	readonly #cover: Float32Array;

	private constructor(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D, size: number, lean: number) {
		this.canvas = canvas;
		this.#context = context;
		this.#size = size;
		this.#image = context.createImageData(size, size);
		this.#longitudes = new Float32Array(size * size);
		this.#rows = new Uint8Array(size * size);
		this.#normals = new Float32Array(size * size * 3);
		this.#cover = new Float32Array(size * size);
		const radius = size / 2 - 1;
		const [cos, sin] = [Math.cos(lean), Math.sin(lean)];
		for (let at = 0; at < size * size; at++) {
			const x = ((at % size) + 0.5 - size / 2) / radius;
			const y = (Math.floor(at / size) + 0.5 - size / 2) / radius;
			const distance = Math.hypot(x, y);
			this.#cover[at] = clamp((1 - distance) * radius + 0.5, 0, 1);
			if (this.#cover[at] === 0) continue;
			const z = Math.sqrt(Math.max(0, 1 - distance * distance));
			this.#normals.set([x, y, z], at * 3);
			const [turnedX, turnedY] = [x * cos + y * sin, y * cos - x * sin];
			this.#longitudes[at] = Math.atan2(turnedX, z) / (Math.PI * 2) + 1;
			this.#rows[at] = Math.round((Math.asin(clamp(turnedY, -1, 1)) / Math.PI + 0.5) * (TEXTURE_HEIGHT - 1));
		}
	}

	/** A ball `size` pixels across, its axis leaning by `lean`. */
	static of(size: number, lean: number): Sphere | undefined {
		const made = canvasOf(size, size);
		return made === undefined ? undefined : new Sphere(made.canvas, made.context, size, lean);
	}

	/** Draws the ball turned by `turn` (1: once around) under `light`, `air` glowing on its lit edge. */
	planet(texture: Texture, turn: number, light: Light, air: Rgb): void {
		const { data } = this.#image;
		for (let at = 0; at < this.#size * this.#size; at++) {
			const cover = this.#cover[at]!;
			if (cover === 0) continue;
			const [nx, ny, nz] = [this.#normals[at * 3]!, this.#normals[at * 3 + 1]!, this.#normals[at * 3 + 2]!];
			const facing = nx * light[0] + ny * light[1] + nz * light[2];
			const lit = 0.1 + 1.12 * smooth(-0.18, 0.95, facing);
			const edge = (1 - nz) ** 3 * smooth(-0.35, 0.6, facing) * 0.95;
			const from = this.#texel(texture, at, turn);
			data[at * 4] = texture.pixels[from]! * lit + air[0] * edge;
			data[at * 4 + 1] = texture.pixels[from + 1]! * lit + air[1] * edge;
			data[at * 4 + 2] = texture.pixels[from + 2]! * lit + air[2] * edge;
			data[at * 4 + 3] = cover * 255;
		}
		this.#context.putImageData(this.#image, 0, 0);
	}

	/** Draws the ball as a star: two surfaces turning against each other, bright of itself. */
	sun(one: Texture, two: Texture, turn: number): void {
		const { data } = this.#image;
		for (let at = 0; at < this.#size * this.#size; at++) {
			const cover = this.#cover[at]!;
			if (cover === 0) continue;
			const nz = this.#normals[at * 3 + 2]!;
			const [a, b] = [this.#texel(one, at, turn), this.#texel(two, at, 4 - turn * 0.7)];
			const heat = 0.62 + 0.5 * nz;
			data[at * 4] = Math.max(one.pixels[a]!, two.pixels[b]!) * heat + 40;
			data[at * 4 + 1] = ((one.pixels[a + 1]! + two.pixels[b + 1]!) / 2) * heat + 34 * nz;
			data[at * 4 + 2] = ((one.pixels[a + 2]! + two.pixels[b + 2]!) / 2) * heat + 24 * nz;
			data[at * 4 + 3] = cover * 255;
		}
		this.#context.putImageData(this.#image, 0, 0);
	}

	/** Where in `texture` pixel `at` looks, the ball turned by `turn`. */
	#texel(texture: Texture, at: number, turn: number): number {
		const around = this.#longitudes[at]! + turn;
		const column = Math.floor((around - Math.floor(around)) * texture.width) % texture.width;
		return (this.#rows[at]! * texture.width + column) * 3;
	}
}

/** The far background: dark space with clouds of violet, blue and rose in it. */
export function nebula(width: number, height: number, seed: number): HTMLCanvasElement | undefined {
	const made = canvasOf(width, height);
	if (made === undefined) return undefined;
	const image = made.context.createImageData(width, height);
	for (let at = 0; at < width * height; at++) {
		const x = ((at % width) / height) * 2.1;
		const y = (Math.floor(at / width) / height) * 2.1;
		const bend = fbm(x * 1.3, y * 1.3, 0.5, seed + 71, 4);
		const cloud = smooth(0.42, 0.86, fbm(x + bend * 1.7, y + bend * 1.1, 1.5, seed, 5));
		const rose = smooth(0.46, 0.84, fbm(x * 0.9 + 4 - bend, y * 0.9 + bend, 2.5, seed + 19, 5));
		const teal = smooth(0.5, 0.9, fbm(x * 0.8 + 11, y * 0.8 + bend * 1.4, 3.5, seed + 43, 4));
		// A little grain hides the steps between such dark colours.
		const grain = (lattice(at, 3, 5, seed) - 0.5) * 3;
		image.data[at * 4] = 6 + cloud * 58 + rose * 74 + teal * 4 + grain;
		image.data[at * 4 + 1] = 7 + cloud * 30 + rose * 22 + teal * 46 + grain;
		image.data[at * 4 + 2] = 18 + cloud * 104 + rose * 62 + teal * 62 + grain;
		image.data[at * 4 + 3] = 255;
	}
	made.context.putImageData(image, 0, 0);
	return made.canvas;
}

/** The sun's rays: soft beams of uneven length around a centre, turned slowly by the scene. */
export function rays(size: number, seed: number): HTMLCanvasElement | undefined {
	const made = canvasOf(size, size);
	if (made === undefined) return undefined;
	const image = made.context.createImageData(size, size);
	for (let at = 0; at < size * size; at++) {
		const x = ((at % size) + 0.5) / (size / 2) - 1;
		const y = (Math.floor(at / size) + 0.5) / (size / 2) - 1;
		const distance = Math.hypot(x, y);
		if (distance >= 1 || distance === 0) continue;
		const beam = fbm((x / distance) * 3.2, (y / distance) * 3.2, distance * 0.7, seed, 4);
		const alpha = smooth(0.4, 0.8, beam) * (1 - distance) ** 2.4;
		image.data.set([255, 190 - distance * 60, 120, alpha * 255], at * 4);
	}
	made.context.putImageData(image, 0, 0);
	return made.canvas;
}
