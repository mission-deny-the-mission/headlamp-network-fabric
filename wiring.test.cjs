const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs");
const source = fs.readFileSync("core.js", "utf8");
test("inventory is never compiled into the plugin", () =>
  assert.doesNotMatch(fs.readFileSync("build.cjs", "utf8"), /inventory\.json/));
test("wiring must come from the authenticated ConfigMap and fails closed", async () => {
  const load = new Function(source + ";return loadWiring")();
  const valid = {
    links: { n: { br: "eth1" } },
    uids: { n: "id" },
    date: "2026-01-01",
  };
  assert.deepEqual(
    await load(async (path) => {
      assert.equal(
        path,
        "/api/v1/namespaces/headlamp/configmaps/network-fabric-wiring",
      );
      return { data: { "inventory.json": JSON.stringify(valid) } };
    }),
    valid,
  );
  await assert.rejects(
    load(async () => ({ data: { "inventory.json": "{}" } })),
  );
  await assert.rejects(
    load(async () => {
      throw Error("forbidden");
    }),
  );
});
