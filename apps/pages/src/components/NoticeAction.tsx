import type { NoticeAct } from "@opensesame/app-core/lib/notices.js";
import { IconKey } from "./IconKey.js";
import {
  IconCheck,
  IconPlay,
  IconPower,
  IconSettings,
  IconUpload,
} from "./Icons.js";

const icons = {
  export: IconUpload,
  settings: IconSettings,
  power: IconPower,
  play: IconPlay,
} satisfies Record<NonNullable<NoticeAct["icon"]>, typeof IconPower>;

/** The tray and its transient echo use the same symbol for each action. */
export function NoticeAction({
  action,
  onClick,
}: {
  action: Pick<NoticeAct, "label" | "icon">;
  onClick: () => void;
}) {
  const Icon = action.icon ? icons[action.icon] : IconCheck;
  return (
    <IconKey label={action.label} small onClick={onClick}>
      <Icon size={16} />
    </IconKey>
  );
}
