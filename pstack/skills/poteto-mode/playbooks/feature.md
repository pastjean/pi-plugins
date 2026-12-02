### Feature

**Own the design, implementation, and proof.**

1. Trace the affected subsystem.
2. `architect` for the shape.
3. Write the throughput checkpoint as four todo items. A dimension that genuinely does not apply (single file, no fan-out) keeps its item with `n/a: <reason>` rather than being dropped:
   - **Blocking first steps.** Gates run before fan-out.
   - **Independent workstreams.** Disjoint files, services, or layers parallelize. Shared writes serialize.
   - **Shared mutable state.** Default to splitting the target (the **separate-before-serializing-shared-state** principle skill). Serialize only for real invariants.
   - **Smallest safe decomposition.** If one worker is best, name why.
4. The lead names the smallest slice, writable paths, data shape and observable acceptance check before code changes. With authorization and a discovered `poteto-agent`, hand implementation to that worker. Supply the project cwd, starting ref, scope, check, and absolute paths to the router and `worker.md`. Ask for the changed paths, diff and test output. Without a runner or permission, implement inline and label it as such. If a separate implementer is required, report the block instead. When viable designs compete, compare them per **arena**, distinguishing local prototypes from independent candidates. Re-ground upstream-derived files against their source and verify every shared-primitive consumer.
5. The lead inspects the actual patch and reruns the agreed check on the resulting code, on the matching surface. Identify who wrote the patch and who ran verification. Worker output alone is not a pass; flag inconclusive or wrong-surface results.
6. Rebase into small, ordered commits. Stack follow-ups.
   Use the **sequence-verifiable-units** principle skill, building, verifying, and committing each small unit before the next.
7. If the design is contested, `interrogate` before shipping.
8. Run **Opening a PR**.

Keep coupled work together. Split only independent artifacts, and only delegate under the router’s authorization rule.

**Reply:** what you built, what you chose and why, the throughput checkpoint, open decisions. Tables for design alternatives.
