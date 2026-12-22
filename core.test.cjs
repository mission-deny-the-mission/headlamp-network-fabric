const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("fs");
const core = fs.existsSync("core.js")
  ? new Function(
      fs.readFileSync("core.js", "utf8") +
        ";return {rate,networks,loadList,ports}",
    )()
  : {};
test("missing samples differ from idle", () => {
  assert.equal(core.rate(undefined), "—");
  assert.equal(core.rate(0), "0 b/s");
  assert.equal(core.rate(125000), "1.00 Mb/s");
});
test("bad config is isolated", () =>
  assert.deepEqual(
    core.networks([
      { metadata: { namespace: "n", name: "x" }, spec: { config: "{" } },
    ])[0].type,
    "Invalid JSON",
  ));
test("list follows opaque continuation", async () => {
  let n = 0;
  assert.deepEqual(
    await core.loadList(async (url) => {
      if (n) assert.match(url, /continue=a%2Fb/);
      return { items: [++n], metadata: { continue: n === 1 ? "a/b" : "" } };
    }, "/api/v1/nodes"),
    [1, 2],
  );
});
test("node-specific bridge mapping", () => {
  const m = { n: { br: "eth2.3" } };
  assert.equal(
    core.ports({ node: "n", network: "br", type: "bridge" }, m),
    "eth2.3",
  );
  assert.equal(
    core.ports({ node: "other", network: "br", type: "bridge" }, m),
    "",
  );
});
test("only bridge and sriov resolve wiring by network and PCI respectively", () => {
  const map = { n: { br: "eth1", slot: "eth2" } };
  const row = { node: "n", network: "br", pci: "slot", device: "eth0" };
  assert.deepEqual(
    ["bridge", "sriov", "macvlan", "kube-ovn", "ovn"].map((type) =>
      core.ports({ ...row, type }, map),
    ),
    ["eth1", "eth2", "eth0", "eth0", "eth0"],
  );
});
