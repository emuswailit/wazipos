"""Puts independent matatus and trip tokens into this wazipos folder as uncommitted changes.

  python apply_independent.py E:\\production\\wazipos        shows what would change, writes nothing
  python apply_independent.py E:\\production\\wazipos go     writes it

Deletes nothing and never touches git. A file that has changed since this pack was made is a CONFLICT:
then nothing at all is written.
"""
import json, os, sys, zlib

root = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else ""
go = "go" in sys.argv[2:]
if not os.path.isfile(os.path.join(root, "backend", "manage.py")):
    sys.exit("Give the wazipos folder, the one holding backend and frontend.")
pack = os.path.join(os.path.dirname(os.path.abspath(__file__)), "changes.json.z")
with open(pack, "rb") as f:
    changes = json.loads(zlib.decompress(f.read()))
ready, done, conflicts = [], [], []
for path, (old, new) in changes.items():
    full = os.path.join(root, *path.split("/"))
    if os.path.exists(full):
        with open(full, "rb") as f:
            raw = f.read().decode("utf-8")
        text = raw.replace("\r\n", "\n")
        if text == new:
            done.append(path)
        elif old is not None and text == old:
            ready.append((full, new.replace("\n", "\r\n") if "\r\n" in raw else new))
        else:
            conflicts.append(path)
    elif old is None:
        ready.append((full, new))
    else:
        conflicts.append(path + " (missing)")
print(f"ready {len(ready)}, already in place {len(done)}, conflicts {len(conflicts)}")
for c in conflicts:
    print("  CONFLICT", c)
if conflicts:
    sys.exit("Nothing written.")
if go:
    for full, text in ready:
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "wb") as f:
            f.write(text.encode("utf-8"))
    print(f"written {len(ready)}")
