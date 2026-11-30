# Living office scene

The current office is a top-down pixel RPG scene, rendered by `OfficeGameCanvas` / `OfficeGameRenderer`. It uses original illustrated furniture and four-direction staff atlases, not a flattened background or independently playing GIFs. Desktop and mobile share the same organization world; portrait mode transposes the camera and keeps furniture and characters upright.

## Company identity and layout

Saved company/project `colorPalette` colors drive accents and rugs. A selected company color is the fallback. Standard setup blue/gray values without a palette are treated as unknown branding; those areas receive stable varied neutral finishes. Company logos appear beside studio signs. The surrounding Nucleas UI stays green.

Company and Management studios have three workstation columns; smaller client studios have two. Each actual assigned employee receives a desk and chair. Desks face four directions, and the chair, seated pose and exit route use that same orientation. The wall/header band and the activity strip are separate from desk rows, including larger Management teams. Layout version 5 rebuilds positions while preserving requested visits and shared games.

Names remain selectable. Close views display full names; overview labels stay compact. Staff have six illustrated base identities, stable outfit color variations and badges keyed to the employee ID. Eight walking phases move separate torso/leg layers; seated, typing, reading, drawing, coffee, watering, pool and gaming poses use cached frames. The procedural character renderer is a loading fallback.

## One inventory for behavior and rendering

`officeSceneObjects.ts` defines each studio fixture's stable ID, type, footprint, staff stand point, activity, facing and aisle route. Both the server allocator and the renderer consume this inventory. Adding decoration that people can use requires an inventory entry rather than a disconnected drawing.

- Company fixtures: research library, magazine nook, plants and window; a company-themed arcade, easel, print station, model workshop or achievement display.
- Workstations: assigned person, work status, desk/chair orientation and link to assigned work.
- Common fixtures: pool table, TV/console, sofa, meeting table, projector, coffee bar, water cooler, reception and plants.
- Walls, floor materials and rugs are architecture. Small accessories drawn inside a workstation belong to that interactive station.

Click a fixture to inspect it and invite an available employee. The employee inspector also lists their own studio's fixtures and shared spaces. Object visits use `object:<companyId>:<slot>` and the same authenticated shared-office endpoint as amenity visits. The allocator enforces company ownership, one person per studio fixture, shared amenity capacities and active-work priority. Conflicts leave persisted visits unchanged. Human employees remain at their Management desks; ambient simulation does not claim real human activity.

Waiting for review permits ambient movement; actually running work takes priority. Existing consultation pairs meet at a desk; groups of three or more use the meeting table. Activities do not alter jobs, approvals, budgets or automation schedules.

## Shared recreation

Pool uses deterministic ball collisions, cushions, pockets and cue-ball respotting. This is a shared practice table, not regulation eight-ball scoring. The server stores shot results and initial conditions; clients animate the same shot without per-frame database writes. Two staff can play between human sessions.

TV runs a shared six-pair memory game with persisted reveals and matches. Ambient staff can advance it while other staff play pool or use coffee/water/plants/reception. A human action reserves recreation for one minute. Ambient actions have a separate ten-second cadence and occur only during lazy shared-scene advancement. The projector displays counts from the visible real staff states; its interaction cycles the highlighted category.

Commands are authenticated, organization-scoped and revision-checked. Stale human game commands refresh instead of overwriting someone else's action. Object visits do not grant access to another company's data. The shared world is filtered only after staff locations and destinations have been allocated.

## Performance

- Two lossless WebP atlases: 1,405,340 bytes of furniture and 1,034,972 bytes of staff, requested once per mounted view and reused.
- Static architecture is cached at viewport size. Off-screen props and people are culled; character animation does not redraw floor textures.
- Maximum 384 rendered character frames (about 8.4 MiB of raw pixels) and 192 directional base sprites (about 4.2 MiB). Atlas decoding and the floor canvas use additional bounded memory.
- Canvas DPR is capped at 1.25 and three million output pixels. Walking runs at 20 fps, ambient actions at 12 fps, keyboard camera movement at 30 fps. A resting scene has no continuous frame loop.
- Hidden/off-screen views cancel animation work. Unmounting releases timers, observers, assets and caches. Reduced motion samples shared positions without continuous animation.
- There is no always-running game server, separate GIF decoder per person, model call or per-frame database traffic. Rigby remains available in the animation tools; this scene does not load its runtime.

An isolated local browser fixture with 22 staff measured approximately 1 ms median / 3 ms p95 renderer time. This is a local observation, not a guarantee for every device or organization size. Browser checks exercised canvas selection, invitations, hidden/off-screen suspension, desktop and portrait layouts.

## Art provenance

`public/office/pixel/studio-atlas.webp` and `staff-atlas.webp` were generated for Nucleas with the built-in image-generation tool and encoded losslessly. Original PNGs remain in the Codex generated-images directory. No art from the referenced Reddit project is bundled.

Furniture: 1536 × 1024, six columns and four rows of 256-pixel cells. The `ART` mapping in `officeSpriteAtlas.ts` is the ordering contract. Character sheet: six identities by four directions, rows south/east/north/west. Every cell has transparent gutters. Runtime bounds extraction occurs once at load; it does not run per frame. Older object files remain available for older clients and alternate views.

## Verification

Run `npx vitest run src/components/os/modules/office src/lib/office src/app/api/os/office/route.test.ts`, TypeScript and ESLint for changed files. Tests cover inventory bounds and routes, capacities, company isolation, active-work precedence, shared state, game actions, layout upgrades, transparent atlas cell completeness and transfer budget.

Management retains its existing administrator-only Add/Remove employee controls, invitation and seat-limit handling. Removal protects the owner/self, detaches the membership, preserves organization work, clears virtual-employee reviewer assignments and invalidates the shared roster. No new employee model is introduced.
