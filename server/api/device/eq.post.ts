import { executeCommand } from "~/server/utils/deviceCommand";
import { BaseEventHandler } from "~/server/utils/handlers/baseEventHandler";
import { AllowType, type SessionEvent } from "~/types";
import { normalizeEqConfig, type CommandResult } from "~~/types/device";

let handlerFunc = async (event: SessionEvent): Promise<CommandResult> => {
  const eq = normalizeEqConfig(await readBody<unknown>(event));
  if (!eq) throw createError({ statusCode: 400, statusMessage: "Ongeldige equalizer-instellingen" });
  return await executeCommand({ type: "set_eq", ...eq });
};

export default defineEventHandler(async (event) => {
  return new BaseEventHandler(event, handlerFunc).handle({
    route: "/api/device/eq",
    method: "POST",
    allowType: AllowType.ROLE,
    role: ["ADMIN", "AUDIO"],
  });
});
