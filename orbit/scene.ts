// The solar system on a canvas: the sky, the sun, a planet per session on tilted orbits, what each status looks like,
// the camera (drag, zoom, the dive into a planet). It knows nothing of Pi: the app hands it bodies and the labels' and
// links' elements, which it moves along with the planets each frame, so a click, a key and a screen reader meet real
// links.
import {
	canvasOf,
	clamp,
	type Light,
	type Look,
	lookOf,
	mix,
	nebula,
	type Rgb,
	randomOf,
	rays,
	Sphere,
	seedOf,
	sunTexture,
	type Texture,
} from "./planet-art.ts";

/** What a planet shows of its session. */
export type BodyStatus = "working" | "unread" | "failed" | "idle";

/** A planet: its session's id, its status, its moons (the session's conversations at work). */
export type Body = { readonly id: string; readonly status: BodyStatus; readonly moons: number };

/** Each status's light. The style sheet's dots use the same colours. */
export const STATUS_LIGHT: Readonly<Record<BodyStatus, Rgb>> = {
	working: [94, 234, 255],
	unread: [255, 214, 102],
	failed: [255, 92, 110],
	idle: [170, 184, 230],
};

type Planet = {
	body: Body;
	readonly seed: number;
	look: Look | undefined;
	sphere: Sphere | undefined;
	/** Where it is now, moving to where it belongs: its orbit's radius (1: the outermost), its place on it. */
	radius: number;
	angle: number;
	targetRadius: number;
	targetAngle: number;
	/** How grown it is, 0 to 1, and how lit by the pointer or the filter. */
	grown: number;
	lift: number;
	shown: number;
	/** On the screen, this frame. */
	x: number;
	y: number;
	depth: number;
	size: number;
};

type Star = {
	readonly x: number;
	readonly y: number;
	readonly far: number;
	readonly size: number;
	readonly phase: number;
	readonly tint: Rgb;
};
type Rock = {
	readonly angle: number;
	readonly radius: number;
	readonly height: number;
	readonly size: number;
	readonly speed: number;
};
type Meteor = { x: number; y: number; readonly vx: number; readonly vy: number; life: number };
type Point = { readonly x: number; readonly y: number; readonly depth: number; readonly scale: number };

const TAU = Math.PI * 2;
const SPHERE_PIXELS = 112;
const SUN_PIXELS = 180;
const DIVE_MS = 620;
/** The camera's distance, in outermost orbits. */
const CAMERA = 3.4;
/** The whole system leans a little on the screen. */
const ROLL = -0.13;

export class Scene {
	readonly #canvas: HTMLCanvasElement;
	readonly #context: CanvasRenderingContext2D;
	readonly #still: MediaQueryList;
	readonly #planets = new Map<string, Planet>();
	readonly #links = new Map<string, HTMLElement>();
	readonly #resizes: ResizeObserver;
	readonly #sky: HTMLCanvasElement | undefined;
	readonly #rays: readonly (HTMLCanvasElement | undefined)[];
	readonly #sun = Sphere.of(SUN_PIXELS, 0.2);
	readonly #sunOne: Texture = sunTexture(11);
	readonly #sunTwo: Texture = sunTexture(29);
	readonly #glows = new Map<string, HTMLCanvasElement | undefined>();
	readonly #stars: readonly Star[];
	readonly #rocks: readonly Rock[];
	#meteor: Meteor | undefined;
	#nextMeteor = 3;
	#rings = 4;
	#width = 1;
	#height = 1;
	#frame = 0;
	#last = 0;
	/** The orbits' own time in seconds: it slows down while a planet is pointed at, so it is easy to hit. */
	#time = 0;
	#clock = 0;
	#pace = 1;
	#yaw = 0.4;
	#yawSpeed = 0;
	#tilt = 0;
	#zoom = 1;
	#zoomTo = 1;
	#pointer = { x: 0, y: 0 };
	#look = { x: 0, y: 0 };
	#pointed: string | undefined;
	#only: BodyStatus | undefined;
	#dive: { readonly id: string; readonly started: number; readonly landed: () => void } | undefined;

