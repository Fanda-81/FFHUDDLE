"""Record reference fingerprints without storing user-specific absolute paths.
Usage: python tools/nova_preflight.py --front FRONT --back BACK --logo LOGO
Does not modify any input image or geometry.
"""
from pathlib import Path
import argparse,hashlib,json
from PIL import Image
p=argparse.ArgumentParser()
for key in ('front','back','logo'):p.add_argument('--'+key,required=True,type=Path)
args=p.parse_args()
paths=[args.front,args.back,args.logo]
report={'team':'成都 NOVA','visual_review_status':'required','inputs':[{'file':f.name,'sha256':hashlib.sha256(f.read_bytes()).hexdigest(),'size':Image.open(f).size} for f in paths]}
out=Path(__file__).resolve().parents[1]/'public/assets/uniforms/nova/source.json'
out.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
