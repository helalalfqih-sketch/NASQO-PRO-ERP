# NASQO UI/UX development skills

This branch extends development tooling only. The existing React 19/Vite 8 presentation, Motion, native Flutter/Android, SQLite and typed Hybrid bridge remain unchanged. No production data, signing, application dependencies or release workflow changed.

## Included in Git
- Designlang extract-design (pinned source and MIT license).
- Playwright CLI skill, ten reference files and upstream Apache-2.0 license. The existing application Playwright dependency and tests are not changed.
- Seven GSAP skills including gsap-react, core, timeline, ScrollTrigger, plugins, performance and utils. They are development references, not new runtime libraries. Prefer the existing Motion implementation.
- Original NASQO React/WebView, Flutter-native and React Bits evaluation skills. React Bits is a component collection, not a preinstalled Agent Skill; no components are copied or imported.

## Optional full skill packs
Taste Skill, Impeccable, Transitions.dev and Transitions Polish are pinned in source-lock.json. The installer is carried forward from the verified Smart Content Creator baseline. It removes the known automatic Taste Stop hook, refuses unexpected hooks, symlinks and existing destinations, preserves upstream notices, and copies files without executing third-party scripts. The optional packs stay local and ignored to avoid redistributing restricted collections or third-party assets. Scope Taste and Transitions to web presentation, not native Flutter. Review source and licenses first.

In an isolated, authorized development checkout without credentials, private accounting backups or production data, use Node 22+:
```bash
node --check docs/ui-ux/install-optional.mjs
node docs/ui-ux/install-optional.mjs --list
node docs/ui-ux/install-optional.mjs --all --validate-only
# Only after reviewing each pinned pack:
node docs/ui-ux/install-optional.mjs --all --reviewed
```

## CLI and browser verification
The dedicated GitHub Actions workflow runs only on pushes to agent/ui-ux-skills affecting the tooling files. The copy-only job checks out only docs/ui-ux; the runtime job does not check out application or accounting source. It installs exact published CLI versions with npm lifecycle scripts disabled in a temporary directory, validates help commands and renders a synthetic Chromium page. A successful job proves temporary tooling installation, not a persistent local install or any application/financial regression. Do not claim native tests passed based on browser smoke tests. Local installation commands and any added tool need source/license review and a separate authorized development environment.

## Boundaries
Read all existing AGENTS.md and hybrid contracts. Preserve RTL/LTR, light/dark, keyboard and Back, offline and SQLite integrity, idempotency, accounting semantics and runtime locks. No new React Bits/GSAP runtime dependency, no production data, no automatic hooks, no signing, no deployment, no publication. Existing app QA remains independent. Use synthetic data only. See source-lock.json for pins and scope.
