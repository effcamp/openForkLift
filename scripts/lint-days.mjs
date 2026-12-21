// Two Oxlint rules of our own (`.oxlintrc.json` jsPlugins). `no-24-hour-times`, at the end, keeps times of day AM/PM on
// the screen (issue #492). `no-hand-made-days`: no day arithmetic by hand. Calendar days,
// wall-clock times and what turns one into an instant go through src/packages/core/time.ts (CLAUDE.md,
// *Dates and times*, issue #92), because a day is not 24 hours when the clocks change and "today" is
// not the same day everywhere. docs/LINTING.md#dates-and-times says what to write instead.

const DAY = 86_400_000

const isProduct = node => node?.type === 'BinaryExpression' && node.operator === '*'
/** The numbers written out in a product, multiplied: 86 400 000 for "n * 24 * 3600e3", 1 when there are none. */
function constant(node) {
  if (isProduct(node)) return constant(node.left) * constant(node.right)
  return node?.type === 'Literal' && typeof node.value === 'number' ? node.value : 1
}
const wholeDays = n => n !== 0 && n % DAY === 0

const nameOf = member =>
  member?.type === 'MemberExpression'
    ? member.computed
      ? member.property.type === 'Literal'
        ? String(member.property.value)
        : null
      : member.property.name
    : null
const isCallOf = (node, name) => node?.type === 'CallExpression' && nameOf(node.callee) === name
const isNumber = (node, n) => node?.type === 'Literal' && node.value === n

/** Text that is a day put together with a time ("iso + 'T12:00:00'"), or a day written out. */
function dayText(node) {
  if (node?.type === 'Literal') return typeof node.value === 'string' && /^\d{4}-\d{2}-\d{2}|^T$|^T\d{2}:\d{2}|-\d{2}T\d{2}:\d{2}/.test(node.value)
  if (node?.type === 'TemplateLiteral') return node.quasis.some((q, i) => /T\d{2}:\d{2}/.test(q.value.raw) || (i > 0 && q.value.raw === 'T'))
  if (node?.type === 'BinaryExpression' && node.operator === '+') return dayText(node.left) || dayText(node.right)
  return false
}

const SETTERS = new Set(['setDate', 'setUTCDate', 'setMonth', 'setUTCMonth', 'setHours', 'setUTCHours'])
const FIELDS = new Set(['getDate', 'getUTCDate', 'getDay', 'getUTCDay'])

const noHandMadeDays = {
  meta: {
    type: 'problem',
    docs: { description: 'Calendar days and wall-clock times go through @forklift/core/time.' },
    messages: {
      span: '86 400 000 ms is not a calendar day (23 or 25 hours when the clocks change). For days use addDays or daysBetween, for a span of time DAY_MS (@forklift/core/time).',
      parse: 'A day put together with a time by hand. Use instantAt, noonOf or startOfDay, or addDays, daysBetween and weekdayOf on the day itself (@forklift/core/time).',
      slice: 'The first ten characters of an ISO instant are the day in UTC, not where the person is. Use dayOf or today (@forklift/core/time), with the zone when it is not the device\'s.',
      setter: '`{{name}}` moves a Date by hand. Use addDays, addMonths or instantAt (@forklift/core/time).',
      field: '`{{name}}` reads a calendar field off an instant. Use dayOf and weekdayOf (@forklift/core/time).',
      parts: 'A Date put together from its parts. Use a day (YYYY-MM-DD) with addDays, weekdayOf, daysInMonth or instantAt (@forklift/core/time).',
      sql: 'This is the day in the database session\'s zone. Pass the day in.'
    }
  },
  create(context) {
    const report = (node, messageId, data) => context.report({ node, messageId, data })
    return {
      Literal(node) {
        if (typeof node.value === 'number' && wholeDays(node.value) && !isProduct(node.parent)) report(node, 'span')
      },
      BinaryExpression(node) {
        if (isProduct(node) && wholeDays(constant(node)) && !isProduct(node.parent)) report(node, 'span')
      },
      NewExpression(node) {
        if (node.callee.type !== 'Identifier' || node.callee.name !== 'Date') return
        if (node.arguments.length > 1) report(node, 'parts')
        else if (dayText(node.arguments[0])) report(node, 'parse')
      },
      CallExpression(node) {
        const name = nameOf(node.callee)
        const on = node.callee.object
        if (name === 'parse' && on.type === 'Identifier' && on.name === 'Date') {
          if (dayText(node.arguments[0])) report(node, 'parse')
        } else if (name === 'UTC' && on.type === 'Identifier' && on.name === 'Date') report(node, 'parts')
        else if (SETTERS.has(name)) report(node, 'setter', { name })
        else if (FIELDS.has(name)) report(node, 'field', { name })
        else if ((name === 'slice' || name === 'substring') && isCallOf(on, 'toISOString')) {
          if (isNumber(node.arguments[0], 0) && isNumber(node.arguments[1], 10)) report(node, 'slice')
        } else if (name === 'split' && isCallOf(on, 'toISOString')) report(node, 'slice')
      },
      TemplateElement(node) {
        if (node.parent?.parent?.type === 'TaggedTemplateExpression' && /\bcurrent_date\b|\bnow\(\)::date\b/i.test(node.value.raw)) report(node, 'sql')
      }
    }
  }
}

