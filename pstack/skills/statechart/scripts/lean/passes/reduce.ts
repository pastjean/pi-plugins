import { edgeKey, type Lemma, type LemmaGraph, type Through, type Trust } from "../ir.ts";

function reachableFrom(graph: LemmaGraph, kind: Through) {
  const memo = new Map<string, Set<string>>();
  return (start: string): Set<string> => {
    const cached = memo.get(start);
    if (cached) return cached;
    const seen = new Set<string>();
    const stack = [start];
    while (stack.length) {
      for (const edge of graph.lemmas.get(stack.pop()!)?.to ?? []) {
        if (edge.through !== kind || seen.has(edge.name)) continue;
        seen.add(edge.name);
        stack.push(edge.name);
      }
    }
    memo.set(start, seen);
    return seen;
  };
}

export function reduceLemmas(input: { graph: LemmaGraph; trust: Trust }): LemmaGraph {
  const { graph, trust } = input;
  const protectedEdges = new Set<string>();
  for (const entry of trust.paths) {
    for (let i = 0; i + 1 < entry.path.length; i++) {
      protectedEdges.add(edgeKey({ from: entry.path[i], to: entry.path[i + 1] }));
    }
  }

  const reachProof = reachableFrom(graph, "proof");
  const reachDef = reachableFrom(graph, "definition");

  const lemmas = new Map<string, Lemma>();
  let reducedEdges = graph.reducedEdges;

  for (const [name, lemma] of graph.lemmas) {
    const kept: { name: string; through: Through }[] = [];
    for (const edge of lemma.to) {
      if (protectedEdges.has(edgeKey({ from: name, to: edge.name }))) {
        kept.push(edge);
        continue;
      }
      const reach = edge.through === "proof" ? reachProof : reachDef;
      const redundant = lemma.to.some(
        (other) =>
          other.through === edge.through &&
          other.name !== edge.name &&
          reach(other.name).has(edge.name),
      );
      if (redundant) reducedEdges++;
      else kept.push(edge);
    }
    lemmas.set(name, { ...lemma, to: kept });
  }

  return { target: graph.target, lemmas, reducedEdges };
}
