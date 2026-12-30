import { cleanup, render } from "@testing-library/react";
import type { ReactElement } from "react";
/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";

import { GlyphMark } from "./GlyphMark.js";
import * as Icons from "./Icons.js";

const { ICONS_BY_NAME: _lookup, ...components } = Icons;
const iconEntries = Object.entries(components);

afterEach(cleanup);

function drawSvg(element: ReactElement) {
  const svg = render(element).container.querySelector("svg");
  if (!svg) throw new Error("Expected an SVG");
  return svg;
}

describe("Icons", () => {
  it("exports a non-trivial icon set", () => {
    expect(iconEntries.length).toBeGreaterThan(20);
  });

  it("every icon renders an svg, hidden from assistive tech by default", () => {
    for (const [name, Icon] of iconEntries) {
      const { container, unmount } = render(<Icon />);
      const svg = container.querySelector("svg");
      if (!svg) throw new Error(`${name} did not render an svg`);
      if (svg.getAttribute("aria-hidden") !== "true") {
        throw new Error(`${name} should be aria-hidden without a title`);
      }
      if (svg.getAttribute("width") !== "20") {
        throw new Error(`${name} should default to size 20`);
      }
      unmount();
    }
  });

  it("a titled icon is exposed as an image with that title", () => {
    const svg = drawSvg(<Icons.IconVault title="Vault" size={32} />);
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-hidden")).toBeNull();
    expect(svg.getAttribute("width")).toBe("32");
    expect(svg.querySelector("title")?.textContent).toBe("Vault");
  });

  it("passes className through", () => {
    const svg = drawSvg(<Icons.IconAlert className="icon--big" />);
    expect(svg.getAttribute("class")).toBe("icon--big");
  });

  it("IconStar fills only when asked", () => {
    expect(drawSvg(<Icons.IconStar />).getAttribute("fill")).toBe("none");
    expect(drawSvg(<Icons.IconStar filled />).getAttribute("fill")).toBe(
      "currentColor",
    );
  });

  it("IconStar also supports a title for assistive tech", () => {
    const svg = drawSvg(<Icons.IconStar title="Favourite" />);
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.querySelector("title")?.textContent).toBe("Favourite");
  });
});

function draw(kind: "vault" | "person" | "org", id: string) {
  return drawSvg(<GlyphMark kind={kind} id={id} />);
}

describe("GlyphMark", () => {
  it("is decorative: the control that wears it carries the name", () => {
    const svg = draw("vault", "prj_4f2a");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("focusable")).toBe("false");
    expect(svg.textContent).toBe("");
  });

  it("draws the same dots for the same id and different ones for another", () => {
    const first = draw("vault", "prj_4f2a");
    const again = draw("vault", "prj_4f2a");
    const other = draw("vault", "prj_9c11");
    const dots = (svg: SVGElement) =>
      svg.querySelector(".glyph__on")?.getAttribute("d");
    expect(dots(first)).toBe(dots(again));
    expect(dots(first)).not.toBe(dots(other));
  });

  it("carries its hue as a custom property, not a fixed colour", () => {
    const svg = draw("person", "prn_8f3c");
    expect(svg.style.getPropertyValue("--glyph-hue")).toBe("165");
  });

  it("raises a dot only where the grid has one, and keeps the rest faint", () => {
    const svg = draw("org", "org_acme");
    const circles = (selector: string) =>
      (svg.querySelector(selector)?.getAttribute("d")?.match(/M/g) ?? [])
        .length;
    expect(circles(".glyph__on") + circles(".glyph__off")).toBe(64);
    expect(circles(".glyph__on")).toBeGreaterThanOrEqual(20);
  });

  it("is a different face for a vault, a person and an organization", () => {
    const faces = (["vault", "person", "org"] as const).map((kind) =>
      draw(kind, "same-id").querySelector(".glyph__on")?.getAttribute("d"),
    );
    expect(new Set(faces).size).toBe(3);
  });
});
