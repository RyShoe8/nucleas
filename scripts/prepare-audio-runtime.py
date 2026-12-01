"""Install free, pinned audio engines. No service keys. Run on the creative worker.

python scripts/prepare-audio-runtime.py --engines narration music sound_effect
Each engine has its own environment; large GPU dependencies never enter the web app.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import urllib.request
import venv

REPO = Path(__file__).resolve().parents[1]
PINS = json.loads((REPO / 'scripts/audio-engines.json').read_text())

def run(*args, cwd=None):
    subprocess.run([str(x) for x in args], cwd=cwd, check=True)

def python_at(folder):
    return folder / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')

def download(url, path, digest):
    if path.exists() and hashlib.file_digest(path.open('rb'), 'sha256').hexdigest() == digest:
        return
    temporary = path.with_suffix('.part')
    urllib.request.urlretrieve(url, temporary)
    with temporary.open('rb') as data:
        if hashlib.file_digest(data, 'sha256').hexdigest() != digest:
            temporary.unlink()
            raise RuntimeError('Audio model checksum mismatch')
    temporary.replace(path)

def install(root, kind):
    pin = PINS[kind]
    environment = root / 'envs' / kind
    source = root / 'sources' / kind
    model = root / 'models' / ('kokoro' if kind == 'narration' else kind)
    model.mkdir(parents=True, exist_ok=True)
    if kind == 'narration':
        if not python_at(environment).exists():
            venv.create(environment, with_pip=True)
        python = python_at(environment)
        run(python, '-m', 'pip', 'install', pin['package'], 'soundfile==0.13.1', 'pyloudnorm==0.1.1')
        for name, digest in pin['files'].items():
            download(f'https://github.com/thewh1teagle/kokoro-onnx/releases/download/{pin["revision"]}/{name}', model / name, digest)
    else:
        # uv honors upstream CUDA indexes and its locked, engine-specific dependencies.
        if not source.exists():
            run('git', 'clone', '--no-checkout', pin['repository'], source)
        run('git', 'fetch', 'origin', pin['commit'], cwd=source)
        run('git', 'checkout', '--detach', pin['commit'], cwd=source)
        package = source if kind == 'music' else source / 'moss_soundeffect_v2'
        command = ['uv', 'sync', '--python', '3.11']
        if kind == 'music':
            command.append('--frozen')
        else:
            command.extend(['--extra', 'torch-cu128', '--extra-index-url', 'https://download.pytorch.org/whl/cu128'])
        run(*command, cwd=package)
        python = python_at(package / '.venv')
        # Additional QC dependencies are local to this engine.
        run('uv', 'pip', 'install', '--python', python, 'pyloudnorm==0.1.1')
        if kind == 'music':
            model = source / 'checkpoints'
            code = ('from huggingface_hub import snapshot_download;'
                    f'snapshot_download({pin["model"]!r},revision={pin["revision"]!r},local_dir={str(model)!r},'
                    "allow_patterns=['acestep-v15-turbo/*','vae/*','Qwen3-Embedding-0.6B/*']);"
                    f'snapshot_download({pin["lmModel"]!r},revision={pin["lmRevision"]!r},local_dir={str(model / "acestep-5Hz-lm-0.6B")!r})')
        else:
            code = ('from huggingface_hub import snapshot_download;'
                    f'snapshot_download({pin["model"]!r},revision={pin["revision"]!r},local_dir={str(model)!r})')
        run(python, '-c', code)
    config = {'python': str(python), 'model': str(model), 'source': str(source), 'revision': pin['revision']}
    # A smoke check validates packages, files, and minimum GPU capability without loading weights.
    run(python, REPO / 'services/ai-runtime/audio/runtime.py', '--check', kind, json.dumps(config))
    return config

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=REPO / '.cache/audio-runtime')
    parser.add_argument('--engines', nargs='+', choices=list(PINS), default=list(PINS))
    args = parser.parse_args()
    root = args.root.resolve()
    root.mkdir(parents=True, exist_ok=True)
    config_path = REPO / '.cache/audio-runtime/config.json'
    config_path.parent.mkdir(parents=True, exist_ok=True)
    config = json.loads(config_path.read_text()) if config_path.exists() else {}
    for kind in args.engines:
        config[kind] = install(root, kind)
        temporary = config_path.with_suffix('.tmp')
        temporary.write_text(json.dumps(config, indent=2), encoding='utf-8')
        temporary.replace(config_path)
        print(f'{kind}: installed and checked', flush=True)
