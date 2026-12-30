import test from 'node:test';
import assert from 'node:assert/strict';

const { matchProfessions } = await import('~/composables/useCareerQuizEngine');
const { professions } = await import('~/utils/quizzes/career/professions');

test('every profession has a resolvable title/description key and a non-empty vector', () => {
  for (const p of professions) {
    assert.ok(p.titleKey.startsWith('quizzes.careerFit.professions.'));
    assert.ok(p.descriptionKey.startsWith('quizzes.careerFit.professions.'));
    assert.ok(Object.keys(p.vector).length > 0, `${p.key} should have at least one axis`);
  }
});

test('with no answers, every profession still gets a neutral match score', () => {
  const results = matchProfessions({});
  assert.equal(results.length, professions.length);
  for (const r of results) {
    assert.equal(r.match100, 50);
  }
});

test('a strongly analytical/technical profile ranks Software Developer above Fitness Trainer', () => {
  const answers = {
    c1_energize: 'c1_o1', // numbers/data -> analytical
    c3_tech: 'c3_o1', // loves tech -> technical_it
    c9_logic: 'c9_o1', // logic problems -> analytical + technical_it
    c6_structure: 'c6_o3', // wants flexibility -> autonomy_flexibility
  };

  const results = matchProfessions(answers);
  const byKey = Object.fromEntries(results.map((r) => [r.profession.key, r.match100]));

  assert.ok(
    byKey['professions.developer'] > byKey['professions.fitnessTrainer'],
    `expected developer (${byKey['professions.developer']}) > fitness trainer (${byKey['professions.fitnessTrainer']})`,
  );
});

test('a strongly caring/social profile ranks Nurse above Electrician', () => {
  const answers = {
    c5_helping: 'c5_o1', // caring + social_helping
    c12_health: 'c12_o1', // caring_healthcare
    c1_energize: 'c1_o2', // people
  };

  const results = matchProfessions(answers);
  const byKey = Object.fromEntries(results.map((r) => [r.profession.key, r.match100]));

  assert.ok(
    byKey['professions.nurse'] > byKey['professions.electrician'],
    `expected nurse (${byKey['professions.nurse']}) > electrician (${byKey['professions.electrician']})`,
  );
});

test('random answers do not favour one profession and do not all score 100', async () => {
  const { careerFitQuestions } = await import('~/utils/quizzes/career/careerFit');
  const first = new Map();
  const runs = 2000;
  let perfect = 0;
  let state = 11;
  for (let run = 0; run < runs; run++) {
    const answers = Object.fromEntries(careerFitQuestions.map((question) => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return [question.id, question.options[Math.floor((state / 2147483648) * question.options.length)].id];
    }));
    const [best] = matchProfessions(answers);
    first.set(best.profession.key, (first.get(best.profession.key) ?? 0) + 1);
    if (best.match100 === 100) perfect++;
  }
  assert.equal(first.size, professions.length, 'every profession can come first');
  assert.ok(Math.max(...first.values()) / runs < 0.15);
  assert.ok(perfect / runs < 0.02);
});
