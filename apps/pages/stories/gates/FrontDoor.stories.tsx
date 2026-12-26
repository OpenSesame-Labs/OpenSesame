import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { FrontDoor } from "../../src/screens/FrontDoor.js";
import { figma } from "../figma.js";

/**
 * The front door: the first screen of a device with no vault (ADR 0232). One
 * form makes the vault from a password; every other start is a link under it.
 * The wordmark decodes from the cipher, one slot at a time under the cursor,
 * and the cipher dial idles behind the card.
 */
const meta = {
  title: "Gates/Front door",
  component: FrontDoor,
  tags: ["ai-generated"],
  parameters: { layout: "fullscreen", ...figma("front-door") },
  args: { onOpenSetup: fn(), onOpenJoin: fn(), onUseDeviceKey: fn() },
  decorators: [
    (Story) => (
      <div style={{ minHeight: "100dvh", display: "grid" }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof FrontDoor>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Door: Story = {};