	private constructor(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) {
		this.#canvas = canvas;
		this.#context = context;
		this.#still = matchMedia("(prefers-reduced-motion: reduce)");
		this.#sky = nebula(420, 260, 5);
		this.#rays = [rays(256, 3), rays(256, 8)];
		const random = randomOf(77);
		const tints: readonly Rgb[] = [
			[255, 255, 255],
			[190, 212, 255],
			[255, 226, 196],
			[226, 200, 255],
		];
		this.#stars = Array.from({ length: 620 }, () => ({
			x: random(),
			y: random(),
			far: 0.15 + random() ** 2 * 0.85,
			size: 0.45 + random() ** 6 * 1.7,
			phase: random() * TAU,
			tint: tints[Math.floor(random() * tints.length)]!,
		}));
		this.#rocks = Array.from({ length: 420 }, () => ({
			angle: random() * TAU,
			radius: 1.13 + (random() + random() + random() - 1.5) * 0.09,
			height: (random() - 0.5) * 0.035,
			size: 0.4 + random() ** 4 * 1.5,
			speed: 0.016 + random() * 0.012,
		}));
		this.#resizes = new ResizeObserver(() => this.#resize());
		this.#resizes.observe(canvas);
		this.#resize();
		document.addEventListener("visibilitychange", this.#wake);
		this.#still.addEventListener("change", this.#wake);
		this.#wake();
	}

	/** A scene drawing in `canvas`; none where the browser gives no 2D context. */
	static in(canvas: HTMLCanvasElement): Scene | undefined {
		const context = canvas.getContext("2d");
		return context === null ? undefined : new Scene(canvas, context);
	}

	/** Shows `bodies`, the first on the innermost orbit. A planet that stays glides to its new place. */
	show(bodies: readonly Body[]): void {
		const kept = new Set(bodies.map(({ id }) => id));
		for (const id of this.#planets.keys()) if (!kept.has(id)) this.#planets.delete(id);
		const places = placesOf(bodies.length);
		this.#rings = Math.max(4, places.at(-1)?.ring ?? 0);
		for (const [index, body] of bodies.entries()) {
			const place = places[index]!;
			const radius = this.#ringRadius(place.ring);
			// Each ring starts at its own angle: the golden one, so neighbours never line up.
			const angle = place.ring * 2.399 + (place.at / place.of) * TAU;
			const planet = this.#planets.get(body.id);
			if (planet !== undefined) {
				planet.body = body;
				planet.targetRadius = radius;
				planet.targetAngle = angle;
				continue;
			}
			this.#planets.set(body.id, {
				body,
				seed: seedOf(body.id),
				look: undefined,
				sphere: undefined,
				radius,
				angle,
				targetRadius: radius,
				targetAngle: angle,
				grown: 0,
				lift: 0,
				shown: 1,
				x: 0,
				y: 0,
				depth: 0,
				size: 0,
			});
		}
		this.#wake();
	}

	/** The element that moves with planet `id` (its link); `null`: it went. */
	link(id: string, element: HTMLElement | null): void {
		if (element === null) this.#links.delete(id);
		else this.#links.set(id, element);
		this.#wake();
	}

	/** Planet `id` is pointed at or focused; `undefined`: none is. */
	point(id: string | undefined): void {
		this.#pointed = id;
		this.#wake();
	}

	/** Dims every planet but those of `status`; `undefined`: none. */
	only(status: BodyStatus | undefined): void {
		this.#only = status;
		this.#wake();
	}

	/** The pointer's place over the scene, each from -1 to 1: the sky follows it a little. */
	lookAt(x: number, y: number): void {
		this.#pointer = { x, y };
	}

	/** Turns the system by a drag of `dx`, `dy` pixels. */
	drag(dx: number, dy: number): void {
		const turn = (dx / this.#width) * 3.2;
		this.#yaw -= turn;
		this.#yawSpeed = -turn * 60;
		this.#tilt = clamp(this.#tilt + (dy / this.#height) * 1.6, -0.42, 0.75);
		this.#wake();
	}

	/** Zooms by a wheel's `delta`. */
	zoom(delta: number): void {
		this.#zoomTo = clamp(this.#zoomTo * Math.exp(-delta * 0.0014), 0.6, 2.6);
		this.#wake();
	}

	/** Dives into planet `id`, then calls `landed`: at once where the person asked for less motion. */
	dive(id: string, landed: () => void): void {
		if (this.#dive !== undefined) return;
		if (this.#still.matches || !this.#planets.has(id)) {
			landed();
			return;
		}
		this.#dive = { id, started: performance.now(), landed };
		this.#wake();
	}

	close(): void {
		cancelAnimationFrame(this.#frame);
		this.#frame = -1;
		this.#resizes.disconnect();
		document.removeEventListener("visibilitychange", this.#wake);
		this.#still.removeEventListener("change", this.#wake);
	}

	/** Asks for the next frame: none while the page is hidden, or after the close. */
	readonly #wake = (): void => {
		if (this.#frame !== 0 || document.hidden) return;
		this.#frame = requestAnimationFrame(this.#step);
	};

	readonly #step = (now: number): void => {
		this.#frame = 0;
		const passed = Math.min(0.05, (now - this.#last) / 1000);
		this.#last = now;
		const still = this.#still.matches;
		this.#move(passed, still);
		this.#draw(now, still);
		if (this.#dive !== undefined && now - this.#dive.started >= DIVE_MS) {
			const { landed } = this.#dive;
			this.#dive = undefined;
			landed();
		}
		// Asked for less motion, the scene stands still: it is drawn again only while something settles.
		if (!still || this.#settling()) this.#wake();
	};

	#settling(): boolean {
		if (Math.abs(this.#zoom - this.#zoomTo) > 0.002) return true;
		for (const planet of this.#planets.values()) if (planet.sphere === undefined) return true;
		return false;
	}

	#resize(): void {
		const box = this.#canvas.getBoundingClientRect();
		const density = Math.min(2, devicePixelRatio || 1);
		this.#width = Math.max(1, box.width);
		this.#height = Math.max(1, box.height);
		this.#canvas.width = Math.round(this.#width * density);
		this.#canvas.height = Math.round(this.#height * density);
		this.#context.setTransform(density, 0, 0, density, 0, 0);
		this.#wake();
	}

	#ringRadius(ring: number): number {
		return mix(0.33, 1, (ring - 1) / Math.max(1, this.#rings - 1));
	}

	#move(passed: number, still: boolean): void {
		const ease = still ? 1 : 1 - Math.exp(-passed * 4);
		const quick = still ? 1 : 1 - Math.exp(-passed * 10);
		this.#pace = mix(this.#pace, this.#pointed === undefined ? 1 : 0.06, quick);
		if (!still) {
			this.#clock += passed;
			this.#time += passed * this.#pace;
			this.#yaw += this.#yawSpeed * passed;
			this.#yawSpeed *= Math.exp(-passed * 3.2);
			this.#look.x = mix(this.#look.x, this.#pointer.x, ease);
			this.#look.y = mix(this.#look.y, this.#pointer.y, ease);
		}
		this.#zoom = mix(this.#zoom, this.#zoomTo, quick);
		// One new planet's surface a frame: many at once would stop the page.
		let painted = false;
		for (const planet of this.#planets.values()) {
			if (planet.look === undefined && !painted) {
				planet.look = lookOf(planet.seed);
				planet.sphere = Sphere.of(SPHERE_PIXELS, planet.look.lean);
				painted = true;
			}
			if (planet.look !== undefined) planet.grown = mix(planet.grown, 1, ease);
			planet.radius = mix(planet.radius, planet.targetRadius, ease * 0.5);
			planet.angle = mix(planet.angle, planet.targetAngle, ease * 0.5);
			planet.lift = mix(planet.lift, planet.body.id === this.#pointed ? 1 : 0, quick);
			const shown = this.#only === undefined || this.#only === planet.body.status ? 1 : 0.16;
			planet.shown = mix(planet.shown, shown, quick);
		}
		if (still) return;
		if (this.#meteor === undefined && this.#clock > this.#nextMeteor) {
			const left = Math.random() < 0.5;
			this.#meteor = {
				x: this.#width * (left ? Math.random() * 0.4 : 0.6 + Math.random() * 0.4),
				y: this.#height * Math.random() * 0.35,
				vx: (left ? 1 : -1) * (420 + Math.random() * 320),
				vy: 170 + Math.random() * 170,
				life: 1,
			};
		}
		if (this.#meteor === undefined) return;
		this.#meteor.x += this.#meteor.vx * passed;
		this.#meteor.y += this.#meteor.vy * passed;
		this.#meteor.life -= passed * 1.15;
		if (this.#meteor.life > 0) return;
		this.#meteor = undefined;
		this.#nextMeteor = this.#clock + 5 + Math.random() * 9;
	}

	/** The outermost orbit's radius in pixels and how far the system is tipped to the viewer: more on a tall screen. */
	#frameOf(): { readonly reach: number; readonly tip: number } {
		const tall = clamp(this.#height / this.#width - 0.55, 0, 1);
		const tip = clamp(mix(0.42, 1.02, tall) + this.#tilt, 0.12, 1.45);
		const reach = Math.min(this.#width * 0.385, (this.#height * 0.36) / Math.sin(Math.max(0.36, tip)));
		return { reach: reach * this.#zoom, tip };
	}

	/** Where a point of the system is on the screen: on its plane at `angle` and `radius`, `height` over it. */
	#place(angle: number, radius: number, height: number, frame: { reach: number; tip: number }): Point {
		const at = angle + this.#yaw;
		const [x, z] = [Math.cos(at) * radius, Math.sin(at) * radius];
		const y = z * Math.sin(frame.tip) - height * Math.cos(frame.tip);
		const depth = z * Math.cos(frame.tip) + height * Math.sin(frame.tip);
		const scale = CAMERA / (CAMERA - depth);
		const [flatX, flatY] = [x * scale * frame.reach, y * scale * frame.reach];
		return {
			x: this.#width / 2 + flatX * Math.cos(ROLL) - flatY * Math.sin(ROLL) - this.#look.x * 10,
			y: this.#height * 0.5 + flatX * Math.sin(ROLL) + flatY * Math.cos(ROLL) - this.#look.y * 8,
			depth,
			scale,
		};
	}

	#angleOf(planet: Planet): number {
		// The inner orbits are the faster ones, as Kepler has it.
		return planet.angle + (this.#time * 0.052) / planet.radius ** 1.5;
	}

	#draw(now: number, still: boolean): void {
		const context = this.#context;
		const frame = this.#frameOf();
		const planets = [...this.#planets.values()];
		for (const planet of planets) this.#position(planet, frame);
		const dive = this.#diveOf(now);
		context.save();
		this.#drawSky(dive.part);
		if (dive.planet !== undefined) {
			// The camera flies to the planet: it ends in the middle, filling the view.
			const zoom = 1 + dive.part ** 3 * 13;
			const hold = 1 - (1 - dive.part) ** 2;
			context.translate(this.#width / 2, this.#height / 2);
			context.scale(zoom, zoom);
			context.translate(-mix(this.#width / 2, dive.planet.x, hold), -mix(this.#height / 2, dive.planet.y, hold));
		}
		this.#drawOrbits(planets, frame);
		this.#drawRocks(frame, false);
		planets.sort((one, other) => one.depth - other.depth);
		for (const planet of planets) if (planet.depth < 0) this.#drawPlanet(planet, frame, still);
		this.#drawSun(frame);
		for (const planet of planets) if (planet.depth >= 0) this.#drawPlanet(planet, frame, still);
		this.#drawRocks(frame, true);
		context.restore();
		this.#drawMeteor();
		if (dive.part > 0.55) {
			context.fillStyle = `rgba(5, 6, 16, ${(dive.part - 0.55) / 0.45})`;
			context.fillRect(0, 0, this.#width, this.#height);
		}
		this.#moveLinks(planets, dive.part);
	}

	#diveOf(now: number): { readonly part: number; readonly planet: Planet | undefined } {
		if (this.#dive === undefined) return { part: 0, planet: undefined };
		const part = clamp((now - this.#dive.started) / DIVE_MS, 0, 1);
		return { part, planet: this.#planets.get(this.#dive.id) };
	}

	#position(planet: Planet, frame: { reach: number; tip: number }): void {
		const point = this.#place(this.#angleOf(planet), planet.radius, 0, frame);
		planet.x = point.x;
		planet.y = point.y;
		planet.depth = point.depth;
		const crowd = clamp(8 / this.#planets.size, 0.55, 1);
		const base = clamp(frame.reach * 0.052, 11, 46) * mix(0.72, 1.3, planet.look?.size ?? 0.5) * mix(0.7, 1, crowd);
		planet.size = base * point.scale * planet.grown * (1 + planet.lift * 0.22);
	}

	#moveLinks(planets: readonly Planet[], dive: number): void {
		for (const planet of planets) {
			const link = this.#links.get(planet.body.id);
			if (link === undefined) continue;
			const hit = Math.max(22, planet.size + 8);
			link.style.transform = `translate(${(planet.x - hit).toFixed(1)}px, ${(planet.y - hit).toFixed(1)}px)`;
			link.style.setProperty("--hit", `${(hit * 2).toFixed(1)}px`);
			link.style.zIndex = String(planet.body.id === this.#pointed ? 1000 : Math.round(500 + planet.depth * 400));
			const near = 0.62 + 0.38 * clamp(planet.depth + 0.8, 0, 1);
			link.style.opacity = (Math.max(near, planet.lift) * planet.shown * planet.grown * (1 - dive)).toFixed(2);
		}
	}

	#drawSky(dive: number): void {
		const context = this.#context;
		const [width, height] = [this.#width, this.#height];
		context.fillStyle = "#060712";
		context.fillRect(0, 0, width, height);
		if (this.#sky !== undefined) {
			const scale = Math.max(width / this.#sky.width, height / this.#sky.height) * 1.12;
			const [w, h] = [this.#sky.width * scale, this.#sky.height * scale];
			context.imageSmoothingQuality = "high";
			const [x, y] = [(width - w) / 2 - this.#look.x * 14, (height - h) / 2 - this.#look.y * 10];
			context.drawImage(this.#sky, x, y, w, h);
		}
		context.globalCompositeOperation = "lighter";
		const drift = this.#yaw * 0.05;
		for (const star of this.#stars) {
			const across = star.x - drift * star.far;
			const x = (across - Math.floor(across)) * width - this.#look.x * star.far * 26;
			const y = star.y * height - this.#look.y * star.far * 20;
			const glimmer = 0.62 + 0.38 * Math.sin(this.#clock * (0.6 + star.far) + star.phase);
			const [r, g, b] = star.tint;
			context.globalAlpha = clamp(glimmer * (0.35 + star.far * 0.75), 0, 1);
			if (dive > 0) {
				// The dive draws the stars out from the middle.
				const [dx, dy] = [x - width / 2, y - height / 2];
				const stretch = dive ** 2 * (0.5 + star.far * 1.6);
				context.strokeStyle = `rgb(${r}, ${g}, ${b})`;
				context.lineWidth = star.size;
				context.beginPath();
				context.moveTo(width / 2 + dx * (1 + stretch * 0.4), height / 2 + dy * (1 + stretch * 0.4));
				context.lineTo(width / 2 + dx * (1 + stretch), height / 2 + dy * (1 + stretch));
				context.stroke();
				continue;
			}
			if (star.size > 1.25) this.#glow(star.tint, x, y, star.size * 7, 0.5 * glimmer);
			context.fillStyle = `rgb(${r}, ${g}, ${b})`;
			context.beginPath();
			context.arc(x, y, star.size, 0, TAU);
			context.fill();
		}
		context.globalAlpha = 1;
		context.globalCompositeOperation = "source-over";
	}

	#drawOrbits(planets: readonly Planet[], frame: { reach: number; tip: number }): void {
		const context = this.#context;
		const pointed = this.#pointed === undefined ? undefined : this.#planets.get(this.#pointed);
		const rings = Array.from({ length: this.#rings }, (_, index) => this.#ringRadius(index + 1));
		for (const radius of rings) {
			const lit = pointed !== undefined && Math.abs(pointed.targetRadius - radius) < 0.001 ? pointed.lift : 0;
			this.#arc(radius, 0, TAU, frame, (_part, depth) => {
				const near = clamp(0.5 + depth * 0.5, 0, 1);
				return `rgba(168, 188, 255, ${0.05 + near * 0.13 + lit * 0.34})`;
			});
		}
		context.globalCompositeOperation = "lighter";
		for (const planet of planets) {
			if (planet.body.status !== "working") continue;
			// A working planet draws a comet's tail along its orbit.
			const [r, g, b] = STATUS_LIGHT.working;
			const head = this.#angleOf(planet);
			for (const [width, strength] of [
				[planet.size * 0.9, 0.1],
				[planet.size * 0.34, 0.26],
				[1.6, 0.9],
			] as const) {
				context.lineWidth = width;
				this.#arc(planet.radius, head - 1.35, head, frame, (part) => {
					const alpha = part ** 2.4 * strength * planet.shown * planet.grown;
					return `rgba(${mix(150, r, part)}, ${mix(90, g, part)}, ${b}, ${alpha})`;
				});
			}
		}
		context.lineWidth = 1;
		context.globalCompositeOperation = "source-over";
	}

	/** Strokes an orbit from angle `from` to `to` in short pieces, each coloured by its part of the way and its depth. */
	#arc(
		radius: number,
		from: number,
		to: number,
		frame: { reach: number; tip: number },
		colour: (part: number, depth: number) => string,
	): void {
		const context = this.#context;
		const pieces = Math.ceil(((to - from) / TAU) * 110);
		let last = this.#place(from, radius, 0, frame);
		for (let piece = 1; piece <= pieces; piece++) {
			const part = piece / pieces;
			const next = this.#place(mix(from, to, part), radius, 0, frame);
			context.strokeStyle = colour(part, next.depth);
			context.beginPath();
			context.moveTo(last.x, last.y);
			context.lineTo(next.x, next.y);
			context.stroke();
			last = next;
		}
	}

	#drawRocks(frame: { reach: number; tip: number }, front: boolean): void {
		const context = this.#context;
		context.fillStyle = "rgb(206, 196, 224)";
		for (const rock of this.#rocks) {
			const point = this.#place(rock.angle + this.#time * rock.speed, rock.radius, rock.height, frame);
			if (point.depth >= 0 !== front) continue;
			context.globalAlpha = 0.16 + clamp(point.depth + 0.9, 0, 1.6) * 0.3;
			context.beginPath();
			context.arc(point.x, point.y, rock.size * point.scale, 0, TAU);
			context.fill();
		}
		context.globalAlpha = 1;
	}

	#drawSun(frame: { reach: number; tip: number }): void {
		const context = this.#context;
		const { x, y } = this.#place(0, 0, 0, frame);
		const size = clamp(frame.reach * 0.115, 24, 110);
		const breath = 1 + Math.sin(this.#clock * 0.9) * 0.03 + Math.sin(this.#clock * 2.3) * 0.015;
		context.globalCompositeOperation = "lighter";
		this.#glow([255, 96, 70], x, y, size * 7.4 * breath, 0.34);
		this.#glow([255, 158, 74], x, y, size * 3.5 * breath, 0.62);
		for (const [index, picture] of this.#rays.entries()) {
			if (picture === undefined) continue;
			context.save();
			context.translate(x, y);
			context.rotate(this.#clock * (index === 0 ? 0.035 : -0.05));
			context.globalAlpha = 0.62;
			const reach = size * (index === 0 ? 3.7 : 3) * breath;
			context.drawImage(picture, -reach, -reach, reach * 2, reach * 2);
			context.restore();
		}
		context.globalCompositeOperation = "source-over";
		if (this.#sun !== undefined) {
			this.#sun.sun(this.#sunOne, this.#sunTwo, (this.#clock * 0.018) % 1);
			context.drawImage(this.#sun.canvas, x - size, y - size, size * 2, size * 2);
		}
		context.globalCompositeOperation = "lighter";
		this.#glow([255, 206, 140], x, y, size * 1.75, 0.5);
		context.globalCompositeOperation = "source-over";
	}

	#drawPlanet(planet: Planet, frame: { reach: number; tip: number }, still: boolean): void {
		const { look, sphere, x, y, size, body } = planet;
		if (look === undefined || sphere === undefined || size < 0.5) return;
		const context = this.#context;
		const light = STATUS_LIGHT[body.status];
		const beat = still
			? 0.5
			: 0.5 + 0.5 * Math.sin(this.#clock * (body.status === "failed" ? 5.2 : 2.6) + planet.seed);
		const shown = planet.shown;
		context.globalCompositeOperation = "lighter";
		this.#glow(look.air, x, y, size * 2.1, 0.3 * shown);
		if (body.status !== "idle") this.#glow(light, x, y, size * (2.7 + beat * 0.5), (0.34 + beat * 0.26) * shown);
		if (body.status === "unread" && !still) {
			// A call from an unread planet: rings going out from it.
			for (const offset of [0, 0.5]) {
				const part = (this.#clock * 0.42 + offset + (planet.seed % 100) / 100) % 1;
				context.strokeStyle = `rgba(${light.join(", ")}, ${(1 - part) ** 1.6 * 0.75 * shown})`;
				context.lineWidth = 1.5;
				context.beginPath();
				context.arc(x, y, size * (1.1 + part * 1.9), 0, TAU);
				context.stroke();
			}
		}
		context.globalCompositeOperation = "source-over";
		context.globalAlpha = shown;
		if (look.ring !== undefined) this.#drawRing(planet, look.ring, look.lean, "behind");
		const centre = this.#place(0, 0, 0, frame);
		sphere.planet(look.texture, this.#clock * look.spin * 0.2 + 1000, lightAt(planet, centre, frame.reach), look.air);
		context.drawImage(sphere.canvas, x - size, y - size, size * 2, size * 2);
		if (look.ring !== undefined) this.#drawRing(planet, look.ring, look.lean, "before");
		context.globalAlpha = 1;
		this.#drawMoons(planet, light);
	}

	/** Half of a planet's rings: the half behind the ball, or the half before it. */
	#drawRing(planet: Planet, colour: Rgb, lean: number, half: "behind" | "before"): void {
		const context = this.#context;
		context.save();
		context.translate(planet.x, planet.y);
		context.rotate(lean * 0.55 - 0.18);
		context.scale(1, 0.3);
		const [from, to] = half === "behind" ? [Math.PI, TAU] : [0, Math.PI];
		for (const [radius, width, alpha] of [
			[1.52, 0.2, 0.62],
			[1.78, 0.2, 0.42],
			[2.03, 0.12, 0.26],
		] as const) {
			context.strokeStyle = `rgba(${colour.join(", ")}, ${alpha})`;
			context.lineWidth = planet.size * width;
			context.beginPath();
			context.arc(0, 0, planet.size * radius, from, to);
			context.stroke();
		}
		context.restore();
	}

	#drawMoons(planet: Planet, light: Rgb): void {
		const context = this.#context;
		context.globalCompositeOperation = "lighter";
		for (let moon = 0; moon < planet.body.moons; moon++) {
			const angle = this.#clock * (1.5 - moon * 0.16) + (moon / planet.body.moons) * TAU + planet.seed;
			const away = planet.size * (1.75 + moon * 0.22);
			const [x, y] = [planet.x + Math.cos(angle) * away, planet.y + Math.sin(angle) * away * 0.46];
			// Behind the ball it is hidden.
			if (Math.sin(angle) < 0 && Math.hypot(x - planet.x, y - planet.y) < planet.size) continue;
			this.#glow(light, x, y, 9, 0.8 * planet.shown);
			context.fillStyle = `rgba(240, 252, 255, ${planet.shown})`;
			context.beginPath();
			context.arc(x, y, Math.max(1.5, planet.size * 0.085), 0, TAU);
			context.fill();
		}
		context.globalCompositeOperation = "source-over";
	}

	#drawMeteor(): void {
		const meteor = this.#meteor;
		if (meteor === undefined) return;
		const context = this.#context;
		const alpha = Math.sin(clamp(meteor.life, 0, 1) * Math.PI) * 0.85;
		const [tailX, tailY] = [meteor.x - meteor.vx * 0.2, meteor.y - meteor.vy * 0.2];
		const trail = context.createLinearGradient(meteor.x, meteor.y, tailX, tailY);
		trail.addColorStop(0, `rgba(235, 244, 255, ${alpha})`);
		trail.addColorStop(1, "rgba(150, 170, 255, 0)");
		context.strokeStyle = trail;
		context.lineWidth = 1.7;
		context.lineCap = "round";
		context.beginPath();
		context.moveTo(meteor.x, meteor.y);
		context.lineTo(tailX, tailY);
		context.stroke();
		context.lineCap = "butt";
		context.lineWidth = 1;
	}

	/** A soft round light: one small picture per colour, drawn at any size. */
	#glow(colour: Rgb, x: number, y: number, radius: number, alpha: number): void {
		const key = colour.join(",");
		if (!this.#glows.has(key)) this.#glows.set(key, glowOf(colour));
		const picture = this.#glows.get(key);
		if (picture === undefined) return;
		const before = this.#context.globalAlpha;
		this.#context.globalAlpha = clamp(alpha, 0, 1);
		this.#context.drawImage(picture, x - radius, y - radius, radius * 2, radius * 2);
		this.#context.globalAlpha = before;
	}
}

/** The orbits for `count` planets: one on the first, two on each of the next, more the further out. */
export function placesOf(
	count: number,
): readonly { readonly ring: number; readonly at: number; readonly of: number }[] {
	const places: { ring: number; at: number; of: number }[] = [];
	for (let ring = 1; places.length < count; ring++) {
		const of = Math.min(ring === 1 ? 1 : count <= 7 ? 1 : ring, count - places.length);
		for (let at = 0; at < of; at++) places.push({ ring, at, of });
	}
	return places;
}

/** The sun's light on `planet`, turned a little to the viewer, so a planet before the sun is no black disc. */
function lightAt(planet: Planet, sun: Point, reach: number): Light {
	const [x, y, z] = [(sun.x - planet.x) / reach, (sun.y - planet.y) / reach, -planet.depth * 0.6 + 0.55];
	const length = Math.hypot(x, y, z) || 1;
	return [x / length, y / length, z / length];
}

function glowOf(colour: Rgb): HTMLCanvasElement | undefined {
	const made = canvasOf(128, 128);
	if (made === undefined) return undefined;
	const light = made.context.createRadialGradient(64, 64, 0, 64, 64, 64);
	for (const [at, alpha] of [
		[0, 1],
		[0.2, 0.58],
		[0.45, 0.2],
		[0.72, 0.05],
		[1, 0],
	] as const) {
		light.addColorStop(at, `rgba(${colour.join(", ")}, ${alpha})`);
	}
	made.context.fillStyle = light;
	made.context.fillRect(0, 0, 128, 128);
	return made.canvas;
}
