"""One bounded generation process; exit releases every model/GPU allocation."""
import contextlib
import importlib.util
import json
import math
import os
from pathlib import Path
import re
import sys

os.environ.update({'HF_HUB_OFFLINE': '1', 'TRANSFORMERS_OFFLINE': '1',
                   'TORCHDYNAMO_DISABLE': '1', 'TOKENIZERS_PARALLELISM': 'false',
                   'OMP_NUM_THREADS': '2'})

def check(kind, config):
    model = Path(config['model'])
    if kind == 'narration':
        import kokoro_onnx  # noqa: F401
        for name in ['kokoro-v1.0.onnx', 'voices-v1.0.bin']:
            if not (model / name).is_file():
                raise RuntimeError('Kokoro model files are missing')
    else:
        import torch
        if not torch.cuda.is_available():
            raise RuntimeError('This engine needs the creative worker NVIDIA GPU')
        memory = torch.cuda.get_device_properties(0).total_memory / 1024**3
        minimum = 8 if kind == 'music' else 12
        if memory < minimum:
            raise RuntimeError(f'This engine requires at least {minimum} GB GPU memory in Nucleas')
        if kind == 'sound_effect' and not torch.cuda.is_bf16_supported():
            raise RuntimeError('MOSS needs a GPU with bfloat16 support')
        module = 'acestep' if kind == 'music' else 'moss_soundeffect_v2'
        if not importlib.util.find_spec(module) or not model.is_dir():
            raise RuntimeError('Audio engine or model is not installed')
        required = (['acestep-v15-turbo/model.safetensors', 'vae/diffusion_pytorch_model.safetensors',
                     'Qwen3-Embedding-0.6B/model.safetensors', 'acestep-5Hz-lm-0.6B/model.safetensors']
                    if kind == 'music' else ['model_index.json', 'transformer/diffusion_pytorch_model.safetensors',
                     'text_encoder/model-00001-of-00002.safetensors', 'text_encoder/model-00002-of-00002.safetensors',
                     'tokenizer/tokenizer.json', 'vae/config.json', 'vae/vae_128d_48k.pth'])
        if any(not (model / name).is_file() for name in required):
            raise RuntimeError('Audio model files are incomplete; rerun the engine installer')
    return {'ready': True}

def narration(request, config):
    import onnxruntime as ort
    from kokoro_onnx import Kokoro
    settings = ort.SessionOptions()
    settings.intra_op_num_threads = 2
    settings.inter_op_num_threads = 1
    model = Path(config['model'])
    engine = Kokoro.from_session(ort.InferenceSession(str(model / 'kokoro-v1.0.onnx'), sess_options=settings, providers=['CPUExecutionProvider']), str(model / 'voices-v1.0.bin'))
    text = request['script']
    for entry in request.get('pronunciation', []):
        text = re.sub(r'(?<!\w)' + re.escape(entry['word']) + r'(?!\w)', lambda _: entry['say'], text, flags=re.I)
    return engine.create(text, voice=request['voice'], speed=request['speed'], lang='en-gb' if request['voice'].startswith('b') else 'en-us')

def music(request, direction, config, output):
    import soundfile as sf
    from acestep.handler import AceStepHandler
    from acestep.llm_inference import LLMHandler
    from acestep.inference import GenerationParams, GenerationConfig, generate_music
    dit, lm = AceStepHandler(), LLMHandler()
    status, ready = dit.initialize_service(project_root=config['source'], config_path='acestep-v15-turbo', device='cuda', compile_model=False, offload_to_cpu=True)
    if not ready:
        raise RuntimeError('ACE-Step initialization failed: ' + str(status)[:300])
    status, ready = lm.initialize(checkpoint_dir=config['model'], lm_model_path='acestep-5Hz-lm-0.6B', backend='pt', device='cuda', offload_to_cpu=True)
    if not ready:
        raise RuntimeError('ACE-Step music-language model initialization failed: ' + str(status)[:300])
    params = GenerationParams(caption=direction['prompt'], lyrics='[Instrumental]', instrumental=True, duration=request['duration'], inference_steps=8, seed=request['seed'], thinking=True, lm_negative_prompt=direction['negativePrompt'])
    settings = GenerationConfig(batch_size=1, audio_format='wav', use_random_seed=False, seeds=[request['seed']])
    result = generate_music(dit, lm, params, settings, save_dir=str(output.parent / 'ace'))
    if not result.success or not result.audios:
        raise RuntimeError('ACE-Step did not return a music take')
    return sf.read(result.audios[0]['path'], dtype='float32')

