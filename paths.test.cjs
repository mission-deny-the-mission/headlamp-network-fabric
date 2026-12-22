const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const file = require('node:path').join(__dirname, 'paths.js');
const resolve = fs.existsSync(file)
  ? new Function(fs.readFileSync(file, 'utf8') + ';return resolvePaths')()
  : () => [];
const prefix = 'k8s.v1.cni.cncf.io/';
const meta = (name, namespace = 'demo', annotations = {}) => ({ name, namespace, annotations });
const nad = (name, config, ns, annotations) => ({
  metadata: meta(name, ns, annotations),
  spec: { config: JSON.stringify(config) },
});
const pod = (networks, status = []) => ({
  metadata: meta('app', 'demo', {
    [prefix + 'networks']: networks,
    [prefix + 'network-status']: JSON.stringify(status),
  }),
  spec: { nodeName: 'worker' },
});
const spec = {
  networks: [
    { name: 'primary', pod: {} },
    { name: 'data', multus: { networkName: 'fast' } },
  ],
  domain: {
    devices: {
      interfaces: [{ name: 'data', macAddress: '02:00:00:00:00:01', pciAddress: '0000:02:00.3' }],
    },
  },
};
const vm = { metadata: meta('guest'), spec: { template: { spec } } };

test('matches repeated NADs by interface, ignores primary and respects namespaces', () => {
  const paths = resolve({
    pods: [
      pod('other/wire@blue, other/wire@red, local', [
        { name: 'cluster', default: true },
        { name: 'other/wire', interface: 'red' },
        { name: 'other/wire', interface: 'blue', ips: ['192.0.2.1', '2001:db8::1'] },
      ]),
    ],
    networkattachmentdefinitions: [
      nad('wire', { type: 'bridge', bridge: 'wrong' }),
      nad('wire', { plugins: [{ type: 'bridge', bridge: 'br5' }, { type: 'tuning' }] }, 'other'),
      nad('local', { type: 'macvlan', master: 'nic.5' }),
    ],
  });
  assert.equal(paths.length, 3);
  const blue = paths.find((x) => x.iface === 'blue');
  assert.equal(blue.network, 'br5');
  assert.equal(blue.device, '');
  assert.equal(blue.ips, '192.0.2.1, 2001:db8::1');
  assert.equal(paths.find((x) => x.nad === 'demo/local').device, 'nic.5');
  for (const p of paths)
    for (const k of 'namespace workload node iface ips mac nad type network device pci resource'.split(
      ' ',
    ))
      assert.equal(typeof p[k], 'string');
});

test('VMI merges launcher PCI by owner and pod interface, never guest PCI or stale UID', () => {
  const launch = (uid) => {
    const p = pod(JSON.stringify([{ namespace: 'demo', name: 'fast', interface: 'pod123' }]), [
      {
        name: 'demo/fast',
        interface: 'pod123',
        'device-info': { pci: { 'pci-address': uid === 'live' ? '0000:03:00.1' : '0000:03:00.2' } },
      },
    ]);
    p.metadata.ownerReferences = [{ kind: 'VirtualMachineInstance', name: 'guest', uid }];
    return p;
  };
  const data = {
    virtualmachines: [vm],
    networkattachmentdefinitions: [
      nad('fast', { type: 'sriov', deviceID: '0000:04:00.1' }, 'demo', {
        [prefix + 'resourceName']: 'example.org/vf',
      }),
    ],
  };
  const [off] = resolve(data);
  assert.equal(off.workload, 'VM/guest');
  assert.equal(off.node, '');
  assert.equal(off.pci, '0000:04:00.1');
  assert.equal(off.mac, spec.domain.devices.interfaces[0].macAddress);
  data.virtualmachineinstances = [
    {
      metadata: { ...meta('guest'), uid: 'live' },
      spec,
      status: {
        nodeName: 'worker',
        interfaces: [
          { name: 'data', interfaceName: 'ens5', podInterfaceName: 'pod123', ipAddress: '192.0.2.6' },
        ],
      },
    },
  ];
  data.pods = [launch('live')];
  const paths = resolve(data);
  assert.equal(paths.length, 1);
  const [p] = paths;
  assert.equal(p.workload, 'VMI/guest');
  assert.equal(p.iface, 'ens5');
  assert.equal(p.ips, '192.0.2.6');
  assert.equal(p.pci, '0000:03:00.1');
  assert.equal(p.resource, 'example.org/vf');
  data.pods = [launch('old')];
  assert.equal(resolve(data).find((x) => x.workload === 'VMI/guest').pci, '0000:04:00.1');
});

test('OVN provider → unique subnet → VLAN → node override; ambiguity requires switch annotation', () => {
  const p = pod('overlay');
  const provider = 'overlay.demo.ovn';
  const data = {
    pods: [p],
    networkattachmentdefinitions: [nad('overlay', { type: 'kube-ovn', provider })],
    subnets: [{ metadata: { name: 'seg' }, spec: { provider, vlan: 'tag' } }],
    vlans: [{ metadata: { name: 'tag' }, spec: { id: 5, provider: 'fabric' } }],
    'provider-networks': [
      {
        metadata: { name: 'fabric' },
        spec: { defaultInterface: 'nic0', customInterfaces: [{ nodes: ['worker'], interface: 'nic1' }] },
      },
    ],
  };
  assert.equal(resolve(data)[0].device, 'nic1');
  data.subnets.push({ metadata: { name: 'other' }, spec: { provider } });
  assert.equal(resolve(data)[0].device, '');
  p.metadata.annotations[provider + '.kubernetes.io/logical_switch'] = 'seg';
  assert.equal(resolve(data)[0].network, 'seg');
  data['provider-networks'][0].spec.excludeNodes = ['worker'];
  assert.equal(resolve(data)[0].device, '');
});

test('invalid annotations/config do not suppress valid or unresolved references', () => {
  const p = pod('broken,missing');
  p.metadata.annotations[prefix + 'network-status'] = '{';
  const paths = resolve({
    pods: [p, pod('[bad'), pod('', [{ name: 'demo/status-only', interface: 'n1' }])],
    networkattachmentdefinitions: [{ metadata: meta('broken'), spec: { config: '{' } }],
  });
  assert.deepEqual(
    paths.map((x) => x.nad),
    ['demo/broken', 'demo/missing', 'demo/status-only'],
  );
  assert.ok(paths.every((x) => !x.device));
});
