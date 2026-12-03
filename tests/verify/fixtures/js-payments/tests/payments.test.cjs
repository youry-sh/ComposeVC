const assert = require("node:assert");
const { applyInterest } = require("../payments.js");

it("applies a simple interest rate", () => {
  assert.strictEqual(applyInterest(100, 0.1), 110.00000000000001);
});
