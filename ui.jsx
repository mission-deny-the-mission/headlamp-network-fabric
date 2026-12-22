const lib = globalThis.pluginLib,
  React = lib.React.default || lib.React,
  { useState, useEffect } = React;
const tabs = [
  "Topology",
  "Networks",
  "Bridges",
  "SR-IOV",
  "Interfaces",
  "VPCs",
  "Subnets",
  "IPAM",
  "Providers",
  "Security",
  "NAT",
];
function Badge({ children }) {
  return <span className="tag">{children}</span>;
}
const text = (v) =>
  v == null
    ? ""
    : React.isValidElement(v)
      ? text(v.props.children)
      : Array.isArray(v)
        ? v.map(text).join(" ")
        : typeof v === "object"
          ? JSON.stringify(v)
          : String(v);
const match = (v, q) => text(v).toLowerCase().includes(q.trim().toLowerCase());
function GridTable({ rows, columns }) {
  const [q, Q] = useState(""),
    [n, N] = useState(40),
    [sort, S] = useState(null),
    [open, O] = useState(null);
  let list = rows
    .map((r) => [r, columns.map(([, fn]) => fn(r))])
    .filter(([r, c]) => match(c, q));
  if (sort) {
    const { i, dir } = sort;
    const numericKey = columns[i]?.[2];
    list.sort(([a, cellsA], [b, cellsB]) => {
      if (numericKey) return (numericKey(a) - numericKey(b)) * dir;
      return text(cellsA[i]).localeCompare(text(cellsB[i]), undefined, {
        numeric: true,
      }) * dir;
    });
  }
  return (
    <div className="block">
      <div className="bar">
        <input
          type="search"
          placeholder="Filter rows…"
          aria-label="Filter rows"
          value={q}
          onChange={(e) => {
            Q(e.target.value);
            N(40);
            O(null);
          }}
        />
        <small>
          {list.length} of {rows.length}
        </small>
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {columns.map(([title], i) => (
                <th key={i}>
                  <button
                    onClick={() => S({ i, dir: sort?.i === i ? -sort.dir : 1 })}
                  >
                    {title} {sort?.i === i ? (sort.dir === 1 ? "↑" : "↓") : ""}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.slice(0, n).map(([r, c], i) => (
              <React.Fragment key={i}>
                <tr
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") O(open === r ? null : r);
                  }}
                  onClick={() => O(open === r ? null : r)}
                >
                  {c.map((v, j) => (
                    <td key={j}>
                      {React.isValidElement(v) ? v : text(v) || "—"}
                    </td>
                  ))}
                </tr>
                {open === r && (
                  <tr>
                    <td colSpan={columns.length}>
                      <pre>
                        {JSON.stringify(
                          r,
                          (k, v) =>
                            [
                              "managedFields",
                              "kubectl.kubernetes.io/last-applied-configuration",
                            ].includes(k)
                              ? undefined
                              : v,
                          2,
                        )}
                      </pre>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {!list.length && <p>{q ? "No matches" : "No resources returned"}</p>}
      {list.length > n && <button onClick={() => N(n + 100)}>Show more</button>}
    </div>
  );
}
const traffic = (v) => <span className="num">{rate(v)}</span>;
const rateKey = (v) => (v != null && Number.isFinite(+v) ? +v : -1);
const counters = [
  ["Link", (r) => r.state],
  ["RX · 5m", (r) => traffic(r.rx), (r) => rateKey(r.rx)],
  ["TX · 5m", (r) => traffic(r.tx), (r) => rateKey(r.tx)],
];
function Topology({ paths, interfaces, inventory }) {
  const [q, Q] = useState(""),
    [kind, K] = useState(""),
    [selected, P] = useState("");
  const filtered = paths.filter(
    (p) => (!kind || p.type === kind) && match(p, q),
  );
  const id = (r) => [r.namespace, r.workload, r.nad, r.iface, r.node].join(":");
  const p = filtered.find((r) => id(r) === selected) || filtered[0];
  const port = p && ports(p, inventory.links);
  const nic = port?.split(" → ").pop().split(".")[0];
  const iface = p && interfaces.get(p.node + "/" + nic);
  return (
    <>
      <div className="bar">
        <input
          aria-label="Find paths"
          type="search"
          placeholder="Workload, IP, VLAN, PCI…"
          value={q}
          onChange={(e) => Q(e.target.value)}
        />
        {["", ...new Set(paths.map((r) => r.type).filter(Boolean))].map((t) => (
          <button key={t} aria-pressed={kind === t} onClick={() => K(t)}>
            {t || "All"}
          </button>
        ))}
        <small>{filtered.length} paths</small>
      </div>
      {p ? (
        <>
          <div className="flow">
            {[
              ["Workload", p.workload, p.namespace],
              ["Interface", p.iface, p.ips || p.mac],
              ["Attachment", p.nad, p.type],
              ["Network / VF", p.pci || p.network, p.resource || p.node],
              ["Host link", port || "Not reported", p.node],
            ].map(([k, v, d]) => (
              <div key={k}>
                <small>{k}</small>
                <strong>{v || "—"}</strong>
                <span>{d}</span>
              </div>
            ))}
          </div>
          {iface && (
            <p>
              <Badge>
                {nic} · {iface.state}
              </Badge>{" "}
              Host netdev · 5m mean (VF / RDMA traffic may bypass counters): ↓{" "}
              {rate(iface.rx)}　↑ {rate(iface.tx)}
            </p>
          )}
          <div className="paths">
            {filtered.map((r, i) => (
              <button key={i} aria-pressed={p === r} onClick={() => P(id(r))}>
                <b>
                  {r.workload}
                  <small>
                    {r.namespace} · {r.node || "unscheduled"}
                  </small>
                </b>
                <span>
                  {r.iface}
                  <small>{r.ips || r.mac}</small>
                </span>
                <span>
                  {r.nad}
                  <small>{r.type}</small>
                </span>
                <span>
                  {r.pci || r.network || "—"}
                  <small>{r.uplink || "No reported uplink"}</small>
                </span>
              </button>
            ))}
          </div>
          <details>
            <summary>Selected path details</summary>
            <pre>{JSON.stringify(p, null, 2)}</pre>
          </details>
        </>
      ) : (
        <p>No matching secondary paths.</p>
      )}
    </>
  );
}
function View({ section, snap }) {
  const { data, interfaces, wiring } = snap;
  const inventory = {
    links: Object.fromEntries(
      data.nodes
        .filter((n) => wiring.uids?.[n.metadata.name] === n.metadata.uid)
        .map((n) => [n.metadata.name, wiring.links[n.metadata.name]]),
    ),
  };
  const paths = resolvePaths(data).map((p) => ({
    ...p,
    uplink: ports(p, inventory.links),
  }));
  const nets = networks(data.networkattachmentdefinitions);
  const devs = [...interfaces.values()];
  const name = ["Attachment", (r) => r.name];
  const uses = ["Paths", (r) => paths.filter((p) => p.nad === r.name).length];
  const bridgeNames = new Set(
    nets.filter((n) => n.type === "bridge").map((n) => n.config.bridge),
  );
  if (section === "Topology")
    return (
      <Topology inventory={inventory} paths={paths} interfaces={interfaces} />
    );
  if (section === "Networks")
    return (
      <GridTable
        rows={nets}
        columns={[
          name,
          ["CNI", (r) => <Badge>{r.type}</Badge>],
          [
            "Bridge / parent / provider / VF",
            (r) =>
              r.config.bridge ||
              r.config.master ||
              r.config.provider ||
              r.config.deviceID,
          ],
          ["VLAN", (r) => r.config.vlan],
          ["MTU", (r) => r.config.mtu],
          ["IPAM", (r) => r.config.ipam?.type],
          ["Range", (r) => r.config.ipam?.range],
          uses,
        ]}
      />
    );
  if (section === "SR-IOV") {
    const resources = data.nodes.flatMap((n) =>
      Object.entries(n.status.allocatable || {})
        .filter(
          ([k]) =>
            /rdma|sriov|sri_ov/i.test(k) || nets.some((x) => x.resource === k),
        )
        .map(([resource, total]) => ({
          node: n.metadata.name,
          resource,
          total,
          requested: data.pods
            .filter(
              (p) =>
                p.spec.nodeName === n.metadata.name &&
                !["Succeeded", "Failed"].includes(p.status.phase),
            )
            .flatMap((p) => p.spec.containers)
            .reduce(
              (v, c) => v + Number(c.resources?.requests?.[resource] || 0),
              0,
            ),
        })),
    );
    return (
      <>
        <h3>Device resources</h3>
        <p>
          Regular container requests on scheduled pods, not a hardware free
          count.
        </p>
        <GridTable
          rows={resources}
          columns={["node", "resource", "total", "requested"].map((k, i) => [
            ["Node", "Extended resource", "Allocatable", "Requested"][i],
            (r) => r[k],
          ])}
        />
        <h3>VF definitions</h3>
        <GridTable
          rows={nets.filter((r) => r.type === "sriov")}
          columns={[
            name,
            ["PCI", (r) => r.config.deviceID],
            ["Resource", (r) => r.resource],
            ["VLAN", (r) => r.config.vlan],
            uses,
          ]}
        />
        <h3>Workload paths</h3>
        <GridTable
          rows={paths.filter((r) => r.type === "sriov")}
          columns={[
            "node",
            "workload",
            "iface",
            "ips",
            "pci",
            "uplink",
            "resource",
          ].map((k) => [k, (r) => r[k]])}
        />
      </>
    );
  }
  if (section === "Interfaces" || section === "Bridges") {
    const bridge = section === "Bridges";
    const rows = new Map(
      devs
        .filter(
          (r) =>
            !bridge || bridgeNames.has(r.device) || r.device.startsWith("br-"),
        )
        .map((r) => [r.node + "/" + r.device, r]),
    );
    if (bridge)
      for (const [node, map] of Object.entries(inventory.links))
        for (const device of Object.keys(map))
          if (bridgeNames.has(device) && !rows.has(node + "/" + device))
            rows.set(node + "/" + device, { node, device });
    return (
      <>
        {bridge && (
          <GridTable
            rows={nets.filter((r) => r.type === "bridge")}
            columns={[
              name,
              ["Bridge", (r) => r.config.bridge],
              ["VLAN", (r) => r.config.vlan],
              ["MTU", (r) => r.config.mtu],
              uses,
            ]}
          />
        )}
        <h3>Host counters</h3>
        <p>
          Per-device rates, not individual workload throughput. A dash means no
          sample.
        </p>
        <GridTable
          rows={[...rows.values()]}
          columns={[
            ["Node", (r) => r.node],
            ["Device", (r) => r.device],
            ...(bridge
              ? [["Member → NIC", (r) => inventory.links[r.node]?.[r.device]]]
              : []),
            ...counters,
          ]}
        />
      </>
    );
  }
  return <Ovn section={section} data={data} />;
}
function Fabric() {
  const [snap, set] = useState(null),
    [section, show] = useState(tabs[0]),
    [seq, reload] = useState(0),
    [busy, B] = useState(false),
    [error, E] = useState("");
  useEffect(() => {
    let active = true;
    B(true);
    E("");
    snapshot((url) => lib.ApiProxy.request(url))
      .then((v) => {
        if (active) set(v);
      })
      .catch((e) => {
        if (active) E(String(e));
      })
      .finally(() => {
        if (active) B(false);
      });
    return () => {
      active = false;
    };
  }, [seq]);
  return (
    <div className="tf">
      <style>{css}</style>
      <div className="bar">
        <h2>Network Fabric</h2>
        <small>Read only · {snap?.time || "Fetching inventory"}</small>
        <button disabled={busy} onClick={() => reload(seq + 1)}>
          {busy ? "Loading…" : "Refresh"}
        </button>
      </div>
      <div className="bar tabs">
        {tabs.map((t) => (
          <button key={t} aria-pressed={section === t} onClick={() => show(t)}>
            {t}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      {snap && (
        <>
          {snap.errors.length > 0 && (
            <details className="warn">
              <summary>
                Partial results · {snap.errors.length} unavailable sources
              </summary>
              {snap.errors.map((e) => (
                <div key={e}>{e}</div>
              ))}
            </details>
          )}
          <View key={section + snap.time} section={section} snap={snap} />
          <p>
            <small>
              Multus + KubeVirt + Kube-OVN · Refresh for current state.{" "}
              {snap.wiring.date
                ? "Physical wiring: Talos snapshot " + snap.wiring.date
                : "No offline wiring inventory."}{" "}
              Paths describe attachments, not packet traces. Select a table row
              for details.
            </small>
          </p>
        </>
      )}
    </div>
  );
}
lib.registerSidebarEntry({
  parent: null,
  name: "network-fabric",
  label: "Network Fabric",
  url: "/network-fabric",
  icon: "mdi:lan",
});
lib.registerRoute({
  path: "/network-fabric",
  sidebar: "network-fabric",
  name: "network-fabric",
  exact: true,
  component: Fabric,
});
