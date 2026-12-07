"""Copy original Godot recordings, create browser MP3 fallback, preserve SHA256 provenance."""
from pathlib import Path
import argparse,hashlib,json,subprocess
p=argparse.ArgumentParser();p.add_argument('source',type=Path);a=p.parse_args()
root=Path(__file__).resolve().parents[1]/'public/assets/audio/match';root.mkdir(parents=True,exist_ok=True)
rows=[]
for f in sorted(a.source.glob('*.ogg')):
 data=f.read_bytes();dest=root/f.name;dest.write_bytes(data)
 subprocess.run(['ffmpeg','-v','error','-y','-i',str(f),'-codec:a','libmp3lame','-q:a','4',str(dest.with_suffix('.mp3'))],check=True)
 meta=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','json',str(dest)]))
 rows.append({'file':f.name,'sha256':hashlib.sha256(data).hexdigest(),'duration':float(meta['format']['duration'])})
(root/'source.json').write_text(json.dumps({'source':'Godot assets/audio/match, scripts/game_audio.gd','clips':rows},indent=2),encoding='utf-8')
print('Copied and converted',len(rows),'recordings')
