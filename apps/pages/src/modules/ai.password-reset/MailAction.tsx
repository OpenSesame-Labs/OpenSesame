import { ActionKey } from "../../components/ActionKey.js";
import { IconArrowRight } from "../../components/Icons.js";
import "./mail-action.css";

export function MailAction({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <div className="go-row mail-action">
      <ActionKey
        type="button"
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
      >
        <IconArrowRight size={18} />
      </ActionKey>
    </div>
  );
}
