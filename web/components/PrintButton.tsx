"use client";

/** Opens the browser's print dialog (print to paper or "Save as PDF"). */
export default function PrintButton({ children = "Print", className = "btn btn-primary" }: { children?: React.ReactNode; className?: string }) {
  return <button className={className} type="button" onClick={() => window.print()}>{children}</button>;
}