def effect(request, direction, config):
    import torch
    from moss_soundeffect_v2 import MossSoundEffectPipeline
    pipeline = MossSoundEffectPipeline.from_pretrained(config['model'], torch_dtype=torch.bfloat16, device='cuda')
    samples = pipeline(prompt=direction['prompt'], negative_prompt=direction['negativePrompt'], seconds=request['duration'], num_inference_steps=100, cfg_scale=4.0, seed=request['seed'])
    return samples[0].detach().float().cpu().numpy().T, 48000

def finish(samples, rate, kind, duration, output):
    import numpy as np
    import soundfile as sf
    import pyloudnorm as pyln
    samples = np.asarray(samples, dtype=np.float32)
    if samples.ndim == 1:
        samples = samples[:, None]
    if samples.ndim != 2 or not 1 <= samples.shape[1] <= 2 or not np.isfinite(samples).all():
        raise RuntimeError('The audio engine returned invalid samples')
    if not 16000 <= rate <= 96000 or len(samples) / rate > 240:
        raise RuntimeError('The audio engine exceeded its output limits')
    if kind != 'narration':
        target = round(duration * rate)
        if abs(len(samples) - target) > rate * .5:
            raise RuntimeError('The engine did not generate the requested duration')
        samples = np.pad(samples[:target], ((0, max(0, target-len(samples))), (0, 0)))
    rms = float(np.sqrt(np.mean(samples**2)))
    if rms < .0001:
        raise RuntimeError('The audio engine returned silence')
    warnings = []
    # Measure before normalization, and limit gain instead of crushing transients.
    clipped = float(np.mean(np.abs(samples) >= .9999))
    if clipped > .01:
        raise RuntimeError('The generated take is substantially clipped; generate another seed')
    loudness = pyln.Meter(rate).integrated_loudness(samples) if len(samples) > rate * .4 else float('nan')
    target_lufs = -16 if kind == 'narration' else -20
    gain = 10**(max(-12, min(12, target_lufs-loudness))/20) if math.isfinite(loudness) else 1
    gain = min(gain, .891 / max(float(np.max(np.abs(samples))), .0001))
    samples *= gain
    # Tiny edge fades prevent clicks, preserving the editable original timing.
    edge = min(round(rate * .008), len(samples)//2)
    samples[:edge] *= np.linspace(0, 1, edge)[:, None]
    samples[-edge:] *= np.linspace(1, 0, edge)[:, None]
    final_lufs = loudness + 20*math.log10(gain) if math.isfinite(loudness) else None
    if kind == 'narration' and abs(len(samples)/rate-duration) > max(4, duration*.25):
        warnings.append('Spoken duration differs from the target; trim the script or adjust speed.')
    warnings.append('Listen before use: written review and signal checks do not verify pronunciation or musical quality.')
    sf.write(output, samples, rate, subtype='PCM_16')
    return {'duration': len(samples)/rate, 'sampleRate': rate, 'channels': samples.shape[1],
            'peak': float(np.max(np.abs(samples))), 'rms': float(np.sqrt(np.mean(samples**2))),
            'lufs': final_lufs, 'clippedFraction': clipped,
            'silenceFraction': float(np.mean(np.abs(samples) < .0001)), 'warnings': warnings}

def main():
    if len(sys.argv) > 1 and sys.argv[1] == '--check':
        result = check(sys.argv[2], json.loads(sys.argv[3]))
    else:
        raw = sys.stdin.buffer.read(32001)
        if len(raw) > 32000:
            raise RuntimeError('Audio input exceeds the worker limit')
        data = json.loads(raw)
        request, config = data['request'], data['config']
        kind = request['kind']
        output = Path(data['output']).resolve()
        check(kind, config)
        if kind == 'narration':
            samples, rate = narration(request, config)
        elif kind == 'music':
            samples, rate = music(request, data['direction'], config, output)
        elif kind == 'sound_effect':
            samples, rate = effect(request, data['direction'], config)
        else:
            raise RuntimeError('Unknown audio engine')
        result = finish(samples, rate, kind, request['duration'], output)
    return result

if __name__ == '__main__':
    try:
        # Engine banners must never corrupt the structured worker response.
        with contextlib.redirect_stdout(sys.stderr):
            result = main()
        print(json.dumps(result, allow_nan=False), flush=True)
    except Exception as error:
        print(json.dumps({'error': str(error)[:500]}), flush=True)
        sys.exit(1)
