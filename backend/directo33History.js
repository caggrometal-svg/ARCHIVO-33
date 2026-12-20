export function recordDirecto33Interaction({ question, answer, logger = console.log, occurredAt = new Date() }) {
  const event = {
    event: "directo33_interaction",
    at: occurredAt instanceof Date ? occurredAt.toISOString() : new Date(occurredAt).toISOString(),
    question: String(question ?? "").slice(0, 1200),
    answer: String(answer ?? "").slice(0, 4000)
  };
  logger("[DIRECTO33_QA] " + JSON.stringify(event));
  return event;
}
