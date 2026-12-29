import { EmptyTip } from "../../components/EmptyTip.js";
import { IconChevronLeft } from "../../components/Icons.js";
import { UpLink } from "../../components/UpLink.js";

/** An address for an item this vault does not hold: a stale link, a purge. */
export function ItemGone({ listPath }: { listPath: string }) {
  return (
    <div className="detail">
      <div className="empty">
        <h2>That item is not in this vault</h2>
        <EmptyTip tip="escBack" />
        <UpLink
          pane="list"
          className="icon-btn"
          to={listPath}
          aria-label="Back to the vault"
          title="Back to the vault"
        >
          <IconChevronLeft size={17} />
        </UpLink>
      </div>
    </div>
  );
}
