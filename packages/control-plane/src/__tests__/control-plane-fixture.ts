import {
  type ControlPlane,
  type CreateControlPlaneOptions,
  createControlPlane,
} from "../create-app.js";

export type App = ControlPlane["app"];
export type Ctx = ControlPlane["ctx"];

export function createTestControlPlane(
  options: Pick<
    CreateControlPlaneOptions,
    "clock" | "repos" | "projectStores"
  > = {},
) {
  return createControlPlane({
    config: {
      port: 0,
      publicUrl: "http://127.0.0.1:8788",
      issuer: "http://127.0.0.1:8788",
    },
    ...options,
  });
}
