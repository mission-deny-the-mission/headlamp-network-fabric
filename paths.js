// Multus attachments only. Empty fields mean no evidence in this snapshot.
function resolvePaths(data = {}) {
  const prefix = 'k8s.v1.cni.cncf.io/';
  const text = (v) => (typeof v === 'string' ? v.trim() : '');
  const list = (v) => (Array.isArray(v) ? v.filter(Boolean) : []);
  const unique = (a) => (a.length === 1 ? a[0] : undefined);
  const addresses = (v) => [...new Set(list(v).map(text).filter(Boolean))].join(', ');
  const key = (o) => o.metadata.namespace + '/' + o.metadata.name;
  const named = (a) => new Map(list(a).map((o) => [o.metadata.name, o.spec]));
  const vlans = named(data.vlans),
    providers = named(data['provider-networks']);
  const nads = new Map(),
    rows = [];
  function json(v) {
    if (typeof v !== 'string') return v;
    try {
      return JSON.parse(v);
    } catch {
      return undefined;
    }
  }
  function qualified(name, ns) {
    const ref = text(name).includes('/') ? text(name) : text(ns) + '/' + text(name);
    return /^[a-z0-9][-a-z0-9]*\/[a-z0-9][-a-z0-9.]*$/.test(ref) ? ref : '';
  }
  for (const nad of list(data.networkattachmentdefinitions ?? data['network-attachment-definitions'])) {
    const config = json(nad.spec?.config) || {};
    const plugins = list(config.plugins);
    const plugin =
      plugins.find((p) =>
        ['bridge', 'macvlan', 'ipvlan', 'sriov', 'kube-ovn', 'ovn', 'ovs', 'host-device'].includes(
          p.type,
        ),
      ) ||
      plugins[0] ||
      config;
    nads.set(key(nad), {
      plugin,
      name: text(config.name),
      resource: text(nad.metadata.annotations?.[prefix + 'resourceName']),
    });
  }

  function underlay(subnet, node) {
    const vlan = vlans.get(subnet?.spec?.vlan);
    const provider = providers.get(vlan?.provider);
    if (!provider || !node || list(provider.excludeNodes).includes(node)) return '';
    if (
      provider.nodeSelector &&
      !list(data['provider-networks']).some(
        (p) => p.metadata.name === vlan.provider && list(p.status?.readyNodes).includes(node),
      )
    )
      return '';
    const overrides = list(provider.customInterfaces).filter((c) => list(c.nodes).includes(node));
    return overrides.length ? text(unique(overrides)?.interface) : text(provider.defaultInterface);
  }

  function emit(object, kind, node, attachment, annotations) {
    const { nad, iface, ips, mac, status } = attachment;
    const { plugin = {}, name = '', resource = '' } = nads.get(nad) || {};
    const type = text(plugin.type);
    let network = text(plugin.bridge) || name,
      device = '';
    if (['macvlan', 'ipvlan'].includes(type) && !plugin.linkInContainer) device = text(plugin.master);
    if (type === 'host-device') device = text(plugin.device);
    if (type === 'kube-ovn' || type === 'ovn') {
      const provider = text(plugin.provider);
      const logical = provider && text(annotations[provider + '.kubernetes.io/logical_switch']);
      const matches = list(data.subnets).filter(
        (s) => provider && s.spec?.provider === provider && (!logical || logical === s.metadata.name),
      );
      const subnet = unique(matches);
      network = logical || text(subnet?.metadata.name) || provider || name;
      device = underlay(subnet, node);
    }
    // Guest PCI slots and resource pool names do not identify a host VF.
    const pci =
      [status?.['device-info']?.pci?.['pci-address'], plugin.deviceID, plugin.pciBusID]
        .map(text)
        .find((id) => /^(?:[0-9a-f]{4}:)?[0-9a-f]{2}:[0-9a-f]{2}\.[0-7]$/i.test(id)) || '';
    rows.push({
      namespace: text(object.metadata.namespace),
      workload: kind + '/' + object.metadata.name,
      node: text(node),
      iface: text(iface),
      ips: text(ips),
      mac: text(mac),
      nad,
      type,
      network,
      device,
      pci,
      resource,
    });
  }

  function attachments(pod) {
    const { namespace, annotations: a = {} } = pod.metadata;
    const raw = text(a[prefix + 'networks']);
    const selections = /^[\[{]/.test(raw) ? json(raw) : raw.split(',');
    const requests = list(Array.isArray(selections) ? selections : [selections])
      .map((entry) => {
        const [name, iface] =
          typeof entry === 'string' ? entry.split('@') : [entry.name, entry.interface];
        return {
          nad: qualified(name, entry.namespace || namespace),
          iface: text(iface),
          ips: addresses(entry.ips),
          mac: text(entry.mac),
        };
      })
      .filter((r) => r.nad);
    const observed = [];
    for (const status of list(json(a[prefix + 'network-status']))) {
      const nad = qualified(status.name, status.namespace || namespace);
      if (
        !nad ||
        (status.default &&
          !requests.some((r) => r.nad === nad) &&
          !text(status.name).includes('/') &&
          !nads.has(nad))
      )
        continue;
      observed.push({
        nad,
        iface: text(status.interface),
        ips: addresses(status.ips),
        mac: text(status.mac),
        status,
      });
    }
    // Preserve separate interfaces on the same NAD. Explicit selectors claim first.
    for (const r of requests.filter((r) => r.iface).concat(requests.filter((r) => !r.iface))) {
      const index = observed.findIndex((o) => o.nad === r.nad && (!r.iface || o.iface === r.iface));
      if (index >= 0) Object.assign(r, observed.splice(index, 1)[0]);
    }
    return requests.concat(observed);
  }

  const instances = new Map(list(data.virtualmachineinstances).map((v) => [key(v), v]));
  const launchers = new Map();
  for (const pod of list(data.pods)) {
    const owner = list(pod.metadata.ownerReferences).find((o) => o.kind === 'VirtualMachineInstance');
    const instance = owner && instances.get(pod.metadata.namespace + '/' + owner.name);
    const links = attachments(pod);
    if (instance && (!owner.uid || !instance.metadata.uid || owner.uid === instance.metadata.uid)) {
      if (!launchers.has(instance)) launchers.set(instance, []);
      launchers.get(instance).push({ pod, links });
    } else {
      for (const link of links)
        emit(pod, 'Pod', pod.spec?.nodeName, link, pod.metadata.annotations || {});
    }
  }

  function guest(obj, running) {
    const spec = running ? obj.spec : obj.spec?.template?.spec;
    const node = running ? text(obj.status?.nodeName) : '';
    const launcher = unique(
      (launchers.get(obj) || []).filter((l) => !node || node === l.pod.spec?.nodeName),
    );
    const annotations = {
      ...obj.spec?.template?.metadata?.annotations,
      ...obj.metadata.annotations,
      ...launcher?.pod.metadata.annotations,
    };
    const nets = list(spec?.networks);
    const ref = (net) => qualified(net.multus?.networkName, obj.metadata.namespace);
    for (const net of nets) {
      const nad = ref(net);
      if (!nad) continue;
      const nic = list(spec.domain?.devices?.interfaces).find((i) => i.name === net.name);
      if (nic?.state === 'absent') continue;
      const status = running && list(obj.status?.interfaces).find((i) => i.name === net.name);
      const links = (launcher?.links || []).filter((l) => l.nad === nad);
      const link = status?.podInterfaceName
        ? unique(links.filter((l) => l.iface === status.podInterfaceName))
        : nets.filter((n) => ref(n) === nad).length === 1
          ? unique(links)
          : undefined;
      emit(
        obj,
        running ? 'VMI' : 'VM',
        node || launcher?.pod.spec?.nodeName,
        {
          nad,
          iface: text(status?.interfaceName) || net.name,
          ips: addresses(status?.ipAddresses) || text(status?.ipAddress) || link?.ips,
          mac: text(status?.mac) || text(nic?.macAddress) || link?.mac,
          status: link?.status,
        },
        annotations,
      );
    }
  }
  for (const vmi of instances.values()) guest(vmi, true);
  for (const vm of list(data.virtualmachines)) if (!instances.has(key(vm))) guest(vm, false);
  return rows;
}
