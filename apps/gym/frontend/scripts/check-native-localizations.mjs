import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const frontend = join(dirname(fileURLToPath(import.meta.url)), '..')
const androidRoot = join(frontend, 'android/app/src/main/res')
const androidEnglish = {
  rest_countdown_channel_name: 'Rest countdown',
  rest_channel_name: 'Rest timer',
  rest_quiet_channel_name: 'Rest timer, without vibration',
  rest_channel_desc: 'Rest between sets, in the notification shade. The lock screen shows it only when notifications are allowed there.',
}
const androidKeys = Object.keys(androidEnglish)
// Translated where someone did it (Italian, #760), English elsewhere: allowed, not required.
const androidOptional = ['workout_channel_name', 'workout_channel_desc']
const errors = []
const fail = message => errors.push(message)

function readAndroidStrings(file, locale) {
  let xml
  try { xml = readFileSync(file, 'utf8') } catch {
    fail(`Missing ${locale} Android resource file: ${file}`)
    return
  }
  const entries = [...xml.matchAll(/<string\s+name="([^"]+)">(.*?)<\/string>/gs)]
  const names = entries.map(([, name]) => name)
  for (const key of androidKeys) {
    if (names.filter(name => name === key).length !== 1) fail(`${locale}: expected one Android ${key}`)
  }
  if (locale === 'Italian' && names.some(name => !androidKeys.includes(name) && !androidOptional.includes(name))) fail(`${locale}: unexpected Android string key`)
  if (entries.some(([, , value]) => !value.trim())) fail(`${locale}: empty Android string value`)
  return new Map(entries.map(([, key, value]) => [key, value]))
}

// Android's default values are the English fallback; only Italian has an override.
const englishAndroid = readAndroidStrings(join(androidRoot, 'values/strings.xml'), 'English fallback')
const italianAndroid = readAndroidStrings(join(androidRoot, 'values-it/strings.xml'), 'Italian')
for (const [key, value] of Object.entries(androidEnglish)) {
  if (englishAndroid?.get(key) !== value) fail(`${key}: English fallback changed`)
  if (italianAndroid?.get(key) === value) fail(`${key}: Italian must have localized copy`)
}
if (errors.length) {
  console.error(errors.map(error => `✗ ${error}`).join('\n'))
  process.exitCode = 1
} else {
  console.log('Android localization resources cover English fallback and Italian.')
}
