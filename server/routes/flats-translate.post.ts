import { submitTranslation, translationLimiter } from '../utils/translationProxy'

const limiter = translationLimiter()

export default defineEventHandler((event) => submitTranslation(event, limiter, () => 'flat-description'))
