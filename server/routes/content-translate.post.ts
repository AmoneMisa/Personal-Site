import { submitTranslation, translationLimiter } from '../utils/translationProxy'

const limiter = translationLimiter()
const FEATURES = new Set(['vacancy-description', 'candidate-description'])

export default defineEventHandler((event) => submitTranslation(event, limiter, (feature) =>
  typeof feature === 'string' && FEATURES.has(feature) ? feature : ''))
