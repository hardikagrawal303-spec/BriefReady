export const MAX_REQUEST_CHARS = 5000;

export const CHECKLIST_SLOTS = [
  "goal",
  "pages",
  "features",
  "content",
  "design",
  "platform",
  "deadline",
  "budget",
  "responsibilities",
  "definition_of_done",
] as const;

export type Slot = (typeof CHECKLIST_SLOTS)[number];

export type Label = "confirmed" | "unclear" | "missing";

export type Source = "request" | "reply" | "user";

export type Priority = 1 | 2 | 3;

export interface Item {
  id: string;
  slot: Slot;
  text: string;
  label: Label;
  quote: string | null;
  source: Source;
}

export interface Exclusion {
  text: string;
  quote: string;
}

export interface Question {
  item_id: string;
  text: string;
  priority: Priority;
}

export interface AnalyseResponse {
  items: Item[];
  exclusions: Exclusion[];
  questions: Question[];
}

export const SLOT_LABELS: Record<Slot, string> = {
  goal: "Goal",
  pages: "Pages",
  features: "Features",
  content: "Content",
  design: "Design",
  platform: "Platform",
  deadline: "Deadline",
  budget: "Budget",
  responsibilities: "Responsibilities",
  definition_of_done: "Definition of done",
};

export const STATUS_LABELS: Record<Label, string> = {
  confirmed: "Confirmed",
  unclear: "Unclear",
  missing: "Missing",
};

export const PRIORITY_HEADINGS: Record<Priority, string> = {
  1: "Priority 1 — Changes scope, cost, or date",
  2: "Priority 2 — Design, content, or responsibilities",
  3: "Priority 3 — Minor clarifications",
};
