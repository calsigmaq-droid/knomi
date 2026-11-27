# Map project structure

Read the existing graph revision and evidence index. Check the root README, package manifests, build entries and plugin registrations. Trace declared entry points to their implementations through imports, registration and data flow. Identify which parts of the host are visible in this repository.

Group components by responsibility. Record inputs, outputs, entry paths and source evidence. Distinguish containment from imports and package dependencies. Mark unverified relationships as open questions.

The host first builds a baseline graph from visible manifests and source files. Inspect it with read_project_graph, use workspace tools to verify evidence, then submit incremental changes against the current baseRevision with update_project_graph. Reuse existing IDs and preserve user notes and custom relationships. The host regenerates the component Markdown from the committed graph.

Report the main entry points, important relationships, coverage and changes. The graph is available in Project graph and the component notes in Project files.
