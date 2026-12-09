import { test } from "node:test";
import assert from "node:assert/strict";
import { clickableProps } from "../src/lib/a11y.js";

function keyEvent(key, { nested = false } = {}) {
  const el = {};
  return {
    key,
    target: nested ? {} : el,
    currentTarget: el,
    prevented: false,
    preventDefault() { this.prevented = true; },
  };
}

test("clickableProps makes an element focusable and announced as a button", () => {
  const props = clickableProps(() => {});
  assert.equal(props.role, "button");
  assert.equal(props.tabIndex, 0);
});

test("Enter and Space activate; other keys do not", () => {
  let calls = 0;
  const { onKeyDown, onClick } = clickableProps(() => { calls++; });
  const enter = keyEvent("Enter");
  onKeyDown(enter);
  const space = keyEvent(" ");
  onKeyDown(space);
  onKeyDown(keyEvent("a"));
  onClick();
  assert.equal(calls, 3);
  assert.ok(enter.prevented && space.prevented, "Space must not scroll the page");
});

test("keys on a nested control (e.g. an inner delete button) are ignored", () => {
  let calls = 0;
  const { onKeyDown } = clickableProps(() => { calls++; });
  onKeyDown(keyEvent("Enter", { nested: true }));
  assert.equal(calls, 0);
});
