// Once a harness exits, queued messages resume the same session or each receive a not-started
// outcome. A non-queuing harness takes a single turn for the entire batch, even with paragraph breaks.
export function afterExit(messages: readonly string[], queues: boolean, resumable: boolean) {
  if (!resumable) return { resume: false, turns: queues ? messages.length : 1, carried: queues ? 1 : messages.length } as const;
  const taken = queues ? messages.slice(0, 1) : messages;
  return { resume: true, text: taken.join("\n\n"), carried: taken.length } as const;
}
