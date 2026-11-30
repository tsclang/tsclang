import type { CodeGenContext } from '../../codegen.js';

// decimal.ts — Decimal fixed-point type helpers

const DECIMAL_SCALES: Record<string, number> = {
  'd8_t': 100,
  'd16_t': 100,
  'd32_t': 10000,
  'd64_t': 100000000,
};

const DECIMAL_DECIMALS: Record<string, number> = {
  'd8_t': 2,
  'd16_t': 2,
  'd32_t': 4,
  'd64_t': 8,
};

export function isDecimal(ctype: string): boolean {
  return ctype in DECIMAL_SCALES;
}

// Resolve scalar aliases (type Money = d32) to their base decimal C type.
// Returns the base type ('d32_t') if the ctype is or aliases a decimal, null otherwise.
export function resolveDecimalBase(ctx: CodeGenContext, ctype: string | null | undefined): string | null {
  if (!ctype) return null;
  if (DECIMAL_SCALES[ctype]) return ctype;
  const alias = ctx.classes.get(ctype);
  if (alias?.isScalarAlias && alias.innerType && DECIMAL_SCALES[alias.innerType]) {
    return alias.innerType;
  }
  return null;
}

export function decimalScale(ctype: string): number | null {
  return DECIMAL_SCALES[ctype] ?? null;
}

export function decimalDecimals(ctype: string): number | null {
  return DECIMAL_DECIMALS[ctype] ?? null;
}

// Convert a numeric literal string to a scaled integer string, exactly
// Example: ("1.5", 10000) -> "15000", ("3", 10000) -> "30000"
// Conversion is string -> BigInt, never double math: near the d64 raw bounds
// parseFloat loses precision ("92233720368.54775807" scaled by 1e8 must be
// INT64_MAX exactly, but IEEE-754 rounds it to 2^63). Dropped digits round
// half-away-from-zero, matching the runtime helpers.
export function scaleLiteral(value: string, scale: number): string {
  let v = value;
  // Strip underscores
  v = v.replace(/_/g, '');
  // Handle hex/octal — exact integer scaling
  if (v.startsWith('0x') || v.startsWith('0X') || v.startsWith('0o') || v.startsWith('0O')) {
    return String(BigInt(v) * BigInt(scale));
  }
  const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(v);
  if (m) {
    const neg = m[1] === '-';
    const intPart = m[2] || '0';
    const fracPart = m[3] || '';
    const exp = Number(m[4] || 0);
    const digits = intPart + fracPart;
    // value = digits * 10^(point - digits.length) after applying the exponent
    const point = intPart.length + exp;
    // scaled = value * scale; every scale is a power of ten
    const scaleDigits = String(scale).length - 1;
    const shift = point + scaleDigits - digits.length;
    let scaled: bigint;
    if (shift >= 0) {
      scaled = BigInt(digits) * (10n ** BigInt(shift));
    } else {
      const keep = digits.length + shift;
      const kept = keep > 0 ? digits.slice(0, keep) : '0';
      scaled = BigInt(kept);
      // First dropped digit >= 5 rounds away from zero (sign applied below)
      const firstDropped = keep >= 0 ? digits[keep] : '0';
      if (firstDropped >= '5') scaled += 1n;
    }
    return String(neg ? -scaled : scaled);
  }
  // Fallback for exotic forms the regex does not cover (legacy double path)
  const fval = parseFloat(v);
  const scaled = fval >= 0 ? Math.floor(fval * scale + 0.5) : Math.ceil(fval * scale - 0.5);
  return String(BigInt(scaled));
}
