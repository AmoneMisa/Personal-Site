import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { currentCountryAnswers, matchPlace, rankCountries, rankStates, sanitizeUser } = await import('~/composables/useCountryQuizEngine');
const { countryFitQuestions } = await import('~/utils/quizzes/country/countryFit');
const { countryFactsFor } = await import('~/utils/quizzes/country/countryFacts');
const { countries, usStates } = await import('~/utils/quizzes/country/countries');
const { placeName, profileFor } = await import('~/utils/quizzes/country/countryTraits');
const { validAnswers } = await import('~/utils/quizzes/shared/vectorMatch');

const locale = (name) => JSON.parse(readFileSync(new URL(`../i18n/locales/${name}.json`, import.meta.url), 'utf8')).quizzes.countryFit;
const USER = sanitizeUser({ languages: { ru: 'fluent', en: 'fluent' }, budget: { monthlyUSD: 0 } });
const question = (number) => countryFitQuestions[number - 1];
const answer = (number, option) => ({ [question(number).id]: `q${number}_o${option}` });
const position = (list, code) => list.findIndex((place) => place.key === `countries.${code}`);

/** Seeded, so that a failure repeats. */
function randomAnswers(questions, seed) {
  let state = seed * 7919 + 1;
  return Object.fromEntries(questions.map((item) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return [item.id, item.options[Math.floor((state / 2147483648) * item.options.length)].id];
  }));
}

test('each question scores what its own text asks about', () => {
  const en = locale('en');
  // Title fragment -> what the first option of that question must ask for.
  const expected = [
    [/climate/i, 'warmWinter'], [/heat/i, null], [/safety/i, 'safe'], [/cost/i, 'cheap'], [/size/i, 'large'],
    [/water/i, 'water'], [/mountain/i, 'nature'], [/transport/i, 'transit'], [/cities/i, 'megacity'], [/rules/i, 'orderly'],
    [/support/i, 'support'], [/international/i, 'international'], [/tax/i, 'lowTax'], [/income/i, 'career'],
    [/freedom/i, 'open'], [/cultur/i, null], [/travel/i, 'travel'], [/health/i, 'health'], [/russian/i, 'russian'],
    [/english/i, 'english'], [/surround/i, 'water'], [/disaster/i, 'calmGround'],
  ];
  assert.equal(countryFitQuestions.length, expected.length);
  expected.forEach(([title, trait], index) => {
    assert.match(en[`q${index + 1}`].title, title);
    assert.deepEqual(Object.keys(countryFitQuestions[index].options[0].wants), trait ? [trait] : []);
  });
});

test('one answer puts fitting countries above unfitting ones', () => {
  const pairs = [
    [1, 1, 'thailand', 'finland'], [1, 3, 'finland', 'thailand'], [2, 3, 'norway', 'thailand'], [3, 1, 'iceland', 'venezuela'],
    [4, 1, 'india', 'switzerland'], [4, 3, 'switzerland', 'ethiopia'], [5, 1, 'canada', 'malta'], [5, 3, 'malta', 'canada'],
    [6, 1, 'iceland', 'nepal'], [7, 1, 'austria', 'qatar'], [8, 1, 'singapore', 'yemen'], [9, 1, 'japan', 'andorra'],
    [10, 1, 'denmark', 'libya'], [11, 1, 'finland', 'ethiopia'], [13, 1, 'uae', 'france'], [14, 1, 'luxembourg', 'yemen'],
    [15, 1, 'norway', 'myanmar'], [17, 1, 'austria', 'new_zealand'], [18, 1, 'germany', 'yemen'], [19, 1, 'kazakhstan', 'peru'],
    [20, 1, 'ireland', 'japan'], [22, 1, 'poland', 'japan'],
  ];
  for (const [number, option, better, worse] of pairs) {
    const list = rankCountries(answer(number, option), USER);
    assert.ok(position(list, better) < position(list, worse), `q${number}_o${option}: ${better} should be above ${worse}`);
  }
});

test('different answers lead to different countries', () => {
  const shown = new Map();
  const runs = 150;
  for (let seed = 1; seed <= runs; seed++) {
    for (const place of rankCountries(randomAnswers(countryFitQuestions, seed), USER).slice(0, 3)) {
      shown.set(place.key, (shown.get(place.key) ?? 0) + 1);
    }
  }
  assert.ok(shown.size >= 30, `only ${shown.size} countries ever reach the top three`);
  assert.ok(Math.max(...shown.values()) < runs / 2, 'one country is in the top three of most people');
});

