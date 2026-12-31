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

export type StatusFilter = "all" | "confirmed" | "unclear" | "missing" | "excluded";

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
  definition_of_done: "Done",
};

export const SLOT_FULL_LABELS: Record<Slot, string> = {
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

export const BRIEF_GROUPS: Array<{
  id: "scope" | "delivery" | "commercial";
  title: string;
  slots: Slot[];
}> = [
  { id: "scope", title: "Scope", slots: ["goal", "pages", "features"] },
  {
    id: "delivery",
    title: "Delivery",
    slots: ["deadline", "platform", "content", "design", "responsibilities", "definition_of_done"],
  },
  { id: "commercial", title: "Commercial", slots: ["budget"] },
];

export const STATUS_LABELS: Record<Label, string> = {
  confirmed: "Confirmed",
  unclear: "Unclear",
  missing: "Missing",
};

export const PRIORITY_HEADINGS: Record<Priority, string> = {
  1: "Changes scope, cost, or date",
  2: "Design, content, or responsibilities",
  3: "Minor clarifications",
};
