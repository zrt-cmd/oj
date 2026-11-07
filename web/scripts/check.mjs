import assert from "node:assert/strict";
import fs from "node:fs";
import React from "react";
import { localizedRenderer } from "./render-locale.mjs";
import { createServer } from "vite";

const server = await createServer({
  cacheDir: `node_modules/.vite-check-${process.pid}`,
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
});
try {
  const renderToString = await localizedRenderer(server, "zh");
  const { default: Lab } = await server.ssrLoadModule("/src/Lab.tsx");
  const { ArtifactCharts } = await server.ssrLoadModule("/src/Visuals.tsx");
  const { isPassed, status } = await server.ssrLoadModule("/src/types.ts");
  const { parseReport, parseSaved, decodeProblemHash } =
    await server.ssrLoadModule("/src/reports.ts");
  const { decodeViz } = await server.ssrLoadModule("/src/vizData.ts");
  const { highlight } = await server.ssrLoadModule("/src/highlight.ts");
  const { dpoObjective, tokenGradient, difficultyAdvantage, scheduleData } =
    await server.ssrLoadModule("/src/concepts.ts");
  for (const smoothing of [0, 0.1, 0.5]) {
    for (const margin of [-10000, -2, 0, 2, 10000]) {
      const result = dpoObjective(margin, 0.7, smoothing);
      assert(Number.isFinite(result.loss) && Number.isFinite(result.gradient));
      const step = 1e-3;
      const numerical =
        (dpoObjective(margin + step, 0.7, smoothing).loss -
          dpoObjective(margin - step, 0.7, smoothing).loss) /
        (2 * step);
      assert(
        Math.abs(numerical - result.gradient) < 1e-6,
        "DPO gradient must match loss derivative",
      );
    }
  }
  assert(
    dpoObjective(10000, 1, 0.1).gradient > 0,
    "Smoothing pulls extreme positive margins back",
  );
  const lengths = [3, 6, 12, 24];
  assert.equal(tokenGradient("GRPO", 1, 3, lengths), -1 / 12);
  assert.equal(tokenGradient("GRPO", 1, 24, lengths), -1 / 96);
  for (const length of lengths) {
    assert.equal(tokenGradient("DAPO", 1, length, lengths), -1 / 45);
    assert.equal(tokenGradient("Dr. GRPO", 1, length, lengths), -1 / 96);
  }
  assert.equal(difficultyAdvantage(0.5, false).grpo, 1);
  assert.equal(difficultyAdvantage(0.5, true).grpo, Math.sqrt(7 / 8));
  assert.equal(difficultyAdvantage(0.25).dr, 0.75);
  for (const count of [50, 200, 1000])
    for (const kind of ["linear", "cosine"])
      for (const offset of [0, 0.008, 0.05]) {
        const schedule = scheduleData(kind, count, offset);
        assert.equal(schedule.betas.length, count);
        let cumulative = 1;
        schedule.betas.forEach((beta, index) => {
          assert(beta > 0 && beta < 1);
          cumulative *= 1 - beta;
          assert.equal(schedule.bars[index], cumulative);
        });
        assert(schedule.bars.every(Number.isFinite));
      }
  const catalog = JSON.parse(fs.readFileSync("public/data/catalog.json", "utf8"));
  const { paperCollections, papersInCollection, collectionIdFromRoute } = await server.ssrLoadModule("/src/paperCollections.ts");
  assert.equal(collectionIdFromRoute("collections/llm-basics"), "llm-basics");
  assert.equal(collectionIdFromRoute("lists/llm-basics"), "llm-basics", "Keep shared legacy URLs usable");
  assert.equal(collectionIdFromRoute("papers/transformer"), undefined);
  assert.equal(collectionIdFromRoute("54"), undefined);
  const catalogPaperIds = new Set(catalog.papers.map((paper) => paper.id));
  assert.equal(new Set(paperCollections.map((list) => list.id)).size, paperCollections.length,
    "Collections need unique route IDs");
  for (const list of paperCollections) {
    assert(list.name && list.name_en && list.description && list.description_en && list.paperIds.length,
      `${list.id}: collections need bilingual names and papers`);
    assert.equal(new Set(list.paperIds).size, list.paperIds.length,
      `${list.id}: a paper must not be counted twice within one collection`);
    for (const id of list.paperIds)
      assert(catalogPaperIds.has(id), `${list.id}: unknown catalog paper ${id}`);
    const selected = papersInCollection([...catalog.papers].reverse(), list);
    assert.deepEqual(selected.map((paper) => paper.id), list.paperIds,
      `${list.id}: curated order must survive a different catalog order`);
  }
  assert.equal(papersInCollection(catalog.papers), catalog.papers,
    "All papers must preserve the catalog and include papers outside curated collections");
  const diffusionList = paperCollections.find((list) => list.id === "diffusion");
  const visualList = paperCollections.find((list) => list.id === "visual-generation");
  assert(visualList.paperIds.includes("var") && !diffusionList.paperIds.includes("var"),
    "VAR belongs to visual generation rather than the diffusion collection");
  assert(!diffusionList.paperIds.includes("drifting"),
    "Drifting Models should not be mislabeled as diffusion");
  const { PaperLibrary, matchingPaperModules } = await server.ssrLoadModule("/src/PaperViews.tsx");
  const { default: CollectionDetail, collectionModuleGroups } = await server.ssrLoadModule("/src/CollectionDetail.tsx");
  const transformer = catalog.papers.find((paper) => paper.id === "transformer");
  const matchingIds = (query, difficulty = "all") =>
    matchingPaperModules(transformer, catalog.problems, query, difficulty).map((problem) => problem.id);
  for (const query of ["正弦位置编码", "Sinusoidal Positional Encoding", "  SINUSOIDAL POSITIONAL ENCODING  "]) {
    assert.deepEqual(matchingIds(query), ["architecture/positional_encoding"],
      "A module-only search must not put unrelated siblings into the random pool");
    assert.deepEqual(matchingIds(query, "E"), ["architecture/positional_encoding"]);
    assert.deepEqual(matchingIds(query, "M"), [],
      "Search and difficulty must match the same module, not separate siblings");
  }
  for (const query of ["Transformer", "Attention Is All You Need", " "])
    assert.deepEqual(matchingIds(query), transformer.module_ids,
      "Matching the paper itself should retain all its modules");
  assert.deepEqual(matchingIds("Transformer", "M"), ["architecture/multihead_attention"],
    "A paper-level search must still honor the selected module difficulty");
  assert.deepEqual(matchingIds("absent module query"), []);
  const cachedStarter = catalog.problems.find((problem) => problem.id === "architecture/positional_encoding");
  assert.equal(status(cachedStarter, { code: cachedStarter.starter }), "todo",
    "A pristine cached starter must agree with random eligibility and the Not started filter");
  assert.equal(status(cachedStarter, { code: `${cachedStarter.starter}\n# Working draft` }), "started");
  assert.equal(status(cachedStarter, { code: "" }), "started", "An emptied editor is still an edited draft");
  assert.equal(status(cachedStarter, {
    code: cachedStarter.starter,
    report: { problem: cachedStarter.id, summary: { T0: [0, 1] }, tests: [{ id: "failed", layer: "T0", passed: false }] },
  }), "started", "Resetting a failed attempt to its starter does not make it untouched");
  console.log("PASS bilingual module searches, paper searches, difficulty conjunction, and pristine-starter status");
  const rowIds = (html) => [...html.matchAll(/href="\/?#\/papers\/([^"]+)"/g)].map((match) => match[1]);
  const headingText = (html) => html.match(/<header\b[^>]*>([\s\S]*?)<\/header>/)[1]
    .replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  const acceptedFixture = (module) => ({
    acceptedReport: {
      problem: module.id,
      summary: Object.fromEntries(Object.entries(module.tests).map(([layer, count]) => [layer, [count, count]])),
      tests: Object.entries(module.tests).flatMap(([layer, count]) =>
        Array.from({length: count}, (_, index) => ({id: `${layer}-${index}`, layer, passed: true}))),
    },
  });
  const libraryProps = {
    papers: catalog.papers, problems: catalog.problems, categories: catalog.categories, onGuide: () => {},
  };
  const unfiltered = {query: "", difficulty: "all", state: "all"};
  for (const list of paperCollections) {
    const members = catalog.papers.filter((paper) => list.paperIds.includes(paper.id));
    const moduleIds = new Set(members.flatMap((paper) => paper.module_ids));
    const inside = catalog.problems.find((module) => moduleIds.has(module.id));
    const outside = catalog.problems.find((module) => !moduleIds.has(module.id));
    const saved = {[inside.id]: acceptedFixture(inside), [outside.id]: acceptedFixture(outside)};
    const props = {...libraryProps, saved, collectionId: list.id, progressReady: true};
    const html = renderToString(React.createElement(CollectionDetail, props));
    assert(html.includes('class="home collection-detail"') && !html.includes('class="collection-rail"'),
      `${list.id}: collection links must open a distinct detail page without the homepage carousel`);
    assert(html.includes(`从筛选后的 ${moduleIds.size - 1} 道未开始的题目中随机选择`),
      `${list.id}: random candidates must exclude accepted modules and stay inside the collection`);
    const completed = Object.fromEntries(catalog.problems.filter((module) => moduleIds.has(module.id))
      .map((module) => [module.id, acceptedFixture(module)]));
    const completedHtml = renderToString(React.createElement(CollectionDetail, {...props, saved: completed}));
    assert(/class="random-problem"[^>]*disabled/.test(completedHtml),
      `${list.id}: a completed collection must not draw an outside module`);
    assert.deepEqual(rowIds(html), list.paperIds, `${list.id}: paper groups must use curated order`);
    const groups = collectionModuleGroups([...catalog.papers].reverse(), [...catalog.problems].reverse(), list, unfiltered, saved, true);
    assert.deepEqual(groups.map(({paper}) => paper.id), list.paperIds);
    for (const group of groups) assert.deepEqual(group.modules.map((module) => module.id), group.paper.module_ids);
    const moduleLinks = [...html.matchAll(/class="collection-module-row" href="\/#\/(\d+)"/g)].map((match) => Number(match[1]));
    assert.deepEqual(moduleLinks, groups.flatMap(({modules}) => modules.map((module) => module.number)),
      "Every module row must link directly to its numeric problem URL");
    assert(html.includes(`aria-valuemax="${moduleIds.size}" aria-valuenow="1"`),
      `${list.id}: an accepted module outside the collection must not change progress`);
    const solvedGroups = collectionModuleGroups(catalog.papers, catalog.problems, list, {...unfiltered, state: "done"}, saved, true);
    assert.deepEqual(solvedGroups.flatMap(({modules}) => modules.map((module) => module.id)), [inside.id]);
    const pending = renderToString(React.createElement(CollectionDetail, {...props, progressReady: false}));
    assert(!pending.includes('aria-valuenow='), "Pending local progress must not appear as zero or stale solved progress");
    assert(/class="random-problem"[^>]*disabled/.test(pending));
    assert(/class="button collection-start" disabled/.test(pending));
    const allHtml = renderToString(React.createElement(PaperLibrary, {...libraryProps, saved}));
    assert.deepEqual(rowIds(allHtml), catalog.papers.map((paper) => paper.id),
      "The homepage must preserve the full shuffled catalog order");
    assert(headingText(allHtml).includes(`已通过模块 2 / ${catalog.problems.length}`));
  }
  const basicCollection = paperCollections.find((collection) => collection.id === "llm-basics");
  const groupIds = (query, difficulty = "all") => collectionModuleGroups(catalog.papers, catalog.problems,
    basicCollection, {...unfiltered, query, difficulty}, {}, true).flatMap(({modules}) => modules.map((module) => module.id));
  for (const query of ["正弦位置编码", "Sinusoidal Positional Encoding", String(cachedStarter.number)])
    assert.deepEqual(groupIds(query), [cachedStarter.id], "Collection search must support both languages and numeric problem IDs");
  assert.deepEqual(groupIds("Sinusoidal Positional Encoding", "M"), [], "Search and difficulty must match the same module");
  assert.deepEqual(groupIds("Attention Is All You Need"), transformer.module_ids, "An exact paper-title search includes its modules");
  const unknownListHtml = renderToString(React.createElement(CollectionDetail, {
    ...libraryProps, saved: {}, progressReady: true, collectionId: "not-a-maintained-list",
  }));
  assert(unknownListHtml.includes("未找到这个合集") && rowIds(unknownListHtml).length === 0,
    "An unknown collection must show an explicit not-found page instead of unrelated papers");
  const loadingHtml = renderToString(React.createElement(PaperLibrary,
    {...libraryProps, saved: {}, progressReady: false}));
  assert(/class="random-problem"[^>]*disabled/.test(loadingHtml), "Wait for local progress before drawing");
  const readyHtml = renderToString(React.createElement(PaperLibrary, {...libraryProps, saved: {}}));
  assert(!/class="random-problem"[^>]*disabled/.test(readyHtml), "Untouched modules should enable random selection");
  assert.equal([...readyHtml.matchAll(/class="collection-card /g)].length, paperCollections.length);
  assert(!readyHtml.includes("Study lists") && !readyHtml.includes("library-sidebar"));
  console.log("PASS standalone collection pages, curated groups, module links, filters, not-found routes, random availability and scoped progress");
  const maintained = catalog.problems;
  for (const problem of maintained) {
    const file = problem.id.replaceAll("/", "-") + ".json";
    assert(fs.existsSync(`public/data/${file}`), `${file}: run paperleet vizdata all`);
    const data = JSON.parse(fs.readFileSync(`public/data/${file}`, "utf8"));
    const html = renderToString(React.createElement(Lab, {problem: {...problem, vizData: data}}));
    assert(!html.includes("NaN"), `${file} renders invalid numeric values`);
    assert(html.includes(data.kind === "toy_experiment" ? "参考实验" : "INTERACTIVE LAB"), `${file} has no visualization`);
    if (data.kind === "toy_experiment") {
      assert(html.includes("我的运行结果"), `${file} must distinguish submitted code from reference data`);
      assert(data.provenance, `${file} must explain toy provenance`);
      for (const chart of data.charts || []) {
        const heading = renderToString(React.createElement("h4", null, String(chart.title || "")));
        assert(html.includes(heading), `${file}: named chart ${chart.title} did not render`);
      }
    }
    console.log(`PASS ${file}`);
  }
  const packed = Buffer.alloc(8);
  [1000, -2000, 32767, -32768].forEach((value, i) =>
    packed.writeInt16LE(value, i * 2),
  );
  assert.deepEqual(
    decodeViz({
      encoding: "i16-base64",
      shape: [1, 2, 2],
      scale: 1000,
      data: packed.toString("base64"),
    }),
    [
      [
        [1, -2],
        [32.767, -32.768],
      ],
    ],
  );

  const report = {
    problem: "example",
    summary: { T0: [1, 1], T1: [1, 1], T2: [1, 1], T3: [0, 0] },
    tests: [
      {
        id: "test_contract",
        nodeid: "tests.py::test_contract",
        layer: "T0",
        passed: true,
      },
      {
        id: "test_reference",
        nodeid: "tests.py::test_reference",
        layer: "T1",
        passed: true,
      },
      {
        id: "test_property",
        nodeid: "tests.py::test_property",
        layer: "T2",
        passed: true,
      },
    ],
  };
  const problem = { id: "example", tests: { T0: 1, T1: 1, T2: 1, T3: 0 } };
  assert(isPassed(problem, report));
  assert(!isPassed(problem, { ...report, error: "collection failed" }));
  assert(!isPassed(problem, { ...report, summary: { T0: [1, 1] } }));
  assert(!isPassed(problem, { ...report, mutation: {} }));
  assert(!isPassed(problem, { ...report, problem: "another-problem" }));
  assert(!isPassed(problem, { ...report, tests: report.tests.slice(0, 1) }));
  assert(
    !isPassed(problem, {
      ...report,
      summary: { ...report.summary, T2: [9, 9] },
    }),
  );
  const partial = {
    ...report,
    tests: report.tests.slice(0, 1),
    summary: { T0: [1, 1] },
  };
  assert.doesNotThrow(() => parseReport(partial));
  assert(!isPassed(problem, partial));
  const parameterized = {
    ...report,
    tests: [
      ...report.tests,
      {
        id: "test_property",
        nodeid: "tests.py::test_property[other]",
        layer: "T2",
        passed: true,
      },
    ],
    summary: { ...report.summary, T2: [2, 2] },
  };
  assert(isPassed(problem, parameterized));
  assert(
    isPassed(problem, {
      ...parameterized,
      tests: parameterized.tests.map(({ nodeid, ...test }) => test),
    }),
  );
  assert(
    !isPassed(problem, {
      ...parameterized,
      tests: [...report.tests, report.tests[2]],
    }),
  );
  const badRows = [
    { duration_s: "bad" },
    { duration_s: -1 },
    { duration_s: Infinity },
    { duration_s: NaN },
    { why: {} },
    { message: [] },
    { id: null },
    { layer: "T99" },
    { passed: 1 },
    { nodeid: {} },
    { artifacts: [] },
  ];
  for (const bad of badRows)
    assert.throws(() =>
      parseReport({
        ...report,
        tests: [{ ...report.tests[0], ...bad }, ...report.tests.slice(1)],
      }),
    );
  for (const bad of [
    { mutation: { x: null } },
    { mutation: { x: [4] } },
    { impl: {} },
    { created_at: [] },
    { error: {} },
    { summary: { ...report.summary, T0: [0.5, 1] } },
    { summary: { ...report.summary, T0: [2, 1] } },
    { summary: { ...report.summary, T0: [Infinity, Infinity] } },
    { summary: { ...report.summary, T9: [0, 0] } },
  ])
    assert.throws(() => parseReport({ ...report, ...bad }));
  assert.equal(parseReport(report).tests[0].duration_s, 0);
  assert.doesNotThrow(() =>
    parseReport({ ...report, mutation: { example: ["test_contract"] } }),
  );
  const recovered = parseSaved({
    example: { code: "print(1)", report },
    corrupt: {
      code: "draft survives",
      report: { ...report, problem: "corrupt", mutation: { x: null } },
    },
    mismatch: { report },
    nullEntry: null,
    arrayEntry: [],
    badCode: { code: [] },
  });
  assert.deepEqual(Object.keys(recovered).sort(), ["corrupt", "example"]);
  assert.equal(recovered.corrupt.code, "draft survives");
  assert.equal(recovered.corrupt.report, undefined);
  assert.equal(status(problem, {...recovered.example, report: undefined}), "done",
    "Legacy success should survive a reset of the latest report");
  const acceptedThenFailed = parseSaved({example: {acceptedReport: report, report: {
    ...report, error: "Later run failed",
  }}});
  assert.equal(status(problem, acceptedThenFailed.example), "done", "A later failed attempt must not erase completion");
  const wrongAcceptance = parseSaved({other: {acceptedReport: report}});
  assert.equal(wrongAcceptance.other, undefined, "Completion must belong to the same module");
  assert.equal(status(problem, {acceptedReport: partial}), "todo", "A passing subset does not complete a module");
  const { paperProgress } = await server.ssrLoadModule("/src/PaperViews.tsx");
  const paper = {module_ids: ["example", "optional"]};
  const practice = {problems: [{...problem, module: {optional: false}},
    {...problem, id: "optional", module: {optional: true}}], saved: acceptedThenFailed};
  assert.deepEqual(paperProgress(paper, practice), {completed: 1, total: 1, state: "done"},
    "Optional extensions must not invalidate a paper's completed core modules");
  for (const invalid of [null, [], 4, "bad"])
    assert.deepEqual(parseSaved(invalid), {});
  assert.equal(decodeProblemHash("#/%E0%A4%A"), "");
  assert.equal(decodeProblemHash("#/%"), "");
  assert.equal(decodeProblemHash("#/rl%2Fgae"), "rl/gae");

  const output = renderToString(
    React.createElement(ArtifactCharts, {
      data: {
        samples: [[1, 2]],
        reference_samples: [[2, 3]],
        mmd: 0.03,
        threshold: 0.05,
        loss_curve: [
          [0, 5],
          [1, 4],
        ],
        training: [
          { step: 0, reward: 0 },
          { step: 1, reward: 1 },
        ],
      },
    }),
  );
  assert(output.includes("你的实现与参考对照"));
  assert(output.includes("60.0"));
  for (const data of [
    { curve: [{ step: 0, loss: 1 }, null] },
    {
      curve: [
        { step: 0, loss: 1 },
        { step: 1, loss: "bad" },
      ],
    },
    {
      curve: [
        { step: 0, loss: 1 },
        { step: 1, loss: Infinity },
      ],
    },
    { curve: [{}, {}] },
    { samples: [[1, 2], null] },
    { curve: [0, Infinity] },
    { mmd: Infinity, threshold: Infinity },
    { value: undefined },
  ]) {
    const fallback = renderToString(
      React.createElement(ArtifactCharts, { data }),
    );
    assert(!fallback.includes("NaN"));
    assert(
      fallback.includes("<pre>"),
      "Malformed artifact should remain readable as JSON",
    );
  }
  for (const lang of ["python", "bash", "json", "yaml", "latex", "text"]) {
    const highlighted = await highlight("x = 1", lang);
    assert(highlighted.includes("<pre"));
    assert(highlighted.includes("--shiki-light:"));
    assert(highlighted.includes("--shiki-dark:"));
    assert(highlighted.includes("--shiki-light-bg:"));
    assert(highlighted.includes("--shiki-dark-bg:"));
  }
  console.log(
    "PASS packed trajectories, completion rules, report overlay, MMD threshold, syntax highlighting",
  );
} finally {
  await server.close();
}
