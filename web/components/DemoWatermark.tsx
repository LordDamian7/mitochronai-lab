import { DEMO_WATERMARK } from "@/lib/demo";

/** Public demo: the specimen mark repeated across the whole sheet, so no crop of the page looks like a real document. */
export default function DemoWatermark() {
  return (
    <div className="watermark demo" aria-hidden="true">
      <div className="wm-tiles">{Array.from({ length: 16 }, (_, i) => <span key={i}>{DEMO_WATERMARK} · {DEMO_WATERMARK}</span>)}</div>
    </div>
  );
}
