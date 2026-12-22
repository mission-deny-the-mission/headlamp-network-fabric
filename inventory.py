"""Optional offline wiring inventory. Requires kubectl and talosctl with operator-supplied contexts."""
import subprocess as sp,json,datetime,re,pathlib

def run(*args):return sp.check_output(args,text=True,timeout=25)
def objects(s):
 while s.strip():
  s=s.lstrip();obj,i=json.JSONDecoder().raw_decode(s);yield obj;s=s[i:]
nodes=json.loads(run('kubectl','get','nodes','-o','json'))['items']
pci=set()
for n in json.loads(run('kubectl','get','net-attach-def','-A','-o','json'))['items']:
 c=json.loads(n['spec']['config']);p=c.get('deviceID','')
 if c.get('type')=='sriov' and re.fullmatch(r'[0-9a-fA-F]{4}:[0-9a-fA-F]{2}:[0-9a-fA-F]{2}\.[0-7]',p):pci.add(p)
links={}
for n in nodes:
 addr=next(a['address'] for a in n['status']['addresses'] if a['type']=='InternalIP');name=n['metadata']['name'];cmd=['talosctl','-e',addr,'-n',addr];rows={v['spec']['index']:(v['metadata']['id'],v['spec']) for v in objects(run(*cmd,'get','links','-o','json'))};m={}
 for dev,s in rows.values():
  master=rows.get(s.get('masterIndex'));parent=rows.get(s.get('linkIndex'))
  if master and master[1].get('kind')=='bridge' and s.get('kind')=='vlan' and parent:
   m.setdefault(master[0],[]).append(f"{dev} · VLAN {s['vlan']['vlanID']} → {parent[0]}")
  elif master and master[1].get('kind')=='bridge' and s.get('busPath','').startswith('0000:'):m.setdefault(master[0],[]).append(dev)
 if any('rdma' in k or 'sriov' in k for k in n['status']['capacity']):
  for p in pci:
   try:m[p]=[i for i in run(*cmd,'ls',f'/sys/bus/pci/devices/{p}/physfn/net').splitlines() if i!='.']
   except sp.CalledProcessError:pass
 links[name]={k:', '.join(v) for k,v in m.items() if v};print(name,len(links[name]))
pathlib.Path('inventory.json').write_text(json.dumps({'uids':{n['metadata']['name']:n['metadata']['uid'] for n in nodes},'date':datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='minutes'),'links':links},indent=2))
