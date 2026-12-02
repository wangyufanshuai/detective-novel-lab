import assert from "node:assert/strict";

// Exercise real verdict commands at the same clock time without leaving probes
// in the canonical playthrough, its action receipts or its pacing report.
export function checkRiverbendVerdicts(db, view, pack, submit, theory) {
  const rollback = new Error("rollback verdict probe");
  const probe = input => {
    let result;
    assert.throws(db.transaction(() => {
      result = submit({ kind: "case-submit", theory: input }).view.investigation;
      throw rollback;
    }), error => error === rollback);
    return result;
  };
  const wrongIds = view.investigation.suspects.map(person => person.id).filter(id => id !== theory.culpritId);
  for (const [field, expected] of [
    ["motiveEvidenceIds", "动机还缺一份能说明原因的物证。"],
    ["methodEvidenceIds", "手法还缺物证，现有的几件连不成整个过程。"]
  ]) {
    const incomplete = { ...theory, proof: { ...theory.proof, [field]: theory.proof[field].slice(1) } };
    const result = probe(incomplete);
    assert.equal(result.solved, false);
    assert.deepEqual(result.rejection?.lines, [expected], `${pack.key}: report only the incomplete column`);
    for (const culpritId of wrongIds) {
      const other = probe({ ...incomplete, culpritId });
      assert.deepEqual(other.rejection, result.rejection, `${pack.key}: public feedback differs by suspect`);
      assert.equal(other.message, result.message);
    }
    const extra = theory.evidenceIds.find(id => !theory.proof[field].includes(id));
    assert(extra, `${pack.key}: no already discovered extra clue for ${field}`);
    const multi = probe({ ...theory, proof: { ...theory.proof, [field]: [...theory.proof[field], extra] } });
    assert.equal(multi.solved, true, `${pack.key}: extra discovered evidence prevented filing`);
    assert.equal(multi.rejection, undefined);
  }
  const assigned = new Set([...theory.proof.motiveEvidenceIds, ...theory.proof.methodEvidenceIds]);
  const coverageIds = [...pack.decisive, ...pack.exclusions.flatMap(exclusion => exclusion.clues)]
    .map(n => `${pack.ids.clue}-${String(n).padStart(2, "0")}`);
  const unassigned = coverageIds.find(id => !assigned.has(id));
  const timeline = unassigned ?? coverageIds[0];
  const coverageLines = probe({ ...theory, evidenceIds: theory.evidenceIds.filter(id => id !== timeline) }).rejection?.lines;
  const coverageLine = "时间核对或排除其他人的依据还没列入提交材料。";
  assert(coverageLines?.includes(coverageLine), `${pack.key}: missing timeline/exclusion guidance`);
  if (unassigned) assert.deepEqual(coverageLines, [coverageLine]);
  for (const culpritId of wrongIds) {
    const wrong = probe({ ...theory, culpritId });
    assert.equal(wrong.solved, false);
    assert.equal(wrong.rejection, undefined);
    assert.match(wrong.message, /还不能归档/);
  }
  assert.throws(() => submit({ kind: "case-submit", theory: { ...theory,
    proof: { ...theory.proof, methodEvidenceIds: [...theory.proof.methodEvidenceIds, "unknown-clue"] }
  } }), error => error.status === 400);
}
