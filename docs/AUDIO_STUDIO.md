# Audio Studio

Tools opens **Audio Studio** as an independent program. Choose a company, create or reopen an audio project, and generate narration, instrumental music, or sound effects. **Generate audio** inside Video Studio provides the same controls alongside a video timeline. Ask and the Video Creator use the same `company_video` tool with `audioJson`; they do not get a separate provider setup.

## Direct editing and navigation

- The desktop taskbar Tools menu and the web Tools window share one catalog. Both list Video Studio (FilmCraft), Motion Graphics (EffectCraft), Audio Studio and Animation Studio (Rigby). They open in their own existing web/desktop module windows. No work assignment is required.
- Standalone Audio Studio imports browser-readable mono/stereo audio up to 50 MB and four minutes. Trim, gain, fades, waveform, playback and WAV download run locally without a generation engine. Saving creates a private edited copy through the existing verified storage path. The original is unchanged.
- Audio projects use the existing canonical creative project and Asset records with an additive `studio: audio` discriminator, not another storage or permission system. Old video records without that discriminator remain in Video Studio. Saved audio is available to reopen/download from Audio Studio and its canonical company Library asset.
- Generated takes use **Save this take** in standalone mode and **Use this audio in video** in a video project. Imported recordings use **Save edited audio**. Standalone saves do not manufacture generation provenance or publish anything.
- Review notifications return to the originating studio. Voice commands include "open Audio Studio for PlayBound," "open FilmCraft," and "open Motion Graphics." All retain company permissions and shared routing.

## Workflow

1. Choose narration, music, or sound effects. Describe the purpose, audience and sound. Narration can draft a script from approved company Voice and facts; edit the exact spoken words and pronunciation guide before generating.
2. The shared AI engine plans the direction, gives a focused brief to its writing specialist, and reviews the written result. Each stage is persisted and independently resumable. Model selection, provider failover, cost level, budget and usage accounting stay in `askEngine`. The configured route decides when to use free Rogly workers and paid reasoning.
3. A free local generator creates the waveform. Narration uses Kokoro 82M, music uses ACE-Step 1.5 plus its local 0.6B music-language model, and effects use MOSS SoundEffect 2.0. One or two seeded music/effect takes run sequentially. Narration uses stock voices, without cloning.
4. Signal checks reject silence, invalid samples, substantially clipped audio, excessive size and incorrect duration. Output is PCM16 WAV with bounded loudness adjustment and tiny edge fades. These are technical checks, **not proof of pronunciation, originality, musical quality, or absence of accidental vocals**. Written model review never claims to have heard the result.
5. The requester and assigned Video Creator reviewer receive the existing attention notification. User-configured digest preferences govern email. Listen to each take, compare, trim, adjust gain, add fades, preview and download. **Use this audio in video** saves an edited copy with provenance and imports it without replacing unsaved timeline edits. Discard removes the review request.
6. Video Creator can arrange accepted audio on separate timeline tracks. Music is kept below narration; generated music and effects are excluded from speech transcription and captions. Narration receives real timed speech analysis during video production. The finished video still requires full human playback and approval before publishing.

No audio-generation API fees. Existing planning/writing/review calls may use paid models under the organization's routing and budget. Compute, electricity and storage are not represented as zero-cost infrastructure.

## Install on the creative worker

This implementation shares the existing authenticated browser-worker transport. It does not introduce another API key. Deployment must include `services/ai-runtime/audioGeneration.ts`, `creativeSlot.ts`, `audio/runtime.py`, `src/lib/video/audioContract.ts`, and the updated browser worker, video worker, web routes and public render host.

Install Python 3.11, Git, uv, FFmpeg and an appropriate NVIDIA CUDA driver on the worker. Run from the repository root:

```powershell
python scripts/prepare-audio-runtime.py --engines narration music sound_effect
```

The installer creates separate environments because ACE-Step and MOSS require different PyTorch versions. Source commits, model revisions and Kokoro file checksums are recorded in `scripts/audio-engines.json`. ACE-Step honors its upstream lock; MOSS uses its pinned package dependency constraints. There is no paid or silent synthetic fallback.

For CPU narration alone:

```powershell
python scripts/prepare-audio-runtime.py --engines narration
```

`--root /path/to/audio-cache` can place models and environments on a larger worker volume. The installer still writes its machine-local path configuration to `.cache/audio-runtime/config.json` under the repository's working directory. That file and model weights are not committed. Worker startup must use that repository as its working directory. Restart after changing configuration, or wait for the 60-second capability cache to expire.

Nucleas preflight requires at least 8 GB GPU memory for music and 12 GB plus bfloat16 support for MOSS; 16 GB or more provides useful headroom. These are deployment gates, not a throughput guarantee. Narration uses two CPU inference threads. Do not install or load the large GPU engines on a small development laptop merely to run the web app.

Authenticated `GET /audio/health` checks installed engine imports, local model paths and GPU capability. It reports unavailable engines explicitly. This readiness check does not synthesize a quality sample. Before enabling music/effects in production, generate and listen to a short sample of each on the target GPU worker.

Sources and licensing:

- [Kokoro 82M model](https://huggingface.co/hexgrad/Kokoro-82M): Apache-2.0; [kokoro-onnx runtime](https://github.com/thewh1teagle/kokoro-onnx): MIT.
- [ACE-Step 1.5](https://github.com/ACE-Music/ACE-Step-1.5): MIT code and weights; [inference interface](https://github.com/ACE-Music/ACE-Step-1.5/blob/main/docs/en/INFERENCE.md).
- [MOSS SoundEffect 2.0](https://huggingface.co/OpenMOSS-Team/MOSS-SoundEffect-v2.0): Apache-2.0; [runtime](https://github.com/OpenMOSS/MOSS-TTS/tree/main/moss_soundeffect_v2).

## Resource and storage lifecycle

- Audio and video share one heavy creative slot. A local generation is a bounded subprocess, not a permanently loaded model server. The process exits after each take, releasing GPU memory. Model weights stay on disk for reuse.
- Audio runs have a 35-minute wall limit, 20-second heartbeat, scoped run tokens, bounded requests and up to two infrastructure attempts. Occupied workers requeue without consuming a retry. User cancellation revokes the token and terminates the child process tree before scratch cleanup.
- Temporary generation directories are removed in `finally`. A later run removes abandoned `take-*` directories older than two hours only inside the resolved audio scratch root. Cached model weights are separate and never subject to asset retention.
- WAVs use the existing private Rogly creative/video namespace. Signed staging uploads are size/hash verified and promoted using the existing storage bridge. Raw takes never enter the project media bin automatically.
- Queued/running/reviewable audio is pinned against retention. Accepted edited media is protected by normal project/source references. Unchosen takes, discarded audio and other unreferenced media become eligible under the existing 30-day media retention rule; pending uploads expire through existing cleanup. A ready result remains protected until used or discarded.
- Output metadata records kind, script, seed, model revision/license, metrics, human edit and reviewer. Text-model assignments, summaries, attempts and reported costs appear in the same model-path UI as other work.
- Hidden/minimized Audio Studio stops polling and playback; its audio context suspends. Closing releases the context and object URLs. Heavy generation continues only on the worker by explicit request.

## Verification

Vitest covers tenant/project isolation, run-token revocation, resumable routing, idempotent receipts, private upload checks, review-before-use, retention pins, shared worker slot, cancellation, output editing and notification resolution. Python adapter tests exercise pinned API parameters and actual WAV checks without pretending to run GPU models. Real Kokoro inference and browser waveform/edit/upload checks run locally. Music and effects require target GPU inference qualification; adapter tests alone do not establish their output quality.
