const { createFontAwesomeIcon, createNumberInput } = foundry.applications.fields;
const { ArrayField, NumberField, SchemaField, StringField } = foundry.data.fields;

/**
 * Form markup for a setting field.
 * @param {foundry.data.fields.DataField} field The field.
 * @param {string} name Dotted input name.
 * @param {*} value Current value.
 * @param {string} [rootId] Id prefix for the inputs, so each label points at its input.
 * @returns {HTMLElement} Form group or fieldset.
 */
export function settingFormGroup(field, name, value, rootId) {
  if (field instanceof ArrayField) return rows(field.element, name, value);
  if (!(field instanceof SchemaField)) return field.toFormGroup({ rootId, localize: true }, { name, value: shown(field, value), localize: true });
  if (Object.values(field.fields).every((child) => child instanceof SchemaField)) return grid(field, name, value);
  const fieldset = document.createElement('fieldset');
  if (field.label) fieldset.append(Object.assign(document.createElement('legend'), { textContent: _loc(field.label) }));
  fieldset.append(...Object.entries(field.fields).map(([key, child]) => settingFormGroup(child, `${name}.${key}`, value?.[key], rootId)));
  return fieldset;
}

/**
 * A schema setting's value from expanded form data.
 * @param {SchemaField} schema The setting's schema.
 * @param {object} data Expanded form data for the setting.
 * @returns {object} Setting value.
 */
export function settingValue(schema, data = {}) {
  const value = { ...data };
  for (const [key, field] of Object.entries(schema.fields)) if (field instanceof ArrayField) value[key] = Object.values(value[key] ?? {});
  return value;
}

/**
 * A submitted value with localized text put back to its stored key.
 * @param {*} value Submitted value.
 * @param {*} stored Stored value.
 * @returns {*} Value to save.
 */
export function keepKeys(value, stored) {
  if (typeof value === 'string') return typeof stored === 'string' && _loc(stored) === value ? stored : value;
  if (!value || typeof value !== 'object' || !stored || typeof stored !== 'object') return value;
  const result = Array.isArray(value) ? [] : {};
  for (const [key, entry] of Object.entries(value)) result[key] = keepKeys(entry, stored[key]);
  return result;
}

/**
 * A schema of same-shaped schemas as one table.
 * @param {SchemaField} field Schema whose children are schemas sharing their fields.
 * @param {string} name Input name of the setting.
 * @param {object} value Current value.
 * @returns {HTMLDivElement} Grid.
 */
function grid(field, name, value = {}) {
  const entries = Object.entries(field.fields);
  const columns = Object.values(entries[0][1].fields);
  const table = document.createElement('div');
  table.className = 'rc-grid';
  table.style.setProperty('--roll-call-grid-fields', columns.length);
  const header = [field.label, ...columns.map((column) => column.label)].map((label) =>
    Object.assign(document.createElement('span'), { className: 'rc-grid-head', textContent: label ? _loc(label) : '' })
  );
  const cells = entries.flatMap(([key, row]) => [
    Object.assign(document.createElement('span'), { className: 'rc-grid-label', textContent: _loc(row.label) }),
    ...Object.entries(row.fields).map(([column, child]) => child.toInput({ name: `${name}.${key}.${column}`, value: value[key]?.[column], localize: true }))
  ]);
  table.append(...header, ...cells);
  return table;
}

/**
 * A header of column labels, one input row per entry with a remove button, and an add button.
 * @param {SchemaField} element Schema of one row.
 * @param {string} name Input name of the array.
 * @param {object[]} entries Current rows.
 * @returns {HTMLDivElement} Rows.
 */
function rows(element, name, entries = []) {
  const fieldset = document.createElement('div');
  fieldset.className = 'rc-rows';
  const widths = Object.values(element.fields).map((field) => (field instanceof NumberField ? '5.5rem' : 'minmax(0, 1fr)'));
  fieldset.style.setProperty('--roll-call-row-columns', `${widths.join(' ')} 2rem`);
  const header = document.createElement('div');
  header.className = 'rc-row rc-row-header';
  header.append(...Object.values(element.fields).map((field) => Object.assign(document.createElement('span'), { textContent: _loc(field.label) })), document.createElement('span'));
  const lines = entries.map((entry, index) => {
    const line = document.createElement('div');
    line.className = 'rc-row';
    const inputs = Object.entries(element.fields).map(([key, field]) => {
      const config = { name: `${name}.${index}.${key}`, value: shown(field, entry[key]), localize: true };
      return field instanceof NumberField ? createNumberInput({ ...config, min: field.min, max: field.max, step: field.integer ? 1 : undefined }) : field.toInput(config);
    });
    const remove = iconButton('trash', 'ATLAS.Common.Remove', { action: 'removeRow', name, index });
    remove.classList.add('rc-btn', 'rc-btn-icon');
    line.append(...inputs, remove);
    return line;
  });
  const add = iconButton('plus', 'ATLAS.Common.Add', { action: 'addRow', name });
  add.classList.add('rc-btn');
  add.append(_loc('ATLAS.Common.Add'));
  fieldset.append(header, ...lines, add);
  return fieldset;
}

/**
 * Value as shown in an input.
 * @param {foundry.data.fields.DataField} field The field.
 * @param {*} value Stored value.
 * @returns {*} Display value.
 */
function shown(field, value) {
  return field instanceof StringField && !field.choices && typeof value === 'string' ? _loc(value) : value;
}

/**
 * Icon button with a tooltip.
 * @param {string} icon Font Awesome icon name.
 * @param {string} label Label key, also shown as the tooltip.
 * @param {Object<string, string|number>} [dataset] Data attributes.
 * @returns {HTMLButtonElement} Button.
 */
export function iconButton(icon, label, dataset = {}) {
  const element = document.createElement('button');
  element.type = 'button';
  Object.assign(element.dataset, { tooltip: '', ...dataset });
  element.ariaLabel = _loc(label);
  element.append(createFontAwesomeIcon(icon));
  return element;
}
