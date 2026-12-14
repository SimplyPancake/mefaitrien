import { executeCommand } from "~/server/utils/deviceCommand";
import { BaseEventHandler } from "~/server/utils/handlers/baseEventHandler";
import { AllowType, type SessionEvent } from "~/types";
import type { CommandResult } from "~~/types/device";

let handlerFunc = async (_event: SessionEvent): Promise<CommandResult> => {
  return await executeCommand({ type: "get_eq" });
};

export default defineEventHandler(async (event) => {
  return new BaseEventHandler(event, handlerFunc).handle({
    route: "/api/device/eq",
    method: "GET",
    allowType: AllowType.ROLE,
    role: ["ADMIN", "AUDIO"],
  });
});
