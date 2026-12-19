/**
 * File glyphs: the page with its corner folded, the shape a person already
 * reads as "a file", carrying what the key does to it.
 *
 * Kept apart from `Icons.actions.tsx`, which sits at the module-size budget
 * (ADR 0093).
 */

import { type IconProps, Svg } from "./icon-frame.js";

/**
 * Add a file: the folded page with a plus on it. The key that picks a file
 * from the device into a field wears it — an arrow out of a tray reads as
 * "upload" or "share", not "put a file here".
 */
export function IconFileAdd(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6 3.5h8.2L18.5 8v12.5H6z" />
      <path d="M13.8 3.5v4.2h4.2" />
      <path d="M12.25 11v6.5M9 14.25h6.5" />
    </Svg>
  );
}
