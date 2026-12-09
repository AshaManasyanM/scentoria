import assert from "node:assert/strict";
import test from "node:test";
import { qualifiesForGiftBox } from "../src/lib/gift-box.ts";

test("a single fragrance line qualifies only when it contains two or three decants", () => {
  for (const quantity of [0, 1, 2, 3, 4]) {
    assert.equal(qualifiesForGiftBox([{ size: "5ml", quantity }]), quantity === 2 || quantity === 3);
  }
});

test("matching decants are counted across fragrances and full-size perfume is excluded", () => {
  const lines = [
    { size: "10 ml decant", quantity: 1 },
    { size: "100 ml", quantity: 4 },
    { size: "10.0 ML / Travel spray", quantity: 2 },
  ];
  assert.equal(qualifiesForGiftBox(lines.slice(0, 2)), false);
  assert.equal(qualifiesForGiftBox(lines), true);
  assert.equal(qualifiesForGiftBox([...lines, { size: "10 ml", quantity: 1 }]), false);
});

test("mixing decant sizes disqualifies a cart with two or three bottles", () => {
  const two = [{ size: "5 ml", quantity: 1 }, { size: "10 ml", quantity: 1 }];
  assert.equal(qualifiesForGiftBox(two), false);
  assert.equal(qualifiesForGiftBox([...two, { size: "10 ml", quantity: 1 }]), false);
  assert.equal(qualifiesForGiftBox([{ size: "15 ml", quantity: 2 }, { size: "5 ml", quantity: 0 }]), true);
});

test("sizes containing 5, 10, or 15 as part of a different volume do not qualify", () => {
  assert.equal(qualifiesForGiftBox(["100 ml", "50 ml", "2.5 ml", "115ml"].map((size) => ({
    size,
    quantity: 2,
  }))), false);
});
