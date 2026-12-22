function Ovn({ data = {}, section }) {
  const rows = (key) => data[key] || [];
  const join = (...parts) =>
    parts
      .flat()
      .filter((x) => x != null && x !== "")
      .join(", ");
  const list = (items, format) => (items || []).map(format).join("; ");
  const flag = (value) => (value == null ? "—" : value ? "Yes" : "No");
  const ready = ["Ready", (_, t) => flag(t.ready)];
  const vpc = ["VPC", (s, t) => s.vpc || t.vpc];
  const subnet = ["Subnet", (s) => s.subnet];
  const namespaces = ["Namespaces", (s) => join(s.namespaces)];
  const name = [
    "Name",
    (r) => [r.metadata?.namespace, r.metadata?.name].filter(Boolean).join("/"),
  ];
  // Keep the original objects intact for GridTable's JSON inspector.
  function table(title, source, ...fields) {
    const items = typeof source === "string" ? rows(source) : source;
    const columns = fields.map(([label, get]) => [
      label,
      (r) => {
        const value = get(r.spec || {}, r.status || {}, r);
        return value == null || value === "" ? "—" : String(value);
      },
    ]);
    return (
      <section key={title}>
        <h3>
          {title} <Badge>{String(items.length)}</Badge>
        </h3>
        <GridTable rows={items} columns={[name, ...columns]} />
      </section>
    );
  }
  const capacity = (family) => [
    `IPv${family} used / free`,
    (_, t) => {
      // IPPool and Subnet differ in the casing of their counters.
      const prefix = `v${family}`;
      const used = t[prefix + "usingIPs"] ?? t[prefix + "UsingIPs"];
      const free = t[prefix + "availableIPs"] ?? t[prefix + "AvailableIPs"];
      return `${used ?? "—"} / ${free ?? "—"}`;
    },
  ];
  const routes = (s) =>
    list(s.staticRoutes || s.routes, (r) =>
      join(r.policy, `${r.cidr} → ${r.nextHopIP}`, r.routeTable, r.ecmpMode),
    );
  const rules = (items) =>
    list(items, (r) =>
      join(
        r.priority,
        r.policy,
        r.ipVersion,
        r.protocol,
        r.remoteSecurityGroup || r.remoteAddress,
        [r.portRangeMin, r.portRangeMax].filter(Boolean).join("–"),
      ),
    );
  switch (section) {
    case "VPCs":
      return (
        <>
          {table(
            "Virtual private clouds",
            "vpcs",
            ["Router", (_, t) => t.router],
            namespaces,
            [
              "Default subnet",
              (s, t) => t.defaultLogicalSwitch || s.defaultSubnet,
            ],
            ["Subnets", (_, t) => join(t.subnets)],
            ["External", (s, t) => flag(t.enableExternal ?? s.enableExternal)],
            ["BFD", (s, t) => flag(t.enableBfd ?? s.enableBfd)],
          )}
          {table(
            "Routes and peering",
            "vpcs",
            ["Static routes", routes],
            [
              "Policy routes",
              (s) =>
                list(s.policyRoutes, (r) =>
                  join(r.priority, r.match, r.action, r.nextHopIP),
                ),
            ],
            [
              "Peer / local IP",
              (s) =>
                list(s.vpcPeerings, (p) => join(p.remoteVpc, p.localConnectIP)),
            ],
            ["Reported peers", (_, t) => join(t.vpcPeerings)],
          )}
        </>
      );
    case "Subnets":
      return table(
        "Subnets",
        "subnets",
        vpc,
        ["CIDR", (s) => s.cidrBlock],
        ["Gateway", (s) => join(s.gateway, s.gatewayType)],
        ["Provider", (s) => s.provider],
        ["VLAN", (s) => s.vlan],
        namespaces,
        capacity(4),
        capacity(6),
        ["NAT", (s) => flag(s.natOutgoing)],
        [
          "Ready",
          (_, t) => t.conditions?.find((c) => c.type === "Ready")?.status,
        ],
      );
    case "IPAM":
      return (
        <>
          {table(
            "IP allocations",
            "ips",
            subnet,
            [
              "Address",
              (s) => s.ipAddress || join(s.v4IpAddress, s.v6IpAddress),
            ],
            ["MAC", (s) => s.macAddress],
            ["Namespace", (s) => s.namespace],
            ["Workload", (s) => s.podName],
            ["Node", (s) => s.nodeName],
          )}
          {table(
            "IP pools",
            "ippools",
            subnet,
            namespaces,
            ["Ranges", (s) => join(s.ips)],
            capacity(4),
            capacity(6),
          )}
          {table(
            "Virtual IPs",
            "vips",
            subnet,
            ["Namespace", (s) => s.namespace],
            ["Type", (s) => s.type],
            ["Address", (s, t) => join(t.v4ip || s.v4ip, t.v6ip || s.v6ip)],
            ["MAC", (s, t) => t.mac || s.macAddress],
            ready,
          )}
        </>
      );
    case "Providers":
      return (
        <>
          {table(
            "Provider networks",
            "provider-networks",
            ["Interface", (s) => s.defaultInterface],
            [
              "Overrides",
              (s) =>
                list(
                  s.customInterfaces,
                  (i) => `${i.interface}: ${join(i.nodes)}`,
                ),
            ],
            ["VLANs", (_, t) => join(t.vlans)],
            ["Ready nodes", (_, t) => join(t.readyNodes)],
            ["Not ready", (_, t) => join(t.notReadyNodes)],
            ["Excluded", (s) => join(s.excludeNodes)],
            ready,
          )}
          {table(
            "VLANs",
            "vlans",
            ["ID", (s) => s.id ?? s.vlanId],
            ["Provider", (s) => s.provider],
            ["Interface", (s) => s.providerInterfaceName],
            ["Subnets", (_, t) => join(t.subnets)],
            ["Conflict", (_, t) => flag(t.conflict)],
          )}
        </>
      );
    case "Security":
      return (
        <>
          {table(
            "Security groups",
            "security-groups",
            ["Tier", (s) => s.tier],
            ["Same group traffic", (s) => flag(s.allowSameGroupTraffic)],
            ["Ingress", (s) => rules(s.ingressRules)],
            ["Egress", (s) => rules(s.egressRules)],
            [
              "Ingress / egress synced",
              (_, t) =>
                `${flag(t.ingressLastSyncSuccess)} / ${flag(t.egressLastSyncSuccess)}`,
            ],
          )}
          {table(
            "Subnet access controls",
            "subnets",
            vpc,
            ["Private", (s) => flag(s.private)],
            ["Allowed subnets", (s) => join(s.allowSubnets)],
            [
              "ACLs",
              (s) =>
                list(s.acls, (a) =>
                  join(a.direction, a.priority, a.match, a.action),
                ),
            ],
          )}
        </>
      );
    case "NAT": {
      // Kubernetes list items may omit kind. Retain the source without mutating rows.
      const sources = new Map();
      const combine = (...keys) =>
        keys.flatMap((key) => {
          const items = rows(key);
          items.forEach((r) => sources.set(r, key));
          return items;
        });
      const kind = ["Kind", (_, t, r) => r.kind || sources.get(r)];
      return (
        <>
          {table(
            "Outgoing NAT",
            "subnets",
            vpc,
            ["Enabled", (s) => flag(s.natOutgoing)],
            ["External gateway", (s) => s.externalEgressGateway],
            [
              "Policies",
              (s) =>
                list(
                  s.natOutgoingPolicyRules,
                  (r) =>
                    `${r.match?.srcIPs || "*"} → ${r.match?.dstIPs || "*"}: ${r.action}`,
                ),
            ],
          )}
          {table(
            "VPC NAT gateways",
            "vpc-nat-gateways",
            vpc,
            subnet,
            ["LAN IP", (s) => s.lanIp],
            ["External subnets", (s) => join(s.externalSubnets)],
            ["Routes", routes],
            ["QoS", (s) => s.qosPolicy],
          )}
          {data["vpc-egress-gateways"] &&
            table(
              "VPC egress gateways",
              "vpc-egress-gateways",
              vpc,
              ["Internal subnet", (s) => s.internalSubnet],
              ["External subnet", (s) => s.externalSubnet],
              ["External IPs", (s, t) => join(t.externalIPs || s.externalIPs)],
              ready,
            )}
          {table(
            "External IPs",
            combine("ovn-eips", "iptables-eips"),
            kind,
            ["External subnet", (s) => s.externalSubnet],
            [
              "Address",
              (s, t) =>
                t.ip ||
                join(t.v4Ip || s.v4Ip || s.v4ip, t.v6Ip || s.v6Ip || s.v6ip),
            ],
            ["Gateway", (s) => s.natGwDp],
            ["NAT", (_, t) => t.nat],
            ready,
          )}
          {table(
            "DNAT, SNAT and floating IPs",
            combine(
              "ovn-dnat-rules",
              "ovn-snat-rules",
              "ovn-fips",
              "iptables-dnat-rules",
              "iptables-snat-rules",
              "iptables-fip-rules",
            ),
            kind,
            vpc,
            ["Gateway", (_, t) => t.natGwDp],
            ["EIP", (s) => s.ovnEip || s.eip],
            ["Protocol", (s) => s.protocol],
            ["External port", (s) => s.externalPort],
            [
              "Internal target",
              (s, t) =>
                join(
                  s.internalIp,
                  s.internalCIDR,
                  s.ipName,
                  s.vpcSubnet,
                  s.v4Ip || t.v4Ip,
                  s.v6Ip || t.v6Ip,
                  s.v4IpCidr || t.v4IpCidr,
                  s.v6IpCidr || t.v6IpCidr,
                ),
            ],
            ["Internal port", (s) => s.internalPort],
            ready,
          )}
        </>
      );
    }
    default:
      return null;
  }
}
