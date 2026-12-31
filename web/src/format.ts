import {
  CHECKLIST_SLOTS,
  PRIORITY_HEADINGS,
  SLOT_FULL_LABELS,
  STATUS_LABELS,
  type Exclusion,
  type Item,
  type Priority,
  type Question,
} from "./types";

export function formatBriefText(
  items: Item[],
  exclusions: Exclusion[],
  isSample: boolean
): string {
  const lines: string[] = [];
  lines.push(isSample ? "Project brief (Sample)" : "Project brief");
  lines.push("");

  const groups: Array<{ title: string; filter: (item: Item) => boolean }> = [
    { title: "Confirmed", filter: (item) => item.label === "confirmed" },
    { title: "Unclear", filter: (item) => item.label === "unclear" },
    { title: "Missing", filter: (item) => item.label === "missing" },
  ];

  for (const group of groups) {
    const groupItems = items.filter(group.filter);
    if (groupItems.length === 0) {
      continue;
    }
    lines.push(group.title);
    for (const item of groupItems) {
      const slotName = SLOT_FULL_LABELS[item.slot];
      if (item.source === "user") {
        lines.push(`- ${slotName}: ${item.text} (Added by you)`);
      } else if (item.quote) {
        lines.push(`- ${slotName}: ${item.text} — "${item.quote}"`);
      } else {
        lines.push(`- ${slotName}: ${item.text}`);
      }
    }
    lines.push("");
  }

  if (exclusions.length > 0) {
    lines.push("Excluded");
    for (const exclusion of exclusions) {
      lines.push(`- "${exclusion.quote}"`);
    }
    lines.push("");
  }

  lines.push("Deliverables checklist");
  for (const slot of CHECKLIST_SLOTS) {
    const slotItems = items.filter((item) => item.slot === slot);
    const statuses = slotItems
      .map((item) =>
        item.source === "user"
          ? `${STATUS_LABELS[item.label]} (Added by you)`
          : STATUS_LABELS[item.label]
      )
      .join(", ");
    lines.push(`- ${SLOT_FULL_LABELS[slot]}: ${statuses || "Missing"}`);
  }

  return lines.join("\n").trim();
}

export function formatQuestionsText(
  questions: Question[],
  isSample: boolean
): string {
  const lines: string[] = [];
  lines.push(isSample ? "Client questions (Sample)" : "Client questions");
  lines.push("");

  const priorities: Priority[] = [1, 2, 3];
  let number = 1;

  for (const priority of priorities) {
    const group = questions.filter((q) => q.priority === priority);
    if (group.length === 0) {
      continue;
    }
    lines.push(`Priority ${priority} — ${PRIORITY_HEADINGS[priority]}`);
    for (const question of group) {
      lines.push(`${number}. ${question.text}`);
      number += 1;
    }
    lines.push("");
  }

  return lines.join("\n").trim();
}
