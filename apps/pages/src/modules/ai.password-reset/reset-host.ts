import { hostFetch } from "@opensesame/app-core/lib/identity.js";
import { requestLimit } from "@opensesame/app-core/lib/password-reset/request-limit.js";

// A throttle on one status route also pauses the other views of the same Host.
const limited = requestLimit();
let failedPath: string | undefined;
export const resetHostFetch: typeof hostFetch = (path, init) =>
  limited(async () => {
    const reply = await hostFetch(path, init);
    if (!reply.ok) failedPath = path;
    return reply;
  }, path === failedPath);
