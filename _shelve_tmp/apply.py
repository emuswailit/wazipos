import json,zlib,sys,os,hashlib
go='go' in sys.argv
rec=json.loads(zlib.decompress(open('_shelve_tmp/changes.json.z','rb').read()))
same=done=0; bad=[]; plan=[]
for p,(old,new) in rec.items():
    if not os.path.exists(p):
        (bad.append((p,'missing')) if new is not None else None); done+=new is None; continue
    raw=open(p,'rb').read(); crlf=b'\r\n' in raw; cur=raw.replace(b'\r\n',b'\n').decode()
    if new is not None and cur==new: done+=1; continue
    if cur!=old: bad.append((p,'changed since')); continue
    same+=1; plan.append((p,new,crlf))
print('ready',same,'already',done,'conflicts',bad)
if go:
    for p,new,crlf in plan:
        if new is None:
            d='_to_delete/'+p; os.makedirs(os.path.dirname(d),exist_ok=True); os.rename(p,d)
        else:
            b=new.encode(); b=b.replace(b'\n',b'\r\n') if crlf else b
            with open(p,'r+b') as f: f.write(b); f.truncate()
    print('applied',len(plan))
