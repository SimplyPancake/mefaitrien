import { beforeEach, describe, expect, it, vi } from "vitest";

const sendCommand = vi.hoisted(() => vi.fn());
const pushEvent = vi.hoisted(() => vi.fn());
const deviceHub = vi.hoisted(() => ({ state: { presets: ["straight", "b-to-both"] } }));
vi.mock("~/server/utils/deviceHub", () => ({ deviceHub, pushEvent, sendCommand }));

const { executeCommand } = await import("~/server/utils/deviceCommand");

describe("device command handling", () => {
	beforeEach(() => {
		sendCommand.mockResolvedValue({ ok: true, roundTripMs: 1 });
	});

	it("uses the long timeout for EQ updates, presets, restarts and config updates", async () => {
		const eq = { woonkamer: { enabled: true, bands: [] }, keuken: { enabled: false, bands: [] } };
		await executeCommand({ type: "set_eq", ...eq });
		expect(sendCommand).toHaveBeenLastCalledWith({ type: "set_eq", ...eq }, 30_000);

		await executeCommand({ type: "set_preset", preset: "straight" });
		expect(sendCommand).toHaveBeenLastCalledWith({ type: "set_preset", preset: "straight" }, 30_000);

		await executeCommand({ type: "restart_camilladsp" });
		expect(sendCommand).toHaveBeenLastCalledWith({ type: "restart_camilladsp" }, 30_000);

		await executeCommand({ type: "update_config", file: "base", content: "devices: {}" });
		expect(sendCommand).toHaveBeenLastCalledWith(
			{ type: "update_config", file: "base", content: "devices: {}" },
			30_000,
		);
	});

	it("keeps the short timeout for reads", async () => {
		await executeCommand({ type: "get_eq" });
		expect(sendCommand).toHaveBeenLastCalledWith({ type: "get_eq" }, 10_000);
	});

	it("rejects an unknown preset before contacting the device", async () => {
		await expect(executeCommand({ type: "set_preset", preset: "missing" })).rejects.toMatchObject({
			statusCode: 409,
		});
		expect(sendCommand).not.toHaveBeenCalled();
	});
});
