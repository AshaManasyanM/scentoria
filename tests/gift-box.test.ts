import assert from "node:assert/strict";
import test from "node:test";
import { giftBoxSizeGroups } from "../src/lib/gift-box.ts";

test("one bottle earns no box, and two or three bottles earn one box", () => {
  for (const quantity of [0, 1, 2, 3]) {
    assert.deepEqual(giftBoxSizeGroups([{ size: "5ml", quantity }]),
      quantity === 2 || quantity === 3 ? [{ sizeMl: 5, boxes: 1, bottlesPerBox: quantity }] : []);
  }
});

test("matching decants are counted across lines and full-size perfume is excluded", () => {
  assert.deepEqual(giftBoxSizeGroups([
    { size: "10 ml decant", quantity: 1 },
    { size: "100 ml", quantity: 4 },
    { size: "10.0 ML / Travel spray", quantity: 2 },
  ]), [{ sizeMl: 10, boxes: 1, bottlesPerBox: 3 }]);
});

test("two 5 ml and three 10 ml bottles across separate cart lines earn two boxes", () => {
  assert.deepEqual(giftBoxSizeGroups([
    { size: "5ml", quantity: 1 },
    { size: "5 ml", quantity: 1 },
    { size: "Travel size", variantTitle: "10 ml / Black", quantity: 1 },
    { size: "10ml", quantity: 2 },
  ]), [{ sizeMl: 5, boxes: 1, bottlesPerBox: 2 }, { sizeMl: 10, boxes: 1, bottlesPerBox: 3 }]);
});

test("each qualifying size earns its own box and the breakdown is sorted by size", () => {
  assert.deepEqual(giftBoxSizeGroups([
    { size: "15 ml", quantity: 3 },
    { size: "10 ml", quantity: 2 },
    { size: "5 ml", quantity: 2 },
  ]), [
    { sizeMl: 5, boxes: 1, bottlesPerBox: 2 },
    { sizeMl: 10, boxes: 1, bottlesPerBox: 2 },
    { sizeMl: 15, boxes: 1, bottlesPerBox: 3 },
  ]);
});

test("only the affected size loses its box when its quantity stops qualifying", () => {
  const fiveMl = { size: "5 ml", quantity: 2 };
  for (const quantity of [0, 1]) {
    assert.deepEqual(giftBoxSizeGroups([fiveMl, { size: "10 ml", quantity }]),
      [{ sizeMl: 5, boxes: 1, bottlesPerBox: 2 }]);
  }
  assert.deepEqual(giftBoxSizeGroups([
    { size: "5 ml", quantity: 1 },
    { size: "10 ml", quantity: 1 },
  ]), []);
});

test("sizes containing 5, 10, or 15 as part of a different volume do not qualify", () => {
  assert.deepEqual(giftBoxSizeGroups(["100 ml", "50 ml", "2.5 ml", "115ml"].map((size) => ({
    size,
    quantity: 2,
  }))), []);
});

test("four 5 ml bottles and two 10 ml bottles earn three boxes", () => {
  assert.deepEqual(giftBoxSizeGroups([
    { size: "5ml", quantity: 4 },
    { size: "10ml", quantity: 1 },
    { size: "10 ml", quantity: 1 },
  ]), [{ sizeMl: 5, boxes: 2, bottlesPerBox: 2 }, { sizeMl: 10, boxes: 1, bottlesPerBox: 2 }]);
});

test("each size uses the fewest boxes and packs every bottle when there are at least two", () => {
  for (let quantity = 2; quantity <= 25; quantity += 1) {
    const groups = giftBoxSizeGroups([{ size: "15 ml", quantity }]);
    assert.equal(groups.reduce((sum, group) => sum + group.boxes, 0), Math.ceil(quantity / 3));
    assert.equal(groups.reduce((sum, group) => sum + group.boxes * group.bottlesPerBox, 0), quantity);
    assert.ok(groups.every(({ bottlesPerBox }) => bottlesPerBox === 2 || bottlesPerBox === 3));
  }
});

test("six 5 ml bottles use two triples and four 10 ml bottles use two pairs", () => {
  assert.deepEqual(giftBoxSizeGroups([
    { size: "5 ml", quantity: 4 },
    { size: "5ml", quantity: 2 },
    { size: "10 ml", quantity: 3 },
    { size: "10ml", quantity: 1 },
  ]), [{ sizeMl: 5, boxes: 2, bottlesPerBox: 3 }, { sizeMl: 10, boxes: 2, bottlesPerBox: 2 }]);
});
