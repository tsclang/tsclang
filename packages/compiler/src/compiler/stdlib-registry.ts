import type { CodeGenContext } from './codegen.js';
import type { Import, ImportName } from '@tsclang/ast';

interface StdlibExport {
  func?: string;
  include?: string | null;
  returns?: string;
  special?: string;
}

interface StdlibModule {
  include?: string;
  flag?: string;
  platformCheck?: string;
  handler?: string;
  exports?: Record<string, StdlibExport>;
}

export const LANGUAGE_BUILTINS = new Set([
  'true', 'false', 'null', 'undefined',
  'console', 'Math', 'performance', 'Date', 'JSON', 'process', 'Object',
  'Error', 'Map', 'Set', 'Array', 'Promise', 'Atomic',
  'parseInt', 'parseFloat', 'tryParseInt', 'tryParseFloat',
  'Number', 'String', 'Boolean',
  'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval',
  'sleep', 'drop', 'structuredClone', 'super',
  'NaN', 'Infinity',
]);

export const STDLIB_MODULES: Record<string, StdlibModule> = {
  'std/string': {
    exports: {
      atob:               { func: 'tsc_atob',                 include: 'std/base64.h', returns: 'String' },
      btoa:               { func: 'tsc_btoa',                 include: 'std/base64.h', returns: 'String' },
      encodeURIComponent: { func: 'tsc_url_encode_component', include: 'std/url.h',    returns: 'String' },
      decodeURIComponent: { func: 'tsc_url_decode_component', include: 'std/url.h',    returns: 'String' },
      encodeURI:          { func: 'tsc_url_encode',           include: 'std/url.h',    returns: 'String' },
      decodeURI:          { func: 'tsc_url_decode',           include: 'std/url.h',    returns: 'String' },
      decodeUtf8:         { func: 'tsc_decode_utf8',          include: null as string | null,  returns: 'String', special: '_stdStringDecodeUtf8' },
      encodeUtf8:         { func: 'tsc_encode_utf8',          include: null as string | null,  returns: 'Array_u8', special: '_stdStringEncodeUtf8' },
      Regex:              { special: '_stdStringRegex' },
    },
  },

  'std/avr': {
    include: 'std/avr.h',
    handler: '_handleStdAvr',
  },

  'std/random': {
    flag: '_stdRandomImported',
  },

  'std/embedded': {
    flag: '_stdEmbeddedImported',
  },

  'std/temporal': {
    include: 'std/temporal.h',
    flag: '_stdTemporalImported',
  },

  'std/fs': {
    include: 'std/fs.h',
    flag: '_stdFsImported',
    platformCheck: 'not-embedded-not-wasm',
    handler: '_handleStdFs',
  },

  'std/url': {
    include: 'std/url.h',
    flag: '_stdUrlImported',
  },

  'std/blob': {
    flag: '_stdBlobImported',
  },

  'std/io': {
    include: 'std/io.h',
    flag: '_stdIoImported',
    platformCheck: 'not-wasm',
    handler: '_handleStdIo',
  },

  'std/reactive': {
    include: 'std/reactive.h',
    flag: '_stdReactiveImported',
    handler: '_handleStdReactive',
  },

  'std/ws': {
    include: 'std/ws.h',
    flag: '_stdWsImported',
    platformCheck: 'not-wasm',
  },

  'std/net': {
    include: 'std/net.h',
    flag: '_stdNetImported',
    platformCheck: 'not-embedded-not-wasm',
    handler: '_handleStdNet',
  },

  'std/libc': {
    include: '<stdio.h>',
    handler: '_handleStdLibc',
  },

  'std/hal': {
    include: 'std/hal.h',
    flag: '_stdHalImported',
    platformCheck: 'embedded-only',
  },

  'std/stack': {
    handler: '_handleStdStack',
  },

  // NES controller — the pilot retro input (#329). No include entry: the
  // functions and masks live in runtime_nes.h, which the nes profile already
  // emits via runtimeHeader; the import only registers the language names.
  'std/nes': {
    handler: '_handleStdNes',
    platformCheck: 'nes-only',
  },
};

const _LIBC_VARIADIC = new Set([
  'printf', 'vprintf', 'fprintf', 'vfprintf', 'sprintf', 'vsprintf',
  'snprintf', 'vsnprintf', 'scanf', 'sscanf', 'fscanf',
]);

const _AVR_FUNC_MAP = {
  pinMode: 'tsc_avr_pin_mode', digitalWrite: 'tsc_avr_digital_write',
  digitalRead: 'tsc_avr_digital_read', delay: 'tsc_avr_delay',
  delayMicroseconds: 'tsc_avr_delay_us', serialBegin: 'tsc_avr_serial_begin',
  serialWrite: 'tsc_avr_serial_write', serialRead: 'tsc_avr_serial_read',
  serialAvailable: 'tsc_avr_serial_available', analogWrite: 'tsc_avr_analog_write',
  interruptEnable: 'tsc_avr_interrupt_enable', interruptDisable: 'tsc_avr_interrupt_disable',
};

