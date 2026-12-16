import type { Target } from './targets.js';
import type { Allocator } from './allocators.js';
import type { AsyncModel } from './async-models.js';

export const DEFAULT_TARGET: Target = 'desktop';

export const DEFAULT_NUMBER = 'f64';

export const DEFAULT_ALLOCATOR: Allocator = 'heap';

export const DEFAULT_ASYNC: AsyncModel = 'libuv';

export const DEFAULT_USIZE = 'u64';

export const DEFAULT_BITS = 64;

/** malloc guarantee: _Alignof(max_align_t) on 64-bit desktop ABIs (x86-64
 *  SysV, arm64). 32-bit platforms override it in their profiles (8 for
 *  AAPCS/MIPS o32, 4 for i386 djgpp, 1 for byte-addressed AVRs). */
export const DEFAULT_MAX_ALIGN = 16;

export const DEFAULT_MAIN_FILE = 'src/main.tsc';
