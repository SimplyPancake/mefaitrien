import { describe, expect, it, vi } from "vitest";
import {
	EQ_OUTPUTS,
	isEqConfig,
	normalizeEqConfig,
	normalizeEqOutputConfig,
	parseCommand,
} from "~~/types/device";

const executeCommand = vi.hoisted(() => vi.fn());
vi.mock("~/server/utils/deviceCommand", () => ({ executeCommand }));

const { default: getEq } = await import("~/server/api/device/eq.get");
const { default: postEq } = await import("~/server/api/device/eq.post");

const call = (handler: any, body?: unknown) => handler({ body });

const room = (enabled: unknown = false, bands: unknown = []) => ({ enabled, bands });
const bothRooms = (woonkamer: unknown = room(), keuken: unknown = room()) => ({ woonkamer, keuken });

describe("EQ device protocol", () => {
	it("accepts get_eq", () => {
		expect(parseCommand({ type: "get_eq" })).toEqual({ type: "get_eq" });
	});

	it("exposes both room outputs", () => {
		expect(EQ_OUTPUTS).toEqual(["woonkamer", "keuken"]);
	});

	it("normalizes set_eq types, defaults and gain fields per room", () => {
		expect(
			parseCommand({
				type: "set_eq",
				woonkamer: room(true, [
					{ type: "low_shelf", freq: 100, gain: 3, q: 0.7 },
					{ type: "PEAKING", freq: 1000, gain: -2, q: 1.2, enabled: false },
				]),
				keuken: room(false, [{ type: "high-pass", freq: 80, q: 0.707 }]),
			}),
		).toEqual({
			type: "set_eq",
			woonkamer: {
				enabled: true,
				bands: [
					{ type: "Lowshelf", freq: 100, gain: 3, q: 0.7, enabled: true },
					{ type: "Peaking", freq: 1000, gain: -2, q: 1.2, enabled: false },
				],
			},
			keuken: {
				enabled: false,
				bands: [{ type: "Highpass", freq: 80, q: 0.707, enabled: true }],
			},
		});
	});

	it.each([
		["missing woonkamer", { type: "set_eq", keuken: room() }],
		["missing keuken", { type: "set_eq", woonkamer: room() }],
		["old flat shape", { type: "set_eq", enabled: true, bands: [] }],
		["room is not an object", { type: "set_eq", woonkamer: [], keuken: room() }],
		["non-boolean room enabled", { type: "set_eq", ...bothRooms({ enabled: "true", bands: [] }) }],
		["missing room bands", { type: "set_eq", ...bothRooms({ enabled: true }) }],
		["unknown room field", { type: "set_eq", ...bothRooms({ enabled: true, bands: [], extra: 1 }) }],
		[
			"unknown band type",
			{ type: "set_eq", ...bothRooms(room(true, [{ type: "Bogus", freq: 100, q: 1 }])) },
		],
		[
			"too many bands in one room",
			{
				type: "set_eq",
				...bothRooms(
					room(true, Array.from({ length: 33 }, () => ({ type: "Peaking", freq: 1000, gain: 0, q: 1 }))),
				),
			},
		],
		[
			"freq too low",
			{
				type: "set_eq",
				...bothRooms(room(true, [{ type: "Peaking", freq: 19, gain: 0, q: 1 }])),
			},
		],
		[
			"freq too high",
			{
				type: "set_eq",
				...bothRooms(room(true, [{ type: "Peaking", freq: 20001, gain: 0, q: 1 }])),
			},
		],
		[
			"gain too low",
			{
				type: "set_eq",
				...bothRooms(room(true, [{ type: "Peaking", freq: 1000, gain: -25, q: 1 }])),
			},
		],
		[
			"gain too high",
			{
				type: "set_eq",
				...bothRooms(room(true, [{ type: "Peaking", freq: 1000, gain: 25, q: 1 }])),
			},
		],
		[
			"q too low",
			{
				type: "set_eq",
				...bothRooms(room(true, [{ type: "Peaking", freq: 1000, gain: 0, q: 0.05 }])),
			},
		],
		[
			"q too high",
			{
				type: "set_eq",
				...bothRooms(room(true, [{ type: "Peaking", freq: 1000, gain: 0, q: 21 }])),
			},
		],
		[
			"gain on non-gain type",
			{
				type: "set_eq",
				...bothRooms(room(true, [{ type: "Lowpass", freq: 1000, gain: 0, q: 1 }])),
			},
		],
		[
			"missing gain on gain type",
			{
				type: "set_eq",
				...bothRooms(room(true, [{ type: "Peaking", freq: 1000, q: 1 }])),
			},
		],
		[
			"unknown band field",
			{
				type: "set_eq",
				...bothRooms(room(true, [{ type: "Peaking", freq: 1000, gain: 0, q: 1, extra: 1 }])),
			},
		],
		[
			"non-boolean band enabled",
			{
				type: "set_eq",
				...bothRooms(room(true, [{ type: "Peaking", freq: 1000, gain: 0, q: 1, enabled: 1 }])),
			},
		],
		[
			"string frequency",
			{
				type: "set_eq",
				...bothRooms(room(true, [{ type: "Peaking", freq: "1000", gain: 0, q: 1 }])),
			},
		],
	])("rejects set_eq with %s", (_name, body) => {
		expect(parseCommand(body)).toBeNull();
	});

	it("guards canonical per-output EQ configs from the device", () => {
		const eq = normalizeEqConfig(
			bothRooms(room(true, [{ type: "Allpass", freq: 500, q: 0.5, enabled: true }])),
		);
		expect(eq).not.toBeNull();
		expect(isEqConfig(eq)).toBe(true);
		expect(isEqConfig(bothRooms())).toBe(true);
		expect(normalizeEqOutputConfig(room(true, []))).toEqual({ enabled: true, bands: [] });
		expect(isEqConfig({ enabled: true, bands: [] })).toBe(false);
		expect(isEqConfig({ ...bothRooms(), extra: true })).toBe(false);
		expect(isEqConfig({ woonkamer: room(true, []), keuken: undefined })).toBe(false);
	});
});