const _AVR_RETURN_TYPES = {
  digitalRead: 'bool', serialAvailable: 'bool', serialRead: 'uint8_t',
};

// std/nes exports (#329): readJoy1/2 are static inline functions in
// runtime_nes.h, PAD_* are its #define masks — C names map 1:1.
const _NES_FUNCS: Record<string, string> = {
  readJoy1: 'uint8_t', readJoy2: 'uint8_t',
};
const _NES_CONSTS = [
  'PAD_A', 'PAD_B', 'PAD_SELECT', 'PAD_START',
  'PAD_UP', 'PAD_DOWN', 'PAD_LEFT', 'PAD_RIGHT',
];

export function resolveImportName(source: string, rawName: string | ImportName) {
  const mod = STDLIB_MODULES[source];
  if (!mod?.exports) return null;
  const name = typeof rawName === 'object' ? rawName.name : rawName;
  return mod.exports[name] ?? null;
}

export function handleStdlibImport(ctx: CodeGenContext, node: Import) {
  const mod = STDLIB_MODULES[node.source];
  if (!mod) return false;

  if (mod.platformCheck === 'not-embedded-not-wasm') {
    if (ctx._cap('os') === false || ctx._isWasmBare()) {
      throw ctx.errorCode('E300', null, { detail: `'${node.source}' is not available on ${ctx._targetName} targets` });
    }
  } else if (mod.platformCheck === 'not-wasm') {
    if (ctx._isWasmBare()) {
      throw ctx.errorCode('E300', null, { detail: `'${node.source}' is not available on wasm targets` });
    }
  } else if (mod.platformCheck === 'embedded-only') {
    if (ctx._cap('allocator') !== 'static') {
      throw ctx.errorCode('E300', null, { detail: `'${node.source}' requires an embedded platform target` });
    }
    if (ctx._isWasmBare()) {
      throw ctx.errorCode('E300', null, { detail: `'${node.source}' is not available on wasm targets` });
    }
  } else if (mod.platformCheck === 'nes-only') {
    if (ctx._targetName !== 'nes') {
      throw ctx.errorCode('E300', null, { detail: `'${node.source}' requires the nes platform target` });
    }
  }

  if (mod.include) {
    const inc = mod.include.startsWith('<') ? `#include ${mod.include}` : `#include "${mod.include}"`;
    ctx.includes.add(inc);
  }
  if (mod.flag) (ctx as unknown as Record<string, unknown>)[mod.flag] = true;

  if (mod.handler) {
    STDLIB_HANDLERS[mod.handler](ctx, node);
  } else if (mod.exports) {
    const names = node.names ?? [];
    const usedIncludes = new Set();
    for (const n of names) {
      const name = typeof n === 'object' ? n.name : n;
      const exp = mod.exports[name];
      if (!exp) continue;
      if (exp.special) {
        (ctx as unknown as Record<string, unknown>)[exp.special] = true;
      }
      if (exp.func) {
        const includeKey = exp.include;
        if (includeKey && !usedIncludes.has(includeKey)) {
          usedIncludes.add(includeKey);
          ctx.includes.add(`#include "${includeKey}"`);
        }
        ctx.define(name, {
          ctype: exp.returns ?? 'void',
          funcName: exp.func,
          varKind: 'const',
          _suppressVoidWarning: !!(exp.returns && exp.returns !== 'void'),
        });
      }
    }
  }

  return true;
}

