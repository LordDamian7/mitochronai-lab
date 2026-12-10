"use client";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

/**
 * The section list. On a computer it's always shown in the side rail; on a phone it's behind a Menu button and
 * closes itself when a page is chosen.
 */
/** Which section a page belongs to, shown on the phone's Menu button. */
const SECTIONS: [RegExp, string][] = [
  [/^\/dashboard/, "Today"], [/^\/(requests|worklist|orders|gaya)/, "Samples and results"], [/^\/(qc|inventory|purchases)/, "Quality and stock"],
  [/^\/frontdesk/, "Front desk"], [/^\/(pricing|staff|audit)/, "Office"], [/^\/(settings|update)/, "System"],
];

export default function NavMenu({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  useEffect(() => setOpen(false), [path]);
  const current = SECTIONS.find(([re]) => re.test(path))?.[1] ?? "Menu";
  return (
    <>
      <button type="button" className="menu-btn" aria-expanded={open} aria-controls="sections" onClick={() => setOpen(!open)}>
        <span aria-hidden="true">{open ? "✕" : "☰"}</span> {open ? "Close" : current}
      </button>
      <nav id="sections" aria-label="Sections" className={`sections${open ? " open" : ""}`}>{children}</nav>
    </>
  );
}
