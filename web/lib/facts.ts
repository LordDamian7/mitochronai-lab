import { prices } from "./business";
import { PANELS } from "./catalogue";
import { lab } from "./lab";

/** The lab's public facts, the same ones the web chat answers from. Gaya Voice reads these so phone and chat agree. */
export type LabFacts = {
  name: string; address: string; phone: string; working_days: string; opening_time: string; closing_time: string; assistant_name: string;
  tests: { code: string; name: string; price_ngn: number; fasting: boolean; turnaround_hours: number }[];
};

export function labFacts(): LabFacts {
  const L = lab(), pr = prices();
  return {
    name: L.name, address: L.address, phone: L.phone, working_days: L.working_days,
    opening_time: L.opening_time, closing_time: L.closing_time, assistant_name: L.assistant_name || "Gaya",
    tests: PANELS.map((p) => ({ code: p.code, name: p.name, price_ngn: pr[p.code]?.price_ngn ?? p.price, fasting: !!p.fasting, turnaround_hours: p.tat_hours })),
  };
}
