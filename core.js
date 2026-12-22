function rate(v) {
  if (v == null || !Number.isFinite(+v)) return "—";
  let b = +v * 8,
    i = 0;
  while (b >= 1000 && i < 4) {
    b /= 1000;
    i++;
  }
  return b.toFixed(i ? 2 : 0) + " " + ["", "k", "M", "G", "T"][i] + "b/s";
}
function networks(list) {
  return list.map(({ metadata: m, spec }) => {
    let c;
    try {
      c = JSON.parse(spec.config);
      if (!c || typeof c !== "object") throw Error();
    } catch {
      c = { type: "Invalid JSON" };
    }
    return {
      name: m.namespace + "/" + m.name,
      type:
        c.type ||
        (Array.isArray(c.plugins)
          ? c.plugins.map((x) => x?.type).join(" → ")
          : "") ||
        "Unknown",
      resource: m.annotations?.["k8s.v1.cni.cncf.io/resourceName"],
      config: c,
    };
  });
}
async function loadList(get, url) {
  let token = "",
    out = [];
  do {
    const page = await get(
      url +
        "?limit=250" +
        (token ? "&continue=" + encodeURIComponent(token) : ""),
    );
    if (!Array.isArray(page?.items)) throw Error("Not a list");
    out.push(...page.items);
    token = page.metadata?.continue;
  } while (token);
  return out;
}
function ports(r, map) {
  if (r.type !== "bridge" && r.type !== "sriov") return r.device || "";
  const links = map[r.node];
  const key = r.type === "sriov" ? r.pci : r.network;
  return (
    (key && links && Object.hasOwn(links, key) ? links[key] : "") || r.device || ""
  );
}
const groups = {
  "/api/v1/": "nodes pods",
  "/apis/k8s.cni.cncf.io/v1/": "networkattachmentdefinitions",
  "/apis/kubevirt.io/v1/": "virtualmachines virtualmachineinstances",
  "/apis/kubeovn.io/v1/":
    "vpcs subnets ips ippools provider-networks vlans security-groups vips vpc-nat-gateways vpc-egress-gateways ovn-eips ovn-fips ovn-snat-rules ovn-dnat-rules iptables-eips iptables-fip-rules iptables-snat-rules iptables-dnat-rules",
};
const endpoints = Object.entries(groups).flatMap(([prefix, keys]) =>
  keys
    .split(" ")
    .map((k) => [
      k,
      prefix +
        (k === "networkattachmentdefinitions"
          ? "network-attachment-definitions"
          : k),
    ]),
);
const prom =
  "/api/v1/namespaces/monitoring/services/kube-prometheus-stack-prometheus:9090/proxy/api/v1/query?query=";
async function loadWiring(get) {
  const cm = await get(
    "/api/v1/namespaces/headlamp/configmaps/network-fabric-wiring",
  );
  const w = JSON.parse(cm.data["inventory.json"]);
  if (
    typeof w?.date !== "string" ||
    !w.uids ||
    !w.links ||
    Object.entries(w.uids).some(
      ([node, uid]) =>
        typeof uid !== "string" ||
        !Object.hasOwn(w.links, node) ||
        !w.links[node] ||
        Object.values(w.links[node]).some((v) => typeof v !== "string"),
    )
  )
    throw Error("Invalid inventory");
  return w;
}
async function snapshot(get) {
  const data = {},
    errors = [];
  let jobs = endpoints.map(([key, url]) => async () => {
    data[key] = [];
    try {
      data[key] = await loadList(get, url);
    } catch (e) {
      errors.push(key + ": " + (e?.status || e?.message || "unavailable"));
    }
  });
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      while (jobs.length) await jobs.shift()();
    }),
  );
  let wiring = { links: {} };
  try {
    wiring = await loadWiring(get);
  } catch (e) {
    errors.push("Physical wiring: " + (e?.status || "unavailable"));
  }
  const names = new Map();
  for (const n of data.nodes)
    for (const a of n.status.addresses || [])
      names.set(a.address, n.metadata.name);
  const interfaces = new Map();
  const queries = {
    state:
      'max by(instance,device,operstate)(node_network_info{job="node-exporter"})',
    rx: 'max by(instance,device)(rate(node_network_receive_bytes_total{job="node-exporter"}[5m]))',
    tx: 'max by(instance,device)(rate(node_network_transmit_bytes_total{job="node-exporter"}[5m]))',
  };
  await Promise.all(
    Object.entries(queries).map(async ([k, q]) => {
      try {
        const r = await get(prom + encodeURIComponent(q));
        for (const { metric: m, value } of r.data.result) {
          const node =
            names.get(m.instance.replace(/:\d+$/, "").replace(/[\[\]]/g, "")) ||
            m.instance;
          const id = node + "/" + m.device;
          if (!interfaces.has(id))
            interfaces.set(id, { node, device: m.device });
          interfaces.get(id)[k] = k === "state" ? m.operstate : value[1];
        }
      } catch (e) {
        errors.push("Prometheus " + k + ": " + (e?.status || "unavailable"));
      }
    }),
  );
  return {
    data,
    errors,
    interfaces,
    wiring,
    time: new Date().toLocaleTimeString(),
  };
}
