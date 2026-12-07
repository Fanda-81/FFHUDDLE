"""Fingerprint supplied reference files, without storing user paths.
Usage: python tools/equipment_preflight.py IMAGE1 ... IMAGE11
"""
from pathlib import Path
import sys,hashlib,json
from PIL import Image
root=Path(__file__).resolve().parents[1]
def record(p):
 return {'file':p.name,'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'size':Image.open(p).size}
paths=[Path(p) for p in sys.argv[1:]]
if len(paths)!=11:raise SystemExit('Expected eleven input images')
result={'visual_review_status':'required','inputs':[record(p) for p in paths],
 'generated':[record(root/'public/assets/equipment'/n) for n in ('shoes.png','gloves.png','uniforms.png')],
 'boundaries':['reference-derived albedo, not exact official UV assets','Wolves back reconstructed; shark palm completed from matching materials','source GLB positions, weights, normals, index and original UV unchanged']}
(root/'public/assets/equipment/source.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
