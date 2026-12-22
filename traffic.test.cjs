const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs");
const { code } = require("esbuild").transformSync(
  ["core.js", "ui.jsx"].map((f) => fs.readFileSync(f, "utf8")).join("\n"),
  { loader: "jsx" },
);
const rows = [
  { state: "A", rx: "125001", tx: "125000" },
  { state: "B", rx: "99000", tx: "125001" },
  { state: "C", rx: "125000", tx: "99000" },
];
// Capture the Link column while exercising GridTable without a browser.
function links(i, query = "") {
  const states = [query, 40, { i, dir: 1 }, null], result = [];
  const React = {
    useState: () => [states.shift()],
    isValidElement: (v) => !!v?.props,
    createElement(type, props, ...children) {
      if (type === "td" && props.key === 0) result.push(children[0]);
      return { type, props: { ...props, children } };
    },
  };
  const pluginLib = { React, registerSidebarEntry() {}, registerRoute() {} };
  new Function("globalThis", "rows", code + "\nGridTable({rows, columns:counters});")(
    { pluginLib }, rows,
  );
  return result;
}
test("RX and TX sort across units and resolve rounded ties", () => {
  assert.deepEqual(links(1), ["B", "C", "A"]);
  assert.deepEqual(links(2), ["C", "A", "B"]);
});
test("traffic filters match displayed rates", () => {
  assert.deepEqual(links(1, "792.00 kb/s"), ["B", "C"]);
});
