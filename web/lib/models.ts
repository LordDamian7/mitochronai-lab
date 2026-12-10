/**
 * Language models a lab can download for Gaya's local mode. Gaya uses the model for drafting administrative text only:
 * it never sends results, flags or diagnoses to it, and every draft needs a person's approval.
 * Sizes are the download size of the quantised build (checked on ollama.com / huggingface.co on 2026-12-09).
 */
export type LocalModel = {
  tag: string;            // what Ollama pulls
  name: string;
  publisher: string;
  sizeGb: number;         // download size
  ramGb: number;          // memory the computer should have to run it comfortably
  licence: string;
  licenceUrl: string;
  sourceUrl: string;
  medical: boolean;       // trained or tuned on medical text
  note: string;
};

export const LOCAL_MODELS: LocalModel[] = [
  {
    tag: "qwen3:4b", name: "Qwen3 4B", publisher: "Alibaba Qwen", sizeGb: 2.5, ramGb: 8,
    licence: "Apache-2.0", licenceUrl: "https://huggingface.co/Qwen/Qwen3-4B/blob/main/LICENSE", sourceUrl: "https://ollama.com/library/qwen3",
    medical: false, note: "Recommended. Good at letters, summaries and SOP look-ups; open licence with no sign-up.",
  },
  {
    tag: "qwen3:1.7b", name: "Qwen3 1.7B", publisher: "Alibaba Qwen", sizeGb: 1.4, ramGb: 4,
    licence: "Apache-2.0", licenceUrl: "https://huggingface.co/Qwen/Qwen3-1.7B/blob/main/LICENSE", sourceUrl: "https://ollama.com/library/qwen3",
    medical: false, note: "For older or low-memory computers. Shorter, simpler drafts.",
  },
  {
    tag: "medgemma:4b", name: "MedGemma 4B", publisher: "Google", sizeGb: 3.3, ramGb: 8,
    licence: "Health AI Developer Foundations terms", licenceUrl: "https://developers.google.com/health-ai-developer-foundations/terms", sourceUrl: "https://ollama.com/library/medgemma",
    medical: true, note: "Trained on medical text. Google's terms forbid relying on it for clinical decisions; here it drafts paperwork only.",
  },
  {
    tag: "hf.co/unsloth/medgemma-1.5-4b-it-GGUF:Q4_K_M", name: "MedGemma 1.5 4B", publisher: "Google (community build by Unsloth)", sizeGb: 2.5, ramGb: 8,
    licence: "Health AI Developer Foundations terms", licenceUrl: "https://developers.google.com/health-ai-developer-foundations/terms", sourceUrl: "https://huggingface.co/unsloth/medgemma-1.5-4b-it-GGUF",
    medical: true, note: "Newer MedGemma (January 2026), converted by a third party, not by Google. Same terms as MedGemma 4B.",
  },
  {
    tag: "medgemma:27b", name: "MedGemma 27B", publisher: "Google", sizeGb: 17, ramGb: 32,
    licence: "Health AI Developer Foundations terms", licenceUrl: "https://developers.google.com/health-ai-developer-foundations/terms", sourceUrl: "https://ollama.com/library/medgemma",
    medical: true, note: "Strongest option, for a dedicated lab server with 32 GB of memory or a large graphics card. Slow on an ordinary PC.",
  },
];

export const DEFAULT_LOCAL_MODEL = "qwen3:4b";

/** Shown under the list, so nobody wonders why well-known medical models are missing. */
export const NOT_LISTED = "Not listed: Meditron, BioMistral, OpenBioLLM and Me-LLaMA. Their own publishers say they are for research only, not for daily use.";

export const findModel = (tag: string | null | undefined) => LOCAL_MODELS.find((m) => m.tag === tag);

/** The fixed drafting task used to test a model. It contains no patient data, by design. */
export const TEST_PROMPT = "Write a short, friendly reminder to laboratory staff to check the duty roster before each shift starts. Two sentences. No medical content.";
