# PlanIt Engineering Instructions

## Working model

- Scale the process to the change. Fix isolated typos, labels, and obvious local style issues directly. For meaningful features, shared-code changes, non-local bug fixes, or refactors, use `$engineering-workflow` and follow: understand -> search -> design -> implement -> verify -> critically review -> improve if needed -> clean up -> finish.
- Search before creating. Determine the existing owner, similar implementations, consumers, tests, and platform variants before adding a component, hook, provider, service, utility, configuration module, or abstraction.
- Analyze the blast radius before changing shared code. Passing tests is necessary evidence, not proof that the design, placement, API, reuse, platform behavior, or maintainability is sound.
- Make the smallest coherent change. Do not refactor, rename, move, reformat, or modernize unrelated code.
- For substantial work, record `git status --short` before editing. Preserve every pre-existing change and review the final diff and status before finishing.

## Project map

PlanIt is an Expo/React Native application targeting Android, iOS, and React Native Web.

- `index.js` registers Expo and the Android widget task; `App.js` delegates to `src/Root.jsx`. Root providers, auth/guest routing, deep links, analytics, and navigation begin in `src/Root.jsx`, `src/layouts/`, and `src/navigation/`.
- Put cross-feature UI in `src/components/`, feature screens and local UI in `src/pages/`, shared hooks in `src/hooks/`, application state/providers in `src/context/`, side-effecting domain or external operations in `src/services/`, shared logic in `src/utils/`, integration/default configuration in `src/config/`, translations in `src/locales/`, and widgets in `src/widgets/`.
- `ScheduleProvider` is the center of schedule state/actions. Firebase initialization is in `src/config/firebase.js`; schedule persistence is in `src/config/firestore.js`; focused external behavior belongs in existing services. Do not add a parallel store, sync engine, Firebase client, or data-access layer.
- Inspect existing UI primitives before styling controls locally, especially `src/components/ui/AppSwitch.jsx`, `src/components/ui/SettingsKit/`, `BottomSheet.jsx`, `SettingsHeader.jsx`, `GradientBackground.jsx`, and `MorphingLoader.jsx`.
- Preserve `.native`, `.web`, and `.android` variants. Durable native configuration belongs in `app.config.js` and `plugins/`; `android/` and `ios/` are generated Expo prebuild output unless a task explicitly targets them.
- `content/legal/` is authoritative; generate `src/config/legalDocuments.generated.js` with the existing `legal:*` scripts. `functions/` is a separate Node 22 ESM Firebase Functions package.

## Skill routing

- Use `$engineering-workflow` for the design pass, impact analysis, verification, and post-implementation engineering audit on meaningful changes.
- Use `$architecture-guardian` when adding features/files, changing shared code, refactoring, or deciding between a local fix and a reusable source of truth.
- Use `$production-code-quality` whenever production source or project configuration is written or refactored.
- Use `$repository-hygiene` whenever repository files may change or verification may create artifacts.
- Use `$skill-management` for requests to add, install, import, create, update, or reorganize Codex skills.
- Use `$react-native-best-practices` for jank, slow startup, memory, bundle size, or animation performance work. Judge Android performance on a release build on a low-end device; debug and dev-client builds are several times slower and use far more memory.
- For architecture and relationship questions, query the existing Graphify graph first with `npm.cmd run graphify:query -- "<question>"`; use `path` or `explain` through `npm.cmd run graphify -- ...` when focused traversal helps. Confirm important conclusions in source.

## Non-negotiable quality and safety

- Match nearby naming, imports, component composition, state flow, error handling, theme access, localization, and platform patterns. Do not create a second architecture beside the current one.
- Prefer one authoritative implementation for one responsibility, but extract only when callers share the same concept and responsibility and a stable, smaller API provides a real maintenance benefit.
- Keep code direct and human-readable. Avoid tutorial comments, obvious JSDoc, speculative layers, generic utility dumping grounds, needless wrappers, broad error swallowing, duplicated fallback logic, debug logging, dead code, and unused imports or variables.
- Brand logos (Google, Apple, Telegram, WhatsApp, Instagram, Facebook, and others) come only from `src/components/ui/BrandIcons.jsx`, built from official or simple-icons paths. Never use icon-library recreations such as Phosphor `*Logo` icons, never recolor or tint a mark (Google "G" stays full-color; Apple is black or white only), and never use a brand logo as a generic icon. Without an official mark, use a neutral non-brand icon. Keep brand buttons in the app's border and radius style, and check the brand's guidelines before adding a mark.
- Never use the repository root as scratch space. Put disposable exports, screenshots, copied fixtures, and one-off scripts in the OS temp directory when possible, then remove task-created artifacts.
- Never use `git reset --hard`, `git clean -fd`, or broad restore operations. Do not delete untracked, ignored, generated, credential, native, release, dependency, or Graphify content without establishing its exact purpose and ownership.

## Plum and Blym artwork

