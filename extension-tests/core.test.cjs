const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../extension/core.js");
test("rejects missing, duplicate and unexpected translation IDs", () => {
  const sent = [
    { id: "a", text: "one" },
    { id: "b", text: "two" },
  ];
  assert.equal(
    core.validResult(sent, [
      { id: "a", text: "x" },
      { id: "b", text: "y" },
    ]),
    true,
  );
  assert.equal(
    core.validResult(sent, [
      { id: "a", text: "x" },
      { id: "a", text: "y" },
    ]),
    false,
  );
  assert.equal(
    core.validResult(sent, [
      { id: "a", text: "x" },
      { id: "c", text: "y" },
    ]),
    false,
  );
  assert.equal(core.validResult(sent, [{ id: "a", text: "x" }]), false);
});
test("splits long text by Unicode code point without loss", () => {
  const s = "😀".repeat(4001);
  const pieces = core.splitText(s, 4000);
  assert.deepEqual(
    pieces.map((x) => [...x].length),
    [4000, 1],
  );
  assert.equal(pieces.join(""), s);
});
test("plans successive portions of a long node without loss and within limits", () => {
  const original = "😀".repeat(85001);
  let offset = 0,
    slices = [];
  while (offset < [...original].length) {
    const plan = core.planPortion(original, offset, 40000, 4000);
    assert.ok(plan.parts.reduce((n, s) => n + [...s].length, 0) <= 40000);
    assert.ok(plan.parts.every((s) => [...s].length <= 4000));
    slices.push(...plan.parts);
    offset = plan.next;
  }
  assert.equal(slices.join(""), original);
  assert.equal(offset, 85001);
});
