export function button(root, label) {
  // Ant inserts a space between two Chinese characters.
  const name = new RegExp(`^${[...label].join(String.raw`\s*`)}$`);
  return root.getByRole('button', { name });
}

export function verifySequence({ calls, expect, scenario }) {
  // Independent reads are parallel. All writes must keep their order.
  expect(
    calls.map(({ id }) => id).toSorted((a, b) => a.localeCompare(b)),
  ).toEqual(scenario.responses.toSorted((a, b) => a.localeCompare(b)));
  const ids = calls
    .filter(({ method }) => method !== 'GET')
    .map(({ id }) => id);
  expect(ids).toEqual(scenario.responses.filter((id) => ids.includes(id)));
}
