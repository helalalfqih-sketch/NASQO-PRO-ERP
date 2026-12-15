---
name: nasqo-react-bits-review
description: Evaluate a specific React Bits component as an optional visual reference for NASQO React/Vite presentation, with compatibility, licensing, accessibility and performance gates.
---
# React Bits evaluation (not an upstream skill)
Read the root AGENTS.md and nasqo-react-ui-quality first. Upstream reference: https://github.com/DavidHDev/react-bits/tree/c58b18c20c0ef0e22a22b01fec3ae2ff59f5d5e3 . Review LICENSE.md at that revision: commercial use as part of an application is permitted subject to its terms; redistribution of components as a library or bundle is restricted. Do not copy or redistribute the collection.
- Start from a specific approved presentation requirement. Prefer current shared components, Radix and existing Motion. Compare costs and benefits before introducing a component.
- Check React 19, Vite 8, target Android System WebView, touch, RTL, dark/light, keyboard, reduced motion and performance. Preserve existing layout and behavior. Avoid decorative effects that obscure invoices, accounts, balances, or navigation.
- If a component is separately approved, inspect its source, license, dependencies and bundle impact in an isolated checkout. No automatic component installers, no new runtime dependencies by default, no changes to native Flutter.
- Never modify financial semantics or bridge contracts. Test synthetic workflows and measure before/after; distinguish PASS, FAIL, and NOT TESTED. No production deployment.