test('"does not matter" changes nothing', () => {
  const scores = (answers) => rankCountries(answers, USER).map((place) => [place.key, place.match100]);
  assert.deepEqual(scores({ ...answer(1, 1), ...answer(22, 3) }), scores(answer(1, 1)));
  assert.equal(rankCountries(answer(22, 3), USER)[0].match100, null);
});

test('every country and state has its own published data', () => {
  assert.equal(countries.length, 140);
  assert.equal(usStates.length, 51);
  for (const place of countries) {
    const traits = Object.values(profileFor(place.key).traits).filter((value) => value !== undefined);
    assert.ok(traits.length >= 15, `${place.key} has only ${traits.length} known traits`);
    assert.ok(traits.every((value) => value >= 0 && value <= 1), place.key);
    assert.ok(countryFactsFor(place.key), `${place.key} has no facts`);
  }
  const rated = countries.filter((place) => profileFor(place.key).live100 !== null);
  assert.ok(rated.length >= 135);
  assert.ok(new Set(rated.map((place) => profileFor(place.key).live100)).size > 40, 'ratings are not all alike');
  for (const place of usStates) {
    assert.equal(Object.keys(profileFor(place.key).indices).length, 12, place.key);
    assert.notEqual(profileFor(place.key).live100, null, place.key);
  }
});

test('the living-conditions rating does not depend on the answers', () => {
  const [one, other] = [answer(1, 1), answer(19, 1)].map((answers) => rankCountries(answers, USER).find((place) => place.key === 'countries.japan'));
  assert.equal(one.live100, other.live100);
  assert.notEqual(one.match100, other.match100);
});

test('US states are ranked on their own and stay out of the country list', () => {
  assert.equal(rankCountries(answer(1, 1), USER).length, 140);
  const states = rankStates(answer(1, 1), USER).map((place) => place.key);
  assert.equal(states.length, 51);
  assert.ok(states.indexOf('countries.usa.fl') < states.indexOf('countries.usa.ak'));
});

test('a state has its own coast, volcanoes and earthquakes', () => {
  const facts = (code) => countryFactsFor(`countries.usa.${code}`);
  assert.deepEqual([facts('wv').coastline, facts('wv').volcanic, facts('wv').seismicRisk], [false, false, 'low']);
  assert.deepEqual([facts('ca').coastline, facts('ca').seismicRisk, facts('hi').island], [true, 'high', true]);
  assert.equal(facts('wv').mainReligion, countryFactsFor('countries.usa').mainReligion);
  const prices = usStates.filter((state) => state.prices).map((state) => JSON.stringify(state.prices));
  assert.equal(new Set(prices).size, prices.length, 'two states share one price list');
});

test('budget filters, and an empty budget filters nothing', () => {
  const withBudget = (monthlyUSD) => rankCountries(answer(1, 1), sanitizeUser({ budget: { monthlyUSD } }));
  const affordable = withBudget(900);
  assert.ok(affordable.length > 0 && affordable.length < 140);
  assert.ok(affordable.every((place) => place.estimatedMonthlyUSD <= 900));
  assert.equal(withBudget('').length, 140);
});

test('a damaged saved profile or link falls back to usable values', () => {
  const damaged = [null, 'text', 5, [], {}, { job: null, languages: 'x', family: { status: '?', kidsCount: -3 }, budget: { monthlyUSD: 'abc' } }];
  for (const value of damaged) {
    const user = sanitizeUser(value);
    assert.ok(Number.isFinite(matchPlace(countries[0], answer(1, 1), user).estimatedMonthlyUSD));
    assert.ok(user.family.kidsCount >= 0);
  }
});

test('answers saved under the former question ids are kept, unknown ones dropped', () => {
  const former = { q1_ru_usage: 'q1_o2', q22_disaster_risk: 'q22_o1', q99_gone: 'q99_o1', q3_x: 'q3_o9' };
  assert.deepEqual(validAnswers(currentCountryAnswers(former), countryFitQuestions), { ...answer(1, 2), ...answer(22, 1) });
});

test('places are named in the language of the page', () => {
  const name = (key, language) => placeName([...countries, ...usStates].find((place) => place.key === key), language);
  assert.equal(name('countries.kyrgyzstan', 'ru'), 'Кыргызстан');
  assert.equal(name('countries.usa.tx', 'ru'), 'Техас');
  assert.equal(name('countries.usa.tx', 'en'), 'Texas');
  for (const place of [...countries, ...usStates]) assert.match(placeName(place, 'ru'), /[А-Яа-яЁё]/, place.key);
});