describe("device EQ endpoints", () => {
	it("GET returns the command result", async () => {
		const result = { ok: true, data: bothRooms(), roundTripMs: 12 };
		executeCommand.mockResolvedValue(result);

		expect(await call(getEq)).toEqual(result);
		expect(executeCommand).toHaveBeenCalledWith({ type: "get_eq" });
	});

	it("POST validates the body and sends both room outputs canonically", async () => {
		executeCommand.mockResolvedValue({ ok: true, data: {}, roundTripMs: 20 });

		await call(
			postEq,
			bothRooms(
				room(true, [{ type: "high_shelf", freq: 8000, gain: 1.5, q: 0.8 }]),
				room(false, [{ type: "Lowpass", freq: 12000, q: 0.9 }]),
			),
		);

		expect(executeCommand).toHaveBeenCalledWith({
			type: "set_eq",
			woonkamer: {
				enabled: true,
				bands: [{ type: "Highshelf", freq: 8000, gain: 1.5, q: 0.8, enabled: true }],
			},
			keuken: {
				enabled: false,
				bands: [{ type: "Lowpass", freq: 12000, q: 0.9, enabled: true }],
			},
		});
	});

	it("POST rejects an invalid EQ with 400 and sends nothing", async () => {
		await expect(
			call(postEq, bothRooms(room(true, [{ type: "Lowpass", freq: 100, gain: 2, q: 1 }]))),
		).rejects.toMatchObject({ statusCode: 400 });

		expect(executeCommand).not.toHaveBeenCalled();
	});

	it("POST rejects a missing room output", async () => {
		await expect(call(postEq, { woonkamer: room() })).rejects.toMatchObject({ statusCode: 400 });
		expect(executeCommand).not.toHaveBeenCalled();
	});

	it("POST passes device failures back to the caller", async () => {
		const result = { ok: false, error: "device offline", roundTripMs: 1 };
		executeCommand.mockResolvedValue(result);

		expect(await call(postEq, bothRooms())).toEqual(result);
	});
});
