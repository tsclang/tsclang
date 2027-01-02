import type { Call } from '@tsclang/ast';
import type { CodeGenContext } from '../../codegen.js';
import { _editDistance } from '../misc/emit-helpers.js';

// #472: known std/avr call-only objects and their members, for the
// unknown-member gate at the end of the _isAvrObj dispatch. Keep the
// object-name list in sync with the 'std/avr' knownNames entry in
// stdlib-registry.ts.
export const _AVR_OBJ_MEMBERS: Record<string, string[]> = {
  avr: ['sleep', 'watchdogReset'],
  ADC: ['read'],
  PWM: ['setDuty'],
};

export function _dispatchBuiltin(ctx: CodeGenContext, node: Call, lines: string[], depth: number) {
    const { callee, args } = node;
    if (callee.kind === 'Member' && callee.object.kind === 'Ident' && callee.object.name === 'console') {
      return ctx.consoleCall(callee.prop, args, lines, depth);
    }

    // performance.now() / performance.mark() / performance.measure()
    if (callee.kind === 'Member' &&
        callee.object.kind === 'Ident' && callee.object.name === 'performance') {
      const prop = callee.prop;
      if (prop === 'now') return 'tsc_performance_now()';
      if (prop === 'mark') {
        const name = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : 'STR_LIT("")';
        return `tsc_performance_mark(${name})`;
      }
      if (prop === 'measure') {
        ctx._lastSuppressConst = true;
        const name  = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : 'STR_LIT("")';
        const start = args[1] ? ctx.exprToC(args[1].expr, lines, depth) : 'STR_LIT("")';
        const end   = args[2] ? ctx.exprToC(args[2].expr, lines, depth) : 'STR_LIT("")';
        return `tsc_performance_measure(${name}, ${start}, ${end})`;
      }
    }

    // std/avr: avr.sleep(mode), avr.watchdogReset(), ADC.read(ch), PWM.setDuty(ch, duty)
    if (callee.kind === 'Member' && callee.object.kind === 'Ident') {
      const objName = callee.object.name;
      const prop = callee.prop;
      const objSym = ctx.lookup(objName);
      if (objSym?._isAvrObj) {
        if (objName === 'avr' && prop === 'sleep') {
          ctx.includes.add('#include <avr/sleep.h>');
          const modeArg = args[0]?.expr;
          const modeC = modeArg ? ctx._avrSleepModeToC(modeArg) : 'SLEEP_MODE_IDLE';
          lines.push(`${' '.repeat(ctx.indent * depth)}set_sleep_mode(${modeC});`);
          return 'sleep_mode()';
        }
        if (objName === 'avr' && prop === 'watchdogReset') {
          ctx.includes.add('#include <avr/wdt.h>');
          return 'wdt_reset()';
        }
        if (objName === 'ADC' && prop === 'read') {
          const ch = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : '0';
          return `tsc_adc_read(${ch})`;
        }
        if (objName === 'PWM' && prop === 'setDuty') {
          const ch = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : '0';
          const duty = args[1] ? ctx.exprToC(args[1].expr, lines, depth) : '0';
          return `tsc_pwm_set_duty(${ch}, ${duty})`;
        }
        // #472: a known avr object with an unrecognized member must be a
        // TSClang diagnostic, not a verbatim `avr.nonexistent();` in the C
        // output (which fails as "undeclared" at gcc).
        const _avrKnown = _AVR_OBJ_MEMBERS[objName];
        if (_avrKnown) {
          let _sug: string | null = null;
          let _best = 3; // max edit distance for a suggestion (E130 convention)
          for (const m of _avrKnown) {
            const d = _editDistance(prop, m);
            if (d < _best) { _best = d; _sug = m; }
          }
          throw ctx.errorCode('E419', node, {
            detail: `std/avr: ${objName}.${prop} is not an avr member (known: ${_avrKnown.join(', ')})`
              + (_sug ? ` — did you mean '${_sug}'?` : ''),
          });
        }
      }
    }

    // TscRandom method calls: r.nextI32(), r.nextF64(), r.range(lo, hi)
    if (callee.kind === 'Member' && callee.object.kind === 'Ident') {
      const _rndSym = ctx.lookup(callee.object.name);
      if (_rndSym?._isRandom) {
        const _rndName = callee.object.name;
        const _rndProp = callee.prop;
        if (_rndProp === 'nextI32') return `tsc_random_next_i32(&${_rndName})`;
        if (_rndProp === 'nextF64') return `tsc_random_next_f64(&${_rndName})`;
        if (_rndProp === 'range') {
          const lo = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : '0';
          const hi = args[1] ? ctx.exprToC(args[1].expr, lines, depth) : '1';
          return `tsc_random_range_i32(&${_rndName}, ${lo}, ${hi})`;
        }
      }
    }

    // process.env.get(key) / process.env.has(key)
    if (callee.kind === 'Member' &&
        callee.object.kind === 'Member' &&
        callee.object.object.kind === 'Ident' && callee.object.object.name === 'process' &&
        callee.object.prop === 'env') {
      if (ctx._cap('os') === false) {
        throw ctx.errorCode('E300', null, { detail: '"process.env" is not available on embedded targets' });
      }
      ctx.includes.add('#include <stdlib.h>');
      const key = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : 'STR_LIT("")';
      if (callee.prop === 'get') {
        ctx._lastSuppressConst = true;
        return `tsc_env_get(${key})`;
      }
      if (callee.prop === 'has') return `tsc_env_has(${key})`;
    }

    // process.exit(n)
    if (callee.kind === 'Member' &&
        callee.object.kind === 'Ident' && callee.object.name === 'process' &&
        callee.prop === 'exit') {
      if (ctx._cap('os') === false) {
        throw ctx.errorCode('E300', null, { detail: '"process.exit" is not available on embedded targets' });
      }
      ctx.includes.add('#include <stdlib.h>');
      const code = args.length ? ctx.exprToC(args[0].expr, lines, depth) : '0';
      return `exit(${code})`;
    }

    // Math.xxx
    if (callee.kind === 'Member' &&
        callee.object.kind === 'Ident' && callee.object.name === 'Math') {
      return ctx.mathCall(callee.prop, args, lines, depth, node);
    }

    // Date.now() static call
    if (callee.kind === 'Member' &&
        callee.object.kind === 'Ident' && callee.object.name === 'Date' &&
        callee.prop === 'now') {
      return `tsc_date_now()`;
    }

    // #399 stage 3: Arena.new(cap) — the bump-allocator stdlib value.
    // Desktop/heap: tsc_malloc backing. allocator "static": a literal cap
    // sizes a function-local BSS buffer (same rule as new Map<K,V>(N) —
    // a runtime-computed capacity cannot size a static array).
    if (callee.kind === 'Member' &&
        callee.object.kind === 'Ident' && callee.object.name === 'Arena' &&
        callee.prop === 'new') {
      ctx._lastSuppressConst = true;
      const capArg = args[0]?.expr;
      if (ctx._allocatorName === 'static') {
        const capLit = capArg?.kind === 'Literal' ? Number(capArg.value) : 0;
        if (!capLit || capLit <= 0) {
          throw ctx.errorCode('E301', node, { detail: `'Arena.new()' requires a compile-time capacity when allocator is "static"; use 'Arena.new(N)' with a literal N (BSS-backed)` });
        }
        const buf = `_arena_${ctx.tempCount++}_buf`;
        const I = ' '.repeat(ctx.indent * depth);
        // #401: align the BSS backing to the bump granularity (2*sizeof(void*))
        // so blocks from tsc_arena_alloc keep the documented alignment on the
        // static shoulder too — an align-1 uint8_t array would silently break
        // every over-aligned @arena class placed in it.
        lines.push(`${I}static uint8_t ${buf}[${capLit}] __attribute__((aligned(${ctx._arenaAlign()})));`);
        return `tsc_arena_at(${buf}, ${capLit})`;
      }
      const capC = capArg ? ctx.exprToC(capArg, lines, depth) : '0';
      return `tsc_arena_new(${capC})`;
    }

    // #399 stage 3: Arena value methods — reset()/used() mutate or read the
    // cursor, so the receiver goes by pointer (reset mutates through &frame;
    // used takes & for uniformity with the C API).
    if (callee.kind === 'Member' && callee.object.kind === 'Ident') {
      const arenaSym = ctx.lookup(callee.object.name);
      if (arenaSym?.ctype === 'Arena') {
        // #402: module-level arenas are renamed static globals — emit the
        // symbol's C alias, not the bare TS name (same as Ident emission).
        const objC = arenaSym._cAlias ?? callee.object.name;
        if (callee.prop === 'reset') {
          // #399 stage 3: a by-value Arena parameter holds a COPY of the
          // cursor — resetting it would silently strand the caller's view.
          // Mutation crosses function boundaries as Mut<Arena> only.
          if (arenaSym._isFnParam) {
            throw ctx.errorCode('E412', node, { detail: `'${objC}' is a by-value Arena parameter — reset() must mutate the caller's arena; pass it as 'Mut<Arena>'` });
          }
          ctx._lastSuppressConst = true;
          return `tsc_arena_reset(&${objC})`;
        }
        if (callee.prop === 'used') return `tsc_arena_used(&${objC})`;
      }
      // #399 stage 3: Mut<Arena>/Ref<Arena> receivers are already pointers
      // (Mut → "Arena *", Ref → "const Arena *") — no address-of. reset()
      // mutates, so the const Ref spelling is E412.
      if (arenaSym?.ctype === 'Arena *' || arenaSym?.ctype === 'const Arena *') {
        // #402: renamed static global — same alias rule as the value branch.
        const objC = arenaSym._cAlias ?? callee.object.name;
        if (callee.prop === 'reset') {
          if (arenaSym.ctype === 'const Arena *') {
            throw ctx.errorCode('E412', node, { detail: `'${objC}' is a Ref<Arena> parameter — reset() mutates; pass it as 'Mut<Arena>'` });
          }
          ctx._lastSuppressConst = true;
          return `tsc_arena_reset(${objC})`;
        }
        if (callee.prop === 'used') return `tsc_arena_used(${objC})`;
      }
    }

    // Date instance method calls: d.getFullYear(), d.setMonth(2), etc.
    if (callee.kind === 'Member') {
      const dateObjName = callee.object?.kind === 'Ident' ? callee.object.name : null;
      const dateSym = dateObjName ? ctx.lookup(dateObjName) : null;
      if (dateSym?.ctype === 'Date') {
        const prop = callee.prop;
        const objC = dateObjName;
        // Map getter/setter method names to C function names
        const nameMap = {
          getFullYear: 'tsc_date_get_full_year', getMonth: 'tsc_date_get_month',
          getDate: 'tsc_date_get_date', getDay: 'tsc_date_get_day',
          getHours: 'tsc_date_get_hours', getMinutes: 'tsc_date_get_minutes',
          getSeconds: 'tsc_date_get_seconds', getMilliseconds: 'tsc_date_get_milliseconds',
          getTime: 'tsc_date_get_time', getTimezoneOffset: 'tsc_date_get_timezone_offset',
          valueOf: 'tsc_date_get_time',
          setFullYear: 'tsc_date_set_full_year', setMonth: 'tsc_date_set_month',
          setDate: 'tsc_date_set_date', setHours: 'tsc_date_set_hours',
          setMinutes: 'tsc_date_set_minutes', setSeconds: 'tsc_date_set_seconds',
          setMilliseconds: 'tsc_date_set_milliseconds', setTime: 'tsc_date_set_time',
          toISOString: 'tsc_date_to_iso_string', toString: 'tsc_date_to_string',
          toDateString: 'tsc_date_to_date_string',
          toTimeString: 'tsc_date_to_time_string',
          toLocaleDateString: 'tsc_date_to_locale_date_string',
          toLocaleTimeString: 'tsc_date_to_locale_time_string',
          toLocaleString: 'tsc_date_to_locale_string',
        };
        const fn = (nameMap as Record<string, string>)[prop];
        if (fn) {
          const isSetter = prop.startsWith('set');
          if (isSetter) {
            const valC = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : '0';
            return `${fn}(&${objC}, ${valC})`;
          }
          return `${fn}(${objC})`;
        }
      }
    }

    // JSON.stringify / JSON.parse
    if (callee.kind === 'Member' &&
        callee.object.kind === 'Ident' && callee.object.name === 'JSON') {
      return ctx.jsonCall(callee.prop, node.typeArgs ?? [], args, lines, depth, node);
    }

    return null;
}
