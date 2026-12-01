"""Run with the narration environment; GPU adapter contracts use controlled fakes."""
import importlib.util
import json
from pathlib import Path
import tempfile
import types
import unittest
from unittest.mock import patch, MagicMock
import numpy as np
import soundfile as sf

spec = importlib.util.spec_from_file_location('audio_runtime', Path(__file__).with_name('runtime.py'))
runtime = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runtime)

class AudioRuntimeTests(unittest.TestCase):
    def test_measures_normalizes_and_rejects_bad_outputs(self):
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / 'take.wav'
            signal = np.sin(np.arange(48000) / 48000 * 440 * 2 * np.pi) * .2
            result = runtime.finish(signal, 48000, 'sound_effect', 1, target)
            audio, rate = sf.read(target)
            self.assertEqual(rate, 48000)
            self.assertEqual(len(audio), 48000)
            self.assertEqual(result['clippedFraction'], 0)
            self.assertLess(result['peak'], .9)
            self.assertTrue(np.isfinite(result['lufs']))
            for samples in [np.zeros(48000), np.ones(48000), np.full(48000, np.nan)]:
                with self.assertRaises(RuntimeError):
                    runtime.finish(samples, 48000, 'sound_effect', 1, target)

    def test_moss_receives_exact_prompt_seed_and_full_quality_steps(self):
        tensor = MagicMock()
        tensor.__getitem__.return_value.detach.return_value.float.return_value.cpu.return_value.numpy.return_value = np.zeros((1, 96000))
        engine = MagicMock(return_value=tensor)
        pipeline = MagicMock()
        pipeline.from_pretrained.return_value = engine
        with patch.dict('sys.modules', {'torch': types.SimpleNamespace(bfloat16='bf16'), 'moss_soundeffect_v2': types.SimpleNamespace(MossSoundEffectPipeline=pipeline)}):
            audio, rate = runtime.effect({'duration': 2, 'seed': 19}, {'prompt': 'Soft click', 'negativePrompt': 'Music'}, {'model': '/local/moss'})
        self.assertEqual(audio.shape, (96000, 1))
        self.assertEqual(rate, 48000)
        engine.assert_called_once_with(prompt='Soft click', negative_prompt='Music', seconds=2, num_inference_steps=100, cfg_scale=4.0, seed=19)

    def test_ace_uses_instrumental_local_semantic_model_and_pinned_turbo_defaults(self):
        dit, lm = MagicMock(), MagicMock()
        dit.initialize_service.return_value = ('ready', True)
        lm.initialize.return_value = ('ready', True)
        generate = MagicMock(return_value=types.SimpleNamespace(success=True, audios=[{'path': 'test.wav'}]))
        modules = {
            'acestep': types.ModuleType('acestep'),
            'acestep.handler': types.SimpleNamespace(AceStepHandler=lambda: dit),
            'acestep.llm_inference': types.SimpleNamespace(LLMHandler=lambda: lm),
            'acestep.inference': types.SimpleNamespace(GenerationParams=lambda **x: x, GenerationConfig=lambda **x: x, generate_music=generate),
        }
        with patch.dict('sys.modules', modules), patch.object(sf, 'read', return_value=(np.zeros(100), 48000)):
            runtime.music({'duration': 20, 'seed': 7}, {'prompt': 'Warm acoustic', 'negativePrompt': 'Vocals'}, {'source': '/local/ace', 'model': '/local/models'}, Path('/scratch/take.wav'))
        params, settings = generate.call_args.args[2:]
        self.assertTrue(params['instrumental'])
        self.assertTrue(params['thinking'])
        self.assertEqual(params['inference_steps'], 8)
        self.assertEqual(settings['seeds'], [7])
        self.assertEqual(lm.initialize.call_args.kwargs['backend'], 'pt')
        self.assertEqual(lm.initialize.call_args.kwargs['lm_model_path'], 'acestep-5Hz-lm-0.6B')

if __name__ == '__main__':
    unittest.main()
