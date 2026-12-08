'use strict';

// Small, explicit server-side validator. Each rule returns cleaned values + errors.
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/;

function str(v) { return typeof v === 'string' ? v.trim() : (v == null ? '' : String(v).trim()); }

function validate(input, schema) {
  const values = {}; const errors = {};
  for (const [field, rule] of Object.entries(schema)) {
    let v = str(input[field]);
    if (rule.lower) v = v.toLowerCase();
    if (!v) {
      if (rule.required) errors[field] = rule.message || `${rule.label || field} is required.`;
      values[field] = rule.type === 'int' ? (rule.default ?? null) : (rule.type === 'bool' ? false : '');
      if (rule.type === 'bool') values[field] = input[field] === 'on' || input[field] === '1' || input[field] === true;
      continue;
    }
    if (rule.max && v.length > rule.max) { errors[field] = `${rule.label || field} must be at most ${rule.max} characters.`; continue; }
    if (rule.min && v.length < rule.min) { errors[field] = `${rule.label || field} must be at least ${rule.min} characters.`; continue; }
    switch (rule.type) {
      case 'email':
        if (!EMAIL_RE.test(v) || v.length > 254) { errors[field] = 'Enter a valid email address.'; continue; }
        v = v.toLowerCase();
        break;
      case 'url':
        try {
          const u = new URL(v);
          if (!['http:', 'https:'].includes(u.protocol)) throw new Error();
          v = u.toString();
        } catch { errors[field] = `${rule.label || field} must be a valid http(s) URL.`; continue; }
        break;
      case 'int': {
        const n = Number(v);
        if (!Number.isInteger(n) || (rule.minVal != null && n < rule.minVal) || (rule.maxVal != null && n > rule.maxVal)) {
          errors[field] = `${rule.label || field} must be a whole number${rule.minVal != null ? ` between ${rule.minVal} and ${rule.maxVal}` : ''}.`; continue;
        }
        v = n; break;
      }
      case 'date':
        if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) { errors[field] = `${rule.label || field} must be a valid date.`; continue; }
        break;
      case 'enum':
        if (!rule.values.includes(v)) { errors[field] = `Invalid ${rule.label || field}.`; continue; }
        break;
      case 'bool':
        v = ['on', '1', 'true', 'yes'].includes(v.toLowerCase());
        break;
      default:
        break;
    }
    values[field] = v;
  }
  return { values, errors, ok: Object.keys(errors).length === 0 };
}

function intParam(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

module.exports = { validate, intParam, EMAIL_RE };
