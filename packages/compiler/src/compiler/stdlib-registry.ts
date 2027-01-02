import type { CodeGenContext } from './codegen.js';
import type { Import, ImportName } from '@tsclang/ast';
import { _editDistance } from './codegen/misc/emit-helpers.js';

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
  // #469: a closed set of export names. When present, importing anything
  // else from the module fails as E419 at the import gate — these modules
  // never register their names as scope symbols, so a typo would otherwise
  // fall through to C verbatim. Optional: modules without it keep their
  // own unknown-name policy (std/nes/keys rely on the E419 unknown
  // identifier at the call site).
  knownNames?: string[];
}

// std/avr function exports: source name → C function. Declared above
// STDLIB_MODULES so the 'std/avr' entry can derive its knownNames (a
// hand-maintained copy would drift).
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

export const LANGUAGE_BUILTINS = new Set([
  'true', 'false', 'null', 'undefined',
  'console', 'Math', 'performance', 'Date', 'JSON', 'process', 'Object',
  'Error', 'Map', 'Set', 'Array', 'Promise', 'Atomic', 'Arena',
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

  // #472: closed export set (the functions plus SleepMode and the three
  // call-only objects) — unknown imports fail as E419 at the gate instead
  // of registering as `_avr_<name>` objects that pass through to C
  // verbatim. Keep the object list in sync with _AVR_OBJ_MEMBERS in
  // codegen/calls/builtin.ts.
  'std/avr': {
    include: 'std/avr.h',
    handler: '_handleStdAvr',
    knownNames: [...Object.keys(_AVR_FUNC_MAP), 'SleepMode', 'avr', 'ADC', 'PWM'],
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

  // Keyboard events (#330, PLAN-IO phase 7): KeyEvent/KeyCode/EventReader are
  // canonical in runtime.h and universal — an AVR matrix driver fills the
  // same channel from an ISR. The `keyboard` namespace (raw mode + ANSI
  // decode over stdin) is desktop-only and E300-guarded at the call sites,
  // so the module itself carries no platformCheck.
  'std/keys': {
    include: 'std/keys.h',
    flag: '_stdKeysImported',
    handler: '_handleStdKeys',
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
    knownNames: ['GPIO', 'I2C', 'SPI', 'UART', 'DMA', 'PinMode'],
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

// std/nes exports (#329): readJoy1/2 are static inline functions in
// runtime_nes.h, PAD_* are its #define masks — C names map 1:1.
const _NES_FUNCS: Record<string, string> = {
  readJoy1: 'uint8_t', readJoy2: 'uint8_t',
};
const _NES_CONSTS = [
  'PAD_A', 'PAD_B', 'PAD_SELECT', 'PAD_START',
  'PAD_UP', 'PAD_DOWN', 'PAD_LEFT', 'PAD_RIGHT',
];

// KeyCode members (#330): USB HID Usage IDs, Keyboard/Keypad page 0x07 —
// layout-independent physical key codes, mirroring the KeyCode enum in
// runtime.h one-to-one. [name, value].
const _KEYCODE_MEMBERS: Array<[string, number]> = [
  ['None', 0],
  ['KeyA', 4], ['KeyB', 5], ['KeyC', 6], ['KeyD', 7], ['KeyE', 8], ['KeyF', 9],
  ['KeyG', 10], ['KeyH', 11], ['KeyI', 12], ['KeyJ', 13], ['KeyK', 14], ['KeyL', 15],
  ['KeyM', 16], ['KeyN', 17], ['KeyO', 18], ['KeyP', 19], ['KeyQ', 20], ['KeyR', 21],
  ['KeyS', 22], ['KeyT', 23], ['KeyU', 24], ['KeyV', 25], ['KeyW', 26], ['KeyX', 27],
  ['KeyY', 28], ['KeyZ', 29],
  ['Digit1', 30], ['Digit2', 31], ['Digit3', 32], ['Digit4', 33], ['Digit5', 34],
  ['Digit6', 35], ['Digit7', 36], ['Digit8', 37], ['Digit9', 38], ['Digit0', 39],
  ['Enter', 40], ['Escape', 41], ['Backspace', 42], ['Tab', 43], ['Space', 44],
  ['Minus', 45], ['Equal', 46], ['BracketLeft', 47], ['BracketRight', 48], ['Backslash', 49],
  ['Semicolon', 51], ['Quote', 52], ['Backquote', 53], ['Comma', 54], ['Period', 55], ['Slash', 56],
  ['CapsLock', 57],
  ['F1', 58], ['F2', 59], ['F3', 60], ['F4', 61], ['F5', 62], ['F6', 63],
  ['F7', 64], ['F8', 65], ['F9', 66], ['F10', 67], ['F11', 68], ['F12', 69],
  ['PrintScreen', 70], ['ScrollLock', 71], ['Pause', 72],
  ['Insert', 73], ['Home', 74], ['PageUp', 75], ['Delete', 76], ['End', 77], ['PageDown', 78],
  ['ArrowRight', 79], ['ArrowLeft', 80], ['ArrowDown', 81], ['ArrowUp', 82],
  ['NumLock', 83], ['NumpadMultiply', 84], ['NumpadSubtract', 85], ['NumpadAdd', 86],
  ['NumpadEnter', 87],
  ['Numpad1', 88], ['Numpad2', 89], ['Numpad3', 90], ['Numpad4', 91], ['Numpad5', 92],
  ['Numpad6', 93], ['Numpad7', 94], ['Numpad8', 95], ['Numpad9', 96], ['Numpad0', 97],
  ['NumpadDecimal', 98],
  ['Application', 100],
  ['F13', 104], ['F14', 105], ['F15', 106], ['F16', 107], ['F17', 108], ['F18', 109],
  ['F19', 110], ['F20', 111], ['F21', 112], ['F22', 113], ['F23', 114], ['F24', 115],
  ['LeftCtrl', 224], ['LeftShift', 225], ['LeftAlt', 226], ['LeftGui', 227],
  ['RightCtrl', 228], ['RightShift', 229], ['RightAlt', 230], ['RightGui', 231],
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

  // #469: modules with a closed export set reject unknown names at the gate.
  // std/hal names are never scope symbols in codegen, so a typo'd import
  // would otherwise pass through to C verbatim (undeclared at gcc).
  if (mod.knownNames) {
    for (const n of node.names ?? []) {
      const name = typeof n === 'object' ? n.name : n;
      if (mod.knownNames.includes(name)) continue;
      let suggestion: string | null = null;
      let best = 3; // max edit distance for a suggestion (E130 convention)
      for (const c of mod.knownNames) {
        const d = _editDistance(name, c);
        if (d < best) { best = d; suggestion = c; }
      }
      throw ctx.errorCode('E419', node, {
        detail: `'${node.source}' has no export '${name}' (known: ${mod.knownNames.join(', ')})`
          + (suggestion ? ` — did you mean '${suggestion}'?` : ''),
      });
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
      } else if (name === 'avr' || name === 'ADC' || name === 'PWM') {
        // #472: only the three call-only objects register as avr objects;
        // unknown names stay unregistered (the knownNames import gate has
        // already rejected them, and a stray one would raise E419 at the
        // use site like std/nes does).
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

  _handleStdKeys(ctx, node) {
    // Canonical runtime.h types (#330) are registered on ANY std/keys import:
    // they describe what keyboard.events()/poll() produce, so field/enum
    // inference must work even when only `keyboard` is imported (the classes
    // registry is not a scope — no user-visible symbol leaks).
    ctx.classes.set('KeyEvent', { isStruct: true, _cname: 'KeyEvent',
      fields: [
        { name: 'code', ctype: 'uint16_t' },
        { name: 'key',  ctype: 'char' },
        { name: 'mods', ctype: 'uint8_t' },
        { name: 'down', ctype: 'bool' },
      ] });
    ctx.classes.set('KeyCode', { isEnum: true, _cname: 'KeyCode',
      isStringEnum: false, isConst: false, needsToString: false,
      members: _KEYCODE_MEMBERS.map(([n2, v2]) => ({ name: n2, val: String(v2), numVal: v2 })) });
    for (const n of (node.names ?? [])) {
      const nm = typeof n === 'object' ? n.name : n;
      if (nm === 'keyboard') {
        ctx.define(nm, { ctype: '__keys_namespace__', _isKeysNamespace: true, varKind: 'const' });
      }
      // KeyEvent/KeyCode are type-only — no scope symbol. Unknown names stay
      // unregistered — using them raises E419 (std/nes rule).
    }
  },

  _handleStdReactive(ctx, _node) {
    ctx._reactiveClosureCount = 0;
    ctx._capturedSignalMap = new Map();
  },

  _handleStdNet(ctx, node) {
    // #338: `net` is a first-class namespace symbol (fs pattern) so that
    // inferType can resolve net.listen(port) → TscTcpServer instead of the
    // int32_t fallback. Dispatch in _dispatchStdNet stays name-based.
    for (const n of (node.names ?? [])) {
      const nm = typeof n === 'object' ? n.name : n;
      if (nm === 'net') ctx.define('net', { ctype: '__net_namespace__', _isNetNamespace: true, varKind: 'const' });
    }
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