/** What hands a stored 'HH:MM' on: clockOf, core's timeOf and startTimeOf answer one, and these fields hold one. */
const CLOCK_CALLS = new Set(['clockOf', 'timeOf', 'startTimeOf', 'toLocaleTimeString'])
const CLOCK_FIELDS = new Set(['time', 'scheduledTime'])
/** Attributes whose text is read or heard. Not `value`: a time field takes 'HH:MM'. */
const TEXT_ATTRIBUTES = new Set(['aria-label', 'title', 'subtitle', 'label', 'footer', 'placeholder'])
const TEXT_CALLS = new Set(['t', 'tn', 'tnf', 'toast'])
const calleeName = node => (node.callee.type === 'Identifier' ? node.callee.name : nameOf(node.callee))

/** The parts of a call that end up in its text: [a, b].filter(Boolean).join(' · '), list.map(x => x.time).join(', '). */
function throughList(call) {
  const name = nameOf(call.callee)
  if (name !== 'join' && name !== 'filter' && name !== 'map') return []
  const fn = call.arguments[0]
  return name === 'map' && fn?.type === 'ArrowFunctionExpression' ? [call.callee.object, fn.body] : [call.callee.object]
}
const PARTS = {
  ChainExpression: n => [n.expression],
  TSAsExpression: n => [n.expression],
  TSNonNullExpression: n => [n.expression],
  LogicalExpression: n => (n.operator === '&&' ? [n.right] : [n.left, n.right]),
  ConditionalExpression: n => [n.consequent, n.alternate],
  BinaryExpression: n => (n.operator === '+' ? [n.left, n.right] : []),
  TemplateLiteral: n => n.expressions,
  ArrayExpression: n => n.elements.filter(Boolean),
  CallExpression: throughList
}
/** An expression and the parts of it that end up in its text as they are: not what a function is given, nor a condition. */
const shownParts = node => [node, ...(PARTS[node.type]?.(node) ?? []).flatMap(shownParts)]
const isClockText = node =>
  node.type === 'CallExpression'
    ? CLOCK_CALLS.has(calleeName(node))
    : node.type === 'MemberExpression' && CLOCK_FIELDS.has(nameOf(node))

const no24HourTimes = {
  meta: {
    type: 'problem',
    docs: { description: 'A time of day a person reads is AM/PM: fmtClock and fmtClockTime (@forklift/core/format).' },
    messages: {
      format: 'The app\'s locale writes this in 24-hour form. Use fmtClock (@forklift/core/format), beside the date when there is one.',
      raw: 'A stored time (HH:MM) on the screen. Use fmtClockTime, or fmtClock for an instant (@forklift/core/format).',
      words: 'A 24-hour time in a text. Use fmtClockTime (@forklift/core/format) for it.'
    }
  },
  create(context) {
    const report = (node, messageId) => context.report({ node, messageId })
    const text = node => {
      for (const part of shownParts(node)) if (isClockText(part)) report(part, 'raw')
    }
    return {
      Property(node) {
        const key = node.key.name ?? node.key.value
        if (key === 'timeStyle' || (key === 'hour' && (node.value.value === 'numeric' || node.value.value === '2-digit'))) report(node, 'format')
      },
      CallExpression(node) {
        if (nameOf(node.callee) === 'toLocaleTimeString') report(node, 'format')
        else if (nameOf(node.callee) === 'toLocaleString' && node.callee.object.type === 'NewExpression' && node.callee.object.callee.name === 'Date') report(node, 'format')
        if (!TEXT_CALLS.has(calleeName(node))) return
        for (const a of node.arguments) {
          text(a)
          // 13:00 and later: an earlier one ("1:30") may be a length of time
          if (a.type === 'Literal' && /\b(1[3-9]|2[0-3]):[0-5]\d\b/.test(String(a.value))) report(a, 'words')
        }
      },
      JSXExpressionContainer(node) {
        if (node.parent.type !== 'JSXAttribute') text(node.expression)
        else if (TEXT_ATTRIBUTES.has(node.parent.name.name)) text(node.expression)
      }
    }
  }
}

export default { meta: { name: 'forklift' }, rules: { 'no-hand-made-days': noHandMadeDays, 'no-24-hour-times': no24HourTimes } }