- Before creating or editing any depiction of Plum (Плюм) or Blym (Блим, Містер Зірочка), including sketches, icons, illustrations and animations, review all drawing rules in [Плюм і Блим · Довідник](https://www.figma.com/design/NXpk4jTf5PvCHKg7Z1pDqa/Untitled?node-id=70-2793). Use the [Figma components](https://www.figma.com/design/NXpk4jTf5PvCHKg7Z1pDqa/Untitled?node-id=70-6402) as models. Frame 04 is historical. If Figma is unavailable, read the [offline guide](docs/characters/README.md) and inspect both reference sheets before drawing. The current Figma guide takes precedence.
- Before delivery, compare the rendered result with the references at its intended size. Check proportions, palette, facial details, pose, limb connections and layer order. For animation, also inspect extreme poses, contacts, transitions and the loop seam. Correct mismatches and report which references and frames you checked.

## UI copy and localization

- Every user-facing string lives in both `src/locales/en.js` and `src/locales/uk.js`; add, change, or remove it in both in the same change. Write each language natively; do not translate word for word.
- Write like a person, not an assistant. Say only what the user needs to act: what happened, or what to do next. Cut sentences that reassure ("You can change this later", "Your other schedules are always within reach"), restate what the UI already shows ("Changes are applied immediately"), explain internal reasons ("so its authorization can be revoked", "to protect your data"), or sell ("perfect", "smart", "Make it yours", exclamation-mark success titles).
- Prefer one short sentence. A hint adds a fact the user cannot see; otherwise leave it out. Errors say what failed, then one concrete next step ("Couldn't copy. Select and copy the link manually."). Confirmations ask a direct question ("Delete schedule «{name}»?"), not "Are you sure you want to…".
- Keep terms consistent. English: "class" (never "lesson" or "session" in UI), "slot", "schedule", "sign in", "account". Ukrainian: «заняття», «комірка», «розклад», «увійти», «акаунт», «сеанс». Upload is «завантажити в хмару»; download to the device is «зберегти на пристрій» — never use bare «завантажити» for both. Discarding edits is «Не зберігати», not «Відхилити». Reuse the existing colour and option names instead of inventing synonyms.
- Ukrainian style: no «Будь ласка» in errors or prompts; «Виберіть», not «Оберіть»; full official names («Політика конфіденційності», «Умови користування»); «» quotes and ’ apostrophes; current orthography (вебсайт, вебаналітика, з’єднання); neutral forms where gender would otherwise be guessed.
- Keep every `{placeholder}` identical across languages. Countable strings use plural objects: English `one`/`other`, Ukrainian `one`/`few`/`many`/`other`; never build "{count} weeks selected" style strings that break at 1.
- Legal, consent, privacy, and destructive-action texts may be shortened only without losing what is stated (what is deleted, what is shared, what requires consent).
- Tests assert some copy. When wording changes, update those assertions to the new text; never weaken them. Run `npm.cmd run locales:check` after any locale change.

## Verification

- Every release build ships hardened by default — this is a standing rule, not a per-build choice, and there is no plaintext build variant. Keep all of it intact: R8 full mode plus minify, resource shrinking, and the obfuscation ProGuard rules (`app.config.js` and `plugins/withAndroidPlayCompliance.js`), Hermes bytecode on native, Metro console stripping (`metro.config.js`), and no web source maps (`scripts/prepare-web.cjs`). `scripts/build-aab.ps1` aborts the AAB build when an R8 property is missing, and `tests/releaseHardening.test.cjs` (part of `npm test`) guards these invariants — run it after touching build config and never weaken it. Client code can be obfuscated but never truly encrypted; do not claim or promise otherwise.
- For PlanIt iOS Dev Client builds on Codemagic, follow [the iOS Dev runbook](docs/IOS_DEV_CODEMAGIC.md). Start with `npm run ios:dev`. Use the reviewed Dev branch and commit, keep local changes separate, and check for an existing build before starting one. `build:ios-dev` uses EAS.

- For local Android development and widget work, build and install a development client with `npm.cmd run build:dev -- -Install -DeviceSerial <serial>` and run Metro with `npm.cmd run dev-start`. Keep Fast Refresh available; do not replace the development client with a release, preview, or standalone APK unless the user explicitly requests that build type.
- Before installing an APK as a development build, verify the actual APK is debuggable and includes Expo Dev Launcher. A filename containing `Dev` is insufficient. JavaScript changes use Metro/Fast Refresh; native dependencies, widgets, and Expo plugin changes require rebuilding the dev APK. A standalone verification build must not become the delivered build for a development task.
- Use the narrowest relevant existing `test:*` script. Run `npm.cmd run legal:check` for legal generation changes and `npm.cmd --prefix functions run check` plus `npm.cmd --prefix functions test` for Functions changes. The root package has no repository-wide lint or typecheck script; do not claim otherwise.
- Verify beyond tests: inspect changed code in context, callers/imports, representative consumers, platform variants, state and failure paths, accessibility, localization, theme behavior, and the final diff as applicable.
- After source-code changes, update the AST graph with `npm.cmd run graphify:update-code`. Use the semantic update only when changed documents/images require it and a supported backend is available. Agent-instruction-only changes do not require a graph rebuild.
- Finish only after accounting for final `git status --short`, removing task-created temporary artifacts, and deciding whether the implementation should be kept or materially improved.
