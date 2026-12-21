// An Oxlint rule of our own (`.oxlintrc.json` jsPlugins): no day arithmetic by hand. Calendar days,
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

export default { meta: { name: 'forklift' }, rules: { 'no-hand-made-days': noHandMadeDays } }
