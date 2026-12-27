import { type ComponentPropsWithRef, type ReactNode, useId } from "react";

type ActionKeyProps = ComponentPropsWithRef<"button"> & {
  type: "button" | "submit";
  "aria-label": string;
  verb?: ReactNode;
};

/** Keep one tab stop and one native action, including when the person taps its words. */
export function ActionKey({
  verb,
  id,
  type,
  className = "go",
  "aria-label": name,
  title = name,
  children,
  ...props
}: ActionKeyProps) {
  const generatedId = useId();
  const keyId = id ?? generatedId;
  return (
    <>
      <button
        {...props}
        id={keyId}
        className={className}
        type={type}
        aria-label={name}
        title={title}
      >
        {children}
      </button>
      <label htmlFor={keyId} className="go-verb" aria-hidden="true">
        {verb ?? name}
      </label>
    </>
  );
}
