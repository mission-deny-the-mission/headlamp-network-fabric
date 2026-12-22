# Network Fabric · Headlamp 0.46

Unpack `network-fabric/` under the Headlamp plugin directory (normally `/headlamp/plugins` in-cluster). It must contain main.js and package.json directly. Reload Headlamp and open **Network Fabric** (`/c/main/network-fabric` for cluster `main`). Remove that directory to uninstall. Keep the source tree outside the plugin directory.

The browser bundle contains no cluster inventory. The optional wiring snapshot is fetched via Kubernetes RBAC from `headlamp/network-fabric-wiring` (ConfigMap key `inventory.json`). All requests use Headlamp’s current cluster/user. The view is cluster-wide, not limited to a namespace filter.

## Reading the display

- Topology traces secondary interfaces from declarations and reported attachment status. A configured path does not prove connectivity, a running guest, or an active forwarding route. Select a row for details. No physical uplink is inferred from bridge naming.
- Networks lists Multus definitions (including unused ones). Bridges shows node-exporter interfaces and bridge members. SR-IOV lists device resources and VF paths; the same PCI address on different nodes describes different devices. Requests are not hardware utilisation.
- Interfaces shows current link state and mean bit rates over the previous five minutes. These are **whole interface** counters, not tenant accounting. Never sum physical and virtual rates to estimate link traffic. Missing data is not zero. Refresh manually for a new reading.
- VPCs, Subnets, IPAM, Providers, Security and NAT read Kube-OVN resources. Click a table row to expand details. A partial-results banner means one or more sources failed; empty tables and counts may be incomplete.

## Build

From this directory with Node 22+ and npm: `npm ci`, `node --test *.test.cjs`, `node build.cjs`. Optional: before building, run `python3 inventory.py` using matching KUBECONFIG and TALOSCONFIG contexts on a trusted admin machine. This queries Talos LinkStatus and VF physfn/net read-only. After wiring changes, regenerate and update the ConfigMap (`kubectl -n headlamp create configmap network-fabric-wiring --from-file=inventory.json --dry-run=client -o yaml` generates its manifest). No rebuild required: the offline map is gated by Kubernetes node UID, but does not detect rewiring of the same node. Never include kubeconfig or talosconfig in the bundle.

The query sources are in core.js: Kubernetes list access for nodes, pods, KubeVirt VM/VMI, NADs and the listed kubeovn.io resources, plus GET via Kubernetes services/proxy for monitoring/kube-prometheus-stack-prometheus:9090. Adjust the Prometheus path/job before building for another environment. No credentials are stored by the plugin. Review permissions rather than granting broad proxy access just for metrics.