export const STDLIB_HANDLERS: Record<string, (ctx: CodeGenContext, node: Import) => void> = {
  _handleStdAvr(ctx, node) {
    const names = node.names ?? [];
    for (const n of names) {
      const name = typeof n === 'object' ? n.name : n;
      if (name === 'SleepMode') { ctx._avrSleepModeImported = true; continue; }
      if ((_AVR_FUNC_MAP as Record<string, string>)[name]) {
        const _rt = (_AVR_RETURN_TYPES as Record<string, string>)[name];
        ctx.define(name, {
          ctype: _rt ?? 'void', funcName: (_AVR_FUNC_MAP as Record<string, string>)[name], varKind: 'const',
          _suppressVoidWarning: !!_rt,
        });
      } else {
        ctx.define(name, { ctype: '_avr_' + name, varKind: 'const', _isAvrObj: true, _avrName: name });
      }
    }
  },

  _handleStdNes(ctx, node) {
    for (const n of (node.names ?? [])) {
      const name = typeof n === 'object' ? n.name : n;
      if (_NES_FUNCS[name]) {
        ctx.define(name, { ctype: _NES_FUNCS[name], funcName: name, varKind: 'const', _suppressVoidWarning: true });
      } else if (_NES_CONSTS.includes(name)) {
        // funcName renders the bare C identifier; the value is the #define
        // from runtime_nes.h (the profile already emits that include).
        ctx.define(name, { ctype: 'uint8_t', funcName: name, varKind: 'const' });
      }
      // Unknown names stay unregistered — using them raises E419.
    }
  },

  _handleStdFs(ctx, node) {
    if (node.namespace && node.names.length > 0) {
      const fsName = typeof node.names[0] === 'object' ? node.names[0].name : node.names[0];
      ctx.define(fsName, { ctype: '__fs_namespace__', _isFsNamespace: true, varKind: 'const' });
    }
    ctx.classes.set('TscFileStat', { isStruct: true,
      fields: [{ name: 'size', ctype: 'int64_t' }, { name: 'isFile', ctype: 'bool' },
               { name: 'isDirectory', ctype: 'bool' }, { name: 'mtime', ctype: 'int64_t' }] });
  },

  _handleStdIo(ctx, node) {
    for (const n of (node.names ?? [])) {
      const nm = typeof n === 'object' ? n.name : n;
      if (nm === 'Reader') {
        if (!ctx._emittedReaderVtable) {
          ctx._emittedReaderVtable = true;
          ctx._ensureArrayStruct('Array_u8', 'uint8_t');
          // runtime.h owns the canonical Reader definition (#327, mirrors
          // Writer from #324); this guarded block is the fallback for custom
          // runtimeHeader builds. std/io.h references Reader_vtable directly
          // (fd adapters), so the type must exist before the include uses it.
          ctx.typedefs.push('');
          ctx.typedefs.push('#ifndef TSC_READER_DEFINED');
          ctx.typedefs.push('#define TSC_READER_DEFINED');
          ctx.typedefs.push('typedef struct {');
          ctx.typedefs.push('    size_t (*read)(void *self, uint8_t *buf, size_t len);');
          ctx.typedefs.push('} Reader_vtable;');
          ctx.typedefs.push('typedef struct { void *self; const Reader_vtable *vtable; } Reader;');
          ctx.typedefs.push('#endif');
        }
        ctx.classes.set('Reader', { isStruct: true, _isVtable: true, _vtableKind: 'Reader',
          fields: [{ name: 'self', ctype: 'void *' }, { name: 'vtable', ctype: 'const Reader_vtable *' }] });
      }
      if (nm === 'Writer') {
        if (!ctx._emittedWriterVtable) {
          ctx._emittedWriterVtable = true;
          ctx._ensureArrayStruct('Array_u8', 'uint8_t');
          // runtime.h owns the canonical Writer definition (console streams);
          // this guarded block is the fallback for custom runtimeHeader builds.
          // Direct typedefs.push: addTop routes plain lines to topLevel, which
          // renders below typedefs and would split the guard open.
          ctx.typedefs.push('');
          ctx.typedefs.push('#ifndef TSC_WRITER_DEFINED');
          ctx.typedefs.push('#define TSC_WRITER_DEFINED');
          ctx.typedefs.push('typedef struct {');
          ctx.typedefs.push('    size_t (*write)(void *self, const uint8_t *buf, size_t len);');
          ctx.typedefs.push('} Writer_vtable;');
          ctx.typedefs.push('typedef struct { void *self; const Writer_vtable *vtable; } Writer;');
          ctx.typedefs.push('#endif');
        }
        ctx.classes.set('Writer', { isStruct: true, _isVtable: true, _vtableKind: 'Writer',
          fields: [{ name: 'self', ctype: 'void *' }, { name: 'vtable', ctype: 'const Writer_vtable *' }] });
      }
    }
  },

  _handleStdReactive(ctx, _node) {
    ctx._reactiveClosureCount = 0;
    ctx._capturedSignalMap = new Map();
  },

  _handleStdNet(ctx, _node) {
    ctx.classes.set('TscResponse', {
      isStruct: true,
      fields: [{ name: 'ok', ctype: 'bool' }, { name: 'status', ctype: 'int32_t' }],
    });
  },

  _handleStdLibc(ctx, node) {
    for (const n of (node.names ?? [])) {
      const nm = typeof n === 'object' ? n.name : n;
      const isVar = _LIBC_VARIADIC.has(nm);
      ctx.define(nm, { ctype: 'int32_t', funcName: nm, _isLibcFunc: true, _isLibcVariadic: isVar });
    }
  },

  _handleStdStack(ctx, node) {
    for (const n of (node.names ?? [])) {
      const nm = typeof n === 'object' ? n.name : n;
      if (nm === 'push') {
        ctx.define('push', { ctype: 'void', varKind: 'const', _isStackMacro: 'push' });
      } else if (nm === 'pop') {
        ctx.define('pop', { ctype: 'void', varKind: 'const', _isStackMacro: 'pop' });
      } else if (nm === 'empty') {
        ctx.define('empty', { ctype: 'bool', varKind: 'const', _isStackMacro: 'empty' });
      }
    }
  },
};
